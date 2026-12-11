// The generated launchers (.adw/launch.mjs, adw.sh, adw.ps1) of a project with a Dev Container.

import fs from 'node:fs';
import path from 'node:path';
import { SRC_DIR, DEVCONTAINER_FILE, LAUNCHERS, PACKAGE_SPEC, bannerText } from './constants.mjs';
import { loadFeaturesConfig } from './container.mjs';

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
