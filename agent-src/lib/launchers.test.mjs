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

import { execFileSync, spawnSync } from 'node:child_process';
import { parseEnvFile, loadEnv, npxInvocation, upArgs, execArgs, refreshArgs, refreshCwd, updateMode, main, configHash, HASH_FILE, ADW_NAME,
  ensureOutbox, ensureHostRemote, mountsHostGit, OUTBOX_DIR as LAUNCH_OUTBOX_DIR, HOST_REMOTE as LAUNCH_HOST_REMOTE, HOST_GIT_TARGET as LAUNCH_HOST_GIT_TARGET } from '../container/launch.mjs';
import { renderLaunchers } from './launchers.mjs';
import {
  DEVCONTAINER_FILE, COMPOSE_FILES, LAUNCHERS, BANNER_PREFIX, CONFIG_HASH_FILE, OUTBOX_DIR, HOST_REMOTE, HOST_GIT_TARGET, HOST_GIT_MOUNT,
} from './constants.mjs';

const FEATURES = { devcontainerCli: '9.9.9' };
const withDevcontainer = (root) => {
  fs.mkdirSync(path.join(root, '.devcontainer'), { recursive: true });
  fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), '{}');
};
const runMain = (argv, root, env = {}, statuses = [], onSpawn = () => {}) => {
  const calls = [];
  const logs = [];
  const status = main(argv, {
    root, env, platform: 'linux', log: (m) => logs.push(m),
    spawn: (c, a, o) => { calls.push({ c, a, o }); onSpawn(a); return { status: statuses.shift() ?? 0 }; },
  });
  return { calls, logs, status };
};
const withCertsDockerfile = (root) => {
  fs.mkdirSync(path.join(root, '.devcontainer'), { recursive: true });
  fs.writeFileSync(path.join(root, '.devcontainer', 'Dockerfile'), 'ARG BASE_IMAGE\nFROM ${BASE_IMAGE}\nCOPY certs/ /tmp/adw-certs/\n');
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

// The --remote-env values of an exec call.
const remoteEnv = (args) => args.flatMap((a, i) => (args[i - 1] === '--remote-env' ? [a] : []));

test('execArgs passes the host terminal through: TERM (default xterm-256color) and the set terminal variables', () => {
  assert.deepEqual(remoteEnv(execArgs('/r', ['x'], {})), ['TERM=xterm-256color']);
  assert.deepEqual(remoteEnv(execArgs('/r', ['x'])), ['TERM=xterm-256color']);
  const env = { TERM: 'xterm-kitty', COLORTERM: 'truecolor', TERM_PROGRAM: 'iTerm.app', TERM_PROGRAM_VERSION: '3.5', HOME: '/h' };
  assert.deepEqual(remoteEnv(execArgs('/r', ['x'], env)),
    ['TERM=xterm-kitty', 'COLORTERM=truecolor', 'TERM_PROGRAM=iTerm.app', 'TERM_PROGRAM_VERSION=3.5']);
  assert.deepEqual(remoteEnv(execArgs('/r', ['x'], { TERM: '', COLORTERM: '' })), ['TERM=xterm-256color']);
});

test('execArgs runs the command behind a guard that swaps a TERM without terminfo in the container for xterm-256color', () => {
  const args = execArgs('/r', ['claude', '--help'], { TERM: 'xterm-ghostty' });
  const at = args.indexOf('sh');
  assert.ok(at > args.lastIndexOf('--remote-env'), 'the guard comes after the options');
  assert.equal(args[at + 1], '-c');
  assert.match(args[at + 2], /tput -T "\$TERM"/);
  assert.match(args[at + 2], /TERM=xterm-256color/);
  assert.match(args[at + 2], /exec "\$@"/);
  assert.deepEqual(args.slice(at + 4), ['claude', '--help']);
  assert.deepEqual(execArgs('/r', []).slice(-1), ['bash']);
});

test('the terminal guard keeps a known TERM, replaces an unknown one and passes the arguments unchanged', { skip: process.platform === 'win32' }, () => {
  const args = execArgs('/r', ['sh', '-c', 'printf "%s|%s" "$TERM" "$1"', '-', 'a b']);
  const guard = args.slice(args.indexOf('sh'));
  const run = (term) => spawnSync(guard[0], guard.slice(1), { env: { ...process.env, TERM: term }, encoding: 'utf8' }).stdout;
  assert.equal(run('xterm-256color'), 'xterm-256color|a b');
  assert.equal(run('no-such-terminal-xyz'), 'xterm-256color|a b');
});

test('main: exec gets the host terminal from the environment', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const calls = [];
    main(['x'], {
      root, env: { TERM: 'screen-256color', COLORTERM: 'truecolor' }, platform: 'linux', log() {},
      spawn: (c, a, o) => { calls.push({ c, a, o }); return { status: 0 }; },
    });
    assert.deepEqual(remoteEnv(calls[1].a), ['TERM=screen-256color', 'COLORTERM=truecolor']);
  } finally { cleanup(); }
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

test('main: rebuild --force removes the existing container and does not exec', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const { calls } = runMain(['rebuild', '--force'], root);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].a.includes('--remove-existing-container'));
  } finally { cleanup(); }
});

