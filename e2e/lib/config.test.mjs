import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { STACKS } from '../../agent-src/lib/container.mjs';
import { loadConfig, configHash } from './config.mjs';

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
