import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixtureConfig, prepareFixture, TEST_COMPOSITIONS } from '../devcontainer-fixture.mjs';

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
