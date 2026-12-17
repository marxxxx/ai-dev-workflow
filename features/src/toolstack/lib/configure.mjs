// adw-configure: registers the MCP servers and plugins of the installed Features with each
// installed harness through the harness's own CLI. The Features drop markers into features.d;
// managed.json in the state volume records what adw registered, so only those entries are ever
// replaced or removed, and nothing is written when nothing differs. It also does the rest of the
// runtime setup (runtime.mjs): legacy-home import, Codex base config, Vibe's workspace trust, startup hooks,
// advisories; registerOnly (`adw-configure --register-only`) does the registration, the Codex base config and
// Vibe's workspace trust only.
//
// Claude, Codex and Vibe register into the config dir their CLIs use: $CLAUDE_CONFIG_DIR, $CODEX_HOME
// and $VIBE_HOME when set (a Harbor ACP target gets its own), else ~/.claude.json, ~/.codex and ~/.vibe.
// managed.json keeps a record per config dir (managedKey): the default dir under the harness name (`mcp.claude`,
// `plugins.codex`), another one under `<harness>@<absolute dir>` (`mcp.claude@/logs/agent/sessions`).
// So a run in one dir never reconciles against another dir's record, and a server the user added
// under a managed name in that dir stays theirs.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  HarnessConfigError, atomicWrite, claudeConfigFile, codexConfigFile, deepSort, editOpenCodeConfig, homeLabel, isObject,
  readClaudeServers, readCodexConfig, readOpenCodeConfig, readVibeServers, vibeConfigFile, vibeHome, writeCodexConfig,
} from './harness-config.mjs';
import {
  CODEX_MARKETPLACE_NAME, claudeMarketplaces, codexMarketplaceRemove, installedPlugins, planPlugins, pluginCommands,
  pluginProblem, staleCodexMarketplace, vibePluginLink, vibePluginLinks, withOpenCodePlugin,
} from './plugins.mjs';
import {
  HOME_ENTRIES, LEGACY_HOME, codexBaseConfig, gitDirOutside, importLegacyHome, runStartupHooks, vibeTrustedFolders,
} from './runtime.mjs';

export const MARKERS_DIR = '/usr/local/share/adw/features.d';
export const STARTUP_DIR = '/usr/local/share/adw/startup.d';
export const STATE_DIR = '/var/lib/adw/state';
export const REMOTE_USER_FILE = '/usr/local/share/adw/remote-user';
export const HARNESSES = ['claude', 'codex', 'opencode', 'vibe'];
// Codex and Vibe start stdio MCP servers with only a few base variables (HOME, PATH, ...), while Claude
// Code and OpenCode pass their whole environment on. Codex gets these by name (env_vars), Vibe through
// MCP_ENV_WRAPPER, so the proxy and the CA bundle for a TLS-inspecting proxy reach every managed server.
export const NETWORK_ENV = ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy',
  'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'REQUESTS_CA_BUNDLE'];
// Vibe has no env_vars and does not expand references in a server's env: its servers start through this
// wrapper, which takes the variables named in ADW_MCP_ENV_VARS from Vibe's environment.
export const MCP_ENV_WRAPPER = '/usr/local/share/adw/bin/adw-mcp-env';

// Server names become CLI arguments and TOML keys; variable names become placeholders.
const SERVER_NAME = /^[A-Za-z0-9_-]+$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

// The Vibe-only server keys a marker may set (mcp.vibe), and their `vibe mcp add` flags.
const VIBE_FLAGS = { tool_timeout_sec: '--tool-timeout-sec' };

const isStrings = value => Array.isArray(value) && value.every(item => typeof item === 'string');
const isEmpty = value => value === undefined
  || (Array.isArray(value) ? value.length === 0 : isObject(value) && Object.keys(value).length === 0);

