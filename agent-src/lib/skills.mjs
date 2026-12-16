// Third-party agent skills (show-me) that `init` and `upgrade` install into the project with
// `npx skills add`, pinned by config/skills.json (derived from docker/tools/inventory.json).
//
// The installed files (.agents/skills/<name>/, .claude/skills/<name>/, skills-lock.json) are
// project-owned: never rendered, checked or deleted by the pipeline. .adw/project.json records the
// opt-in as `skills.<name>`: a missing key means yes, `false` is an opt-out that is respected.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { SRC_DIR, PROJECT_FILE } from './constants.mjs';
import { readJson } from './config.mjs';
import { HARNESS_TABLE, HARNESS_IDS, DEFAULT_HARNESSES, selectedHarnesses } from './harnesses.mjs';

const LOCK_FILE = 'skills-lock.json';

export function loadSkillPins() {
  return readJson(path.join(SRC_DIR, 'config', 'skills.json'), 'config/skills.json', true);
}

/**
 * `npx` arguments that install `name` at its pinned commit for the given harnesses, each skills agent once
 * (vibe installs through codex's `.agents/skills/`). `--copy`: on
 * Windows the CLI links .claude/skills/<name> with a junction to an absolute host path, which is
 * broken inside the dev container (and anywhere else the project is mounted or cloned).
 */
export function installArgs(pins, name, harnesses = DEFAULT_HARNESSES) {
  const { repository, path: skillPath, revision } = pins.skills[name];
  return [
    '--yes', `skills@${pins.cli}`, 'add',
    `https://github.com/${repository}/tree/${revision}/${skillPath}`,
    '-y', '--copy', '-a', ...new Set(HARNESS_IDS.filter((h) => harnesses.includes(h)).map((h) => HARNESS_TABLE[h].skillsAgent)),
  ];
}

export function manualCommand(pins, name, harnesses = DEFAULT_HARNESSES) {
  return `npx ${installArgs(pins, name, harnesses).join(' ')}`;
}

/**
 * The CLI fetches a pinned commit only after it recognizes git's English "branch not found"
 * message, so a localized git would fail every install. LC_ALL=C keeps git's messages English.
 */
export function npxEnv(base = process.env) {
  return { ...base, DISABLE_TELEMETRY: '1', LC_ALL: 'C' };
}

/** npx is a .cmd shim on Windows and needs a shell there. ADW_NPX replaces it in tests. */
function runNpx(args, cwd) {
  const result = spawnSync(process.env.ADW_NPX || 'npx', args, {
    cwd,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    env: npxEnv(),
  });
  if (result.error) return { ok: false, message: result.error.message };
  if (result.status !== 0) return { ok: false, message: (result.stderr || result.stdout || `exit ${result.status}`).trim() };
  return { ok: true };
}

const wanted = (project, name) => project?.skills?.[name] !== false;

/** The project's skills-lock.json entry for `name` ({ ref, installMode, ... }), or null. */
function installedEntry(projectRoot, name) {
  try {
    return JSON.parse(fs.readFileSync(path.join(projectRoot, LOCK_FILE), 'utf8')).skills?.[name] ?? null;
  } catch {
    return null;
  }
}

/**
 * Current = at the pinned commit and installed as copies. Earlier adw versions installed links
 * (the lock records no installMode), which on Windows are junctions the container cannot follow.
 */
const isCurrent = (entry, revision) => entry?.ref === revision && entry.installMode === 'copy';

/** The harnesses of `selected` whose copy of skill `name` is missing (the CLI writes `.claude/skills/` or `.agents/skills/`). */
function missingCopies(projectRoot, name, selected) {
  return selected.filter((h) => !fs.existsSync(path.join(projectRoot, HARNESS_TABLE[h].showMe.replace('show-me', name))));
}

/** The project's selection, from its project file. */
const projectHarnesses = (projectRoot) => selectedHarnesses(readJson(path.join(projectRoot, PROJECT_FILE), PROJECT_FILE));

