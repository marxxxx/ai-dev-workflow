#!/usr/bin/env node
// Generator for single-source agent & skill definitions.
//
// Reads the canonical units under agent-src/{agents,skills}/<name>/ (body.md +
// manifest.json) and renders each platform's files.
//
// Invoke directly during in-repo dev, or via the `ai-dev-workflow` bin once installed:
//   ai-dev-workflow generate                    write all platform files (default command)
//   ai-dev-workflow check                        render in-memory, diff against disk, exit 1 on drift
//   ai-dev-workflow init                          interactive onboarding → .adw/project.json
//   ai-dev-workflow init --answers <file.json>    non-interactive onboarding from a JSON answers file
//   ai-dev-workflow upgrade [--dry-run]           move the old root layout into .adw/, move an old compose setup
//                                                 (.adw/compose*.yml) to a Dev Container, delete ≤0.22 generated
//                                                 files + obsolete config keys, bump the adw pins in .devcontainer/,
//                                                 generate, then install/update the pinned third-party skills (show-me)
//   ai-dev-workflow refresh [--dry-run]           move the Dev Container pins (adw Features, base image, harness versions) to
//                                                 the newest allowed ones, unless container.updates is "pinned"
//   ai-dev-workflow e2e <base-commit|.> <ticket> [harness] [--repetitions n] [--model m] [--ticket-file f] [--baseline runDir]
//                                                 [--no-input] [--answers file] [--reconfigure]
//                                                 replayable E2E run of the adw skill on a ticket, in containers of the
//                                                 project's Dev Container; needs Docker (e2e/local/cli.mjs)
//   ai-dev-workflow <cmd> --root <dir>            target a project root other than cwd
//
// `--check` is still accepted as a legacy alias for the `check` command.
//
// Config is split across two files:
//   - config/ai-workflow.json  (package-owned, under agent-src/config/): workflow states/artifacts
//                        + ticketing.includePath. Travels and updates with the package.
//   - .adw/project.json        (project-owned, at the project root): project/repository/git identity
//                        and the ticketing backend choice (file | github | gitea | azure-devops).
//
// This file is a thin orchestrator: it parses argv, dispatches to the pieces below, and
// re-exports the public API for back-compat with in-process tests and external importers.
// The implementation lives in the feature modules under agent-src/lib/:
//   constants · serialize · identity · config · tokens · units · ticketing · renderers ·
//   onboard · pipeline · upgrade · skills · layout · container · devcontainer-migrate · pins · refresh
//
// Zero dependencies: node builtins only. Writes LF line endings on every platform.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { argValue, CERTS_DIR, COMPOSE_FILES, CUSTOM_DIR, DEVCONTAINER_FILE, ENV_FILE, LAUNCHERS, PROJECT_FILE, README_FILE } from './lib/constants.mjs';
import { assertCurrentLayout, migrateLayout } from './lib/layout.mjs';
import { cmdInit } from './lib/onboard.mjs';
import { renderAll, partitionOutputs, writeSelected, checkAll } from './lib/pipeline.mjs';
import { removeObsoleteOutputs, cleanProjectConfig, recordHarnesses, findLegacyE2eScripts, removeCustomDir, upgradeWarnings } from './lib/upgrade.mjs';
import { syncSkills, skillWarnings, reportSkills } from './lib/skills.mjs';
import { readJson } from './lib/config.mjs';
import { harnessFeatureWarnings, selectedHarnesses } from './lib/harnesses.mjs';
import { loadFeaturesConfig } from './lib/container.mjs';
import { bumpProjectPins, pinWarnings } from './lib/pins.mjs';
import { LOGIN_NOTE, migrateWorkspaceVolume } from './lib/workspace-volume.mjs';
import { majorHint, readUpdateMode, refresh } from './lib/refresh.mjs';
import { migrateCompose } from './lib/devcontainer-migrate.mjs';
import { keepOwnLaunchers, keptLauncherNote } from './lib/launchers.mjs';

// ---------------------------------------------------------------------------
// Aggregated public API — re-exported so importers keep using `generate.mjs`.
// ---------------------------------------------------------------------------
export { buildGlobalTokens, loadConfig, azureMapping, buildProjectConfig } from './lib/config.mjs';
export { kebabCase, parseOriginSlug } from './lib/identity.mjs';
export { cmdScaffold, cmdInit, createScriptedPrompter, runInterview } from './lib/onboard.mjs';
export { renderAll } from './lib/pipeline.mjs';

