import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copyFeatures, localInstallsAfter } from './run-tests.mjs';

const G = 'ghcr.io/marxxxx/ai-dev-workflow/';

test('a collection id with a local src becomes ./id', () => {
  assert.deepEqual(localInstallsAfter({ id: 'x', installsAfter: [`${G}toolstack`] }, ['toolstack']).installsAfter, ['./toolstack']);
});
test('a tagged ref becomes ./id', () => {
  assert.deepEqual(localInstallsAfter({ installsAfter: [`${G}toolstack:1`, `${G}toolstack@sha256:ab`] }, ['toolstack']).installsAfter, ['./toolstack', './toolstack']);
});
test('foreign ids and ids without a local src are untouched', () => {
  const refs = ['ghcr.io/devcontainers/features/node', `${G}other`, 'plain'];
  assert.deepEqual(localInstallsAfter({ installsAfter: refs }, ['toolstack']).installsAfter, refs);
});
test('the rest of the JSON is unchanged, and a missing installsAfter passes through', () => {
  const json = { id: 'x', options: { a: 1 }, installsAfter: [`${G}toolstack`] };
  assert.deepEqual({ ...localInstallsAfter(json, ['toolstack']), installsAfter: null }, { ...json, installsAfter: null });
  const none = { id: 'y' };
  assert.deepEqual(localInstallsAfter(none, ['toolstack']), none);
});

test('copyFeatures copies each Feature dir with local installsAfter refs and without node_modules', () => {
  const root = mkdtempSync(join(tmpdir(), 'copy-features-'));
  try {
    const src = join(root, 'src');
    for (const id of ['toolstack', 'playwright']) mkdirSync(join(src, id, 'node_modules', 'x'), { recursive: true });
    writeFileSync(join(src, 'toolstack', 'devcontainer-feature.json'), JSON.stringify({ id: 'toolstack' }));
    writeFileSync(join(src, 'toolstack', 'install.sh'), 'echo hi\n');
    writeFileSync(join(src, 'playwright', 'devcontainer-feature.json'),
      JSON.stringify({ id: 'playwright', installsAfter: [`${G}toolstack`, 'ghcr.io/devcontainers/features/node'] }));
    const dest = join(root, 'out', '.devcontainer');
    assert.deepEqual(copyFeatures(src, dest).sort(), ['playwright', 'toolstack']);
    assert.deepEqual(JSON.parse(readFileSync(join(dest, 'playwright', 'devcontainer-feature.json'), 'utf8')).installsAfter,
      ['./toolstack', 'ghcr.io/devcontainers/features/node']);
    assert.equal(readFileSync(join(dest, 'toolstack', 'install.sh'), 'utf8'), 'echo hi\n');
    assert.equal(existsSync(join(dest, 'toolstack', 'node_modules')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
