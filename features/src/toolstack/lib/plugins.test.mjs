import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  CODEX_MARKETPLACE_NAME, claudeMarketplaces, installedPlugins, pluginCommands, pluginId, pluginProblem, planPlugins,
  staleCodexMarketplace, vibePluginLink, vibePluginLinks, withOpenCodePlugin,
} from './plugins.mjs';

const plugin = {
  name: 'superpowers', path: '/opt/superpowers', revision: 'aaa',
  claudeMarketplace: 'superpowers-dev', codexMarketplace: '/usr/local/share/adw/codex-marketplace',
};
const marker = { id: 'superpowers', plugin };
const newer = { id: 'superpowers', plugin: { ...plugin, revision: 'bbb' } };
const ownClaude = { 'superpowers-dev': '/opt/superpowers' };

test('pluginId per harness', () => {
  assert.equal(CODEX_MARKETPLACE_NAME, 'agent-runtime');
  assert.equal(pluginId('claude', plugin), 'superpowers@superpowers-dev');
  assert.equal(pluginId('codex', plugin), 'superpowers@agent-runtime');
  assert.equal(pluginId('opencode', plugin), '/opt/superpowers');
  assert.equal(pluginId('vibe', plugin), 'superpowers');
});

test('pluginProblem validates the plugin marker', () => {
  // The marker the superpowers Feature writes today serves Vibe as well: no new field.
  assert.equal(pluginProblem(plugin), null);
  assert.match(pluginProblem({ ...plugin, name: 'a b' }), /plugin\.name/);
  assert.match(pluginProblem({ ...plugin, path: 'relative' }), /plugin\.path/);
  assert.match(pluginProblem({ ...plugin, revision: 1 }), /plugin\.revision/);
  assert.match(pluginProblem({ ...plugin, claudeMarketplace: 'x y' }), /plugin\.claudeMarketplace/);
  assert.match(pluginProblem({ ...plugin, codexMarketplace: 'rel' }), /plugin\.codexMarketplace/);
  assert.match(pluginProblem('x'), /plugin must be an object/);
});

test('planPlugins: missing → install', () => {
  const plan = planPlugins({ harness: 'claude', markers: [marker], managed: {}, installed: new Set() });
  assert.deepEqual(plan.actions, [{ kind: 'install', plugin }]);
  assert.deepEqual(plan.managed, { superpowers: plugin });
});

test('planPlugins: a new superpowers revision reinstalls', () => {
  const plan = planPlugins({
    harness: 'codex', markers: [newer], managed: { superpowers: plugin }, installed: new Set(['superpowers@agent-runtime']),
  });
  assert.deepEqual(plan.actions, [{ kind: 'reinstall', plugin: newer.plugin }]);
  assert.equal(plan.managed.superpowers.revision, 'bbb');
});

test('planPlugins: opencode has nothing to do for a new revision of an installed plugin', () => {
  // OpenCode's entry is only the path, which a new revision does not change.
  const plan = planPlugins({ harness: 'opencode', markers: [newer], managed: { superpowers: plugin }, installed: new Set([plugin.path]) });
  assert.deepEqual(plan.actions, []);
  assert.equal(plan.managed.superpowers.revision, 'bbb');
});

test('planPlugins: an unchanged revision does nothing', () => {
  const plan = planPlugins({
    harness: 'claude', markers: [marker], managed: { superpowers: plugin }, installed: new Set(['superpowers@superpowers-dev']),
    marketplaces: ownClaude,
  });
  assert.deepEqual(plan.actions, []);
  assert.deepEqual(plan.managed, { superpowers: plugin });
  assert.deepEqual(plan.warnings, []);
});

test('planPlugins: a Claude plugin whose marketplace is gone is installed, not reinstalled', () => {
  const plan = planPlugins({ harness: 'claude', markers: [newer], managed: { superpowers: plugin }, installed: new Set(['superpowers@superpowers-dev']) });
  assert.deepEqual(plan.actions, [{ kind: 'install', plugin: newer.plugin }]);
});