/** Resolve the project root: `--root <dir>` if given, else the current working directory. */
function resolveProjectRoot(argv) {
  return argValue(argv, '--root') ? path.resolve(argValue(argv, '--root')) : process.cwd();
}

// Flags that take a value: the value is never the command.
const VALUE_FLAGS = ['--root', '--answers', '--repetitions', '--model', '--ticket-file', '--baseline'];

/** The first non-flag argument is the command; value flags and their values are skipped. */
function parseCommand(argv) {
  const args = argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (VALUE_FLAGS.includes(a)) { i++; continue; } // skip the value that follows the flag
    if (a.startsWith('-')) continue;
    return a;
  }
  return args.includes('--check') ? 'check' : 'generate';
}

function main() {
  const command = parseCommand(process.argv);

  if (command === 'e2e') {
    // Everything after the command word goes to the e2e CLI, which resolves --root itself.
    const args = process.argv.slice(2);
    args.splice(args.indexOf('e2e'), 1);
    import('../e2e/local/cli.mjs')
      .then((cli) => cli.main(args))
      .then((code) => process.exit(code))
      .catch((err) => { console.error(`e2e failed: ${err.message}`); process.exit(1); });
    return;
  }

  const projectRoot = resolveProjectRoot(process.argv);

  if (command === 'init') {
    cmdInit(projectRoot)
      .then((code) => process.exit(code))
      .catch((err) => { console.error(`init failed: ${err.message}`); process.exit(1); });
    return;
  }

  if (command !== 'generate' && command !== 'check' && command !== 'upgrade' && command !== 'refresh') {
    console.error(`Unknown command "${command}". Use: generate | check | init | upgrade | refresh | e2e`);
    process.exit(1);
  }

  if (command === 'refresh') {
    runRefresh(projectRoot, process.argv.includes('--dry-run')).then((code) => process.exit(code));
    return;
  }

  if (command === 'upgrade') {
    let code;
    try {
      code = upgrade(projectRoot, process.argv.includes('--dry-run'));
    } catch (err) {
      console.error(`upgrade failed: ${err.message}`);
      code = 1;
    }
    process.exit(code);
  }
  let project;
  let mode;
  let selected;
  try {
    assertCurrentLayout(projectRoot);
    project = readJson(path.join(projectRoot, PROJECT_FILE), PROJECT_FILE, false);
    ({ mode } = readUpdateMode(project));
    selected = selectedHarnesses(project);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
  let outputs;
  try {
    outputs = renderAll(projectRoot);
  } catch (err) {
    console.error(`Generation failed: ${err.message}`);
    process.exit(1);
  }
  if (command === 'generate') {
    // A launcher of the user's own is kept as <file>.orig before the generated one is written.
    try {
      for (const rel of keepOwnLaunchers(projectRoot, outputs.map((o) => o.path))) console.log(keptLauncherNote(rel, false));
    } catch (err) {
      console.error(err.message);
      process.exit(1);
    }
  }
  let status = 0;
  if (command === 'check') {
    const { write, unselected } = partitionOutputs(outputs, selected);
    status = checkAll(write, projectRoot, { unselected });
  } else {
    writeSelected(outputs, projectRoot, selected);
  }
  // Missing skills and leftovers of an older version are not drift: point at them, keep the exit status.
  for (const line of skillWarnings(projectRoot, project, undefined, selected)) console.warn(line);
  for (const line of upgradeWarnings(projectRoot)) console.warn(line);
  for (const line of pinWarnings(projectRoot, { mode })) console.warn(line);
  for (const line of harnessFeatureWarnings(projectRoot, selected, loadFeaturesConfig().registry)) console.warn(line);
  process.exit(status);
}

/** `refresh`: print what moved (or would), the failed lookups and the held-back majors. Exit 1 only when it could not run. */
async function runRefresh(projectRoot, dryRun) {
  try {
    assertCurrentLayout(projectRoot);
    const { mode, changes, problems, majors } = await refresh(projectRoot, { dryRun });
    if (mode === 'pinned') {
      console.log('container.updates is "pinned": versions move with upgrade or your own bot.');
      return 0;
    }
    for (const line of changes) console.log(dryRun ? `Would move ${line}` : line);
    for (const line of problems) console.warn(line);
    for (const line of majors) console.log(majorHint(line));
    if (!changes.length && !problems.length && !majors.length) console.log('Up to date.');
    return 0;
  } catch (err) {
    console.error(err.message);
    return 1;
  }
}

/**
 * Move the old root layout into .adw/, move an old compose setup to a Dev Container, remove what the
 * ≤0.22 workflow left behind, write the current outputs, then bring the pinned third-party skills up
 * to date (see lib/skills.mjs). The config is rendered once before the compose migration and again
 * after it, before any obsolete output is deleted, so a config the generator rejects aborts before
 * anything is deleted. A conflict between an old and a new file, or a compose setup that could not
 * be migrated completely, stops everything with exit 1.
 */
function upgrade(projectRoot, dryRun) {
  const { changes, conflicts, edits } = migrateLayout(projectRoot, { dryRun });
  // Print what was done before any conflict stops the run: the moves already happened.
  for (const { from, to, kind } of changes) {
    if (kind === 'delete') { console.log(`${dryRun ? 'Would delete' : 'Deleted'} ${from} (the launchers are generated now)`); continue; }
    const verb = kind === 'rewrite' ? (dryRun ? 'Would rewrite' : 'Rewrote') : (dryRun ? 'Would move' : 'Moved');
    console.log(`${verb} ${from} → ${to}`);
  }
  for (const edit of edits) console.log(dryRun ? `Would: ${edit}` : edit);
  for (const { from, to } of conflicts) {
    console.error(`Conflict: ${from} and ${to} both exist; left both in place. Merge them by hand, delete ${from}, then run upgrade again.`);
  }
  if (conflicts.length) return 1;
  if (changes.length && (fs.existsSync(path.join(projectRoot, README_FILE)) || changes.some((c) => c.to === README_FILE))) {
    console.log(`See ${README_FILE} for the container setup.`);
  }
  if (dryRun && changes.length) {
    deleteCustom(projectRoot, dryRun, changes.find((c) => c.to === CUSTOM_DIR)?.from);
    console.log('Dry run: the remaining upgrade steps are listed once the files are in .adw/.');
    return 0;
  }
  try {
    renderAll(projectRoot); // validates the config before the compose migration writes or deletes anything
  } catch (err) {
    console.error(`Generation failed: ${err.message}`);
    return 1;
  }
  let mode;
  let selected;
  try {
    const project = readJson(path.join(projectRoot, PROJECT_FILE), PROJECT_FILE, false);
    ({ mode } = readUpdateMode(project));
    selected = selectedHarnesses(project);
  } catch (err) {
    console.error(err.message);
    return 1;
  }
  // A launcher of the user's own whose <file>.orig exists already stops the run before anything is written.
  if (fs.existsSync(path.join(projectRoot, DEVCONTAINER_FILE)) || fs.existsSync(path.join(projectRoot, COMPOSE_FILES.base))) {
    keepOwnLaunchers(projectRoot, Object.values(LAUNCHERS), { dryRun: true });
  }
  const compose = migrateCompose(projectRoot, { dryRun });
  if (compose.status === 'none') reportRetired(compose, dryRun);
  else if (!reportCompose(compose, dryRun, changes)) return 1;
  if (dryRun && compose.status === 'migrated') {
    deleteCustom(projectRoot, dryRun);
    console.log('Dry run: the remaining upgrade steps are listed once the compose setup is migrated.');
    return 0;
  }
  const workspace = migrateWorkspaceVolume(projectRoot, { dryRun });
  for (const { file, changes: what } of workspace.files) console.log(`${dryRun ? 'Would update' : 'Updated'} ${file}: ${what.join('; ')}`);
  for (const line of workspace.manual) console.warn(line);
  const bumped = bumpProjectPins(projectRoot, { dryRun, mode });
  for (const { file, changes: pins } of bumped) {
    console.log(`${dryRun ? 'Would bump' : 'Bumped'} ${file}: ${pins.map((c) => `${c.from} → ${c.to}`).join(', ')}`);
  }
  if (bumped.length && !dryRun) {
    const kept = workspace.notes.includes(LOGIN_NOTE) ? '' : '; logins and caches on volumes are kept';
    console.log(`The next ./${LAUNCHERS.sh} recreates the container with the new pins${kept}.`);
  }
  for (const note of workspace.notes) console.log(note);
  let outputs;
  try {
    outputs = renderAll(projectRoot); // again: the launchers render once devcontainer.json exists
  } catch (err) {
    console.error(`Generation failed: ${err.message}`);
    return 1;
  }
  const { deleted, kept } = removeObsoleteOutputs(projectRoot, { dryRun });
  for (const rel of deleted) console.log(`${dryRun ? 'Would delete' : 'Deleted'} ${rel}`);
  for (const rel of kept) console.warn(`Kept ${rel}: not generated by adw, left in place.`);
  const custom = deleteCustom(projectRoot, dryRun);
  const { removed } = cleanProjectConfig(projectRoot, { dryRun });
  for (const key of removed) console.log(`${dryRun ? 'Would remove' : 'Removed'} .adw/project.json key ${key}`);
  const { recorded } = recordHarnesses(projectRoot, { dryRun });
  if (recorded) {
    console.log(`${dryRun ? 'Would record' : 'Recorded'} "harnesses": [${recorded.map((id) => `"${id}"`).join(', ')}] in .adw/project.json; remove a harness there and run generate to drop its files.`);
  }
  for (const rel of findLegacyE2eScripts(projectRoot)) {
    console.warn(`Note: ${rel} belongs to the removed workflow; it is project-owned, so review and delete it yourself.`);
  }
  if (deleted.length === 0 && removed.length === 0 && !recorded && custom.length === 0) console.log('Nothing obsolete found.');
  // The old compose files and launchers go only now that the outputs rendered, right before they are written.
  for (const rel of compose.deleted) {
    fs.rmSync(path.join(projectRoot, rel), { force: true });
    console.log(`Deleted ${rel}${rel.startsWith('.adw/') ? '' : ' (the launchers are generated now)'}`);
  }
  for (const rel of keepOwnLaunchers(projectRoot, outputs.map((o) => o.path), { dryRun })) console.log(keptLauncherNote(rel, dryRun));
  const { write } = writeSelected(outputs, projectRoot, selected, { dryRun });
  reportSkills(syncSkills(projectRoot, { dryRun, harnesses: selected }), { dryRun });
  if (!dryRun) for (const line of pinWarnings(projectRoot, { mode })) console.warn(line);
  if (compose.status === 'migrated') printComposeFollowUps(compose, console.log);
  if (dryRun) console.log(`Dry run: would generate ${write.length} file(s); nothing was written.`);
  return 0;
}

/** Delete .adw/custom/ (or, with `dryRun`, only name its files) and print it. Returns the files. */
function deleteCustom(projectRoot, dryRun, rel = CUSTOM_DIR) {
  const files = removeCustomDir(projectRoot, { dryRun, rel });
  for (const file of files) console.log(`${dryRun ? 'Would delete' : 'Deleted'} ${file}`);
  if (files.length) console.log(`adw no longer applies ${CUSTOM_DIR}/: put rules for your agents in AGENTS.md. Git still has the text you committed.`);
  return files;
}

/** Notes and the docs that still describe the compose setup (listed, never edited). */
function printComposeFollowUps({ notes, docs }, print) {
  if (notes.length) {
    print('Notes on the migration:');
    for (const note of notes) print(`  - ${note.replace(/\n/g, '\n    ')}`);
  }
  if (docs.length) {
    print('These docs describe the old compose setup; update them by hand:');
    for (const doc of docs) print(`  - ${doc}`);
  }
}

/** `a`, `a and b`, `a, b and c`. */
const listOf = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0]);

