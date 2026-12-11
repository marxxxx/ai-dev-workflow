#!/usr/bin/env node
// Builds the base image (docker/base/Dockerfile), then the three test images ai-dev-workflow[-node|-dotnet]
// and the scan-only image ai-dev-workflow-dind with `devcontainer build` from the Dev Container Features in
// features/src, each tagged <tag> and latest.
//   node docker/build.mjs [--tag 2026.09.11] [--no-cache]   # --no-cache rebuilds only the base; the Feature layers rebuild on it
//   node docker/build.mjs base [--tag t] [--no-cache] [--cache-from ghcr.io/<owner>/<repo>/base]
//   node docker/build.mjs published                          # the widest published composition on the pinned base digest, as ai-dev-workflow-published:latest
//   node docker/build.mjs push-base --repository ghcr.io/<owner>/<repo>/base [--tag t] [--digests-file f]
// --digests-file records what was pushed, [{ variant, repository, tag, digest }], for CI to attest.
// The core refresh date (ARG CORE_REFRESH) rebuilds the apt layers; --no-cache is an optional full rebuild.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { prepareFixture, publishedFixture } from './devcontainer-fixture.mjs';
import { findDrift } from './tools/inventory.mjs';

const DOCKER_DIR = fileURLToPath(new URL('.', import.meta.url));
const FEATURES_DIR = path.join(DOCKER_DIR, '..', 'features');
export const DEVCONTAINER_CLI = path.join(DOCKER_DIR, 'tools/build/node_modules/.bin/devcontainer');
export const VARIANTS = [
  { image: 'ai-dev-workflow', stack: 'generic' },
  { image: 'ai-dev-workflow-node', stack: 'node' },
  { image: 'ai-dev-workflow-dotnet', stack: 'dotnet' },
  // Scanned, never run by verify-runtime.sh (docker-in-docker needs a privileged container).
  { image: 'ai-dev-workflow-dind', stack: 'dind' },
];
// The base image of the Dev Container Features: one Dockerfile of its own, no stack variants.
export const BASE = { image: 'ai-dev-workflow-base', dockerfile: 'base/Dockerfile' };
// The test image `node docker/build.mjs published` builds from the published base digest and Features.
export const PUBLISHED_IMAGE = 'ai-dev-workflow-published';
const TAG = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;
const COMPONENT = '[a-z0-9]+(?:[._-][a-z0-9]+)*';
// <namespace>/<name> on Docker Hub, or <host>:<port>/<path> on another registry.
const REPOSITORY = new RegExp(`^(?:${COMPONENT}(?:/${COMPONENT})+|[a-z0-9.-]+:[0-9]+(?:/${COMPONENT})+)$`);

export function assertRepository(repository) {
  if (!REPOSITORY.test(repository ?? '')) {
    throw new Error(`invalid repository "${repository}" (expected <namespace>/<name>, e.g. marxx/ai-dev-workflow)`);
  }
}

export function assertTag(tag) {
  if (!TAG.test(tag ?? '')) throw new Error(`invalid image tag "${tag}"`);
}