test('planPlugins: an unmanaged Claude superpowers@superpowers-dev whose marketplace has a foreign source is left alone with a warning', () => {
  const marketplaces = { 'superpowers-dev': '/home/me/src/superpowers' };
  const installed = new Set(['superpowers@superpowers-dev']);
  const plan = planPlugins({ harness: 'claude', markers: [marker], managed: {}, installed, marketplaces });
  assert.deepEqual(plan.actions, []);
  assert.deepEqual(plan.managed, {});
  assert.equal(plan.warnings.length, 1);
  assert.match(plan.warnings[0], /superpowers-dev comes from \/home\/me\/src\/superpowers.*left as is/);
  // Not installed yet: an install would repoint the user's marketplace, so it is left alone too.
  assert.deepEqual(planPlugins({ harness: 'claude', markers: [marker], managed: {}, installed: new Set(), marketplaces }).actions, []);
  // A remote marketplace of that name is the user's as well.
  const remote = planPlugins({ harness: 'claude', markers: [marker], managed: {}, installed, marketplaces: { 'superpowers-dev': null } });
  assert.deepEqual(remote.actions, []);
  assert.match(remote.warnings[0], /a remote source/);
  // Repointed by the user after adw installed it: the dropped Feature leaves it alone, and adw forgets it.
  const dropped = planPlugins({ harness: 'claude', markers: [], managed: { superpowers: plugin }, installed, marketplaces });
  assert.deepEqual(dropped.actions, []);
  assert.deepEqual(dropped.managed, {});
});

test('planPlugins: a managed plugin the user removed is installed again', () => {
  const plan = planPlugins({ harness: 'claude', markers: [newer], managed: { superpowers: plugin }, installed: new Set() });
  assert.deepEqual(plan.actions, [{ kind: 'install', plugin: newer.plugin }]);
});

test('planPlugins: an installed plugin adw does not manage yet is reinstalled (taken over)', () => {
  // A lost managed.json: the Codex id is adw's own.
  const plan = planPlugins({ harness: 'codex', markers: [marker], managed: {}, installed: new Set(['superpowers@agent-runtime']) });
  assert.deepEqual(plan.actions, [{ kind: 'reinstall', plugin }]);
  assert.deepEqual(plan.managed, { superpowers: plugin });
});

test('planPlugins: a plugin whose marker is gone is uninstalled, or just forgotten when it is not installed', () => {
  const installed = planPlugins({ harness: 'opencode', markers: [], managed: { superpowers: plugin }, installed: new Set(['/opt/superpowers']) });
  assert.deepEqual(installed.actions, [{ kind: 'uninstall', plugin }]);
  assert.deepEqual(installed.managed, {});
  const gone = planPlugins({ harness: 'opencode', markers: [], managed: { superpowers: plugin }, installed: new Set() });
  assert.deepEqual(gone.actions, []);
  assert.deepEqual(gone.managed, {});
});

test('pluginCommands: claude', () => {
  const id = 'superpowers@superpowers-dev';
  assert.deepEqual(pluginCommands('claude', { kind: 'install', plugin }), [
    ['claude', 'plugin', 'marketplace', 'add', '/opt/superpowers'],
    ['claude', 'plugin', 'install', id, '--scope', 'user'],
  ]);
  assert.deepEqual(pluginCommands('claude', { kind: 'reinstall', plugin }), [
    ['claude', 'plugin', 'uninstall', id, '--scope', 'user'],
    ['claude', 'plugin', 'marketplace', 'update', 'superpowers-dev'],
    ['claude', 'plugin', 'install', id, '--scope', 'user'],
  ]);
  assert.deepEqual(pluginCommands('claude', { kind: 'uninstall', plugin }, { marketplaces: ownClaude }), [
    ['claude', 'plugin', 'uninstall', id, '--scope', 'user'],
    ['claude', 'plugin', 'marketplace', 'remove', 'superpowers-dev'],
  ]);
  // The marketplace is removed only when its source is adw's.
  assert.deepEqual(pluginCommands('claude', { kind: 'uninstall', plugin }), [['claude', 'plugin', 'uninstall', id, '--scope', 'user']]);
  assert.deepEqual(pluginCommands('claude', { kind: 'uninstall', plugin }, { marketplaces: { 'superpowers-dev': '/home/me/sp' } }),
    [['claude', 'plugin', 'uninstall', id, '--scope', 'user']]);
});

