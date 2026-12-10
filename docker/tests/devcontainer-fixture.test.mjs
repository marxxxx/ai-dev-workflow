import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixtureConfig, prepareFixture, publishedFixture, PUBLISHED_COMPOSITION, SCAN_COMPOSITIONS, TEST_COMPOSITIONS } from '../devcontainer-fixture.mjs';

const featuresDir = fileURLToPath(new URL('../../features', import.meta.url));

test('fixtureConfig lists the stack Feature last and references local copies', () => {
  const config = fixtureConfig({ stack: 'dotnet', baseImage: 'ai-dev-workflow-base:t' });
  assert.equal(config.image, 'ai-dev-workflow-base:t');
  assert.equal(Object.keys(config.features).at(-1), './dotnet-stack');
  assert.deepEqual(Object.keys(config.features), TEST_COMPOSITIONS.dotnet.map(id => `./${id}`));
  assert.equal(config.remoteUser, 'dev');
  assert.equal(config.workspaceFolder, '/workspace');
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
    assert.ok(existsSync(path.join(b, '.devcontainer/toolstack/install.sh')));
    assert.ok(existsSync(path.join(b, '.devcontainer/devcontainer.json')));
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
