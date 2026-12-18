// DO NOT EDIT — generated from @strobl_dev/adw@0.47.0
// Starts the project's Dev Container with the pinned devcontainer CLI and runs a command in it:
// ./adw.sh [command [args...]] (no command opens bash); ./adw.sh rebuild [--force] looks up newer
// versions (container.updates "latest") and recreates the container when the config then differs from
// the one it runs; --force, or "pinned", recreates it unconditionally. ./adw.sh refresh [--dry-run] only
// moves the pins to the newest versions, on the host, without starting the container.
// A changed .devcontainer/ recreates the container on the next start.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = '@devcontainers/cli@0.93.0';
const ADW = '@strobl_dev/adw@0.47.0';
export const ADW_NAME = ADW.slice(0, ADW.lastIndexOf('@'));

const CERT_EXT = /\.(crt|pem|cer|cert)$/i;
export const HASH_FILE = '.adw/.devcontainer.sha256';
const CHANGED = 'The Dev Container config changed; recreating the container.';
// Repeated from lib/constants.mjs (this file is copied into projects and imports nothing from the package; a test pins them).
export const OUTBOX_DIR = '.adw/outbox';
export const HOST_REMOTE = 'adw';
export const HOST_GIT_TARGET = '/var/lib/adw/host.git';

/** Whether `dir` is an existing absolute directory (what AGENT_CA_DIR must be). */
export const isUsableCaDir = (dir) =>
  Boolean(dir) && path.isAbsolute(dir) && Boolean(fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory());

/**
 * Mirror the certificate files (*.crt, *.pem, *.cer, *.cert, any case, top level) of `caDir` into
 * `destDir`: copy what is new or changed, remove what is gone from `caDir`. Other files in `destDir`
 * (.gitkeep) stay; `.gitkeep` is created when missing. Throws when `caDir` is not an existing
 * absolute directory.
 */
export function syncCerts(caDir, destDir) {
  if (!isUsableCaDir(caDir)) {
    throw new Error(`AGENT_CA_DIR=${caDir} is not an existing absolute directory`);
  }
  fs.mkdirSync(destDir, { recursive: true });
  // A symlinked certificate counts as its target (copyFileSync copies the target's bytes).
  const isFile = (dir, e) => e.isFile() || (e.isSymbolicLink() && Boolean(fs.statSync(path.join(dir, e.name), { throwIfNoEntry: false })?.isFile()));
  const certs = (dir) => fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => CERT_EXT.test(e.name) && isFile(dir, e)).map((e) => e.name);
  const source = certs(caDir);
  const copied = [];
  const removed = [];
  for (const name of source) {
    const from = path.join(caDir, name);
    const to = path.join(destDir, name);
    if (fs.existsSync(to) && fs.readFileSync(from).equals(fs.readFileSync(to))) continue;
    fs.copyFileSync(from, to);
    copied.push(name);
  }
  for (const name of certs(destDir)) {
    if (source.includes(name)) continue;
    fs.rmSync(path.join(destDir, name));
    removed.push(name);
  }
  const keep = path.join(destDir, '.gitkeep');
  if (!fs.existsSync(keep)) fs.writeFileSync(keep, '');
  return { copied, removed };
}

/** Whether the project builds from the certificates Dockerfile (`.devcontainer/Dockerfile` with `COPY certs/`). */
export function buildsWithCerts(root) {
  const file = path.join(root, '.devcontainer', 'Dockerfile');
  return fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('COPY certs/');
}

/** Create `.adw/outbox/.gitkeep` when it is missing (the container's outbox mount needs the folder). Returns whether it wrote it. */
export function ensureOutbox(root) {
  const keep = path.join(root, OUTBOX_DIR, '.gitkeep');
  if (fs.existsSync(keep)) return false;
  fs.mkdirSync(path.dirname(keep), { recursive: true });
  fs.writeFileSync(keep, '');
  return true;
}

/**
 * Make sure the project's git has the remote `adw` pointing at the outbox folder (what the container
 * pushes its work to), so `git fetch adw` brings it in. An `adw` remote on the outbox of another folder
 * (the project moved) is pointed at this one ('updated'); one pointing anywhere else is left alone
 * ('present'). Never throws; 'skipped' without a `.git` or when git fails.
 */
