import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  HarnessConfigError, claudeConfigFile, codexConfigFile, editOpenCodeConfig, readClaudeServers, readCodexConfig, readOpenCodeConfig,
  readVibeConfig, readVibeServers, vibeConfigFile, writeCodexConfig,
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

test('the config files honor CLAUDE_CONFIG_DIR and CODEX_HOME as the CLIs do', () => {
  assert.equal(claudeConfigFile('/home/dev'), '/home/dev/.claude.json');
  assert.equal(claudeConfigFile('/home/dev', {}), '/home/dev/.claude.json');
  assert.equal(claudeConfigFile('/home/dev', { CLAUDE_CONFIG_DIR: '' }), '/home/dev/.claude.json');
  assert.equal(claudeConfigFile('/home/dev', { CLAUDE_CONFIG_DIR: '/logs/agent/sessions' }), '/logs/agent/sessions/.claude.json');
  assert.equal(codexConfigFile('/home/dev'), '/home/dev/.codex/config.toml');
  assert.equal(codexConfigFile('/home/dev', { CODEX_HOME: '' }), '/home/dev/.codex/config.toml');
  assert.equal(codexConfigFile('/home/dev', { CODEX_HOME: '/tmp/codex-acp-home' }), '/tmp/codex-acp-home/config.toml');
});

test('readClaudeServers with CLAUDE_CONFIG_DIR reads that directory and names its file', t => {
  const home = tempHome(t);
  const dir = tempHome(t);
  writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { home: { command: '/h' } } }));
  writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ mcpServers: { p: { command: '/x' } } }));
  assert.deepEqual(readClaudeServers(home, { CLAUDE_CONFIG_DIR: dir }), { p: { command: '/x' } });
  writeFileSync(path.join(dir, '.claude.json'), '{ broken');
  assert.throws(() => readClaudeServers(home, { CLAUDE_CONFIG_DIR: dir }),
    error => error instanceof HarnessConfigError && error.message.startsWith(`${dir}/.claude.json is not valid JSON`));
});

test('readCodexConfig and writeCodexConfig with CODEX_HOME use that directory and name its file', t => {
  const home = tempHome(t);
  const codexHome = path.join(tempHome(t), 'codex-acp-home');
  const env = { CODEX_HOME: codexHome };
  writeCodexConfig(home, { model: 'x' }, env);
  assert.match(readFileSync(path.join(codexHome, 'config.toml'), 'utf8'), /model = "x"/);
  assert.deepEqual(readCodexConfig(home, env), { model: 'x' });
  assert.deepEqual(readCodexConfig(home), {});
  writeFileSync(path.join(codexHome, 'config.toml'), '[broken');
  assert.throws(() => readCodexConfig(home, env),
    error => error instanceof HarnessConfigError && error.message.startsWith(`${codexHome}/config.toml is not valid TOML`));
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

test('vibeConfigFile honors VIBE_HOME as Vibe does', () => {
  assert.equal(vibeConfigFile('/h', {}), '/h/.vibe/config.toml');
  assert.equal(vibeConfigFile('/h'), '/h/.vibe/config.toml');
  assert.equal(vibeConfigFile('/h', { VIBE_HOME: '' }), '/h/.vibe/config.toml');
  assert.equal(vibeConfigFile('/h', { VIBE_HOME: '/x' }), '/x/config.toml');
});

test('readVibeServers keys the mcp_servers array by name; missing is empty', t => {
  const home = tempHome(t);
  assert.deepEqual(readVibeServers(home), {});
  assert.deepEqual(readVibeConfig(home), {});
  mkdirSync(path.join(home, '.vibe'));
  writeFileSync(path.join(home, '.vibe', 'config.toml'),
    'active_model = "m"\n\n[[mcp_servers]]\nname = "a"\ntransport = "stdio"\ncommand = "c"\nargs = []\n');
  assert.deepEqual(readVibeServers(home), { a: { transport: 'stdio', command: 'c', args: [] } });
  assert.equal(readVibeConfig(home).active_model, 'm');
  writeFileSync(path.join(home, '.vibe', 'config.toml'), 'mcp_servers = []\n');
  assert.deepEqual(readVibeServers(home), {});
});

test('readVibeServers: invalid TOML or a non-array mcp_servers throws HarnessConfigError naming ~/.vibe/config.toml', t => {
  const home = tempHome(t);
  mkdirSync(path.join(home, '.vibe'));
  writeFileSync(path.join(home, '.vibe', 'config.toml'), '[[mcp_servers]\nname = ');
  assert.throws(() => readVibeServers(home), error => error instanceof HarnessConfigError && /~\/\.vibe\/config\.toml/.test(error.message));
  writeFileSync(path.join(home, '.vibe', 'config.toml'), '[mcp_servers]\na = 1\n');
  assert.throws(() => readVibeServers(home),
    error => error instanceof HarnessConfigError && /~\/\.vibe\/config\.toml mcp_servers/.test(error.message));
});

test('readVibeServers with VIBE_HOME reads that directory and names its file', t => {
  const home = tempHome(t);
  const vibeHome = path.join(tempHome(t), 'vibe-acp-home');
  mkdirSync(vibeHome);
  writeFileSync(path.join(vibeHome, 'config.toml'), '[[mcp_servers]]\nname = "p"\ntransport = "stdio"\ncommand = "/x"\n');
  assert.deepEqual(readVibeServers(home, { VIBE_HOME: vibeHome }), { p: { transport: 'stdio', command: '/x' } });
  assert.deepEqual(readVibeServers(home), {});
  writeFileSync(path.join(vibeHome, 'config.toml'), '[broken');
  assert.throws(() => readVibeServers(home, { VIBE_HOME: vibeHome }),
    error => error instanceof HarnessConfigError && error.message.startsWith(`${vibeHome}/config.toml is not valid TOML`));
});
