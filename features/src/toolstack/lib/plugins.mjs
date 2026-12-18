// Plugin registration (today: Superpowers) per harness. Claude and Codex install from a local
// marketplace through their CLIs; OpenCode's `plugin add` takes only npm or Git specifiers, so
// the plugin path goes into `plugins` of the global config instead. Vibe loads every plugin in
// $VIBE_HOME/plugins/: there the plugin is a link to its path.
import { lstatSync, readdirSync, readlinkSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  HarnessConfigError, editOpenCodeConfig, isObject, readCodexConfig, readJsonc, readOpenCodeConfig, vibeHome,
} from './harness-config.mjs';

// The name in the static Codex marketplace the superpowers Feature builds (as the old image did).
export const CODEX_MARKETPLACE_NAME = 'agent-runtime';

const NAME = /^[A-Za-z0-9_.-]+$/;

export function pluginProblem(plugin) {
  if (!isObject(plugin)) return 'plugin must be an object';
  if (typeof plugin.name !== 'string' || !NAME.test(plugin.name)) return 'plugin.name must be letters, digits, ., - or _';
  if (typeof plugin.path !== 'string' || !path.posix.isAbsolute(plugin.path)) return 'plugin.path must be an absolute path';
  if (typeof plugin.revision !== 'string' || !plugin.revision) return 'plugin.revision must be a string';
  if (typeof plugin.claudeMarketplace !== 'string' || !NAME.test(plugin.claudeMarketplace)) {
    return 'plugin.claudeMarketplace must be a marketplace name';
  }
  if (typeof plugin.codexMarketplace !== 'string' || !path.posix.isAbsolute(plugin.codexMarketplace)) {
    return 'plugin.codexMarketplace must be an absolute path';
  }
  return null;
}

export function pluginId(harness, plugin) {
  if (harness === 'claude') return `${plugin.name}@${plugin.claudeMarketplace}`;
  if (harness === 'codex') return `${plugin.name}@${CODEX_MARKETPLACE_NAME}`;
  if (harness === 'opencode') return plugin.path;
  if (harness === 'vibe') return plugin.name;
  throw new Error(`unknown harness ${harness}`);
}

// env: VIBE_HOME (as for vibeConfigFile).
export function vibePluginLink(home, env, name) {
  return path.join(vibeHome(home, env), 'plugins', name);
}