test('pluginCommands: codex; an uninstall removes the marketplace only when it is adw\'s', () => {
  const add = [
    ['codex', 'plugin', 'marketplace', 'add', '/usr/local/share/adw/codex-marketplace', '--json'],
    ['codex', 'plugin', 'add', 'superpowers@agent-runtime', '--json'],
  ];
  const remove = ['codex', 'plugin', 'remove', 'superpowers@agent-runtime', '--json'];
  const removeMarketplace = ['codex', 'plugin', 'marketplace', 'remove', 'agent-runtime', '--json'];
  const own = { marketplaces: { 'agent-runtime': plugin.codexMarketplace } };
  assert.deepEqual(pluginCommands('codex', { kind: 'install', plugin }), add);
  assert.deepEqual(pluginCommands('codex', { kind: 'reinstall', plugin }, own), [remove, ...add]);
  assert.deepEqual(pluginCommands('codex', { kind: 'uninstall', plugin }, own), [remove, removeMarketplace]);
  assert.deepEqual(pluginCommands('codex', { kind: 'uninstall', plugin }), [remove]);
});

test('staleCodexMarketplace: a missing source, or another source than the marker\'s', () => {
  const exists = file => file !== '/home/dev/.cache/ai-dev-workflow/codex-marketplace';
  assert.equal(staleCodexMarketplace(undefined, [marker], exists), false);
  assert.equal(staleCodexMarketplace(plugin.codexMarketplace, [marker], exists), false);
  assert.equal(staleCodexMarketplace('/home/dev/.cache/ai-dev-workflow/codex-marketplace', [marker], exists), true);
  assert.equal(staleCodexMarketplace('/home/dev/.cache/ai-dev-workflow/codex-marketplace', [], exists), true);
  assert.equal(staleCodexMarketplace('/srv/other-marketplace', [marker], exists), true);
  // Without a plugin marker an existing marketplace of another source is left alone.
  assert.equal(staleCodexMarketplace('/srv/other-marketplace', [], exists), false);
  assert.equal(staleCodexMarketplace(plugin.codexMarketplace, [], () => false), true);
});

test('claudeMarketplaces maps each name to its directory (null for another kind of source)', () => {
  const calls = [];
  const run = argv => {
    calls.push(argv);
    return {
      status: 0, stderr: '',
      stdout: JSON.stringify([
        { name: 'superpowers-dev', source: 'directory', path: '/opt/superpowers', installLocation: '/opt/superpowers' },
        { name: 'official', source: 'github', repo: 'x/y' },
      ]),
    };
  };
  assert.deepEqual(claudeMarketplaces(run), { 'superpowers-dev': '/opt/superpowers', official: null });
  assert.deepEqual(calls, [['claude', 'plugin', 'marketplace', 'list', '--json']]);
  assert.throws(() => claudeMarketplaces(() => ({ status: 1, stdout: '', stderr: 'boom' })), /claude plugin marketplace list failed: boom/);
});

test('pluginCommands: opencode has none (a config edit instead)', () => {
  for (const kind of ['install', 'reinstall', 'uninstall']) assert.deepEqual(pluginCommands('opencode', { kind, plugin }), []);
});

test('withOpenCodePlugin adds and removes the entry, keeps comments, and returns the same text when nothing changes', () => {
  const text = '{\n  // mine\n  "plugins": ["npm-plugin"],\n  "theme": "x"\n}\n';
  const added = withOpenCodePlugin(text, '/opt/superpowers', true, 'opencode.json');
  assert.match(added, /\/\/ mine/);
  assert.match(added, /"npm-plugin",\s*"\/opt\/superpowers"/);
  assert.equal(withOpenCodePlugin(added, '/opt/superpowers', true, 'opencode.json'), added);
  const removed = withOpenCodePlugin(added, '/opt/superpowers', false, 'opencode.json');
  assert.match(removed, /\/\/ mine/);
  assert.doesNotMatch(removed, /\/opt\/superpowers/);
  assert.match(removed, /"npm-plugin"/);
  assert.equal(withOpenCodePlugin(removed, '/opt/superpowers', false, 'opencode.json'), removed);
  assert.deepEqual(JSON.parse(withOpenCodePlugin('', '/opt/superpowers', true, 'opencode.json')), { plugins: ['/opt/superpowers'] });
  assert.throws(() => withOpenCodePlugin('{ "plugins": "x" }', '/opt/superpowers', true, '~/.config/opencode/opencode.json'),
    /~\/\.config\/opencode\/opencode\.json plugins must be an array/);
});

