// Seeds /workspace (a named volume) from the host's .git, which is mounted read-only, and wires the
// remotes: `host` fetches from the host repository and pushes to the writable outbox repository;
// the host's own remotes and branch upstreams are carried over. Never throws: every failure warns.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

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

const detail = result => (result.stderr || result.stdout || `exit ${result.status}`).trim().split('\n').pop();

export function seedWorkspace({ workspace, hostGit, outbox, run, log, warn }) {
  const skip = reason => { warn(reason); return { status: 'skipped', reason }; };

  if (existsSync(path.join(workspace, '.git'))) return { status: 'present' };
  if (isDirectory(workspace) && readdirSync(workspace).length > 0) {
    return skip(`${workspace} is not empty and holds no repository; not seeding it`);
  }
  if (!isDirectory(hostGit)) {
    return skip(`no host repository at ${hostGit} (a .git file or a missing mount); ${workspace} stays empty`);
  }

  const git = (args, cwd) => run(['git', ...args], { cwd });

  // The mounts belong to the host user: git refuses them without safe.directory.
  for (const trusted of [hostGit, outbox]) {
    const known = git(['config', '--global', '--get-all', 'safe.directory']);
    if (!known.stdout.split('\n').includes(trusted)) git(['config', '--global', '--add', 'safe.directory', trusted]);
  }

  const clone = git(['clone', '--no-hardlinks', '--origin', 'host', hostGit, workspace]);
  if (clone.status !== 0) return skip(`git clone of ${hostGit} failed: ${detail(clone)}`);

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
    const push = git(['remote', 'set-url', '--push', 'host', outbox], workspace);
    if (push.status !== 0) warn(`could not set the outbox as push URL of host: ${detail(push)}`);
  }

  // The host's own remotes and upstreams, so `origin/main` and `git status` keep their meaning.
  const added = new Set(['.']);
  const urls = run(['git', '--git-dir', hostGit, 'config', '--get-regexp', '^remote\\..*\\.url$']);
  for (const line of urls.stdout.split('\n')) {
    const match = /^remote\.(.+)\.url (.+)$/.exec(line.trim());
    if (!match || match[1] === 'host') continue;
    const [, name, url] = match;
    const add = git(['remote', 'add', name, url], workspace);
    if (add.status !== 0) { warn(`could not add remote ${name}: ${detail(add)}`); continue; }
    added.add(name);
    const fetch = git(['fetch', '--quiet', 'host', `refs/remotes/${name}/*:refs/remotes/${name}/*`], workspace);
    if (fetch.status !== 0) warn(`could not copy the tracking refs of ${name}: ${detail(fetch)}`);
  }
  const branches = run(['git', '--git-dir', hostGit, 'config', '--get-regexp', '^branch\\..*\\.(remote|merge)$']);
  const upstream = [];
  for (const line of branches.stdout.split('\n')) {
    const match = /^(branch\..+\.(?:remote|merge)) (.+)$/.exec(line.trim());
    if (match) upstream.push([match[1], match[2]]);
  }
  for (const [key, value] of upstream) {
    if (key.endsWith('.remote') && !added.has(value)) continue;
    const set = git(['config', key, value], workspace);
    if (set.status !== 0) warn(`could not set ${key}: ${detail(set)}`);
  }

  if (existsSync(path.join(workspace, '.gitmodules'))) {
    const submodules = git(['submodule', 'update', '--init', '--recursive'], workspace);
    if (submodules.status !== 0) warn(`git submodule update failed: ${detail(submodules)}`);
  }

  const branch = git(['symbolic-ref', '--short', 'HEAD'], workspace).stdout.trim() || '(detached HEAD)';
  const sha = git(['rev-parse', '--short=7', 'HEAD'], workspace).stdout.trim();
  log(`seeded ${workspace} from the host repository at ${branch} (${sha}). `
    + 'The host checkout stays untouched; commits pushed to `host` land in the outbox. '
    + 'On the host, `git fetch adw` brings them in.');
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