// What $VIBE_HOME/plugins/ holds, by name: a link's absolute target, null for anything else.
export function vibePluginLinks(home, env = {}) {
  const dir = path.join(vibeHome(home, env), 'plugins');
  let names;
  try { names = readdirSync(dir); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
  return Object.fromEntries(names.sort().map(name => {
    const entry = path.join(dir, name);
    return [name, lstatSync(entry).isSymbolicLink() ? path.resolve(dir, readlinkSync(entry)) : null];
  }));
}

const marketplaceName = (harness, plugin) => (harness === 'codex' ? CODEX_MARKETPLACE_NAME : plugin.claudeMarketplace);
const ownSource = (harness, plugin) => (harness === 'codex' ? plugin.codexMarketplace : plugin.path);

// managed: what adw installed in this harness, by plugin name (the whole marker entry, so an
// uninstall still knows the marketplace after the marker is gone). marketplaces: the configured
// source of each marketplace name (null for a non-local one).
//
// Claude's marketplace name is superpowers' own upstream dev name, so one with another source is
// the user's: adw neither installs from it (`marketplace add` would repoint it) nor removes it.
// The Codex id (agent-runtime) and the OpenCode entry (the plugin path) are adw's own: an installed
// plugin adw does not manage (a lost managed.json) is reinstalled, so it comes from the pin.
//
// For Vibe, marketplaces holds vibePluginLinks: a link to the plugin path (or to the path adw linked
// before) is adw's, even without a record; anything else there is the user's and stays. linkLabel
// names the link in that warning. Only a link to another path is replaced.
export function planPlugins({ harness, markers, managed = {}, installed = new Set(), marketplaces = {}, linkLabel = name => name }) {
  const actions = [];
  const next = {};
  const warnings = [];
  const source = plugin => marketplaces[harness === 'vibe' ? plugin.name : marketplaceName(harness, plugin)];
  const foreign = plugin => {
    if (harness === 'claude') return source(plugin) !== undefined && source(plugin) !== plugin.path;
    if (harness === 'vibe') return source(plugin) !== undefined && ![plugin.path, managed[plugin.name]?.path].includes(source(plugin));
    return false;
  };
  const skipped = new Set();
  for (const { plugin } of markers) {
    if (!plugin) continue;
    if (foreign(plugin)) {
      warnings.push(harness === 'vibe'
        ? `vibe: ${linkLabel(plugin.name)} exists and is not managed by adw; left as is`
        : `claude: plugin marketplace ${plugin.claudeMarketplace} comes from ${source(plugin) ?? 'a remote source'}, `
          + `not ${plugin.path}; ${pluginId(harness, plugin)} left as is`);
      skipped.add(plugin.name);
      continue;
    }
    const before = managed[plugin.name];
    // A Claude reinstall updates the marketplace, so without one it is an install.
    const missing = !installed.has(pluginId(harness, plugin)) || (harness === 'claude' && source(plugin) === undefined);
    // OpenCode's entry is only the path and Vibe's link points at it: a new revision changes nothing there.
    const outdated = harness === 'vibe' ? source(plugin) !== plugin.path
      : harness !== 'opencode' && !isDeepStrictEqual(before, plugin);
    if (missing) actions.push({ kind: 'install', plugin });
    else if (outdated) actions.push({ kind: 'reinstall', plugin });
    next[plugin.name] = plugin;
  }
  for (const [name, plugin] of Object.entries(managed)) {
    if (Object.hasOwn(next, name) || skipped.has(name) || foreign(plugin)) continue;
    if (installed.has(pluginId(harness, plugin))) actions.push({ kind: 'uninstall', plugin });
  }
  return { actions, managed: next, warnings };
}

// marketplaces as for planPlugins: an uninstall removes the marketplace only when it is adw's.
export function pluginCommands(harness, action, { marketplaces = {} } = {}) {
  const { kind, plugin } = action;
  const id = pluginId(harness, plugin);
  const ownMarketplace = marketplaces[marketplaceName(harness, plugin)] === ownSource(harness, plugin);
  if (harness === 'claude') {
    const install = ['claude', 'plugin', 'install', id, '--scope', 'user'];
    const uninstall = ['claude', 'plugin', 'uninstall', id, '--scope', 'user'];
    if (kind === 'install') return [['claude', 'plugin', 'marketplace', 'add', plugin.path], install];
    if (kind === 'reinstall') return [uninstall, ['claude', 'plugin', 'marketplace', 'update', plugin.claudeMarketplace], install];
    return [uninstall, ...(ownMarketplace ? [['claude', 'plugin', 'marketplace', 'remove', plugin.claudeMarketplace]] : [])];
  }
  if (harness === 'codex') {
    // `codex plugin add` copies the plugin into its cache; a reinstall removes that copy first.
    const remove = ['codex', 'plugin', 'remove', id, '--json'];
    if (kind === 'uninstall') return [remove, ...(ownMarketplace ? [codexMarketplaceRemove()] : [])];
    return [
      ...(kind === 'reinstall' ? [remove] : []),
      ['codex', 'plugin', 'marketplace', 'add', plugin.codexMarketplace, '--json'],
      ['codex', 'plugin', 'add', id, '--json'],
    ];
  }
  // A config edit (OpenCode) or a link (Vibe) instead.
  if (harness === 'opencode' || harness === 'vibe') return [];
  throw new Error(`unknown harness ${harness}`);
}

export const codexMarketplaceRemove = () => ['codex', 'plugin', 'marketplace', 'remove', CODEX_MARKETPLACE_NAME, '--json'];

// Codex fails every `plugin` command while a configured local marketplace source is missing (the old
// image's one below /home/dev, or the static one of a dropped superpowers Feature), and refuses to add
// the name with another source. Such an agent-runtime entry is removed before anything else.
export function staleCodexMarketplace(source, markers, exists) {
  if (typeof source !== 'string') return false;
  if (!exists(source)) return true;
  const desired = markers.find(marker => marker.plugin)?.plugin;
  return Boolean(desired) && source !== desired.codexMarketplace;
}

// name -> path of the configured Claude marketplaces (null for a non-directory source).
export function claudeMarketplaces(run) {
  const entries = list(run, 'claude', ['marketplace', 'list']);
  return Object.fromEntries((Array.isArray(entries) ? entries : [])
    .filter(entry => typeof entry?.name === 'string')
    .map(entry => [entry.name, typeof entry.path === 'string' ? entry.path : null]));
}

// Adds (or removes) the plugin path in `plugins`; comments and formatting stay. The same text comes
// back when nothing changes.
export function withOpenCodePlugin(text, pluginPath, present, label) {
  const plugins = text.trim() ? openCodePlugins(readJsonc(text, label) ?? {}, label) : [];
  const index = plugins.indexOf(pluginPath);
  if (present === index >= 0) return text;
  if (!present) return editOpenCodeConfig(text, ['plugins', index], undefined);
  return editOpenCodeConfig(text, ['plugins', -1], pluginPath, { isArrayInsertion: true });
}

function openCodePlugins(value, label) {
  const plugins = value.plugins ?? [];
  if (!Array.isArray(plugins)) throw new HarnessConfigError(`${label} plugins must be an array`);
  return plugins;
}

function list(run, harness, sub = ['list']) {
  const argv = [harness, 'plugin', ...sub, '--json'];
  const label = argv.slice(0, -1).join(' ');
  const result = run(argv);
  if (result.status !== 0) throw new Error(`${label} failed: ${(result.stderr || result.stdout || '').trim() || `exit ${result.status}`}`);
  try { return JSON.parse(result.stdout); }
  catch (error) { throw new Error(`${label} printed no JSON (${error.message})`); }
}

// env: CODEX_HOME and VIBE_HOME (as for readCodexConfig and vibeConfigFile); the CLIs get them from their own environment.
export function installedPlugins(harness, run, home, env = {}) {
  if (harness === 'claude') {
    const plugins = list(run, harness);
    return new Set(Array.isArray(plugins) ? plugins.map(plugin => plugin?.id).filter(Boolean) : []);
  }
  if (harness === 'codex') {
    // Scoped to adw's marketplace: with a login, an unscoped `plugin list` also fetches the remote curated
    // marketplace, which took over two minutes. config.toml keeps a plugin whose marketplace is gone; `plugin list`
    // no longer shows it.
    const { installed } = list(run, harness, ['list', '--marketplace', CODEX_MARKETPLACE_NAME]) ?? {};
    return new Set([
      ...(Array.isArray(installed) ? installed.map(plugin => plugin?.pluginId).filter(Boolean) : []),
      ...Object.keys(readCodexConfig(home, env).plugins ?? {}),
    ]);
  }
  if (harness === 'opencode') {
    const { file, value } = readOpenCodeConfig(home);
    return new Set(openCodePlugins(value, `~/.config/opencode/${path.basename(file)}`));
  }
  if (harness === 'vibe') {
    return new Set(Object.entries(vibePluginLinks(home, env)).filter(([, target]) => target !== null).map(([name]) => name));
  }
  throw new Error(`unknown harness ${harness}`);
}
