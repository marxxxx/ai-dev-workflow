// The `upgrade` step that moves a project already on a Dev Container to the volumes every tool shares: /workspace in the
// named volume adw-workspace-<project>, the host's .git mounted read-only, the outbox the container pushes to, and the
// Features' volumes (logins, caches) under fixed names; only the Docker volume of docker-in-docker goes back to one per
// container. It edits the project-owned .devcontainer/devcontainer.json (and
// compose.yml in compose mode) textually, like pins.mjs: comments, formatting and everything the user added stay. Idempotent.

import fs from 'node:fs';
import path from 'node:path';
import {
  DEVCONTAINER_COMPOSE, DEVCONTAINER_FILE, FEATURE_VOLUMES, HOST_GIT_TARGET, HOST_REMOTE, OLD_WORKSPACE_MOUNT, OLD_WORKSPACE_VOLUME_MOUNT,
  OUTBOX_DIR, OUTBOX_TARGET, PROJECT_FILE, README_FILE, SRC_DIR, WORKSPACE_TARGET, adwMounts, workspaceVolumeMount,
} from './constants.mjs';
import { readJson } from './config.mjs';
import { DEVCONTAINER_IGNORES, ensureLine, loadFeaturesConfig } from './container.mjs';
import { volumeSlug } from './identity.mjs';
import { cleanupNote, oldVolumeNames } from './old-volumes.mjs';
import { arrayElements, parseJsonc, sameLineComments, skipTrivia, stringEnd, topLevelValue, valueEnd } from './jsonc.mjs';
import { ensureHostRemote, ensureOutbox } from '../container/launch.mjs';

const DEVCONTAINER_ID = '${devcontainerId}';
const MASK_PREFIX = `adw-nm-${DEVCONTAINER_ID}-`;
const OLD_WORKSPACE_SOURCE = mountFields(OLD_WORKSPACE_VOLUME_MOUNT).source;
const STATE_TARGET = FEATURE_VOLUMES.find((v) => v.feature === 'toolstack').target;
const DOCKER_TARGET = '/var/lib/docker';
const DOCKER_PREFIX = 'adw-dind-';
// The workspaceMount values adw wrote, and how the change line calls each.
const OWN_WORKSPACE_MOUNTS = new Map([
  [OLD_WORKSPACE_MOUNT, 'the bind mount of the project folder'],
  [OLD_WORKSPACE_VOLUME_MOUNT, 'a volume of each tool'],
  ['', '""'],
]);
/** Whether two mount targets are one path, also written with a trailing slash. */
const sameTarget = (a, b) => typeof a === 'string' && path.posix.join(a, '/') === path.posix.join(b, '/');
/** Whether a workspaceMount is a volume at /workspace with a name every tool resolves alike. */
function isSharedVolume(value) {
  if (typeof value !== 'string' || value.includes(DEVCONTAINER_ID)) return false;
  const { type, source, target } = mountFields(value);
  return (type ?? 'volume') === 'volume' && Boolean(source) && sameTarget(target, WORKSPACE_TARGET);
}
const listed = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const OUTBOX_IGNORES = DEVCONTAINER_IGNORES.filter((line) => line.replace(/^!/, '').startsWith(`${OUTBOX_DIR}/`));

export const COMMIT_NOTE = 'Commit your host work before the next ./adw.sh: the container is recreated and /workspace is cloned from your committed state.';
export const UNPUSHED_NOTE = `Work in the container that you never pushed stays in the old volume. To get it: put the previous ${DEVCONTAINER_FILE} back, `
  + 'run ./adw.sh, run git push host <branch> in the container and git fetch adw on the host, then restore the new file.';
/** The note for a project whose shared Docker volume `name` the upgrade took out of devcontainer.json. */
/** The warning for a project whose own Docker volume `name` is one for all of its containers. */
export const fixedDockerNote = (name) => `${name} at ${DOCKER_TARGET} in ${DEVCONTAINER_FILE} is shared by every container of this project. Run only one of them at a time: two Docker daemons on it can corrupt it. `
  + 'Without that mount, each container gets Docker data of its own.';
