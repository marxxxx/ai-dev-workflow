// `refresh`: move a project's Dev Container to the newest state its update mode allows. In `latest` mode
// (.adw/project.json `container.updates`, the default) it looks up the newest adw Feature versions within
// their major (`devcontainer outdated`), the digest of the base image's `latest` tag (when a pin file carries
// the adw base image) and, for each harness Feature present, the newest release within the harness major the
// adw release pins that is at least `container.harnessMinAgeDays` old (`npm view`; PyPI's JSON API for a harness
// pinned with `registry: "pypi"`). Then it edits
// .devcontainer/devcontainer.json textually (the base digest also in every other pin file, e.g. a migrated
// compose.yml), each file once, after all lookups: a failed lookup names itself and leaves its pin. Nothing
// ever moves backwards, a new major is only reported. In `pinned` mode it looks nothing up.

import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { DEVCONTAINER_FILE, PROJECT_FILE } from './constants.mjs';
import { readJson } from './config.mjs';
import { HARNESS_FEATURE, loadFeaturesConfig } from './container.mjs';
import { parseJsonc } from './jsonc.mjs';
import { compareVersions, findFeatureOption, pinFiles, setFeatureOption } from './pins.mjs';

const SEMVER = /^\d+\.\d+\.\d+$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const major = (version) => Number(version.split('.')[0]);

/** The project's update mode; a missing `container` key means `latest`, 2 days. */
export function readUpdateMode(project) {
  const container = project?.container;
  if (container !== undefined && (container === null || typeof container !== 'object' || Array.isArray(container))) {
    throw new Error(`${PROJECT_FILE}: container must be an object`);
  }
  const { updates = 'latest', harnessMinAgeDays = 2 } = container ?? {};
  if (updates !== 'latest' && updates !== 'pinned') {
    throw new Error(`${PROJECT_FILE}: container.updates must be "latest" or "pinned" (got "${updates}")`);
  }
  if (typeof harnessMinAgeDays !== 'number' || !Number.isFinite(harnessMinAgeDays) || harnessMinAgeDays < 0) {
    throw new Error(`${PROJECT_FILE}: container.harnessMinAgeDays must be a number ≥ 0`);
  }
  return { mode: updates, minAgeDays: harnessMinAgeDays };
}

/**
 * The highest `X.Y.Z` release of `major` (`versions` of `npm view`; `time` also keeps unpublished ones) that is
 * not above the `latest` dist-tag and was published at least `minAgeDays` before `now`; `newerMajor` is the
 * `latest` dist-tag when its major is higher.
 */
export function pickHarnessVersion({ time, versions, distTags, major: wanted, minAgeDays, now }) {
  const latest = distTags?.latest;
  if (!SEMVER.test(latest ?? '')) return { version: null, newerMajor: null };
  const cutoff = now - minAgeDays * DAY_MS;
  const published = new Set([].concat(versions ?? []));
  let version = null;
  for (const [v, at] of Object.entries(time ?? {})) {
    if (!published.has(v) || !SEMVER.test(v) || major(v) !== wanted || compareVersions(v, latest) > 0) continue;
    if (!(Date.parse(at) <= cutoff)) continue;
    if (!version || compareVersions(v, version) > 0) version = v;
  }
  return { version, newerMajor: major(latest) > wanted ? latest : null };
}

/**
 * A PyPI project's JSON (`https://pypi.org/pypi/<name>/json`) in the shape `pickHarnessVersion` takes: the final
 * `X.Y.Z` releases that still have a file that is not yanked (pre-, post- and dev releases never count), each
 * timed by its first upload; `distTags.latest` is the newest of them. An answer without a `releases` object throws.
 */
