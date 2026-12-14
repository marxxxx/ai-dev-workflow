// Startup hook (startup.d/20-serena-home): prepares SERENA_HOME for the remote user on every start.
// It copies the managed serena_config.yml into it and links the language servers the Feature
// provisioned read-only under /opt/serena-runtime/ls, so Serena works offline and in a fresh home.
import { randomUUID } from 'node:crypto';
import {
  existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const RUNTIME = '/opt/serena-runtime';

// Temporary names are unique: containers sharing the state volume start concurrently.
function atomicWrite(file, content) {
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${randomUUID()}`;
  writeFileSync(temporary, content, { mode: 0o600 });
  renameSync(temporary, file);
}

const lstatSafe = file => { try { return lstatSync(file); } catch { return undefined; } };
const readlinkSafe = file => { try { return readlinkSync(file); } catch { return undefined; } };

// The Feature provisions language servers read-only under <source>/<Class>/<package>; Serena
// looks for them below $SERENA_HOME/language_servers/static/<Class>/ and downloads what is
// missing. Only packages are linked: Serena writes logs into the class directory itself.
export function linkLanguageServers(source, serenaHome) {
  if (!existsSync(source)) return;
  const staticRoot = path.join(serenaHome, 'language_servers', 'static');
  for (const className of readdirSync(source)) {
    const provisioned = path.join(source, className);
    const classDir = path.join(staticRoot, className);
    mkdirSync(classDir, { recursive: true });
    const packages = new Set(readdirSync(provisioned));
    for (const entry of readdirSync(classDir)) {
      const link = path.join(classDir, entry);
      if (!packages.has(entry) && readlinkSafe(link)?.startsWith(`${provisioned}${path.sep}`) && !existsSync(link)) {
        // Another container may have removed it.
        try { unlinkSync(link); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
    }
    for (const entry of packages) {
      const target = path.join(provisioned, entry);
      const link = path.join(classDir, entry);
      const current = lstatSafe(link);
      if (current && !current.isSymbolicLink()) continue;
      if (current && readlinkSafe(link) === target) continue;
      const temporary = `${link}.tmp-${randomUUID()}`;
      symlinkSync(target, temporary, 'dir');
      renameSync(temporary, link);
    }
  }
}

export function prepareHome({ serenaHome, configFile = `${RUNTIME}/serena_config.yml`, languageServers = `${RUNTIME}/ls` }) {
  if (!existsSync(configFile)) throw new Error(`managed Serena configuration is missing: ${configFile}`);
  mkdirSync(serenaHome, { recursive: true });
  atomicWrite(path.join(serenaHome, 'serena_config.yml'), readFileSync(configFile, 'utf8'));
  linkLanguageServers(languageServers, serenaHome);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const home = process.env.HOME || os.homedir();
  prepareHome({ serenaHome: process.env.SERENA_HOME || path.join(home, '.cache', 'ai-dev-workflow', 'serena') });
}
