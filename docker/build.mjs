#!/usr/bin/env node
// Builds every agent image from the one multi-stage Dockerfile (the variant selects its stack) and
// tags each as <tag> and latest, and publishes the variants that changed into one registry repository
// with the variant as tag prefix.
//   node docker/build.mjs [--tag 2026.09.11] [--no-cache] [--cache-from marxx/ai-dev-workflow]
//   node docker/build.mjs base [--tag t] [--no-cache]; push-base --repository ghcr.io/<owner>/<repo>/base [--tag t] [--digests-file f]
//   node docker/build.mjs push --repository marxx/ai-dev-workflow [--tag 2026.09.11] [--digests-file pushed.json]
// --digests-file records what was pushed, [{ variant, repository, tag, digest }], for CI to attest.
// The core refresh date (ARG CORE_REFRESH) rebuilds the apt layers; --no-cache is an optional full rebuild.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findDrift } from './tools/inventory.mjs';

const DOCKER_DIR = fileURLToPath(new URL('.', import.meta.url));
export const VARIANTS = [
  { image: 'ai-dev-workflow', stack: 'generic', tagPrefix: '' },
  { image: 'ai-dev-workflow-node', stack: 'node', tagPrefix: 'node-' },
  { image: 'ai-dev-workflow-dotnet', stack: 'dotnet', tagPrefix: 'dotnet-' },
];
// The base image of the Dev Container Features: one Dockerfile of its own, no stack variants.
export const BASE = { image: 'ai-dev-workflow-base', dockerfile: 'base/Dockerfile' };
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

// The stages up to each stack are shared, so later variants reuse the earlier ones' cached layers.
// cacheFrom (a repository) additionally reuses the layers of the published <prefix>latest image.
function buildArgs({ tag, revision, variant, output, tags, cacheFrom, noCache = false }) {
  return [
    'buildx', 'build', '-f', path.join(DOCKER_DIR, 'Dockerfile'),
    '--build-arg', `STACK=${variant.stack}`,
    ...tags.flatMap(name => ['-t', name]),
    '--label', `org.opencontainers.image.version=${tag}`,
    '--label', `org.opencontainers.image.revision=${revision}`,
    output, '--provenance=false', '--sbom=false',
    ...(cacheFrom ? ['--cache-from', `type=registry,ref=${cacheFrom}:${variant.tagPrefix}latest`, '--cache-to', 'type=inline'] : []),
    ...(noCache ? ['--no-cache'] : []),
    DOCKER_DIR,
  ];
}

export function buildPlan({ tag, revision, noCache = false, cacheFrom }) {
  assertTag(tag);
  if (cacheFrom !== undefined) assertRepository(cacheFrom);
  return VARIANTS.map(variant => ({
    image: variant.image,
    args: buildArgs({
      tag, revision, variant, noCache, cacheFrom,
      output: '--load',
      tags: [`${variant.image}:${tag}`, `${variant.image}:latest`],
    }),
  }));
}

// The same build as buildPlan, so on the CI builder it is a fully cached re-run that pushes.
export function publishPlan({ tag, revision, repository, variant }) {
  assertTag(tag);
  assertRepository(repository);
  return buildArgs({
    tag, revision, variant, cacheFrom: repository,
    output: '--push',
    tags: [`${repository}:${variant.tagPrefix}${tag}`, `${repository}:${variant.tagPrefix}latest`],
  });
}

// cacheFrom (a repository) reuses the layers of its published :latest, as buildArgs does for the variants.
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

function docker(commands) {
  for (const dockerArgs of commands) {
    console.log(`\n> docker ${dockerArgs.join(' ')}`);
    const result = spawnSync('docker', dockerArgs, { stdio: 'inherit' });
    if (result.status !== 0) return result.status ?? 1;
  }
  return 0;
}

function capture(dockerArgs) {
  const result = spawnSync('docker', dockerArgs, { encoding: 'utf8' });
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.error?.message ?? result.stderr ?? '' };
}

function localImage(ref) {
  const result = capture(['image', 'inspect', ref]);
  if (result.status !== 0) throw new Error(`could not inspect ${ref}: ${result.stderr.trim()}`);
  return JSON.parse(result.stdout)[0];
}

function push({ tag, repository, digestsFile }) {
  const revision = gitRevision();
  const pushedImages = [];
  const plans = VARIANTS.map(variant => ({ variant, args: publishPlan({ tag, revision, repository, variant }) }));
  for (const { variant, args } of plans) {
    const remoteRef = `${repository}:${variant.tagPrefix}latest`;
    const found = remoteLookup(capture(['buildx', 'imagetools', 'inspect', remoteRef, '--format', '{{json .Image}}']));
    const local = localImage(`${variant.image}:${tag}`);
    if (sameImage(local, found.config ?? null)) {
      console.log(`${remoteRef} unchanged; not pushed`);
      continue;
    }
    const status = docker([args]);
    if (status !== 0) return status;
    const pushedRef = `${repository}:${variant.tagPrefix}${tag}`;
    const pushed = remoteLookup(capture(['buildx', 'imagetools', 'inspect', pushedRef, '--format', '{{json .Image}}']));
    assertPublished(local, pushed.config ?? null, pushedRef);
    const digest = pushedDigest(capture(['buildx', 'imagetools', 'inspect', pushedRef, '--format', '{{json .Manifest}}']), pushedRef);
    pushedImages.push({ variant: variant.stack, repository, tag: `${variant.tagPrefix}${tag}`, digest });
    console.log(`Pushed ${repository}:${variant.tagPrefix}{${tag},latest} (${digest}).`);
  }
  if (digestsFile) writeFileSync(digestsFile, `${JSON.stringify(pushedImages)}\n`);
  return 0;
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

function main(args) {
  const tag = option(args, '--tag') ?? defaultTag();
  if (args[0] === 'push') return push({ tag, repository: option(args, '--repository'), digestsFile: option(args, '--digests-file') });
  if (args[0] === 'push-base') return pushBase({ tag, repository: option(args, '--repository'), digestsFile: option(args, '--digests-file') });
  if (args[0] === 'base') return buildBase({ tag, noCache: args.includes('--no-cache'), cacheFrom: option(args, '--cache-from') });
  const plan = buildPlan({ tag, revision: gitRevision(), noCache: args.includes('--no-cache'), cacheFrom: option(args, '--cache-from') });
  const drift = findDrift();
  if (drift.length) {
    for (const line of drift) console.error(`drift: ${line}`);
    console.error('Tool pins drifted from tools/inventory.json; run node docker/tools/inventory.mjs sync first.');
    return 1;
  }
  const status = docker(plan.map(step => step.args));
  if (status !== 0) return status;
  console.log(`\nBuilt ${plan.map(step => `${step.image}:${tag}`).join(', ')} (also tagged latest).`);
  console.log(`Pin a project to this build with AGENT_IMAGE=<image>:${tag}.`);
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
