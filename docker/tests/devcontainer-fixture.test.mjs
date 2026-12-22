import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { adwMounts, workspaceVolumeMount } from '../../agent-src/lib/constants.mjs';
import { FIXTURE_ORIGIN, fixtureConfig, localizeFeatures, prepareFixture, publishedFixture, PUBLISHED_COMPOSITION, SCAN_COMPOSITIONS, TEST_COMPOSITIONS } from '../devcontainer-fixture.mjs';

const featuresDir = fileURLToPath(new URL('../../features', import.meta.url));

test('fixtureConfig lists the stack Feature last and references local copies', () => {
  const config = fixtureConfig({ stack: 'dotnet', baseImage: 'ai-dev-workflow-base:t', volumeName: 'f1' });
  assert.equal(config.image, 'ai-dev-workflow-base:t');
  assert.equal(Object.keys(config.features).at(-1), './dotnet-stack');
  assert.deepEqual(Object.keys(config.features), TEST_COMPOSITIONS.dotnet.map(id => `./${id}`));
  assert.equal(config.remoteUser, 'dev');
  assert.equal(config.workspaceFolder, '/workspace');
  assert.equal(config.workspaceMount, workspaceVolumeMount('f1'));
  assert.deepEqual(config.mounts, adwMounts('f1', ['toolstack', 'dotnet-stack']));
});

test('the generic composition has no stack Feature and no docker-in-docker', () => {
  const ids = TEST_COMPOSITIONS.generic;
  assert.ok(!ids.includes('docker-in-docker') && !ids.some(id => id.endsWith('-stack')));
  assert.equal(ids[0], 'toolstack');
});

test('the dind scan composition is the generic one plus docker-in-docker', () => {
  assert.deepEqual(SCAN_COMPOSITIONS.dind, [...TEST_COMPOSITIONS.generic, 'docker-in-docker']);
  assert.equal(Object.keys(fixtureConfig({ stack: 'dind', baseImage: 'b' }).features).at(-1), './docker-in-docker');
  assert.throws(() => fixtureConfig({ stack: 'go', baseImage: 'b' }), /stack/);
});

test('every composition carries the mistral-vibe Feature', () => {
  assert.ok(Object.keys(fixtureConfig({ stack: 'node', baseImage: 'b' }).features).includes('./mistral-vibe'));
  assert.ok(PUBLISHED_COMPOSITION.includes('mistral-vibe'));
});

// Nothing is published unscanned: the image `build.mjs published` builds and scan.mjs --published scans carries them all.
test('the published composition is every Feature in features/src', () => {
  assert.deepEqual([...PUBLISHED_COMPOSITION].sort(), readdirSync(path.join(featuresDir, 'src')).sort());
});