function markerProblem(marker) {
  if (!isObject(marker) || typeof marker.id !== 'string' || !marker.id) return 'needs an id';
  if (marker.plugin !== undefined) {
    const problem = pluginProblem(marker.plugin);
    if (problem) return problem;
  }
  const { mcp } = marker;
  if (mcp === undefined) return null;
  if (!isObject(mcp)) return 'mcp must be an object';
  if (typeof mcp.name !== 'string' || !SERVER_NAME.test(mcp.name)) return 'mcp.name must be letters, digits, - or _';
  if (typeof mcp.command !== 'string' || !mcp.command) return 'mcp.command must be a path';
  if (mcp.args !== undefined && !isStrings(mcp.args)) return 'mcp.args must be strings';
  if (mcp.env !== undefined && !(isObject(mcp.env)
    && Object.entries(mcp.env).every(([key, value]) => ENV_NAME.test(key) && typeof value === 'string'))) {
    return 'mcp.env must map variable names to strings';
  }
  if (mcp.envVars !== undefined && !(isStrings(mcp.envVars) && mcp.envVars.every(name => ENV_NAME.test(name)))) {
    return 'mcp.envVars must be variable names';
  }
  if (mcp.harnessArgs !== undefined && !(isObject(mcp.harnessArgs) && Object.values(mcp.harnessArgs).every(isStrings))) {
    return 'mcp.harnessArgs must map harnesses to strings';
  }
  if (mcp.codex !== undefined && !isObject(mcp.codex)) return 'mcp.codex must be an object';
  // Each key becomes a `vibe mcp add` flag (VIBE_FLAGS).
  if (mcp.vibe !== undefined && !(isObject(mcp.vibe) && Object.entries(mcp.vibe)
    .every(([key, value]) => Object.hasOwn(VIBE_FLAGS, key) && typeof value === 'number' && value > 0))) {
    return `mcp.vibe may only set ${Object.keys(VIBE_FLAGS).join(', ')} (positive numbers)`;
  }
  return null;
}

export function readMarkers(dir, warn = () => {}) {
  if (!existsSync(dir)) return [];
  const markers = [];
  for (const file of readdirSync(dir).filter(name => name.endsWith('.json')).sort()) {
    let marker;
    try { marker = JSON.parse(readFileSync(path.join(dir, file), 'utf8')); }
    catch (error) { warn(`marker ${file} is not valid JSON (${error.message}); skipped`); continue; }
    const problem = markerProblem(marker);
    if (problem) { warn(`marker ${file}: ${problem}; skipped`); continue; }
    markers.push(marker);
  }
  markers.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const names = new Set();
  return markers.filter(({ id, mcp }) => {
    if (!mcp) return true;
    if (names.has(mcp.name)) { warn(`marker ${id}: MCP server ${mcp.name} is already defined by another marker; skipped`); return false; }
    names.add(mcp.name);
    return true;
  });
}

// The harness-native definition. Environment variables the server needs are referenced by name,
// so no value (secret or not) ever lands in a config file.
export function desiredServers(markers, harness, { workspace, home }) {
  const substitute = value => value.replaceAll('${workspace}', workspace).replaceAll('${home}', home);
  const servers = {};
  for (const { mcp } of markers) {
    if (!mcp) continue;
    const { command } = mcp;
    const args = [...(mcp.args ?? []), ...(mcp.harnessArgs?.[harness] ?? [])].map(substitute);
    const env = Object.fromEntries(Object.entries(mcp.env ?? {}).map(([key, value]) => [key, substitute(value)]));
    const envVars = mcp.envVars ?? [];
    const passed = [...new Set([...envVars, ...NETWORK_ENV])];
    if (harness === 'claude') {
      servers[mcp.name] = {
        type: 'stdio', command, args,
        env: { ...env, ...Object.fromEntries(envVars.map(key => [key, `\${${key}:-}`])) },
      };
    } else if (harness === 'codex') {
      servers[mcp.name] = { command, args, env, env_vars: passed, ...(mcp.codex ?? {}) };
    } else if (harness === 'opencode') {
      servers[mcp.name] = {
        type: 'local', command: [command, ...args],
        environment: { ...env, ...Object.fromEntries(envVars.map(key => [key, `{env:${key}}`])) },
      };
    } else if (harness === 'vibe') {
      servers[mcp.name] = {
        transport: 'stdio', command: MCP_ENV_WRAPPER, args: [command, ...args], env: { ...env, ADW_MCP_ENV_VARS: passed.join(',') },
        ...(mcp.vibe ?? {}),
      };
    } else {
      throw new Error(`unknown harness ${harness}`);
    }
  }
  return servers;
}

export function defHash(def) {
  return `sha256:${createHash('sha256').update(JSON.stringify(deepSort(def))).digest('hex')}`;
}

