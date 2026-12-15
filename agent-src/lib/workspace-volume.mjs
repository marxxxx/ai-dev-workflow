// The `upgrade` step that moves a project already on a Dev Container to the workspace volume: /workspace in
// the named volume adw-workspace-${devcontainerId}, the host's .git mounted read-only and the outbox the
// container pushes to. It edits the project-owned .devcontainer/devcontainer.json (and compose.yml in compose
// mode) textually, like pins.mjs: comments, formatting and everything the user added stay. Idempotent.

import fs from 'node:fs';
import path from 'node:path';
import {
  DEVCONTAINER_COMPOSE, DEVCONTAINER_FILE, HOST_GIT_MOUNT, HOST_GIT_TARGET, HOST_REMOTE, OLD_WORKSPACE_MOUNT, OUTBOX_DIR,
  OUTBOX_MOUNT, OUTBOX_TARGET, README_FILE, SRC_DIR, WORKSPACE_TARGET, WORKSPACE_VOLUME_MOUNT,
} from './constants.mjs';
import { DEVCONTAINER_IGNORES, ensureLine } from './container.mjs';
import { arrayElements, parseJsonc, sameLineComments, skipTrivia, stringEnd, topLevelValue, valueEnd } from './jsonc.mjs';
import { ensureHostRemote, ensureOutbox } from '../container/launch.mjs';

const MASK_PREFIX = 'adw-nm-${devcontainerId}-';
// The mounts adw needs, by target: the workspace volume first, then the host .git and the outbox.
const ADW_MOUNTS = [[WORKSPACE_TARGET, WORKSPACE_VOLUME_MOUNT], [HOST_GIT_TARGET, HOST_GIT_MOUNT], [OUTBOX_TARGET, OUTBOX_MOUNT]];
const listed = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const OUTBOX_IGNORES = DEVCONTAINER_IGNORES.filter((line) => line.replace(/^!/, '').startsWith(`${OUTBOX_DIR}/`));

export const COMMIT_NOTE = 'Commit your host work before the next ./adw.sh: the container is recreated and /workspace is cloned from your committed state.';
/** The note for a mount the upgrade keeps below /workspace: Docker creates its folder in the workspace clone. */
export const nestedMountNote = (target) => `${target} stays mounted below /workspace, so it shows up as a folder in the workspace clone; git-ignore it if it is not already.`;

