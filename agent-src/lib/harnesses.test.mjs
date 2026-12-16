import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HARNESS_TABLE, HARNESS_IDS, harnessOfPlatform, selectedHarnesses, validateHarnesses } from './harnesses.mjs';

const ALL = ['claude-code', 'codex', 'opencode'];

test('the table lists the three harnesses in order', () => {
  assert.deepEqual(HARNESS_IDS, ALL);
  assert.equal(HARNESS_TABLE['claude-code'].platform, 'claude');
  assert.equal(HARNESS_TABLE['claude-code'].showMe, '.claude/skills/show-me/SKILL.md');
  assert.equal(HARNESS_TABLE.opencode.showMe, '.agents/skills/show-me/SKILL.md');
});

test('selectedHarnesses defaults to all and returns a given selection', () => {
  assert.deepEqual(selectedHarnesses(null), ALL);
  assert.deepEqual(selectedHarnesses({}), ALL);
  assert.deepEqual(selectedHarnesses({ harnesses: ['codex'] }), ['codex']);
});

test('validateHarnesses rejects non-arrays, empty, unknown and repeated ids', () => {
  for (const bad of ['codex', [], ['claude'], ['codex', 'codex']]) {
    assert.throws(() => validateHarnesses(bad), (e) =>
      e.message.startsWith('.adw/project.json: "harnesses" must be') && /claude-code, codex, opencode/.test(e.message));
  }
});

test('harnessOfPlatform maps a platform to its harness id', () => {
  assert.equal(harnessOfPlatform('claude'), 'claude-code');
  assert.throws(() => harnessOfPlatform('vim'));
});

test('harnessFeatureWarnings compares devcontainer.json Features with the selection', async () => {
  const { harnessFeatureWarnings } = await import('./harnesses.mjs');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const reg = 'ghcr.io/x/y';
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adw-hw-'));
  const write = (text) => {
    fs.mkdirSync(path.join(root, '.devcontainer'), { recursive: true });
    fs.writeFileSync(path.join(root, '.devcontainer/devcontainer.json'), text);
  };
  const feats = (...ids) => `{\n"features": {\n${ids.map((i) => `"${reg}/${i}:1.0.0": {}`).join(',\n')}\n}\n}`;
  assert.deepEqual(harnessFeatureWarnings(root, ALL, reg), []);
  write(feats('claude-code', 'codex'));
  assert.deepEqual(harnessFeatureWarnings(root, ['claude-code'], reg), [
    'Note: .devcontainer/devcontainer.json installs the codex Feature, but "harnesses" does not select codex; remove it from devcontainer.json.']);
  assert.deepEqual(harnessFeatureWarnings(root, ALL, reg), [
    'Note: "harnesses" selects opencode, but .devcontainer/devcontainer.json lacks the opencode Feature; add it.']);
  write(feats('node-stack'));
  assert.deepEqual(harnessFeatureWarnings(root, ALL, reg), []);
  write(`{\n// "${reg}/codex:1.0.0": {}\n"features": {}\n}`);
  assert.deepEqual(harnessFeatureWarnings(root, ALL, reg), []);
  fs.rmSync(root, { recursive: true });
});