// Keys a harness adds on its own, and empty values it leaves out, are no difference.
function entryMatches(current, def) {
  if (!isObject(current)) return false;
  return Object.entries(def).every(([key, value]) => (isEmpty(value) ? isEmpty(current[key]) : isDeepStrictEqual(current[key], value)));
}

export function planMcp({ harness, desired, current = {}, managed = {} }) {
  const actions = [];
  const next = {};
  const warnings = [];
  for (const [name, def] of Object.entries(desired)) {
    const hash = defHash(def);
    if (!Object.hasOwn(current, name)) {
      actions.push({ kind: 'add', name, def });
    } else if (!Object.hasOwn(managed, name)) {
      // Equal to adw's own: registered by a run whose record was lost (interrupted, unwritable state); adopted.
      if (!entryMatches(current[name], def)) {
        warnings.push(`${harness}: MCP server ${name} exists and is not managed by adw; left as is`);
        continue;
      }
    } else if (managed[name] !== hash || !entryMatches(current[name], def)) {
      actions.push({ kind: 'replace', name, def });
    }
    next[name] = hash;
  }
  for (const name of Object.keys(managed)) {
    if (!Object.hasOwn(desired, name) && Object.hasOwn(current, name)) actions.push({ kind: 'remove', name });
  }
  return { actions, managed: next, warnings };
}

export function mcpCommands(harness, action) {
  const { kind, name, def } = action;
  if (harness === 'claude') {
    const remove = ['claude', 'mcp', 'remove', '-s', 'user', name];
    const add = ['claude', 'mcp', 'add-json', '--scope', 'user', name, JSON.stringify(def)];
    return kind === 'remove' ? [remove] : kind === 'replace' ? [remove, add] : [add];
  }
  if (harness === 'codex') {
    // `codex mcp add` is an upsert; env, env_vars and extras follow as a config edit.
    return kind === 'remove' ? [['codex', 'mcp', 'remove', name]] : [['codex', 'mcp', 'add', name, '--', def.command, ...def.args]];
  }
  if (harness === 'opencode') {
    // `opencode mcp add --global` is an upsert. OpenCode 2.4.4 has no `mcp remove`: configure
    // removes the entry from the global config instead.
    if (kind === 'remove') return [];
    const env = Object.entries(def.environment ?? {}).flatMap(([key, value]) => ['--env', `${key}=${value}`]);
    return [['opencode', 'mcp', 'add', name, '--global', ...env, '--', ...def.command]];
  }
  if (harness === 'vibe') {
    // `vibe mcp add` keeps an equal entry and refuses another one under the same name. --arg=<value>
    // keeps an argument that starts with - an argument.
    const remove = ['vibe', 'mcp', 'remove', name];
    if (kind === 'remove') return [remove];
    const env = Object.entries(def.env ?? {}).flatMap(([key, value]) => ['--env', `${key}=${value}`]);
    const flags = Object.entries(VIBE_FLAGS).filter(([key]) => def[key] !== undefined).flatMap(([key, flag]) => [flag, String(def[key])]);
    const add = ['vibe', 'mcp', 'add', name, '--transport', def.transport, '--command', def.command,
      ...(def.args ?? []).map(arg => `--arg=${arg}`), ...flags, ...env];
    return kind === 'replace' ? [remove, add] : [add];
  }
  throw new Error(`unknown harness ${harness}`);
}

// Sets what `codex mcp add` cannot: env, env_vars and the Codex-only keys. Pure; the same object
// comes back when nothing changes (or the server is not registered).
export function withCodexServerExtras(config, name, def) {
  const server = config.mcp_servers?.[name];
  if (!isObject(server)) return config;
  const changes = Object.entries(def)
    .filter(([key, value]) => key !== 'command' && key !== 'args' && !(key === 'env' && isEmpty(value)))
    .filter(([key, value]) => !isDeepStrictEqual(server[key], value));
  if (!changes.length) return config;
  return { ...config, mcp_servers: { ...config.mcp_servers, [name]: { ...server, ...Object.fromEntries(changes) } } };
}

