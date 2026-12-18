// Migration of the old root layout (ai-project.json, compose.ai-dev*.yml, ai-dev.sh, …) into .adw/.
// Moves are plain filesystem renames: content is never changed and a move never overwrites — when
// the target exists, both stay and the pair is reported as a conflict. The old launchers are deleted
// (the generator writes adw.sh/adw.ps1) and AI-DEV.md is rendered fresh as .adw/README.md. The moved
// compose files are then migrated to a Dev Container by `migrateCompose` (devcontainer-migrate.mjs).

import fs from 'node:fs';
import path from 'node:path';
import { ADW_DIR, COMPOSE_FILES, CUSTOM_DIR, ENV_FILE, LAUNCHERS, PROJECT_FILE, README_FILE } from './constants.mjs';
import { readJson } from './config.mjs';
import { ensureLine, renderDevcontainerFiles, replaceLine } from './container.mjs';
import { DEFAULT_HARNESSES } from './harnesses.mjs';

export const LEGACY_MOVES = [
  ['ai-project.json', PROJECT_FILE],
  ['compose.ai-dev.yml', COMPOSE_FILES.base],
  ['compose.ai-dev.certs.yml', COMPOSE_FILES.certs],
  ['compose.ai-dev.dind.yml', COMPOSE_FILES.dind],
  ['compose.ai-dev.dind-certs.yml', COMPOSE_FILES.dindCerts],
  ['.env.ai-dev', ENV_FILE],
  ['agent-custom', CUSTOM_DIR],
];

// Deleted: the generator writes the launchers (adw.sh, adw.ps1) itself now.
export const LEGACY_DELETES = ['ai-dev.sh', 'ai-dev.ps1'];

// Rendered fresh from the current template instead of moved: it was never customized.
export const LEGACY_REWRITES = [
  ['AI-DEV.md', README_FILE],
];

const OLD_ENV = '.env.ai-dev';
const abs = (root, rel) => path.join(root, rel);
const present = (root, rel) => fs.existsSync(abs(root, rel));

function hasLine(file, line) {
  return fs.existsSync(file) && fs.readFileSync(file, 'utf8').split(/\r?\n/).some((l) => l.trim() === line);
}

/** Existing old-layout paths, except .env.ai-dev (a teammate's local file stays until they upgrade). */
export function legacyLayoutPaths(projectRoot) {
  return [...LEGACY_MOVES, ...LEGACY_DELETES.map((from) => [from]), ...LEGACY_REWRITES].map(([from]) => from).filter((from) => from !== OLD_ENV && present(projectRoot, from));
}

/** Throws for a project that `upgrade` has not moved yet: the old root layout, or the old compose setup. */
export function assertCurrentLayout(projectRoot) {
  const found = legacyLayoutPaths(projectRoot);
  if (found.length) {
    throw new Error(`Old adw layout found: ${found.join(', ')}. Run adw's \`upgrade\` command to move them into .adw/.`);
  }
  if (present(projectRoot, COMPOSE_FILES.base)) {
    throw new Error(`Old compose setup found (${COMPOSE_FILES.base}). Run adw's \`upgrade\` command to move it to a Dev Container.`);
  }
}

/**
 * Move/rewrite the old files into .adw/. With `dryRun` nothing is written; the result lists what
 * would happen. Returns { changes: [{from, to, kind}], conflicts: [{from, to}], edits: [string] }.
 */
export function migrateLayout(projectRoot, { dryRun = false } = {}) {
  const changes = [];
  const conflicts = [];
  const edits = [];
  const adwDir = abs(projectRoot, ADW_DIR);
  if (fs.existsSync(adwDir) && !fs.statSync(adwDir).isDirectory()) {
    throw new Error(`${ADW_DIR} exists but is not a directory; move it aside and run upgrade again.`);
  }
  const ensureAdw = () => { if (!dryRun) fs.mkdirSync(adwDir, { recursive: true }); };

  // Inputs of the README rewrite, read before anything moves so a broken project file
  // aborts with the tree untouched. Each file is read where it is now or will be after its move.
  const willRewrite = LEGACY_REWRITES.some(([from, to]) => present(projectRoot, from) && !present(projectRoot, to));
  const where = (to) => (present(projectRoot, to) ? to : LEGACY_MOVES.find(([, t]) => t === to)[0]);
  let project = {};
  if (willRewrite) {
    const projectFile = where(PROJECT_FILE);
    project = readJson(abs(projectRoot, projectFile), projectFile, false) || {};
  }

  for (const [from, to] of LEGACY_MOVES) {
    if (!present(projectRoot, from)) continue;
    if (present(projectRoot, to)) { conflicts.push({ from, to }); continue; }
    ensureAdw();
    if (!dryRun) fs.renameSync(abs(projectRoot, from), abs(projectRoot, to));
    changes.push({ from, to, kind: 'move' });
  }

  for (const from of LEGACY_DELETES) {
    if (!present(projectRoot, from)) continue;
    if (!dryRun) fs.rmSync(abs(projectRoot, from), { force: true });
    changes.push({ from, kind: 'delete' });
  }

  let rendered;
  for (const [from, to] of LEGACY_REWRITES) {
    if (!present(projectRoot, from)) continue;
    if (present(projectRoot, to)) { conflicts.push({ from, to }); continue; }
    rendered ??= renderDevcontainerFiles({
      name: project.project?.name || '',
      stack: 'generic',
      harnesses: DEFAULT_HARNESSES,
      backend: project.ticketing?.backend || 'file',
      giteaLogin: project.ticketing?.gitea?.login || '',
      projectDir: projectRoot,
    });
    const file = rendered.find((f) => f.path === to);
    if (!dryRun) {
      fs.mkdirSync(path.dirname(abs(projectRoot, to)), { recursive: true });
      fs.writeFileSync(abs(projectRoot, to), file.content, file.mode ? { mode: file.mode } : undefined);
      fs.rmSync(abs(projectRoot, from), { force: true });
    }
    changes.push({ from, to, kind: 'rewrite' });
  }

  // .gitignore: created only when the secrets file moved; otherwise only edited when it exists.
  const gitignore = abs(projectRoot, '.gitignore');
  const movedEnv = changes.some((c) => c.from === OLD_ENV);
  if ((movedEnv || (fs.existsSync(gitignore) && hasLine(gitignore, OLD_ENV))) && !hasLine(gitignore, ENV_FILE)) {
    if (dryRun || ensureLine(gitignore, ENV_FILE)) edits.push(`Added ${ENV_FILE} to .gitignore`);
  }
  const gitattributes = abs(projectRoot, '.gitattributes');
  const oldAttr = 'ai-dev.sh text eol=lf';
  if (hasLine(gitattributes, oldAttr) && (dryRun || replaceLine(gitattributes, oldAttr, `${LAUNCHERS.sh} text eol=lf`))) {
    edits.push('Replaced ai-dev.sh with adw.sh in .gitattributes');
  }
  return { changes, conflicts, edits };
}