export function pypiReleases(json) {
  const releases = json?.releases;
  if (!releases || typeof releases !== 'object' || Array.isArray(releases)) throw new Error('no releases in the PyPI answer');
  const time = {};
  const versions = [];
  for (const [version, files] of Object.entries(releases)) {
    const live = Array.isArray(files) ? files.filter((file) => file && !file.yanked) : [];
    if (!SEMVER.test(version) || !live.length) continue;
    versions.push(version);
    const uploads = live.map((file) => file.upload_time_iso_8601).filter((at) => !Number.isNaN(Date.parse(at ?? '')));
    if (uploads.length) time[version] = uploads.reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a));
  }
  versions.sort(compareVersions);
  return { time, versions, distTags: versions.length ? { latest: versions.at(-1) } : {} };
}

/** PyPI's JSON API (ADW_PYPI_URL replaces it, so tests never reach the index). */
const pypiUrl = (name) => `${(process.env.ADW_PYPI_URL || 'https://pypi.org/pypi').replace(/\/+$/, '')}/${encodeURIComponent(name)}/json`;

const FETCH_TIMEOUT_MS = 30_000;

// The GET of fetchJsonInNode, run as `node -e`: the body on stdout, a one-line reason on stderr and exit 2 on any failure
// (everything runs inside the catch, so no crash prints a stack instead). `--` keeps the URL from being read as a node option.
const FETCH_SCRIPT = [
  'const [url, ms] = process.argv.slice(1);',
  '(async () => {',
  "  const r = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(Number(ms)) });",
  '  const body = await r.text();',
  '  if (!r.ok) throw new Error(`HTTP ${r.status} from ${url}`);',
  '  process.stdout.write(body);',
  "})().catch((err) => { const why = err.message.startsWith('HTTP ') ? err.message : `cannot reach ${url} (${err.cause?.code || err.cause?.message || err.message})`;",
  '  process.stderr.write(why + "\\n"); process.exitCode = 2; });',
].join('\n');

/** Runs a command without a shell (process.execPath needs none, also on Windows); resolves `{ status, stdout, stderr }`. */
const execFileRun = (cmd, args, options) => new Promise((resolve) => {
  execFile(cmd, args, options, (err, stdout, stderr) => {
    const failure = err && typeof err.code !== 'number' ? (err.killed ? 'timed out' : err.message) : '';
    resolve({ status: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: stdout ?? '', stderr: stderr || failure });
  });
});

/**
 * GET a URL as JSON the way `npm view` reaches its registry: in a child `node` with NODE_USE_ENV_PROXY=1 (HTTP_PROXY,
 * HTTPS_PROXY and NO_PROXY apply to fetch) and --use-system-ca (the system CA store; NODE_EXTRA_CA_CERTS still adds to
 * it). An unreachable host, a non-2xx answer, a timeout or an answer that is not JSON throws its reason. `run` is
 * injectable for tests.
 */
export async function fetchJsonInNode(url, { run = execFileRun, timeoutMs = FETCH_TIMEOUT_MS } = {}) {
  const result = await run(process.execPath, ['--use-system-ca', '-e', FETCH_SCRIPT, '--', url, String(timeoutMs)], {
    env: { ...process.env, NODE_USE_ENV_PROXY: '1' }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs + 10_000, windowsHide: true,
  });
  if (result.status !== 0) throw new Error(reason(result));
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error(`unexpected answer from ${url} (not JSON)`);
  }
}

/**
 * Newer adw Feature versions from `devcontainer outdated --output-format json`: only refs of `registry` with
 * an exact `X.Y.Z` tag; a newer version in the same major is a change, one in a newer major is only reported.
 */
export function newerFeatureVersions(outdated, registry) {
  const changes = [];
  const majors = [];
  const ref = new RegExp(`^${escapeRe(registry)}/([a-z0-9][a-z0-9-]*):(\\d+\\.\\d+\\.\\d+)$`);
  for (const [key, info] of Object.entries(outdated?.features ?? {})) {
    const m = ref.exec(key);
    const latest = info?.latest;
    if (!m || !SEMVER.test(latest ?? '')) continue;
    const [, id, current] = m;
    if (compareVersions(latest, current) <= 0) continue;
    if (String(info.latestMajor ?? major(latest)) === String(major(current))) changes.push({ id, from: current, to: latest });
    else majors.push({ id, current, latest });
  }
  return { changes, majors };
}