test('installedPlugins reads each harness', t => {
  const home = mkdtempSync(path.join(tmpdir(), 'adw-plugins-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const calls = [];
  const run = argv => {
    calls.push(argv);
    if (argv[0] === 'claude') return { status: 0, stdout: JSON.stringify([{ id: 'superpowers@superpowers-dev' }, { id: 'x@builtin' }]), stderr: '' };
    return { status: 0, stdout: JSON.stringify({ installed: [{ pluginId: 'superpowers@agent-runtime' }], available: [{ pluginId: 'y@z' }] }), stderr: '' };
  };
  assert.deepEqual([...installedPlugins('claude', run, home)], ['superpowers@superpowers-dev', 'x@builtin']);
  assert.deepEqual([...installedPlugins('codex', run, home)], ['superpowers@agent-runtime']);
  // Codex lists adw's marketplace only: with a login, an unscoped list also fetches the remote curated one (minutes).
  assert.deepEqual(calls, [['claude', 'plugin', 'list', '--json'], ['codex', 'plugin', 'list', '--marketplace', 'agent-runtime', '--json']]);
  // A plugin whose marketplace is gone stays in config.toml, while `plugin list` no longer shows it.
  mkdirSync(path.join(home, '.codex'));
  writeFileSync(path.join(home, '.codex', 'config.toml'), '[plugins."old@agent-runtime"]\nenabled = true\n');
  assert.deepEqual([...installedPlugins('codex', run, home)].sort(), ['old@agent-runtime', 'superpowers@agent-runtime']);
  // With CODEX_HOME, config.toml is read from there.
  const codexHome = path.join(home, 'codex-acp-home');
  mkdirSync(codexHome);
  writeFileSync(path.join(codexHome, 'config.toml'), '[plugins."other@agent-runtime"]\nenabled = true\n');
  assert.deepEqual([...installedPlugins('codex', run, home, { CODEX_HOME: codexHome })].sort(), ['other@agent-runtime', 'superpowers@agent-runtime']);
  assert.deepEqual([...installedPlugins('opencode', () => assert.fail('no CLI call'), home)], []);
  mkdirSync(path.join(home, '.config', 'opencode'), { recursive: true });
  writeFileSync(path.join(home, '.config', 'opencode', 'opencode.jsonc'), '{ // c\n "plugins": ["/opt/superpowers"] }');
  assert.deepEqual([...installedPlugins('opencode', run, home)], ['/opt/superpowers']);
  assert.throws(() => installedPlugins('claude', () => ({ status: 1, stdout: '', stderr: 'boom' }), home), /claude plugin list failed: boom/);
  assert.throws(() => installedPlugins('codex', () => ({ status: 0, stdout: 'nope', stderr: '' }), home), /codex plugin list/);
});

test('vibePluginLink is plugins/<name> in VIBE_HOME, else in ~/.vibe', () => {
  assert.equal(vibePluginLink('/home/dev', {}, 'superpowers'), '/home/dev/.vibe/plugins/superpowers');
  assert.equal(vibePluginLink('/home/dev', { VIBE_HOME: '' }, 'superpowers'), '/home/dev/.vibe/plugins/superpowers');
  assert.equal(vibePluginLink('/home/dev', { VIBE_HOME: '/logs/vibe' }, 'superpowers'), '/logs/vibe/plugins/superpowers');
});

// links: what is in $VIBE_HOME/plugins/, by name: a link's target, null for anything else.
const vibeLabel = name => `~/.vibe/plugins/${name}`;
const vibePlan = options => planPlugins({ harness: 'vibe', linkLabel: vibeLabel, ...options });

test('planPlugins vibe: no link → install, a link to the plugin path → nothing (adopted when unmanaged)', () => {
  assert.deepEqual(vibePlan({ markers: [marker] }), { actions: [{ kind: 'install', plugin }], managed: { superpowers: plugin }, warnings: [] });
  const links = { superpowers: '/opt/superpowers' };
  const installed = new Set(['superpowers']);
  assert.deepEqual(vibePlan({ markers: [marker], managed: { superpowers: plugin }, installed, marketplaces: links }),
    { actions: [], managed: { superpowers: plugin }, warnings: [] });
  // A new revision behind the same path, or a link adw made before managed.json was written: nothing to do.
  assert.deepEqual(vibePlan({ markers: [newer], managed: { superpowers: plugin }, installed, marketplaces: links }),
    { actions: [], managed: { superpowers: newer.plugin }, warnings: [] });
  assert.deepEqual(vibePlan({ markers: [marker], installed, marketplaces: links }), { actions: [], managed: { superpowers: plugin }, warnings: [] });
});

test('planPlugins vibe: a directory, or a link elsewhere, at the link path is the user\'s: left alone with a warning, not managed', () => {
  const warning = 'vibe: ~/.vibe/plugins/superpowers exists and is not managed by adw; left as is';
  for (const [installed, target] of [[new Set(), null], [new Set(['superpowers']), '/home/dev/src/superpowers']]) {
    for (const managed of [{}, { superpowers: plugin }]) {
      const plan = vibePlan({ markers: [marker], managed, installed, marketplaces: { superpowers: target } });
      assert.deepEqual(plan, { actions: [], managed: {}, warnings: [warning] });
      // Without the marker it is not removed either, and not warned about.
      assert.deepEqual(vibePlan({ markers: [], managed, installed, marketplaces: { superpowers: target } }), { actions: [], managed: {}, warnings: [] });
    }
  }
});

test('planPlugins vibe: a managed link whose marker is gone is removed; one to an old plugin path is replaced', () => {
  const links = { superpowers: '/opt/superpowers' };
  const installed = new Set(['superpowers']);
  assert.deepEqual(vibePlan({ markers: [], managed: { superpowers: plugin }, installed, marketplaces: links }),
    { actions: [{ kind: 'uninstall', plugin }], managed: {}, warnings: [] });
  assert.deepEqual(vibePlan({ markers: [], managed: { superpowers: plugin } }), { actions: [], managed: {}, warnings: [] });
  const moved = { id: 'superpowers', plugin: { ...plugin, path: '/opt/superpowers-2' } };
  assert.deepEqual(vibePlan({ markers: [moved], managed: { superpowers: plugin }, installed, marketplaces: links }),
    { actions: [{ kind: 'reinstall', plugin: moved.plugin }], managed: { superpowers: moved.plugin }, warnings: [] });
});

test('pluginCommands: vibe has none (a link instead)', () => {
  for (const kind of ['install', 'reinstall', 'uninstall']) assert.deepEqual(pluginCommands('vibe', { kind, plugin }), []);
});

test('installedPlugins vibe: the links in $VIBE_HOME/plugins/; vibePluginLinks names each entry\'s target', t => {
  const home = mkdtempSync(path.join(tmpdir(), 'adw-plugins-vibe-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const noCli = () => assert.fail('no CLI call');
  assert.deepEqual([...installedPlugins('vibe', noCli, home)], []);
  assert.deepEqual(vibePluginLinks(home), {});
  const dir = path.join(home, '.vibe', 'plugins');
  mkdirSync(path.join(dir, 'mine'), { recursive: true });
  symlinkSync('/opt/superpowers', path.join(dir, 'superpowers'));
  symlinkSync('../../src/other', path.join(dir, 'other'));
  assert.deepEqual([...installedPlugins('vibe', noCli, home)].sort(), ['other', 'superpowers']);
  assert.deepEqual(vibePluginLinks(home), { mine: null, other: path.join(home, 'src', 'other'), superpowers: '/opt/superpowers' });
  const vibeHome = path.join(home, 'vibe-acp-home');
  mkdirSync(path.join(vibeHome, 'plugins'), { recursive: true });
  symlinkSync('/opt/superpowers', path.join(vibeHome, 'plugins', 'superpowers'));
  assert.deepEqual([...installedPlugins('vibe', noCli, home, { VIBE_HOME: vibeHome })], ['superpowers']);
  assert.deepEqual(vibePluginLinks(home, { VIBE_HOME: vibeHome }), { superpowers: '/opt/superpowers' });
});
