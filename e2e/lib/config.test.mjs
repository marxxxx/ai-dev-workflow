import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { STACKS } from '../../agent-src/lib/container.mjs';
import { loadConfig, configHash, harnessVersion } from './config.mjs';

test('loadConfig reads e2e/config.json and adds the repo root', () => {
  const config = loadConfig();
  assert.equal(config.repetitions, 3);
  assert.deepEqual(Object.keys(config.harnesses), ['claude-code', 'codex', 'opencode', 'vibe']);
  assert.ok(path.isAbsolute(config.root));
});

test('configHash ignores root and is stable', () => {
  const a = { schema: 1, root: '/a', x: { b: 1, a: 2 } };
  const b = { x: { a: 2, b: 1 }, schema: 1, root: '/b' };
  assert.equal(configHash(a), configHash(b));
  assert.notEqual(configHash(a), configHash({ ...a, schema: 2 }));
});

test('harnessVersion reads the pin from the inventory', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'adw-e2e-'));
  try {
    const inv = path.join(dir, 'inventory.json');
    writeFileSync(inv, JSON.stringify({ harnessNpmPackages: { '@openai/codex': '0.161.0' } }));
    const config = { harnesses: { codex: { inventoryPackage: '@openai/codex' } } };
    assert.equal(harnessVersion(config, 'codex', inv), '0.161.0');
    assert.throws(() => harnessVersion(config, 'opencode', inv), /unknown harness/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('harnessVersion reads a PyPI harness pin from harnessPyPackages', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'adw-e2e-'));
  try {
    const inv = path.join(dir, 'inventory.json');
    writeFileSync(inv, JSON.stringify({ harnessNpmPackages: { '@openai/codex': '0.161.0' }, harnessPyPackages: { 'mistral-vibe': '3.2.4' } }));
    const config = { harnesses: { vibe: { inventoryPackage: 'mistral-vibe' }, codex: { inventoryPackage: '@openai/codex' } } };
    assert.equal(harnessVersion(config, 'vibe', inv), '3.2.4');
    assert.equal(harnessVersion(config, 'codex', inv), '0.161.0');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the vibe harness runs the pinned mistral-vibe on Vibe\'s built-in model key', () => {
  const config = loadConfig();
  const inventory = JSON.parse(readFileSync(path.join(config.root, 'docker/tools/inventory.json'), 'utf8'));
  assert.equal(harnessVersion(config, 'vibe'), inventory.harnessPyPackages['mistral-vibe']);
  assert.deepEqual(config.harnesses.vibe, { agent: 'agents.vibe_subscription:VibeSubscription', inventoryPackage: 'mistral-vibe',
    model: 'mistral-large-4-0', agentKwargs: {} });
});

// The demo project of a task is set up with `adw init` on its stack.
test('every task names a stack adw init offers and its test command', () => {
  for (const [name, task] of Object.entries(loadConfig().tasks)) {
    assert.ok(STACKS.includes(task.stack), `${name}: ${task.stack}`);
    assert.ok(task.testCommand, `${name}: testCommand`);
  }
});

// Each Feature that brings an MCP server registers it in its features.d marker, written by its install.sh.
test('mcpServers lists every MCP server a Feature registers', () => {
  const config = loadConfig();
  const src = path.join(config.root, 'features/src');
  const registered = readdirSync(src).filter((id) => existsSync(path.join(src, id, 'install.sh')))
    .flatMap((id) => [...readFileSync(path.join(src, id, 'install.sh'), 'utf8').matchAll(/mcp:\s*\{\s*name:\s*"([^"]+)"/g)].map((m) => m[1]));
  assert.deepEqual([...config.mcpServers].sort(), registered.sort());
});
