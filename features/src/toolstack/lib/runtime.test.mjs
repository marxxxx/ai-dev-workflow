import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { HarnessConfigError } from './harness-config.mjs';
import {
  HOME_ENTRIES, codexBaseConfig, gitDirOutside, importLegacyHome, resolveWorkspace, runStartupHooks, vibeTrustedFolders,
} from './runtime.mjs';

function temp(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(file, content = '') {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

test('codexBaseConfig trusts the workspace and disables the update check', () => {
  assert.equal(codexBaseConfig({}, { workspace: '/workspace' }).check_for_update_on_startup, false);
  const config = { model: 'x', projects: { '/workspace': { note: 'mine' }, '/other': { trust_level: 'untrusted' } } };
  const next = codexBaseConfig(config, { workspace: '/workspace' });
  assert.deepEqual(next, {
    model: 'x',
    cli_auth_credentials_store: 'file',
    check_for_update_on_startup: false,
    projects: { '/workspace': { note: 'mine', trust_level: 'trusted' }, '/other': { trust_level: 'untrusted' } },
  });
  assert.deepEqual(config.projects['/workspace'], { note: 'mine' });
  assert.equal(codexBaseConfig(next, { workspace: '/workspace' }), next);
});

test('vibeTrustedFolders adds the workspace to trusted and keeps every other entry in its order', () => {
  const workspace = '/workspace';
  assert.equal(vibeTrustedFolders('', { workspace }), 'trusted = ["/workspace"]\nuntrusted = []\n');
  // As `vibe mcp add` leaves it when the file was missing.
  assert.equal(vibeTrustedFolders('trusted = []\nuntrusted = []\n', { workspace }), 'trusted = ["/workspace"]\nuntrusted = []\n');
  // As Vibe writes it: one value per line.
  const vibe = 'trusted = [\n    "/z",\n    "/a",\n]\nuntrusted = [\n    "/b",\n]\n';
  assert.equal(vibeTrustedFolders(vibe, { workspace }), 'trusted = ["/z", "/a", "/workspace"]\nuntrusted = ["/b"]\n');
  // Other keys (Vibe writes none) stay.
  assert.equal(vibeTrustedFolders('note = "mine"\n', { workspace }), 'trusted = ["/workspace"]\nuntrusted = []\nnote = "mine"\n');
  // A path TOML has to escape survives the round trip.
  assert.equal(vibeTrustedFolders('trusted = []\n', { workspace: '/a "b"\\c' }), 'trusted = ["/a \\"b\\"\\\\c"]\nuntrusted = []\n');
});

test('vibeTrustedFolders: an already trusted workspace is no change; an untrusted one moves to trusted, as Vibe moves it', () => {
  assert.equal(vibeTrustedFolders('trusted = ["/a", "/workspace"]\n', { workspace: '/workspace' }), null);
  assert.equal(vibeTrustedFolders('trusted = [\n    "/workspace",\n]\nuntrusted = []\n', { workspace: '/workspace' }), null);
  assert.equal(vibeTrustedFolders('trusted = ["/a"]\nuntrusted = ["/b", "/workspace"]\n', { workspace: '/workspace' }),
    'trusted = ["/a", "/workspace"]\nuntrusted = ["/b"]\n');
});

test('vibeTrustedFolders: invalid TOML, or lists that are not paths, throw a HarnessConfigError naming the file', () => {
  const workspace = '/workspace';
  assert.throws(() => vibeTrustedFolders('trusted = [\n', { workspace }),
    error => error instanceof HarnessConfigError && /^~\/\.vibe\/trusted_folders\.toml is not valid TOML/.test(error.message));
  assert.throws(() => vibeTrustedFolders('trusted = "/workspace"\n', { workspace }),
    error => error instanceof HarnessConfigError && /^~\/\.vibe\/trusted_folders\.toml must hold two lists of paths/.test(error.message));
  assert.throws(() => vibeTrustedFolders('untrusted = [1]\n', { workspace, label: '/logs/vibe/trusted_folders.toml' }),
    error => error instanceof HarnessConfigError && /^\/logs\/vibe\/trusted_folders\.toml must hold two lists of paths/.test(error.message));
});

test('resolveWorkspace: ADW_WORKSPACE, then git toplevel, then cwd', () => {
  const calls = [];
  const git = result => argv => { calls.push(argv); return result; };
  assert.equal(resolveWorkspace({ env: { ADW_WORKSPACE: '/set' }, run: git({ status: 0, stdout: '/repo\n' }), cwd: '/cwd' }), '/set');
  assert.deepEqual(calls, []);
  assert.equal(resolveWorkspace({ env: {}, run: git({ status: 0, stdout: '/repo\n' }), cwd: '/cwd' }), '/repo');
  assert.deepEqual(calls, [['git', 'rev-parse', '--show-toplevel']]);
  assert.equal(resolveWorkspace({ env: {}, run: git({ status: 128, stdout: '', stderr: 'not a git repository' }), cwd: '/cwd' }), '/cwd');
  assert.equal(resolveWorkspace({ env: { ADW_WORKSPACE: '' }, run: () => { throw new Error('no git'); }, cwd: '/cwd' }), '/cwd');
});

test('importLegacyHome copies only missing entries and only once', t => {
  const root = temp(t, 'adw-legacy-');
  const legacy = path.join(root, 'legacy');
  const stateHome = path.join(root, 'state-home');
  write(path.join(legacy, '.claude', 'credentials.json'), 'old-claude');
  write(path.join(legacy, '.claude.json'), '{"old":true}');
  write(path.join(legacy, '.codex', 'auth.json'), 'old-codex');
  symlinkSync('/opt/elsewhere', path.join(legacy, '.codex', 'link'));
  write(path.join(legacy, '.config', 'gh', 'hosts.yml'), 'old-gh');
  write(path.join(legacy, '.config', 'tea', 'config.yml'), 'old-tea');
  write(path.join(legacy, 'unrelated'), 'never copied');
  // The state volume as the Feature creates it, plus a login made in the new container.
  write(path.join(stateHome, '.claude', 'credentials.json'), 'new-claude');
  mkdirSync(path.join(stateHome, '.codex'), { recursive: true });
  mkdirSync(path.join(stateHome, '.config', 'gh'), { recursive: true });
  const managed = { version: 1, mcp: {}, plugins: {} };

  const copied = importLegacyHome({ legacy, stateHome, managed });
  assert.deepEqual(copied, ['.claude.json', '.codex/auth.json', '.codex/link', '.config/gh/hosts.yml', '.config/tea/config.yml']);
  assert.equal(readFileSync(path.join(stateHome, '.claude', 'credentials.json'), 'utf8'), 'new-claude');
  assert.equal(readFileSync(path.join(stateHome, '.claude.json'), 'utf8'), '{"old":true}');
  assert.equal(readFileSync(path.join(stateHome, '.codex', 'auth.json'), 'utf8'), 'old-codex');
  assert.equal(readlinkSync(path.join(stateHome, '.codex', 'link')), '/opt/elsewhere');
  assert.equal(readFileSync(path.join(stateHome, '.config', 'gh', 'hosts.yml'), 'utf8'), 'old-gh');
  assert.equal(readFileSync(path.join(stateHome, '.config', 'tea', 'config.yml'), 'utf8'), 'old-tea');
  assert.ok(!existsSync(path.join(stateHome, 'unrelated')));
  assert.ok(!existsSync(path.join(stateHome, '.local')));
  assert.equal(managed.legacyHomeImported, true);

  rmSync(path.join(stateHome, '.claude.json'));
  assert.deepEqual(importLegacyHome({ legacy, stateHome, managed }), []);
  assert.ok(!existsSync(path.join(stateHome, '.claude.json')));
});

test('importLegacyHome copies a credential into an entry the new home already has', t => {
  const root = temp(t, 'adw-legacy-');
  const legacy = path.join(root, 'legacy');
  const stateHome = path.join(root, 'state-home');
  write(path.join(legacy, '.claude', '.credentials.json'), 'old-login');
  write(path.join(legacy, '.claude', 'settings.json'), 'old-settings');
  // The VS Code Claude extension wrote into ~/.claude before postStart.
  write(path.join(stateHome, '.claude', 'ide', 'lock'), 'ide');
  write(path.join(stateHome, '.claude', 'settings.json'), 'new-settings');
  const managed = {};
  const copied = importLegacyHome({ legacy, stateHome, managed });
  assert.deepEqual(copied, ['.claude/.credentials.json']);
  assert.equal(readFileSync(path.join(stateHome, '.claude', '.credentials.json'), 'utf8'), 'old-login');
  assert.equal(readFileSync(path.join(stateHome, '.claude', 'settings.json'), 'utf8'), 'new-settings');
  assert.equal(readFileSync(path.join(stateHome, '.claude', 'ide', 'lock'), 'utf8'), 'ide');
  assert.equal(managed.legacyHomeImported, true);
});

test('importLegacyHome never overwrites an existing file', t => {
  const root = temp(t, 'adw-legacy-');
  const legacy = path.join(root, 'legacy');
  const stateHome = path.join(root, 'state-home');
  write(path.join(legacy, '.codex', 'auth.json'), 'old');
  write(path.join(stateHome, '.codex', 'auth.json'), 'new');
  write(path.join(legacy, '.claude.json'), 'old');
  write(path.join(stateHome, '.claude.json'), 'new');
  assert.deepEqual(importLegacyHome({ legacy, stateHome, managed: {} }), []);
  assert.equal(readFileSync(path.join(stateHome, '.codex', 'auth.json'), 'utf8'), 'new');
  assert.equal(readFileSync(path.join(stateHome, '.claude.json'), 'utf8'), 'new');
});

test('importLegacyHome retries after a failed copy and sets the flag only when complete', t => {
  const root = temp(t, 'adw-legacy-');
  const legacy = path.join(root, 'legacy');
  const stateHome = path.join(root, 'state-home');
  write(path.join(legacy, '.claude.json'), '{}');
  write(path.join(legacy, '.config', 'gh', 'hosts.yml'), 'gh');
  write(path.join(stateHome, '.config'), 'not a directory');
  const managed = {};
  const warnings = [];
  assert.deepEqual(importLegacyHome({ legacy, stateHome, managed, warn: w => warnings.push(w) }), ['.claude.json']);
  assert.equal(managed.legacyHomeImported, undefined);
  assert.deepEqual(managed.legacyHomePending, ['.config/gh/hosts.yml']);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /\.config\/gh\/hosts\.yml/);
  assert.match(warnings[0], /log in once more/);
  // The next start: the obstacle is gone, only the failed file is copied.
  rmSync(path.join(stateHome, '.config'));
  assert.deepEqual(importLegacyHome({ legacy, stateHome, managed, warn: w => warnings.push(w) }), ['.config/gh/hosts.yml']);
  assert.equal(readFileSync(path.join(stateHome, '.config', 'gh', 'hosts.yml'), 'utf8'), 'gh');
  assert.equal(managed.legacyHomeImported, true);
  assert.equal(warnings.length, 1);
});

test('importLegacyHome: a retry start copies only the pending files, never what the user deleted', t => {
  const root = temp(t, 'adw-legacy-');
  const legacy = path.join(root, 'legacy');
  const stateHome = path.join(root, 'state-home');
  write(path.join(legacy, '.codex', 'auth.json'), 'old');
  write(path.join(legacy, '.config', 'gh', 'hosts.yml'), 'gh');
  write(path.join(stateHome, '.config'), 'not a directory');
  const managed = {};
  importLegacyHome({ legacy, stateHome, managed, warn: () => {} });
  assert.equal(readFileSync(path.join(stateHome, '.codex', 'auth.json'), 'utf8'), 'old');
  rmSync(path.join(stateHome, '.codex', 'auth.json'));
  rmSync(path.join(stateHome, '.config'));
  assert.deepEqual(importLegacyHome({ legacy, stateHome, managed }), ['.config/gh/hosts.yml']);
  assert.ok(!existsSync(path.join(stateHome, '.codex', 'auth.json')));
  assert.equal(managed.legacyHomeImported, true);
  assert.equal(managed.legacyHomePending, undefined);
});

test('importLegacyHome: a permanently failing file stops after three starts with one final warning', t => {
  const root = temp(t, 'adw-legacy-');
  const legacy = path.join(root, 'legacy');
  const stateHome = path.join(root, 'state-home');
  write(path.join(legacy, '.config', 'gh', 'hosts.yml'), 'gh');
  write(path.join(stateHome, '.config'), 'not a directory');
  const managed = {};
  const warnings = [];
  for (let start = 1; start <= 3; start += 1) {
    assert.equal(managed.legacyHomeImported, undefined, `start ${start}`);
    importLegacyHome({ legacy, stateHome, managed, warn: w => warnings.push(w) });
  }
  assert.equal(managed.legacyHomeImported, true);
  assert.equal(managed.legacyHomePending, undefined);
  assert.equal(warnings.filter(w => /gave up/.test(w)).length, 1);
  assert.match(warnings.at(-1), /gave up importing \.config\/gh\/hosts\.yml/);
  const before = warnings.length;
  importLegacyHome({ legacy, stateHome, managed, warn: w => warnings.push(w) });
  assert.equal(warnings.length, before);
});

test('importLegacyHome: a FIFO is skipped with a warning, not counted as a failure', t => {
  const root = temp(t, 'adw-legacy-');
  const legacy = path.join(root, 'legacy');
  const stateHome = path.join(root, 'state-home');
  write(path.join(legacy, '.claude', 'a.json'), 'a');
  assert.equal(spawnSync('mkfifo', [path.join(legacy, '.claude', 'pipe')]).status, 0);
  const managed = {};
  const warnings = [];
  assert.deepEqual(importLegacyHome({ legacy, stateHome, managed, warn: w => warnings.push(w) }), ['.claude/a.json']);
  assert.equal(managed.legacyHomeImported, true);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /skipped .*pipe/);
  assert.ok(!existsSync(path.join(stateHome, '.claude', 'pipe')));
});