const withUpdates = (root, updates) => {
  fs.mkdirSync(path.join(root, '.adw'), { recursive: true });
  fs.writeFileSync(path.join(root, '.adw', 'project.json'), JSON.stringify({ container: { updates } }));
};
const isRefresh = (a) => a.includes('refresh');
const withStoredHash = (root) => {
  fs.mkdirSync(path.join(root, '.adw'), { recursive: true });
  fs.writeFileSync(path.join(root, HASH_FILE), `${configHash(root)}\n`);
};
const COMMIT = 'Updated the Dev Container pins; commit .devcontainer/ (devcontainer.json, devcontainer-lock.json and any other changed file) so the others follow.';
const isRecreate = (a) => a.includes('up') && a.includes('--remove-existing-container');

test('updateMode: missing file or key is latest; pinned is read', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    assert.equal(updateMode(root), 'latest');
    fs.mkdirSync(path.join(root, '.adw'));
    fs.writeFileSync(path.join(root, '.adw', 'project.json'), '{}');
    assert.equal(updateMode(root), 'latest');
    withUpdates(root, 'pinned');
    assert.equal(updateMode(root), 'pinned');
    // Not an object: latest here; refresh then fails loudly and the launcher reports it.
    fs.writeFileSync(path.join(root, '.adw', 'project.json'), JSON.stringify({ container: 'pinned' }));
    assert.equal(updateMode(root), 'latest');
  } finally { cleanup(); }
});

test('refreshArgs runs the generator refresh on the root', () => {
  assert.deepEqual(refreshArgs('/r').slice(2), ['refresh', '--root', '/r']);
  assert.equal(refreshArgs('/r')[0], '--yes');
  assert.deepEqual(refreshArgs('/r', { dryRun: true }).slice(2), ['refresh', '--root', '/r', '--dry-run']);
});

test('refresh runs the generator refresh on the host and neither starts the container nor execs', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    withDevcontainer(root);
    for (const [argv, expected] of [[['refresh'], refreshArgs(root)], [['refresh', '--dry-run'], refreshArgs(root, { dryRun: true })]]) {
      const { calls, logs, status } = runMain(argv, root, {}, [3]);
      assert.equal(status, 3);
      assert.equal(calls.length, 1);
      assert.deepEqual(calls[0].a, expected);
      assert.equal(calls[0].o.stdio, 'inherit');
      assert.deepEqual(logs, []);
      assert.equal(fs.existsSync(path.join(root, HASH_FILE)), false);
    }
  } finally { cleanup(); }
});