export const dockerVolumeNote = (name) => `Docker in the container starts with other data after the next start: images are pulled again, and databases in it must be set up again. The old data stays in the volume ${name}. `
  + `To delete it for good, once every tool and every other checkout of this project uses the new devcontainer.json: docker volume rm ${name}`;
export const LOGIN_NOTE = 'The new container starts without the sessions and settings of your coding agents; they stay in the old volume. Log in once more '
  + '(coding agents and ticketing CLI). ./adw.sh, VS Code and JetBrains IDEs then share all of it.';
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
  return { type: fields.type, source: fields.source ?? fields.src, target: fields.target ?? fields.destination ?? fields.dst };
}

/** `{ type, source, target }` of a mounts element (string or object form), or null when it is neither. */
function mountOf(elementText) {
  let m;
  try { m = parseJsonc(elementText, 'mount'); } catch { return null; }
  if (typeof m === 'string') return mountFields(m);
  return m && typeof m === 'object' ? { type: m.type, source: m.source, target: m.target } : null;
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

/** The ids in FEATURE_VOLUMES whose Feature devcontainer.json `text` installs; `toolstack` always, the others need it. */
function volumeFeatures(text) {
  const { registry } = loadFeaturesConfig();
  const keys = Object.keys(parseJsonc(text, DEVCONTAINER_FILE).features ?? {});
  return FEATURE_VOLUMES.map((v) => v.feature)
    .filter((id) => id === 'toolstack' || keys.some((k) => k.startsWith(`${registry}/${id}:`) || k.startsWith(`${registry}/${id}@`)));
}

/** The top-level "mounts" list of devcontainer.json `text` (empty when there is none), or null when it is not a list. */
function mountList(text) {
  const span = topLevelValue(text, 'mounts');
  if (span && text[span.start] !== '[') return null;
  const elements = span ? arrayElements(text, span.start).map((e) => ({ ...e, text: text.slice(e.start, e.end) })) : [];
  return { span, elements, mounts: elements.map((e) => mountOf(e.text)) };
}

/** `text` with the mounts `stays` turns down gone from its mountList and the mount strings `missing` added. */
function editMounts(text, { span, elements }, stays, missing) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  // The comments above a removed mount are the user's: they go to the next mount, or to the end of the list.
  let above = '';
  const items = [];
  const add = (item) => { items.push({ ...item, text: above + item.text }); above = ''; };
  elements.forEach((e, i) => { if (stays[i]) add(e); else above += e.text.slice(0, skipTrivia(e.text, 0)); });
  for (const m of missing) add({ text: JSON.stringify(m), trailing: [] });
  return span ? replaceArray(text, span, elements, items, eol, above.trim()) : withMounts(text, items, eol);
}

/**
 * Take the Docker volume adw named after the project in v0.49 out of devcontainer.json `text`, so that each container has
 * the one of the Feature. The name may be an older one of the project: then the other adw volumes in the file have it too.
 * `dockerVolume` is the volume that went; `fixedDocker` a mount of the user's there that all containers share.
 */
function dropDockerVolume(text, volumeName) {
  const list = mountList(text);
  if (!list) return { text, dockerVolume: null, fixedDocker: null };
  const at = topLevelValue(text, 'workspaceMount');
  const sources = [...list.mounts.map((m) => m?.source), at ? mountOf(text.slice(at.start, at.end))?.source : undefined];
  const names = [volumeName, ...sources.map((s) => /^adw-(?:workspace|state|dotnet)-(.+)$/.exec(s ?? '')?.[1])].filter((n) => n && !n.includes(DEVCONTAINER_ID));
  const docker = list.mounts.filter((m) => sameTarget(m?.target, DOCKER_TARGET) && typeof m.source === 'string' && !m.source.includes(DEVCONTAINER_ID));
  const own = topLevelValue(text, 'dockerComposeFile') ? undefined
    : docker.find((m) => (m.type ?? 'volume') === 'volume' && names.some((n) => m.source === DOCKER_PREFIX + n));
  if (!own) return { text, dockerVolume: null, fixedDocker: docker[0]?.source ?? null };
  return { text: editMounts(text, list, list.mounts.map((m) => m !== own), []), dockerVolume: own.source, fixedDocker: null };
}

