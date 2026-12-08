import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localInstallsAfter } from './run-tests.mjs';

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