test('refreshCwd: the project itself, unless the project is the adw package (npx would take it for the package)', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    assert.equal(refreshCwd(root, { name: '@x/adw', tmp: '/t' }), root);
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: '@x/other' }));
    assert.equal(refreshCwd(root, { name: '@x/adw', tmp: '/t' }), root);
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: '@x/adw' }));
    assert.equal(refreshCwd(root, { name: '@x/adw', tmp: '/t' }), '/t');
    fs.writeFileSync(path.join(root, 'package.json'), '{ not json');
    assert.equal(refreshCwd(root, { name: '@x/adw', tmp: '/t' }), root);
  } finally { cleanup(); }
});

test('main: in the adw repo itself refresh runs outside the project; up and exec stay in it', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    withDevcontainer(root);
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: ADW_NAME }));
    const { calls } = runMain(['refresh'], root);
    assert.notEqual(calls[0].o.cwd, root);
    const rebuild = runMain(['rebuild'], root);
    assert.ok(isRefresh(rebuild.calls[0].a));
    assert.notEqual(rebuild.calls[0].o.cwd, root);
    assert.equal(rebuild.calls[1].o.cwd, root);
  } finally { cleanup(); }
});

test('refresh with other arguments is a command for the container', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const { calls } = runMain(['refresh', '--foo'], root);
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1].a.slice(-2), ['refresh', '--foo']);
  } finally { cleanup(); }
});

test('rebuild in latest mode runs refresh, then recreates when the config changed', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    withDevcontainer(root);
    const { calls, logs, status } = runMain(['rebuild'], root, {}, [], (a) => {
      if (isRefresh(a)) fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), '{"changed":true}');
    });
    assert.equal(status, 0);
    assert.equal(calls.length, 2);
    assert.ok(isRefresh(calls[0].a));
    assert.equal(calls[0].o.stdio, 'inherit');
    assert.ok(isRecreate(calls[1].a));
    assert.deepEqual(logs, [COMMIT]);
  } finally { cleanup(); }
});

test('rebuild: nothing to update does not recreate', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    withDevcontainer(root);
    withStoredHash(root);
    const { calls, logs, status } = runMain(['rebuild'], root);
    assert.equal(status, 0);
    assert.equal(calls.length, 1);
    assert.ok(isRefresh(calls[0].a));
    assert.deepEqual(logs, ['No newer versions were applied; the container was not recreated (./adw.sh rebuild --force recreates it anyway).']);
  } finally { cleanup(); }
});

test('rebuild: a config that differs from the running container recreates even when refresh moved nothing', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    withDevcontainer(root);
    for (const stored of [null, 'stale']) {
      if (stored) fs.writeFileSync(path.join(root, HASH_FILE), `${stored}\n`);
      else fs.rmSync(path.join(root, HASH_FILE), { force: true });
      const { calls, logs, status } = runMain(['rebuild'], root);
      assert.equal(status, 0);
      assert.equal(calls.length, 2);
      assert.ok(isRefresh(calls[0].a));
      assert.ok(isRecreate(calls[1].a));
      assert.deepEqual(logs, []);
      assert.equal(fs.readFileSync(path.join(root, HASH_FILE), 'utf8').trim(), configHash(root));
    }
  } finally { cleanup(); }
});

test('rebuild: a failed refresh does not recreate', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    withDevcontainer(root);
    const { calls, logs, status } = runMain(['rebuild'], root, {}, [1]);
    assert.equal(status, 1);
    assert.equal(calls.length, 1);
    assert.deepEqual(logs, ['Could not look up newer versions; nothing was rebuilt. ./adw.sh rebuild --force recreates the container with the current pins.']);
  } finally { cleanup(); }
});

test('rebuild --force recreates without refresh', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const { calls, logs } = runMain(['rebuild', '--force'], root);
    assert.equal(calls.length, 1);
    assert.ok(isRecreate(calls[0].a));
    assert.deepEqual(logs, []);
  } finally { cleanup(); }
});

