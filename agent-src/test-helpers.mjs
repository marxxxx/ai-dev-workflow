// Shared harness for the generate.mjs test suite.
//
// - runCli: black-box driver — spawns `node generate.mjs …` in a child process so the tests
//   exercise the real CLI surface (arg parsing, exit codes, stdout/stderr) and stay valid
//   across the commit-2 refactor.
// - tmpProject / makeTmpRoot: throwaway project roots under os.tmpdir() (reusing the existing
//   `adw-` mkdtemp prefix) with an optional minimal .adw/project.json, plus a cleanup helper.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PROJECT_FILE } from './lib/constants.mjs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const GENERATE = path.join(SRC_DIR, 'generate.mjs');

/** A minimal, valid file-backend .adw/project.json used by most CLI/e2e tests. */
export const MINIMAL_PROJECT = {
  project: { name: 'Test Project' },
  repository: { slug: 'me/test-project' },
  ticketing: { backend: 'file', file: { dir: '.tickets/issues', metadataFile: '.tickets/metadata.json' } },
  git: { prTarget: 'main' },
};

/**
 * A stand-in for `npx skills add` (lib/skills.mjs runs ADW_NPX instead of npx): it appends its
 * argv to $FAKE_NPX_LOG and writes the lock entry the real CLI would, so no test hits the network.
 */
export const FAKE_NPX = (() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adw-fake-npx-'));
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'npx');
  fs.writeFileSync(file, `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
if (process.env.FAKE_NPX_LOG) fs.appendFileSync(process.env.FAKE_NPX_LOG, JSON.stringify(args) + '\\n');
if (args.includes('outdated')) { console.error('fake npx: no network in tests'); process.exit(1); }
if (process.env.FAKE_NPX_FAIL) { console.error('fake npx failure'); process.exit(1); }
const [, ref] = /\\/tree\\/([0-9a-f]+)\\//.exec(args[3]) || [];
const name = args[3].split('/').pop();
const installMode = args.includes('--copy') ? { installMode: 'copy' } : {};
fs.writeFileSync('skills-lock.json', JSON.stringify({ version: 1, skills: { [name]: { ref, ...installMode } } }));
// Like the real CLI: a copy per agent (claude-code reads .claude/skills, the others .agents/skills).
const agents = args.slice(args.indexOf('-a') + 1);
for (const dir of new Set(agents.map((a) => (a === 'claude-code' ? '.claude' : '.agents')))) {
  fs.mkdirSync(dir + '/skills/' + name, { recursive: true });
  fs.writeFileSync(dir + '/skills/' + name + '/SKILL.md', 'x');
}
`, { mode: 0o755 });
  if (process.platform !== 'win32') return file;
  // Windows ignores shebangs; skills.mjs runs npx through cmd, which needs a .cmd wrapper.
  fs.writeFileSync(`${file}.cmd`, `@"${process.execPath}" "%~dp0npx" %*\r\n`);
  return `${file}.cmd`;
})();

/** The `docker compose config` output of an untouched old template (dind and certificates overlays included). */
export const COMPOSE_TEMPLATE_CONFIG = path.join(SRC_DIR, 'lib', 'fixtures', 'compose-template.json');

/**
 * A stand-in for `docker compose … config --no-interpolate --format json` (lib/devcontainer-migrate.mjs
 * runs ADW_DOCKER instead of docker): it appends its argv to $FAKE_DOCKER_LOG and prints the JSON file
 * $FAKE_DOCKER_CONFIG (default COMPOSE_TEMPLATE_CONFIG) with its `/p` project directory replaced by the
 * `--project-directory` it was given, as the real fixtures record it. $FAKE_DOCKER_FAIL makes it fail.
 */
export const FAKE_DOCKER = (() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adw-fake-docker-'));
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'docker');
  fs.writeFileSync(file, `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
if (process.env.FAKE_DOCKER_LOG) fs.appendFileSync(process.env.FAKE_DOCKER_LOG, JSON.stringify(args) + '\\n');
if (process.env.FAKE_DOCKER_FAIL) { console.error('some progress line\\nservice "ai-dev-workflow" has neither an image nor a build context specified'); process.exit(1); }
if (args[0] !== 'compose' || !args.includes('config')) { console.error('fake docker: unsupported call ' + args.join(' ')); process.exit(1); }
const root = args[args.indexOf('--project-directory') + 1];
const text = fs.readFileSync(process.env.FAKE_DOCKER_CONFIG || ${JSON.stringify(COMPOSE_TEMPLATE_CONFIG)}, 'utf8');
process.stdout.write(text.replace(/"\\/p(?=[/"])/g, JSON.stringify(root).slice(0, -1)));
`, { mode: 0o755 });
  if (process.platform !== 'win32') return file;
  // Windows ignores shebangs: a .cmd wrapper, which devcontainer-migrate.mjs runs through a shell.
  fs.writeFileSync(`${file}.cmd`, `@"${process.execPath}" "%~dp0docker" %*\r\n`);
  return `${file}.cmd`;
})();