/**
 * Bring devcontainer.json `text` to the volumes of this version: the Docker volume (dropDockerVolume), then the shared ones
 * (moveToSharedVolumes). Returns what the latter does, with the changes of both.
 */
export function migrateDevcontainerText(text, { volumeName }) {
  const { text: next, dockerVolume, fixedDocker } = dropDockerVolume(text, volumeName);
  const result = moveToSharedVolumes(next, { volumeName });
  const changes = dockerVolume ? [`removed the Docker volume ${dockerVolume}: each container has its own now`, ...result.changes] : result.changes;
  return { ...result, changes, dockerVolume, fixedDocker };
}

/**
 * Move devcontainer.json `text` to the volumes named after the project (`volumeName`), which every tool shares: a
 * `workspaceMount` adw wrote (the bind up to v0.45, the empty one of v0.46 to v0.48) becomes the workspace volume, or the
 * user's own volume at /workspace in "mounts"; `adw-workspace-${devcontainerId}` and the `adw-nm-${devcontainerId}-*`
 * node_modules masks go; the host .git, outbox and Feature volume mounts are added where nothing is mounted yet. A
 * workspace volume with a fixed name stays, whatever the name. Any other `workspaceMount`, or a mount of /workspace that
 * cannot move there, leaves the file as it is and is reported in `manual`; compose mode only loses its masks.
 * For the notes: `reseed` when /workspace becomes adw's new volume, `hadVolume` when the container had a clone of its own,
 * `relogin` when the logins move to a new volume.
 */
function moveToSharedVolumes(text, { volumeName }) {
  const unchanged = (manual = []) => ({ text, changes: [], manual, reseed: false, hadVolume: false, relogin: false });
  const image = !topLevelValue(text, 'dockerComposeFile');
  const wanted = image ? adwMounts(volumeName, volumeFeatures(text)) : [];
  const report = (what) => unchanged([`${DEVCONTAINER_FILE} ${what}, so its workspace was left as is. To share the project's volumes between all tools, `
    + `change it by hand: set "workspaceMount": ${JSON.stringify(workspaceVolumeMount(volumeName))} and add the mounts ${listed(wanted.map((m) => JSON.stringify(m)))}; `
    + `then other mounts of ${WORKSPACE_TARGET} and the ${MASK_PREFIX}* node_modules volumes in "mounts" can go.`]);

  const list = mountList(text);
  if (!list) return image ? report('has "mounts" that are not a list') : unchanged();
  const { elements, mounts } = list;
  const isMask = (m) => typeof m?.source === 'string' && m.source.startsWith(MASK_PREFIX);
  const onWorkspace = (m) => image && sameTarget(m?.target, WORKSPACE_TARGET);
  const isOldVolume = (m) => onWorkspace(m) && m.source === OLD_WORKSPACE_SOURCE;

  const changes = [];
  let next; // the new workspaceMount, when it changes
  if (image) {
    const at = topLevelValue(text, 'workspaceMount');
    if (!at) return report('has no workspaceMount');
    let value;
    try { value = JSON.parse(text.slice(at.start, at.end)); } catch { value = text.slice(at.start, at.end); }
    if (OWN_WORKSPACE_MOUNTS.has(value)) {
      const own = mounts.findIndex((m) => onWorkspace(m) && !isOldVolume(m));
      const moved = own < 0 ? workspaceVolumeMount(volumeName) : parseJsonc(elements[own].text, 'mount');
      // A bind would look like the one adw wrote, and the next upgrade would replace it.
      if (!isSharedVolume(moved)) return report(`mounts ${WORKSPACE_TARGET} in "mounts" with something else than a named volume (${JSON.stringify(moved)})`);
      next = moved;
      changes.push(`workspaceMount: ${OWN_WORKSPACE_MOUNTS.get(value)} → ${own < 0 ? `the volume adw-workspace-${volumeName}, which every tool shares` : `your volume at ${WORKSPACE_TARGET} from "mounts"`}`);
    } else if (!isSharedVolume(value)) {
      return report(`has a customized workspaceMount (${typeof value === 'string' ? value : JSON.stringify(value)})`);
    }
  }

  const stays = mounts.map((m) => !isMask(m) && !isOldVolume(m) && !(next !== undefined && onWorkspace(m)));
  const missing = wanted.filter((w) => !mounts.some((m, i) => stays[i] && sameTarget(m?.target, mountFields(w).target)));
  const masks = mounts.filter(isMask).length;
  if (next === undefined && mounts.some(isOldVolume)) changes.push(`removed the volume ${OLD_WORKSPACE_SOURCE} from "mounts"`);
  if (masks) changes.push(`removed ${plural(masks, 'node_modules volume')} (${MASK_PREFIX}*)`);
  if (missing.length) changes.push(`added the mount${missing.length === 1 ? '' : 's'} ${listed(missing.map((m) => mountFields(m).target))}`);
  if (!changes.length) return unchanged();

  let out = text;
  if (missing.length || stays.includes(false)) out = editMounts(out, list, stays, missing);
  if (next !== undefined) {
    const at = topLevelValue(out, 'workspaceMount');
    out = `${out.slice(0, at.start)}${JSON.stringify(next)}${out.slice(at.end)}`;
  }
  return {
    text: out, changes, manual: [],
    reseed: next === workspaceVolumeMount(volumeName),
    hadVolume: mounts.some(isOldVolume),
    relogin: missing.some((m) => mountFields(m).target === STATE_TARGET),
  };
}