test('rebuild in pinned mode recreates without refresh', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    withUpdates(root, 'pinned');
    const { calls } = runMain(['rebuild'], root);
    assert.equal(calls.length, 1);
    assert.ok(isRecreate(calls[0].a));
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
    withCertsDockerfile(root);
    fs.writeFileSync(path.join(ca, 'corp.crt'), 'c');
    const { calls } = runMain(['x'], root, { AGENT_CA_DIR: ca });
    assert.ok(fs.existsSync(path.join(root, '.devcontainer', 'certs', 'corp.crt')));
    assert.equal(calls.length, 2);
    const bad = runMain(['x'], root, { AGENT_CA_DIR: 'relative' });
    assert.match(bad.logs[0], /AGENT_CA_DIR/);
    assert.equal(bad.calls.length, 2);
  } finally { cleanup(); }
});

const gitInit = (root) => execFileSync('git', ['init', '-q', root]);
const remoteUrl = (root) => execFileSync('git', ['-C', root, 'remote', 'get-url', 'adw'], { encoding: 'utf8' }).trim();

test('ensureHostRemote: adds adw pointing at the outbox, once', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    gitInit(root);
    assert.equal(ensureHostRemote(root), 'added');
    assert.equal(ensureHostRemote(root), 'present');
    assert.ok(remoteUrl(root).endsWith('/.adw/outbox'), remoteUrl(root));
  } finally { cleanup(); }
});

test('ensureHostRemote: an adw remote on the outbox of a moved folder is pointed at this one; one elsewhere stays', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    gitInit(root);
    execFileSync('git', ['-C', root, 'remote', 'add', 'adw', '/old/place/project/.adw/outbox']);
    assert.equal(ensureHostRemote(root), 'updated');
    assert.equal(remoteUrl(root), path.resolve(root, '.adw/outbox').replace(/\\/g, '/'));
    assert.equal(ensureHostRemote(root), 'present');
    execFileSync('git', ['-C', root, 'remote', 'set-url', 'adw', 'https://example.com/elsewhere.git']);
    assert.equal(ensureHostRemote(root), 'present');
    assert.equal(remoteUrl(root), 'https://example.com/elsewhere.git');
  } finally { cleanup(); }
});

test('ensureHostRemote: skipped without .git, and never throws when git fails', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    assert.equal(ensureHostRemote(root), 'skipped');
    fs.mkdirSync(path.join(root, '.git'));
    assert.equal(ensureHostRemote(root, { spawn: () => { throw new Error('no git'); } }), 'skipped');
    assert.equal(ensureHostRemote(root, { spawn: () => ({ status: 1 }) }), 'skipped');
  } finally { cleanup(); }
});

test('ensureOutbox creates .adw/outbox/.gitkeep once', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    assert.equal(ensureOutbox(root), true);
    assert.ok(fs.existsSync(path.join(root, '.adw/outbox/.gitkeep')));
    assert.equal(ensureOutbox(root), false);
  } finally { cleanup(); }
});

test('mountsHostGit: devcontainer.json or compose.yml names the host .git mount target', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    assert.equal(mountsHostGit(root), false);
    withDevcontainer(root);
    assert.equal(mountsHostGit(root), false);
    fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), `{"mounts":["${HOST_GIT_MOUNT}"]}`);
    assert.equal(mountsHostGit(root), true);
    fs.rmSync(path.join(root, DEVCONTAINER_FILE));
    fs.writeFileSync(path.join(root, '.devcontainer/compose.yml'), `volumes:\n  - ../.git:${HOST_GIT_TARGET}:ro\n`);
    assert.equal(mountsHostGit(root), true);
  } finally { cleanup(); }
});

test('main: refuses without .git when the config mounts the host .git', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    withDevcontainer(root);
    fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), `{"mounts":["${HOST_GIT_MOUNT}"]}`);
    const { calls, logs, status } = runMain(['claude'], root);
    assert.equal(status, 1);
    assert.equal(calls.length, 0);
    assert.match(logs.join('\n'), /git repository/);
  } finally { cleanup(); }
});

