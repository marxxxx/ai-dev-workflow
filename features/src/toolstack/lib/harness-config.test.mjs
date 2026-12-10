import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  HarnessConfigError, editOpenCodeConfig, readClaudeServers, readCodexConfig, readOpenCodeConfig, writeCodexConfig,
} from './harness-config.mjs';

function tempHome(t) {
  const home = mkdtempSync(path.join(tmpdir(), 'adw-harness-config-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

test('readClaudeServers: a missing ~/.claude.json is empty', t => {
  assert.deepEqual(readClaudeServers(tempHome(t)), {});
});

test('readClaudeServers reads mcpServers', t => {
  const home = tempHome(t);
  writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { p: { command: '/x' } }, other: 1 }));
  assert.deepEqual(readClaudeServers(home), { p: { command: '/x' } });
});

test('readClaudeServers: invalid JSON throws HarnessConfigError naming ~/.claude.json', t => {
  const home = tempHome(t);
  writeFileSync(path.join(home, '.claude.json'), '{ broken');
  assert.throws(() => readClaudeServers(home), error => error instanceof HarnessConfigError && /~\/\.claude\.json/.test(error.message));
});

test('readCodexConfig: missing is empty; writeCodexConfig round-trips through the linked directory', t => {
  const home = tempHome(t);
  assert.deepEqual(readCodexConfig(home), {});
  // ~/.codex is a link into the state volume.
  mkdirSync(path.join(home, 'state-codex'));
  symlinkSync(path.join(home, 'state-codex'), path.join(home, '.codex'));
  writeCodexConfig(home, { model: 'x', mcp_servers: { p: { command: '/x', args: [], tool_timeout_sec: 300 } } });
  assert.deepEqual(readCodexConfig(home), { model: 'x', mcp_servers: { p: { command: '/x', args: [], tool_timeout_sec: 300 } } });
  assert.match(readFileSync(path.join(home, 'state-codex', 'config.toml'), 'utf8'), /tool_timeout_sec = 300/);
});

test('readCodexConfig: invalid TOML names ~/.codex/config.toml', t => {
  const home = tempHome(t);
  mkdirSync(path.join(home, '.codex'));
  writeFileSync(path.join(home, '.codex', 'config.toml'), '[broken');
  assert.throws(() => readCodexConfig(home), error => error instanceof HarnessConfigError && /~\/\.codex\/config\.toml/.test(error.message));
});

test('readOpenCodeConfig: opencode.json first, then opencode.jsonc, missing is empty', t => {
  const home = tempHome(t);
  const dir = path.join(home, '.config', 'opencode');
  assert.deepEqual(readOpenCodeConfig(home), { file: path.join(dir, 'opencode.json'), value: {}, text: '' });
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'opencode.jsonc'), '{\n  // mine\n  "theme": "x",\n}\n');
  assert.equal(readOpenCodeConfig(home).file, path.join(dir, 'opencode.jsonc'));
  assert.deepEqual(readOpenCodeConfig(home).value, { theme: 'x' });
  writeFileSync(path.join(dir, 'opencode.json'), '{ "theme": "y" }');
  assert.equal(readOpenCodeConfig(home).file, path.join(dir, 'opencode.json'));
  writeFileSync(path.join(dir, 'opencode.json'), '{ "theme": ');
  assert.throws(() => readOpenCodeConfig(home), error => error instanceof HarnessConfigError && /~\/\.config\/opencode\/opencode\.json\b/.test(error.message));
});

test('editOpenCodeConfig keeps comments', () => {
  const text = '{\n  // my theme\n  "theme": "x",\n  "mcp": { "servers": { "p": { "type": "local" }, "mine": { "type": "local" } } }\n}\n';
  const removed = editOpenCodeConfig(text, ['mcp', 'servers', 'p'], undefined);
  assert.match(removed, /\/\/ my theme/);
  assert.doesNotMatch(removed, /"p"/);
  assert.match(removed, /"mine"/);
  const added = editOpenCodeConfig('', ['plugins'], ['/opt/superpowers']);
  assert.deepEqual(JSON.parse(added), { plugins: ['/opt/superpowers'] });
});