/**
 * Print what the compose migration did (or, with `dryRun`, would do). Returns whether upgrade goes
 * on: false for `partial` and `conflict`, after the task list (exit 1, nothing rendered).
 * `layout` holds the changes of the old root layout migration that ran just before.
 */
function reportCompose(r, dryRun, layout = []) {
  if (r.taken.length) {
    console.error(`The old compose setup was not migrated: ${r.taken.join(', ')} already ${r.taken.length > 1 ? 'exist' : 'exists'}. Move ${r.taken.length > 1 ? 'them' : 'it'} aside, then run upgrade again; nothing was written.`);
    return false;
  }
  if (r.status === 'conflict') {
    console.error(`${DEVCONTAINER_FILE} already exists next to the old compose setup: finish the remaining items, then delete .adw/compose*.yml and run upgrade again. If ${DEVCONTAINER_FILE} is not from adw, move it aside and run upgrade again.`);
    printTasks(r);
    return false;
  }
  const would = (done, planned) => (dryRun ? planned : done);
  if (dryRun) {
    console.log(`Old compose setup (${r.files.join(', ')}): ${r.summary}`);
    for (const [label, items] of [['standard', r.standard], ['carried', r.carried], ['unknown', r.unknown]]) {
      if (!items.length) { console.log(`  ${label}: none`); continue; }
      console.log(`  ${label}:`);
      for (const item of items) console.log(`    - ${item}`);
    }
  } else {
    console.log(`${r.status === 'migrated' ? 'Migrated' : 'Partly migrated'} the old compose setup (${r.files.join(', ')}) to a Dev Container:`);
  }
  for (const rel of r.written) console.log(`  ${would('Wrote', 'Would write')} ${rel}`);
  for (const rel of r.replaced) console.log(`  ${would('Replaced', 'Would replace')} ${rel} (the old template described the compose setup)`);
  if (r.ignored.length) console.log(`  ${would('Added', 'Would add')} ${r.ignored.join(', ')} to .gitignore`);
  if (r.certs?.copied.length) console.log(`  Copied ${r.certs.copied.join(', ')} from AGENT_CA_DIR to ${CERTS_DIR}/`);
  if (dryRun && r.certsFrom) console.log(`  Would copy certificates from AGENT_CA_DIR to ${CERTS_DIR}/`);
  if (r.envKeys.length) console.log(`  ${would('Commented out', 'Would comment out')} ${r.envKeys.join(', ')} in ${ENV_FILE} (obsolete with the Dev Container)`);
  // The deletion itself happens once the outputs rendered (upgrade prints it then).
  if (dryRun) for (const rel of r.deleted) console.log(`  Would delete ${rel}${rel.startsWith('.adw/') ? '' : ' (the launchers are generated now)'}`);
  if (r.status === 'migrated') return true;
  // The old root layout migration already deleted its launchers and rendered the new README.
  const rootLaunchers = layout.filter((c) => c.kind === 'delete').map((c) => c.from);
  const readmeRendered = layout.some((c) => c.kind === 'rewrite' && c.to === README_FILE);
  const stay = ['.adw/compose*.yml', ...(rootLaunchers.length ? [] : ['the old launchers']), ENV_FILE, ...(readmeRendered ? [] : [README_FILE])];
  console.error(`The old compose setup ${dryRun ? 'would not be' : 'could not be'} migrated completely: ${listOf(stay)} stay as they are${dryRun ? '' : '; the new files above are written'}.`);
  if (rootLaunchers.length) {
    console.error(`${listOf(rootLaunchers)} ${rootLaunchers.length > 1 ? 'were' : 'was'} removed with the old root layout (${rootLaunchers.length > 1 ? 'they' : 'it'} named the root compose files); until you finish, start the old setup with: PROJECT_ROOT="$PWD" docker compose --project-directory . -f .adw/compose.yml run --rm ai-dev-workflow`);
  }
  printTasks(r);
  return false;
}

