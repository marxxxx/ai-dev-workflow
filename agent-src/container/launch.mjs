// Runtime template of the generated launcher (shipped as-is; Node builtins only).

import fs from 'node:fs';
import path from 'node:path';

const CERT_EXT = /\.(crt|pem|cer|cert)$/i;

/**
 * Mirror the certificate files (*.crt, *.pem, *.cer, *.cert, any case, top level) of `caDir` into
 * `destDir`: copy what is new or changed, remove what is gone from `caDir`. Other files in `destDir`
 * (.gitkeep) stay; `.gitkeep` is created when missing. Throws when `caDir` is not an existing
 * absolute directory.
 */
export function syncCerts(caDir, destDir) {
  if (!caDir || !path.isAbsolute(caDir) || !fs.statSync(caDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`AGENT_CA_DIR=${caDir} is not an existing absolute directory`);
  }
  fs.mkdirSync(destDir, { recursive: true });
  const certs = (dir) => fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && CERT_EXT.test(e.name)).map((e) => e.name);
  const source = certs(caDir);
  const copied = [];
  const removed = [];
  for (const name of source) {
    const from = path.join(caDir, name);
    const to = path.join(destDir, name);
    if (fs.existsSync(to) && fs.readFileSync(from).equals(fs.readFileSync(to))) continue;
    fs.copyFileSync(from, to);
    copied.push(name);
  }
  for (const name of certs(destDir)) {
    if (source.includes(name)) continue;
    fs.rmSync(path.join(destDir, name));
    removed.push(name);
  }
  const keep = path.join(destDir, '.gitkeep');
  if (!fs.existsSync(keep)) fs.writeFileSync(keep, '');
  return { copied, removed };
}
