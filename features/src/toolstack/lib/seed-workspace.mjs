// Seeds /workspace (a named volume) from the host's .git, which is mounted read-only, and wires the
// remotes: `host` fetches from the host repository and pushes to the writable outbox repository;
// the host's own remotes and branch upstreams are carried over, but none the container cannot reach
// (the host's `adw` remote, a host path). Never throws: every failure warns.
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { workspaceMounts } from './workspace-mounts.mjs';

// The container-side remote for the host repository, and the host's remote for the outbox, which the
// container cannot reach (repeated in agent-src/lib/constants.mjs; a test there keeps them in step).
const CONTAINER_REMOTE = 'host';
const HOST_REMOTE = 'adw';

// stdin closed: a git that would prompt fails instead of hanging the container creation.
export function spawnRun(argv, { cwd, env } = {}) {
  const result = spawnSync(argv[0], argv.slice(1), {
    cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 600_000,
  });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr || result.error?.message || '' };
}

const isDirectory = target => {
  try { return statSync(target).isDirectory(); } catch { return false; }
};

const isWritable = target => {
  try { accessSync(target, constants.W_OK); return true; } catch { return false; }
};

const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

const detail = result => (result.stderr || result.stdout || `exit ${result.status}`).trim().split('\n').pop();

/**
 * Whether `dir` holds nothing but mount points (any content) and directories that hold nothing else: the
 * folders Docker creates in a fresh workspace volume for the mounts below /workspace.
 */
export function onlyMountFolders(dir, mounts) {
  const mountSet = new Set(mounts.map(m => path.resolve(m)));
  const empty = d => readdirSync(d).every(name => {
    const entry = path.join(d, name);
    if (mountSet.has(path.resolve(entry))) return true;
    try { return lstatSync(entry).isDirectory() && empty(entry); } catch { return false; }
  });
  try { return empty(dir); } catch { return false; }
}

/** Whether a remote URL is a host path the container cannot reach: a Windows drive path or a missing local path. */
function unreachablePath(url) {
  if (/^[A-Za-z]:[\\/]/.test(url)) return true;
  const local = url.startsWith('file://') ? url.slice('file://'.length) : url;
  return local.startsWith('/') && !existsSync(local);
}

