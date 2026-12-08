import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  CODEX_MARKETPLACE_NAME, installedPlugins, pluginCommands, pluginId, pluginProblem, planPlugins, withOpenCodePlugin,
} from './plugins.mjs';

const plugin = {
  name: 'superpowers', path: '/opt/superpowers', revision: 'aaa',
  claudeMarketplace: 'superpowers-dev', codexMarketplace: '/usr/local/share/adw/codex-marketplace',
};
const marker = { id: 'superpowers', plugin };
const newer = { id: 'superpowers', plugin: { ...plugin, revision: 'bbb' } };

test('pluginId per harness', () => {
  assert.equal(CODEX_MARKETPLACE_NAME, 'agent-runtime');
  assert.equal(pluginId('claude', plugin), 'superpowers@superpowers-dev');
  assert.equal(pluginId('codex', plugin), 'superpowers@agent-runtime');
  assert.equal(pluginId('opencode', plugin), '/opt/superpowers');
});

test('pluginProblem validates the plugin marker', () => {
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

test('planPlugins: an unchanged revision does nothing', () => {
  const plan = planPlugins({
    harness: 'claude', markers: [marker], managed: { superpowers: plugin }, installed: new Set(['superpowers@superpowers-dev']),
  });
  assert.deepEqual(plan.actions, []);
  assert.deepEqual(plan.managed, { superpowers: plugin });
});

test('planPlugins: a managed plugin the user removed is installed again', () => {
  const plan = planPlugins({ harness: 'claude', markers: [newer], managed: { superpowers: plugin }, installed: new Set() });
  assert.deepEqual(plan.actions, [{ kind: 'install', plugin: newer.plugin }]);
});

test('planPlugins: an installed plugin adw does not manage yet is reinstalled (taken over)', () => {
  // The old image's home brings superpowers@agent-runtime along from another marketplace path.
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
  assert.deepEqual(pluginCommands('claude', { kind: 'uninstall', plugin }), [
    ['claude', 'plugin', 'uninstall', id, '--scope', 'user'],
    ['claude', 'plugin', 'marketplace', 'remove', 'superpowers-dev'],
  ]);
});

test('pluginCommands: codex, with a stale marketplace source removed first', () => {
  const add = [
    ['codex', 'plugin', 'marketplace', 'add', '/usr/local/share/adw/codex-marketplace', '--json'],
    ['codex', 'plugin', 'add', 'superpowers@agent-runtime', '--json'],
  ];
  const remove = ['codex', 'plugin', 'remove', 'superpowers@agent-runtime', '--json'];
  const removeMarketplace = ['codex', 'plugin', 'marketplace', 'remove', 'agent-runtime', '--json'];
  assert.deepEqual(pluginCommands('codex', { kind: 'install', plugin }), add);
  assert.deepEqual(pluginCommands('codex', { kind: 'install', plugin }, { codexMarketplaceSource: plugin.codexMarketplace }), add);
  assert.deepEqual(pluginCommands('codex', { kind: 'reinstall', plugin }), [remove, ...add]);
  assert.deepEqual(pluginCommands('codex', { kind: 'uninstall', plugin }), [remove, removeMarketplace]);
  assert.deepEqual(
    pluginCommands('codex', { kind: 'reinstall', plugin }, { codexMarketplaceSource: '/home/dev/.cache/ai-dev-workflow/codex-marketplace' }),
    [remove, removeMarketplace, ...add],
  );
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
  assert.deepEqual(calls, [['claude', 'plugin', 'list', '--json'], ['codex', 'plugin', 'list', '--json']]);
  assert.deepEqual([...installedPlugins('opencode', () => assert.fail('no CLI call'), home)], []);
  mkdirSync(path.join(home, '.config', 'opencode'), { recursive: true });
  writeFileSync(path.join(home, '.config', 'opencode', 'opencode.jsonc'), '{ // c\n "plugins": ["/opt/superpowers"] }');
  assert.deepEqual([...installedPlugins('opencode', run, home)], ['/opt/superpowers']);
  assert.throws(() => installedPlugins('claude', () => ({ status: 1, stdout: '', stderr: 'boom' }), home), /claude plugin list failed: boom/);
  assert.throws(() => installedPlugins('codex', () => ({ status: 0, stdout: 'nope', stderr: '' }), home), /codex plugin list/);
});