export function ensureHostRemote(root, { spawn = spawnSync, platform = process.platform } = {}) {
  try {
    if (!fs.existsSync(path.join(root, '.git'))) return 'skipped';
    const git = (...args) => spawn('git', ['-C', root, ...args], { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' });
    const url = path.resolve(root, OUTBOX_DIR).replace(/\\/g, '/');
    const current = git('remote', 'get-url', HOST_REMOTE);
    if (current.status !== 0) return git('remote', 'add', HOST_REMOTE, url).status === 0 ? 'added' : 'skipped';
    const norm = (u) => {
      const s = String(u ?? '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
      return platform === 'win32' ? s.toLowerCase() : s;
    };
    const have = norm(current.stdout);
    if (have === norm(url) || !have.endsWith(`/${norm(OUTBOX_DIR)}`)) return 'present';
    return git('remote', 'set-url', HOST_REMOTE, url).status === 0 ? 'updated' : 'skipped';
  } catch {
    return 'skipped';
  }
}

/** Whether the project's Dev Container config mounts the host's `.git` (then the project must be a git repository). */
export function mountsHostGit(root) {
  return ['devcontainer.json', 'compose.yml'].some((name) => {
    const file = path.join(root, '.devcontainer', name);
    return fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes(HOST_GIT_TARGET);
  });
}

/** Written by the Dev Container CLI itself (on every `up`, also VS Code's): never a config change of the project's. */
const CLI_LOCKFILE = 'devcontainer-lock.json';

/**
 * SHA-256 over every file under `.devcontainer/` but the CLI's lockfile (sorted relative paths, each
 * with its bytes; links followed), hex. A missing folder hashes as empty.
 */
export function configHash(root) {
  const base = path.join(root, '.devcontainer');
  const files = [];
  const walk = (rel) => {
    for (const name of fs.readdirSync(path.join(base, rel))) {
      const r = rel ? `${rel}/${name}` : name;
      const st = fs.statSync(path.join(base, r), { throwIfNoEntry: false });
      if (st?.isDirectory()) walk(r);
      else if (st?.isFile() && r !== CLI_LOCKFILE) files.push(r);
    }
  };
  if (fs.existsSync(base)) walk('');
  const hash = crypto.createHash('sha256');
  for (const rel of files.sort()) {
    const bytes = fs.readFileSync(path.join(base, rel));
    hash.update(`${rel}\0${bytes.length}\0`).update(bytes);
  }
  return hash.digest('hex');
}

/** Parse a `.adw/.env` file: comments, `export `, valid keys only, one pair of quotes, CR stripped. */
export function parseEnvFile(text) {
  const out = {};
  for (const raw of text.split('\n')) {
    let line = raw.replace(/\r/g, '');
    if (line === '' || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7);
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(eq + 1);
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

/** `env` plus the `.adw/.env` values; a variable that is already set (even empty) is never overridden. */
export function loadEnv(root, env) {
  const file = path.join(root, '.adw', '.env');
  const merged = { ...env };
  if (!fs.existsSync(file)) return merged;
  for (const [key, value] of Object.entries(parseEnvFile(fs.readFileSync(file, 'utf8')))) {
    if (!(key in merged)) merged[key] = value;
  }
  return merged;
}

/** One argument escaped for cmd.exe (cross-spawn's rules): quotes and backslashes, then metacharacters. */
export function cmdQuote(arg) {
  const quoted = `"${String(arg).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
  return quoted.replace(/([()\][%!^"`<>&|;, *?])/g, '^$1');
}

/**
 * How to run `npx <args>`. On Windows npx is a `.cmd` shim, and a shell would only concatenate the
 * arguments: run npm's npx-cli.js with the current node when it is there, else one escaped command string.
 * Returns `{ command, args, shell }` for spawn.
 */
export function npxInvocation(platform, args, { execPath = process.execPath, exists = fs.existsSync } = {}) {
  if (platform !== 'win32') return { command: 'npx', args, shell: false };
  const cli = path.join(path.dirname(execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js');
  if (exists(cli)) return { command: execPath, args: [cli, ...args], shell: false };
  return { command: `npx ${args.map(cmdQuote).join(' ')}`, args: [], shell: true };
}

export const upArgs = (root, { rebuild = false } = {}) =>
  ['--yes', CLI, 'up', '--workspace-folder', root, ...(rebuild ? ['--remove-existing-container'] : [])];

// `docker exec -t` sets only TERM=xterm: the coding agents would render with 16 colours and not know the terminal.
const TERMINAL_VARS = ['COLORTERM', 'TERM_PROGRAM', 'TERM_PROGRAM_VERSION'];
const FALLBACK_TERM = 'xterm-256color';
// A host TERM the container has no terminfo entry for (xterm-kitty, xterm-ghostty, …) becomes xterm-256color.
const TERM_GUARD = ['sh', '-c', `tput -T "$TERM" longname >/dev/null 2>&1 || TERM=${FALLBACK_TERM}; export TERM; exec "$@"`, 'adw'];

/** The host terminal's variables for `--remote-env`: TERM (default xterm-256color) and those of TERMINAL_VARS that are set. */
export const terminalEnv = (env = {}) =>
  [`TERM=${env.TERM || FALLBACK_TERM}`, ...TERMINAL_VARS.filter((v) => env[v]).map((v) => `${v}=${env[v]}`)];

export const execArgs = (root, argv, env = {}) =>
  ['--yes', CLI, 'exec', '--workspace-folder', root, ...terminalEnv(env).flatMap((e) => ['--remote-env', e]),
    ...TERM_GUARD, ...(argv.length ? argv : ['bash'])];

export const refreshArgs = (root, { dryRun = false } = {}) =>
  ['--yes', ADW, 'refresh', '--root', root, ...(dryRun ? ['--dry-run'] : [])];

/**
 * Where `npx <adw> refresh` runs: the project, so its .npmrc applies; but outside it when the project is the
 * adw package itself, which npx would otherwise take for the requested package (and find no `adw` bin).
 */
export function refreshCwd(root, { name = ADW_NAME, tmp = os.tmpdir() } = {}) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))?.name === name ? tmp : root;
  } catch {
    return root;
  }
}

