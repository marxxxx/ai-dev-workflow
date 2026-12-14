// Version pins of the project-owned Dev Container files. `init` writes the adw Feature versions and
// the base image digest into .devcontainer/devcontainer.json; `upgrade` moves them to the pins of
// this package by plain string replacement, so comments, formatting and everything the user added
// stay byte for byte as they were. Never parses to rewrite.

import fs from 'node:fs';
import path from 'node:path';
import { DEVCONTAINER_COMPOSE, DEVCONTAINER_DIR, DEVCONTAINER_DOCKERFILE, DEVCONTAINER_FILE, PACKAGE_SPEC } from './constants.mjs';
import { loadFeaturesConfig } from './container.mjs';
import { parseJsonc } from './jsonc.mjs';

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const SEMVER = /^\d+\.\d+\.\d+$/;

/** `X.Y.Z` numeric compare: -1, 0 or 1. */
export function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

// --- JSONC scanning (positions only; the text is never re-serialized) ---

/** Index after whitespace and comments starting at `i`. */
function skipTrivia(text, i) {
  while (i < text.length) {
    if (/\s/.test(text[i])) i++;
    else if (text.startsWith('//', i)) { while (i < text.length && text[i] !== '\n') i++; }
    else if (text.startsWith('/*', i)) { const e = text.indexOf('*/', i + 2); i = e < 0 ? text.length : e + 2; }
    else break;
  }
  return i;
}

/** Index just after the string literal that starts at `i`. */
function stringEnd(text, i) {
  for (i++; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '"') return i + 1;
  }
  return text.length;
}

/** Index of the `{` of the options object of `featureKey`, or -1. */
function featureObjectStart(text, featureKey) {
  let i = 0;
  while (i < text.length) {
    const j = skipTrivia(text, i);
    if (j !== i) { i = j; continue; }
    if (text[i] === '"') {
      const end = stringEnd(text, i);
      if (text.slice(i + 1, end - 1) === featureKey) {
        const colon = skipTrivia(text, end);
        if (text[colon] === ':') {
          const brace = skipTrivia(text, colon + 1);
          if (text[brace] === '{') return brace;
        }
      }
      i = end;
    } else i++;
  }
  return -1;
}

/** `{ start, end, closeAt }` of the string value of top-level `option` in the object at `open`; null when absent. */
function scanObject(text, open, option) {
  let depth = 0;
  let found = null;
  let i = open;
  while (i < text.length) {
    const j = skipTrivia(text, i);
    if (j !== i) { i = j; continue; }
    const c = text[i];
    if (c === '"') {
      const end = stringEnd(text, i);
      if (depth === 1 && !found && text.slice(i + 1, end - 1) === option) {
        const colon = skipTrivia(text, end);
        if (text[colon] === ':') {
          const v = skipTrivia(text, colon + 1);
          found = { start: v, end: text[v] === '"' ? stringEnd(text, v) : v };
        }
      }
      i = end;
    } else {
      if (c === '{' || c === '[') depth++;
      else if (c === '}' || c === ']') { depth--; if (depth === 0) return { found, closeAt: i }; }
      i++;
    }
  }
  return { found, closeAt: text.length };
}

/** The current string value of `option` in the options object of `featureKey`, or null. */
export function findFeatureOption(text, featureKey, option) {
  const open = featureObjectStart(text, featureKey);
  if (open < 0) return null;
  const { found } = scanObject(text, open, option);
  if (!found || found.end === found.start) return null;
  return JSON.parse(text.slice(found.start, found.end));
}

