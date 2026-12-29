import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { adwState, diffFingerprints, skillHashes } from './fingerprint.mjs';

const HASH = /^[0-9a-f]{64}$/;

function projectWith(t, files) {
  const dir = mkdtempSync(path.join(tmpdir(), 'adw-e2e-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  }
  return dir;
}

test('adwState names the version, commit and dirty state of the checkout', (t) => {
  const root = projectWith(t, { 'package.json': '{"version":"1.2.3"}' });
  const exec = (status) => (cmd, args) => (args[0] === 'rev-parse' ? 'abc123\n' : status);
  assert.deepEqual(adwState(root, exec('')), { version: '1.2.3', sha: 'abc123', dirty: false });
  assert.equal(adwState(root, exec(' M a\n')).dirty, true);
});

test('skillHashes: a harness the project does not have stays null', (t) => {
  const project = projectWith(t, { '.claude/skills/adw/SKILL.md': 'c', '.agents/includes/ticketing.md': 't' });
  const { claude, includes, ...rest } = skillHashes(project, 'claude-code');
  assert.match(claude, HASH);
  assert.match(includes, HASH);
  assert.deepEqual(rest, { codex: null, opencode: null });
});

test('skillHashes: a vibe run records the .agents skill as skill.vibe, any other harness as skill.codex', (t) => {
  const project = projectWith(t, { '.agents/skills/adw/SKILL.md': 'x', '.opencode/skills/adw/SKILL.md': 'o', '.agents/includes/ticketing.md': 't' });
  const codex = skillHashes(project, 'codex');
  assert.deepEqual(Object.keys(codex), ['claude', 'codex', 'opencode', 'includes']);
  for (const hash of [codex.codex, codex.opencode]) assert.match(hash, HASH);
  const vibe = skillHashes(project, 'vibe');
  assert.deepEqual(Object.keys(vibe), ['claude', 'codex', 'opencode', 'vibe', 'includes']);
  assert.deepEqual([vibe.codex, vibe.vibe], [null, codex.codex]);
});

test('diffFingerprints lists changed dotted keys only', () => {
  const a = { adw: { sha: '1', dirty: false }, skill: { claude: 'h1' }, config: 'c' };
  const b = { adw: { sha: '2', dirty: false }, skill: { claude: 'h2' }, config: 'c' };
  assert.deepEqual(diffFingerprints(a, b), [
    { key: 'adw.sha', from: '1', to: '2' }, { key: 'skill.claude', from: 'h1', to: 'h2' }]);
});
