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

/**
 * Replace the adw Feature versions and the base digest in `text`. Ids that `features.features`
 * does not know stay as they are. Returns the new text and the pins that actually changed.
 */
export function bumpPins(text, features) {
  const changes = [];
  const reg = escapeRe(features.registry ?? 'ghcr.io/marxxxx/ai-dev-workflow');
  const note = (from, to) => { if (from !== to) changes.push({ from, to }); };
  let out = text.replace(new RegExp(`${reg}/([a-z0-9][a-z0-9-]*):(\\d+\\.\\d+\\.\\d+)`, 'g'), (m, id, version) => {
    const wanted = features.features?.[id];
    if (!wanted) return m;
    note(`${id}:${version}`, `${id}:${wanted}`);
    return m.replace(/:\d+\.\d+\.\d+$/, `:${wanted}`);
  });
  const shortBase = (ref) => ref.slice(ref.indexOf('base@'), ref.indexOf('base@') + 'base@sha256:'.length + 12);
  out = out.replace(new RegExp(`${reg}/base@sha256:[0-9a-f]{64}`, 'g'), (m) => {
    note(shortBase(m), shortBase(features.base));
    return features.base;
  });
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
export function bumpProjectPins(projectRoot, { dryRun = false, features = loadFeaturesConfig() } = {}) {
  const result = [];
  for (const rel of pinFiles(projectRoot).files) {
    const abs = path.join(projectRoot, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
    const text = fs.readFileSync(abs, 'utf8');
    const { text: next, changes } = bumpPins(text, features);
    if (!changes.length) continue;
    if (!dryRun) fs.writeFileSync(abs, next);
    result.push({ file: rel, changes });
  }
  return result;
}

/** One line per pin file that carries older pins, plus a note when devcontainer.json does not parse. */
export function pinWarnings(projectRoot, { features = loadFeaturesConfig() } = {}) {
  const warnings = [];
  const { problem } = pinFiles(projectRoot);
  if (problem) warnings.push(`${DEVCONTAINER_FILE} could not be read (${problem}); fix it, then adw can check its pins.`);
  for (const { file } of bumpProjectPins(projectRoot, { dryRun: true, features })) {
    warnings.push(`${file} pins older adw Features or base image; run npx ${PACKAGE_SPEC} upgrade`);
  }
  return warnings;
}