test('importLegacyHome: without the legacy mount nothing is copied and nothing is recorded', t => {
  const root = temp(t, 'adw-legacy-');
  const managed = { version: 1, mcp: {}, plugins: {} };
  assert.deepEqual(importLegacyHome({ legacy: path.join(root, 'missing'), stateHome: path.join(root, 'home'), managed }), []);
  assert.equal(managed.legacyHomeImported, undefined);
});

test('importLegacyHome: an entry that cannot be copied is a warning, the others still arrive', t => {
  const root = temp(t, 'adw-legacy-');
  const legacy = path.join(root, 'legacy');
  const stateHome = path.join(root, 'state-home');
  write(path.join(legacy, '.claude.json'), '{}');
  write(path.join(legacy, '.azure', 'config'), 'az');
  // A file where the state volume needs a directory parent: the copy of .config/gh fails.
  write(path.join(legacy, '.config', 'gh', 'hosts.yml'), 'gh');
  write(path.join(stateHome, '.config'), 'not a directory');
  const managed = {};
  const warnings = [];
  const copied = importLegacyHome({ legacy, stateHome, managed, warn: warning => warnings.push(warning) });
  assert.deepEqual(copied, ['.claude.json', '.azure/config']);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /\.config\/gh/);
  assert.equal(managed.legacyHomeImported, undefined);
});

