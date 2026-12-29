// Parts of a run's fingerprint (what can change its outcome) and the diff of two of them, which compare shows.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { sha256File, walk } from './fsutil.mjs';

// The version, commit and dirty state of the adw checkout `root`.
export const adwState = (root, exec) => ({ version: JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version,
  sha: exec('git', ['rev-parse', 'HEAD']).trim(), dirty: exec('git', ['status', '--porcelain']).trim() !== '' });

// The adw skill of a project per harness. The harnesses it does not have stay null, so fingerprints remain comparable.
// Vibe reads the .agents skill Codex does: a vibe run records it as skill.vibe, and only a vibe run has that key.
export function skillHashes(project, harness) {
  const skill = (p) => { const f = path.join(project, p, 'skills/adw/SKILL.md'); return existsSync(f) ? sha256File(f) : null; };
  const vibe = harness === 'vibe';
  return { claude: skill('.claude'), codex: vibe ? null : skill('.agents'), opencode: skill('.opencode'),
    ...(vibe ? { vibe: skill('.agents') } : {}), includes: walk(path.join(project, '.agents/includes')).sort().map(sha256File).join(':') };
}

function flatten(obj, prefix = '') {
  return Object.entries(obj ?? {}).flatMap(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v)
    ? flatten(v, `${prefix}${k}.`) : [[`${prefix}${k}`, v]]));
}

export function diffFingerprints(a, b) {
  const fa = Object.fromEntries(flatten(a)); const fb = Object.fromEntries(flatten(b));
  return [...new Set([...Object.keys(fa), ...Object.keys(fb)])].sort()
    .filter((k) => JSON.stringify(fa[k]) !== JSON.stringify(fb[k]))
    .map((key) => ({ key, from: fa[key], to: fb[key] }));
}
