#!/usr/bin/env node
// Container tool pins. tools/inventory.json is the single source of truth; this script
// renders the derived pins (tools/package.json + lockfile, one per harness CLI, Dockerfile FROM/ARGs, the dind
// overlay's image, the agent skills config adw installs into projects), checks
// them for drift and resolves upstream updates. Host-side only; Node builtins only.
//
//   node docker/tools/inventory.mjs check              exit 1 if a derived pin drifted
//   node docker/tools/inventory.mjs sync               rewrite derived pins after editing inventory.json
//   node docker/tools/inventory.mjs outdated [--json]  list available updates, advisories and whether the core refresh is due (network)
//   node docker/tools/inventory.mjs update [--harnesses | --core | --only a,b]  apply updates, then sync (network)
//
// Harness CLIs move often and only touch their own layer; everything else in the image (the core) is refreshed
// as a whole every updatePolicy.coreRefreshIntervalDays days, or earlier for a new advisory of at least
// updatePolicy.auditMinSeverity (npm audit of the core lockfile, Node.js security releases). The last refresh is
// recorded in inventory.json (coreRefresh) and rendered into the Dockerfile as ARG CORE_REFRESH.
//
// Exit codes: 0 ok; 1 failure or drift; 2 usage; 3 `outdated --json` only: the core refresh is due.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { manifestDigest } from './ghcr.mjs';
import { HARNESSES, versionOf } from './verify-versions.mjs';

const DOCKER_DIR = fileURLToPath(new URL('..', import.meta.url));
const INVENTORY = 'tools/inventory.json';
const PACKAGE_JSON = 'tools/package.json';
const LOCKFILE = 'tools/package-lock.json';
// An init template; the inventory pins its image line.
const DIND_OVERLAY = '../agent-src/container/compose.dind.yml';
// Read by adw init/upgrade, which install these skills into consuming projects with `npx skills`.
const SKILLS_CONFIG = '../agent-src/config/skills.json';
// The ACP tooling adw e2e layers on a project's dev image (e2e/local/image), never part of the dev images.
const E2E_PACKAGE_JSON = '../e2e/local/image/package.json';
const E2E_LOCKFILE = '../e2e/local/image/package-lock.json';
// What is baked into the images, without the pins that only change the host side (e2e, skills, dind, policy).
const IMAGE_INVENTORY = 'tools/image-inventory.json';
const IMAGE_INVENTORY_KEYS = ['baseImage', 'npmPackages', 'harnessNpmPackages', 'systemTools', 'sourceRevisions', 'derivedImages'];
// Each harness CLI gets its own package.json + lockfile, so a bump of one never touches the others' layers.
const harnessGroup = short => ({
  id: `harness-${short}`,
  harness: true,
  packages: inventory => ({ [HARNESSES[short]]: inventory.harnessNpmPackages[HARNESSES[short]] }),
  manifest: `tools/harness/${short}/package.json`,
  lockfile: `tools/harness/${short}/package-lock.json`,
});
// The Dev Container Features (features/src/<id>/): each npm Feature has its own package.json + lockfile, and a
// Feature with pins gets a pins.env that its install.sh reads. The ids are the registry names.
export const FEATURES_DIR = fileURLToPath(new URL('../../features', import.meta.url));
export const FEATURE_IDS = ['toolstack', 'claude-code', 'codex', 'opencode', 'superpowers', 'serena', 'playwright', 'context7',
  'github-cli', 'tea', 'azure-cli', 'docker-in-docker', 'node-stack', 'dotnet-stack'];
// Names from npmPackages; a package may be installed by more than one Feature.
export const FEATURE_NPM = {
  toolstack: ['ccusage', 'jsonc-parser', 'smol-toml'],
  playwright: ['@playwright/mcp', 'playwright'],
  context7: ['@upstash/context7-mcp'],
  'azure-cli': ['@azure-devops/mcp'],
  serena: ['typescript-language-server', 'typescript-serena'],
  'node-stack': ['pnpm', 'typescript', 'typescript-language-server', 'yarn'],
};
// A harness Feature installs its one package from harnessNpmPackages.
const FEATURE_HARNESS = { 'claude-code': HARNESSES.claude, codex: HARNESSES.codex, opencode: HARNESSES.opencode };
const harnessPins = name => ({ PACKAGE: () => name, VERSION: inventory => versionOf(inventory.harnessNpmPackages[name]) });
export const FEATURE_PINS = {
  superpowers: { SUPERPOWERS_REVISION: inventory => inventory.sourceRevisions.superpowers },
  serena: { UV_VERSION: inventory => inventory.systemTools.uv, SERENA_REVISION: inventory => inventory.sourceRevisions.serena },
  tea: { TEA_VERSION: inventory => inventory.systemTools.tea },
  'azure-cli': {
    AZURE_CLI_VERSION: inventory => inventory.systemTools.azureCliDebianPackage,
    AZURE_DEVOPS_EXTENSION_VERSION: inventory => inventory.systemTools.azureDevOpsCliExtension,
  },
  'docker-in-docker': {
    DOCKER_CE_VERSION: inventory => inventory.systemTools.dockerCeDebianPackage,
    CONTAINERD_VERSION: inventory => inventory.systemTools.containerdDebianPackage,
    DOCKER_CLI_VERSION: inventory => inventory.systemTools.dockerCliDebianPackage,
    DOCKER_BUILDX_VERSION: inventory => inventory.systemTools.dockerBuildxDebianPackage,
    DOCKER_COMPOSE_VERSION: inventory => inventory.systemTools.dockerComposeDebianPackage,
  },
  'dotnet-stack': {
    DOTNET_SDK_VERSION: inventory => inventory.derivedImages.dotnetSdk,
    DOTNET_EF_VERSION: inventory => inventory.derivedImages.dotnetEf,
  },
  ...Object.fromEntries(Object.entries(FEATURE_HARNESS).map(([id, name]) => [id, harnessPins(name)])),
};
const featureFile = (id, file) => `../features/src/${id}/${file}`;
function featurePinsFile(id) {
  return featureFile(id, 'pins.env');
}
const featureGroup = (id, packages, harness = false) => ({
  id: `feature-${id}`, harness, packages, manifest: featureFile(id, 'package.json'), lockfile: featureFile(id, 'package-lock.json'),
});
const featureGroups = [
  ...Object.entries(FEATURE_NPM).map(([id, names]) => featureGroup(id, inventory => Object.fromEntries(names.map(name => [name, inventory.npmPackages[name]])))),
  ...Object.entries(FEATURE_HARNESS).map(([id, name]) => featureGroup(id, inventory => ({ [name]: inventory.harnessNpmPackages[name] }), true)),
];
// Each npm group and the package.json + lockfile derived from it. `harness` groups move with the harness updates.
const NPM_GROUPS = [
  { id: 'core', packages: inventory => inventory.npmPackages, manifest: PACKAGE_JSON, lockfile: LOCKFILE },
  { id: 'e2e', packages: inventory => inventory.e2eNpmPackages, manifest: E2E_PACKAGE_JSON, lockfile: E2E_LOCKFILE },
  { id: 'build', packages: inventory => inventory.buildNpmPackages, manifest: 'tools/build/package.json', lockfile: 'tools/build/package-lock.json' },
  ...Object.keys(HARNESSES).map(harnessGroup),
  ...featureGroups,
];
const BASE_DOCKERFILE = 'base/Dockerfile';
const FEATURES_CONFIG = '../agent-src/config/features.json';
const FEATURE_REGISTRY = 'ghcr.io/marxxxx/ai-dev-workflow';
const DERIVED_FILES = [...NPM_GROUPS.map(group => group.manifest), ...Object.keys(FEATURE_PINS).map(featurePinsFile), IMAGE_INVENTORY, 'Dockerfile', BASE_DOCKERFILE, DIND_OVERLAY, SKILLS_CONFIG];

