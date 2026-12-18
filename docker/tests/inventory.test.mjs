import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { manifestDigest } from '../tools/ghcr.mjs';
import {
  applyChanges, findDrift, latestDebianVersion, latestVersion, lockfileCommand, lockfileStale, renderDerivedFiles,
  HARNESSES, versionOf, resolveUpdates, renderPinsEnv, FEATURE_IDS, FEATURE_NPM, FEATURE_PINS, selectChanges, syncDerivedFiles,
  EXIT_REFRESH_DUE, pinGroup, npmAuditAdvisories, nodeSecurityAdvisories, coreRefreshStatus, outdatedReport,
  parseUpdateArgs, parseAuditOutput, runOutdated, runUpdate,
  featureHash, bumpPatch, syncFeatureVersions, featureVersionDrift, renderFeaturesConfig, readVersions, latestFinalRelease, inventoryNames, syncFeatureVersionsAndConfig,
} from '../tools/inventory.mjs';

const dockerDir = fileURLToPath(new URL('..', import.meta.url));
// The third-party agent skills that adw init/upgrade install into consuming projects.
const skillsConfig = '../agent-src/config/skills.json';
// The ACP layer adw e2e builds on a project's dev image (e2e/local/image), derived from e2eNpmPackages.
const e2ePackage = '../e2e/local/image/package.json';
const e2eLockfile = '../e2e/local/image/package-lock.json';
const harnessFeatures = ['claude-code', 'codex', 'opencode'];
const featureFiles = [
  ...[...Object.keys(FEATURE_NPM), ...harnessFeatures].flatMap(id => [`../features/src/${id}/package.json`, `../features/src/${id}/package-lock.json`]),
  ...Object.keys(FEATURE_PINS).map(id => `../features/src/${id}/pins.env`),
];
const featuresConfig = '../agent-src/config/features.json';
const pinnedFiles = [featuresConfig, '../features/versions.json', 'base/Dockerfile', skillsConfig, e2ePackage, e2eLockfile,
  'tools/inventory.json', 'tools/build/package.json', 'tools/build/package-lock.json', ...featureFiles];

function fixture(t) {
  const base = mkdtempSync(path.join(tmpdir(), 'agent-inventory-'));
  const root = path.join(base, 'docker');
  // Whole Features, so versions.json matches them (an entry without its Feature is drift).
  cpSync(path.join(dockerDir, '../features/src'), path.join(base, 'features/src'), {
    recursive: true, filter: source => !source.split(path.sep).includes('node_modules'),
  });
  for (const file of pinnedFiles) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    cpSync(path.join(dockerDir, file), path.join(root, file));
  }
  t.after(() => rmSync(base, { recursive: true, force: true }));
  return root;
}