test('prepareFixture copies the current features/src into a fresh directory each time', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'adw-fixture-test-'));
  try {
    const a = prepareFixture({ stack: 'generic', baseImage: 'b', featuresDir, tmp });
    const b = prepareFixture({ stack: 'generic', baseImage: 'b', featuresDir, tmp });
    assert.notEqual(a, b);
    // Fixed names would hand one run the volumes of another.
    const mountOf = ws => JSON.parse(readFileSync(path.join(ws, '.devcontainer/devcontainer.json'), 'utf8')).workspaceMount;
    assert.notEqual(mountOf(a), mountOf(b));
    assert.ok(existsSync(path.join(b, '.devcontainer/toolstack/install.sh')));
    assert.ok(existsSync(path.join(b, '.devcontainer/devcontainer.json')));
    assert.ok(existsSync(path.join(b, '.adw/outbox/.gitkeep')));
    const git = (...args) => spawnSync('git', ['-C', b, ...args], { encoding: 'utf8' }).stdout.trim();
    assert.equal(git('rev-parse', '--abbrev-ref', 'HEAD'), 'main');
    assert.equal(git('remote', 'get-url', 'origin'), FIXTURE_ORIGIN);
    assert.match(git('rev-parse', 'HEAD'), /^[0-9a-f]{40}$/);
    assert.equal(git('status', '--porcelain'), '', 'the fixture checkout is clean (devcontainer files and the outbox are ignored)');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

const GHCR = 'ghcr.io/marxxxx/ai-dev-workflow';
const generated = {
  name: 'shop',
  image: `${GHCR}/base@sha256:${'b'.repeat(64)}`,
  features: { [`${GHCR}/toolstack:1.0.0`]: {}, [`${GHCR}/azure-cli:1.0.0`]: { flag: true }, 'ghcr.io/other/feature:2': { x: 1 } },
  remoteUser: 'dev',
  runArgs: ['--cap-drop=ALL'],
};

test('localizeFeatures points the adw Features at local copies and the base at the local image', () => {
  const config = localizeFeatures(generated, { baseImage: 'ai-dev-workflow-base:latest' });
  assert.equal(config.image, 'ai-dev-workflow-base:latest');
  assert.deepEqual(Object.entries(config.features), [['./toolstack', {}], ['./azure-cli', { flag: true }], ['ghcr.io/other/feature:2', { x: 1 }]]);
  assert.deepEqual(config.runArgs, ['--cap-drop=ALL']);
  assert.equal(config.name, 'shop');
  assert.equal(generated.image.startsWith(GHCR), true, 'the input is left as it was');
});

test('localizeFeatures sets BASE_IMAGE in build mode', () => {
  const build = { build: { dockerfile: 'Dockerfile', args: { BASE_IMAGE: `${GHCR}/base@sha256:${'c'.repeat(64)}`, HTTP_PROXY: '${localEnv:HTTP_PROXY}' } },
    features: { [`${GHCR}/toolstack:1.0.5`]: {} } };
  const config = localizeFeatures(build, { baseImage: 'ai-dev-workflow-base:latest' });
  assert.deepEqual(config.build, { dockerfile: 'Dockerfile', args: { BASE_IMAGE: 'ai-dev-workflow-base:latest', HTTP_PROXY: '${localEnv:HTTP_PROXY}' } });
  assert.equal(config.image, undefined);
  assert.deepEqual(Object.keys(config.features), ['./toolstack']);
});

test('prepareFixture with a config writes it localized next to the copied Features', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'adw-fixture-test-'));
  try {
    const ws = prepareFixture({ stack: 'generic', baseImage: 'ai-dev-workflow-base:latest', featuresDir, tmp, config: generated });
    const written = JSON.parse(readFileSync(path.join(ws, '.devcontainer/devcontainer.json'), 'utf8'));
    assert.deepEqual(written, localizeFeatures(generated, { baseImage: 'ai-dev-workflow-base:latest' }));
    assert.ok(existsSync(path.join(ws, '.devcontainer/toolstack/install.sh')));
    assert.ok(existsSync(path.join(ws, '.devcontainer/azure-cli/devcontainer-feature.json')));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

const digest = `ghcr.io/x/base@sha256:${'a'.repeat(64)}`;
const versions = Object.fromEntries(PUBLISHED_COMPOSITION.map(id => [id, '1.0.0']));

test('publishedFixture uses the features.json refs and the pinned base digest', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'adw-fixture-test-'));
  try {
    const ws = publishedFixture({ featuresConfig: { registry: 'ghcr.io/x', base: digest, features: { ...versions, toolstack: '1.0.2' } }, tmp });
    const config = JSON.parse(readFileSync(path.join(ws, '.devcontainer/devcontainer.json'), 'utf8'));
    assert.equal(config.image, digest);
    assert.ok(config.features['ghcr.io/x/toolstack:1.0.2']);
    assert.ok(config.features['ghcr.io/x/dotnet-stack:1.0.0'] && config.features['ghcr.io/x/node-stack:1.0.0']);
    assert.ok(!existsSync(path.join(ws, '.devcontainer/toolstack')));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('publishedFixture refuses a features.json without a base digest', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'adw-fixture-test-'));
  try {
    for (const base of [null, 'ghcr.io/x/base:latest', 'ghcr.io/x/base@sha256:abc']) {
      assert.throws(() => publishedFixture({ featuresConfig: { registry: 'ghcr.io/x', base, features: versions }, tmp }), /base/);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('publishedFixture refuses a Feature without a published version', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'adw-fixture-test-'));
  try {
    assert.throws(() => publishedFixture({ featuresConfig: { registry: 'ghcr.io/x', base: digest, features: { toolstack: '1.0.0' } }, tmp }), /node-stack/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