export const EXIT_REFRESH_DUE = 3;

const DOCKERFILE_ARGS = {
  Dockerfile: {
    CORE_REFRESH: inventory => inventory.coreRefresh.date,
    UV_VERSION: inventory => inventory.systemTools.uv,
    SERENA_REVISION: inventory => inventory.sourceRevisions.serena,
    SUPERPOWERS_REVISION: inventory => inventory.sourceRevisions.superpowers,
    AZURE_CLI_VERSION: inventory => inventory.systemTools.azureCliDebianPackage,
    AZURE_DEVOPS_EXTENSION_VERSION: inventory => inventory.systemTools.azureDevOpsCliExtension,
    DOCKER_CLI_VERSION: inventory => inventory.systemTools.dockerCliDebianPackage,
    DOCKER_BUILDX_VERSION: inventory => inventory.systemTools.dockerBuildxDebianPackage,
    DOCKER_COMPOSE_VERSION: inventory => inventory.systemTools.dockerComposeDebianPackage,
    TEA_VERSION: inventory => inventory.systemTools.tea,
    DOTNET_SDK_VERSION: inventory => inventory.derivedImages.dotnetSdk,
    DOTNET_EF_VERSION: inventory => inventory.derivedImages.dotnetEf,
  },
  [BASE_DOCKERFILE]: {
    CORE_REFRESH: inventory => inventory.coreRefresh.date,
  },
};

const DOCKER_DEBIAN_PACKAGES = {
  dockerCeDebianPackage: 'docker-ce',
  containerdDebianPackage: 'containerd.io',
  dockerCliDebianPackage: 'docker-ce-cli',
  dockerBuildxDebianPackage: 'docker-buildx-plugin',
  dockerComposeDebianPackage: 'docker-compose-plugin',
};

// Tracked at the default branch HEAD, which is what the Dockerfile fetches by revision.
const SOURCE_REPOSITORIES = {
  serena: 'https://github.com/oraios/serena.git',
  superpowers: 'https://github.com/obra/superpowers.git',
};

const read = (dir, file) => readFileSync(path.join(dir, file), 'utf8');
// A derived file that does not exist yet (a new Feature's package.json, pins.env) is rendered from scratch.
const readCurrent = (dir, files) => Object.fromEntries(files.map(file => [file, existsSync(path.join(dir, file)) ? read(dir, file) : '']));
const writeDerived = (dir, file, text) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};
const toJson = value => `${JSON.stringify(value, null, 2)}\n`;
const sorted = object => Object.fromEntries(Object.entries(object).sort(([a], [b]) => a.localeCompare(b, 'en')));

export function readInventory(dir = DOCKER_DIR) {
  return JSON.parse(read(dir, INVENTORY));
}

function replaceLine(text, pattern, line, file) {
  if (!pattern.test(text)) throw new Error(`${file}: no line matching ${pattern} to pin`);
  return text.replace(pattern, () => line);
}

export function imageInventory(inventory) {
  return Object.fromEntries(IMAGE_INVENTORY_KEYS.map(key => [key, inventory[key]]));
}

export function renderPinsEnv(id, inventory) {
  const lines = Object.entries(FEATURE_PINS[id]).map(([key, value]) => `${key}=${value(inventory)}`).sort();
  return `# Derived from docker/${INVENTORY}: edit that, then run node docker/tools/inventory.mjs sync.\n${lines.join('\n')}\n`;
}

// package.json of a group that has none yet: private, named after the group, dependencies filled in below.
const stubManifest = group => ({ name: `adw-${group.id}`, version: '1.0.0', private: true, license: 'UNLICENSED' });