// The managed.json key of a harness's config dir (see the top of this file).
export function managedKey(harness, home, env = {}) {
  const file = { claude: claudeConfigFile, codex: codexConfigFile, vibe: vibeConfigFile }[harness];
  if (!file || file(home, env) === file(home)) return harness;
  return `${harness}@${path.dirname(file(home, env))}`;
}

function currentServers(harness, home, env) {
  if (harness === 'claude') return readClaudeServers(home, env);
  if (harness === 'codex') return readCodexConfig(home, env).mcp_servers ?? {};
  if (harness === 'vibe') return readVibeServers(home, env);
  return readOpenCodeConfig(home).value.mcp?.servers ?? {};
}

function runChecked(run, argv, label) {
  const result = run(argv);
  if (result.status !== 0) {
    const reason = (result.stderr || result.stdout || '').trim() || `exit ${result.status}`;
    throw new Error(`${label} failed: ${reason}`);
  }
}

function removeOpenCodeServer(home, name) {
  const { file, text } = readOpenCodeConfig(home);
  const next = editOpenCodeConfig(text, ['mcp', 'servers', name], undefined);
  if (next !== text) atomicWrite(file, next);
}

function applyCodexExtras(home, env, desired, names) {
  const config = readCodexConfig(home, env);
  const next = names.reduce((value, name) => withCodexServerExtras(value, name, desired[name]), config);
  if (next === config) return false;
  writeCodexConfig(home, next, env);
  return true;
}

// Reconciles one harness; managed.mcp[key] follows each action that succeeded.
function reconcile(harness, { key, home, env, workspace, markers, managed, run, log, warnings }) {
  const desired = desiredServers(markers, harness, { workspace, home });
  const before = managed.mcp[key] ?? {};
  const plan = planMcp({ harness: key, desired, current: currentServers(harness, home, env), managed: before });
  warnings.push(...plan.warnings);
  const progress = { ...before };
  managed.mcp[key] = progress;
  for (const action of plan.actions) {
    log(`${key}: ${action.kind} MCP server ${action.name}`);
    for (const argv of mcpCommands(harness, action)) runChecked(run, argv, `${harness} mcp ${argv[2]} ${action.name}`);
    if (harness === 'opencode' && action.kind === 'remove') removeOpenCodeServer(home, action.name);
    if (action.kind === 'remove') delete progress[action.name];
    else progress[action.name] = plan.managed[action.name];
  }
  const extras = harness === 'codex' && applyCodexExtras(home, env, desired, Object.keys(plan.managed));
  if (Object.keys(plan.managed).length) managed.mcp[key] = plan.managed;
  else delete managed.mcp[key];
  return plan.actions.length > 0 || extras;
}

// Deleting managed.json makes adw forget what it registered: planMcp then leaves those servers as the user's.
const MANAGED_RECOVERY = 'fix it or delete it. Without it adw takes the MCP servers it registered before for yours and '
  + 'no longer updates or removes them; remove them from the harness to have adw register them again';

function loadManaged(file) {
  if (!existsSync(file)) return { version: 1, mcp: {}, plugins: {} };
  let text;
  try { text = readFileSync(file, 'utf8'); }
  catch (error) {
    // The known cause: an earlier run as root (see rootRefusal) left it root-owned and private.
    const hint = ['EACCES', 'EPERM'].includes(error.code)
      ? ': an earlier adw-configure run as root may have left it to root; chown it to the remote user (or delete it)' : '';
    throw new Error(`${file} could not be read (${error.message}); nothing was registered${hint}`);
  }
  let value;
  try { value = JSON.parse(text); }
  catch (error) { throw new Error(`${file} is not valid JSON (${error.message}); nothing was registered: ${MANAGED_RECOVERY}`); }
  if (!isObject(value)) throw new Error(`${file} must hold an object; nothing was registered: ${MANAGED_RECOVERY}`);
  return { ...value, version: 1, mcp: isObject(value.mcp) ? value.mcp : {}, plugins: isObject(value.plugins) ? value.plugins : {} };
}