/** The project's `container.updates` ('latest' | 'pinned'); a missing file or key means 'latest'. */
export function updateMode(root) {
  try {
    const project = JSON.parse(fs.readFileSync(path.join(root, '.adw', 'project.json'), 'utf8'));
    return project?.container?.updates === 'pinned' ? 'pinned' : 'latest';
  } catch {
    return 'latest';
  }
}

/** Run the launcher; returns the exit status. */
export function main(argv, { root, env, spawn = spawnSync, platform = process.platform, log = console.error, execPath, exists }) {
  if (fs.existsSync(path.join(root, '.adw', 'compose.yml'))) {
    log(`Old compose setup found: run npx ${ADW} upgrade`);
    return 1;
  }
  if (mountsHostGit(root) && !fs.existsSync(path.join(root, '.git'))) {
    log('adw needs a git repository here: run git init and commit, then start again.');
    return 1;
  }
  const full = loadEnv(root, env);
  if (full.AGENT_CA_DIR) {
    if (!buildsWithCerts(root)) {
      log('AGENT_CA_DIR is set, but the Dev Container does not build from the certificates .devcontainer/Dockerfile; certificates are not copied. To switch them on, see .adw/README.md section 4.');
    } else if (isUsableCaDir(full.AGENT_CA_DIR)) syncCerts(full.AGENT_CA_DIR, path.join(root, '.devcontainer', 'certs'));
    else log(`AGENT_CA_DIR=${full.AGENT_CA_DIR} is not an existing absolute directory; certificates are not copied.`);
  }
  const run = (npxArgs, stdio, cwd = root) => {
    const { command, args, shell } = npxInvocation(platform, npxArgs, { execPath, exists });
    const result = spawn(command, args, { cwd, env: full, shell, stdio });
    if (result.error) log(`Could not run npx: ${result.error.message}`);
    return result.status ?? 1;
  };
  if (argv[0] === 'refresh' && (argv.length === 1 || (argv.length === 2 && argv[1] === '--dry-run'))) {
    return run(refreshArgs(root, { dryRun: argv.length === 2 }), 'inherit', refreshCwd(root));
  }
  try {
    ensureOutbox(root);
  } catch (err) {
    log(`Could not create ${OUTBOX_DIR}/.gitkeep (${err.message}); the container may fail to start, as it mounts that folder.`);
  }
  ensureHostRemote(root, { spawn, platform });
  const rebuild = argv[0] === 'rebuild' && (argv.length === 1 || (argv.length === 2 && argv[1] === '--force'));
  const force = rebuild && argv.length === 2;
  const hashFile = path.join(root, HASH_FILE);
  const storedHash = () => (fs.existsSync(hashFile) ? fs.readFileSync(hashFile, 'utf8').trim() : null);
  let updated = false;
  if (rebuild && !force && updateMode(root) === 'latest') {
    const before = configHash(root);
    const refreshed = run(refreshArgs(root), 'inherit', refreshCwd(root));
    if (refreshed !== 0) {
      log('Could not look up newer versions; nothing was rebuilt. ./adw.sh rebuild --force recreates the container with the current pins.');
      return refreshed;
    }
    const after = configHash(root);
    // Skip only when the config is still the one the container runs (a missing stored hash is unknown: recreate).
    if (after === before && storedHash() === after) {
      log('No newer versions were applied; the container was not recreated (./adw.sh rebuild --force recreates it anyway).');
      return 0;
    }
    updated = after !== before;
  }
  const stored = storedHash();
  const changed = stored !== null && stored !== configHash(root);
  if (changed && !rebuild) log(CHANGED);
  // up prints its result as JSON: on stderr, so the command's stdout stays its own.
  const up = run(upArgs(root, { rebuild: rebuild || changed }), ['inherit', 2, 'inherit']);
  if (up === 0) {
    // Hashed after up: what up itself wrote into .devcontainer/ is part of the state it started.
    fs.mkdirSync(path.dirname(hashFile), { recursive: true });
    fs.writeFileSync(hashFile, `${configHash(root)}\n`);
  }
  if (up === 0 && updated) log('Updated the Dev Container pins; commit .devcontainer/ (devcontainer.json, devcontainer-lock.json and any other changed file) so the others follow.');
  if (up !== 0 || rebuild) return up;
  return run(execArgs(root, argv, full), 'inherit');
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  process.exitCode = main(process.argv.slice(2), { root, env: process.env });
}