/** `text` with the top-level "mounts" array at `span` (its parsed `elements`) replaced by `items`; the comments `above` go before its closing comment. */
function replaceArray(text, span, elements, items, eol, above = '') {
  const close = valueEnd(text, span.start) - 1;
  const keyIndent = lineIndent(text, span.start).indent;
  const first = elements.length ? lineIndent(text, elements[0].start) : { alone: false };
  const indent = first.alone ? first.indent : `${keyIndent}  `;
  const end = text.slice(elements.length ? elements.at(-1).trailEnd : span.start + 1, close).trim();
  const tail = [above, end].filter(Boolean).join(`${eol}${indent}`);
  return text.slice(0, span.start) + arrayText(items, { indent, closeIndent: keyIndent, tail, eol }) + text.slice(close + 1);
}

/** `text` with a "mounts" array of `items` after the last top-level member (there is one: the workspaceMount). */
function withMounts(text, items, eol) {
  const { end, indent } = lastMember(text);
  // After the last member's comma and the comments on its line, so they stay with it.
  const sep = skipTrivia(text, end);
  const comma = text[sep] === ',' && !text.slice(end, sep).includes('\n');
  const at = sameLineComments(text, comma ? sep + 1 : end);
  const member = `${eol}${indent}"mounts": ${arrayText(items, { indent: `${indent}  `, closeIndent: indent, eol })}`;
  const next = comma ? `${text.slice(0, at)}${member},` : `${text.slice(0, end)},${text.slice(end, at)}${member}`;
  return next + text.slice(at);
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
// What "Your code in the container" said from v0.46 to v0.48.
const OLD_MOVED = new RegExp(words('A moved project folder gets a fresh volume (and a fresh clone).'));
export const README_MOVED = 'A moved project folder keeps its volume.';
// What "Several tools, checkouts and sessions" said in v0.49.
const OLD_DOCKER = new RegExp(words('With the docker-in-docker Feature, run only one of the two containers at a time: two Docker daemons on one volume can corrupt it.'));
export const README_DOCKER = 'With the docker-in-docker Feature, each container has Docker data of its own (images, databases). Do not run two JetBrains IDEs on this project at once: they may use the same Docker volume, which can corrupt it.';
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
 * "Customize", and correct the ones on moved project folders and on two containers with docker-in-docker (still right with `fixedDocker`). Text the user changed so that an anchor is gone is reported in `manual`. Idempotent.
 */
export function migrateReadmeText(text, { fixedDocker = null } = {}) {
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
  if (OLD_MOVED.test(out)) {
    out = out.replace(OLD_MOVED, README_MOVED);
    changes.push('a moved project folder keeps its volume');
  }
  if (!fixedDocker && OLD_DOCKER.test(out)) {
    out = out.replace(OLD_DOCKER, README_DOCKER);
    changes.push('each container has its own Docker data');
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
 * Move the project's Dev Container files to the shared volumes, named after the project, and, unless `dryRun`, create the outbox
 * (`.adw/outbox/.gitkeep`), git-ignore it and add the host remote `adw`; an existing `.adw/README.md` gets the
 * new section on the workspace. A project without devcontainer.json is left alone. Returns the files changed with what changed, the steps left to the user and the notes on
 * what to do before the next start.
 */
export function migrateWorkspaceVolume(projectRoot, { dryRun = false, spawn, dockerRun } = {}) {
  const files = [];
  const manual = [];
  const notes = [];
  if (!fs.existsSync(path.join(projectRoot, DEVCONTAINER_FILE))) return { files, manual, notes };
  let masksRemoved = false;
  let reseeds = false;
  let hadVolume = false;
  let relogin = false;
  let dockerVolume = null;
  let fixedDocker = null;
  const volumeName = volumeSlug(readJson(path.join(projectRoot, PROJECT_FILE), PROJECT_FILE, false)?.project?.name, path.basename(projectRoot));
  const nested = [];
  for (const [rel, migrate] of [[DEVCONTAINER_FILE, migrateDevcontainerText], [DEVCONTAINER_COMPOSE, migrateComposeText], [README_FILE, migrateReadmeText]]) {
    const abs = path.join(projectRoot, rel);
    if (!fs.existsSync(abs)) continue;
    const text = fs.readFileSync(abs, 'utf8');
    let result;
    try {
      result = migrate(text, { volumeName, fixedDocker });
    } catch (err) {
      manual.push(`${rel} could not be updated for the workspace volume (${err.message}); fix it, then run upgrade again.`);
      continue;
    }
    manual.push(...result.manual);
    if (result.fixedDocker) fixedDocker = result.fixedDocker;
    if (!result.changes.length) continue;
    if (!dryRun) fs.writeFileSync(abs, result.text);
    files.push({ file: rel, changes: result.changes });
    if (rel !== README_FILE) {
      // compose.yml changes only when its workspace becomes the volume; devcontainer.json says so in `reseed`
      // and only then a mount below /workspace shows up anew in the clone
      if (rel === DEVCONTAINER_COMPOSE || result.reseed) {
        reseeds = true;
        nested.push(...nestedTargets(rel, result.text));
      }
    }
    if (result.hadVolume) hadVolume = true;
    if (result.relogin) relogin = true;
    if (result.dockerVolume) dockerVolume = result.dockerVolume;
    if (rel === DEVCONTAINER_FILE && result.changes.some((c) => c.includes('adw-nm-'))) masksRemoved = true;
  }
  if (reseeds) notes.push(COMMIT_NOTE);
  if (reseeds && hadVolume) notes.push(UNPUSHED_NOTE);
  if (relogin) notes.push(LOGIN_NOTE);
  if (dockerVolume) notes.push(dockerVolumeNote(dockerVolume));
  if (fixedDocker) notes.push(fixedDockerNote(fixedDocker));
  if (masksRemoved) notes.push(VOLUMES_NOTE);
  notes.push(...nested.map(nestedMountNote));
  if (relogin || hadVolume) notes.push(cleanupNote(oldVolumeNames(projectRoot, { run: dockerRun })));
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