// The configured marketplace sources the plan needs (for Vibe: what plugins/ holds); a stale Codex
// marketplace is removed first.
function pluginMarketplaces(harness, { key, home, env, markers, run, log }) {
  if (harness === 'claude') return { marketplaces: claudeMarketplaces(run), changed: false };
  if (harness === 'vibe') return { marketplaces: vibePluginLinks(home, env), changed: false };
  if (harness !== 'codex') return { marketplaces: {}, changed: false };
  const source = readCodexConfig(home, env).marketplaces?.[CODEX_MARKETPLACE_NAME]?.source;
  if (!staleCodexMarketplace(source, markers, existsSync)) {
    return { marketplaces: source === undefined ? {} : { [CODEX_MARKETPLACE_NAME]: source }, changed: false };
  }
  log(`${key}: remove plugin marketplace ${CODEX_MARKETPLACE_NAME} (${source})`);
  const argv = codexMarketplaceRemove();
  runChecked(run, argv, argv.join(' '));
  return { marketplaces: {}, changed: true };
}

// Reconciles the plugins of one harness; managed.plugins[key] follows each action that succeeded.
function reconcilePlugins(harness, { key, home, env, markers, managed, run, log, warnings }) {
  const before = managed.plugins[key] ?? {};
  if (!markers.some(marker => marker.plugin) && isEmpty(before)) return false;
  const { marketplaces, changed } = pluginMarketplaces(harness, { key, home, env, markers, run, log });
  const linkLabel = name => homeLabel(home, vibePluginLink(home, env, name));
  const plan = planPlugins({
    harness, markers, managed: before, installed: installedPlugins(harness, run, home, env), marketplaces, linkLabel,
  });
  warnings.push(...plan.warnings);
  const progress = { ...before };
  managed.plugins[key] = progress;
  for (const action of plan.actions) {
    const { name } = action.plugin;
    log(`${key}: ${action.kind} plugin ${name}`);
    if (harness === 'opencode') {
      const { file, text } = readOpenCodeConfig(home);
      const next = withOpenCodePlugin(text, action.plugin.path, action.kind !== 'uninstall', `~/.config/opencode/${path.basename(file)}`);
      if (next !== text) atomicWrite(file, next);
    } else if (harness === 'vibe') {
      const link = vibePluginLink(home, env, name);
      if (action.kind !== 'install') unlinkSync(link);
      if (action.kind !== 'uninstall') {
        mkdirSync(path.dirname(link), { recursive: true });
        symlinkSync(action.plugin.path, link);
      }
    } else {
      for (const argv of pluginCommands(harness, action, { marketplaces })) runChecked(run, argv, argv.join(' '));
    }
    if (action.kind === 'uninstall') delete progress[name];
    else progress[name] = action.plugin;
  }
  if (Object.keys(plan.managed).length) managed.plugins[key] = plan.managed;
  else delete managed.plugins[key];
  return changed || plan.actions.length > 0;
}

function applyCodexBaseConfig(home, env, workspace) {
  const config = readCodexConfig(home, env);
  const next = codexBaseConfig(config, { workspace });
  if (next === config) return false;
  writeCodexConfig(home, next, env);
  return true;
}

function applyVibeBaseConfig(home, env, workspace) {
  const file = path.join(vibeHome(home, env), 'trusted_folders.toml');
  const label = homeLabel(home, file);
  let text = '';
  // Unreadable is a Vibe config problem: Vibe's other steps are skipped.
  try { if (existsSync(file)) text = readFileSync(file, 'utf8'); }
  catch (error) { throw new HarnessConfigError(`${label} could not be read (${error.message})`); }
  const next = vibeTrustedFolders(text, { workspace, label });
  if (next === null) return false;
  atomicWrite(file, next);
  return true;
}

// Never fatal: the results are warnings.
function advisories({ workspace, run, commandExists, warnings }) {
  try {
    const outside = gitDirOutside(workspace);
    if (outside) warnings.push(outside);
  } catch (error) {
    warnings.push(`could not inspect the Git directory of ${workspace} (${error.message})`);
  }
  if (!commandExists('git')) return;
  // Written only on a difference, so an unchanged start only reads ~/.gitconfig.
  try {
    const current = run(['git', 'config', '--global', '--get-all', 'safe.directory']);
    const listed = current.status === 0 ? current.stdout.split('\n').map(line => line.trim()) : [];
    if (listed.includes(workspace) || listed.includes('*')) return;
    // --add keeps the user's other entries.
    runChecked(run, ['git', 'config', '--global', '--add', 'safe.directory', workspace], 'git config safe.directory');
  } catch (error) {
    warnings.push(error.message);
  }
}

