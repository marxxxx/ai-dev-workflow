// The supported harnesses in one table, and the project's selection. Leaf module: imports only Node builtins and jsonc.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { parseJsonc } from './jsonc.mjs';

export const HARNESS_TABLE = {
  'claude-code': { platform: 'claude', feature: 'claude-code', skillsAgent: 'claude-code', showMe: '.claude/skills/show-me/SKILL.md' },
  codex: { platform: 'codex', feature: 'codex', skillsAgent: 'codex', showMe: '.agents/skills/show-me/SKILL.md' },
  opencode: { platform: 'opencode', feature: 'opencode', skillsAgent: 'opencode', showMe: '.agents/skills/show-me/SKILL.md' },
  // No Dev Container Feature yet; reads the .agents/skills/ files Codex gets, so show-me installs through Codex's target.
  vibe: { platform: 'vibe', feature: null, skillsAgent: 'codex', showMe: '.agents/skills/show-me/SKILL.md' },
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
  const present = (feature) => keys.some((k) => k.startsWith(`${registry}/${feature}:`));
  const withFeature = HARNESS_IDS.filter((id) => HARNESS_TABLE[id].feature);
  const found = withFeature.filter((id) => present(HARNESS_TABLE[id].feature));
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
