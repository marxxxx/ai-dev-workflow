#!/usr/bin/env node
// Builds every agent image from the one multi-stage Dockerfile (the variant selects its stack) and
// tags each as <tag> and latest, and publishes a build into one registry repository with the variant
// as tag prefix.
//   node docker/build.mjs [--tag 2026.09.11] [--no-cache]
//   node docker/build.mjs push --repository marxx/ai-dev-workflow [--tag 2026.09.11]
// Use --no-cache after a tool update so unpinned apt layers are refreshed as well.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findDrift } from './tools/inventory.mjs';

const DOCKER_DIR = fileURLToPath(new URL('.', import.meta.url));
export const VARIANTS = [
  { image: 'ai-dev-workflow', stack: 'generic', tagPrefix: '' },
  { image: 'ai-dev-workflow-node', stack: 'node', tagPrefix: 'node-' },
  { image: 'ai-dev-workflow-dotnet', stack: 'dotnet', tagPrefix: 'dotnet-' },
];
const TAG = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;
const REPOSITORY = /^[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)+$/;

function assertTag(tag) {
  if (!TAG.test(tag ?? '')) throw new Error(`invalid image tag "${tag}"`);
}

export function defaultTag(date = new Date()) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}`;
}

// Tags every variant before the first push, so a missing local image publishes nothing.
export function pushPlan({ tag, repository }) {
  assertTag(tag);
  if (!REPOSITORY.test(repository ?? '')) {
    throw new Error(`invalid repository "${repository}" (expected <namespace>/<name>, e.g. marxx/ai-dev-workflow)`);
  }
  const targets = VARIANTS.map(({ image, tagPrefix }) => ({
    source: `${image}:${tag}`,
    names: [`${repository}:${tagPrefix}${tag}`, `${repository}:${tagPrefix}latest`],
  }));
  return [
    ...targets.flatMap(({ source, names }) => names.map(name => ['tag', source, name])),
    ...targets.flatMap(({ names }) => names.map(name => ['push', name])),
  ];
}

// The stages up to each stack are shared, so later variants reuse the earlier ones' cached layers.
// cacheFrom is reserved for a registry cache source and not used yet.
export function buildPlan({ tag, revision, noCache = false, cacheFrom }) {
  assertTag(tag);
  return VARIANTS.map(({ image, stack }) => ({
    image,
    args: [
      'buildx', 'build', '-f', path.join(DOCKER_DIR, 'Dockerfile'),
      '--build-arg', `STACK=${stack}`,
      '-t', `${image}:${tag}`, '-t', `${image}:latest`,
      '--label', `org.opencontainers.image.version=${tag}`,
      '--label', `org.opencontainers.image.revision=${revision}`,
      '--load', '--provenance=false', '--sbom=false',
      ...(noCache ? ['--no-cache'] : []),
      DOCKER_DIR,
    ],
  }));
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

function main(args) {
  const tag = option(args, '--tag') ?? defaultTag();
  if (args[0] === 'push') {
    const repository = option(args, '--repository');
    const status = docker(pushPlan({ tag, repository }));
    if (status === 0) console.log(`\nPushed ${repository}:{,node-,dotnet-}{${tag},latest}.`);
    return status;
  }
  const plan = buildPlan({ tag, revision: gitRevision(), noCache: args.includes('--no-cache') });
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