/** What the run after a finished migration retired (status `none`): obsolete .adw/.env keys, the old README. */
function reportRetired(r, dryRun) {
  if (r.envKeys.length) console.log(`${dryRun ? 'Would comment out' : 'Commented out'} ${r.envKeys.join(', ')} in ${ENV_FILE} (obsolete with the Dev Container)`);
  for (const rel of r.replaced) console.log(`${dryRun ? 'Would replace' : 'Replaced'} ${rel} (the old template described the compose setup)`);
}

/** The numbered items left to the user, the notes and the docs to update, then how to finish. */
function printTasks({ unknown, notes, docs }) {
  if (unknown.length) {
    console.error('To finish the migration by hand (in .devcontainer/):');
    unknown.forEach((item, i) => console.error(`  ${i + 1}. ${item}`));
  }
  printComposeFollowUps({ notes, docs }, console.error);
  console.error('Carry everything above over, then delete .adw/compose*.yml and run upgrade again.');
}

// Realpath argv[1] before comparing: when this file is invoked through a symlinked bin
// (as npm creates for globally-installed or `npx`-run CLIs on Linux/macOS), Node resolves
// import.meta.url to the symlink target, but process.argv[1] stays the unresolved symlink
// path — an unqualified comparison would silently skip main() and exit 0 with no output.
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  main();
}