export function seedWorkspace({
  workspace, hostGit, outbox, run, log, warn,
  mounts, writable = isWritable, sleep = sleepSync, waitMs = 30_000, pollMs = 500,
}) {
  const skip = reason => { warn(reason); return { status: 'skipped', reason }; };

  if (existsSync(path.join(workspace, '.git'))) return { status: 'present' };
  if (mounts === undefined) {
    try { mounts = workspaceMounts(workspace); } catch { mounts = []; }
  }
  if (isDirectory(workspace) && !onlyMountFolders(workspace, mounts)) {
    return skip(`${workspace} is not empty and holds no repository; not seeding it`);
  }
  if (!isDirectory(hostGit)) {
    return skip(`no host repository at ${hostGit} (a .git file or a missing mount); ${workspace} stays empty`);
  }
  // The entrypoint hands a fresh volume to this user, maybe only after this command started.
  if (isDirectory(workspace)) {
    for (let waited = 0; !writable(workspace); waited += pollMs) {
      if (waited >= waitMs) return skip(`${workspace} is not writable for this user after ${waitMs / 1000}s; not seeding it`);
      sleep(pollMs);
    }
  }

  const git = (args, cwd) => run(['git', ...args], { cwd });

  // The mounts belong to the host user: git refuses them without safe.directory.
  for (const trusted of [hostGit, outbox]) {
    const known = git(['config', '--global', '--get-all', 'safe.directory']);
    if (!known.stdout.split('\n').includes(trusted)) git(['config', '--global', '--add', 'safe.directory', trusted]);
  }

  // Cloned beside the mount folders: the clone's .git moves into /workspace, then the checkout fills it.
  let staging;
  try {
    mkdirSync(workspace, { recursive: true });
    staging = mkdtempSync(path.join(workspace, '.adw-seed-'));
  } catch (error) {
    return skip(`could not prepare ${workspace}: ${error.message}`);
  }
  try {
    const clone = git(['clone', '--quiet', '--no-hardlinks', '--no-checkout', '--origin', CONTAINER_REMOTE, hostGit, staging]);
    if (clone.status !== 0) return skip(`git clone of ${hostGit} failed: ${detail(clone)}`);
    renameSync(path.join(staging, '.git'), path.join(workspace, '.git'));
  } catch (error) {
    return skip(`could not move the clone into ${workspace}: ${error.message}`);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  // A host repository without commits has nothing to check out; the remotes are wired all the same.
  if (git(['rev-parse', '--verify', '--quiet', 'HEAD'], workspace).status === 0) {
    const checkout = git(['checkout', '--quiet', '--force'], workspace);
    if (checkout.status !== 0) warn(`git checkout in ${workspace} failed: ${detail(checkout)}; run git checkout --force there`);
  }

  // The outbox: the only repository the container may write to outside /workspace.
  let outboxReady = isDirectory(outbox);
  if (!outboxReady) {
    warn(`no outbox repository at ${outbox}; pushes from the container will not leave it`);
  } else if (git(['rev-parse', '--git-dir'], outbox).status !== 0) {
    const init = git(['init', '--bare'], outbox);
    if (init.status !== 0) {
      outboxReady = false;
      warn(`could not initialise the outbox repository at ${outbox}: ${detail(init)}`);
    }
  }
  if (outboxReady) {
    const push = git(['remote', 'set-url', '--push', CONTAINER_REMOTE, outbox], workspace);
    if (push.status !== 0) warn(`could not set the outbox as push URL of ${CONTAINER_REMOTE}: ${detail(push)}`);
  }

  // The host's own remotes and upstreams, so `origin/main` and `git status` keep their meaning.
  const added = new Set(['.']);
  const urls = run(['git', '--git-dir', hostGit, 'config', '--get-regexp', '^remote\\..*\\.url$']);
  for (const line of urls.stdout.split('\n')) {
    const match = /^remote\.(.+)\.url (.+)$/.exec(line.trim());
    if (!match || match[1] === CONTAINER_REMOTE || match[1] === HOST_REMOTE) continue;
    const [, name, url] = match;
    if (unreachablePath(url)) {
      warn(`remote ${name} points to a host path the container cannot reach (${url}); not carried over`);
      continue;
    }
    const add = git(['remote', 'add', name, url], workspace);
    if (add.status !== 0) { warn(`could not add remote ${name}: ${detail(add)}`); continue; }
    added.add(name);
    const fetch = git(['fetch', '--quiet', CONTAINER_REMOTE, `refs/remotes/${name}/*:refs/remotes/${name}/*`], workspace);
    if (fetch.status !== 0) warn(`could not copy the tracking refs of ${name}: ${detail(fetch)}`);
  }
  // An upstream (remote and merge) is carried over only when its remote was.
  const branches = run(['git', '--git-dir', hostGit, 'config', '--get-regexp', '^branch\\..*\\.(remote|merge)$']);
  const upstreams = new Map();
  for (const line of branches.stdout.split('\n')) {
    const match = /^branch\.(.+)\.(remote|merge) (.+)$/.exec(line.trim());
    if (!match) continue;
    const [, branch, kind, value] = match;
    upstreams.set(branch, { ...upstreams.get(branch), [kind]: value });
  }
  for (const [branch, upstream] of upstreams) {
    if (!added.has(upstream.remote)) continue;
    for (const kind of ['remote', 'merge']) {
      if (upstream[kind] === undefined) continue;
      const set = git(['config', `branch.${branch}.${kind}`, upstream[kind]], workspace);
      if (set.status !== 0) warn(`could not set branch.${branch}.${kind}: ${detail(set)}`);
    }
  }

  if (existsSync(path.join(workspace, '.gitmodules'))) {
    const submodules = git(['submodule', 'update', '--init', '--recursive'], workspace);
    if (submodules.status !== 0) warn(`git submodule update failed: ${detail(submodules)}`);
  }

  const branch = git(['symbolic-ref', '--short', 'HEAD'], workspace).stdout.trim() || '(detached HEAD)';
  const sha = git(['rev-parse', '--short=7', '--verify', '--quiet', 'HEAD'], workspace).stdout.trim() || 'no commits yet';
  log(`seeded ${workspace} from the host repository at ${branch} (${sha}). `
    + 'Uncommitted host changes are not included, and git-ignored files (.env, local settings) must be copied in by hand. '
    + `The host checkout stays untouched; commits pushed to \`${CONTAINER_REMOTE}\` land in the outbox. `
    + `On the host, \`git fetch ${HOST_REMOTE}\` brings them in; if the remote is missing there, add it with `
    + `\`git remote add ${HOST_REMOTE} "$(git rev-parse --show-toplevel)/.adw/outbox"\`.`);
  return { status: 'seeded' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const result = seedWorkspace({
    workspace: process.env.ADW_WORKSPACE || '/workspace',
    hostGit: process.env.ADW_HOST_GIT || '/var/lib/adw/host.git',
    outbox: process.env.ADW_OUTBOX || '/var/lib/adw/outbox.git',
    run: spawnRun,
    log: message => console.log(message),
    warn: message => console.warn(`warning: ${message}`),
  });
  console.log(result.status);
}
