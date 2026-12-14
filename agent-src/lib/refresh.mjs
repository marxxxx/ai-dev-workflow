// `refresh`: move a project's Dev Container to the newest state its update mode allows. In `latest` mode
// (.adw/project.json `container.updates`, the default) it looks up the newest adw Feature versions within
// their major (`devcontainer outdated`), the digest of the base image's `latest` tag and, for each harness
// Feature present, the newest release within the harness major the adw release pins that is at least
// `container.harnessMinAgeDays` old (`npm view`). Then it edits .devcontainer/devcontainer.json textually,
// once, after all lookups: a failed lookup names itself and leaves its pin. Nothing ever moves backwards,
// a new major is only reported. In `pinned` mode it looks nothing up.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DEVCONTAINER_FILE, PROJECT_FILE } from './constants.mjs';
import { readJson } from './config.mjs';
import { HARNESS_FEATURE, loadFeaturesConfig } from './container.mjs';
import { parseJsonc } from './jsonc.mjs';
import { compareVersions, findFeatureOption, setFeatureOption } from './pins.mjs';

const SEMVER = /^\d+\.\d+\.\d+$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const major = (version) => Number(version.split('.')[0]);

/** The project's update mode; a missing `container` key means `latest`, 2 days. */
export function readUpdateMode(project) {
  const { updates = 'latest', harnessMinAgeDays = 2 } = project?.container ?? {};
  if (updates !== 'latest' && updates !== 'pinned') {
    throw new Error(`${PROJECT_FILE}: container.updates must be "latest" or "pinned" (got "${updates}")`);
  }
  if (typeof harnessMinAgeDays !== 'number' || !Number.isFinite(harnessMinAgeDays) || harnessMinAgeDays < 0) {
    throw new Error(`${PROJECT_FILE}: container.harnessMinAgeDays must be a number ≥ 0`);
  }
  return { mode: updates, minAgeDays: harnessMinAgeDays };
}

/**
 * The highest `X.Y.Z` release of `major` (`time` of `npm view`) that is not above the `latest` dist-tag and
 * was published at least `minAgeDays` before `now`; `newerMajor` is the `latest` dist-tag when its major is higher.
 */
export function pickHarnessVersion({ time, distTags, major: wanted, minAgeDays, now }) {
  const latest = distTags?.latest;
  if (!SEMVER.test(latest ?? '')) return { version: null, newerMajor: null };
  const cutoff = now - minAgeDays * DAY_MS;
  let version = null;
  for (const [v, published] of Object.entries(time ?? {})) {
    if (!SEMVER.test(v) || major(v) !== wanted || compareVersions(v, latest) > 0) continue;
    if (!(Date.parse(published) <= cutoff)) continue;
    if (!version || compareVersions(v, version) > 0) version = v;
  }
  return { version, newerMajor: major(latest) > wanted ? latest : null };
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
 * Resolve the newest allowed state and write it into devcontainer.json once (`dryRun` only reports).
 * Returns display-ready lines: `changes` (pins moved), `problems` (failed lookups), `majors` (new majors).
 * Throws when .adw/project.json has an invalid `container` value or devcontainer.json is missing or unreadable.
 */
export function refresh(projectRoot, { dryRun = false, run = defaultRun, now = Date.now(), features = loadFeaturesConfig(), log = console.error } = {}) {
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
  let digest = null;
  try {
    digest = lookupJson(run, 'docker', ['buildx', 'imagetools', 'inspect', `${repo}:latest`, '--format', '{{json .Manifest}}'])?.digest;
    if (!DIGEST.test(digest ?? '')) throw new Error(`no digest in the manifest of ${repo}:latest`);
  } catch (err) {
    digest = null;
    result.problems.push(`base image: ${err.message}`);
  }

  const harnessPicks = [];
  for (const id of Object.values(HARNESS_FEATURE)) {
    const pin = features.harnesses?.[id];
    if (!pin || !SEMVER.test(pin.version ?? '') || !harnessKeys(before, id).length) continue;
    try {
      const view = lookupJson(run, 'npm', ['view', pin.package, 'time', 'dist-tags', '--json']);
      const picked = pickHarnessVersion({ time: view?.time, distTags: view?.['dist-tags'], major: major(pin.version), minAgeDays, now });
      if (picked.newerMajor) result.majors.push(`${id} ${picked.newerMajor} is out`);
      if (picked.version) harnessPicks.push({ id, release: pin.version, version: picked.version });
    } catch (err) {
      result.problems.push(`${pin.package}: ${err.message}`);
    }
  }

  // Every lookup is done: apply them to the text, then write once.
  let text = before;
  for (const { id, from, to } of featureChanges) {
    const ref = new RegExp(`${reg}/${escapeRe(id)}:${escapeRe(from)}(?![\\w.-])`, 'g');
    if (!ref.test(text)) continue;
    text = text.replace(ref, `${features.registry}/${id}:${to}`);
    result.changes.push(`${id} ${from} → ${to}`);
  }
  if (digest) {
    const old = new Set(text.match(new RegExp(`${reg}/base@sha256:[0-9a-f]{64}`, 'g')) ?? []);
    for (const ref of old) {
      const from = ref.slice(ref.indexOf('@') + 1);
      if (from === digest) continue;
      text = text.replaceAll(ref, `${repo}@${digest}`);
      result.changes.push(`base ${shortDigest(from)} → ${shortDigest(digest)}`);
    }
  }
  for (const { id, release, version } of harnessPicks) {
    for (const key of harnessKeys(text, id)) {
      const explicit = findFeatureOption(text, key, 'version');
      const current = explicit === null || explicit === 'pinned' ? release : explicit;
      if (!SEMVER.test(current) || compareVersions(version, current) <= 0) continue;
      try {
        text = setFeatureOption(text, key, 'version', version);
        result.changes.push(`${id} version ${current} → ${version}`);
      } catch (err) {
        result.problems.push(`${id}: ${err.message}`);
      }
    }
  }
  if (!dryRun && text !== before) fs.writeFileSync(file, text);
  return result;
}
