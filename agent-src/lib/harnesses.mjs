// The supported harnesses in one table, and the project's selection. Leaf module: imports only Node builtins and jsonc.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { parseJsonc, sameLineComments, skipTrivia, stringEnd, topLevelValue, valueEnd } from './jsonc.mjs';

export const HARNESS_TABLE = {
  'claude-code': { platform: 'claude', feature: 'claude-code', skillsAgent: 'claude-code', showMe: '.claude/skills/show-me/SKILL.md' },
  codex: { platform: 'codex', feature: 'codex', skillsAgent: 'codex', showMe: '.agents/skills/show-me/SKILL.md' },
  opencode: { platform: 'opencode', feature: 'opencode', skillsAgent: 'opencode', showMe: '.agents/skills/show-me/SKILL.md' },
  // Reads the .agents/skills/ files Codex gets, so show-me installs through Codex's target.
  vibe: { platform: 'vibe', feature: 'mistral-vibe', skillsAgent: 'codex', showMe: '.agents/skills/show-me/SKILL.md' },
};
export const HARNESS_IDS = Object.keys(HARNESS_TABLE);
/** The selection of a project without `harnesses`; vibe is opt-in. */
export const DEFAULT_HARNESSES = ['claude-code', 'codex', 'opencode'];

export function harnessOfPlatform(platform) {
  const id = HARNESS_IDS.find((h) => HARNESS_TABLE[h].platform === platform);
  if (!id) throw new Error(`unknown platform "${platform}"`);
  return id;
}

/** `.adw/project.json` `harnesses`: a non-empty list of distinct known ids. */
export function validateHarnesses(value) {
  const ok = Array.isArray(value) && value.length > 0
    && value.every((h) => HARNESS_IDS.includes(h)) && new Set(value).size === value.length;
  if (!ok) {
    throw new Error(`.adw/project.json: "harnesses" must be a non-empty list of distinct ids from ${HARNESS_IDS.join(', ')} (got ${JSON.stringify(value)})`);
  }
  return value;
}

/** The harnesses a project uses; a missing key means DEFAULT_HARNESSES. */
export function selectedHarnesses(project) {
  return project && 'harnesses' in project ? validateHarnesses(project.harnesses) : [...DEFAULT_HARNESSES];
}

/** The harness whose adw Feature `key` (`<registry>/<feature>:<tag>`) installs, or undefined. */
function harnessOfFeatureKey(key, registry) {
  return HARNESS_IDS.find((id) => HARNESS_TABLE[id].feature && key.startsWith(`${registry}/${HARNESS_TABLE[id].feature}:`));
}

// Mirrors DEVCONTAINER_FILE in constants.mjs (which imports this module); a test keeps them equal.
const DEVCONTAINER = '.devcontainer/devcontainer.json';

/** Notes where devcontainer.json's harness Features and the selection disagree. No harness Feature at all: nothing to compare. */
export function harnessFeatureWarnings(projectRoot, selected, registry) {
  let keys;
  try {
    const config = parseJsonc(fs.readFileSync(path.join(projectRoot, DEVCONTAINER), 'utf8'), DEVCONTAINER);
    keys = Object.keys(config?.features ?? {});
  } catch {
    return []; // absent or unparseable: other commands report a broken file
  }
  const withFeature = HARNESS_IDS.filter((id) => HARNESS_TABLE[id].feature);
  const found = withFeature.filter((id) => keys.some((k) => harnessOfFeatureKey(k, registry) === id));
  if (!found.length) return [];
  const notes = [];
  for (const id of found.filter((h) => !selected.includes(h))) {
    notes.push(`Note: ${DEVCONTAINER} installs the ${HARNESS_TABLE[id].feature} Feature, but "harnesses" does not select ${id}; remove it from devcontainer.json.`);
  }
  for (const id of selected.filter((h) => withFeature.includes(h) && !found.includes(h))) {
    notes.push(`Note: "harnesses" selects ${id}, but ${DEVCONTAINER} lacks the ${HARNESS_TABLE[id].feature} Feature; add it, or remove ${id} from "harnesses".`);
  }
  return notes;
}

/** `[{ key, keyStart, valueEnd }]` of the members of the JSONC object whose `{` is at `open`. */
function objectMembers(text, open) {
  const members = [];
  let i = skipTrivia(text, open + 1);
  while (text[i] === '"') {
    const keyEnd = stringEnd(text, i);
    const colon = skipTrivia(text, keyEnd);
    if (text[colon] !== ':') break;
    const end = valueEnd(text, skipTrivia(text, colon + 1));
    members.push({ key: JSON.parse(text.slice(i, keyEnd)), keyStart: i, valueEnd: end });
    i = skipTrivia(text, end);
    if (text[i] !== ',') break;
    i = skipTrivia(text, i + 1);
  }
  return members;
}

const lineStartOf = (text, i) => text.lastIndexOf('\n', i - 1) + 1;
/** Whether only spaces and tabs precede `i` on its line. */
const startsLine = (text, i) => /^[ \t]*$/.test(text.slice(lineStartOf(text, i), i));
/** Index after the line break at `i`, or `i` when none is there. */
const afterBreak = (text, i) => (text.startsWith('\r\n', i) ? i + 2 : text[i] === '\n' ? i + 1 : i);
const skipBlanks = (text, i) => { while (text[i] === ' ' || text[i] === '\t') i++; return i; };