export const VOLUMES_NOTE = 'The old node_modules volumes are no longer used: docker volume rm $(docker volume ls -q --filter name=adw-nm-)';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** `source=…,target=…` mount string → its fields (also the short names src, dst, destination). */
function mountFields(spec) {
  const fields = {};
  for (const part of spec.split(',')) {
    const eq = part.indexOf('=');
    if (eq > 0) fields[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
  }
  return { source: fields.source ?? fields.src, target: fields.target ?? fields.destination ?? fields.dst };
}

/** `{ source, target }` of a mounts element (string or object form), or null when it is neither. */
function mountOf(elementText) {
  let m;
  try { m = parseJsonc(elementText, 'mount'); } catch { return null; }
  if (typeof m === 'string') return mountFields(m);
  return m && typeof m === 'object' ? { source: m.source, target: m.target } : null;
}

/** The leading whitespace of the line that holds index `i`, and whether only whitespace precedes `i` on it. */
function lineIndent(text, i) {
  const lineStart = text.lastIndexOf('\n', i - 1) + 1;
  const before = text.slice(lineStart, i);
  return { indent: /^[ \t]*/.exec(before)[0], alone: /^[ \t]*$/.test(before) };
}

/** `{ end, indent }` of the last member of the top-level object (end of its value) and the members' indentation. */
function lastMember(text) {
  const open = skipTrivia(text, 0);
  let i = skipTrivia(text, open + 1);
  let last = null;
  let indent = null;
  while (text[i] === '"') {
    if (indent === null) { const l = lineIndent(text, i); indent = l.alone ? l.indent : null; }
    const colon = skipTrivia(text, stringEnd(text, i));
    if (text[colon] !== ':') break;
    last = valueEnd(text, skipTrivia(text, colon + 1));
    i = skipTrivia(text, last);
    if (text[i] !== ',') break;
    i = skipTrivia(text, i + 1);
  }
  return { open, end: last, indent: indent ?? '  ' };
}

/**
 * An array of `items` (`{ text, trailing }`) laid out one per line, each followed by its comma and then its
 * trailing comments; `tail` is a comment kept before the `]`.
 */
function arrayText(items, { indent, closeIndent, tail = '', eol }) {
  const lines = items.map(({ text, trailing }, i) => `${indent}${text}${i < items.length - 1 ? ',' : ''}${trailing.length ? ` ${trailing.join(' ')}` : ''}`);
  if (tail) lines.push(`${indent}${tail}`);
  return lines.length ? `[${eol}${lines.join(eol)}${eol}${closeIndent}]` : '[]';
}

/**
 * Move devcontainer.json `text` to the workspace volume: adw's old bind `workspaceMount` (or the volume 0.46.0 put there
 * before its release) becomes "", the `adw-nm-${devcontainerId}-*` node_modules masks go, and the volume, the host .git
 * and the outbox mounts are added to "mounts", where the Dev Container CLI resolves ${devcontainerId}. A file with
 * a customized or missing `workspaceMount` stays as it is (its workspace is still a bind mount that needs the
 * masks) and is reported in `manual`; compose mode only loses its masks.
 */
export function migrateDevcontainerText(text) {
  const changes = [];
  const manual = [];
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  let out = text;
  let wantsMounts = false;
  if (!topLevelValue(out, 'dockerComposeFile')) {
    const span = topLevelValue(out, 'workspaceMount');
    let value;
    try { value = span ? JSON.parse(out.slice(span.start, span.end)) : undefined; } catch { value = out.slice(span.start, span.end); }
    if (value === OLD_WORKSPACE_MOUNT || value === WORKSPACE_VOLUME_MOUNT) {
      out = `${out.slice(0, span.start)}""${out.slice(span.end)}`;
      changes.push(value === OLD_WORKSPACE_MOUNT
        ? 'workspaceMount: the bind mount of the project folder → the volume adw-workspace-${devcontainerId} (in "mounts")'
        : 'workspaceMount: the volume adw-workspace-${devcontainerId} moves to "mounts", where the Dev Container CLI resolves ${devcontainerId}');
      wantsMounts = true;
    } else if (value === '') {
      wantsMounts = true;
    } else {
      const what = value === undefined ? 'has no workspaceMount' : `has a customized workspaceMount (${typeof value === 'string' ? value : JSON.stringify(value)})`;
      return {
        text, changes: [], manual: [`${DEVCONTAINER_FILE} ${what}, so the file was left as is. To keep /workspace in a volume, change it by hand: `
          + `set "workspaceMount": "" and add the mounts ${listed(ADW_MOUNTS.map(([, m]) => JSON.stringify(m)))}; `
          + `then the ${MASK_PREFIX}* node_modules volumes in "mounts" can go.`],
      };
    }
  }

  const span = topLevelValue(out, 'mounts');
  if (span && out[span.start] !== '[') return { text: out, changes, manual };
  const elements = span ? arrayElements(out, span.start).map((e) => ({ ...e, text: out.slice(e.start, e.end) })) : [];
  const mounts = elements.map((e) => mountOf(e.text));
  const kept = elements.filter((e, i) => !(typeof mounts[i]?.source === 'string' && mounts[i].source.startsWith(MASK_PREFIX)));
  const removed = elements.length - kept.length;
  const missing = wantsMounts ? ADW_MOUNTS.filter(([target]) => !mounts.some((m) => m?.target === target)) : [];
  if (!removed && !missing.length) return { text: out, changes, manual };
  if (removed) changes.push(`removed ${plural(removed, 'node_modules volume')} (${MASK_PREFIX}*)`);
  if (missing.length) changes.push(`added the mount${missing.length === 1 ? '' : 's'} ${listed(missing.map(([t]) => t))}`);
  const added = (list) => list.map(([, m]) => ({ text: JSON.stringify(m), trailing: [] }));
  const items = [...added(missing.filter(([t]) => t === WORKSPACE_TARGET)), ...kept, ...added(missing.filter(([t]) => t !== WORKSPACE_TARGET))];

  if (!span) {
    const { end, indent } = lastMember(out);
    if (end === null) return { text, changes: [], manual: [...manual, `${DEVCONTAINER_FILE}: no top-level object found; add the mounts by hand.`] };
    // After the last member's comma and the comments on its line, so they stay with it.
    const sep = skipTrivia(out, end);
    const comma = out[sep] === ',' && !out.slice(end, sep).includes('\n');
    const at = sameLineComments(out, comma ? sep + 1 : end);
    const member = `${eol}${indent}"mounts": ${arrayText(items, { indent: `${indent}  `, closeIndent: indent, eol })}`;
    const next = comma ? `${out.slice(0, at)}${member},` : `${out.slice(0, end)},${out.slice(end, at)}${member}`;
    return { text: next + out.slice(at), changes, manual };
  }
  const close = valueEnd(out, span.start) - 1;
  const keyIndent = lineIndent(out, span.start).indent;
  const first = elements.length ? lineIndent(out, elements[0].start) : { alone: false };
  const indent = first.alone ? first.indent : `${keyIndent}  `;
  const tail = out.slice(elements.length ? elements.at(-1).trailEnd : span.start + 1, close).trim();
  return { text: out.slice(0, span.start) + arrayText(items, { indent, closeIndent: keyIndent, tail, eol }) + out.slice(close + 1), changes, manual };
}

// ---- compose.yml (the shapes composeShape in devcontainer-migrate.mjs writes) ----

const OLD_WORKSPACE_VOLUME = /^\.\.:\/workspace(?::cached)?$/;
const NEW_WORKSPACE_VOLUME = 'workspace:/workspace';
const COMPOSE_GIT = [[HOST_GIT_TARGET, `../.git:${HOST_GIT_TARGET}:ro`], [OUTBOX_TARGET, `../${OUTBOX_DIR}:${OUTBOX_TARGET}`]];
const DEPS_MASK = /^(deps-[^:\s]+):\/workspace\//;
// The top-level volumes key composeShape writes: a block (maybe empty, `{}`), a comment allowed after it.
const TOP_VOLUMES = /^volumes:\s*(\{\s*\})?\s*(#.*)?$/;

/** The mount targets below /workspace/ in a devcontainer.json or compose.yml `text` (`rel` tells which). */
function nestedTargets(rel, text) {
  const targets = rel === DEVCONTAINER_FILE
    ? [parseJsonc(text, rel).mounts].flat().filter(Boolean).map((m) => (typeof m === 'string' ? mountFields(m) : m)?.target)
    : composeVolumeTargets(text);
  return targets.filter((t) => typeof t === 'string' && t.startsWith('/workspace/'));
}

/** The targets of the compose.yml `text` volumes lists: short syntax (`src:/target`) and long syntax (`target:`). */
function composeVolumeTargets(text) {
  const targets = [];
  let volumes = null; // indentation of the current `volumes:` key, while inside its list
  for (const line of text.split(/\r?\n/)) {
    if (isBlank(line)) continue;
    if (volumes !== null && indentOf(line) <= volumes && !line.startsWith(`${' '.repeat(volumes)}- `)) volumes = null;
    if (/^\s*volumes:\s*(#.*)?$/.test(line)) { volumes = indentOf(line); continue; }
    if (volumes === null) continue;
    const item = listItem(line);
    const target = item && !/^[\w-]+: /.test(item.value) ? item.value.split(':')[1] : /^\s*(?:- )?target:\s*["']?([^"'\s#]+)/.exec(line)?.[1];
    if (target) targets.push(target);
  }
  return targets;
}

/** A YAML list item line → `{ indent, value, quoted }`, or null. */
function listItem(line) {
  const m = /^(\s*)- (.*?)\s*$/.exec(line);
  if (!m) return null;
  const raw = m[2];
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length > 1) {
    try { return { indent: m[1], value: JSON.parse(raw), quoted: true }; } catch { return null; }
  }
  if (raw.startsWith("'") && raw.endsWith("'") && raw.length > 1) return { indent: m[1], value: raw.slice(1, -1), quoted: true };
  return { indent: m[1], value: raw, quoted: false };
}

const indentOf = (line) => /^\s*/.exec(line)[0].length;
const isBlank = (line) => /^\s*(#.*)?$/.test(line);

/**
 * Move a compose.yml `text` to the workspace volume: the `..:/workspace:cached` line becomes the volume
 * `workspace`, the `deps-*` node_modules masks and their top-level declarations go, and the host .git and outbox
 * lines and `workspace: {}` are added. A file without either workspace line is reported in `manual`, not touched.
 */
export function migrateComposeText(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(eol);
  const changes = [];
  const anchor = lines.findIndex((l) => { const it = listItem(l); return it && (OLD_WORKSPACE_VOLUME.test(it.value) || it.value === NEW_WORKSPACE_VOLUME); });
  if (anchor < 0) {
    return {
      text, changes, manual: [`${DEVCONTAINER_COMPOSE}: no "..:/workspace:cached" volume line found, so it was left alone. To keep /workspace in a volume, `
        + `mount "${NEW_WORKSPACE_VOLUME}" in the dev service, add "${COMPOSE_GIT[0][1]}" and "${COMPOSE_GIT[1][1]}" to its volumes and declare "workspace: {}" under the top-level volumes.`],
    };
  }
  const tops = lines.filter((l) => /^volumes:/.test(l));
  if (tops.length > 1 || (tops.length && !TOP_VOLUMES.test(tops[0]))) {
    return {
      text, changes, manual: [`${DEVCONTAINER_COMPOSE}: the top-level volumes are not a plain block (${tops[0]}), so the file was left alone. To keep /workspace in a volume, `
        + `replace "..:/workspace:cached" with "${NEW_WORKSPACE_VOLUME}", add "${COMPOSE_GIT[0][1]}" and "${COMPOSE_GIT[1][1]}" to the dev service volumes, `
        + 'declare "workspace: {}" under the top-level volumes, then drop the deps-* node_modules volumes and their declarations.'],
    };
  }
  const { indent, quoted } = listItem(lines[anchor]);
  const item = (value) => `${indent}- ${quoted ? JSON.stringify(value) : value}`;
  const inList = (l) => isBlank(l) || l.startsWith(`${indent}- `) || indentOf(l) > indent.length;
  let first = anchor;
  while (first > 0 && inList(lines[first - 1])) first -= 1;
  let last = anchor;
  while (last + 1 < lines.length && inList(lines[last + 1])) last += 1;

  const listValues = lines.slice(first, last + 1).map((l) => (l.startsWith(`${indent}- `) ? listItem(l)?.value : null));
  const removedNames = new Set();
  const list = [];
  for (let i = first; i <= last; i++) {
    const name = listValues[i - first] && DEPS_MASK.exec(listValues[i - first])?.[1];
    if (name) removedNames.add(name);
    else list.push(i === anchor ? item(NEW_WORKSPACE_VOLUME) : lines[i]);
  }
  if (lines[anchor] !== item(NEW_WORKSPACE_VOLUME)) changes.push('/workspace: the bind mount of the project folder → the volume workspace');
  const missing = COMPOSE_GIT.filter(([target]) => !listValues.some((v) => v?.split(':')[1] === target));
  const at = list.indexOf(item(NEW_WORKSPACE_VOLUME)) + 1;
  list.splice(at, 0, ...missing.map(([, v]) => item(v)));
  if (removedNames.size) changes.push(`removed ${plural(removedNames.size, 'node_modules volume')} (deps-*) and their declarations`);
  if (missing.length) changes.push(`added the mount${missing.length === 1 ? '' : 's'} ${missing.map(([t]) => t).join(' and ')}`);
  const result = [...lines.slice(0, first), ...list, ...lines.slice(last + 1)];

  // Top-level volumes: drop the removed declarations (with their nested lines), declare workspace.
  let top = result.findIndex((l) => TOP_VOLUMES.test(l));
  if (top < 0) {
    while (result.length && result.at(-1) === '') result.pop();
    result.push('volumes:', '');
    top = result.length - 2;
  }
  result[top] = result[top].replace(/\s*\{\s*\}/, '');
  let end = top + 1;
  while (end < result.length && (result[end] === '' || indentOf(result[end]) > 0)) end += 1;
  const block = result.slice(top + 1, end);
  const childIndent = block.find((l) => !isBlank(l)) ? ' '.repeat(indentOf(block.find((l) => !isBlank(l)))) : '  ';
  const keptBlock = [];
  let dropping = false;
  for (const l of block) {
    const key = l.startsWith(childIndent) && indentOf(l) === childIndent.length ? /^\s*([^\s:#]+):/.exec(l)?.[1] : null;
    if (key !== null && key !== undefined) dropping = removedNames.has(key);
    else if (l.trim() !== '' && indentOf(l) <= childIndent.length) dropping = false; // also a comment heading the next one
    if (!dropping || l === '') keptBlock.push(l);
  }
  const declared = keptBlock.some((l) => l.startsWith(`${childIndent}workspace:`) && indentOf(l) === childIndent.length);
  if (!declared) {
    let pos = keptBlock.length;
    while (pos > 0 && keptBlock[pos - 1] === '') pos -= 1;
    keptBlock.splice(pos, 0, `${childIndent}workspace: {}`);
    changes.push('declared the volume workspace');
  }
  const out = [...result.slice(0, top + 1), ...keptBlock, ...result.slice(end)].join(eol);
  return out === text ? { text, changes: [], manual: [] } : { text: out, changes, manual: [] };
}

// ---- .adw/README.md (written once by init, project-owned) ----

const TEMPLATE_README = path.join(SRC_DIR, 'container', 'README.md');
const README_URL = 'https://github.com/marxxxx/ai-dev-workflow/blob/main/agent-src/container/README.md';
const README_SECTION = 'Your code in the container';
// What section 6 ("Customize") said up to v0.45, line breaks free: keep the /workspace mount, one node_modules volume each.
const words = (s) => s.split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
const OLD_KEEP = new RegExp(`${words('Keep the `/workspace` mount, the `dev` user and the')}(\\s+)${words(
  '`ghcr.io/marxxxx/ai-dev-workflow/*` Features: the runtime depends on them.')}\\s+${words(
  'Each `node_modules` directory has its own named volume in `mounts`, so host and container installs never overwrite each other; add one for every new package directory.')}(\\s+)`);
const NEW_KEEP = 'Keep the `/workspace` volume, the two git mounts, the `dev` user and the$1`ghcr.io/marxxxx/ai-dev-workflow/*` Features: the runtime depends on them.$2';

/**
 * The template's text that belongs before its next heading: the paragraph before "## Your code in the
 * container", the section itself, and the title of the heading that follows it (without its number).
 */
function readmeSection() {
  const template = fs.readFileSync(TEMPLATE_README, 'utf8').replace(/\r\n/g, '\n');
  const heading = template.indexOf(`\n## ${README_SECTION}\n`);
  const start = template.lastIndexOf('\n\n', heading - 2) + 2;
  const next = template.indexOf('\n## ', heading + 1) + 1;
  const section = template.slice(start, next);
  if (heading < 0 || next < 1 || section.includes('@@')) throw new Error(`container README template: no plain "## ${README_SECTION}" section`);
  return { section, before: /^## (?:\d+\.\s+)?(.*)$/m.exec(template.slice(next))[1] };
}

/**
 * Bring an old `.adw/README.md` `text` to the workspace volume: add the "Your code in the container" section
 * (and the paragraph before it) before the login section, and drop the sentence on node_modules volumes from
 * "Customize". Text the user changed so that an anchor is gone is reported in `manual`. Idempotent.
 */
export function migrateReadmeText(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  let out = text.replace(/\r\n/g, '\n');
  const changes = [];
  const manual = [];
  if (!out.includes(`## ${README_SECTION}`)) {
    const { section, before } = readmeSection();
    const anchor = new RegExp(`^##\\s+(?:\\d+\\.\\s+)?${words(before)}\\s*$`, 'm').exec(out);
    if (anchor) {
      out = out.slice(0, anchor.index) + section + out.slice(anchor.index);
      changes.push(`added the section "${README_SECTION}"`);
    } else {
      manual.push(`${README_FILE}: no "${before}" heading found, so the section "${README_SECTION}" was not added; copy it from ${README_URL}.`);
    }
  }
  if (OLD_KEEP.test(out)) {
    out = out.replace(OLD_KEEP, NEW_KEEP);
    changes.push('Customize: the /workspace volume and the git mounts instead of one volume per node_modules directory');
  } else if (/named volume in\s+`mounts`|Keep the `\/workspace` mount,/.test(out)) {
    manual.push(`${README_FILE}: remove the sentence on one named volume per node_modules directory under "Customize"; /workspace is a volume now.`);
  }
  return changes.length ? { text: out.replace(/\n/g, eol), changes, manual } : { text, changes, manual };
}

/**
 * Move the project's Dev Container files to the workspace volume and, unless `dryRun`, create the outbox
 * (`.adw/outbox/.gitkeep`), git-ignore it and add the host remote `adw`; an existing `.adw/README.md` gets the
 * new section on the workspace. A project without devcontainer.json is left alone. Returns the files changed with what changed, the steps left to the user and the notes on
 * what to do before the next start.
 */
export function migrateWorkspaceVolume(projectRoot, { dryRun = false, spawn } = {}) {
  const files = [];
  const manual = [];
  const notes = [];
  if (!fs.existsSync(path.join(projectRoot, DEVCONTAINER_FILE))) return { files, manual, notes };
  let masksRemoved = false;
  let containerChanged = false;
  const nested = [];
  for (const [rel, migrate] of [[DEVCONTAINER_FILE, migrateDevcontainerText], [DEVCONTAINER_COMPOSE, migrateComposeText], [README_FILE, migrateReadmeText]]) {
    const abs = path.join(projectRoot, rel);
    if (!fs.existsSync(abs)) continue;
    const text = fs.readFileSync(abs, 'utf8');
    let result;
    try {
      result = migrate(text);
    } catch (err) {
      manual.push(`${rel} could not be updated for the workspace volume (${err.message}); fix it, then run upgrade again.`);
      continue;
    }
    manual.push(...result.manual);
    if (!result.changes.length) continue;
    if (!dryRun) fs.writeFileSync(abs, result.text);
    files.push({ file: rel, changes: result.changes });
    if (rel !== README_FILE) {
      containerChanged = true;
      nested.push(...nestedTargets(rel, result.text));
    }
    if (rel === DEVCONTAINER_FILE && result.changes.some((c) => c.includes('adw-nm-'))) masksRemoved = true;
  }
  if (containerChanged) notes.push(COMMIT_NOTE);
  if (masksRemoved) notes.push(VOLUMES_NOTE);
  notes.push(...nested.map(nestedMountNote));
  if (!dryRun) {
    if (ensureOutbox(projectRoot)) files.push({ file: `${OUTBOX_DIR}/.gitkeep`, changes: ['created'] });
    const ignored = OUTBOX_IGNORES.filter((line) => ensureLine(path.join(projectRoot, '.gitignore'), line));
    if (ignored.length) files.push({ file: '.gitignore', changes: ignored });
    const remote = ensureHostRemote(projectRoot, spawn ? { spawn } : {});
    const said = { added: `added the remote ${HOST_REMOTE} → ${OUTBOX_DIR}`, updated: `pointed the remote ${HOST_REMOTE} at this folder's ${OUTBOX_DIR} (the project moved)` }[remote];
    if (said) files.push({ file: '.git/config', changes: [said] });
  }
  return { files, manual, notes };
}
