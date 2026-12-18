import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { TASK_EXCLUDE, buildFingerprint, diffFingerprints } from './fingerprint.mjs';
import { loadConfig } from './config.mjs';

function demoRepo() {
  const d = mkdtempSync(path.join(tmpdir(), 'adw-e2e-'));
  for (const [p, c] of [['.claude/skills/agent-dev/SKILL.md', 'c'], ['.agents/skills/agent-dev/SKILL.md', 'x'],
    ['.opencode/skills/agent-dev/SKILL.md', 'o'], ['.agents/includes/ticketing.md', 't']]) {
    mkdirSync(path.dirname(path.join(d, p)), { recursive: true });
    writeFileSync(path.join(d, p), c);
  }
  return d;
}
const exec = (cmd, args) => {
  const key = `${cmd} ${args.join(' ')}`;
  if (key === 'git rev-parse HEAD') return 'abc123\n';
  if (key === 'git status --porcelain') return '';
  if (key.startsWith('docker image inspect')) return 'sha256:img1\n';
  if (key === 'harbor --version') return '0.24.0\n';
  throw new Error(`unexpected ${key}`);
};

test('fingerprint records versions, hashes and image', () => {
  const repo = demoRepo();
  try {
    const config = loadConfig();
    const fp = buildFingerprint({ config, harness: 'codex', task: 'demo-todo', seed: repo, verifierHash: 'vh', exec });
    assert.equal(fp.adw.sha, 'abc123');
    assert.equal(fp.verifierHash, 'vh');
    assert.deepEqual(fp.models, { target: config.harnesses.codex.model, subagents: null, simulatedUser: config.simulatedUser.model,
      verifier: config.verifier.model, review: config.review.model });
    assert.equal(fp.adw.dirty, false);
    assert.equal(fp.image.id, 'sha256:img1');
    assert.equal(fp.harbor.version, '0.24.0');
    assert.equal(fp.ccusage, config.ccusage.version);
    assert.equal(fp.image.ref, config.tasks['demo-todo'].baseImage);
    assert.match(fp.task, /^[0-9a-f]{64}$/);
    assert.match(fp.skill.claude, /^[0-9a-f]{64}$/);
    assert.match(fp.image.harnessVersion, /^\d+\.\d+\.\d+/);
    assert.match(fp.code.agents, /^[0-9a-f]{64}$/);
    assert.match(fp.code.lib, /^[0-9a-f]{64}$/);
    assert.match(fp.image.superpowers, /^[0-9a-f]{40}$/);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('diffFingerprints lists changed dotted keys only', () => {
  const a = { adw: { sha: '1', dirty: false }, skill: { claude: 'h1' }, config: 'c' };
  const b = { adw: { sha: '2', dirty: false }, skill: { claude: 'h2' }, config: 'c' };
  assert.deepEqual(diffFingerprints(a, b), [
    { key: 'adw.sha', from: '1', to: '2' }, { key: 'skill.claude', from: 'h1', to: 'h2' }]);
});

test('generated agent files and local build output are no part of the task hash', () => {
  for (const p of ['environment/seed/repo/.claude/skills/agent-dev/SKILL.md', 'environment/seed/repo/.mcp.json',
    'environment/seed/repo/src/DemoTodo/bin/Debug/net10.0/DemoTodo.dll', 'environment/seed/repo/obj/project.assets.json',
    'environment/seed/repo/artifacts/bin/x.dll', 'environment/seed/repo/tests/DemoTodo.Tests/TestResults/r.trx']) {
    assert.ok(TASK_EXCLUDE.test(p), p);
  }
  for (const p of ['environment/seed/repo/src/app.mjs', 'environment/seed/repo/src/DemoTodo/Program.cs', 'environment/Dockerfile']) {
    assert.ok(!TASK_EXCLUDE.test(p), p);
  }
});

test('a single-harness seed fingerprints: the absent harnesses are null', () => {
  const d = mkdtempSync(path.join(tmpdir(), 'adw-e2e-'));
  try {
    for (const [p, c] of [['.claude/skills/agent-dev/SKILL.md', 'c'], ['.agents/includes/ticketing.md', 't']]) {
      mkdirSync(path.dirname(path.join(d, p)), { recursive: true });
      writeFileSync(path.join(d, p), c);
    }
    const fp = buildFingerprint({ config: loadConfig(), harness: 'claude-code', task: 'demo-todo', seed: d, verifierHash: 'vh', exec });
    assert.match(fp.skill.claude, /^[0-9a-f]{64}$/);
    assert.equal(fp.skill.codex, null);
    assert.equal(fp.skill.opencode, null);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('a vibe seed records its .agents skill as skill.vibe; the other harnesses keep their skill keys', () => {
  const repo = demoRepo();
  const d = mkdtempSync(path.join(tmpdir(), 'adw-e2e-'));
  try {
    const config = loadConfig();
    const codex = buildFingerprint({ config, harness: 'codex', task: 'demo-todo', seed: repo, verifierHash: 'vh', exec });
    assert.deepEqual(Object.keys(codex.skill), ['claude', 'codex', 'opencode', 'includes']);
    assert.match(codex.skill.codex, /^[0-9a-f]{64}$/);
    for (const [p, c] of [['.agents/skills/agent-dev/SKILL.md', 'v'], ['.agents/includes/ticketing.md', 't']]) {
      mkdirSync(path.dirname(path.join(d, p)), { recursive: true });
      writeFileSync(path.join(d, p), c);
    }
    const vibe = buildFingerprint({ config, harness: 'vibe', task: 'demo-todo', seed: d, verifierHash: 'vh', exec });
    assert.deepEqual(Object.keys(vibe.skill), ['claude', 'codex', 'opencode', 'vibe', 'includes']);
    assert.match(vibe.skill.vibe, /^[0-9a-f]{64}$/);
    assert.equal(vibe.skill.codex, null);
    assert.equal(vibe.image.harnessVersion, JSON.parse(readFileSync(path.join(config.root, 'docker/tools/inventory.json'), 'utf8')).harnessPyPackages['mistral-vibe']);
    assert.equal(vibe.models.target, config.harnesses.vibe.model);
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(d, { recursive: true, force: true }); }
});