// Legacy import (unless registerOnly), Codex and Vibe base config, MCP servers, plugins; managed.json follows what succeeded.
function register({ home, env, state, workspace, markersDir, legacy, registerOnly, run, commandExists, log, warnings, failed }) {
  const managedFile = path.join(state, 'managed.json');
  const stored = loadManaged(managedFile);
  const managed = structuredClone(stored);
  let changed = false;
  const imported = registerOnly ? []
    : importLegacyHome({ legacy, stateHome: path.join(state, 'home'), managed, warn: warning => warnings.push(warning) });
  for (const entry of HOME_ENTRIES) {
    const count = imported.filter(file => file === entry || file.startsWith(`${entry}/`)).length;
    if (count) log(`imported ${entry} (${count} file${count === 1 ? '' : 's'}) from the old home`);
  }
  const markers = readMarkers(markersDir, warning => warnings.push(warning));
  const harnesses = HARNESSES.filter(harness => commandExists(harness));
  // Asked to register into a config dir whose CLI is missing: say so instead of succeeding silently.
  if (registerOnly) {
    for (const [harness, name] of [['claude', 'CLAUDE_CONFIG_DIR'], ['codex', 'CODEX_HOME'], ['vibe', 'VIBE_HOME']]) {
      if (env[name] && !harnesses.includes(harness)) {
        failed.push(`${name} is set (${env[name]}), but ${harness} is not on PATH; nothing was registered there`);
      }
    }
  }
  const keys = Object.fromEntries(harnesses.map(harness => [harness, managedKey(harness, home, env)]));
  // A harness whose config cannot be read fails once; its later steps are skipped.
  const broken = new Set();
  const step = (harness, kind, action) => {
    if (broken.has(harness)) return;
    try {
      if (action()) changed = true;
    } catch (error) {
      failed.push(`${keys[harness]}: ${error.message}`);
      if (error instanceof HarnessConfigError) broken.add(harness);
      if (isEmpty(managed[kind][keys[harness]])) delete managed[kind][keys[harness]];
    }
  };
  const context = harness => ({ key: keys[harness], home, env, workspace, markers, managed, run, log, warnings });
  if (harnesses.includes('codex')) step('codex', 'mcp', () => applyCodexBaseConfig(home, env, workspace));
  if (harnesses.includes('vibe')) step('vibe', 'mcp', () => applyVibeBaseConfig(home, env, workspace));
  for (const harness of harnesses) step(harness, 'mcp', () => reconcile(harness, context(harness)));
  for (const harness of harnesses) step(harness, 'plugins', () => reconcilePlugins(harness, context(harness)));
  if (!isDeepStrictEqual(managed, stored)) {
    try {
      atomicWrite(managedFile, `${JSON.stringify(deepSort(managed), null, 2)}\n`);
      changed = true;
    } catch (error) {
      failed.push(`${managedFile}: ${error.message}`);
    }
  }
  return changed;
}

// The harness configs and the state volume belong to the remote user: files root writes there (a plain
// `docker exec` into a container whose user is root) would lock that user out.
export function rootRefusal({ uid, remoteUser }) {
  if (uid !== 0 || !remoteUser || remoteUser === 'root') return null;
  return `runs as root, but the harness configs belong to ${remoteUser}: run it as that user `
    + `(docker exec -u ${remoteUser} …, or devcontainer exec)`;
}

// env: the CLAUDE_CONFIG_DIR, CODEX_HOME and VIBE_HOME to register into (unset: the defaults below home).
export function configure({
  home, env = {}, state = STATE_DIR, workspace, markersDir = MARKERS_DIR, legacy = LEGACY_HOME, startupDir = STARTUP_DIR,
  registerOnly = false, run, commandExists, log = () => {},
}) {
  const warnings = [];
  const failed = [];
  let changed = false;
  // An unreadable managed.json stops the registration only; hooks and advisories still run.
  try { changed = register({ home, env, state, workspace, markersDir, legacy, registerOnly, run, commandExists, log, warnings, failed }); }
  catch (error) { failed.push(error.message); }
  if (registerOnly) return { changed, warnings, failed };
  runStartupHooks(startupDir, run, message => warnings.push(message));
  advisories({ workspace, run, commandExists, warnings });
  return { changed, warnings, failed };
}