test('main: creates the outbox and the remote before up', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    withDevcontainer(root);
    fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), `{"mounts":["${HOST_GIT_MOUNT}"]}`);
    fs.mkdirSync(path.join(root, '.git'));
    const order = [];
    const status = main(['x'], {
      root, env: {}, platform: 'linux', log() {},
      spawn: (c, a) => {
        if (c === 'git') { order.push(a.slice(2).join(' ')); return { status: a.includes('get-url') ? 1 : 0 }; }
        order.push(a[2]);
        if (a[2] === 'up') assert.ok(fs.existsSync(path.join(root, '.adw/outbox/.gitkeep')), 'the outbox exists before up');
        return { status: 0 };
      },
    });
    assert.equal(status, 0);
    assert.deepEqual(order.slice(0, 3).map((o) => o.split(' ').slice(0, 2).join(' ')), ['remote get-url', 'remote add', 'up']);
    assert.match(order[1], /^remote add adw .*\/\.adw\/outbox$/);
  } finally { cleanup(); }
});

test('main: a failing outbox creation logs one line and the start goes on', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    withDevcontainer(root);
    fs.mkdirSync(path.join(root, '.adw'), { recursive: true });
    fs.writeFileSync(path.join(root, '.adw/outbox'), 'a file where the folder belongs');
    const { calls, logs, status } = runMain(['x'], root);
    assert.equal(status, 0);
    assert.equal(logs.length, 1);
    assert.match(logs[0], /\.adw\/outbox/);
    assert.ok(calls.some(({ a }) => a.includes('up')), 'up still runs');
  } finally { cleanup(); }
});

test('main: refresh does not touch the outbox or the remote', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    runMain(['refresh'], root);
    assert.ok(!fs.existsSync(path.join(root, '.adw/outbox')));
  } finally { cleanup(); }
});

test('launch literals equal the constants', () => {
  assert.equal(LAUNCH_OUTBOX_DIR, OUTBOX_DIR);
  assert.equal(LAUNCH_HOST_REMOTE, HOST_REMOTE);
  assert.equal(LAUNCH_HOST_GIT_TARGET, HOST_GIT_TARGET);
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

test('syncCerts follows symlinked certificates and copies the target bytes', () => {
  const { ca, dest, cleanup } = setup();
  try {
    const store = path.join(path.dirname(ca), 'store');
    fs.mkdirSync(store);
    fs.writeFileSync(path.join(store, 'real.pem'), 'REAL');
    fs.symlinkSync(path.join(store, 'real.pem'), path.join(ca, 'corp.crt'));
    fs.symlinkSync(path.join(store, 'gone.pem'), path.join(ca, 'dangling.crt'));
    assert.deepEqual(syncCerts(ca, dest).copied, ['corp.crt']);
    const copy = path.join(dest, 'corp.crt');
    assert.equal(fs.lstatSync(copy).isSymbolicLink(), false);
    assert.equal(fs.readFileSync(copy, 'utf8'), 'REAL');
    assert.deepEqual(syncCerts(ca, dest), { copied: [], removed: [] });
  } finally { cleanup(); }
});

// --- R12: a changed .devcontainer/ recreates the container ---

test('configHash covers every file under .devcontainer/ (nested, .gitkeep) and its path', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    withDevcontainer(root);
    const h0 = configHash(root);
    assert.match(h0, /^[0-9a-f]{64}$/);
    assert.equal(configHash(root), h0, 'stable');
    fs.mkdirSync(path.join(root, '.devcontainer', 'certs'));
    fs.writeFileSync(path.join(root, '.devcontainer', 'certs', '.gitkeep'), '');
    const h1 = configHash(root);
    assert.notEqual(h1, h0);
    fs.writeFileSync(path.join(root, '.devcontainer', 'certs', 'a.crt'), 'A');
    const h2 = configHash(root);
    assert.notEqual(h2, h1);
    fs.renameSync(path.join(root, '.devcontainer', 'certs', 'a.crt'), path.join(root, '.devcontainer', 'certs', 'b.crt'));
    assert.notEqual(configHash(root), h2, 'a renamed file changes it');
    fs.writeFileSync(path.join(root, '.devcontainer', 'certs', 'b.crt'), 'B');
    assert.notEqual(configHash(root), h2);
    const { root: empty, cleanup: c2 } = makeTmpRoot();
    try { assert.match(configHash(empty), /^[0-9a-f]{64}$/, 'no .devcontainer/ still hashes'); } finally { c2(); }
  } finally { cleanup(); }
});