/** Set string option `option` of `featureKey` textually; comments and every other byte stay. */
export function setFeatureOption(text, featureKey, option, value) {
  const open = featureObjectStart(text, featureKey);
  if (open < 0) throw new Error(`Feature ${featureKey} not found as a key with an options object`);
  const { found, closeAt } = scanObject(text, open, option);
  const entry = `${JSON.stringify(option)}: ${JSON.stringify(value)}`;
  if (found) {
    if (found.end === found.start) throw new Error(`option ${option} of ${featureKey} is not a string`);
    return text.slice(0, found.start) + JSON.stringify(value) + text.slice(found.end);
  }
  if (/^\{\s*$/.test(text.slice(open, closeAt))) return `${text.slice(0, open)}{ ${entry} ${text.slice(closeAt)}`;
  return `${text.slice(0, open + 1)}${entry}, ${text.slice(open + 1)}`;
}

/**
 * Move the adw Feature versions (only forward), the base digest (only in `pinned` mode) and older
 * explicit harness `version` options in `text`. Ids that `features.features` does not know stay as
 * they are. Returns the new text and the pins that actually changed.
 */
export function bumpPins(text, features, { mode = 'latest' } = {}) {
  const changes = [];
  const reg = escapeRe(features.registry ?? 'ghcr.io/marxxxx/ai-dev-workflow');
  const note = (from, to) => { if (from !== to) changes.push({ from, to }); };
  let out = text.replace(new RegExp(`${reg}/([a-z0-9][a-z0-9-]*):(\\d+\\.\\d+\\.\\d+)`, 'g'), (m, id, version) => {
    const wanted = features.features?.[id];
    if (!wanted || compareVersions(version, wanted) >= 0) return m;
    note(`${id}:${version}`, `${id}:${wanted}`);
    return m.replace(/:\d+\.\d+\.\d+$/, `:${wanted}`);
  });
  if (mode === 'pinned') {
    const shortBase = (ref) => ref.slice(ref.indexOf('base@'), ref.indexOf('base@') + 'base@sha256:'.length + 12);
    out = out.replace(new RegExp(`${reg}/base@sha256:[0-9a-f]{64}`, 'g'), (m) => {
      note(shortBase(m), shortBase(features.base));
      return features.base;
    });
  }
  for (const [id, { version: wanted } = {}] of Object.entries(features.harnesses ?? {})) {
    if (!SEMVER.test(wanted ?? '')) continue;
    const keys = new Set([...out.matchAll(new RegExp(`"(${reg}/${escapeRe(id)}:[^"]+)"\\s*:`, 'g'))].map((m) => m[1]));
    for (const key of keys) {
      const current = findFeatureOption(out, key, 'version');
      if (current === null || !SEMVER.test(current) || compareVersions(current, wanted) >= 0) continue;
      out = setFeatureOption(out, key, 'version', wanted);
      note(`${id} version ${current}`, `${id} version ${wanted}`);
    }
  }
  return { text: out, changes };
}

/** `{ files, problem }`: project-relative files that may carry pins, and why devcontainer.json could not be read. */
export function pinFiles(projectRoot) {
  const files = [DEVCONTAINER_FILE, DEVCONTAINER_COMPOSE, DEVCONTAINER_DOCKERFILE];
  let problem = null;
  const file = path.join(projectRoot, DEVCONTAINER_FILE);
  if (fs.existsSync(file)) {
    try {
      const dockerfile = parseJsonc(fs.readFileSync(file, 'utf8'), DEVCONTAINER_FILE)?.build?.dockerfile;
      if (typeof dockerfile === 'string' && dockerfile) {
        const abs = path.resolve(projectRoot, DEVCONTAINER_DIR, dockerfile);
        const rel = path.relative(projectRoot, abs);
        if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) files.push(rel.split(path.sep).join('/'));
      }
    } catch (err) {
      problem = err.message;
    }
  }
  return { files: [...new Set(files)], problem };
}

/** Bump the pins of every existing pin file; `dryRun` only reports. Returns `[{ file, changes }]`. */
export function bumpProjectPins(projectRoot, { dryRun = false, features = loadFeaturesConfig(), mode = 'latest' } = {}) {
  const result = [];
  for (const rel of pinFiles(projectRoot).files) {
    const abs = path.join(projectRoot, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
    const text = fs.readFileSync(abs, 'utf8');
    const { text: next, changes } = bumpPins(text, features, { mode });
    if (!changes.length) continue;
    if (!dryRun) fs.writeFileSync(abs, next);
    result.push({ file: rel, changes });
  }
  return result;
}

/** One line per pin file that carries older pins, plus a note when devcontainer.json does not parse. */
export function pinWarnings(projectRoot, { features = loadFeaturesConfig(), mode = 'latest' } = {}) {
  const warnings = [];
  const { problem } = pinFiles(projectRoot);
  if (problem) warnings.push(`${DEVCONTAINER_FILE} could not be read (${problem}); fix it, then adw can check its pins.`);
  for (const { file } of bumpProjectPins(projectRoot, { dryRun: true, features, mode })) {
    warnings.push(`${file} pins older adw Features, base image or harness versions; run npx ${PACKAGE_SPEC} upgrade`);
  }
  return warnings;
}
