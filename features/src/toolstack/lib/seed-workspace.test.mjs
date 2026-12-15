import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { seedWorkspace } from './seed-workspace.mjs';

const root = mkdtempSync(path.join(tmpdir(), 'adw-seed-'));
after(() => rmSync(root, { recursive: true, force: true }));

// Isolated git environment: the developer's global config is never read or written.
const home = path.join(root, 'home');
mkdirSync(home);
const env = {
  ...process.env,
  HOME: home, XDG_CONFIG_HOME: home, USERPROFILE: home, GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com',
};

function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, env, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

function realRun(argv, { cwd } = {}) {
  const result = spawnSync(argv[0], argv.slice(1), { cwd, env, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr || result.error?.message || '' };
}

let counter = 0;
function dir(name) {
  const target = path.join(root, `${name}-${counter++}`);
  mkdirSync(target, { recursive: true });
  return target;
}

const fwd = value => value.replaceAll('\\', '/');

// A host checkout: main and feature/x (checked out, one local-only commit), origin with tracking refs.
function hostRepo() {
  const work = dir('host');
  git(work, 'init', '-q', '-b', 'main');
  writeFileSync(path.join(work, 'a.txt'), 'a\n');
  git(work, 'add', '.');
  git(work, 'commit', '-q', '-m', 'one');
  const originUrl = 'https://example.com/org/repo.git';
  git(work, 'remote', 'add', 'origin', originUrl);
  git(work, 'update-ref', 'refs/remotes/origin/main', git(work, 'rev-parse', 'main'));
  git(work, 'checkout', '-q', '-b', 'feature/x');
  git(work, 'update-ref', 'refs/remotes/origin/feature/x', git(work, 'rev-parse', 'HEAD'));
  writeFileSync(path.join(work, 'b.txt'), 'b\n');
  git(work, 'add', '.');
  git(work, 'commit', '-q', '-m', 'local only');
  git(work, 'config', 'branch.feature/x.remote', 'origin');
  git(work, 'config', 'branch.feature/x.merge', 'refs/heads/feature/x');
  return { work, hostGit: path.join(work, '.git'), originUrl, sha: git(work, 'rev-parse', 'HEAD') };
}

function setup({ outboxRepo = false } = {}) {
  const host = hostRepo();
  const workspace = dir('workspace');
  const outbox = dir('outbox');
  writeFileSync(path.join(outbox, '.gitkeep'), '');
  if (outboxRepo) {
    git(outbox, 'init', '-q', '--bare');
  }
  const logs = [];
  const warnings = [];
  return { ...host, workspace, outbox, logs, warnings, log: m => logs.push(m), warn: m => warnings.push(m), run: realRun };
}

const seed = (ctx, extra = {}) => seedWorkspace({
  workspace: ctx.workspace, hostGit: ctx.hostGit, outbox: ctx.outbox, run: ctx.run, log: ctx.log, warn: ctx.warn,
  mounts: [], ...extra,
});

const hasConfig = (cwd, key) => spawnSync('git', ['config', '--get', key], { cwd, env, encoding: 'utf8' }).status === 0;

test("seed: clones the host's current branch and its upstream", () => {
  const ctx = setup();
  assert.equal(seed(ctx).status, 'seeded');
  assert.deepEqual(ctx.warnings, []);
  assert.equal(git(ctx.workspace, 'symbolic-ref', '--short', 'HEAD'), 'feature/x');
  assert.equal(git(ctx.workspace, 'rev-parse', 'HEAD'), ctx.sha);
  assert.equal(fwd(git(ctx.workspace, 'remote', 'get-url', 'host')), fwd(ctx.hostGit));
  assert.equal(fwd(git(ctx.workspace, 'remote', 'get-url', '--push', 'host')), fwd(ctx.outbox));
  assert.equal(git(ctx.workspace, 'remote', 'get-url', 'origin'), ctx.originUrl);
  git(ctx.workspace, 'rev-parse', '--verify', 'refs/remotes/origin/main');
  assert.equal(git(ctx.workspace, 'config', 'branch.feature/x.remote'), 'origin');
  assert.equal(git(ctx.workspace, 'config', 'branch.feature/x.merge'), 'refs/heads/feature/x');
});

test('seed: initialises the outbox and a push lands there', () => {
  const ctx = setup();
  seed(ctx);
  assert.equal(git(ctx.outbox, 'rev-parse', '--is-bare-repository'), 'true');
  writeFileSync(path.join(ctx.workspace, 'c.txt'), 'c\n');
  git(ctx.workspace, 'add', '.');
  git(ctx.workspace, 'commit', '-q', '-m', 'work');
  git(ctx.workspace, 'push', '-q', 'host', 'feature/x');
  assert.equal(git(ctx.outbox, 'rev-parse', 'feature/x'), git(ctx.workspace, 'rev-parse', 'HEAD'));
});

test('seed: reuses an existing outbox repo', () => {
  const ctx = setup({ outboxRepo: true });
  git(ctx.outbox, 'fetch', '-q', ctx.hostGit, 'main:old');
  assert.equal(seed(ctx).status, 'seeded');
  git(ctx.outbox, 'rev-parse', '--verify', 'refs/heads/old');
});

test('seed: warns without an outbox', () => {
  const ctx = setup();
  ctx.outbox = path.join(root, 'no-such-outbox');
  assert.equal(seed(ctx).status, 'seeded');
  const push = spawnSync('git', ['remote', 'get-url', '--push', 'host'], { cwd: ctx.workspace, env, encoding: 'utf8' });
  assert.equal(fwd(push.stdout.trim()), fwd(ctx.hostGit));
  assert.equal(ctx.warnings.length, 1);
  assert.match(ctx.warnings[0], /outbox/);
});

test('seed: no-op when the workspace already holds a repo', () => {
  const ctx = setup();
  mkdirSync(path.join(ctx.workspace, '.git'));
  const calls = [];
  ctx.run = (argv, options) => { calls.push(argv); return realRun(argv, options); };
  assert.equal(seed(ctx).status, 'present');
  assert.deepEqual(calls, []);
  assert.deepEqual(ctx.warnings, []);
});

test('seed: skips a non-empty workspace without .git', () => {
  const ctx = setup();
  writeFileSync(path.join(ctx.workspace, 'stray.txt'), 'x');
  assert.equal(seed(ctx).status, 'skipped');
  assert.equal(ctx.warnings.length, 1);
  assert.match(ctx.warnings[0], /not empty/);
  assert.equal(existsSync(path.join(ctx.workspace, '.git')), false);
});

test('seed: skips without a host repository', () => {
  const ctx = setup();
  ctx.hostGit = path.join(root, 'no-such-host');
  assert.equal(seed(ctx).status, 'skipped');
  assert.equal(ctx.warnings.length, 1);
});

test('seed: skips a gitfile host', () => {
  const ctx = setup();
  const gitfile = path.join(dir('gitfile'), '.git');
  writeFileSync(gitfile, 'gitdir: /somewhere/else\n');
  ctx.hostGit = gitfile;
  assert.equal(seed(ctx).status, 'skipped');
  assert.equal(ctx.warnings.length, 1);
});

test('seed: a failing clone warns and never throws', () => {
  const ctx = setup();
  ctx.run = (argv, options) => (argv.includes('clone') ? { status: 128, stdout: '', stderr: 'fatal: boom' } : realRun(argv, options));
  assert.equal(seed(ctx).status, 'skipped');
  assert.equal(ctx.warnings.length, 1);
});

test('seed: submodule failure only warns', () => {
  const ctx = setup();
  writeFileSync(path.join(ctx.work, '.gitmodules'), '[submodule "sub"]\n\tpath = sub\n\turl = ./no-such-submodule-repo\n');
  git(ctx.work, 'add', '.gitmodules');
  git(ctx.work, 'update-index', '--add', '--cacheinfo', `160000,${ctx.sha},sub`);
  git(ctx.work, 'commit', '-q', '-m', 'submodule');
  assert.equal(seed(ctx).status, 'seeded');
  assert.equal(ctx.warnings.length, 1);
  assert.match(ctx.warnings[0], /submodule/);
});

test('seed: the note names branch, short sha, git fetch adw, what is not carried in and how to add the remote', () => {
  const ctx = setup();
  seed(ctx);
  assert.equal(ctx.logs.length, 1);
  assert.match(ctx.logs[0], /feature\/x/);
  assert.match(ctx.logs[0], /[0-9a-f]{7}/);
  assert.match(ctx.logs[0], /git fetch adw/);
  assert.match(ctx.logs[0], /[Uu]ncommitted host changes are not included/);
  assert.match(ctx.logs[0], /git-ignored files/);
  assert.ok(ctx.logs[0].includes('git remote add adw "$(git rev-parse --show-toplevel)/.adw/outbox"'), ctx.logs[0]);
});

// I-1: remotes the container cannot reach are not carried over, nor the upstreams on them.
test("seed: skips the host's adw remote and the upstream on it", () => {
  const ctx = setup();
  git(ctx.work, 'remote', 'add', 'adw', 'D:/projects/repo/.adw/outbox');
  git(ctx.work, 'config', 'branch.feature/x.remote', 'adw');
  assert.equal(seed(ctx).status, 'seeded');
  assert.deepEqual(ctx.warnings, []);
  assert.equal(hasConfig(ctx.workspace, 'remote.adw.url'), false);
  // The clone's own upstream (the host repository) stays; the host's upstream on adw is not copied.
  assert.equal(git(ctx.workspace, 'config', 'branch.feature/x.remote'), 'host');
  assert.equal(git(ctx.workspace, 'remote', 'get-url', 'origin'), ctx.originUrl);
});

test('seed: skips a remote on a local path missing in the container, and its upstream', () => {
  const ctx = setup();
  git(ctx.work, 'remote', 'add', 'gone', '/no/such/adw-seed-path/repo.git');
  git(ctx.work, 'remote', 'add', 'win', 'C:\\Users\\me\\repo');
  git(ctx.work, 'branch', '-q', 'other', 'main');
  git(ctx.work, 'config', 'branch.other.remote', 'gone');
  git(ctx.work, 'config', 'branch.other.merge', 'refs/heads/other');
  assert.equal(seed(ctx).status, 'seeded');
  assert.equal(hasConfig(ctx.workspace, 'remote.gone.url'), false);
  assert.equal(hasConfig(ctx.workspace, 'remote.win.url'), false);
  assert.equal(hasConfig(ctx.workspace, 'branch.other.remote'), false);
  assert.equal(hasConfig(ctx.workspace, 'branch.other.merge'), false);
  assert.equal(git(ctx.workspace, 'config', 'branch.feature/x.remote'), 'origin');
  assert.equal(ctx.warnings.length, 2);
  assert.ok(ctx.warnings.every(w => /not carried over/.test(w)), ctx.warnings.join('\n'));
});

// I-2: Docker creates the folders of mounts below /workspace inside the fresh volume.
test('seed: seeds a workspace that holds only an empty mount-point folder', () => {
  const ctx = setup();
  mkdirSync(path.join(ctx.workspace, 'node_modules'));
  assert.equal(seed(ctx).status, 'seeded');
  assert.deepEqual(ctx.warnings, []);
  assert.equal(git(ctx.workspace, 'rev-parse', 'HEAD'), ctx.sha);
  assert.equal(git(ctx.workspace, 'symbolic-ref', '--short', 'HEAD'), 'feature/x');
  assert.equal(existsSync(path.join(ctx.workspace, 'b.txt')), true);
  assert.equal(git(ctx.workspace, 'status', '--porcelain'), '');
  assert.equal(existsSync(path.join(ctx.workspace, 'node_modules')), true);
});

test('seed: a nested mount with content and its empty parent folders do not stop the seed', () => {
  const ctx = setup();
  const mount = path.join(ctx.workspace, 'packages', 'a', 'node_modules');
  mkdirSync(path.join(mount, 'pkg'), { recursive: true });
  writeFileSync(path.join(mount, 'pkg', 'index.js'), '');
  assert.equal(seed(ctx, { mounts: [mount] }).status, 'seeded');
  assert.deepEqual(ctx.warnings, []);
  assert.equal(existsSync(path.join(ctx.workspace, 'a.txt')), true);
  assert.equal(existsSync(path.join(mount, 'pkg', 'index.js')), true);
});

test('seed: skips a workspace with a non-empty folder that is no mount', () => {
  const ctx = setup();
  mkdirSync(path.join(ctx.workspace, 'data'));
  writeFileSync(path.join(ctx.workspace, 'data', 'db.sqlite'), 'x');
  assert.equal(seed(ctx).status, 'skipped');
  assert.equal(ctx.warnings.length, 1);
  assert.match(ctx.warnings[0], /not empty/);
  assert.equal(existsSync(path.join(ctx.workspace, '.git')), false);
  assert.deepEqual(readdirSync(ctx.workspace), ['data']);
});

// I-6: the entrypoint may hand /workspace to the remote user only after onCreateCommand started.
test('seed: waits until the workspace is writable', () => {
  const ctx = setup();
  const answers = [false, false, true];
  const sleeps = [];
  const result = seed(ctx, { writable: () => answers.shift() ?? true, sleep: ms => sleeps.push(ms), waitMs: 30_000, pollMs: 500 });
  assert.equal(result.status, 'seeded');
  assert.deepEqual(sleeps, [500, 500]);
  assert.deepEqual(ctx.warnings, []);
});

test('seed: gives up with a warning when the workspace stays unwritable', () => {
  const ctx = setup();
  const calls = [];
  ctx.run = (argv, options) => { calls.push(argv); return realRun(argv, options); };
  const sleeps = [];
  const result = seed(ctx, { writable: () => false, sleep: ms => sleeps.push(ms), waitMs: 1_000, pollMs: 500 });
  assert.equal(result.status, 'skipped');
  assert.deepEqual(sleeps, [500, 500]);
  assert.equal(ctx.warnings.length, 1);
  assert.match(ctx.warnings[0], /not writable/);
  assert.equal(calls.some(argv => argv.includes('clone')), false);
});

test('seed: a host repository without commits is seeded and wired, without a checkout', () => {
  const ctx = setup();
  const work = dir('empty-host');
  git(work, 'init', '-q', '-b', 'main');
  ctx.hostGit = path.join(work, '.git');
  assert.equal(seed(ctx).status, 'seeded');
  assert.deepEqual(ctx.warnings, []);
  assert.equal(git(ctx.workspace, 'symbolic-ref', '--short', 'HEAD'), 'main');
  assert.equal(fwd(git(ctx.workspace, 'remote', 'get-url', '--push', 'host')), fwd(ctx.outbox));
  assert.match(ctx.logs.at(-1), /at main \(no commits yet\)/);
});

test('seed: a failing checkout warns and the remotes are still wired', () => {
  const ctx = setup();
  ctx.run = (argv, opts) => (argv[1] === 'checkout' ? { status: 1, stdout: '', stderr: 'error: boom' } : realRun(argv, opts));
  assert.equal(seed(ctx).status, 'seeded');
  assert.equal(ctx.warnings.length, 1);
  assert.match(ctx.warnings[0], /git checkout in .* failed: error: boom; run git checkout --force there/);
  assert.equal(fwd(git(ctx.workspace, 'remote', 'get-url', '--push', 'host')), fwd(ctx.outbox));
  assert.equal(git(ctx.workspace, 'remote', 'get-url', 'origin'), ctx.originUrl);
});
