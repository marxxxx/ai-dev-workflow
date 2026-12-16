// The supported harnesses in one table, and the project's selection. Leaf module: imports only Node builtins.
import fs from 'node:fs';
import path from 'node:path';

export const HARNESS_TABLE = {
  'claude-code': { platform: 'claude', feature: 'claude-code', skillsAgent: 'claude-code', showMe: '.claude/skills/show-me/SKILL.md' },
  codex: { platform: 'codex', feature: 'codex', skillsAgent: 'codex', showMe: '.agents/skills/show-me/SKILL.md' },
  opencode: { platform: 'opencode', feature: 'opencode', skillsAgent: 'opencode', showMe: '.agents/skills/show-me/SKILL.md' },
};
export const HARNESS_IDS = Object.keys(HARNESS_TABLE);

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

/** The harnesses a project uses; a missing key means all. */
export function selectedHarnesses(project) {
  return project && 'harnesses' in project ? validateHarnesses(project.harnesses) : [...HARNESS_IDS];
}

const DEVCONTAINER = '.devcontainer/devcontainer.json';
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Notes where devcontainer.json's harness Features and the selection disagree. No harness Feature at all: nothing to compare. */
export function harnessFeatureWarnings(projectRoot, selected, registry) {
  let text;
  try {
    // Whole-line and block comments may mention a Feature without installing it.
    text = fs.readFileSync(path.join(projectRoot, DEVCONTAINER), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  } catch {
    return [];
  }
  const present = (feature) => new RegExp(`"${escapeRe(registry)}/${escapeRe(feature)}:[^"]*"\\s*:`).test(text);
  const found = HARNESS_IDS.filter((id) => present(HARNESS_TABLE[id].feature));
  if (!found.length) return [];
  const notes = [];
  for (const id of found.filter((h) => !selected.includes(h))) {
    notes.push(`Note: ${DEVCONTAINER} installs the ${HARNESS_TABLE[id].feature} Feature, but "harnesses" does not select ${id}; remove it from devcontainer.json.`);
  }
  for (const id of selected.filter((h) => !found.includes(h))) {
    notes.push(`Note: "harnesses" selects ${id}, but ${DEVCONTAINER} lacks the ${HARNESS_TABLE[id].feature} Feature; add it.`);
  }
  return notes;
}