export function renderDerivedFiles(inventory, current) {
  const rendered = {};
  for (const group of NPM_GROUPS) {
    const value = current[group.manifest] ? JSON.parse(current[group.manifest]) : stubManifest(group);
    value.dependencies = sorted(group.packages(inventory));
    rendered[group.manifest] = toJson(value);
  }
  for (const id of Object.keys(FEATURE_PINS)) rendered[featurePinsFile(id)] = renderPinsEnv(id, inventory);
  rendered[IMAGE_INVENTORY] = toJson({
    $comment: `Derived from docker/${INVENTORY}: edit that, then run node docker/tools/inventory.mjs sync.`,
    ...imageInventory(inventory),
  });
  for (const [file, args] of Object.entries(DOCKERFILE_ARGS)) {
    let text = current[file];
    if (file === 'Dockerfile') {
      text = replaceLine(text, /^FROM [^\r\n]* AS core$/m, `FROM ${inventory.baseImage.reference} AS core`, file);
    } else if (file === BASE_DOCKERFILE) {
      text = replaceLine(text, /^FROM \S+$/m, `FROM ${inventory.baseImage.reference}`, file);
    }
    for (const [name, value] of Object.entries(args)) {
      text = replaceLine(text, new RegExp(`^ARG ${name}=[^\\r\\n]*`, 'm'), `ARG ${name}=${value(inventory)}`, file);
    }
    rendered[file] = text;
  }
  rendered[DIND_OVERLAY] = replaceLine(current[DIND_OVERLAY], /^ {4}image: docker:[^\r\n]*/m,
    `    image: ${inventory.dindImage.reference}`, DIND_OVERLAY);
  rendered[SKILLS_CONFIG] = toJson({
    $comment: `Derived from docker/${INVENTORY} (agentSkills): edit that, then run node docker/tools/inventory.mjs sync.`,
    ...inventory.agentSkills,
  });
  return rendered;
}