const TOOL_ENV = { npx: 'ADW_NPX', docker: 'ADW_DOCKER', npm: 'ADW_NPM' };

/** cmd.exe splits at spaces and reads its metacharacters, so on Windows such arguments are quoted. */
const winQuote = (arg) => (/[\s"&|<>^()%!]/.test(arg) ? `"${arg.replace(/"/g, '""')}"` : arg);

/** Runs `npx`, `docker` or `npm` (ADW_NPX, ADW_DOCKER, ADW_NPM replace them); .cmd shims need a shell on Windows. */
function defaultRun(cmd, args) {
  const shell = process.platform === 'win32';
  const result = spawnSync(process.env[TOOL_ENV[cmd]] || cmd, shell ? args.map(winQuote) : args, {
    encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, shell,
  });
  if (result.error) return { status: 1, stdout: '', stderr: result.error.message };
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

/** The last line of a failed command's output: tools print the error after their progress. */
function reason({ status, stdout, stderr }) {
  const lines = (stderr || stdout || '').split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.at(-1) ?? `exit ${status}`;
}

/** A held-back major, with where it comes from: a later adw release adopts it. */
export const majorHint = (line) => `${line}; a later adw release adopts it (npx @strobl_dev/adw@latest upgrade)`;

/** Run a lookup and parse its JSON output; a failure throws its reason. */
function lookupJson(run, cmd, args) {
  const result = run(cmd, args);
  if (result.status !== 0) throw new Error(reason(result));
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error(`unexpected output of ${cmd} ${args.slice(0, 2).join(' ')} (not JSON)`);
  }
}

const shortDigest = (digest) => `${digest.slice(0, 'sha256:'.length + 12)}…`;

/**
 * Resolve the newest allowed state and write each changed pin file once (`dryRun` only reports). `run` runs the
 * npx/docker/npm lookups, `fetchJson` reads PyPI.
 * Returns display-ready lines: `changes` (pins moved), `problems` (failed lookups), `majors` (new majors).
 * Rejects when .adw/project.json has an invalid `container` value or devcontainer.json is missing or unreadable.
 */
export async function refresh(projectRoot, {
  dryRun = false, run = defaultRun, fetchJson = fetchJsonInNode, now = Date.now(), features = loadFeaturesConfig(), log = console.error,
} = {}) {
  const { mode, minAgeDays } = readUpdateMode(readJson(path.join(projectRoot, PROJECT_FILE), PROJECT_FILE, false));
  const result = { mode, changes: [], problems: [], majors: [] };
  if (mode === 'pinned') return result;

  const file = path.join(projectRoot, DEVCONTAINER_FILE);
  if (!fs.existsSync(file)) throw new Error(`${DEVCONTAINER_FILE} not found`);
  const before = fs.readFileSync(file, 'utf8');
  parseJsonc(before, DEVCONTAINER_FILE);
  const reg = escapeRe(features.registry);
  const harnessKeys = (text, id) => [...new Set([...text.matchAll(new RegExp(`"(${reg}/${escapeRe(id)}:[^"]+)"\\s*:`, 'g'))].map((m) => m[1]))];

  log('Looking up the newest adw Features, base image and harness versions…');
  let featureChanges = [];
  try {
    const outdated = lookupJson(run, 'npx', [
      '--yes', `@devcontainers/cli@${features.devcontainerCli}`, 'outdated',
      '--workspace-folder', projectRoot, '--output-format', 'json',
    ]);
    const found = newerFeatureVersions(outdated, features.registry);
    featureChanges = found.changes;
    for (const { id, latest } of found.majors) result.majors.push(`${id} ${latest} is out`);
  } catch (err) {
    result.problems.push(`devcontainer outdated: ${err.message}`);
  }

  const repo = features.base.slice(0, features.base.indexOf('@'));
  const baseRef = `${reg}/base@sha256:[0-9a-f]{64}`;
  // The base pin may live outside devcontainer.json (a migrated compose service, a Dockerfile): every pin file counts.
  const pinTexts = new Map([[DEVCONTAINER_FILE, before]]);
  for (const rel of pinFiles(projectRoot).files) {
    const abs = path.join(projectRoot, rel);
    if (!pinTexts.has(rel) && fs.existsSync(abs) && fs.statSync(abs).isFile()) pinTexts.set(rel, fs.readFileSync(abs, 'utf8'));
  }
  let digest = null;
  if ([...pinTexts.values()].some((text) => new RegExp(baseRef).test(text))) {
    try {
      digest = lookupJson(run, 'docker', ['buildx', 'imagetools', 'inspect', `${repo}:latest`, '--format', '{{json .Manifest}}'])?.digest;
      if (!DIGEST.test(digest ?? '')) throw new Error(`no digest in the manifest of ${repo}:latest`);
    } catch (err) {
      digest = null;
      result.problems.push(`base image: ${err.message}`);
    }
  }

  const harnessPicks = [];
  for (const id of Object.values(HARNESS_FEATURE)) {
    const pin = features.harnesses?.[id];
    if (!pin || !SEMVER.test(pin.version ?? '') || !harnessKeys(before, id).length) continue;
    try {
      let releases;
      if (pin.registry === 'pypi') {
        releases = pypiReleases(await fetchJson(pypiUrl(pin.package)));
      } else {
        const view = lookupJson(run, 'npm', ['view', pin.package, 'time', 'dist-tags', 'versions', '--json']);
        releases = { time: view?.time, versions: view?.versions, distTags: view?.['dist-tags'] };
      }
      const picked = pickHarnessVersion({ ...releases, major: major(pin.version), minAgeDays, now });
      if (picked.newerMajor) result.majors.push(`${id} ${picked.newerMajor} is out`);
      if (picked.version) harnessPicks.push({ id, release: pin.version, version: picked.version });
    } catch (err) {
      result.problems.push(`${pin.package}: ${err.message}`);
    }
  }

  // Every lookup is done: apply them to the texts, then write each changed file once.
  const dc = { before, text: before };
  for (const { id, from, to } of featureChanges) {
    const ref = new RegExp(`${reg}/${escapeRe(id)}:${escapeRe(from)}(?![\\w.-])`, 'g');
    if (!ref.test(dc.text)) continue;
    dc.text = dc.text.replace(ref, `${features.registry}/${id}:${to}`);
    result.changes.push(`${id} ${from} → ${to}`);
  }
  const files = new Map([[DEVCONTAINER_FILE, dc]]);
  if (digest) {
    const moved = new Set();
    for (const [rel, content] of pinTexts) {
      if (!files.has(rel)) files.set(rel, { before: content, text: content });
      const entry = files.get(rel);
      for (const ref of new Set(entry.text.match(new RegExp(baseRef, 'g')) ?? [])) {
        const from = ref.slice(ref.indexOf('@') + 1);
        if (from === digest) continue;
        entry.text = entry.text.replaceAll(ref, `${repo}@${digest}`);
        moved.add(from);
      }
    }
    for (const from of moved) result.changes.push(`base ${shortDigest(from)} → ${shortDigest(digest)}`);
  }
  for (const { id, release, version } of harnessPicks) {
    for (const key of harnessKeys(dc.text, id)) {
      const explicit = findFeatureOption(dc.text, key, 'version');
      const current = explicit === null || explicit === 'pinned' ? release : explicit;
      if (!SEMVER.test(current) || compareVersions(version, current) <= 0) continue;
      try {
        dc.text = setFeatureOption(dc.text, key, 'version', version);
        result.changes.push(`${id} version ${current} → ${version}`);
      } catch (err) {
        result.problems.push(`${id}: ${err.message}`);
      }
    }
  }
  if (!dryRun) {
    for (const [rel, { before: old, text }] of files) if (text !== old) fs.writeFileSync(path.join(projectRoot, rel), text);
  }
  return result;
}
