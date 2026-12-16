// The supported harnesses in one table, and the project's selection. Leaf module — imports nothing.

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
