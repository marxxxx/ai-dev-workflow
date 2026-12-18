import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEVCONTAINER_FILE } from './constants.mjs';
import { HARNESS_TABLE, HARNESS_IDS, DEFAULT_HARNESSES, harnessFeatureWarnings, harnessOfPlatform, selectedHarnesses, syncHarnessFeatures, syncHarnessFeaturesText, validateHarnesses } from './harnesses.mjs';
import { parseJsonc } from './jsonc.mjs';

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

const R = 'ghcr.io/marxxxx/ai-dev-workflow';
const FEAT = { registry: R, features: { 'claude-code': '1.0.3', codex: '1.0.3', opencode: '1.0.3', 'mistral-vibe': '1.0.3' } };
const BMWEB = `// header comment
{
  "features": {
    "${R}/toolstack:1.0.20": {},
    "${R}/claude-code:1.0.2": {},
    "${R}/codex:1.0.2": {},
    "${R}/opencode:1.0.2": {},
    "${R}/serena:1.0.5": {}
  },
  "remoteUser": "dev"
}
`;

test('syncHarnessFeaturesText adds the selected and removes the unselected harness Features, keeping every other byte', () => {
  const r = syncHarnessFeaturesText(BMWEB, ['claude-code', 'opencode', 'vibe'], FEAT);
  assert.deepEqual([r.added, r.removed], [['mistral-vibe'], ['codex']]);
  assert.equal(r.text, BMWEB
    .replace(`    "${R}/codex:1.0.2": {},\n`, '')
    .replace(`"${R}/opencode:1.0.2": {},\n`, `"${R}/opencode:1.0.2": {},\n    "${R}/mistral-vibe:1.0.3": {},\n`));
});

test('syncHarnessFeaturesText returns the same text when the Features match the selection', () => {
  const r = syncHarnessFeaturesText(BMWEB, ['claude-code', 'codex', 'opencode'], FEAT);
  assert.equal(r.text, BMWEB);
  assert.deepEqual([r.added, r.removed], [[], []]);
});

test('syncHarnessFeaturesText leaves a file without any harness Feature alone', () => {
  const text = `{ "features": { "${R}/toolstack:1.0.20": {} } }\n`;
  const r = syncHarnessFeaturesText(text, ['vibe'], FEAT);
  assert.equal(r.text, text);
  assert.deepEqual([r.added, r.removed], [[], []]);
});

test('syncHarnessFeaturesText keeps a same-line comment on the anchor line', () => {
  const text = `{\n  "features": {\n    "${R}/codex:1.0.2": {}, // ours\n    "${R}/serena:1.0.5": {}\n  }\n}\n`;
  assert.equal(syncHarnessFeaturesText(text, ['codex', 'vibe'], FEAT).text,
    `{\n  "features": {\n    "${R}/codex:1.0.2": {}, // ours\n    "${R}/mistral-vibe:1.0.3": {},\n    "${R}/serena:1.0.5": {}\n  }\n}\n`);
});

test('syncHarnessFeaturesText adds after a last anchor that carries a same-line comment', () => {
  const text = `{\n  "features": {\n    "${R}/codex:1.0.2": {} // ours\n  }\n}\n`;
  const out = syncHarnessFeaturesText(text, ['codex', 'vibe'], FEAT).text;
  assert.equal(out, `{\n  "features": {\n    "${R}/codex:1.0.2": {}, // ours\n    "${R}/mistral-vibe:1.0.3": {}\n  }\n}\n`);
  parseJsonc(out, 'x');
});

test('syncHarnessFeaturesText removes the last member and its options without a dangling comma', () => {
  const text = `{\n  "features": {\n    "${R}/claude-code:1.0.2": {},\n    "${R}/codex:1.0.2": {\n      "version": "0.1.0"\n    }\n  }\n}\n`;
  const r = syncHarnessFeaturesText(text, ['claude-code'], FEAT);
  assert.equal(r.text, `{\n  "features": {\n    "${R}/claude-code:1.0.2": {}\n  }\n}\n`);
  parseJsonc(r.text, 'x');
});

test('syncHarnessFeaturesText removes a member of a one-line features object', () => {
  const text = `{ "features": { "${R}/codex:1.0.2": {}, "${R}/claude-code:1.0.2": {} } }\n`;
  assert.equal(syncHarnessFeaturesText(text, ['claude-code'], FEAT).text, `{ "features": { "${R}/claude-code:1.0.2": {} } }\n`);
});

test('syncHarnessFeaturesText puts the new Feature where the only old one was', () => {
  const text = `{\n  "features": {\n    "${R}/toolstack:1.0.20": {},\n    "${R}/codex:1.0.2": {},\n    "${R}/serena:1.0.5": {}\n  }\n}\n`;
  assert.equal(syncHarnessFeaturesText(text, ['vibe'], FEAT).text,
    `{\n  "features": {\n    "${R}/toolstack:1.0.20": {},\n    "${R}/mistral-vibe:1.0.3": {},\n    "${R}/serena:1.0.5": {}\n  }\n}\n`);
});

test('syncHarnessFeaturesText uses the file line ending', () => {
  const crlf = BMWEB.replace(/\n/g, '\r\n');
  const out = syncHarnessFeaturesText(crlf, ['claude-code', 'codex', 'opencode', 'vibe'], FEAT).text;
  assert.equal(out, crlf.replace(`"${R}/opencode:1.0.2": {},\r\n`, `"${R}/opencode:1.0.2": {},\r\n    "${R}/mistral-vibe:1.0.3": {},\r\n`));
});

test('syncHarnessFeaturesText throws when the Feature to add has no pin', () => {
  assert.throws(() => syncHarnessFeaturesText(BMWEB, ['vibe'], { registry: R, features: {} }), /mistral-vibe/);
});

test('syncHarnessFeatures writes only a changed, parseable devcontainer.json', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adw-hs-'));
  try {
    const file = path.join(root, DEVCONTAINER_FILE);
    const selection = ['claude-code', 'opencode', 'vibe'];
    assert.deepEqual(syncHarnessFeatures(root, selection, FEAT), { added: [], removed: [] });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{ broken');
    assert.deepEqual(syncHarnessFeatures(root, selection, FEAT), { added: [], removed: [] });
    assert.equal(fs.readFileSync(file, 'utf8'), '{ broken');
    fs.writeFileSync(file, BMWEB);
    assert.deepEqual(syncHarnessFeatures(root, selection, FEAT), { added: ['mistral-vibe'], removed: ['codex'] });
    assert.equal(fs.readFileSync(file, 'utf8'), syncHarnessFeaturesText(BMWEB, selection, FEAT).text);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