function editJson(file, edit) {
  const value = JSON.parse(readFileSync(file, 'utf8'));
  edit(value);
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

test('the committed pins agree with the inventory', () => {
  assert.deepEqual(findDrift(dockerDir), []);
});

test('reports each derived file that disagrees with the inventory', t => {
  const root = fixture(t);
  editJson(path.join(root, 'tools/inventory.json'), inventory => {
    inventory.systemTools.uv = '9.9.9';
    inventory.npmPackages.yarn = '9.9.9';
  });
  const drift = findDrift(root).join('\n');
  assert.match(drift, /features\/src\/serena\/pins\.env.*UV_VERSION/);
  assert.match(drift, /features\/src\/node-stack\/package\.json/);
  assert.match(drift, /features\/src\/node-stack\/package-lock\.json/);
});

// The retired image's files (docker/Dockerfile, the core tools/package.json + lockfile, the harness ones,
// tools/image-inventory.json) are absent from the fixture: nothing reads or derives them any more.
test('findDrift no longer reads docker/Dockerfile or tools/package-lock.json', t => {
  const root = fixture(t);
  for (const file of ['Dockerfile', 'tools/package.json', 'tools/package-lock.json', 'tools/image-inventory.json', 'tools/harness']) {
    assert.ok(!existsSync(path.join(root, file)), file);
  }
  assert.deepEqual(findDrift(root), []);
  assert.deepEqual(syncDerivedFiles(root, { regenerateLockfile: false }), []);
  assert.ok(!existsSync(path.join(root, 'Dockerfile')));
});

test('harness CLIs are pinned in their own group, one Feature lockfile each', () => {
  const inventory = JSON.parse(readFileSync(path.join(dockerDir, 'tools/inventory.json'), 'utf8'));
  assert.deepEqual(Object.keys(inventory.harnessNpmPackages).sort(), ['@anthropic-ai/claude-code', '@openai/codex', '@opencode/cli']);
  assert.deepEqual(Object.values(HARNESSES).filter(name => name in inventory.harnessNpmPackages).sort(), Object.keys(inventory.harnessNpmPackages).sort());
  assert.deepEqual(Object.keys(inventory.harnessPyPackages), ['mistral-vibe']);
  assert.equal(HARNESSES.vibe, 'mistral-vibe');
  for (const name of Object.keys(inventory.harnessNpmPackages)) assert.ok(!(name in inventory.npmPackages), name);
  for (const id of harnessFeatures) {
    const manifest = JSON.parse(readFileSync(path.join(dockerDir, `../features/src/${id}/package.json`), 'utf8'));
    assert.equal(Object.keys(manifest.dependencies).length, 1, id);
  }
});

test('versionOf strips an npm alias', () => {
  assert.equal(versionOf('npm:typescript@5.9.3'), '5.9.3');
  assert.equal(versionOf('2.1.0'), '2.1.0');
});

test('reports a harness lockfile that disagrees with the inventory', t => {
  const root = fixture(t);
  editJson(path.join(root, 'tools/inventory.json'), inventory => { inventory.harnessNpmPackages['@openai/codex'] = '9.9.9'; });
  const drift = findDrift(root).join('\n');
  assert.match(drift, /features\/src\/codex\/package\.json/);
  assert.match(drift, /features\/src\/codex\/package-lock\.json/);
});

test('an e2e or skill bump changes no Feature file', t => {
  const root = fixture(t);
  const render = () => {
    const inventory = JSON.parse(readFileSync(path.join(root, 'tools/inventory.json'), 'utf8'));
    const current = Object.fromEntries(pinnedFiles.map(file => [file, readFileSync(path.join(root, file), 'utf8')]));
    const rendered = renderDerivedFiles(inventory, current);
    return Object.fromEntries(Object.entries(rendered).filter(([file]) => file.startsWith('../features/')));
  };
  const before = render();
  editJson(path.join(root, 'tools/inventory.json'), inventory => {
    inventory.e2eNpmPackages.acpx = '9.9.9';
    inventory.agentSkills.cli = '9.9.9';
  });
  assert.deepEqual(render(), before);
});

test('the ACP packages are e2e-only pins', () => {
  const inventory = JSON.parse(readFileSync(path.join(dockerDir, 'tools/inventory.json'), 'utf8'));
  assert.deepEqual(Object.keys(inventory.e2eNpmPackages).sort(),
    ['@agentclientprotocol/claude-agent-acp', '@agentclientprotocol/codex-acp', 'acpx']);
  for (const name of Object.keys(inventory.e2eNpmPackages)) assert.ok(!(name in inventory.npmPackages), name);
});

test('reports an e2e package.json and lockfile that disagree with the inventory', t => {
  const root = fixture(t);
  let pinned;
  editJson(path.join(root, 'tools/inventory.json'), inventory => { pinned = inventory.e2eNpmPackages.acpx; inventory.e2eNpmPackages.acpx = '9.9.9'; });
  const drift = findDrift(root).join('\n');
  assert.match(drift, /e2e\/local\/image\/package\.json/);
  assert.ok(drift.includes(`e2e/local/image/package-lock.json: acpx resolves to ${pinned}, inventory pins 9.9.9`), drift);
});

test('sync rewrites the e2e package.json from the inventory', t => {
  const root = fixture(t);
  editJson(path.join(root, 'tools/inventory.json'), inventory => { inventory.e2eNpmPackages.acpx = '9.9.9'; });
  syncDerivedFiles(root, { regenerateLockfile: false });
  const manifest = JSON.parse(readFileSync(path.join(root, e2ePackage), 'utf8'));
  assert.equal(manifest.dependencies.acpx, '9.9.9');
});

test('a lockfile is stale when its root dependencies differ', () => {
  const root = { packages: { '': { dependencies: { acpx: '1.0.0' } }, 'node_modules/acpx': { version: '1.0.0' } } };
  assert.equal(lockfileStale({ acpx: '1.0.0' }, root), false);
  assert.equal(lockfileStale({ acpx: '2.0.0' }, root), true);
  assert.equal(lockfileStale({ acpx: '1.0.0' }, {}), true, 'missing lockfile');
});

test('lockfiles are generated with the base image npm, as the host user', () => {
  const inventory = { baseImage: { reference: 'node:24-bookworm-slim@sha256:abc' } };
  assert.deepEqual(lockfileCommand(inventory, '/d/tools', { uid: 1001, gid: 1002 }), ['docker', [
    'run', '--rm', '-u', '1001:1002', '-e', 'HOME=/tmp', '-v', '/d/tools:/w', '-w', '/w', '--entrypoint', 'npm',
    'node:24-bookworm-slim@sha256:abc', 'install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund']]);
});

test('reports a skills config that disagrees with the inventory', t => {
  const root = fixture(t);
  editJson(path.join(root, 'tools/inventory.json'), inventory => {
    inventory.agentSkills.skills['show-me'].revision = 'e'.repeat(40);
  });
  assert.match(findDrift(root).join('\n'), /skills\.json/);
});

test('sync rewrites the skills config from the inventory', t => {
  const root = fixture(t);
  editJson(path.join(root, 'tools/inventory.json'), inventory => {
    inventory.agentSkills.cli = '9.9.9';
    inventory.agentSkills.skills['show-me'].revision = 'e'.repeat(40);
  });
  syncDerivedFiles(root, { regenerateLockfile: false });
  const skills = JSON.parse(readFileSync(path.join(root, skillsConfig), 'utf8'));
  assert.equal(skills.cli, '9.9.9');
  assert.equal(skills.skills['show-me'].revision, 'e'.repeat(40));
  assert.equal(skills.skills['show-me'].repository, 'humanlayer/skills');
  assert.deepEqual(findDrift(root), []);
});

test('sync rewrites the Feature pins and the base FROM from the inventory', t => {
  const root = fixture(t);
  editJson(path.join(root, 'tools/inventory.json'), inventory => {
    inventory.baseImage.reference = 'node:24-bookworm-slim@sha256:abc';
    inventory.systemTools.uv = '9.9.9';
    inventory.systemTools.azureDevOpsCliExtension = '8.8.8';
    inventory.systemTools.tea = '7.7.7';
    inventory.sourceRevisions.serena = 'f'.repeat(40);
    inventory.derivedImages.dotnetSdk = '10.0.999';
    inventory.derivedImages.dotnetEf = '10.0.99';
    inventory.systemTools.dockerCliDebianPackage = '5:99.0.0-1~debian.12~bookworm';
  });
  syncDerivedFiles(root, { regenerateLockfile: false });
  const pins = id => readFileSync(path.join(root, `../features/src/${id}/pins.env`), 'utf8');
  assert.match(readFileSync(path.join(root, 'base/Dockerfile'), 'utf8'), /^FROM node:24-bookworm-slim@sha256:abc$/m);
  assert.match(pins('serena'), /^UV_VERSION=9\.9\.9$/m);
  assert.match(pins('serena'), new RegExp(`^SERENA_REVISION=${'f'.repeat(40)}$`, 'm'));
  assert.match(pins('azure-cli'), /^AZURE_DEVOPS_EXTENSION_VERSION=8\.8\.8$/m);
  assert.match(pins('tea'), /^TEA_VERSION=7\.7\.7$/m);
  assert.match(pins('dotnet-stack'), /^DOTNET_SDK_VERSION=10\.0\.999$/m);
  assert.match(pins('dotnet-stack'), /^DOTNET_EF_VERSION=10\.0\.99$/m);
  assert.match(pins('docker-in-docker'), /^DOCKER_CLI_VERSION=5:99\.0\.0-1~debian\.12~bookworm$/m);
  syncFeatureVersionsAndConfig(root); // the Feature versions follow their changed pins.env, as `inventory.mjs sync` does
  assert.deepEqual(findDrift(root), []);
});

test('rendering fails closed when a pinned ARG is missing', t => {
  const root = fixture(t);
  const inventory = JSON.parse(readFileSync(path.join(root, 'tools/inventory.json'), 'utf8'));
  const current = Object.fromEntries(pinnedFiles.map(file => [file, readFileSync(path.join(root, file), 'utf8')]));
  current['base/Dockerfile'] = current['base/Dockerfile'].replace(/^ARG CORE_REFRESH=.*\n/m, '');
  assert.throws(() => renderDerivedFiles(inventory, current), /CORE_REFRESH/);
});

test('detects a playwright pin that diverges from the MCP dependency', t => {
  const root = fixture(t);
  editJson(path.join(root, '../features/src/playwright/package-lock.json'), lock => {
    lock.packages['node_modules/@playwright/mcp'].dependencies.playwright = '0.0.1';
  });
  assert.match(findDrift(root).join('\n'), /playwright.*@playwright\/mcp/);
});

test('picks the highest stable version, optionally within a major', () => {
  assert.equal(latestVersion(['1.2.3', '1.10.0', '2.0.0-beta.1', '1.9.9']), '1.10.0');
  assert.equal(latestVersion(['1.5.0', '2.1.0', '1.4.9'], { major: 1 }), '1.5.0');
  assert.throws(() => latestVersion(['2.0.0'], { major: 1 }), /no stable version/);
});

test('picks the highest Debian package version for the pinned distribution', () => {
  const packages = [
    'Package: azure-cli\nVersion: 2.65.0-1~bookworm\n',
    'Package: azure-cli\nVersion: 2.90.0-1~bookworm\n',
    'Package: azure-cli\nVersion: 2.9.0-1~bookworm\n',
    'Package: azure-cli\nVersion: 2.91.0-1~bullseye\n',
    'Package: other\nVersion: 9.0.0-1~bookworm\n',
  ].join('\n');
  assert.equal(latestDebianVersion(packages, 'azure-cli', '~bookworm'), '2.90.0-1~bookworm');
});

function sampleInventory() {
  return {
    baseImage: { reference: 'node:24-bookworm-slim@sha256:old', node: '24.1.0' },
    npmPackages: {
      '@azure-devops/mcp': '2.10.0',
      '@playwright/mcp': '0.0.80',
      playwright: '1.63.0-alpha-2026-08-31',
      'typescript-serena': 'npm:typescript@5.9.3',
      yarn: '1.22.22',
    },
    harnessNpmPackages: { '@anthropic-ai/claude-code': '2.1.0' },
    e2eNpmPackages: { acpx: '0.11.2' },
    buildNpmPackages: { '@devcontainers/cli': '0.90.0' },
    publishedBase: { repository: 'ghcr.io/example/base', digest: null },
    systemTools: {
      containerdDebianPackage: '2.4.0-1~debian.12~bookworm',
      dockerCeDebianPackage: '5:29.8.0-1~debian.12~bookworm',
      azureCliDebianPackage: '2.90.0-1~bookworm',
      azureDevOpsCliExtension: '1.0.8',
      dockerBuildxDebianPackage: '0.37.0-1~debian.12~bookworm',
      dockerCliDebianPackage: '5:29.8.0-1~debian.12~bookworm',
      dockerComposeDebianPackage: '5.6.0-1~debian.12~bookworm',
      tea: '0.15.1',
      uv: '0.12.13',
    },
    sourceRevisions: { serena: 'a'.repeat(40), superpowers: 'b'.repeat(40) },
    derivedImages: { dotnetSdk: '10.0.401', dotnetEf: '10.0.11' },
    agentSkills: {
      cli: '1.7.0',
      skills: { 'show-me': { repository: 'humanlayer/skills', path: 'plugins/show-me/skills/show-me', revision: 'd'.repeat(40) } },
    },
    coreRefresh: { date: '2026-12-01', openAdvisories: [] },
    updatePolicy: {
      npmMajorHolds: { '@azure-devops/mcp': 2, 'typescript-serena': 5 },
      npmFollowDependency: { playwright: '@playwright/mcp' },
      dotnetChannel: '10.0',
      coreRefreshIntervalDays: 7,
      auditMinSeverity: 'high',
    },
  };
}

function fakeSources(overrides = {}) {
  const packuments = {
    '@devcontainers/cli': { latest: '0.91.0', versions: ['0.90.0', '0.91.0'] },
    '@anthropic-ai/claude-code': { latest: '2.2.0', versions: ['2.1.0', '2.2.0'] },
    '@azure-devops/mcp': { latest: '3.0.0', versions: ['2.10.0', '2.11.0', '3.0.0'] },
    '@playwright/mcp': { latest: '0.0.81', versions: ['0.0.80', '0.0.81'], dependencies: { playwright: '1.64.0-alpha-2026-09-10' } },
    typescript: { latest: '7.0.3', versions: ['5.9.3', '5.9.4', '6.0.1', '7.0.3'] },
    yarn: { latest: '1.22.22', versions: ['1.22.22'] },
    acpx: { latest: '0.12.0', versions: ['0.11.2', '0.12.0'] },
    skills: { latest: '1.8.0', versions: ['1.7.0', '1.8.0'] },
  };
  return {
    npmPackument: async name => {
      const { latest, versions, dependencies = {} } = packuments[name];
      return { 'dist-tags': { latest }, versions: Object.fromEntries(versions.map(v => [v, { dependencies }])) };
    },
    dockerImage: async repoTag => ({
      'node:24-bookworm-slim': { digest: 'sha256:new', env: { NODE_VERSION: '24.2.0' } },
    })[repoTag],
    gitHead: async url => (url.includes('serena') ? 'c' : url.includes('humanlayer') ? 'e' : 'b').repeat(40),
    githubLatestRelease: async repo => {
      assert.equal(repo, 'astral-sh/uv');
      return '0.13.0';
    },
    giteaLatestRelease: async (host, repo) => {
      assert.deepEqual([host, repo], ['https://gitea.com', 'gitea/tea']);
      return 'v0.16.0';
    },
    debianPackages: async () => 'Package: azure-cli\nVersion: 2.91.0-1~bookworm\n',
    dockerDebianPackages: async distribution => {
      assert.equal(distribution, 'bookworm');
      return [
        'Package: docker-ce\nVersion: 5:29.9.1-1~debian.12~bookworm\n',
        'Package: containerd.io\nVersion: 2.4.1-3~debian.12~bookworm\n',
        'Package: containerd.io\nVersion: 2.4.1-10~debian.12~bookworm\n',
        'Package: docker-ce-cli\nVersion: 5:29.9.1-1~debian.12~bookworm\n',
        'Package: docker-ce-cli\nVersion: 5:29.10.0-1~debian.13~trixie\n',
        'Package: docker-buildx-plugin\nVersion: 0.38.0-1~debian.12~bookworm\n',
        'Package: docker-compose-plugin\nVersion: 5.6.0-1~debian.12~bookworm\n',
      ].join('\n');
    },
    azureCliExtensionVersions: async name => {
      assert.equal(name, 'azure-devops');
      return ['0.26.0', '1.0.9', '1.0.8', '1.1.0b1'];
    },
    nugetVersions: async name => {
      assert.equal(name, 'dotnet-ef');
      return ['9.0.9', '10.0.11', '10.0.12', '10.1.0', '11.0.0-preview.1'];
    },
    dotnetLatestSdk: async channel => {
      assert.equal(channel, '10.0');
      return '10.0.402';
    },
    nodeReleases: async () => [],
    npmAudit: async () => ({ vulnerabilities: {} }),
    ghcrImageDigest: async () => null,
    // The pinned release only: no PyPI harness update unless a test overrides it.
    pypiProject: async name => {
      assert.equal(name, 'mistral-vibe');
      return { releases: { '3.2.4': [{ yanked: false }] } };
    },
    ...overrides,
  };
}

test('resolves the latest versions within the update policy', async () => {
  const changes = await resolveUpdates(sampleInventory(), fakeSources());
  const byName = Object.fromEntries(changes.map(change => [change.name, change.to]));
  assert.deepEqual(byName, {
    baseImage: { reference: 'node:24-bookworm-slim@sha256:new', node: '24.2.0' },
    '@anthropic-ai/claude-code': '2.2.0',
    '@devcontainers/cli': '0.91.0',
    containerdDebianPackage: '2.4.1-10~debian.12~bookworm',
    dockerCeDebianPackage: '5:29.9.1-1~debian.12~bookworm',
    '@azure-devops/mcp': '2.11.0',
    '@playwright/mcp': '0.0.81',
    playwright: '1.64.0-alpha-2026-09-10',
    'typescript-serena': 'npm:typescript@5.9.4',
    acpx: '0.12.0',
    azureCliDebianPackage: '2.91.0-1~bookworm',
    azureDevOpsCliExtension: '1.0.9',
    dockerCliDebianPackage: '5:29.9.1-1~debian.12~bookworm',
    dockerBuildxDebianPackage: '0.38.0-1~debian.12~bookworm',
    tea: '0.16.0',
    uv: '0.13.0',
    serena: 'c'.repeat(40),
    skills: '1.8.0',
    'show-me': 'e'.repeat(40),
    dotnetSdk: '10.0.402',
    dotnetEf: '10.0.12',
  });
});

test('applies selected changes and keeps followers with their target', async () => {
  const inventory = sampleInventory();
  const changes = await resolveUpdates(inventory, fakeSources());
  const selected = selectChanges(changes, ['@playwright/mcp']);
  assert.deepEqual(selected.map(change => change.name).sort(), ['@playwright/mcp', 'playwright']);
  const next = applyChanges(inventory, selected);
  assert.equal(next.npmPackages['@playwright/mcp'], '0.0.81');
  assert.equal(next.npmPackages.playwright, '1.64.0-alpha-2026-09-10');
  assert.equal(next.harnessNpmPackages['@anthropic-ai/claude-code'], '2.1.0');
  assert.equal(inventory.npmPackages['@playwright/mcp'], '0.0.80', 'input inventory is not mutated');
  assert.deepEqual(changes.find(change => change.name === 'acpx').path, ['e2eNpmPackages', 'acpx']);
  assert.deepEqual(changes.find(change => change.name === '@anthropic-ai/claude-code').path, ['harnessNpmPackages', '@anthropic-ai/claude-code']);
  assert.throws(() => selectChanges(changes, ['no-such-tool']), /no-such-tool/);
});

const today = new Date('2026-12-10T12:00:00Z');
const auditJson = () => ({
  vulnerabilities: {
    x: { name: 'x', via: [
      { source: 1, name: 'x', title: 't', severity: 'high', url: 'https://github.com/advisories/GHSA-aaaa' },
      { source: 2, name: 'x', title: 'u', severity: 'moderate', url: 'https://github.com/advisories/GHSA-bbbb' },
      'y',
    ] },
    y: { name: 'y', via: [{ source: 3, name: 'y', title: 'v', severity: 'critical' }] },
  },
});
const withRefresh = (date, openAdvisories = []) => ({ ...sampleInventory(), coreRefresh: date && { date, openAdvisories } });

test('groups changes into harness, core and outside the image', async () => {
  const changes = await resolveUpdates(sampleInventory(), fakeSources());
  const group = Object.fromEntries(changes.map(change => [change.name, pinGroup(change)]));
  assert.equal(group['@anthropic-ai/claude-code'], 'harness');
  for (const name of ['baseImage', '@playwright/mcp', 'uv', 'serena', 'dotnetSdk']) assert.equal(group[name], 'core', name);
  for (const name of ['acpx', 'skills', 'show-me']) assert.equal(group[name], 'other', name);
});

test('the core refresh is due after the interval', () => {
  const status = date => coreRefreshStatus({ inventory: withRefresh(date), today, advisories: [] });
  const due = status('2026-12-03');
  assert.equal(due.due, true);
  assert.match(due.reasons[0], /^interval: last refresh 2026-12-03, 7 days ago \(interval 7 days\)$/);
  assert.equal(status('2026-12-04').due, false);
  const never = status(undefined);
  assert.equal(never.due, true);
  assert.deepEqual(never.reasons, ['never refreshed']);
});

test('a high npm advisory makes the core refresh due, a moderate one does not', () => {
  const advisories = npmAuditAdvisories(auditJson(), 'high');
  assert.deepEqual(advisories.map(a => [a.id, a.source, a.package, a.severity]),
    [['GHSA-aaaa', 'npm', 'x', 'high'], ['npm-3', 'npm', 'y', 'critical']]);
  assert.deepEqual(npmAuditAdvisories(auditJson(), 'moderate').map(a => a.id), ['GHSA-aaaa', 'GHSA-bbbb', 'npm-3']);
  const status = coreRefreshStatus({ inventory: withRefresh('2026-12-09'), today, advisories });
  assert.equal(status.due, true);
  assert.ok(status.reasons.includes('advisory: GHSA-aaaa x (high)'), status.reasons.join('|'));
});

test('an advisory still open after the last refresh does not make it due', async () => {
  const advisories = npmAuditAdvisories(auditJson(), 'high').slice(0, 1);
  const inventory = withRefresh('2026-12-09', ['GHSA-aaaa']);
  assert.equal(coreRefreshStatus({ inventory, today, advisories }).due, false);
  const report = outdatedReport({ inventory, changes: [], advisories, today });
  assert.equal(report.advisories[0].open, true);
});

test('a node security release counts only once the base image carries it', () => {
  const releases = [{ version: 'v24.24.0', security: true }, { version: 'v24.23.1', security: false }, { version: 'v25.1.0', security: true },
    { version: 'v24.23.0', security: true }];
  assert.deepEqual(nodeSecurityAdvisories(releases, '24.23.0', '24.23.0'), []);
  assert.deepEqual(nodeSecurityAdvisories(releases, '24.23.0', '24.24.0'), [{
    source: 'node', package: 'node', severity: 'security-release', id: 'node-v24.24.0',
    title: 'Node.js 24.24.0 security release', url: 'https://nodejs.org/en/blog/release/v24.24.0',
  }]);
});

test('outdated --json exits 3 when the core refresh is due and 0 otherwise', async () => {
  const due = await runOutdated({ inventory: sampleInventory(), sources: fakeSources(), today, json: true });
  assert.equal(due.code, EXIT_REFRESH_DUE);
  assert.equal(JSON.parse(due.output).coreRefresh.due, true);
  const current = await runOutdated({ inventory: withRefresh('2026-12-09'), sources: fakeSources(), today, json: true });
  assert.equal(current.code, 0);
  assert.equal(JSON.parse(current.output).coreRefresh.due, false);
  const human = await runOutdated({ inventory: sampleInventory(), sources: fakeSources(), today, json: false });
  assert.equal(human.code, 0);
  assert.match(human.output, /Harness updates:[\s\S]*Core updates:[\s\S]*Outside the image:[\s\S]*Core refresh: due \(interval: last refresh 2026-12-01/);
});

// Stands in for the Docker-based lockfile generation: a lockfile that matches the manifest next to it.
function stubLockfile() {
  return (inventory, dir) => {
    const manifest = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const packages = { '': { dependencies: manifest.dependencies } };
    for (const [name, spec] of Object.entries(manifest.dependencies)) {
      const version = spec.replace(/^npm:.*@/, '');
      packages[`node_modules/${name}`] = { version, ...(name === '@playwright/mcp' ? { dependencies: { playwright: inventory.npmPackages.playwright } } : {}) };
    }
    writeFileSync(path.join(dir, 'package-lock.json'), `${JSON.stringify({ lockfileVersion: 3, packages })}\n`);
  };
}

function updateSources() {
  const sources = fakeSources();
  const fallback = sources.npmPackument;
  sources.npmPackument = async name => {
    try { return await fallback(name); } catch { return { 'dist-tags': { latest: '99.0.0' }, versions: { '99.0.0': {} } }; }
  };
  sources.npmAudit = async () => auditJson();
  return sources;
}

const readInventoryFile = root => JSON.parse(readFileSync(path.join(root, 'tools/inventory.json'), 'utf8'));

test('update --core records the refresh date and the advisories it could not fix', async t => {
  const root = fixture(t);
  const before = readInventoryFile(root);
  const code = await runUpdate({ dir: root, args: ['--core'], sources: updateSources(), today, generateLockfile: stubLockfile() });
  assert.equal(code, 0);
  const after = readInventoryFile(root);
  assert.deepEqual(after.coreRefresh, { date: '2026-12-10', openAdvisories: ['GHSA-aaaa', 'npm-3'] });
  assert.deepEqual(after.harnessNpmPackages, before.harnessNpmPackages);
  assert.notEqual(after.systemTools.uv, before.systemTools.uv);
  assert.match(readFileSync(path.join(root, 'base/Dockerfile'), 'utf8'), /^ARG CORE_REFRESH=2026-12-10$/m);
});

test('update --core stamps the date even when no pin changed', async t => {
  const root = fixture(t);
  const sources = { ...fakeSources(), npmAudit: async () => ({ vulnerabilities: {} }) };
  const current = await resolveUpdates(readInventoryFile(root), updateSources());
  editJson(path.join(root, 'tools/inventory.json'), inventory => {
    inventory.coreRefresh = { date: '2026-01-01', openAdvisories: ['GHSA-old'] };
    Object.assign(inventory, applyChanges(inventory, current));
  });
  const code = await runUpdate({ dir: root, args: ['--core'], sources: { ...updateSources(), npmAudit: sources.npmAudit }, today, generateLockfile: stubLockfile() });
  assert.equal(code, 0);
  assert.deepEqual(readInventoryFile(root).coreRefresh, { date: '2026-12-10', openAdvisories: [] });
});

test('update --harnesses leaves core pins and the refresh date alone', async t => {
  const root = fixture(t);
  const before = readInventoryFile(root);
  const code = await runUpdate({ dir: root, args: ['--harnesses'], sources: updateSources(), today, generateLockfile: stubLockfile() });
  assert.equal(code, 0);
  const after = readInventoryFile(root);
  assert.notDeepEqual(after.harnessNpmPackages, before.harnessNpmPackages);
  assert.deepEqual(after.coreRefresh, before.coreRefresh);
  assert.deepEqual(after.npmPackages, before.npmPackages);
  assert.deepEqual(after.systemTools, before.systemTools);
  assert.deepEqual(after.baseImage, before.baseImage);
});

test('rejects combined update selectors', () => {
  assert.throws(() => parseUpdateArgs(['--core', '--harnesses']), /usage/);
  assert.throws(() => parseUpdateArgs(['--core', '--only', 'uv']), /usage/);
  assert.deepEqual(parseUpdateArgs([]), { group: 'all', only: [], json: false });
  assert.deepEqual(parseUpdateArgs(['--only', 'a,b', '--json']), { group: 'only', only: ['a', 'b'], json: true });
});

test('sync renders the core refresh date into the base Dockerfile', t => {
  const root = fixture(t);
  editJson(path.join(root, 'tools/inventory.json'), inventory => { inventory.coreRefresh.date = '2030-01-02'; });
  assert.match(findDrift(root).join('\n'), /base\/Dockerfile.*CORE_REFRESH/);
  syncDerivedFiles(root, { regenerateLockfile: false });
  assert.match(readFileSync(path.join(root, 'base/Dockerfile'), 'utf8'), /^ARG CORE_REFRESH=2030-01-02$/m);
  assert.deepEqual(findDrift(root), []);
});

test('an npm audit that could not run is an error, not "no advisories"', () => {
  const failed = JSON.stringify({ message: 'request to https://registry.npmjs.org failed', error: { code: 'ENOTFOUND', summary: 'offline' } });
  assert.throws(() => parseAuditOutput({ stdout: failed, status: 1 }, '/x'), /npm audit in \/x failed: request to/);
  assert.throws(() => parseAuditOutput({ stdout: '{}', status: 0 }, '/x'), /failed/);
  assert.throws(() => parseAuditOutput({ stdout: '', error: new Error('spawn npm ENOENT') }, '/x'), /ENOENT/);
  assert.throws(() => parseAuditOutput({ stdout: null, error: new Error('spawn npm ENOENT') }, '/x'), /npm audit in \/x.*spawn npm ENOENT/);
  assert.deepEqual(parseAuditOutput({ stdout: '{"vulnerabilities":{}}', status: 1 }, '/x'), { vulnerabilities: {} });
});

test('rejects update --only without a value', () => {
  assert.throws(() => parseUpdateArgs(['--only']), /usage/);
  assert.throws(() => parseUpdateArgs(['--only', '']), /usage/);
  assert.throws(() => parseUpdateArgs(['--only', ',']), /usage/);
});

test('renderDerivedFiles pins the base Dockerfile FROM and CORE_REFRESH', t => {
  const root = fixture(t);
  const inventory = JSON.parse(readFileSync(path.join(root, 'tools/inventory.json'), 'utf8'));
  const current = Object.fromEntries(pinnedFiles.map(file => [file, readFileSync(path.join(root, file), 'utf8')]));
  const out = renderDerivedFiles(inventory, current);
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  assert.match(out['base/Dockerfile'], new RegExp(`^FROM ${escape(inventory.baseImage.reference)}$`, 'm'));
  assert.match(out['base/Dockerfile'], new RegExp(`^ARG CORE_REFRESH=${inventory.coreRefresh.date}$`, 'm'));
});

test('every npmPackages entry belongs to at least one Feature', () => {
  const inventory = JSON.parse(readFileSync(path.join(dockerDir, 'tools/inventory.json'), 'utf8'));
  const assigned = new Set(Object.values(FEATURE_NPM).flat());
  assert.deepEqual(Object.keys(inventory.npmPackages).filter(name => !assigned.has(name)), []);
  assert.ok(Object.keys(FEATURE_NPM).every(id => FEATURE_IDS.includes(id)));
});

test('renderDerivedFiles writes each Feature package.json with exactly its packages', () => {
  const inventory = JSON.parse(readFileSync(path.join(dockerDir, 'tools/inventory.json'), 'utf8'));
  const current = Object.fromEntries(pinnedFiles.map(file => [file, readFileSync(path.join(dockerDir, file), 'utf8')]));
  const out = renderDerivedFiles(inventory, current);
  assert.deepEqual(JSON.parse(out['../features/src/playwright/package.json']).dependencies,
    { '@playwright/mcp': inventory.npmPackages['@playwright/mcp'], playwright: inventory.npmPackages.playwright });
  assert.deepEqual(JSON.parse(out['../features/src/claude-code/package.json']).dependencies,
    { '@anthropic-ai/claude-code': inventory.harnessNpmPackages['@anthropic-ai/claude-code'] });
  assert.deepEqual(JSON.parse(out['tools/build/package.json']).dependencies, inventory.buildNpmPackages);
});

test('renderPinsEnv renders sorted KEY=value lines under the derived header', () => {
  const inventory = JSON.parse(readFileSync(path.join(dockerDir, 'tools/inventory.json'), 'utf8'));
  assert.equal(renderPinsEnv('tea', inventory),
    `# Derived from docker/tools/inventory.json: edit that, then run node docker/tools/inventory.mjs sync.\nTEA_VERSION=${inventory.systemTools.tea}\n`);
  assert.match(renderPinsEnv('codex', inventory), /\nPACKAGE=@openai\/codex\nVERSION=\d/);
  assert.deepEqual(renderPinsEnv('docker-in-docker', inventory).split('\n').slice(1, -1).map(line => line.split('=')[0]),
    ['CONTAINERD_VERSION', 'DOCKER_BUILDX_VERSION', 'DOCKER_CE_VERSION', 'DOCKER_CLI_VERSION', 'DOCKER_COMPOSE_VERSION']);
});

test('resolveUpdates proposes the published base digest from GHCR', async () => {
  const sources = fakeSources({ ghcrImageDigest: async () => `sha256:${'b'.repeat(64)}` });
  const changes = await resolveUpdates(sampleInventory(), sources);
  assert.deepEqual(changes.find(change => change.name === 'publishedBase').to,
    { repository: 'ghcr.io/example/base', digest: `sha256:${'b'.repeat(64)}` });
  assert.equal(pinGroup(changes.find(change => change.name === 'publishedBase')), 'core');
  assert.equal(pinGroup(changes.find(change => change.name === '@devcontainers/cli')), 'core');
});

test('resolveUpdates leaves publishedBase alone while the package does not exist', async () => {
  const changes = await resolveUpdates(sampleInventory(), fakeSources({ ghcrImageDigest: async () => null }));
  assert.equal(changes.find(change => change.name === 'publishedBase'), undefined);
});

test('manifestDigest reads the digest from GHCR and maps a missing package to null', async () => {
  const calls = [];
  const respond = (status, body = {}, headers = {}) => ({ status, ok: status < 400, json: async () => body, headers: new Headers(headers) });
  const fetchImpl = async (url, init = {}) => {
    calls.push([init.method ?? 'GET', url]);
    if (url.startsWith('https://ghcr.io/token')) return url.includes('missing') ? respond(401) : respond(200, { token: 't' });
    assert.equal(init.headers.Authorization, 'Bearer t');
    assert.match(init.headers.Accept, /image\.index\.v1\+json/);
    return respond(200, {}, { 'docker-content-digest': 'sha256:abc' });
  };
  assert.equal(await manifestDigest(fetchImpl, 'ghcr.io/o/r/base', 'latest'), 'sha256:abc');
  assert.deepEqual(calls, [
    ['GET', 'https://ghcr.io/token?scope=repository%3Ao%2Fr%2Fbase%3Apull&service=ghcr.io'],
    ['HEAD', 'https://ghcr.io/v2/o/r/base/manifests/latest'],
  ]);
  assert.equal(await manifestDigest(fetchImpl, 'ghcr.io/o/missing/base', 'latest'), null);
});

test('findDrift reports a Feature lockfile whose root dependencies differ', t => {
  const root = fixture(t);
  const lockfile = path.join(root, '../features/src/context7/package-lock.json');
  editJson(lockfile, lock => { lock.packages[''].dependencies = { '@upstash/context7-mcp': '0.0.1' }; });
  const drift = findDrift(root).join('\n');
  assert.match(drift, /features\/src\/context7\/package-lock\.json: root dependencies differ/);
});

test('findDrift reports a Feature pins.env that disagrees with the inventory', t => {
  const root = fixture(t);
  editJson(path.join(root, 'tools/inventory.json'), inventory => { inventory.systemTools.tea = '9.9.9'; });
  assert.match(findDrift(root).join('\n'), /features\/src\/tea\/pins\.env/);
});

test('sync creates the Feature files of a Feature that has none yet', t => {
  const root = fixture(t);
  rmSync(path.join(root, '../features/src/tea'), { recursive: true });
  syncDerivedFiles(root, { regenerateLockfile: false });
  assert.match(readFileSync(path.join(root, '../features/src/tea/pins.env'), 'utf8'), /^TEA_VERSION=/m);
  syncFeatureVersionsAndConfig(root); // the Feature versions follow their changed pins.env, as `inventory.mjs sync` does
  assert.deepEqual(findDrift(root), []);
});

test('outdated audits every non-harness Feature lockfile', async () => {
  const audited = [];
  const sources = fakeSources({ npmAudit: async dir => { audited.push(path.relative(dockerDir, dir)); return { vulnerabilities: {} }; } });
  await runOutdated({ inventory: sampleInventory(), sources, today, json: true });
  assert.deepEqual(audited.sort(), ['../features/src/azure-cli', '../features/src/context7', '../features/src/node-stack', '../features/src/playwright',
    '../features/src/serena', '../features/src/toolstack'].sort());
});

// A lockfile removed before regeneration is a from-scratch refresh (transitive dependencies move); the fixture's lockfiles all exist.
async function refreshedDirs(t, args) {
  const root = fixture(t);
  const stub = stubLockfile();
  const fresh = [];
  const generateLockfile = (inventory, dir) => {
    if (!existsSync(path.join(dir, 'package-lock.json'))) fresh.push(path.relative(root, dir));
    stub(inventory, dir);
  };
  await runUpdate({ dir: root, args, sources: updateSources(), today, generateLockfile });
  return fresh.sort();
}

test('update --core regenerates the non-harness Feature lockfiles from scratch', async t => {
  assert.deepEqual(await refreshedDirs(t, ['--core']), [
    '../features/src/azure-cli', '../features/src/context7', '../features/src/node-stack', '../features/src/playwright',
    '../features/src/serena', '../features/src/toolstack', 'tools/build']);
});

test('update --harnesses regenerates the harness Feature and e2e lockfiles from scratch', async t => {
  assert.deepEqual(await refreshedDirs(t, ['--harnesses']), [
    '../e2e/local/image', '../features/src/claude-code', '../features/src/codex', '../features/src/opencode']);
});

// Features fixtures: <root>/src/<id>/{devcontainer-feature.json,install.sh} plus <root>/versions.json.
function fixtureFeatures(t, features = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'agent-features-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const versions = {};
  for (const [id, { version, hash }] of Object.entries(features)) {
    const dir = path.join(root, 'src', id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'devcontainer-feature.json'), `{\n  "id": "${id}",\n  "version": "${version}"\n}\n`);
    writeFileSync(path.join(dir, 'install.sh'), '#!/usr/bin/env bash\n');
    if (hash) versions[id] = { version, hash };
  }
  if (Object.keys(versions).length) writeFileSync(path.join(root, 'versions.json'), JSON.stringify(versions));
  return root;
}
const featureText = (root, file) => readFileSync(path.join(root, file), 'utf8');
const setFeatureVersion = (dir, version) => {
  const file = path.join(dir, 'devcontainer-feature.json');
  writeFileSync(file, readFileSync(file, 'utf8').replace(/"version": "[^"]*"/, `"version": "${version}"`));
};

test('featureHash ignores the version value of devcontainer-feature.json', t => {
  const root = fixtureFeatures(t, { tea: { version: '1.0.0' } });
  const dir = path.join(root, 'src/tea');
  const before = featureHash(dir);
  setFeatureVersion(dir, '1.0.7');
  assert.equal(featureHash(dir), before);
  assert.match(before, /^sha256:[0-9a-f]{64}$/);
});

test('featureHash changes when install.sh changes', t => {
  const root = fixtureFeatures(t, { tea: { version: '1.0.0' } });
  const dir = path.join(root, 'src/tea');
  const before = featureHash(dir);
  writeFileSync(path.join(dir, 'install.sh'), '#!/usr/bin/env bash\necho changed\n');
  assert.notEqual(featureHash(dir), before);
});

test('featureHash ignores a local node_modules (unit-test dependencies)', t => {
  const root = fixtureFeatures(t, { toolstack: { version: '1.0.0' } });
  const dir = path.join(root, 'src/toolstack');
  const before = featureHash(dir);
  mkdirSync(path.join(dir, 'node_modules', 'smol-toml'), { recursive: true });
  writeFileSync(path.join(dir, 'node_modules', 'smol-toml', 'index.js'), 'module.exports = {};\n');
  assert.equal(featureHash(dir), before);
});

test('bumpPatch', () => {
  assert.equal(bumpPatch('1.2.3'), '1.2.4');
  assert.equal(bumpPatch('1.0.9'), '1.0.10');
});

test('syncFeatureVersions bumps the patch version once per content change and writes it into devcontainer-feature.json', t => {
  const root = fixtureFeatures(t, { tea: { version: '1.0.0', hash: 'sha256:old' } });
  assert.deepEqual(syncFeatureVersions(root), ['tea']);
  assert.equal(readVersions(root).tea.version, '1.0.1');
  assert.match(featureText(root, 'src/tea/devcontainer-feature.json'), /"version": "1\.0\.1"/);
  assert.deepEqual(syncFeatureVersions(root), []);
});

test('a new Feature starts at 1.0.0', t => {
  const root = fixtureFeatures(t, { tea: { version: '0.0.0' } });
  assert.deepEqual(syncFeatureVersions(root), ['tea']);
  assert.equal(readVersions(root).tea.version, '1.0.0');
  assert.match(featureText(root, 'src/tea/devcontainer-feature.json'), /"version": "1\.0\.0"/);
  assert.deepEqual(syncFeatureVersions(root), []);
});

test('a dir with only derived files is not a Feature yet', t => {
  const root = fixtureFeatures(t, { tea: { version: '0.0.0' } });
  mkdirSync(path.join(root, 'src/codex'));
  writeFileSync(path.join(root, 'src/codex/pins.env'), 'A=1\n');
  assert.deepEqual(syncFeatureVersions(root), ['tea']);
  assert.deepEqual(Object.keys(readVersions(root)), ['tea']);
  assert.deepEqual(featureVersionDrift(root), []);
});

test('a deliberate version edit in versions.json is copied to devcontainer-feature.json by the next sync', t => {
  const root = fixtureFeatures(t, { tea: { version: '0.0.0' } });
  syncFeatureVersions(root);
  const versions = readVersions(root);
  versions.tea.version = '1.1.0';
  writeFileSync(path.join(root, 'versions.json'), JSON.stringify(versions));
  assert.equal(featureVersionDrift(root).length, 1);
  assert.deepEqual(syncFeatureVersions(root), ['tea']);
  assert.equal(readVersions(root).tea.version, '1.1.0');
  assert.match(featureText(root, 'src/tea/devcontainer-feature.json'), /"version": "1\.1\.0"/);
});

test('featureVersionDrift reports a changed hash and a version mismatch', t => {
  const root = fixtureFeatures(t, { tea: { version: '1.0.0', hash: 'sha256:old' }, codex: { version: '1.0.0' } });
  assert.deepEqual(featureVersionDrift(root).filter(line => line.startsWith('features/versions.json')),
    ['features/versions.json: codex content changed; run sync', 'features/versions.json: tea content changed; run sync']);
  syncFeatureVersions(root);
  assert.deepEqual(featureVersionDrift(root), []);
  setFeatureVersion(path.join(root, 'src/tea'), '1.0.5');
  assert.match(featureVersionDrift(root).join('\n'), /tea.*1\.0\.5.*versions\.json/);
});

// A removed or renamed Feature would otherwise stay in features.json, which the generator renders into projects.
test('an entry in versions.json without its Feature dir is drift, and sync removes it', t => {
  const root = fixtureFeatures(t, { tea: { version: '0.0.0' } });
  syncFeatureVersions(root);
  const versions = readVersions(root);
  writeFileSync(path.join(root, 'versions.json'), JSON.stringify({ ...versions, gone: { version: '1.0.2', hash: 'sha256:x' } }));
  assert.deepEqual(featureVersionDrift(root), ['features/versions.json: gone has no Feature in features/src; run sync']);
  assert.deepEqual(syncFeatureVersions(root), ['gone']);
  assert.deepEqual(Object.keys(readVersions(root)), ['tea']);
  assert.deepEqual(featureVersionDrift(root), []);
});

test('renderFeaturesConfig: base null until publishedBase.digest is pinned', () => {
  const inventory = JSON.parse(readFileSync(path.join(dockerDir, 'tools/inventory.json'), 'utf8'));
  const versions = { tea: { version: '1.0.3', hash: 'sha256:x' } };
  const unpinned = JSON.parse(renderFeaturesConfig({ ...inventory, publishedBase: { repository: 'ghcr.io/x/base', digest: null } }, versions));
  assert.equal(unpinned.base, null);
  assert.deepEqual(unpinned.features, { tea: '1.0.3' });
  assert.equal(unpinned.registry, 'ghcr.io/marxxxx/ai-dev-workflow');
  assert.equal(unpinned.devcontainerCli, inventory.buildNpmPackages['@devcontainers/cli']);
  const pinned = JSON.parse(renderFeaturesConfig({ ...inventory, publishedBase: { repository: 'ghcr.io/x/base', digest: 'sha256:abc' } }, versions));
  assert.equal(pinned.base, 'ghcr.io/x/base@sha256:abc');
});

test("renderFeaturesConfig lists each harness Feature's package and pinned version", () => {
  const inventory = JSON.parse(readFileSync(path.join(dockerDir, 'tools/inventory.json'), 'utf8'));
  const harnessNpmPackages = { '@anthropic-ai/claude-code': '2.1.336', '@openai/codex': '0.174.0', '@opencode/cli': '2.4.4' };
  const { harnesses } = JSON.parse(renderFeaturesConfig({ ...inventory, harnessNpmPackages }, {}));
  assert.deepEqual(harnesses['claude-code'], { package: '@anthropic-ai/claude-code', version: '2.1.336' });
  assert.deepEqual(Object.keys(harnesses), ['claude-code', 'codex', 'opencode', 'mistral-vibe']);
  assert.ok(!('registry' in harnesses.codex));
});

test('mistral-vibe is a PyPI harness: pins.env with uv, a registry entry, no npm manifest', () => {
  const inventory = JSON.parse(readFileSync(path.join(dockerDir, 'tools/inventory.json'), 'utf8'));
  const lines = renderPinsEnv('mistral-vibe', inventory).split('\n').filter(line => !line.startsWith('#') && line);
  const version = inventory.harnessPyPackages['mistral-vibe'];
  assert.deepEqual(lines, ['PACKAGE=mistral-vibe', `UV_VERSION=${inventory.systemTools.uv}`, `VERSION=${version}`]);
  const { harnesses } = JSON.parse(renderFeaturesConfig(inventory, {}));
  assert.deepEqual(harnesses['mistral-vibe'], { package: 'mistral-vibe', version, registry: 'pypi' });
  const rendered = renderDerivedFiles(inventory, Object.fromEntries(pinnedFiles.map(file => [file, readFileSync(path.join(dockerDir, file), 'utf8')])));
  assert.ok(!('../features/src/mistral-vibe/package.json' in rendered));
  assert.ok('../features/src/mistral-vibe/pins.env' in rendered);
  assert.ok(FEATURE_IDS.indexOf('mistral-vibe') === FEATURE_IDS.indexOf('opencode') + 1);
});

test('latestFinalRelease picks the highest X.Y.Z with a non-yanked file', () => {
  const file = { yanked: false };
  assert.equal(latestFinalRelease({
    '3.2.4': [file], '3.3.0rc1': [file], '3.2.5.post1': [file], '3.3.0.dev2': [file], '3.2.5': [file], '3.2.10': [file],
  }), '3.2.10');
  assert.equal(latestFinalRelease({ '3.2.4': [file], '3.2.5': [{ yanked: true }, { yanked: true }], '3.2.6': [] }), '3.2.4');
  assert.equal(latestFinalRelease({ '1.0.0rc1': [file] }), null);
});

test('resolveUpdates proposes a newer PyPI release of a PyPI harness; it counts as a harness pin', async () => {
  const inventory = { ...sampleInventory(), harnessPyPackages: { 'mistral-vibe': '3.2.4' } };
  const file = { yanked: false };
  const sources = fakeSources({ pypiProject: async name => {
    assert.equal(name, 'mistral-vibe');
    return { releases: { '3.2.4': [file], '3.2.5': [file], '3.3.0rc1': [file] } };
  } });
  const change = (await resolveUpdates(inventory, sources)).find(c => c.name === 'mistral-vibe');
  assert.deepEqual(change, { name: 'mistral-vibe', path: ['harnessPyPackages', 'mistral-vibe'], from: '3.2.4', to: '3.2.5' });
  assert.equal(pinGroup(change), 'harness');
  assert.ok(inventoryNames(inventory).includes('mistral-vibe'));
});

test('no Feature is named base', () => {
  assert.ok(!FEATURE_IDS.includes('base'));
});

test('findDrift reports a stale features.json and syncFeatureVersionsAndConfig repairs it', t => {
  const root = fixture(t);
  assert.deepEqual(findDrift(root), []);
  writeFileSync(path.join(root, featuresConfig), '{}\n');
  assert.match(findDrift(root).join('\n'), /features\.json/);
  assert.deepEqual(syncFeatureVersionsAndConfig(root), [featuresConfig]);
  assert.deepEqual(findDrift(root), []);
});
