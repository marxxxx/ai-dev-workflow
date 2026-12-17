// Readers and writers for the harnesses' user configs. A missing file is empty; an invalid one
// throws a HarnessConfigError naming it, so adw-configure fails that harness only.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

// In the container, node_modules next to lib/ links to the toolstack npm tree.
const require = createRequire(import.meta.url);
const { parse: parseToml, stringify: stringifyToml } = require('smol-toml');
const { applyEdits, modify, parse: parseJsonc, printParseErrorCode } = require('jsonc-parser');

export class HarnessConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'HarnessConfigError';
  }
}

export const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function expectObject(value, label) {
  if (!isObject(value)) throw new HarnessConfigError(`${label} must hold an object`);
  return value;
}

// Temporary names are unique: containers sharing a state volume may start concurrently. The
// harness homes are links into the state volume, so the rename happens next to the real file.
export function atomicWrite(file, content) {
  const target = existsSync(file) ? realpathSync(file) : file;
  mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.tmp-${randomUUID()}`;
  writeFileSync(temporary, content, { mode: 0o600 });
  renameSync(temporary, target);
}

export function deepSort(value) {
  if (Array.isArray(value)) return value.map(deepSort);
  if (!value || typeof value !== 'object' || value instanceof Date) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, deepSort(value[key])]));
}

export function readJson(file, label = file) {
  if (!existsSync(file)) return undefined;
  try { return JSON.parse(readFileSync(file, 'utf8')); }
  catch (error) { throw new HarnessConfigError(`${label} is not valid JSON: ${error.message}`); }
}

export function readJsonc(text, label) {
  const errors = [];
  const value = parseJsonc(text, errors, { allowTrailingComma: true });
  if (errors.length) {
    const first = errors[0];
    throw new HarnessConfigError(`${label} is not valid JSONC at offset ${first.offset}: ${printParseErrorCode(first.error)}`);
  }
  return value;
}

// smol-toml returns null-prototype objects; plain ones compare equal to the definitions.
function plain(value) {
  if (Array.isArray(value)) return value.map(plain);
  if (!value || typeof value !== 'object' || value instanceof Date) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)]));
}

export function readToml(file, label = file) {
  if (!existsSync(file)) return {};
  try { return plain(parseToml(readFileSync(file, 'utf8'))); }
  catch (error) { throw new HarnessConfigError(`${label} is not valid TOML: ${error.message}`); }
}

// env holds CLAUDE_CONFIG_DIR, CODEX_HOME and VIBE_HOME, which the CLIs honor: with CLAUDE_CONFIG_DIR set,
// Claude Code keeps .claude.json (the user-scope MCP servers) and plugins/ in that directory; Codex keeps
// config.toml in CODEX_HOME, Vibe in VIBE_HOME. Unset or empty means the default below home.
export function claudeConfigFile(home, env = {}) {
  return env.CLAUDE_CONFIG_DIR ? path.join(path.resolve(env.CLAUDE_CONFIG_DIR), '.claude.json') : path.join(home, '.claude.json');
}

export function codexConfigFile(home, env = {}) {
  return path.join(env.CODEX_HOME ? path.resolve(env.CODEX_HOME) : path.join(home, '.codex'), 'config.toml');
}

// Vibe's home: config.toml, trusted_folders.toml and plugins/ live there.
export function vibeHome(home, env = {}) {
  return env.VIBE_HOME ? path.resolve(env.VIBE_HOME) : path.join(home, '.vibe');
}

export function vibeConfigFile(home, env = {}) {
  return path.join(vibeHome(home, env), 'config.toml');
}

// ~/… for a file below home, else the full path.
export function homeLabel(home, file) {
  const relative = path.relative(home, file);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? `~/${relative}` : file;
}

export function readClaudeServers(home, env = {}) {
  const file = claudeConfigFile(home, env);
  const name = homeLabel(home, file);
  const config = expectObject(readJson(file, name) ?? {}, name);
  return expectObject(config.mcpServers ?? {}, `${name} mcpServers`);
}

export function readCodexConfig(home, env = {}) {
  const file = codexConfigFile(home, env);
  return readToml(file, homeLabel(home, file));
}

export function writeCodexConfig(home, value, env = {}) {
  atomicWrite(codexConfigFile(home, env), stringifyToml(value));
}

export function readVibeConfig(home, env = {}) {
  const file = vibeConfigFile(home, env);
  return readToml(file, homeLabel(home, file));
}

// Vibe keeps its MCP servers as an array of tables ([[mcp_servers]]); keyed by name here, without it.
export function readVibeServers(home, env = {}) {
  const file = vibeConfigFile(home, env);
  const name = homeLabel(home, file);
  const servers = readToml(file, name).mcp_servers ?? [];
  if (!Array.isArray(servers)) throw new HarnessConfigError(`${name} mcp_servers must be an array of tables ([[mcp_servers]])`);
  const byName = {};
  for (const { name: server, ...entry } of servers.filter(isObject)) {
    if (typeof server === 'string' && !Object.hasOwn(byName, server)) byName[server] = entry;
  }
  return byName;
}

// OpenCode 2 reads both; `opencode mcp add --global` writes to the one that exists, opencode.json first.
export function readOpenCodeConfig(home) {
  const dir = path.join(home, '.config', 'opencode');
  const file = ['opencode.json', 'opencode.jsonc'].map(name => path.join(dir, name)).find(existsSync)
    ?? path.join(dir, 'opencode.json');
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const label = `~/.config/opencode/${path.basename(file)}`;
  const value = text.trim() ? expectObject(readJsonc(text, label), label) : {};
  return { file, value, text };
}

// A targeted edit that keeps comments and formatting; value undefined removes the entry, and
// { isArrayInsertion: true } with index -1 appends to an array.
export function editOpenCodeConfig(text, jsonPath, value, options = {}) {
  const source = text.trim() ? text : '{}\n';
  const edits = modify(source, jsonPath, value, { ...options, formattingOptions: { insertSpaces: true, tabSize: 2, eol: '\n' } });
  return applyEdits(source, edits);
}