function realRun(argv) {
  const result = spawnSync(argv[0], argv.slice(1), { encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr || result.error?.message || '' };
}

test('runStartupHooks runs executables in name order and survives a failing hook', t => {
  const dir = temp(t, 'adw-startup-');
  const trace = path.join(dir, 'trace');
  const hook = (name, body, mode = 0o755) => {
    writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`);
    chmodSync(path.join(dir, name), mode);
  };
  hook('20-b', `echo b >> "${trace}"`);
  hook('10-a', `echo a >> "${trace}"; echo boom >&2; exit 3`);
  hook('15-plain', `echo plain >> "${trace}"`, 0o644);
  hook('30-c', `echo c >> "${trace}"`);
  mkdirSync(path.join(dir, '25-dir'));
  const ran = [];
  const logs = [];
  runStartupHooks(dir, argv => { ran.push(path.basename(argv[0])); return realRun(argv); }, message => logs.push(message));
  assert.deepEqual(ran, ['10-a', '20-b', '30-c']);
  assert.equal(readFileSync(trace, 'utf8'), 'a\nb\nc\n');
  assert.equal(logs.length, 1);
  assert.match(logs[0], /10-a/);
  assert.match(logs[0], /boom/);

  const thrown = [];
  runStartupHooks(dir, () => { throw new Error('spawn failed'); }, message => thrown.push(message));
  assert.equal(thrown.length, 3);
  assert.match(thrown[0], /spawn failed/);
  runStartupHooks(path.join(dir, 'missing'), () => assert.fail('no hook to run'), () => assert.fail('nothing to log'));
});

test('gitDirOutside reports a worktree whose gitdir is outside the workspace', t => {
  const root = temp(t, 'adw-gitdir-');
  const workspace = path.join(root, 'project');
  mkdirSync(workspace);
  assert.equal(gitDirOutside(workspace), null);

  mkdirSync(path.join(workspace, '.git'));
  assert.equal(gitDirOutside(workspace), null);
  rmSync(path.join(workspace, '.git'), { recursive: true });

  // A worktree of a checkout outside the mount: the gitdir is not reachable in the container.
  const outside = path.join(root, 'main', '.git', 'worktrees', 'project');
  mkdirSync(outside, { recursive: true });
  writeFileSync(path.join(workspace, '.git'), `gitdir: ${outside}\n`);
  assert.match(gitDirOutside(workspace), /outside .*project|missing/);

  writeFileSync(path.join(workspace, '.git'), 'gitdir: /does/not/exist\n');
  assert.match(gitDirOutside(workspace), /outside|missing/);

  writeFileSync(path.join(workspace, '.git'), 'nonsense\n');
  assert.match(gitDirOutside(workspace), /gitdir/);

  // A gitdir inside the workspace is fine, unless its common dir points outside.
  const inside = path.join(workspace, '.gitdata');
  mkdirSync(inside);
  writeFileSync(path.join(workspace, '.git'), 'gitdir: .gitdata\n');
  assert.equal(gitDirOutside(workspace), null);
  writeFileSync(path.join(inside, 'commondir'), `${path.join(root, 'main', '.git')}\n`);
  assert.match(gitDirOutside(workspace), /outside|missing/);
});

test('HOME_ENTRIES names exactly the homes install.sh links into the state volume', () => {
  const install = readFileSync(new URL('../install.sh', import.meta.url), 'utf8');
  const dirs = install.match(/^paths=\(([^)]*)\)$/m)[1].trim().split(/\s+/);
  const files = [...install.matchAll(/^ln -s "\$STATE\/home\/([^"$]+)" "\$REMOTE_HOME\/\1"$/gm)].map(match => match[1]);
  assert.deepEqual([...dirs, ...files].sort(), [...HOME_ENTRIES].sort());
  assert.ok(HOME_ENTRIES.includes('.vibe'), 'Vibe\'s home (logins in .vibe/.env) survives a rebuild');
});
