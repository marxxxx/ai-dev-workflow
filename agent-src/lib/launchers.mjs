// The generated launchers (.adw/launch.mjs, adw.sh, adw.ps1) of a project with a Dev Container.

import fs from 'node:fs';
import path from 'node:path';
import { SRC_DIR, BANNER_PREFIX, DEVCONTAINER_FILE, LAUNCHERS, PACKAGE_SPEC, bannerText } from './constants.mjs';
import { loadFeaturesConfig } from './container.mjs';

// launch.mjs is also imported as a module (tests, container.mjs): its placeholders sit inside string
// literals only, so the unrendered template stays valid JavaScript.
const template = (name) => fs.readFileSync(path.join(SRC_DIR, 'container', name), 'utf8');

/** Launcher outputs `{ path, content, mode? }`; none until the project has a devcontainer.json. */
export function renderLaunchers(projectRoot, { features = loadFeaturesConfig() } = {}) {
  if (!fs.existsSync(path.join(projectRoot, DEVCONTAINER_FILE))) return [];
  const fill = (text) => text
    .replace('@@BANNER@@', bannerText())
    .replaceAll('@@DEVCONTAINER_CLI@@', features.devcontainerCli)
    .replaceAll('@@PACKAGE_SPEC@@', PACKAGE_SPEC);
  return [
    { path: LAUNCHERS.mjs, content: fill(template('launch.mjs')) },
    { path: LAUNCHERS.sh, content: fill(template('adw.sh')), mode: 0o755 },
    { path: LAUNCHERS.ps1, content: fill(template('adw.ps1')) },
  ];
}

const OLD_LAUNCHER_MARK = '# Project-owned; written once by adw init';

/** Whether a launcher is the one an earlier `adw init` wrote: its first line after an optional shebang carries the mark. */
export function isOldLauncher(text) {
  const lines = text.split(/\r?\n/);
  const first = lines[0]?.startsWith('#!') ? lines[1] : lines[0];
  return Boolean(first?.startsWith(OLD_LAUNCHER_MARK));
}

/**
 * The launcher paths among `paths` that hold a file of the user's own: neither generated (adw's
 * banner) nor the launcher an earlier `adw init` wrote.
 */
export function ownLaunchers(projectRoot, paths = Object.values(LAUNCHERS)) {
  const launchers = Object.values(LAUNCHERS);
  return paths.filter((rel) => launchers.includes(rel)).filter((rel) => {
    const file = path.join(projectRoot, rel);
    if (!fs.existsSync(file)) return false;
    const text = fs.readFileSync(file, 'utf8');
    return !text.includes(BANNER_PREFIX) && !isOldLauncher(text);
  });
}

/**
 * Keep the user's own launchers among `paths` (outputs about to be written) as `<file>.orig`, so
 * the generated ones never overwrite them. Throws, renaming nothing, when a `<file>.orig` exists
 * already. With `dryRun` nothing is renamed. Returns the launchers kept (or that would be).
 */
export function keepOwnLaunchers(projectRoot, paths, { dryRun = false } = {}) {
  const own = ownLaunchers(projectRoot, paths);
  const clash = own.filter((rel) => fs.existsSync(path.join(projectRoot, `${rel}.orig`)));
  if (clash.length) {
    throw new Error(clash.map((rel) => `${rel} is yours and ${rel}.orig exists too`).join('; ')
      + ': move one of them aside, then run again (the generated launcher would replace it). Nothing was written.');
  }
  if (!dryRun) for (const rel of own) fs.renameSync(path.join(projectRoot, rel), path.join(projectRoot, `${rel}.orig`));
  return own;
}

/** The line printed for a launcher `keepOwnLaunchers` kept. */
export const keptLauncherNote = (rel, dryRun) => (dryRun
  ? `Would keep ${rel} as ${rel}.orig (it is yours; the generated launcher replaces it)`
  : `${rel} was yours; kept as ${rel}.orig, the generated launcher replaces it`);