/** The members of the `features` object of `text` that install a harness, with that harness; null when there is no such object. */
function harnessMembers(text, registry) {
  const loc = topLevelValue(text, 'features');
  if (!loc || text[loc.start] !== '{') return null;
  const members = objectMembers(text, loc.start);
  return members.map((m, index) => ({ ...m, index, harness: harnessOfFeatureKey(m.key, registry) })).filter((m) => m.harness)
    .map((m) => ({ ...m, previous: members[m.index - 1] }));
}

/** `text` with the new members `entries` inserted after the member `anchor`. */
function insertAfter(text, anchor, entries, eol) {
  const lineMode = startsLine(text, anchor.keyStart);
  const indent = text.slice(lineStartOf(text, anchor.keyStart), anchor.keyStart);
  const sep = lineMode ? `${eol}${indent}` : ' ';
  const comma = skipTrivia(text, anchor.valueEnd);
  if (text[comma] === ',') {
    const at = lineMode ? sameLineComments(text, comma + 1) : comma + 1;
    return text.slice(0, at) + entries.map((e) => `${sep}${e},`).join('') + text.slice(at);
  }
  const at = lineMode ? sameLineComments(text, anchor.valueEnd) : anchor.valueEnd;
  return `${text.slice(0, anchor.valueEnd)},${text.slice(anchor.valueEnd, at)}${entries.map((e) => `${sep}${e}`).join(',')}${text.slice(at)}`;
}

/** `text` without the member `m`: its key through its value, its comma and the rest of its line (or the comma before it, when it is the last member). */
function removeMember(text, m) {
  const lineMode = startsLine(text, m.keyStart);
  const comma = skipTrivia(text, m.valueEnd);
  if (text[comma] === ',') {
    if (lineMode) {
      const end = sameLineComments(text, comma + 1);
      const next = afterBreak(text, end);
      if (next !== end) return text.slice(0, lineStartOf(text, m.keyStart)) + text.slice(next);
    }
    return text.slice(0, m.keyStart) + text.slice(skipBlanks(text, comma + 1));
  }
  if (!m.previous) return text.slice(0, m.keyStart) + text.slice(m.valueEnd);
  const before = skipTrivia(text, m.previous.valueEnd); // the comma between the two members
  const from = lineMode ? lineStartOf(text, m.keyStart) - (text[lineStartOf(text, m.keyStart) - 2] === '\r' ? 2 : 1) : before + 1;
  const to = lineMode ? sameLineComments(text, m.valueEnd) : m.valueEnd;
  return text.slice(0, before) + text.slice(before + 1, Math.max(from, before + 1)) + text.slice(to);
}

/**
 * Bring the harness Features of the devcontainer.json `text` in line with `selected`: add the Feature of every
 * selected harness that is missing (`"<registry>/<feature>:<pin>": {}`, after the last harness Feature) and remove
 * every member that installs an unselected harness. Textual: every other byte stays. A text without any harness
 * Feature is returned as it is. `added`/`removed` hold Feature ids in table order.
 */
export function syncHarnessFeaturesText(text, selected, features) {
  const unchanged = { text, added: [], removed: [] };
  const { registry } = features;
  const found = harnessMembers(text, registry);
  if (!found?.length) return unchanged;
  const present = new Set(found.map((m) => m.harness));
  const toAdd = HARNESS_IDS.filter((id) => HARNESS_TABLE[id].feature && selected.includes(id) && !present.has(id));
  const toRemove = HARNESS_IDS.filter((id) => present.has(id) && !selected.includes(id));
  if (!toAdd.length && !toRemove.length) return unchanged;
  let out = text;
  if (toAdd.length) {
    const entries = toAdd.map((id) => {
      const feature = HARNESS_TABLE[id].feature;
      const pin = features.features?.[feature];
      if (!pin) throw new Error(`agent-src/config/features.json pins no version for the Feature '${feature}'`);
      return `"${registry}/${feature}:${pin}": {}`;
    });
    out = insertAfter(out, found.at(-1), entries, text.includes('\r\n') ? '\r\n' : '\n');
  }
  for (;;) {
    const victim = harnessMembers(out, registry).findLast((m) => toRemove.includes(m.harness));
    if (!victim) break;
    out = removeMember(out, victim);
  }
  const feature = (id) => HARNESS_TABLE[id].feature;
  return { text: out, added: toAdd.map(feature), removed: toRemove.map(feature) };
}

/** Run `syncHarnessFeaturesText` on the project's devcontainer.json; a missing or unparseable file is left alone. Writes only a changed file. */
export function syncHarnessFeatures(projectRoot, selected, features) {
  const file = path.join(projectRoot, DEVCONTAINER);
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
    parseJsonc(text, DEVCONTAINER);
  } catch {
    return { added: [], removed: [] };
  }
  const { text: out, added, removed } = syncHarnessFeaturesText(text, selected, features);
  if (out !== text) fs.writeFileSync(file, out);
  return { added, removed };
}
