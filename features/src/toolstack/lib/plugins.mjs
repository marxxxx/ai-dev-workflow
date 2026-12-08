// Plugin registration (today: Superpowers) per harness. Claude and Codex install from a local
// marketplace through their CLIs; OpenCode's `plugin add` takes only npm or Git specifiers, so
// the plugin path goes into `plugins` of the global config instead.
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { HarnessConfigError, editOpenCodeConfig, readJsonc, readOpenCodeConfig } from './harness-config.mjs';

// The name in the static Codex marketplace the superpowers Feature builds (as the old image did).
export const CODEX_MARKETPLACE_NAME = 'agent-runtime';

const NAME = /^[A-Za-z0-9_.-]+$/;
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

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
  throw new Error(`unknown harness ${harness}`);
}

// managed: what adw installed in this harness, by plugin name (the whole marker entry, so an
// uninstall still knows the marketplace after the marker is gone). An installed plugin adw does
// not manage yet (the old image's home) is reinstalled, so it comes from the pinned revision.
export function planPlugins({ harness, markers, managed = {}, installed = new Set() }) {
  const actions = [];
  const next = {};
  for (const { plugin } of markers) {
    if (!plugin) continue;
    const before = managed[plugin.name];
    if (!installed.has(pluginId(harness, plugin))) actions.push({ kind: 'install', plugin });
    else if (!isDeepStrictEqual(before, plugin)) actions.push({ kind: 'reinstall', plugin });
    next[plugin.name] = plugin;
  }
  for (const [name, plugin] of Object.entries(managed)) {
    if (!Object.hasOwn(next, name) && installed.has(pluginId(harness, plugin))) actions.push({ kind: 'uninstall', plugin });
  }
  return { actions, managed: next };
}

// codexMarketplaceSource: the source config.toml has for the marketplace name. Codex refuses to
// add a name that exists with another source (the old image's marketplace below the home).
export function pluginCommands(harness, action, { codexMarketplaceSource } = {}) {
  const { kind, plugin } = action;
  const id = pluginId(harness, plugin);
  if (harness === 'claude') {
    const install = ['claude', 'plugin', 'install', id, '--scope', 'user'];
    const uninstall = ['claude', 'plugin', 'uninstall', id, '--scope', 'user'];
    if (kind === 'install') return [['claude', 'plugin', 'marketplace', 'add', plugin.path], install];
    if (kind === 'reinstall') return [uninstall, ['claude', 'plugin', 'marketplace', 'update', plugin.claudeMarketplace], install];
    return [uninstall, ['claude', 'plugin', 'marketplace', 'remove', plugin.claudeMarketplace]];
  }
  if (harness === 'codex') {
    // `codex plugin add` copies the plugin into its cache; a reinstall removes that copy first.
    const remove = ['codex', 'plugin', 'remove', id, '--json'];
    const removeMarketplace = ['codex', 'plugin', 'marketplace', 'remove', CODEX_MARKETPLACE_NAME, '--json'];
    if (kind === 'uninstall') return [remove, removeMarketplace];
    const stale = codexMarketplaceSource !== undefined && codexMarketplaceSource !== plugin.codexMarketplace;
    return [
      ...(kind === 'reinstall' ? [remove] : []),
      ...(stale ? [removeMarketplace] : []),
      ['codex', 'plugin', 'marketplace', 'add', plugin.codexMarketplace, '--json'],
      ['codex', 'plugin', 'add', id, '--json'],
    ];
  }
  if (harness === 'opencode') return [];
  throw new Error(`unknown harness ${harness}`);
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

function list(run, harness) {
  const argv = [harness, 'plugin', 'list', '--json'];
  const result = run(argv);
  if (result.status !== 0) {
    throw new Error(`${harness} plugin list failed: ${(result.stderr || result.stdout || '').trim() || `exit ${result.status}`}`);
  }
  try { return JSON.parse(result.stdout); }
  catch (error) { throw new Error(`${harness} plugin list printed no JSON (${error.message})`); }
}

export function installedPlugins(harness, run, home) {
  if (harness === 'claude') {
    const plugins = list(run, harness);
    return new Set(Array.isArray(plugins) ? plugins.map(plugin => plugin?.id).filter(Boolean) : []);
  }
  if (harness === 'codex') {
    const { installed } = list(run, harness) ?? {};
    return new Set(Array.isArray(installed) ? installed.map(plugin => plugin?.pluginId).filter(Boolean) : []);
  }
  if (harness === 'opencode') {
    const { file, value } = readOpenCodeConfig(home);
    return new Set(openCodePlugins(value, `~/.config/opencode/${path.basename(file)}`));
  }
  throw new Error(`unknown harness ${harness}`);
}