export function defaultTag(date = new Date()) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}`;
}

// `devcontainer build` of the fixture workspace. No --no-cache: it implies --pull, which fails for the local-only base.
export function testImagePlan({ tag, stack, workspace, cli = DEVCONTAINER_CLI }) {
  assertTag(tag);
  const image = VARIANTS.find(variant => variant.stack === stack)?.image;
  if (!image) throw new Error(`unknown stack "${stack}"`);
  return [cli, ['build', '--workspace-folder', workspace, '--image-name', `${image}:${tag}`, '--image-name', `${image}:latest`]];
}

// cacheFrom (a repository) reuses the layers of its published :latest.
function baseArgs({ tag, revision, output, tags, cacheFrom, noCache = false }) {
  return [
    'buildx', 'build', '-f', path.join(DOCKER_DIR, BASE.dockerfile),
    ...tags.flatMap(name => ['-t', name]),
    '--label', `org.opencontainers.image.version=${tag}`,
    '--label', `org.opencontainers.image.revision=${revision}`,
    output, '--provenance=false', '--sbom=false',
    ...(cacheFrom ? ['--cache-from', `type=registry,ref=${cacheFrom}:latest`, '--cache-to', 'type=inline'] : []),
    ...(noCache ? ['--no-cache'] : []),
    path.join(DOCKER_DIR, 'base'),
  ];
}

export function basePlan({ tag, revision, noCache = false, cacheFrom }) {
  assertTag(tag);
  if (cacheFrom !== undefined) assertRepository(cacheFrom);
  return baseArgs({ tag, revision, noCache, cacheFrom, output: '--load', tags: [`${BASE.image}:${tag}`, `${BASE.image}:latest`] });
}

// The same build as basePlan with cacheFrom, so on the CI builder it is a fully cached re-run that pushes.
export function basePublishPlan({ tag, revision, repository }) {
  assertTag(tag);
  assertRepository(repository);
  return baseArgs({ tag, revision, cacheFrom: repository, output: '--push', tags: [`${repository}:${tag}`, `${repository}:latest`] });
}

const VOLATILE_LABELS = ['org.opencontainers.image.version', 'org.opencontainers.image.revision'];
const CONFIG_FIELDS = ['Env', 'Entrypoint', 'Cmd', 'WorkingDir', 'User', 'ExposedPorts', 'Volumes', 'StopSignal', 'Labels'];

function normalize(value) {
  if (value == null || value === '') return null;
  if (Array.isArray(value)) return value.length ? value : null;
  if (typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return keys.length ? Object.fromEntries(keys.map(key => [key, value[key]])) : null;
  }
  return value;
}

function comparableConfig(config, field) {
  let value = config?.[field];
  if (field === 'Labels' && value) {
    value = Object.fromEntries(Object.entries(value).filter(([key]) => !VOLATILE_LABELS.includes(key)));
  }
  return JSON.stringify(normalize(value));
}

// The OCI image config has no Healthcheck, Shell or OnBuild, so sameImage cannot see them; the
// Dockerfile must not use those instructions (docker/tests/build.test.mjs enforces it).
function sameLayers(local, remote) {
  const layers = local?.RootFS?.Layers ?? [];
  const diffIds = remote?.rootfs?.diff_ids ?? [];
  return layers.length === diffIds.length && layers.every((layer, i) => layer === diffIds[i]);
}

// After a push: the published image must carry exactly the layers of the image that was tested.
export function assertPublished(local, remote, ref) {
  if (!sameLayers(local, remote)) throw new Error(`published ${ref} layers differ from the tested local image`);
}

// local: `docker image inspect` object; remote: the OCI image config of the published image, or null.
// Same layers and config (ignoring the per-build version and revision labels) means nothing to publish.
export function sameImage(local, remote) {
  if (!remote) return false;
  if (!sameLayers(local, remote)) return false;
  return CONFIG_FIELDS.every(field => comparableConfig(local.Config, field) === comparableConfig(remote.config, field));
}

// result: { status, stdout, stderr } of `docker buildx imagetools inspect <ref> --format '{{json .Image}}'`.
// deniedIsMissing: GHCR answers denied/unauthorized for a package that does not exist yet. A token that really
// lacks access then fails at the push instead.
export function remoteLookup({ status, stdout, stderr }, { deniedIsMissing = false } = {}) {
  if (status === 0) return { config: JSON.parse(stdout) };
  if (/not found|manifest unknown/i.test(stderr ?? '')) return { missing: true };
  if (deniedIsMissing && /denied|unauthorized/i.test(stderr ?? '')) return { missing: true };
  throw new Error(`could not inspect the published image: ${(stderr || `exit ${status}`).trim()}`);
}

const DIGEST = /^sha256:[0-9a-f]{64}$/;

// result: `docker buildx imagetools inspect <ref> --format '{{json .Manifest}}'`, the manifest descriptor.
export function pushedDigest({ status, stdout, stderr }, ref) {
  if (status !== 0) throw new Error(`could not read the digest of ${ref}: ${(stderr || `exit ${status}`).trim()}`);
  let digest;
  try {
    digest = JSON.parse(stdout)?.digest;
  } catch {
    throw new Error(`could not read the digest of ${ref}: not a manifest descriptor`);
  }
  if (!DIGEST.test(digest ?? '')) throw new Error(`invalid digest "${digest}" for ${ref}`);
  return digest;
}

function gitRevision() {
  const git = args => spawnSync('git', args, { cwd: DOCKER_DIR, encoding: 'utf8' });
  const head = git(['rev-parse', 'HEAD']);
  if (head.status !== 0) return 'unknown';
  return `${head.stdout.trim()}${git(['status', '--porcelain']).stdout.trim() ? '-dirty' : ''}`;
}

function option(args, name) {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

const COMMANDS = ['base', 'published', 'push-base'];
const VALUE_OPTIONS = ['--tag', '--repository', '--digests-file', '--cache-from'];

// The command, or undefined for the default build; anything else positional is refused rather than built.
function command(args) {
  const positional = args.filter((arg, i) => !arg.startsWith('-') && !VALUE_OPTIONS.includes(args[i - 1]));
  if (positional.length > 1 || (positional.length && !COMMANDS.includes(positional[0]))) {
    throw new Error(`unknown command "${positional.join(' ')}" (expected nothing, ${COMMANDS.join(', ')})`);
  }
  return positional[0];
}

function run(commands, spawn = spawnSync) {
  for (const [command, commandArgs] of commands) {
    console.log(`\n> ${path.basename(command)} ${commandArgs.join(' ')}`);
    const result = spawn(command, commandArgs, { stdio: 'inherit' });
    if (result.status !== 0) return result.status ?? 1;
  }
  return 0;
}

const docker = (commands, spawn) => run(commands.map(args => ['docker', args]), spawn);

function capture(dockerArgs) {
  const result = spawnSync('docker', dockerArgs, { encoding: 'utf8' });
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.error?.message ?? result.stderr ?? '' };
}

function localImage(ref) {
  const result = capture(['image', 'inspect', ref]);
  if (result.status !== 0) throw new Error(`could not inspect ${ref}: ${result.stderr.trim()}`);
  return JSON.parse(result.stdout)[0];
}

function pushBase({ tag, repository, digestsFile }) {
  const args = basePublishPlan({ tag, revision: gitRevision(), repository });
  const pushedImages = [];
  const remoteRef = `${repository}:latest`;
  const found = remoteLookup(capture(['buildx', 'imagetools', 'inspect', remoteRef, '--format', '{{json .Image}}']), { deniedIsMissing: true });
  const local = localImage(`${BASE.image}:${tag}`);
  if (sameImage(local, found.config ?? null)) {
    console.log(`${remoteRef} unchanged; not pushed`);
  } else {
    const status = docker([args]);
    if (status !== 0) return status;
    const pushedRef = `${repository}:${tag}`;
    const pushed = remoteLookup(capture(['buildx', 'imagetools', 'inspect', pushedRef, '--format', '{{json .Image}}']));
    assertPublished(local, pushed.config ?? null, pushedRef);
    const digest = pushedDigest(capture(['buildx', 'imagetools', 'inspect', pushedRef, '--format', '{{json .Manifest}}']), pushedRef);
    pushedImages.push({ variant: 'base', repository, tag, digest });
    console.log(`Pushed ${repository}:{${tag},latest} (${digest}).`);
  }
  if (digestsFile) writeFileSync(digestsFile, `${JSON.stringify(pushedImages)}\n`);
  return 0;
}

function buildBase({ tag, noCache, cacheFrom }) {
  const plan = basePlan({ tag, revision: gitRevision(), noCache, cacheFrom });
  const drift = findDrift();
  if (drift.length) {
    for (const line of drift) console.error(`drift: ${line}`);
    console.error('Tool pins drifted from tools/inventory.json; run node docker/tools/inventory.mjs sync first.');
    return 1;
  }
  const status = docker([plan]);
  if (status === 0) console.log(`\nBuilt ${BASE.image}:${tag} (also tagged latest).`);
  return status;
}

const loadFeaturesConfig = () => JSON.parse(readFileSync(path.join(DOCKER_DIR, '../agent-src/config/features.json'), 'utf8'));

function buildPublished({ spawn, featuresConfig }) {
  const tmp = mkdtempSync(path.join(tmpdir(), 'adw-build-'));
  try {
    const workspace = publishedFixture({ featuresConfig, tmp });
    const status = run([[DEVCONTAINER_CLI, ['build', '--workspace-folder', workspace, '--image-name', `${PUBLISHED_IMAGE}:latest`]]], spawn);
    if (status === 0) console.log(`\nBuilt ${PUBLISHED_IMAGE}:latest from the published base and Features.`);
    return status;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export function main(args, { findDrift: drifted = findDrift, spawn = spawnSync, featuresConfig } = {}) {
  const tag = option(args, '--tag') ?? defaultTag();
  const cmd = command(args);
  if (cmd !== 'base' && args.includes('--cache-from')) throw new Error('--cache-from applies only to the base command');
  if (cmd === 'push-base') return pushBase({ tag, repository: option(args, '--repository'), digestsFile: option(args, '--digests-file') });
  if (cmd === 'published') return buildPublished({ spawn, featuresConfig: featuresConfig ?? loadFeaturesConfig() });
  if (cmd === 'base') return buildBase({ tag, noCache: args.includes('--no-cache'), cacheFrom: option(args, '--cache-from') });
  const drift = drifted();
  if (drift.length) {
    for (const line of drift) console.error(`drift: ${line}`);
    console.error('Tool pins, Feature versions or the base image drifted from tools/inventory.json; run node docker/tools/inventory.mjs sync first.');
    return 1;
  }
  const basePlanArgs = basePlan({ tag, revision: gitRevision(), noCache: args.includes('--no-cache') });
  let status = docker([basePlanArgs], spawn);
  if (status !== 0) return status;
  const tmp = mkdtempSync(path.join(tmpdir(), 'adw-build-'));
  try {
    for (const variant of VARIANTS) {
      const workspace = prepareFixture({ stack: variant.stack, baseImage: `${BASE.image}:${tag}`, featuresDir: FEATURES_DIR, tmp });
      status = run([testImagePlan({ tag, stack: variant.stack, workspace })], spawn);
      if (status !== 0) return status;
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`\nBuilt ${VARIANTS.map(variant => `${variant.image}:${tag}`).join(', ')} (also tagged latest).`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
