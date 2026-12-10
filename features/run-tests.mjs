#!/usr/bin/env node
// Runs `devcontainer features test` against a temp copy of features/ in which every installsAfter entry that
// names a Feature of this collection points to the local copy (./<id>): the GHCR ids resolve only after publication.
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const COLLECTION = 'ghcr.io/marxxxx/ai-dev-workflow/';

export function localInstallsAfter(featureJson, localIds) {
  if (!Array.isArray(featureJson.installsAfter)) return featureJson;
  const installsAfter = featureJson.installsAfter.map((ref) => {
    if (typeof ref !== 'string' || !ref.startsWith(COLLECTION)) return ref;
    const id = ref.slice(COLLECTION.length).replace(/[:@].*$/, '');
    return localIds.includes(id) ? `./${id}` : ref;
  });
  return { ...featureJson, installsAfter };
}

// Copies every Feature dir of `src` to `dest/<id>` (no node_modules), with localInstallsAfter applied. The
// standalone scripts under test/_negative use it for a workspace's .devcontainer/; returns the ids.
export function copyFeatures(src, dest) {
  const skipModules = (path) => !path.split(sep).includes('node_modules');
  const ids = readdirSync(src, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  for (const id of ids) {
    cpSync(join(src, id), join(dest, id), { recursive: true, filter: skipModules });
    const file = join(dest, id, 'devcontainer-feature.json');
    if (!existsSync(file)) continue;
    const json = localInstallsAfter(JSON.parse(readFileSync(file, 'utf8')), ids);
    writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`);
  }
  return ids;
}

function main(args) {
  const here = dirname(fileURLToPath(import.meta.url));
  const repo = dirname(here);
  const tmp = mkdtempSync(join(tmpdir(), 'adw-features-'));
  try {
    copyFeatures(join(here, 'src'), join(tmp, 'src'));
    cpSync(join(here, 'test'), join(tmp, 'test'), { recursive: true });
    const result = spawnSync('npx', ['--prefix', join(repo, 'docker/tools/build'), 'devcontainer', 'features', 'test',
      '--project-folder', tmp, ...args], { stdio: 'inherit' });
    return result.status ?? 1;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
