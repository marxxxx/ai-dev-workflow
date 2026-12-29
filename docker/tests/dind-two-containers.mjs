#!/usr/bin/env node
// Two containers of one project at the same time, each with its own Docker (docker-in-docker): two checkouts with the
// devcontainer.json the generator writes, started with `devcontainer up`. A JetBrains IDE next to ./adw.sh is the same
// case, two ids on one project, but no IDE runs here. Only the Features toolstack and docker-in-docker are kept, so the build stays
// short; they come from this checkout, the base from ADW_BASE_IMAGE (default ai-dev-workflow-base:latest).
// Needs privileged containers. Removes only what it started: containers, their named volumes and the built images.
//   node docker/tests/dind-two-containers.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderDevcontainerFiles } from '../../agent-src/lib/container.mjs';
import { DEVCONTAINER_FILE } from '../../agent-src/lib/constants.mjs';
import { parseJsonc } from '../../agent-src/lib/jsonc.mjs';
import { DEVCONTAINER_CLI } from '../build.mjs';
import { prepareFixture } from '../devcontainer-fixture.mjs';

const FEATURES_DIR = fileURLToPath(new URL('../../features', import.meta.url));
const baseImage = process.env.ADW_BASE_IMAGE || 'ai-dev-workflow-base:latest';
const DOCKER_DATA = '/var/lib/docker';
const SHARED = ['/workspace', '/var/lib/adw/state'];

function spawn(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 900_000, maxBuffer: 64 * 1024 * 1024, ...options });
  if (result.error) throw result.error;
  return result;
}
function ok(result, label) {
  assert.equal(result.status, 0, `${label} failed (exit ${result.status}):\n${(result.stderr || '').slice(-4000)}\n${(result.stdout || '').slice(-4000)}`);
  return result.stdout;
}
const docker = (...args) => spawn('docker', args);
const inspect = id => JSON.parse(ok(docker('inspect', '--type', 'container', '--format', '{{json .}}', id), 'docker inspect'));
const volume = (id, target) => inspect(id).Mounts.find(m => m.Type === 'volume' && m.Destination === target)?.Name;

// What to remove again, recorded after each `up`, also a failed one: a recreated container no longer names its volumes.
const created = { containers: new Set(), volumes: new Set(), images: new Set() };
function record(checkout) {
  for (const id of docker('ps', '-aq', '--no-trunc', '--filter', `label=devcontainer.local_folder=${checkout}`).stdout.split('\n').filter(Boolean)) {
    const { Mounts: mounts, Config: { Image: image } } = inspect(id);
    created.containers.add(id);
    for (const m of mounts) if (m.Type === 'volume') created.volumes.add(m.Name);
    if (/^vsc-.*-features(-uid)?$/.test(image)) [image, image.replace(/-uid$/, '')].forEach(name => created.images.add(name));
  }
}
function up(checkout, ...extra) {
  const result = spawn(DEVCONTAINER_CLI, ['up', '--workspace-folder', checkout, ...extra], { stdio: ['ignore', 'pipe', 'inherit'] });
  record(checkout);
  const line = result.stdout.trim().split('\n').reverse().find(entry => entry.startsWith('{'));
  const outcome = line ? JSON.parse(line) : {};
  assert.equal(outcome.outcome, 'success', `devcontainer up failed (exit ${result.status}): ${result.stdout.slice(-4000)}`);
  return outcome.containerId;
}
const exec = (checkout, script) => spawn(DEVCONTAINER_CLI, ['exec', '--workspace-folder', checkout, 'bash', '-c', script]);
const sh = (checkout, script) => ok(exec(checkout, script), script);
const dockerId = checkout => sh(checkout, 'docker info --format "{{.ID}}"').trim();

const temporary = mkdtempSync(path.join(tmpdir(), 'adw-dind-two-'));
try {
  const name = `dind-${randomUUID()}`;
  const rendered = renderDevcontainerFiles({ name, stack: 'generic', backend: 'file', dind: true }).find(f => f.path === DEVCONTAINER_FILE);
  const config = parseJsonc(rendered.content, DEVCONTAINER_FILE);
  config.features = Object.fromEntries(Object.entries(config.features).filter(([ref]) => /\/(toolstack|docker-in-docker):/.test(ref)));
  assert.equal(Object.keys(config.features).length, 2, `the generated Features: ${rendered.content}`);
  const [a, b] = [1, 2].map(() => prepareFixture({ stack: 'generic', baseImage, featuresDir: FEATURES_DIR, tmp: temporary, config }));

  let idA = up(a);
  const idB = up(b);
  assert.notEqual(dockerId(a), dockerId(b), 'both containers answer with the same Docker daemon');
  assert.ok(volume(idA, DOCKER_DATA) && volume(idB, DOCKER_DATA), `no volume at ${DOCKER_DATA}`);
  assert.notEqual(volume(idA, DOCKER_DATA), volume(idB, DOCKER_DATA), 'both containers keep Docker data in one volume');
  for (const target of SHARED) assert.equal(volume(idA, target), volume(idB, target), `the containers do not share ${target}`);
  console.log('ok: two running containers of one project have a Docker daemon and volume each, and share workspace and logins');

  // An image made without a registry.
  sh(a, 'tar -c --files-from /dev/null | docker import - adw-marker:1');
  assert.notEqual(exec(b, 'docker image inspect adw-marker:1').status, 0, 'the image of one container shows up in the other');
  idA = up(a, '--remove-existing-container');
  sh(a, 'docker image inspect adw-marker:1');
  dockerId(b);
  console.log('ok: Docker data survives a recreated container, while the other one keeps running');
} finally {
  for (const id of created.containers) docker('rm', '-f', id);
  for (const name of created.volumes) {
    const removed = docker('volume', 'rm', name);
    if (removed.status !== 0) console.error(`could not remove volume ${name}: ${removed.stderr.trim()}`);
  }
  // Untags only: the Feature layers stay in the build cache.
  for (const name of created.images) docker('image', 'rm', name);
  rmSync(temporary, { recursive: true, force: true });
}
