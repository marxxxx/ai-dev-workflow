import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEVCONTAINER_FILE } from './constants.mjs';
import { HARNESS_TABLE, HARNESS_IDS, DEFAULT_HARNESSES, harnessFeatureWarnings, harnessOfPlatform, selectedHarnesses, validateHarnesses } from './harnesses.mjs';

const ALL = ['claude-code', 'codex', 'opencode'];

test('the table lists the four harnesses in order', () => {
  assert.deepEqual(HARNESS_IDS, [...ALL, 'vibe']);
  assert.equal(HARNESS_TABLE['claude-code'].platform, 'claude');
  assert.equal(HARNESS_TABLE['claude-code'].showMe, '.claude/skills/show-me/SKILL.md');
  assert.equal(HARNESS_TABLE.opencode.showMe, '.agents/skills/show-me/SKILL.md');
});

test('the vibe row shares the .agents show-me copy and installs the mistral-vibe Feature', () => {
  assert.deepEqual(HARNESS_TABLE.vibe, { platform: 'vibe', feature: 'mistral-vibe', skillsAgent: 'codex', showMe: '.agents/skills/show-me/SKILL.md' });
  assert.equal(harnessOfPlatform('vibe'), 'vibe');
});

test('a missing selection means the three default harnesses, not vibe', () => {
  assert.deepEqual(DEFAULT_HARNESSES, ALL);
  assert.deepEqual(selectedHarnesses({}), DEFAULT_HARNESSES);
  assert.deepEqual(selectedHarnesses({ harnesses: ['vibe'] }), ['vibe']);
});

test('selectedHarnesses defaults to all and returns a given selection', () => {
  assert.deepEqual(selectedHarnesses(null), ALL);
  assert.deepEqual(selectedHarnesses({}), ALL);
  assert.deepEqual(selectedHarnesses({ harnesses: ['codex'] }), ['codex']);
});

test('validateHarnesses rejects non-arrays, empty, unknown and repeated ids', () => {
  for (const bad of ['codex', [], ['claude'], ['codex', 'codex']]) {
    assert.throws(() => validateHarnesses(bad), (e) =>
      e.message.startsWith('.adw/project.json: "harnesses" must be') && /claude-code, codex, opencode, vibe/.test(e.message));
  }
});

test('harnessOfPlatform maps a platform to its harness id', () => {
  assert.equal(harnessOfPlatform('claude'), 'claude-code');
  assert.throws(() => harnessOfPlatform('vim'));
});

test('harnessFeatureWarnings compares devcontainer.json Features with the selection', () => {
  const reg = 'ghcr.io/x/y';
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adw-hw-'));
  const write = (text) => {
    fs.mkdirSync(path.join(root, '.devcontainer'), { recursive: true });
    fs.writeFileSync(path.join(root, '.devcontainer/devcontainer.json'), text);
  };
  const feats = (...ids) => `{\n"features": {\n${ids.map((i) => `"${reg}/${i}:1.0.0": {}`).join(',\n')}\n}\n}`;
  try {
    assert.deepEqual(harnessFeatureWarnings(root, ALL, reg), []);
    write(feats('claude-code', 'codex'));
    assert.deepEqual(harnessFeatureWarnings(root, ['claude-code'], reg), [
      'Note: .devcontainer/devcontainer.json installs the codex Feature, but "harnesses" does not select codex; remove it from devcontainer.json.']);
    assert.deepEqual(harnessFeatureWarnings(root, ALL, reg), [
      'Note: "harnesses" selects opencode, but .devcontainer/devcontainer.json lacks the opencode Feature; add it, or remove opencode from "harnesses".']);
    write(feats('node-stack'));
    assert.deepEqual(harnessFeatureWarnings(root, ALL, reg), []);
    write(`{\n// "${reg}/codex:1.0.0": {}\n"features": {}\n}`);
    assert.deepEqual(harnessFeatureWarnings(root, ALL, reg), []);
    write(`{\n"postCreateCommand": "ls /*",\n"features": {"${reg}/codex:1.0.0": {}} /* c */\n}`);
    assert.deepEqual(harnessFeatureWarnings(root, ['codex'], reg), []);
    assert.deepEqual(harnessFeatureWarnings(root, ['claude-code', 'codex'], reg), [
      'Note: "harnesses" selects claude-code, but .devcontainer/devcontainer.json lacks the claude-code Feature; add it, or remove claude-code from "harnesses".']);
    assert.deepEqual(harnessFeatureWarnings(root, ['claude-code'], reg).length, 2);
    write('{ not json');
    assert.deepEqual(harnessFeatureWarnings(root, ALL, reg), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('harnessFeatureWarnings reports a vibe selection whose devcontainer.json lacks the mistral-vibe Feature', () => {
  const reg = 'ghcr.io/x/y';
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adw-hw-'));
  try {
    fs.mkdirSync(path.join(root, '.devcontainer'), { recursive: true });
    const write = (text) => fs.writeFileSync(path.join(root, '.devcontainer/devcontainer.json'), text);
    write(`{"features": {"${reg}/claude-code:1.0.0": {}}}`);
    assert.deepEqual(harnessFeatureWarnings(root, ['claude-code', 'vibe'], reg), [
      'Note: "harnesses" selects vibe, but .devcontainer/devcontainer.json lacks the mistral-vibe Feature; add it, or remove vibe from "harnesses".']);
    write(`{"features": {"${reg}/claude-code:1.0.0": {}, "${reg}/mistral-vibe:1.0.0": {}}}`);
    assert.deepEqual(harnessFeatureWarnings(root, ['claude-code', 'vibe'], reg), []);
    assert.deepEqual(harnessFeatureWarnings(root, ['claude-code'], reg), [
      'Note: .devcontainer/devcontainer.json installs the mistral-vibe Feature, but "harnesses" does not select vibe; remove it from devcontainer.json.']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the hard-coded devcontainer path mirrors DEVCONTAINER_FILE', () => {
  const reg = 'ghcr.io/x/y';
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adw-hw-'));
  try {
    fs.mkdirSync(path.dirname(path.join(root, DEVCONTAINER_FILE)), { recursive: true });
    fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), `{"features": {"${reg}/codex:1.0.0": {}}}`);
    assert.equal(harnessFeatureWarnings(root, ['claude-code'], reg).length, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
