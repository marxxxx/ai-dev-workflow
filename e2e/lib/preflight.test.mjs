import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runPreflight } from './preflight.mjs';
import { loadConfig } from './config.mjs';

const config = loadConfig();
const exec = (cmd, args) => {
  const k = `${cmd} ${args.join(' ')}`;
  if (k === 'docker info --format {{.ServerVersion}}') return '29.8.1';
  if (k === `docker image inspect --format {{.Id}} ${config.baseImage}`) return 'sha256:x';
  throw new Error(k);
};
const preflight = (over = {}) => runPreflight({ config, harnesses: ['codex'], exec, loginProblem: () => null, platform: 'linux', root: '/home/u/src/adw', ...over });

test('preflight passes with Docker, the base image and the logins', () => {
  assert.deepEqual(preflight(), { ok: true, problems: [], warnings: [] });
});

test('preflight refuses native Windows and warns for a repo on a Windows drive under WSL', () => {
  const win = preflight({ exec: () => { throw new Error('must not run'); }, platform: 'win32', root: 'C:\\src\\adw' });
  assert.equal(win.ok, false);
  assert.deepEqual(win.problems, ['native Windows is not supported: run the E2E self-test inside WSL2 (see docs/adw-e2e/README.md)']);
  const mnt = preflight({ root: '/mnt/c/src/adw' });
  assert.equal(mnt.ok, true);
  assert.match(mnt.warnings[0], /\/mnt\/c/);
});

test('preflight names the command that builds a missing base image, unless Docker itself is the problem', () => {
  const failing = (what) => (cmd, args) => { if (args[0] === what) throw new Error(`${what} failed\nmore`); return exec(cmd, args); };
  assert.deepEqual(preflight({ exec: failing('image') }).problems, [`base image ${config.baseImage} is missing: run node docker/build.mjs base`]);
  const down = preflight({ exec: (cmd, args) => failing('info')(cmd, args[0] === 'image' ? ['info'] : args) });
  assert.equal(down.ok, false);
  assert.deepEqual(down.problems, ['docker not found or not running: info failed']);
});

test('preflight reports each missing login once', () => {
  const loginProblem = (h) => (h === 'vibe' ? 'no Mistral key' : h === 'claude-code' ? null : 'no Claude token');
  const r = preflight({ harnesses: ['claude-code', 'codex', 'opencode', 'vibe'], loginProblem });
  assert.equal(r.ok, false);
  assert.deepEqual(r.problems, ['no Claude token', 'no Mistral key']);
});
