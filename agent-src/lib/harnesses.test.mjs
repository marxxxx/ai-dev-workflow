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
