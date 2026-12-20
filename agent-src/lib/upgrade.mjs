// Upgrade from earlier versions: delete the generated files of the units and includes 0.23 removed
// and of the units renamed since (agent-dev → adw in 0.48), move a renamed unit's .adw/custom/ dir,
// and strip .adw/project.json keys nothing reads anymore. `generate` only ever writes, so without
// this the old subagents and skills keep loading next to adw.
//
// Only files carrying the generator's banner for that exact unit are deleted — a hand-written file
// that happens to share a name is kept. Project-owned leftovers (.adw/custom/, scaffolded e2e
// scripts) are only reported.

import fs from 'node:fs';
import path from 'node:path';
import { BANNER_PREFIX, CUSTOM_DIR, PACKAGE_NAME, PROJECT_FILE } from './constants.mjs';
import { readJson } from './config.mjs';
import { DEFAULT_HARNESSES } from './harnesses.mjs';

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const OBSOLETE_UNITS = {
  agents: ['developer', 'code-reviewer', 'qa-engineer'],
  skills: ['dev-cycle', 'product-architect'],
};
export const OBSOLETE_INCLUDES = ['e2e-runtime', 'handoff'];
// Old unit name → new: the old generated files go like a removed unit's, its .adw/custom/ dir moves.
export const RENAMED_UNITS = {
  skills: { 'agent-dev': 'adw' },
};
const OLD_SKILL_NAMES = [...OBSOLETE_UNITS.skills, ...Object.keys(RENAMED_UNITS.skills)];

// Dotted .adw/project.json paths: dropped by 0.23 (branchPattern, the review/QA states), older
// leftovers (itemNoun, the e2e script keys, app, handoff) and identity fields no rendered output uses anymore.
// `e2e` itself is adw e2e's settings now: only the leaves of the old e2e-up/e2e-down block go.
export const OBSOLETE_PROJECT_KEYS = [
  'project.slug',
  'project.serenaProject',
  'project.description',
  'repository.defaultBranch',
  'ticketing.itemNoun',
  'ticketing.azureDevOps.stateMapping.test',
  'ticketing.azureDevOps.stateMapping.failed',
  'ticketing.azureDevOps.stateMapping.acceptance-test',
  'git.branchPattern',
  'e2e.up',
  'e2e.down',
  'e2e.readinessTimeout',
  'e2e.logsDir',
  'app',
  'handoff',
];

// Scaffolded by v0.4–0.6 into the project; project-owned since.
const LEGACY_E2E_SCRIPTS = [path.join('scripts', 'e2e-up'), path.join('scripts', 'e2e-down')];

/** Every file ≤0.22 generated for a removed unit or include, with the banner source it carried. */
export function obsoleteOutputs() {
  const out = [];
  for (const name of OBSOLETE_UNITS.agents) {
    const source = `agent-src/agents/${name}`;
    out.push(
      { path: path.join('.claude', 'agents', `${name}.md`), source },
      { path: path.join('.codex', 'agents', `${name}.toml`), source },
      { path: path.join('.opencode', 'agents', `${name}.md`), source },
    );
  }
  for (const name of OLD_SKILL_NAMES) {
    const source = `agent-src/skills/${name}`;
    out.push(
      { path: path.join('.claude', 'skills', name, 'SKILL.md'), source },
      { path: path.join('.opencode', 'skills', name, 'SKILL.md'), source },
      { path: path.join('.agents', 'skills', name, 'SKILL.md'), source },
      { path: path.join('.agents', 'skills', name, 'agents', 'openai.yaml'), source },
    );
  }
  for (const name of OBSOLETE_INCLUDES) {
    out.push({ path: path.join('.agents', 'includes', `${name}.md`), source: `agent-src/includes/${name}.md` });
  }
  return out;
}

/** Unit dirs that only existed for removed skills, deepest first. */
function obsoleteUnitDirs() {
  return OLD_SKILL_NAMES.flatMap((name) => [
    path.join('.agents', 'skills', name, 'agents'),
    path.join('.agents', 'skills', name),
    path.join('.claude', 'skills', name),
    path.join('.opencode', 'skills', name),
  ]);
}

/**
 * Whether `content` carries a generator banner: the ≤0.43 one naming exactly `source` (plain or
 * .adw/custom), or the later one naming the package — the obsolete path itself identifies the unit.
 */
function hasBanner(content, source) {
  return new RegExp(`${BANNER_PREFIX}(${escapeRe(source)}(;| \\+)|${escapeRe(PACKAGE_NAME)}@)`).test(content);
}

/** Whether `content` carries the banner of this package, at any version. */
export function hasPackageBanner(content) {
  return new RegExp(`${BANNER_PREFIX}${escapeRe(PACKAGE_NAME)}@`).test(content);
}

/**
 * Delete the obsolete generated files that carry their banner, then the unit dirs left empty.
 * Returns { deleted, kept } as project-relative paths; `kept` are same-named files adw did not write.
 */