test('configHash ignores the devcontainer-lock.json the Dev Container CLI writes', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    withDevcontainer(root);
    const h0 = configHash(root);
    fs.writeFileSync(path.join(root, '.devcontainer', 'devcontainer-lock.json'), '{"features":{}}');
    assert.equal(configHash(root), h0);
  } finally { cleanup(); }
});

test('main: files up writes into .devcontainer/ do not recreate the container on the next start', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    withDevcontainer(root);
    const writeDuringUp = (a) => { if (a[2] === 'up') fs.writeFileSync(path.join(root, '.devcontainer', 'cli-state.json'), '{}'); };
    runMain(['x'], root, {}, [], writeDuringUp);
    const { calls, logs } = runMain(['x'], root);
    assert.deepEqual(logs, []);
    assert.ok(!calls[0].a.includes('--remove-existing-container'));
  } finally { cleanup(); }
});

test('the launcher and the generator name the same hash file', () => {
  assert.equal(HASH_FILE, CONFIG_HASH_FILE);
  assert.equal(CONFIG_HASH_FILE, '.adw/.devcontainer.sha256');
});

test('main: no stored hash runs a plain up, then stores the hash', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    withDevcontainer(root);
    const { calls, logs } = runMain(['x'], root);
    assert.ok(!calls[0].a.includes('--remove-existing-container'));
    assert.deepEqual(logs, []);
    assert.equal(fs.readFileSync(path.join(root, HASH_FILE), 'utf8').trim(), configHash(root));
    const again = runMain(['x'], root);
    assert.ok(!again.calls[0].a.includes('--remove-existing-container'), 'unchanged: plain up');
  } finally { cleanup(); }
});

test('main: a changed .devcontainer/ recreates the container once and stores the new hash', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    withDevcontainer(root);
    runMain(['x'], root);
    fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), '{"name":"y"}');
    const { calls, logs } = runMain(['x'], root);
    assert.deepEqual(logs, ['The Dev Container config changed; recreating the container.']);
    assert.ok(calls[0].a.includes('--remove-existing-container'));
    assert.deepEqual(calls.map((c) => c.a[2]), ['up', 'exec']);
    assert.equal(fs.readFileSync(path.join(root, HASH_FILE), 'utf8').trim(), configHash(root));
    assert.ok(!runMain(['x'], root).calls[0].a.includes('--remove-existing-container'));
  } finally { cleanup(); }
});

test('main: a failed up stores no hash, so the next start recreates again', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    withDevcontainer(root);
    runMain(['x'], root);
    const stored = fs.readFileSync(path.join(root, HASH_FILE), 'utf8');
    fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), '{"name":"y"}');
    const failed = runMain(['x'], root, {}, [1]);
    assert.equal(failed.status, 1);
    assert.equal(fs.readFileSync(path.join(root, HASH_FILE), 'utf8'), stored);
    const { root: fresh, cleanup: c2 } = makeTmpRoot();
    try {
      runMain(['x'], fresh, {}, [1]);
      assert.ok(!fs.existsSync(path.join(fresh, HASH_FILE)));
    } finally { c2(); }
  } finally { cleanup(); }
});

test('main: rebuild stores the hash too', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    withDevcontainer(root);
    const { calls, logs } = runMain(['rebuild', '--force'], root);
    assert.deepEqual(logs, []);
    assert.equal(calls.length, 1);
    assert.equal(fs.readFileSync(path.join(root, HASH_FILE), 'utf8').trim(), configHash(root));
  } finally { cleanup(); }
});

