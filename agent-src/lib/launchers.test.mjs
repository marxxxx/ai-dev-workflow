// The runtime launcher template agent-src/container/launch.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { syncCerts } from '../container/launch.mjs';
import { makeTmpRoot } from '../test-helpers.mjs';

const setup = () => {
  const { root, cleanup } = makeTmpRoot();
  const ca = path.join(root, 'ca');
  const dest = path.join(root, 'dest');
  fs.mkdirSync(ca);
  return { ca, dest, cleanup };
};

test('syncCerts copies only certificate extensions (case-insensitive, top level)', () => {
  const { ca, dest, cleanup } = setup();
  try {
    for (const n of ['a.crt', 'b.PEM', 'c.cer', 'd.Cert', 'e.txt', 'f.key']) fs.writeFileSync(path.join(ca, n), n);
    fs.mkdirSync(path.join(ca, 'sub.crt'));
    fs.mkdirSync(path.join(ca, 'nested'));
    fs.writeFileSync(path.join(ca, 'nested', 'g.crt'), 'g');
    const { copied, removed } = syncCerts(ca, dest);
    assert.deepEqual(copied.sort(), ['a.crt', 'b.PEM', 'c.cer', 'd.Cert']);
    assert.deepEqual(removed, []);
    assert.deepEqual(fs.readdirSync(dest).sort(), ['.gitkeep', 'a.crt', 'b.PEM', 'c.cer', 'd.Cert']);
  } finally { cleanup(); }
});

test('syncCerts copies only changed files on a second run', () => {
  const { ca, dest, cleanup } = setup();
  try {
    fs.writeFileSync(path.join(ca, 'a.crt'), '1');
    fs.writeFileSync(path.join(ca, 'b.crt'), '1');
    syncCerts(ca, dest);
    assert.deepEqual(syncCerts(ca, dest), { copied: [], removed: [] });
    fs.writeFileSync(path.join(ca, 'b.crt'), '2');
    assert.deepEqual(syncCerts(ca, dest).copied, ['b.crt']);
    assert.equal(fs.readFileSync(path.join(dest, 'b.crt'), 'utf8'), '2');
  } finally { cleanup(); }
});

test('syncCerts removes certificates gone from the source and keeps .gitkeep and other files', () => {
  const { ca, dest, cleanup } = setup();
  try {
    fs.writeFileSync(path.join(ca, 'a.crt'), '1');
    syncCerts(ca, dest);
    fs.writeFileSync(path.join(dest, 'notes.txt'), 'mine');
    fs.rmSync(path.join(ca, 'a.crt'));
    assert.deepEqual(syncCerts(ca, dest), { copied: [], removed: ['a.crt'] });
    assert.deepEqual(fs.readdirSync(dest).sort(), ['.gitkeep', 'notes.txt']);
  } finally { cleanup(); }
});

test('syncCerts on an empty source leaves just .gitkeep', () => {
  const { ca, dest, cleanup } = setup();
  try {
    syncCerts(ca, dest);
    assert.deepEqual(fs.readdirSync(dest), ['.gitkeep']);
  } finally { cleanup(); }
});

test('syncCerts throws for a relative or missing caDir', () => {
  const { dest, cleanup } = setup();
  try {
    assert.throws(() => syncCerts('certs', dest), /AGENT_CA_DIR=certs is not an existing absolute directory/);
    assert.throws(() => syncCerts('/nonexistent-adw-dir', dest), /is not an existing absolute directory/);
  } finally { cleanup(); }
});

// --- launcher template (main, env, args) and renderLaunchers ---

import { execFileSync } from 'node:child_process';
import { parseEnvFile, loadEnv, npxInvocation, upArgs, execArgs, main } from '../container/launch.mjs';
import { renderLaunchers } from './launchers.mjs';
import { DEVCONTAINER_FILE, COMPOSE_FILES, LAUNCHERS, BANNER_PREFIX } from './constants.mjs';

const FEATURES = { devcontainerCli: '9.9.9' };
const withDevcontainer = (root) => {
  fs.mkdirSync(path.join(root, '.devcontainer'), { recursive: true });
  fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), '{}');
};
const runMain = (argv, root, env = {}) => {
  const calls = [];
  const logs = [];
  const status = main(argv, {
    root, env, platform: 'linux', log: (m) => logs.push(m),
    spawn: (c, a, o) => { calls.push({ c, a, o }); return { status: 0 }; },
  });
  return { calls, logs, status };
};

test('parseEnvFile strips CR and one pair of quotes', () => {
  assert.deepEqual(parseEnvFile('A="x"\r\nexport B=y\r\n# c\r\n1X=no\r\nC=\'q\'\r\nnoeq\r\n'), { A: 'x', B: 'y', C: 'q' });
});

test('loadEnv never overrides a set variable, even an empty one', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    fs.mkdirSync(path.join(root, '.adw'));
    fs.writeFileSync(path.join(root, '.adw', '.env'), 'A=file\nB=file\nC=file\n');
    assert.deepEqual(loadEnv(root, { A: 'host', B: '' }), { A: 'host', B: '', C: 'file' });
    assert.deepEqual(loadEnv(path.join(root, 'none'), { A: '1' }), { A: '1' });
  } finally { cleanup(); }
});

test('npxInvocation: linux runs npx without a shell', () => {
  assert.deepEqual(npxInvocation('linux', ['a b']), { command: 'npx', args: ['a b'], shell: false });
});

test('npxInvocation: win32 runs npx-cli.js with node, arguments intact, no shell', () => {
  const args = ['--workspace-folder', 'C:\\Users\\Jane Doe\\proj', 'sh', '-c', 'a & b "c"'];
  const r = npxInvocation('win32', args, { execPath: 'C:\\node\\node.exe', exists: () => true });
  assert.equal(r.command, 'C:\\node\\node.exe');
  assert.equal(r.shell, false);
  assert.match(r.args[0], /npx-cli\.js$/);
  assert.deepEqual(r.args.slice(1), args);
});