export function removeObsoleteOutputs(projectRoot, { dryRun = false } = {}) {
  const deleted = [];
  const kept = [];
  for (const { path: rel, source } of obsoleteOutputs()) {
    const abs = path.join(projectRoot, rel);
    if (!fs.existsSync(abs)) continue;
    if (!hasBanner(fs.readFileSync(abs, 'utf8'), source)) {
      kept.push(rel);
      continue;
    }
    if (!dryRun) fs.rmSync(abs);
    deleted.push(rel);
  }
  if (!dryRun) {
    for (const rel of obsoleteUnitDirs()) {
      const abs = path.join(projectRoot, rel);
      if (fs.existsSync(abs) && fs.readdirSync(abs).length === 0) fs.rmdirSync(abs);
    }
  }
  return { deleted, kept };
}

/** Pure: a copy of `config` without OBSOLETE_PROJECT_KEYS, plus the dotted keys that were removed. */
export function pruneProjectConfig(config) {
  const copy = structuredClone(config);
  const removed = [];
  for (const key of OBSOLETE_PROJECT_KEYS) {
    const parts = key.split('.');
    const leaf = parts.pop();
    let parent = copy;
    for (const p of parts) parent = parent?.[p];
    if (parent && typeof parent === 'object' && Object.hasOwn(parent, leaf)) {
      delete parent[leaf];
      removed.push(key);
    }
  }
  // A legacy-only e2e block is left empty: drop it, not adw e2e's settings.
  if (removed.some((k) => k.startsWith('e2e.')) && Object.keys(copy.e2e).length === 0) delete copy.e2e;
  return { config: copy, removed };
}

/**
 * Move each renamed unit's .adw/custom/ dir to the new name. When both exist, nothing moves and the
 * pair is listed in `conflicts`. Returns project-relative { moved, conflicts } pairs.
 */
export function moveRenamedCustom(projectRoot, { dryRun = false } = {}) {
  const moved = [];
  const conflicts = [];
  for (const [type, names] of Object.entries(RENAMED_UNITS)) {
    for (const [oldName, newName] of Object.entries(names)) {
      const from = path.join(CUSTOM_DIR, type, oldName);
      const to = path.join(CUSTOM_DIR, type, newName);
      if (!fs.existsSync(path.join(projectRoot, from))) continue;
      if (fs.existsSync(path.join(projectRoot, to))) {
        conflicts.push({ from, to });
        continue;
      }
      if (!dryRun) fs.renameSync(path.join(projectRoot, from), path.join(projectRoot, to));
      moved.push({ from, to });
    }
  }
  return { moved, conflicts };
}

/**
 * What `generate` and `check` point at `upgrade` for: generated files of removed or renamed units
 * that still carry their banner, and a renamed unit's .adw/custom/ dir that no longer applies.
 */
export function upgradeWarnings(projectRoot) {
  const lines = [];
  for (const { path: rel, source } of obsoleteOutputs()) {
    const abs = path.join(projectRoot, rel);
    if (fs.existsSync(abs) && hasBanner(fs.readFileSync(abs, 'utf8'), source)) {
      lines.push(`Note: ${rel} is from an older adw version; run \`upgrade\` to remove it.`);
    }
  }
  for (const [type, names] of Object.entries(RENAMED_UNITS)) {
    for (const [oldName, newName] of Object.entries(names)) {
      const from = path.join(CUSTOM_DIR, type, oldName);
      if (!fs.existsSync(path.join(projectRoot, from))) continue;
      lines.push(`Note: ${from} no longer applies; run \`upgrade\` to move it to ${path.join(CUSTOM_DIR, type, newName)}.`);
    }
  }
  return lines;
}

/** Strip obsolete keys from the project's .adw/project.json; rewrites it only when something changed. */
export function cleanProjectConfig(projectRoot, { dryRun = false } = {}) {
  const file = path.join(projectRoot, PROJECT_FILE);
  const project = readJson(file, PROJECT_FILE, false);
  if (!project) return { removed: [] };
  const { config, removed } = pruneProjectConfig(project);
  if (removed.length > 0 && !dryRun) fs.writeFileSync(file, JSON.stringify(config, null, 2) + '\n');
  return { removed };
}

/** Record the selection (DEFAULT_HARNESSES) in a project.json that has none; rewrites the file only then. */
export function recordHarnesses(projectRoot, { dryRun = false } = {}) {
  const file = path.join(projectRoot, PROJECT_FILE);
  const project = readJson(file, PROJECT_FILE, false);
  if (!project || 'harnesses' in project) return { recorded: null };
  if (!dryRun) fs.writeFileSync(file, JSON.stringify({ ...project, harnesses: [...DEFAULT_HARNESSES] }, null, 2) + '\n');
  return { recorded: [...DEFAULT_HARNESSES] };
}

/** Project-owned leftovers of the removed workflow: .adw/custom/ dirs and scaffolded e2e scripts. */
export function findCustomLeftovers(projectRoot) {
  const candidates = [
    ...OBSOLETE_UNITS.agents.map((n) => path.join(CUSTOM_DIR, 'agents', n)),
    ...OBSOLETE_UNITS.skills.map((n) => path.join(CUSTOM_DIR, 'skills', n)),
    ...LEGACY_E2E_SCRIPTS,
  ];
  return candidates.filter((rel) => fs.existsSync(path.join(projectRoot, rel)));
}