test('main: up writes its output to stderr; the command keeps the terminal', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const { calls } = runMain(['x'], root);
    assert.deepEqual(calls[0].o.stdio, ['inherit', 2, 'inherit']);
    assert.equal(calls[1].o.stdio, 'inherit');
    assert.deepEqual(runMain(['rebuild', '--force'], root).calls[0].o.stdio, ['inherit', 2, 'inherit']);
  } finally { cleanup(); }
});

// --- R13: certificates only with the certificates Dockerfile ---

test('main: without the certificates Dockerfile AGENT_CA_DIR is reported and nothing is copied', () => {
  const { ca, dest, cleanup } = setup();
  try {
    const root = path.dirname(dest);
    fs.writeFileSync(path.join(ca, 'corp.crt'), 'c');
    withDevcontainer(root);
    const { calls, logs } = runMain(['x'], root, { AGENT_CA_DIR: ca });
    assert.equal(logs.length, 1);
    assert.match(logs[0], /AGENT_CA_DIR is set, but .*\.devcontainer\/Dockerfile.*\.adw\/README\.md section 4/);
    assert.ok(!fs.existsSync(path.join(root, '.devcontainer', 'certs')));
    assert.equal(calls.length, 2);
    fs.writeFileSync(path.join(root, '.devcontainer', 'Dockerfile'), 'FROM x\n');
    const own = runMain(['x'], root, { AGENT_CA_DIR: ca });
    assert.match(own.logs[0], /AGENT_CA_DIR is set/, 'a Dockerfile without COPY certs/ is not the certificates one');
    assert.ok(!fs.existsSync(path.join(root, '.devcontainer', 'certs')));
    assert.deepEqual(runMain(['x'], root).logs, [], 'no AGENT_CA_DIR, no warning');
  } finally { cleanup(); }
});

test('rendered launch.mjs keeps the template maintainer note out', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    withDevcontainer(root);
    const [mjs] = renderLaunchers(root, { features: FEATURES });
    assert.doesNotMatch(mjs.content, /agent-src\/container|placeholders/);
  } finally { cleanup(); }
});

// --- the wrappers need Node on the host ---

const renderWrapper = (root) => {
  withDevcontainer(root);
  for (const o of renderLaunchers(root, { features: FEATURES })) {
    fs.mkdirSync(path.dirname(path.join(root, o.path)), { recursive: true });
    fs.writeFileSync(path.join(root, o.path), o.content);
  }
};

test('adw.sh without node on PATH says so and exits 1', { skip: process.platform === 'win32' }, () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    renderWrapper(root);
    const bin = path.join(root, 'empty-bin');
    fs.mkdirSync(bin);
    const r = spawnSync('/bin/sh', [path.join(root, 'adw.sh'), 'x'], { env: { PATH: bin }, encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.equal(r.stderr, 'adw.sh needs Node.js 24 or later on the host: https://nodejs.org\n');
  } finally { cleanup(); }
});

test('adw.sh with node on PATH runs .adw/launch.mjs with the arguments intact', { skip: process.platform === 'win32' }, () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    renderWrapper(root);
    fs.writeFileSync(path.join(root, '.adw', 'launch.mjs'), 'console.log(JSON.stringify(process.argv.slice(2)));\n');
    const PATH = [path.dirname(process.execPath), '/usr/bin', '/bin'].join(':');
    const r = spawnSync('/bin/sh', [path.join(root, 'adw.sh'), 'a', 'b c'], { env: { PATH }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), ['a', 'b c']);
  } finally { cleanup(); }
});

test('adw.ps1 checks for node before it runs the launcher', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    withDevcontainer(root);
    const ps1 = renderLaunchers(root, { features: FEATURES }).find((o) => o.path === LAUNCHERS.ps1).content;
    assert.match(ps1, /Get-Command node[\s\S]*adw\.ps1 needs Node\.js 24 or later on the host: https:\/\/nodejs\.org[\s\S]*exit 1/);
    assert.ok(ps1.indexOf('Get-Command node') < ps1.indexOf('launch.mjs'));
  } finally { cleanup(); }
});
