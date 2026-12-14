// Regenerates the compose fixtures of devcontainer-migrate.test.mjs from their sources:
//   node agent-src/lib/fixtures/regenerate.mjs
// For each <name>/ project it runs what the old launcher ran, with every overlay present in
// <name>/.adw/ (base, certs, dind, dind-certs, in the launcher's order):
//   docker compose --project-directory <name> -f <name>/.adw/compose.yml [-f …] \
//     config --no-interpolate --format json
// and writes <name>.json with the absolute project directory replaced by /p.
// Sources: compose-template/ holds the init templates of agent-src/container/ as rendered for a
// generic project named "fixture" (commit 0873997); compose-dotnet-dind/ the first templates
// (2dd0c3b, dind a5215e5) on the dotnet image plus TZ; compose-sidecars/ is hand-written.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OVERLAYS = ['compose.yml', 'compose.certs.yml', 'compose.dind.yml', 'compose.dind-certs.yml'];

for (const name of ['compose-template', 'compose-sidecars', 'compose-dotnet-dind']) {
  const dir = path.join(HERE, name);
  const files = OVERLAYS.map((f) => path.join(dir, '.adw', f)).filter((f) => fs.existsSync(f));
  const out = execFileSync('docker', [
    'compose', '--project-directory', dir, ...files.flatMap((f) => ['-f', f]),
    'config', '--no-interpolate', '--format', 'json',
  ], { encoding: 'utf8' });
  const json = JSON.stringify(JSON.parse(out.split(dir).join('/p')), null, 2);
  fs.writeFileSync(path.join(HERE, `${name}.json`), `${json}\n`);
  console.log(`${name}.json (${files.map((f) => path.basename(f)).join(', ')})`);
}