test('npxInvocation: win32 without npx-cli.js falls back to one escaped command string', () => {
  const r = npxInvocation('win32', ['--workspace-folder', 'C:\\Jane Doe\\proj', 'a & b', 'say "hi"', '50%', 'x\\'], { exists: () => false });
  assert.equal(r.shell, true);
  assert.deepEqual(r.args, []);
  assert.equal(r.command, 'npx ^"--workspace-folder^" ^"C:\\Jane^ Doe\\proj^" ^"a^ ^&^ b^" ^"say^ \\^"hi\\^"^" ^"50^%^" ^"x\\\\^"');
});

test('main on win32 passes the root and arguments intact', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const calls = [];
    main(['echo', 'a b & c'], {
      root, env: {}, platform: 'win32', log() {}, execPath: '/n/node', exists: () => true,
      spawn: (c, a, o) => { calls.push({ c, a, o }); return { status: 0 }; },
    });
    assert.equal(calls[1].c, '/n/node');
    assert.equal(calls[1].o.shell, false);
    assert.deepEqual(calls[1].a.slice(-2), ['echo', 'a b & c']);
    assert.ok(calls[1].a.includes(root));
  } finally { cleanup(); }
});

test('upArgs and execArgs', () => {
  assert.deepEqual(upArgs('/r', { rebuild: true }).slice(-3), ['--workspace-folder', '/r', '--remove-existing-container']);
  assert.deepEqual(execArgs('/r', []).slice(-1), ['bash']);
  assert.equal(execArgs('/r', ['x']).at(-1), 'x');
});

test('main: up then exec with the given command; bash without one', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const a = runMain(['claude', '--help'], root);
    assert.deepEqual(a.calls.map((c) => c.a[2]), ['up', 'exec']);
    assert.deepEqual(a.calls[1].a.slice(-2), ['claude', '--help']);
    assert.equal(a.calls[1].o.stdio, 'inherit');
    assert.equal(runMain([], root).calls[1].a.at(-1), 'bash');
  } finally { cleanup(); }
});

test('main: returns the exit status of the command and stops when up fails', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const seq = [{ status: 0 }, { status: 7 }];
    assert.equal(main(['x'], { root, env: {}, platform: 'linux', log() {}, spawn: () => seq.shift() }), 7);
    const calls = [];
    assert.equal(main(['x'], { root, env: {}, platform: 'linux', log() {}, spawn: () => { calls.push(1); return { status: 3 }; } }), 3);
    assert.equal(calls.length, 1);
  } finally { cleanup(); }
});

test('main: rebuild removes the existing container and does not exec', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const { calls } = runMain(['rebuild'], root);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].a.includes('--remove-existing-container'));
  } finally { cleanup(); }
});

test('main: refuses while .adw/compose.yml exists', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    fs.mkdirSync(path.join(root, '.adw'));
    fs.writeFileSync(path.join(root, COMPOSE_FILES.base), '');
    const { calls, logs, status } = runMain(['claude'], root);
    assert.equal(status, 1);
    assert.equal(calls.length, 0);
    assert.match(logs[0], /Old compose setup found: run npx @strobl_dev\/adw@.* upgrade|run npx @@PACKAGE_SPEC@@ upgrade/);
  } finally { cleanup(); }
});

test('main: refreshes .devcontainer/certs from AGENT_CA_DIR before up', () => {
  const { ca, dest, cleanup } = setup();
  try {
    const root = path.dirname(dest);
    fs.writeFileSync(path.join(ca, 'corp.crt'), 'c');
    const { calls } = runMain(['x'], root, { AGENT_CA_DIR: ca });
    assert.ok(fs.existsSync(path.join(root, '.devcontainer', 'certs', 'corp.crt')));
    assert.equal(calls.length, 2);
    const bad = runMain(['x'], root, { AGENT_CA_DIR: 'relative' });
    assert.match(bad.logs[0], /AGENT_CA_DIR/);
    assert.equal(bad.calls.length, 2);
  } finally { cleanup(); }
});

test('renderLaunchers: nothing without devcontainer.json; banner and 0755 adw.sh with it', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    assert.deepEqual(renderLaunchers(root, { features: FEATURES }), []);
    withDevcontainer(root);
    const out = renderLaunchers(root, { features: FEATURES });
    assert.deepEqual(out.map((o) => o.path), [LAUNCHERS.mjs, LAUNCHERS.sh, LAUNCHERS.ps1]);
    for (const o of out) {
      assert.ok(o.content.includes(BANNER_PREFIX), o.path);
      assert.doesNotMatch(o.content, /@@[A-Z_]+@@/);
      assert.ok(!o.content.includes('\r'));
    }
    assert.match(out[0].content, /^\/\/ DO NOT EDIT/);
    assert.match(out[1].content, /^#!\/bin\/sh\n# DO NOT EDIT/);
    assert.equal(out[1].mode, 0o755);
    assert.equal(out[0].mode, undefined);
  } finally { cleanup(); }
});

test('renderLaunchers pins the devcontainer CLI from features.json', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    withDevcontainer(root);
    const [mjs] = renderLaunchers(root, { features: FEATURES });
    assert.match(mjs.content, /const CLI = '@devcontainers\/cli@9\.9\.9';/);
    fs.writeFileSync(path.join(root, 'launch.mjs'), mjs.content);
    execFileSync(process.execPath, ['--check', path.join(root, 'launch.mjs')]);
  } finally { cleanup(); }
});