/** A stand-in for `npm view` (lib/refresh.mjs runs ADW_NPM instead of npm): it always fails, so no test reaches the registry. */
export const FAKE_NPM = (() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adw-fake-npm-'));
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'npm');
  fs.writeFileSync(file, `#!${process.execPath}
console.error('fake npm: no network in tests');
process.exit(1);
`, { mode: 0o755 });
  if (process.platform !== 'win32') return file;
  fs.writeFileSync(`${file}.cmd`, `@"${process.execPath}" "%~dp0npm" %*\r\n`);
  return `${file}.cmd`;
})();

/** Where lib/refresh.mjs reads PyPI in tests (ADW_PYPI_URL): a port fetch refuses to use, so no test reaches the index. */
export const FAKE_PYPI_URL = 'http://127.0.0.1:9/pypi';

/**
 * Run the generator CLI as a subprocess. Returns { status, stdout, stderr }.
 * stdin is empty (never a TTY), matching how the tool runs in CI. `npx` is FAKE_NPX, `docker` FAKE_DOCKER, `npm`
 * FAKE_NPM, PyPI FAKE_PYPI_URL.
 */
export function runCli(args, { cwd, env = {} } = {}) {
  const res = spawnSync(process.execPath, [GENERATE, ...args], {
    cwd: cwd || process.cwd(),
    input: '',
    encoding: 'utf8',
    env: { ...process.env, ADW_NPX: FAKE_NPX, ADW_DOCKER: FAKE_DOCKER, ADW_NPM: FAKE_NPM, ADW_PYPI_URL: FAKE_PYPI_URL, ...env },
  });
  if (res.error) throw res.error;
  return { status: res.status, stdout: res.stdout || '', stderr: res.stderr || '' };
}

/**
 * Whether this process can create symlinks. Windows only permits it with Developer Mode or an
 * elevated shell, so symlink-dependent tests must skip rather than fail there. Probed once.
 */
export const canSymlink = (() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adw-symlink-probe-'));
  try {
    fs.symlinkSync(GENERATE, path.join(dir, 'probe'));
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
})();

/**
 * Run the CLI through a symlink to generate.mjs, mirroring how npm exposes a `bin` entry on
 * Linux/macOS (a symlink in node_modules/.bin or the global bin dir, not a copy of the file).
 * Node resolves symlinks when computing import.meta.url for the entry module, so this is the
 * scenario that catches a `process.argv[1] === import.meta.url` main-module check that forgot
 * to realpath argv[1] first — that mismatch makes `main()` silently never run (exit 0, no output).
 */
export function runCliViaSymlink(args, { cwd } = {}) {
  const linkDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adw-bin-'));
  const link = path.join(linkDir, 'ai-dev-workflow');
  fs.symlinkSync(GENERATE, link);
  try {
    const res = spawnSync(process.execPath, [link, ...args], {
      cwd: cwd || process.cwd(),
      input: '',
      encoding: 'utf8',
    });
    if (res.error) throw res.error;
    return { status: res.status, stdout: res.stdout || '', stderr: res.stderr || '' };
  } finally {
    fs.rmSync(linkDir, { recursive: true, force: true });
  }
}

/** Create an empty throwaway project root. Returns { root, cleanup }. */
export function makeTmpRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adw-'));
  return { root, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/**
 * Create a throwaway project root seeded with an .adw/project.json.
 * `config` overrides MINIMAL_PROJECT (pass a full object). Returns { root, cleanup }.
 */
export function tmpProject(config = MINIMAL_PROJECT) {
  const { root, cleanup } = makeTmpRoot();
  fs.mkdirSync(path.join(root, '.adw'), { recursive: true });
  fs.writeFileSync(path.join(root, PROJECT_FILE), JSON.stringify(config, null, 2) + '\n');
  return { root, cleanup };
}