/** Install `names` at their pins. Returns { installed, failed: [{ name, message, command }] }. */
export function installSkills(projectRoot, names, { harnesses = projectHarnesses(projectRoot), pins = loadSkillPins(), run = runNpx, dryRun = false } = {}) {
  const installed = [];
  const failed = [];
  for (const name of names) {
    const result = dryRun ? { ok: true } : run(installArgs(pins, name, harnesses), projectRoot);
    if (result.ok) installed.push(name);
    else failed.push({ name, message: result.message, command: manualCommand(pins, name, harnesses) });
  }
  return { installed, failed, harnesses };
}

/**
 * Bring the project's pinned skills up to date: record a missing opt-in as `true` in
 * .adw/project.json, then install each wanted skill that is missing or at another commit.
 */
export function syncSkills(projectRoot, { pins = loadSkillPins(), run = runNpx, dryRun = false, harnesses } = {}) {
  const file = path.join(projectRoot, PROJECT_FILE);
  const project = readJson(file, PROJECT_FILE, true);
  harnesses ??= selectedHarnesses(project);
  const recorded = Object.keys(pins.skills).filter((name) => project.skills?.[name] === undefined);
  if (recorded.length > 0 && !dryRun) {
    project.skills = { ...project.skills, ...Object.fromEntries(recorded.map((name) => [name, true])) };
    fs.writeFileSync(file, JSON.stringify(project, null, 2) + '\n');
  }
  const skipped = [];
  const current = [];
  const due = [];
  for (const [name, { revision }] of Object.entries(pins.skills)) {
    if (!wanted(project, name)) skipped.push(name);
    else if (isCurrent(installedEntry(projectRoot, name), revision) && missingCopies(projectRoot, name, harnesses).length === 0) current.push(name);
    else due.push(name);
  }
  return { recorded, skipped, current, ...installSkills(projectRoot, due, { harnesses, pins, run, dryRun }) };
}

/** One line per wanted skill that is missing or not at its pin; for `generate` and `check`. */
export function skillWarnings(projectRoot, project, pins = loadSkillPins(), harnesses = selectedHarnesses(project)) {
  const warnings = [];
  for (const [name, { revision }] of Object.entries(pins.skills)) {
    if (!wanted(project, name)) continue;
    const entry = installedEntry(projectRoot, name);
    const missing = missingCopies(projectRoot, name, harnesses);
    if (isCurrent(entry, revision) && missing.length === 0) continue;
    const state = isCurrent(entry, revision)
      ? `${name} is not installed for ${missing.join(', ')}`
      : !entry?.ref
      ? `${name} is not installed`
      : entry.ref !== revision
        ? `${name} is installed at ${entry.ref.slice(0, 7)}, this adw version pins ${revision.slice(0, 7)}`
        : `${name} is installed as a link, which the dev container cannot follow on Windows`;
    warnings.push(`Note: ${state}. Run adw's \`upgrade\` command (or set "skills": { "${name}": false } in .adw/project.json to opt out).`);
  }
  return warnings;
}

/** Print what syncSkills did; a failed install is a warning with the manual command, never an error. */
export function reportSkills({ recorded = [], installed, failed, harnesses = DEFAULT_HARNESSES }, { dryRun = false } = {}) {
  const dirs = [...new Set(harnesses.map((h) => path.posix.dirname(path.posix.dirname(HARNESS_TABLE[h].showMe)) + '/'))];
  for (const name of recorded) {
    console.log(`${dryRun ? 'Would record' : 'Recorded'} "skills": { "${name}": true } in .adw/project.json (set it to false to opt out).`);
  }
  for (const name of installed) console.log(`${dryRun ? 'Would install' : 'Installed'} ${name} (pinned) into ${dirs.join(' and ')}.`);
  for (const { name, message, command } of failed) {
    console.warn(`Warning: ${name} could not be installed: ${message}\nInstall it yourself with:\n  ${command}`);
  }
}