// Per-Feature semver: a content hash over everything below features/src/<id>/ (the version value of
// devcontainer-feature.json excluded) is kept in features/versions.json; a changed hash bumps the patch version.
// Only a dir with a devcontainer-feature.json is a Feature; one with just derived files is not yet.
// A node_modules there is a local install for the Feature's unit tests (git-ignored), never content.
const FEATURE_JSON = 'devcontainer-feature.json';
const VERSION_VALUE = /("version"\s*:\s*")[^"]*(")/;
const versionsFile = featuresDir => path.join(featuresDir, 'versions.json');

function featureFiles(dir, prefix = '') {
  return readdirSync(path.join(dir, prefix), { withFileTypes: true })
    .filter(entry => !(entry.isDirectory() && entry.name === 'node_modules'))
    .flatMap(entry => entry.isDirectory() ? featureFiles(dir, `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`])
    .sort();
}

export function featureHash(featureDir) {
  const hash = createHash('sha256');
  for (const file of featureFiles(featureDir)) {
    let content = readFileSync(path.join(featureDir, file), 'utf8');
    if (file === FEATURE_JSON) content = content.replace(VERSION_VALUE, (_, a, b) => `${a}0.0.0${b}`);
    hash.update(`${file}\0${content}\0`);
  }
  return `sha256:${hash.digest('hex')}`;
}

export function bumpPatch(version) {
  const [major, minor, patch] = version.split('.');
  return `${major}.${minor}.${Number(patch) + 1}`;
}

function featureIds(featuresDir) {
  const src = path.join(featuresDir, 'src');
  if (!existsSync(src)) return [];
  return readdirSync(src, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && existsSync(path.join(src, entry.name, FEATURE_JSON)))
    .map(entry => entry.name).sort();
}

export function readVersions(featuresDir) {
  const file = versionsFile(featuresDir);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
}

function writeFeatureVersion(featuresDir, id, version) {
  const file = path.join(featuresDir, 'src', id, FEATURE_JSON);
  const text = readFileSync(file, 'utf8');
  const next = text.replace(VERSION_VALUE, `$1${version}$2`);
  if (next !== text) writeFileSync(file, next);
}

function declaredVersion(featuresDir, id) {
  return JSON.parse(readFileSync(path.join(featuresDir, 'src', id, FEATURE_JSON), 'utf8')).version;
}

export function syncFeatureVersions(featuresDir) {
  const versions = readVersions(featuresDir);
  const ids = featureIds(featuresDir);
  const changed = Object.keys(versions).filter(id => !ids.includes(id));
  for (const id of changed) delete versions[id];
  for (const id of ids) {
    const hash = featureHash(path.join(featuresDir, 'src', id));
    const entry = versions[id];
    if (!entry) versions[id] = { version: '1.0.0', hash };
    else if (entry.hash !== hash) versions[id] = { version: bumpPatch(entry.version), hash };
    else if (declaredVersion(featuresDir, id) === entry.version) continue;
    writeFeatureVersion(featuresDir, id, versions[id].version);
    changed.push(id);
  }
  if (changed.length || !existsSync(versionsFile(featuresDir))) writeFileSync(versionsFile(featuresDir), toJson(sorted(versions)));
  return changed;
}

export function featureVersionDrift(featuresDir) {
  const versions = readVersions(featuresDir);
  const ids = featureIds(featuresDir);
  const drift = Object.keys(versions).filter(id => !ids.includes(id))
    .map(id => `features/versions.json: ${id} has no Feature in features/src; run sync`);
  for (const id of ids) {
    const entry = versions[id];
    if (entry?.hash !== featureHash(path.join(featuresDir, 'src', id))) drift.push(`features/versions.json: ${id} content changed; run sync`);
    if (entry && declaredVersion(featuresDir, id) !== entry.version) {
      drift.push(`features/src/${id}/${FEATURE_JSON}: version ${declaredVersion(featuresDir, id)} differs from features/versions.json (${entry.version}); run sync`);
    }
  }
  return drift;
}

export function renderFeaturesConfig(inventory, versions) {
  const { repository, digest } = inventory.publishedBase;
  return toJson({
    $comment: 'Derived from docker/tools/inventory.json and features/versions.json: edit those, then run node docker/tools/inventory.mjs sync.',
    registry: FEATURE_REGISTRY,
    base: digest ? `${repository}@${digest}` : null,
    devcontainerCli: inventory.buildNpmPackages['@devcontainers/cli'],
    features: Object.fromEntries(Object.entries(sorted(versions)).map(([id, entry]) => [id, entry.version])),
  });
}

const featuresDirOf = dir => path.join(dir, '..', 'features');

// features.json follows versions.json, so it is rendered after syncFeatureVersions, not with the other derived files.
function featuresConfigDrift(dir) {
  const rendered = renderFeaturesConfig(readInventory(dir), readVersions(featuresDirOf(dir)));
  const file = path.join(dir, FEATURES_CONFIG);
  const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
  return rendered === current ? [] : [`${FEATURES_CONFIG}: ${current === '' ? 'missing' : firstDifference(current, rendered)}`];
}

export function syncFeaturesConfig(dir = DOCKER_DIR) {
  const changed = syncFeatureVersions(featuresDirOf(dir));
  if (featuresConfigDrift(dir).length) {
    writeDerived(dir, FEATURES_CONFIG, renderFeaturesConfig(readInventory(dir), readVersions(featuresDirOf(dir))));
    changed.push(FEATURES_CONFIG);
  }
  return changed;
}

function firstDifference(actual, expected) {
  const actualLines = actual.split('\n');
  const expectedLines = expected.split('\n');
  const index = expectedLines.findIndex((line, i) => line !== actualLines[i]);
  return `expected "${expectedLines[index]?.trim()}", found "${actualLines[index]?.trim()}"`;
}

// `sync` regenerates a lockfile whose root dependencies differ from the inventory.
export function lockfileStale(packages, lock) {
  return !isDeepStrictEqual(sorted(lock.packages?.['']?.dependencies ?? {}), sorted(packages));
}

const readLockfile = (dir, group) => (existsSync(path.join(dir, group.lockfile)) ? JSON.parse(read(dir, group.lockfile)) : {});

function lockfileDrift(packages, lock, lockfile) {
  const drift = [];
  if (!isDeepStrictEqual(sorted(lock.packages?.['']?.dependencies ?? {}), sorted(packages))) {
    drift.push(`${lockfile}: root dependencies differ from ${INVENTORY}`);
  }
  for (const [name, spec] of Object.entries(packages)) {
    const resolved = lock.packages?.[`node_modules/${name}`]?.version;
    if (resolved !== versionOf(spec)) {
      drift.push(`${lockfile}: ${name} resolves to ${resolved ?? 'nothing'}, inventory pins ${versionOf(spec)}`);
    }
  }
  return drift;
}

function followerDrift(inventory, lock) {
  const drift = [];
  for (const [follower, target] of Object.entries(inventory.updatePolicy?.npmFollowDependency ?? {})) {
    const required = lock.packages?.[`node_modules/${target}`]?.dependencies?.[follower];
    if (required !== inventory.npmPackages[follower]) {
      drift.push(`${INVENTORY}: ${follower} ${inventory.npmPackages[follower]} must equal the version ${target} depends on (${required})`);
    }
  }
  return drift;
}

export function findDrift(dir = DOCKER_DIR) {
  const inventory = readInventory(dir);
  const current = readCurrent(dir, DERIVED_FILES);
  const rendered = renderDerivedFiles(inventory, current);
  const drift = DERIVED_FILES
    .filter(file => rendered[file] !== current[file])
    .map(file => `${file}: ${current[file] === '' ? 'missing' : firstDifference(current[file], rendered[file])}`);
  const locks = NPM_GROUPS.flatMap(group => lockfileDrift(group.packages(inventory), readLockfile(dir, group), group.lockfile));
  return [...drift, ...locks, ...followerDrift(inventory, JSON.parse(read(dir, LOCKFILE))), ...featureVersionDrift(featuresDirOf(dir)), ...featuresConfigDrift(dir)];
}

// The base image's npm, not the host's: lockfiles always come from the pinned npm.
export function lockfileCommand(inventory, dir, { uid, gid }) {
  return ['docker', ['run', '--rm', '-u', `${uid}:${gid}`, '-e', 'HOME=/tmp', '-v', `${dir}:/w`, '-w', '/w', '--entrypoint', 'npm',
    inventory.baseImage.reference, 'install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund']];
}

function generateLockfile(inventory, dir) {
  const [cmd, args] = lockfileCommand(inventory, dir, { uid: process.getuid?.() ?? 1000, gid: process.getgid?.() ?? 1000 });
  const result = spawnSync(cmd, args, { stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`npm install --package-lock-only in ${dir} failed with exit code ${result.status}`);
}

// Rewrites derived files; regenerates the lockfile when its root dependencies are stale,
// or from scratch (refreshing transitive dependencies) for the groups named in freshGroups.
export function syncDerivedFiles(dir = DOCKER_DIR, { regenerateLockfile = true, freshGroups = [], generateLockfile: generate = generateLockfile } = {}) {
  const inventory = readInventory(dir);
  const current = readCurrent(dir, DERIVED_FILES);
  const rendered = renderDerivedFiles(inventory, current);
  const changed = DERIVED_FILES.filter(file => rendered[file] !== current[file]);
  for (const file of changed) writeDerived(dir, file, rendered[file]);
  if (!regenerateLockfile) return changed;
  for (const group of NPM_GROUPS) {
    const file = path.join(dir, group.lockfile);
    const lock = readLockfile(dir, group);
    const fresh = freshGroups.includes(group.id);
    if (!fresh && !lockfileStale(group.packages(inventory), lock)) continue;
    if (fresh) rmSync(file, { force: true });
    generate(inventory, path.dirname(file));
    changed.push(group.lockfile);
  }
  return changed;
}

function numericParts(version) {
  return version.split(/[^0-9]+/).filter(Boolean).map(Number);
}

function compareVersions(a, b) {
  const left = numericParts(a);
  const right = numericParts(b);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

export function latestVersion(versions, { major } = {}) {
  const candidates = versions.filter(version => /^\d+\.\d+\.\d+$/.test(version)
    && (major === undefined || numericParts(version)[0] === major));
  if (!candidates.length) {
    throw new Error(`no stable version${major === undefined ? '' : ` in major ${major}`} among ${versions.join(', ')}`);
  }
  return candidates.sort(compareVersions).at(-1);
}

export function latestDebianVersion(packagesText, name, suffix) {
  const versions = packagesText.split(/\n\s*\n/)
    .filter(stanza => /^Package: (.+)$/m.exec(stanza)?.[1] === name)
    .map(stanza => /^Version: (.+)$/m.exec(stanza)?.[1])
    .filter(version => version?.endsWith(suffix));
  if (!versions.length) throw new Error(`no ${name} package ending in ${suffix}`);
  return versions.sort(compareVersions).at(-1);
}

function aliasTarget(name, spec) {
  return spec.startsWith('npm:') ? spec.slice(4, spec.lastIndexOf('@')) : name;
}

function withVersion(spec, version) {
  return spec.startsWith('npm:') ? `${spec.slice(0, spec.lastIndexOf('@'))}@${version}` : version;
}

// Returns one change per pin that has a newer upstream version, honoring updatePolicy.
export async function resolveUpdates(inventory, sources) {
  const policy = inventory.updatePolicy ?? {};
  const holds = policy.npmMajorHolds ?? {};
  const follows = policy.npmFollowDependency ?? {};
  const changes = [];
  const propose = (name, keyPath, from, to, extra = {}) => {
    if (!isDeepStrictEqual(from, to)) changes.push({ name, path: keyPath, from, to, ...extra });
  };

  // Keeps the tag, refreshes the digest and records the version the image declares in its env.
  const image = async (name, key, variable) => {
    const [repoTag] = inventory[name].reference.split('@');
    const { digest, env } = await sources.dockerImage(repoTag);
    if (!env[variable]) throw new Error(`${repoTag} does not declare ${variable}`);
    propose(name, [name], inventory[name], { reference: `${repoTag}@${digest}`, [key]: env[variable] });
  };
  await image('baseImage', 'node', 'NODE_VERSION');
  await image('dindImage', 'docker', 'DOCKER_VERSION');

  const packuments = new Map();
  const packument = name => {
    if (!packuments.has(name)) packuments.set(name, sources.npmPackument(name));
    return packuments.get(name);
  };
  const resolved = {};
  for (const group of ['npmPackages', 'harnessNpmPackages', 'e2eNpmPackages', 'buildNpmPackages']) {
    for (const [name, spec] of Object.entries(inventory[group] ?? {})) {
      if (follows[name]) continue;
      const document = await packument(aliasTarget(name, spec));
      resolved[name] = holds[name] === undefined
        ? document['dist-tags'].latest
        : latestVersion(Object.keys(document.versions), { major: holds[name] });
      propose(name, [group, name], spec, withVersion(spec, resolved[name]));
    }
  }
  for (const [name, target] of Object.entries(follows)) {
    if (!(name in inventory.npmPackages)) continue;
    const required = (await packument(target)).versions[resolved[target]]?.dependencies?.[name];
    if (!/^\d[\w.-]*$/.test(required ?? '')) {
      throw new Error(`${target}@${resolved[target]} does not pin an exact ${name} version (found ${required})`);
    }
    propose(name, ['npmPackages', name], inventory.npmPackages[name], required, { follows: target });
  }

  propose('uv', ['systemTools', 'uv'], inventory.systemTools.uv,
    (await sources.githubLatestRelease('astral-sh/uv')).replace(/^v/, ''));
  propose('tea', ['systemTools', 'tea'], inventory.systemTools.tea,
    (await sources.giteaLatestRelease('https://gitea.com', 'gitea/tea')).replace(/^v/, ''));
  const azureCli = inventory.systemTools.azureCliDebianPackage;
  const suffix = /~[^~]+$/.exec(azureCli)?.[0] ?? '';
  propose('azureCliDebianPackage', ['systemTools', 'azureCliDebianPackage'], azureCli,
    latestDebianVersion(await sources.debianPackages(suffix.slice(1)), 'azure-cli', suffix));
  const dockerDistribution = /~([^~]+)$/.exec(inventory.systemTools.dockerCliDebianPackage)?.[1] ?? '';
  const dockerPackages = await sources.dockerDebianPackages(dockerDistribution);
  for (const [name, debianPackage] of Object.entries(DOCKER_DEBIAN_PACKAGES)) {
    const current = inventory.systemTools[name];
    const pinnedSuffix = /~debian[^~]*~[^~]+$/.exec(current)?.[0] ?? '';
    propose(name, ['systemTools', name], current, latestDebianVersion(dockerPackages, debianPackage, pinnedSuffix));
  }
  propose('azureDevOpsCliExtension', ['systemTools', 'azureDevOpsCliExtension'], inventory.systemTools.azureDevOpsCliExtension,
    latestVersion(await sources.azureCliExtensionVersions('azure-devops')));
  for (const [name, url] of Object.entries(SOURCE_REPOSITORIES)) {
    propose(name, ['sourceRevisions', name], inventory.sourceRevisions[name], await sources.gitHead(url));
  }
  propose('skills', ['agentSkills', 'cli'], inventory.agentSkills.cli, (await packument('skills'))['dist-tags'].latest);
  for (const [name, skill] of Object.entries(inventory.agentSkills.skills)) {
    propose(name, ['agentSkills', 'skills', name, 'revision'], skill.revision,
      await sources.gitHead(`https://github.com/${skill.repository}.git`));
  }
  // No published base image yet (the package does not exist): nothing to pin.
  const digest = await sources.ghcrImageDigest(inventory.publishedBase.repository, 'latest');
  if (digest) propose('publishedBase', ['publishedBase'], inventory.publishedBase, { ...inventory.publishedBase, digest });
  const channel = policy.dotnetChannel ?? inventory.derivedImages.dotnetSdk.split('.').slice(0, 2).join('.');
  propose('dotnetSdk', ['derivedImages', 'dotnetSdk'], inventory.derivedImages.dotnetSdk, await sources.dotnetLatestSdk(channel));
  const efVersions = (await sources.nugetVersions('dotnet-ef')).filter(version => version.startsWith(`${channel}.`));
  propose('dotnetEf', ['derivedImages', 'dotnetEf'], inventory.derivedImages.dotnetEf, latestVersion(efVersions));
  return changes;
}

export function inventoryNames(inventory) {
  return ['baseImage', 'dindImage', 'publishedBase', ...Object.keys(inventory.npmPackages), ...Object.keys(inventory.harnessNpmPackages ?? {}), ...Object.keys(inventory.e2eNpmPackages ?? {}),
    ...Object.keys(inventory.buildNpmPackages ?? {}),
    ...Object.keys(inventory.systemTools), ...Object.keys(inventory.sourceRevisions), ...Object.keys(inventory.derivedImages),
    'skills', ...Object.keys(inventory.agentSkills.skills)];
}

// Narrows changes to the named pins; dependents (npmFollowDependency) move with their target.
export function selectChanges(changes, names, knownNames = changes.map(change => change.name)) {
  if (!names?.length) return changes;
  const unknown = names.filter(name => !knownNames.includes(name));
  if (unknown.length) throw new Error(`unknown pin: ${unknown.join(', ')}`);
  return changes.filter(change => names.includes(change.name) || names.includes(change.follows));
}

export function applyChanges(inventory, changes) {
  const next = structuredClone(inventory);
  for (const { path: keyPath, to } of changes) {
    const parent = keyPath.slice(0, -1).reduce((node, key) => node[key], next);
    parent[keyPath.at(-1)] = structuredClone(to);
  }
  return next;
}

// An audit that could not run must fail loudly: JSON without `vulnerabilities` (e.g. an unreachable
// registry prints {"message", "error"}) is not "no advisories".
export function parseAuditOutput(result, dir) {
  if (result.error) throw new Error(`npm audit in ${dir} could not run: ${result.error.message}`);
  let audit;
  try {
    audit = JSON.parse(result.stdout);
  } catch {
    throw new Error(`npm audit in ${dir} did not print JSON: ${(result.stderr || result.stdout || '').trim().slice(0, 300)}`);
  }
  if (audit?.error || typeof audit?.vulnerabilities !== 'object' || audit.vulnerabilities === null) {
    throw new Error(`npm audit in ${dir} failed: ${audit?.message ?? audit?.error?.summary ?? audit?.error?.code ?? 'no vulnerabilities report'}`);
  }
  return audit;
}

export function createSources(fetchImpl = globalThis.fetch) {
  async function get(url, headers = {}) {
    const response = await fetchImpl(url, { headers });
    if (!response.ok) throw new Error(`GET ${url}: HTTP ${response.status}`);
    return response;
  }
  const getJson = async (url, headers) => (await get(url, headers)).json();
  return {
    npmPackument: name => getJson(`https://registry.npmjs.org/${name}`, { Accept: 'application/vnd.npm.install-v1+json' }),
    async dockerImage(repoTag) {
      const [repository, tag] = repoTag.split(':');
      if (repository.split('/')[0].includes('.')) throw new Error(`only Docker Hub base images can be resolved: ${repoTag}`);
      const name = repository.includes('/') ? repository : `library/${repository}`;
      const { token } = await getJson(`https://auth.docker.io/token?service=registry.docker.io&scope=repository:${name}:pull`);
      const auth = { Authorization: `Bearer ${token}` };
      const registry = `https://registry-1.docker.io/v2/${name}`;
      const indexResponse = await get(`${registry}/manifests/${tag}`, {
        ...auth, Accept: 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json',
      });
      const digest = indexResponse.headers.get('docker-content-digest');
      const platform = (await indexResponse.json()).manifests
        ?.find(entry => entry.platform?.os === 'linux' && entry.platform?.architecture === 'amd64');
      if (!digest || !platform) throw new Error(`${repoTag} is not a multi-platform image index with linux/amd64`);
      const manifest = await getJson(`${registry}/manifests/${platform.digest}`, { ...auth, Accept: platform.mediaType });
      const config = await getJson(`${registry}/blobs/${manifest.config.digest}`, auth);
      const env = Object.fromEntries((config.config.Env ?? []).map(entry => [entry.slice(0, entry.indexOf('=')), entry.slice(entry.indexOf('=') + 1)]));
      return { digest, env };
    },
    async gitHead(url) {
      const result = spawnSync('git', ['ls-remote', url, 'HEAD'], { encoding: 'utf8' });
      const sha = result.status === 0 ? result.stdout.split(/\s/)[0] : '';
      if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`git ls-remote ${url} HEAD failed: ${result.stderr}`);
      return sha;
    },
    async githubLatestRelease(repository) {
      const headers = { Accept: 'application/vnd.github+json' };
      if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
      return (await getJson(`https://api.github.com/repos/${repository}/releases/latest`, headers)).tag_name;
    },
    async giteaLatestRelease(host, repository) {
      return (await getJson(`${host}/api/v1/repos/${repository}/releases/latest`)).tag_name;
    },
    ghcrImageDigest: (repository, tag) => manifestDigest(fetchImpl, repository, tag),
    async debianPackages(distribution) {
      const url = `https://packages.microsoft.com/repos/azure-cli/dists/${distribution}/main/binary-amd64/Packages.gz`;
      return gunzipSync(Buffer.from(await (await get(url)).arrayBuffer())).toString('utf8');
    },
    async dockerDebianPackages(distribution) {
      const url = `https://download.docker.com/linux/debian/dists/${distribution}/stable/binary-amd64/Packages.gz`;
      return gunzipSync(Buffer.from(await (await get(url)).arrayBuffer())).toString('utf8');
    },
    async azureCliExtensionVersions(name) {
      const index = await getJson('https://azcliextensionsync.blob.core.windows.net/index1/index.json');
      return (index.extensions?.[name] ?? []).map(entry => entry.metadata?.version).filter(Boolean);
    },
    async nugetVersions(name) {
      return (await getJson(`https://api.nuget.org/v3-flatcontainer/${name.toLowerCase()}/index.json`)).versions;
    },
    async dotnetLatestSdk(channel) {
      const url = `https://dotnetcli.blob.core.windows.net/dotnet/release-metadata/${channel}/releases.json`;
      return (await getJson(url))['latest-sdk'];
    },
    nodeReleases: () => getJson('https://nodejs.org/dist/index.json'),
    // npm audit exits non-zero when it finds vulnerabilities, so the exit code says nothing; stdout does.
    async npmAudit(dir) {
      const result = spawnSync('npm', ['audit', '--package-lock-only', '--omit=dev', '--json'], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      return parseAuditOutput(result, dir);
    },
  };
}

function describe(value) {
  if (typeof value !== 'object') return value;
  const { reference, ...versions } = value;
  return `${reference} (${Object.entries(versions).map(([name, version]) => `${name} ${version}`).join(', ')})`;
}

function printChanges(changes) {
  const width = Math.max(...changes.map(change => change.name.length));
  for (const change of changes) {
    console.log(`  ${change.name.padEnd(width)}  ${describe(change.from)} -> ${describe(change.to)}`);
  }
}

function reportDrift(drift) {
  if (!drift.length) {
    console.log(`Tool pins are in sync with ${INVENTORY}.`);
    return 0;
  }
  for (const line of drift) console.error(`drift: ${line}`);
  console.error(`Edit only ${INVENTORY}, then run: node docker/tools/inventory.mjs sync`);
  return 1;
}

const SEVERITY_RANK = { low: 0, moderate: 1, high: 2, critical: 3 };
const DAY_MS = 86400000;
// The lockfiles whose advisories decide the core refresh: the core one and every non-harness Feature's.
const auditDirs = dir => [LOCKFILE, ...featureGroups.filter(group => !group.harness).map(group => group.lockfile)]
  .map(lockfile => path.dirname(path.join(dir, lockfile)));
async function auditAdvisories(sources, dir, minSeverity) {
  const found = new Map();
  for (const auditDir of auditDirs(dir)) {
    for (const advisory of npmAuditAdvisories(await sources.npmAudit(auditDir), minSeverity)) found.set(advisory.id, found.get(advisory.id) ?? advisory);
  }
  return [...found.values()];
}

const USAGE = 'usage: node docker/tools/inventory.mjs check | sync | outdated [--json] | update [--harnesses | --core | --only name,...]';

class UsageError extends Error {}

export function pinGroup(change) {
  const root = change.path[0];
  if (root === 'harnessNpmPackages') return 'harness';
  if (root === 'e2eNpmPackages' || root === 'agentSkills') return 'other';
  // buildNpmPackages and publishedBase belong to the core refresh.
  return 'core';
}

export function npmAuditAdvisories(audit, minSeverity = 'high') {
  const threshold = SEVERITY_RANK[minSeverity] ?? SEVERITY_RANK.high;
  const found = new Map();
  for (const vulnerability of Object.values(audit?.vulnerabilities ?? {})) {
    for (const via of vulnerability.via ?? []) {
      if (typeof via !== 'object' || (SEVERITY_RANK[via.severity] ?? -1) < threshold) continue;
      const id = via.url?.split('/').filter(Boolean).at(-1) ?? `npm-${via.source}`;
      if (!found.has(id)) found.set(id, { source: 'npm', package: via.name ?? vulnerability.name, severity: via.severity, id, title: via.title, url: via.url });
    }
  }
  return [...found.values()];
}

export function nodeSecurityAdvisories(releases, pinned, available) {
  const major = numericParts(pinned)[0];
  return releases
    .filter(release => release.security && numericParts(release.version)[0] === major)
    .map(release => release.version.replace(/^v/, ''))
    .filter(version => compareVersions(version, pinned) > 0 && compareVersions(version, available) <= 0)
    .sort(compareVersions)
    .map(version => ({
      source: 'node', package: 'node', severity: 'security-release', id: `node-v${version}`,
      title: `Node.js ${version} security release`, url: `https://nodejs.org/en/blog/release/v${version}`,
    }));
}

const utcDay = date => Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
const isoDay = date => date.toISOString().slice(0, 10);

export function coreRefreshStatus({ inventory, today, advisories }) {
  const intervalDays = inventory.updatePolicy?.coreRefreshIntervalDays ?? 7;
  const last = inventory.coreRefresh?.date;
  const openAdvisories = inventory.coreRefresh?.openAdvisories ?? [];
  const reasons = [];
  if (!last) {
    reasons.push('never refreshed');
  } else {
    const days = Math.round((utcDay(today) - Date.parse(`${last}T00:00:00Z`)) / DAY_MS);
    if (days >= intervalDays) reasons.push(`interval: last refresh ${last}, ${days} days ago (interval ${intervalDays} days)`);
  }
  for (const advisory of advisories) {
    if (!openAdvisories.includes(advisory.id)) reasons.push(`advisory: ${advisory.id} ${advisory.package} (${advisory.severity})`);
  }
  return { due: reasons.length > 0, reasons, last, intervalDays, openAdvisories };
}

export function outdatedReport({ inventory, changes, advisories, today }) {
  const open = inventory.coreRefresh?.openAdvisories ?? [];
  return {
    harness: changes.filter(change => pinGroup(change) === 'harness'),
    core: changes.filter(change => pinGroup(change) === 'core'),
    other: changes.filter(change => pinGroup(change) === 'other'),
    advisories: advisories.map(advisory => ({ ...advisory, open: open.includes(advisory.id) })),
    coreRefresh: coreRefreshStatus({ inventory, today, advisories }),
  };
}

export function parseUpdateArgs(args) {
  const parsed = { group: 'all', only: [], json: false };
  const selectors = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--harnesses') selectors.push('harnesses');
    else if (arg === '--core') selectors.push('core');
    else if (arg === '--only') {
      selectors.push('only');
      parsed.only = (args[++i] ?? '').split(',').filter(Boolean);
      if (!parsed.only.length) throw new UsageError(`${USAGE}\n--only needs a comma-separated list of pins`);
    } else if (arg === '--json') parsed.json = true;
    else throw new UsageError(USAGE);
  }
  if (selectors.length > 1) throw new UsageError(`${USAGE}\n--harnesses, --core and --only exclude each other`);
  if (selectors.length) parsed.group = selectors[0];
  return parsed;
}

async function collectAdvisories({ inventory, changes, sources, dir }) {
  const minSeverity = inventory.updatePolicy?.auditMinSeverity ?? 'high';
  const pinned = inventory.baseImage.node;
  const available = changes.find(change => change.name === 'baseImage')?.to.node ?? pinned;
  return [
    ...await auditAdvisories(sources, dir, minSeverity),
    ...nodeSecurityAdvisories(await sources.nodeReleases(), pinned, available),
  ];
}

function printAdvisory(advisory) {
  console.log(`  ${advisory.id}  ${advisory.package} (${advisory.severity})${advisory.title ? `  ${advisory.title}` : ''}${advisory.open ? '  [open since the last refresh]' : ''}`);
  if (advisory.url) console.log(`    ${advisory.url}`);
}

export async function runOutdated({ inventory, sources, today = new Date(), json = false, dir = DOCKER_DIR }) {
  const changes = await resolveUpdates(inventory, sources);
  const advisories = await collectAdvisories({ inventory, changes, sources, dir });
  const report = outdatedReport({ inventory, changes, advisories, today });
  const code = json && report.coreRefresh.due ? EXIT_REFRESH_DUE : 0;
  if (json) return { output: JSON.stringify(report, null, 2), code };
  const lines = [];
  const capture = fn => { const log = console.log; console.log = (...parts) => lines.push(parts.join(' ')); try { fn(); } finally { console.log = log; } };
  capture(() => {
    for (const [title, list] of [['Harness updates', report.harness], ['Core updates', report.core], ['Outside the image', report.other]]) {
      if (!list.length) continue;
      console.log(`${title}:`);
      printChanges(list);
    }
    if (!changes.length) console.log('All pins are current.');
    if (report.advisories.length) {
      console.log('Advisories:');
      report.advisories.forEach(printAdvisory);
    }
    const { due, reasons, last, intervalDays } = report.coreRefresh;
    const days = last && Math.round((utcDay(today) - Date.parse(`${last}T00:00:00Z`)) / DAY_MS);
    console.log(due ? `Core refresh: due (${reasons.join('; ')})` : `Core refresh: not due (last ${last}, ${days} days ago, interval ${intervalDays} days)`);
  });
  return { output: lines.join('\n'), code };
}

export async function runUpdate({ dir = DOCKER_DIR, args, sources, today = new Date(), generateLockfile: generate }) {
  const { group, only, json } = parseUpdateArgs(args);
  if (json) throw new UsageError(`${USAGE}\n--json is only for outdated`);
  const inventory = readInventory(dir);
  const all = await resolveUpdates(inventory, sources);
  const touchesCore = group === 'all' || group === 'core';
  const inScope = {
    all: all, only: selectChanges(all, only, inventoryNames(inventory)),
    harnesses: all.filter(change => pinGroup(change) !== 'core'), core: all.filter(change => pinGroup(change) === 'core'),
  }[group];
  if (inScope.length) {
    console.log('Updating:');
    printChanges(inScope);
  } else {
    console.log('All selected pins are current.');
  }
  const next = applyChanges(inventory, inScope);
  if (touchesCore) next.coreRefresh = { date: isoDay(today), openAdvisories: [] };
  writeFileSync(path.join(dir, INVENTORY), toJson(next));
  const freshGroups = {
    all: NPM_GROUPS.map(npmGroup => npmGroup.id), only: [],
    core: NPM_GROUPS.filter(npmGroup => !npmGroup.harness && npmGroup.id !== 'e2e').map(npmGroup => npmGroup.id),
    harnesses: NPM_GROUPS.filter(npmGroup => npmGroup.harness || npmGroup.id === 'e2e').map(npmGroup => npmGroup.id),
  }[group];
  syncDerivedFiles(dir, { freshGroups, generateLockfile: generate });
  syncFeaturesConfig(dir);
  if (touchesCore) {
    const minSeverity = next.updatePolicy?.auditMinSeverity ?? 'high';
    const remaining = await auditAdvisories(sources, dir, minSeverity);
    next.coreRefresh.openAdvisories = remaining.map(advisory => advisory.id);
    writeFileSync(path.join(dir, INVENTORY), toJson(next));
    if (remaining.length) {
      console.log('Advisories the refresh could not fix:');
      remaining.forEach(printAdvisory);
    }
  }
  const status = reportDrift(findDrift(dir));
  if (status === 0) console.log('Next: review release notes, then run node docker/build.mjs and bash docker/verify-runtime.sh');
  return status;
}

async function main([command = 'check', ...args]) {
  switch (command) {
    case 'check':
      return reportDrift(findDrift());
    case 'sync': {
      const changed = [...syncDerivedFiles(), ...syncFeaturesConfig()];
      console.log(changed.length ? `Rewrote ${changed.join(', ')}.` : 'Nothing to rewrite.');
      return reportDrift(findDrift());
    }
    case 'outdated': {
      const { group, json } = parseUpdateArgs(args);
      if (group !== 'all') throw new UsageError(`${USAGE}\noutdated takes only --json`);
      const { output, code } = await runOutdated({ inventory: readInventory(), sources: createSources(), today: new Date(), json });
      console.log(output);
      return code;
    }
    case 'update':
      return runUpdate({ args, sources: createSources(), today: new Date() });
    default:
      console.error(USAGE);
      return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // outdated/update fire many requests at once. Node gives each address a 250 ms connect
  // attempt by default, which a distant host such as gitea.com (~200 ms connect over IPv4,
  // no IPv6 route) overruns under that load and fails with ETIMEDOUT.
  setDefaultAutoSelectFamilyAttemptTimeout(5000);
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, error => {
    console.error(error.message);
    process.exitCode = error instanceof UsageError ? 2 : 1;
  });
}
