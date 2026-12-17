import assert from 'node:assert/strict';
import fs, {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync,
  utimesSync, writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import {
  MCP_ENV_WRAPPER, NETWORK_ENV, configure, defHash, desiredServers, managedKey, mcpCommands, planMcp, readMarkers, rootRefusal,
  withCodexServerExtras,
} from './configure.mjs';
import {
  claudeConfigFile, readCodexConfig, readOpenCodeConfig, readVibeConfig, readVibeServers, vibeConfigFile, writeCodexConfig,
} from './harness-config.mjs';

const { stringify: stringifyToml } = createRequire(import.meta.url)('smol-toml');

const ctx = { workspace: '/work', home: '/home/dev' };
const playwright = {
  id: 'playwright',
  mcp: {
    name: 'playwright', command: '/opt/agent-tools/node_modules/.bin/playwright-mcp',
    args: ['--headless', '--browser', 'chromium', '--isolated', '--output-dir', '/tmp'],
    env: { PLAYWRIGHT_BROWSERS_PATH: '/opt/ms-playwright' }, envVars: [], harnessArgs: {}, codex: {},
  },
};
const context7 = { id: 'context7', mcp: { name: 'context7', command: '/x/context7-mcp', args: [], envVars: ['CONTEXT7_API_KEY'] } };
const serena = {
  id: 'serena',
  mcp: {
    name: 'serena', command: '/opt/uv/bin/serena',
    args: ['start-mcp-server', '--project', '${workspace}', '--enable-web-dashboard', 'false'],
    harnessArgs: {
      claude: ['--context', 'claude-code'], codex: ['--context', 'codex'], opencode: ['--context', 'ide-assistant'], vibe: ['--context', 'ide'],
    },
    env: { SERENA_HOME: '${home}/.cache/ai-dev-workflow/serena' },
    codex: { tool_timeout_sec: 300 },
    vibe: { tool_timeout_sec: 300 },
  },
};
// The static Codex marketplace must exist: Codex fails while a configured local source is missing.
const codexMarketplace = mkdtempSync(path.join(tmpdir(), 'adw-codex-marketplace-'));
after(() => rmSync(codexMarketplace, { recursive: true, force: true }));
const superpowers = {
  id: 'superpowers',
  plugin: {
    name: 'superpowers', path: '/opt/superpowers', revision: 'aaa',
    claudeMarketplace: 'superpowers-dev', codexMarketplace,
  },
};
const def = desiredServers([playwright], 'claude', ctx).playwright;

function temp(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeMarkers(dir, markers) {
  mkdirSync(dir, { recursive: true });
  for (const file of readdirSync(dir)) rmSync(path.join(dir, file));
  for (const marker of markers) writeFileSync(path.join(dir, `${marker.id}.json`), JSON.stringify(marker));
}

// Behaves as the harness CLIs do (established against claude, codex, opencode 2.4.4 and vibe 3.2.4):
// claude add-json is no upsert, codex mcp add replaces the whole entry, opencode mcp add upserts into
// the global config and has no remove, vibe mcp add of an equal entry is a no-op and of another one
// under the same name fails, vibe mcp remove of an unknown name succeeds. env: the CLAUDE_CONFIG_DIR /
// CODEX_HOME / VIBE_HOME the CLIs run with.
function fakeHarnesses(home, env = {}) {
  const calls = [];
  const claudeFile = claudeConfigFile(home, env);
  const claudePlugins = { marketplaces: new Map(), installed: new Set() };
  const run = argv => {
    calls.push(argv);
    const [bin, group, sub, ...rest] = argv;
    if (bin === 'git') return fakeGit(home, argv);
    if (group === 'plugin') return bin === 'claude' ? fakeClaudePlugin(claudePlugins, argv) : fakeCodexPlugin(home, argv, env);
    assert.equal(group, 'mcp');
    if (bin === 'claude') {
      const data = existsSync(claudeFile) ? JSON.parse(readFileSync(claudeFile, 'utf8')) : {};
      data.mcpServers ??= {};
      if (sub === 'add-json') {
        const [, , name, json] = rest;
        if (data.mcpServers[name]) return { status: 1, stdout: '', stderr: `MCP server ${name} already exists in user config` };
        data.mcpServers[name] = JSON.parse(json);
      } else if (sub === 'remove') {
        delete data.mcpServers[rest[2]];
      }
      mkdirSync(path.dirname(claudeFile), { recursive: true });
      writeFileSync(claudeFile, JSON.stringify(data));
    } else if (bin === 'codex') {
      const config = readCodexConfig(home, env);
      config.mcp_servers ??= {};
      if (sub === 'add') {
        const [name, separator, command, ...args] = rest;
        assert.equal(separator, '--');
        config.mcp_servers[name] = { command, args };
      } else if (sub === 'remove') {
        delete config.mcp_servers[rest[0]];
      }
      writeCodexConfig(home, config, env);
    } else if (bin === 'opencode') {
      if (sub !== 'add') return { status: 1, stdout: '', stderr: `Unknown subcommand "${sub}" for "opencode mcp"` };
      const [name, global, ...tail] = rest;
      assert.equal(global, '--global');
      const environment = {};
      let index = 0;
      for (; tail[index] === '--env'; index += 2) {
        const [key, ...value] = tail[index + 1].split('=');
        environment[key] = value.join('=');
      }
      assert.equal(tail[index], '--');
      const { file, value } = readOpenCodeConfig(home);
      value.mcp ??= {};
      value.mcp.servers ??= {};
      value.mcp.servers[name] = { type: 'local', command: tail.slice(index + 1), ...(Object.keys(environment).length ? { environment } : {}) };
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(value, null, 2));
    } else if (bin === 'vibe') {
      return fakeVibeMcp(home, env, sub, rest);
    }
    return { status: 0, stdout: '', stderr: '' };
  };
  return { calls, run };
}

const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });

// vibe mcp add NAME --transport stdio --command C --arg=A … --env K=V …, written as Vibe 3.2.4 does.
function fakeVibeMcp(home, env, sub, rest) {
  const file = vibeConfigFile(home, env);
  const config = readVibeConfig(home, env);
  const servers = config.mcp_servers ?? [];
  const write = () => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, stringifyToml({ ...config, mcp_servers: servers }));
  };
  const [name, ...options] = rest;
  const index = servers.findIndex(server => server.name === name);
  if (sub === 'remove') {
    if (index < 0) return ok(`MCP server \`${name}\` is not configured in the user config.`);
    servers.splice(index, 1);
    write();
    return ok(`Removed MCP server \`${name}\`.`);
  }
  assert.equal(sub, 'add');
  const entry = { name };
  const entryEnv = {};
  for (let i = 0; i < options.length; i += 1) {
    const option = options[i];
    if (option === '--transport') entry.transport = options[++i];
    else if (option === '--command') entry.command = options[++i];
    else if (option.startsWith('--arg=')) (entry.args ??= []).push(option.slice('--arg='.length));
    else if (option === '--tool-timeout-sec') entry.tool_timeout_sec = Number(options[++i]);
    else if (option === '--env') {
      const [key, ...value] = options[++i].split('=');
      entryEnv[key] = value.join('=');
    } else assert.fail(`unexpected vibe mcp add option ${option}`);
  }
  if (Object.keys(entryEnv).length) entry.env = entryEnv;
  if (index >= 0) {
    if (isDeepStrictEqual(servers[index], entry)) return ok(`MCP server \`${name}\` is already configured.`);
    return fail(`vibe mcp: mcp_catalog/add failed: [invalid_params] MCP server name \`${name}\` is already configured.`);
  }
  servers.push(entry);
  write();
  return ok(`Added MCP server \`${name}\`.`);
}
const fail = stderr => ({ status: 1, stdout: '', stderr });

// claude plugin, as probed with Claude Code 2.1.339: marketplace add is idempotent (and repoints a
// name added from another directory), install of an installed plugin is a no-op, uninstall of a
// missing one fails.
function fakeClaudePlugin(state, argv) {
  const [, , sub, ...rest] = argv;
  if (sub === 'list') return ok(JSON.stringify([...state.installed].map(id => ({ id, scope: 'user' }))));
  if (sub === 'marketplace') {
    const [action, value] = rest;
    if (action === 'list') {
      return ok(JSON.stringify([...state.marketplaces].map(([name, dir]) => ({ name, source: 'directory', path: dir, installLocation: dir }))));
    }
    // An add of an existing name repoints it.
    if (action === 'add') { state.marketplaces.set('superpowers-dev', value); return ok(); }
    if (!state.marketplaces.has(value)) return fail(`Marketplace '${value}' not found`);
    if (action === 'remove') state.marketplaces.delete(value);
    return ok();
  }
  const [id, scope, user] = rest;
  assert.deepEqual([scope, user], ['--scope', 'user']);
  if (sub === 'install') {
    if (!state.marketplaces.has(id.split('@')[1])) return fail(`Plugin "${id}" not found in any marketplace`);
    state.installed.add(id);
    return ok();
  }
  if (sub === 'uninstall') return state.installed.delete(id) ? ok() : fail(`Plugin "${id}" is not installed`);
  return fail(`unknown claude plugin ${sub}`);
}

// codex plugin, as probed with Codex 0.174.0: the installed plugins and marketplaces live in
// config.toml; a marketplace name that exists with another source must be removed first; while a
// configured local source is missing, everything but the removes fails, and a plugin whose
// marketplace was removed stays in config.toml but no longer shows in `plugin list`.
function fakeCodexPlugin(home, argv, env) {
  const [, , sub, ...rest] = argv;
  assert.equal(rest.at(-1), '--json');
  const config = readCodexConfig(home, env);
  config.plugins ??= {};
  config.marketplaces ??= {};
  const missing = Object.entries(config.marketplaces).find(([, entry]) => !existsSync(entry.source));
  const removing = sub === 'remove' || (sub === 'marketplace' && rest[0] === 'remove');
  if (missing && !removing) {
    return fail(`Error: failed to load configured marketplace snapshot(s):\n- \`${missing[0]}\` at ${missing[1].source}: marketplace root does not contain a supported manifest`);
  }
  if (sub === 'list') {
    const scope = rest[0] === '--marketplace' ? rest[1] : undefined;
    const listed = Object.keys(config.plugins).filter(pluginId => config.marketplaces[pluginId.split('@')[1]])
      .filter(pluginId => scope === undefined || pluginId.split('@')[1] === scope);
    return ok(JSON.stringify({ installed: listed.map(pluginId => ({ pluginId })), available: [] }));
  }
  if (sub === 'marketplace') {
    const [action, value] = rest;
    if (action === 'add') {
      const existing = config.marketplaces['agent-runtime'];
      if (existing && existing.source !== value) return fail("Error: marketplace 'agent-runtime' is already added from a different source; remove it before adding this source");
      config.marketplaces['agent-runtime'] = { source_type: 'local', source: value };
    } else if (action === 'remove') {
      if (!config.marketplaces[value]) return fail(`Error: marketplace \`${value}\` is not configured or installed`);
      delete config.marketplaces[value];
    }
  } else if (sub === 'add') {
    if (!config.marketplaces[rest[0].split('@')[1]]) return fail(`marketplace not found for ${rest[0]}`);
    config.plugins[rest[0]] = { enabled: true };
  } else if (sub === 'remove') {
    delete config.plugins[rest[0]];
  }
  writeCodexConfig(home, config, env);
  return ok();
}

function fakeGit(home, argv) {
  const file = path.join(home, '.gitconfig-safe');
  const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (argv.includes('--get-all')) return current ? ok(current) : { status: 1, stdout: '', stderr: '' };
  // As git: --add appends a value, --replace-all leaves only the given one.
  writeFileSync(file, `${argv.includes('--add') ? current : ''}${argv.at(-1)}\n`);
  return ok();
}

function setup(t, { harnesses = ['claude', 'codex', 'opencode'], markers = [playwright, context7, serena] } = {}) {
  const root = temp(t, 'adw-configure-');
  const home = path.join(root, 'home');
  const state = path.join(root, 'state');
  const markersDir = path.join(root, 'features.d');
  const legacy = path.join(root, 'legacy-home');
  const startupDir = path.join(root, 'startup.d');
  mkdirSync(home);
  mkdirSync(state);
  writeMarkers(markersDir, markers);
  const fake = fakeHarnesses(home);
  const logs = [];
  const options = {
    home, state, workspace: '/work', markersDir, legacy, startupDir, run: fake.run,
    commandExists: name => harnesses.includes(name), log: message => logs.push(message),
  };
  return { root, home, state, markersDir, legacy, startupDir, fake, logs, options };
}

const backdate = file => utimesSync(file, new Date(2000, 0, 1), new Date(2000, 0, 1));

test('readMarkers sorts by id and skips an invalid marker with a warning', t => {
  const dir = temp(t, 'adw-markers-');
  writeFileSync(path.join(dir, 'b.json'), JSON.stringify({ id: 'serena', mcp: serena.mcp }));
  writeFileSync(path.join(dir, 'a.json'), JSON.stringify(playwright));
  writeFileSync(path.join(dir, 'broken.json'), '{ nope');
  writeFileSync(path.join(dir, 'bad-name.json'), JSON.stringify({ id: 'bad', mcp: { name: 'a b', command: '/x' } }));
  writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify(superpowers));
  writeFileSync(path.join(dir, 'bad-plugin.json'), JSON.stringify({ id: 'other', plugin: { name: 'superpowers' } }));
  writeFileSync(path.join(dir, 'notes.txt'), 'ignored');
  const warnings = [];
  const markers = readMarkers(dir, warning => warnings.push(warning));
  assert.deepEqual(markers.map(marker => marker.id), ['playwright', 'serena', 'superpowers']);
  assert.equal(warnings.length, 3);
  assert.match(warnings.join('\n'), /broken\.json/);
  assert.match(warnings.join('\n'), /bad-name\.json/);
  assert.match(warnings.join('\n'), /bad-plugin\.json: plugin\.path/);
  assert.deepEqual(readMarkers(path.join(dir, 'missing')), []);
});

test('desiredServers: env var names become placeholders, never values', () => {
  process.env.CONTEXT7_API_KEY = 'secret-value';
  try {
    for (const h of ['claude', 'codex', 'opencode', 'vibe']) {
      assert.ok(!JSON.stringify(desiredServers([context7], h, ctx)).includes('secret-value'));
    }
    assert.equal(desiredServers([context7], 'claude', ctx).context7.env.CONTEXT7_API_KEY, '${CONTEXT7_API_KEY:-}');
    assert.equal(desiredServers([context7], 'opencode', ctx).context7.environment.CONTEXT7_API_KEY, '{env:CONTEXT7_API_KEY}');
    assert.deepEqual(desiredServers([context7], 'codex', ctx).context7.env_vars.slice(0, 1), ['CONTEXT7_API_KEY']);
    assert.deepEqual(desiredServers([context7], 'codex', ctx).context7.env_vars.slice(1), NETWORK_ENV);
    assert.equal(desiredServers([context7], 'vibe', ctx).context7.env.ADW_MCP_ENV_VARS, ['CONTEXT7_API_KEY', ...NETWORK_ENV].join(','));
  } finally {
    delete process.env.CONTEXT7_API_KEY;
  }
});

test('desiredServers substitutes ${workspace} and appends harnessArgs', () => {
  const claude = desiredServers([serena], 'claude', ctx).serena;
  assert.deepEqual(claude, {
    type: 'stdio', command: '/opt/uv/bin/serena',
    args: ['start-mcp-server', '--project', '/work', '--enable-web-dashboard', 'false', '--context', 'claude-code'],
    env: { SERENA_HOME: '/home/dev/.cache/ai-dev-workflow/serena' },
  });
  const codex = desiredServers([serena], 'codex', ctx).serena;
  assert.deepEqual(codex.args.slice(-2), ['--context', 'codex']);
  assert.equal(codex.tool_timeout_sec, 300);
  assert.deepEqual(desiredServers([serena], 'opencode', ctx).serena, {
    type: 'local',
    command: ['/opt/uv/bin/serena', 'start-mcp-server', '--project', '/work', '--enable-web-dashboard', 'false', '--context', 'ide-assistant'],
    environment: { SERENA_HOME: '/home/dev/.cache/ai-dev-workflow/serena' },
  });
  assert.deepEqual(desiredServers([{ id: 'superpowers', plugin: {} }], 'claude', ctx), {});
});

test('desiredServers: vibe starts the server through adw-mcp-env, which passes what Codex gets by name', () => {
  assert.deepEqual(desiredServers([serena], 'vibe', ctx).serena, {
    transport: 'stdio', command: MCP_ENV_WRAPPER,
    args: ['/opt/uv/bin/serena', 'start-mcp-server', '--project', '/work', '--enable-web-dashboard', 'false', '--context', 'ide'],
    env: { SERENA_HOME: '/home/dev/.cache/ai-dev-workflow/serena', ADW_MCP_ENV_VARS: NETWORK_ENV.join(',') },
    tool_timeout_sec: 300,
  });
  assert.equal(desiredServers([serena], 'codex', ctx).serena.tool_timeout_sec, 300, 'the same timeout as Codex');
  assert.equal(desiredServers([context7], 'vibe', ctx).context7.tool_timeout_sec, undefined, 'Vibe\'s default without one');
  const dotnet = { id: 'serena', mcp: { ...serena.mcp, envVars: ['DOTNET_ROOT', 'HTTP_PROXY'] } };
  const codex = desiredServers([dotnet], 'codex', ctx).serena;
  assert.equal(desiredServers([dotnet], 'vibe', ctx).serena.env.ADW_MCP_ENV_VARS, codex.env_vars.join(','), 'the same names as Codex');
  assert.deepEqual(desiredServers([playwright], 'vibe', ctx).playwright.args, [playwright.mcp.command, ...playwright.mcp.args]);
});

test('defHash ignores key order', () => {
  assert.equal(defHash({ a: 1, b: { c: 2, d: 3 } }), defHash({ b: { d: 3, c: 2 }, a: 1 }));
  assert.notEqual(defHash({ a: 1 }), defHash({ a: 2 }));
});

test('planMcp: missing → add, unchanged → nothing', () => {
  const first = planMcp({ harness: 'claude', desired: { playwright: def }, current: {}, managed: {} });
  assert.deepEqual(first.actions, [{ kind: 'add', name: 'playwright', def }]);
  assert.deepEqual(first.managed, { playwright: defHash(def) });
  const second = planMcp({ harness: 'claude', desired: { playwright: def }, current: { playwright: structuredClone(def) }, managed: first.managed });
  assert.deepEqual(second.actions, []);
  assert.deepEqual(second.managed, first.managed);
  assert.deepEqual(second.warnings, []);
});

test('planMcp: a changed definition → replace', () => {
  const changed = { ...def, args: [...def.args, '--new'] };
  const r = planMcp({ harness: 'claude', desired: { playwright: changed }, current: { playwright: def }, managed: { playwright: defHash(def) } });
  assert.deepEqual(r.actions, [{ kind: 'replace', name: 'playwright', def: changed }]);
  assert.deepEqual(r.managed, { playwright: defHash(changed) });
});

test('planMcp: a managed server whose marker is gone is removed', () => {
  const r = planMcp({
    harness: 'codex', desired: {},
    current: { playwright: { command: '/x' }, mine: { command: '/y' } },
    managed: { playwright: 'sha256:x', gone: 'sha256:y' },
  });
  assert.deepEqual(r.actions, [{ kind: 'remove', name: 'playwright' }]);
  assert.deepEqual(r.managed, {});
});

test('planMcp: a same-named entry adw does not manage is left alone with a warning', () => {
  const r = planMcp({ harness: 'claude', desired: { playwright: def }, current: { playwright: { command: 'mine' } }, managed: {} });
  assert.deepEqual(r.actions, []);
  assert.deepEqual(r.managed, {});
  assert.match(r.warnings[0], /playwright exists and is not managed by adw/);
  assert.match(r.warnings[0], /^claude: /);
});

test('planMcp: an unmanaged entry equal to the desired one is adopted, without an action or a warning', () => {
  const r = planMcp({ harness: 'claude', desired: { playwright: def }, current: { playwright: { ...def, extra: 1 } }, managed: {} });
  assert.deepEqual(r.actions, []);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.managed, { playwright: defHash(def) });
});

test('planMcp: a managed entry edited by hand is replaced', () => {
  const edited = { ...def, command: '/somewhere/else' };
  const r = planMcp({ harness: 'claude', desired: { playwright: def }, current: { playwright: edited }, managed: { playwright: defHash(def) } });
  assert.deepEqual(r.actions, [{ kind: 'replace', name: 'playwright', def }]);
});

test('planMcp: keys a harness adds itself, or empty values it leaves out, are no difference', () => {
  const codex = desiredServers([playwright], 'codex', ctx).playwright;
  const opencode = desiredServers([{ id: 'p', mcp: { name: 'p', command: '/x' } }], 'opencode', ctx).p;
  assert.deepEqual(planMcp({ harness: 'codex', desired: { playwright: codex }, current: { playwright: { ...codex, enabled: true } }, managed: { playwright: defHash(codex) } }).actions, []);
  assert.deepEqual(planMcp({ harness: 'opencode', desired: { p: opencode }, current: { p: { type: 'local', command: ['/x'] } }, managed: { p: defHash(opencode) } }).actions, []);
});

test('mcpCommands: claude replace removes then adds', () => {
  assert.deepEqual(mcpCommands('claude', { kind: 'replace', name: 'p', def }).map(a => a.slice(0, 3)), [['claude', 'mcp', 'remove'], ['claude', 'mcp', 'add-json']]);
  assert.deepEqual(mcpCommands('claude', { kind: 'add', name: 'p', def }), [['claude', 'mcp', 'add-json', '--scope', 'user', 'p', JSON.stringify(def)]]);
  assert.deepEqual(mcpCommands('claude', { kind: 'remove', name: 'p' }), [['claude', 'mcp', 'remove', '-s', 'user', 'p']]);
});

test('mcpCommands: codex and opencode', () => {
  const codex = desiredServers([playwright], 'codex', ctx).playwright;
  assert.deepEqual(mcpCommands('codex', { kind: 'replace', name: 'playwright', def: codex }), [['codex', 'mcp', 'add', 'playwright', '--', codex.command, ...codex.args]]);
  assert.deepEqual(mcpCommands('codex', { kind: 'remove', name: 'playwright' }), [['codex', 'mcp', 'remove', 'playwright']]);
  const opencode = desiredServers([context7], 'opencode', ctx).context7;
  assert.deepEqual(mcpCommands('opencode', { kind: 'add', name: 'context7', def: opencode }), [
    ['opencode', 'mcp', 'add', 'context7', '--global', '--env', 'CONTEXT7_API_KEY={env:CONTEXT7_API_KEY}', '--', '/x/context7-mcp'],
  ]);
  // OpenCode 2.4.4 has no `mcp remove`: configure edits the global config instead.
  assert.deepEqual(mcpCommands('opencode', { kind: 'remove', name: 'context7' }), []);
});

test('mcpCommands: vibe adds with one --arg= per argument and --env per variable; replace removes first', () => {
  const vibe = desiredServers([context7], 'vibe', ctx).context7;
  const add = ['vibe', 'mcp', 'add', 'context7', '--transport', 'stdio', '--command', vibe.command,
    ...vibe.args.map(arg => `--arg=${arg}`), ...Object.entries(vibe.env).flatMap(([key, value]) => ['--env', `${key}=${value}`])];
  assert.deepEqual(mcpCommands('vibe', { kind: 'add', name: 'context7', def: vibe }), [add]);
  assert.deepEqual(add.slice(8, 10), ['--arg=/x/context7-mcp', '--env']);
  assert.deepEqual(mcpCommands('vibe', { kind: 'replace', name: 'context7', def: vibe }), [['vibe', 'mcp', 'remove', 'context7'], add]);
  assert.deepEqual(mcpCommands('vibe', { kind: 'remove', name: 'context7' }), [['vibe', 'mcp', 'remove', 'context7']]);
  // An argument that starts with - stays an argument.
  const playwrightDef = desiredServers([playwright], 'vibe', ctx).playwright;
  assert.ok(mcpCommands('vibe', { kind: 'add', name: 'playwright', def: playwrightDef })[0].includes('--arg=--headless'));
  const serenaDef = desiredServers([serena], 'vibe', ctx).serena;
  const serenaAdd = mcpCommands('vibe', { kind: 'add', name: 'serena', def: serenaDef })[0];
  assert.deepEqual(serenaAdd.slice(serenaAdd.indexOf('--tool-timeout-sec'), serenaAdd.indexOf('--tool-timeout-sec') + 2), ['--tool-timeout-sec', '300']);
});

test('readMarkers: mcp.vibe may only set Vibe\'s tool timeout, as a positive number', t => {
  const dir = temp(t, 'adw-markers-vibe-');
  const marker = (id, vibe) => ({ id, mcp: { name: id, command: '/x', vibe } });
  writeFileSync(path.join(dir, 'a.json'), JSON.stringify(marker('a', { tool_timeout_sec: 300 })));
  writeFileSync(path.join(dir, 'b.json'), JSON.stringify(marker('b', { tool_timeout_sec: '300' })));
  writeFileSync(path.join(dir, 'c.json'), JSON.stringify(marker('c', { prompt: 'x' })));
  writeFileSync(path.join(dir, 'd.json'), JSON.stringify(marker('d', [])));
  const warnings = [];
  assert.deepEqual(readMarkers(dir, warning => warnings.push(warning)).map(m => m.id), ['a']);
  assert.equal(warnings.length, 3);
  assert.match(warnings.join('\n'), /b\.json: mcp\.vibe/);
});

test('withCodexServerExtras writes env_vars and returns the same object when nothing changes', () => {
  const codex = desiredServers([serena], 'codex', ctx).serena;
  const config = { model: 'm', mcp_servers: { serena: { command: codex.command, args: codex.args }, mine: { command: '/y' } } };
  const next = withCodexServerExtras(config, 'serena', codex);
  assert.notEqual(next, config);
  assert.deepEqual(config.mcp_servers.serena, { command: codex.command, args: codex.args }, 'input not mutated');
  assert.deepEqual(next.mcp_servers.serena.env_vars, NETWORK_ENV);
  assert.deepEqual(next.mcp_servers.serena.env, codex.env);
  assert.equal(next.mcp_servers.serena.tool_timeout_sec, 300);
  assert.deepEqual(next.mcp_servers.mine, { command: '/y' });
  assert.equal(withCodexServerExtras(next, 'serena', codex), next);
  assert.equal(withCodexServerExtras(config, 'absent', codex), config);
});

test('configure: first start registers every server in every harness', t => {
  const { home, state, fake, options } = setup(t);
  const r = configure(options);
  assert.deepEqual(r.failed, []);
  assert.deepEqual(r.warnings, []);
  assert.equal(r.changed, true);
  const claude = JSON.parse(readFileSync(path.join(home, '.claude.json'), 'utf8')).mcpServers;
  assert.deepEqual(Object.keys(claude).sort(), ['context7', 'playwright', 'serena']);
  const codex = readCodexConfig(home).mcp_servers;
  assert.deepEqual(codex.context7.env_vars, ['CONTEXT7_API_KEY', ...NETWORK_ENV]);
  assert.equal(codex.serena.tool_timeout_sec, 300);
  assert.deepEqual(codex.playwright.env, { PLAYWRIGHT_BROWSERS_PATH: '/opt/ms-playwright' });
  assert.deepEqual(Object.keys(readOpenCodeConfig(home).value.mcp.servers).sort(), ['context7', 'playwright', 'serena']);
  const managed = JSON.parse(readFileSync(path.join(state, 'managed.json'), 'utf8'));
  assert.equal(managed.version, 1);
  assert.deepEqual(Object.keys(managed.mcp).sort(), ['claude', 'codex', 'opencode']);
  assert.equal(managed.mcp.claude.serena, defHash(desiredServers([serena], 'claude', { workspace: '/work', home }).serena));
  assert.equal(fake.calls.filter(argv => argv[0] === 'claude').length, 3);
});

test('configure: an unchanged second start runs no write command and does not rewrite managed.json', t => {
  const { home, state, fake, options } = setup(t);
  configure(options);
  const files = [path.join(state, 'managed.json'), path.join(home, '.codex', 'config.toml'), path.join(home, '.claude.json')];
  files.forEach(backdate);
  const mtimes = files.map(file => statSync(file).mtimeMs);
  fake.calls.length = 0;
  const r = configure(options);
  assert.deepEqual(fake.calls, []);
  assert.deepEqual(r, { changed: false, warnings: [], failed: [] });
  assert.deepEqual(files.map(file => statSync(file).mtimeMs), mtimes);
});

test('configure: a dropped Feature disappears from all three harnesses, nothing else does', t => {
  const { home, state, markersDir, options } = setup(t);
  configure(options);
  const opencodeFile = path.join(home, '.config', 'opencode', 'opencode.json');
  const withComment = readFileSync(opencodeFile, 'utf8').replace('{', '{\n  // mine\n  "theme": "x",');
  writeFileSync(opencodeFile, withComment);
  writeMarkers(markersDir, [context7, serena]);
  const r = configure(options);
  assert.deepEqual(r.failed, []);
  assert.equal(r.changed, true);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(path.join(home, '.claude.json'), 'utf8')).mcpServers).sort(), ['context7', 'serena']);
  assert.deepEqual(Object.keys(readCodexConfig(home).mcp_servers).sort(), ['context7', 'serena']);
  const opencode = readFileSync(opencodeFile, 'utf8');
  assert.match(opencode, /\/\/ mine/);
  assert.deepEqual(Object.keys(readOpenCodeConfig(home).value.mcp.servers).sort(), ['context7', 'serena']);
  const managed = JSON.parse(readFileSync(path.join(state, 'managed.json'), 'utf8'));
  for (const harness of ['claude', 'codex', 'opencode']) assert.deepEqual(Object.keys(managed.mcp[harness]).sort(), ['context7', 'serena']);
});

test('configure: a server registered before managed.json was written is adopted, not warned about', t => {
  const { state, fake, options } = setup(t);
  configure(options);
  rmSync(path.join(state, 'managed.json'));
  fake.calls.length = 0;
  const r = configure(options);
  assert.deepEqual(r.failed, []);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(fake.calls.filter(argv => argv[1] === 'mcp'), []);
  const managed = JSON.parse(readFileSync(path.join(state, 'managed.json'), 'utf8'));
  for (const harness of ['claude', 'codex', 'opencode']) {
    assert.deepEqual(Object.keys(managed.mcp[harness]).sort(), ['context7', 'playwright', 'serena']);
  }
});

test('configure: a user server with a managed name is never touched', t => {
  const { home, fake, options } = setup(t, { harnesses: ['claude'], markers: [playwright] });
  writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { playwright: { command: 'mine' } } }));
  const r = configure(options);
  assert.deepEqual(fake.calls, []);
  assert.match(r.warnings.join('\n'), /claude: MCP server playwright exists and is not managed by adw; left as is/);
  assert.deepEqual(JSON.parse(readFileSync(path.join(home, '.claude.json'), 'utf8')).mcpServers, { playwright: { command: 'mine' } });
});

test('configure: an invalid ~/.claude.json fails claude only and names the file', t => {
  const { home, state, fake, options } = setup(t);
  writeFileSync(path.join(home, '.claude.json'), '{ broken');
  const r = configure(options);
  assert.match(r.failed.join('\n'), /~\/\.claude\.json/);
  assert.equal(r.failed.length, 1);
  assert.ok(fake.calls.some(a => a[0] === 'codex'));
  assert.ok(fake.calls.some(a => a[0] === 'opencode'));
  assert.ok(!fake.calls.some(a => a[0] === 'claude'));
  const managed = JSON.parse(readFileSync(path.join(state, 'managed.json'), 'utf8'));
  assert.equal(managed.mcp.claude, undefined);
  assert.ok(managed.mcp.codex.playwright);
});

test('configure: a failing harness command fails that harness and keeps what succeeded', t => {
  const { state, fake, options } = setup(t, { harnesses: ['claude', 'codex'] });
  const run = argv => argv[0] === 'claude' && argv.includes('serena') ? { status: 1, stdout: '', stderr: 'boom' } : fake.run(argv);
  const r = configure({ ...options, run });
  assert.equal(r.failed.length, 1);
  assert.match(r.failed[0], /^claude: .*serena.*boom/);
  const managed = JSON.parse(readFileSync(path.join(state, 'managed.json'), 'utf8'));
  assert.deepEqual(Object.keys(managed.mcp.claude).sort(), ['context7', 'playwright']);
  assert.deepEqual(Object.keys(managed.mcp.codex).sort(), ['context7', 'playwright', 'serena']);
});

test('configure: harnesses that are not installed are skipped', t => {
  const { home, state, fake, options } = setup(t, { harnesses: [] });
  writeFileSync(path.join(home, '.claude.json'), '{ broken');
  const r = configure(options);
  assert.deepEqual(r, { changed: false, warnings: [], failed: [] });
  assert.deepEqual(fake.calls, []);
  assert.ok(!existsSync(path.join(state, 'managed.json')));
  const codexOnly = setup(t, { harnesses: ['codex'] });
  configure(codexOnly.options);
  assert.deepEqual([...new Set(codexOnly.fake.calls.map(argv => argv[0]))], ['codex']);
});

test('rootRefusal: root refuses when remote-user names another user, never otherwise', () => {
  assert.match(rootRefusal({ uid: 0, remoteUser: 'dev' }), /as root.*dev.*docker exec -u dev/s);
  assert.equal(rootRefusal({ uid: 0, remoteUser: 'root' }), null);
  assert.equal(rootRefusal({ uid: 0, remoteUser: undefined }), null);
  assert.equal(rootRefusal({ uid: 0, remoteUser: '' }), null);
  assert.equal(rootRefusal({ uid: 1000, remoteUser: 'dev' }), null);
});

test('configure: an unreadable managed.json says it cannot be read, not that it is invalid JSON', t => {
  const { state, fake, options } = setup(t);
  mkdirSync(path.join(state, 'managed.json'));
  const r = configure(options);
  assert.equal(r.failed.length, 1);
  assert.match(r.failed[0], /managed\.json could not be read/);
  assert.doesNotMatch(r.failed[0], /not valid JSON/);
  assert.deepEqual(fake.calls.filter(argv => argv[1] === 'mcp'), []);
});

test('configure: a managed.json the user may not read names the likely cause and the fix', t => {
  const { state, options } = setup(t);
  const file = path.join(state, 'managed.json');
  writeFileSync(file, '{}');
  chmodSync(file, 0);
  const r = configure(options);
  assert.equal(r.failed.length, 1);
  assert.match(r.failed[0], /managed\.json could not be read \(EACCES/);
  assert.match(r.failed[0], /run as root.*chown/);
});

test('configure: an invalid managed.json changes nothing and names the file, the startup hooks still run', t => {
  const { state, startupDir, fake, options } = setup(t);
  writeFileSync(path.join(state, 'managed.json'), '{ broken');
  mkdirSync(startupDir);
  writeFileSync(path.join(startupDir, '10-hook'), '#!/bin/sh\nexit 0\n');
  chmodSync(path.join(startupDir, '10-hook'), 0o755);
  const hooks = [];
  const r = configure({ ...options, run: argv => (argv[0].startsWith('/') ? (hooks.push(argv[0]), ok()) : fake.run(argv)) });
  assert.deepEqual(fake.calls, []);
  assert.deepEqual(hooks, [path.join(startupDir, '10-hook')]);
  assert.match(r.failed.join('\n'), /managed\.json/);
  // The way out: fix the file, or delete it and take over the servers adw registered before.
  assert.match(r.failed.join('\n'), /fix it or delete it/);
  assert.match(r.failed.join('\n'), /no longer updates or removes/);
  assert.equal(readFileSync(path.join(state, 'managed.json'), 'utf8'), '{ broken');
});

const writeCalls = calls => calls.filter(argv => argv[0] !== 'git' && !argv.includes('list'));

test('configure: superpowers is installed in claude and codex, and an unchanged start only lists', t => {
  const { home, state, fake, options } = setup(t, { markers: [superpowers] });
  const r = configure(options);
  assert.deepEqual(r.failed, []);
  assert.deepEqual(writeCalls(fake.calls), [
    ['claude', 'plugin', 'marketplace', 'add', '/opt/superpowers'],
    ['claude', 'plugin', 'install', 'superpowers@superpowers-dev', '--scope', 'user'],
    ['codex', 'plugin', 'marketplace', 'add', codexMarketplace, '--json'],
    ['codex', 'plugin', 'add', 'superpowers@agent-runtime', '--json'],
  ]);
  assert.deepEqual(readOpenCodeConfig(home).value.plugins, ['/opt/superpowers']);
  const managed = JSON.parse(readFileSync(path.join(state, 'managed.json'), 'utf8'));
  for (const harness of ['claude', 'codex', 'opencode']) assert.deepEqual(managed.plugins[harness], { superpowers: superpowers.plugin });
  fake.calls.length = 0;
  assert.deepEqual(configure(options), { changed: false, warnings: [], failed: [] });
  assert.deepEqual(writeCalls(fake.calls), []);
});

test('configure: a new superpowers revision reinstalls, a dropped Feature uninstalls', t => {
  const { home, state, markersDir, fake, options } = setup(t, { markers: [superpowers] });
  configure(options);
  fake.calls.length = 0;
  writeMarkers(markersDir, [{ ...superpowers, plugin: { ...superpowers.plugin, revision: 'bbb' } }]);
  const r = configure(options);
  assert.deepEqual(r.failed, []);
  assert.deepEqual(writeCalls(fake.calls), [
    ['claude', 'plugin', 'uninstall', 'superpowers@superpowers-dev', '--scope', 'user'],
    ['claude', 'plugin', 'marketplace', 'update', 'superpowers-dev'],
    ['claude', 'plugin', 'install', 'superpowers@superpowers-dev', '--scope', 'user'],
    ['codex', 'plugin', 'remove', 'superpowers@agent-runtime', '--json'],
    ['codex', 'plugin', 'marketplace', 'add', codexMarketplace, '--json'],
    ['codex', 'plugin', 'add', 'superpowers@agent-runtime', '--json'],
  ]);
  assert.equal(JSON.parse(readFileSync(path.join(state, 'managed.json'), 'utf8')).plugins.claude.superpowers.revision, 'bbb');

  fake.calls.length = 0;
  writeMarkers(markersDir, [playwright]);
  configure(options);
  assert.deepEqual(writeCalls(fake.calls).filter(argv => argv[1] === 'plugin'), [
    ['claude', 'plugin', 'uninstall', 'superpowers@superpowers-dev', '--scope', 'user'],
    ['claude', 'plugin', 'marketplace', 'remove', 'superpowers-dev'],
    ['codex', 'plugin', 'remove', 'superpowers@agent-runtime', '--json'],
    ['codex', 'plugin', 'marketplace', 'remove', 'agent-runtime', '--json'],
  ]);
  assert.deepEqual(readOpenCodeConfig(home).value.plugins, []);
  assert.equal(JSON.parse(readFileSync(path.join(state, 'managed.json'), 'utf8')).plugins.claude, undefined);
});

test('opencode superpowers is a config entry, comments kept, written once', t => {
  const { home, fake, options } = setup(t, { harnesses: ['opencode'], markers: [superpowers] });
  const file = path.join(home, '.config', 'opencode', 'opencode.jsonc');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, '{\n  // mine\n  "plugins": ["my-plugin"]\n}\n');
  const r = configure(options);
  assert.deepEqual(r.failed, []);
  assert.deepEqual(fake.calls, []);
  const text = readFileSync(file, 'utf8');
  assert.match(text, /\/\/ mine/);
  assert.deepEqual(readOpenCodeConfig(home).value.plugins, ['my-plugin', '/opt/superpowers']);
  backdate(file);
  const mtime = statSync(file).mtimeMs;
  assert.equal(configure(options).changed, false);
  assert.equal(statSync(file).mtimeMs, mtime);
});

test('configure: the Codex marketplace of the old home is swapped for the static one', t => {
  const { home, fake, logs, options } = setup(t, { harnesses: ['codex'], markers: [superpowers] });
  // As the legacy import brings ~/.codex along: the old marketplace below /home/dev no longer exists.
  writeCodexConfig(home, {
    marketplaces: { 'agent-runtime': { source_type: 'local', source: '/home/dev/.cache/ai-dev-workflow/codex-marketplace' } },
    plugins: { 'superpowers@agent-runtime': { enabled: true } },
  });
  const r = configure(options);
  assert.deepEqual(r.failed, []);
  assert.deepEqual(fake.calls.filter(argv => argv[0] === 'codex' && argv[1] === 'plugin'), [
    ['codex', 'plugin', 'marketplace', 'remove', 'agent-runtime', '--json'],
    ['codex', 'plugin', 'list', '--marketplace', 'agent-runtime', '--json'],
    ['codex', 'plugin', 'remove', 'superpowers@agent-runtime', '--json'],
    ['codex', 'plugin', 'marketplace', 'add', codexMarketplace, '--json'],
    ['codex', 'plugin', 'add', 'superpowers@agent-runtime', '--json'],
  ]);
  assert.match(logs.join('\n'), /remove plugin marketplace agent-runtime/);
  assert.equal(readCodexConfig(home).marketplaces['agent-runtime'].source, codexMarketplace);
  fake.calls.length = 0;
  assert.equal(configure(options).changed, false);
  assert.deepEqual(writeCalls(fake.calls), []);
});

test('configure: a dropped superpowers Feature whose static Codex marketplace is gone is still uninstalled', t => {
  const { root, home, state, markersDir, fake, options } = setup(t, { harnesses: ['codex'], markers: [] });
  const gone = path.join(root, 'codex-marketplace');
  mkdirSync(gone);
  writeMarkers(markersDir, [{ ...superpowers, plugin: { ...superpowers.plugin, codexMarketplace: gone } }]);
  configure(options);
  rmSync(gone, { recursive: true });
  writeMarkers(markersDir, []);
  fake.calls.length = 0;
  const r = configure(options);
  assert.deepEqual(r.failed, []);
  assert.deepEqual(writeCalls(fake.calls), [
    ['codex', 'plugin', 'marketplace', 'remove', 'agent-runtime', '--json'],
    ['codex', 'plugin', 'remove', 'superpowers@agent-runtime', '--json'],
  ]);
  const config = readCodexConfig(home);
  assert.deepEqual([config.marketplaces ?? {}, config.plugins ?? {}], [{}, {}]);
  assert.equal(JSON.parse(readFileSync(path.join(state, 'managed.json'), 'utf8')).plugins.codex, undefined);
});

test('configure: a Claude superpowers-dev marketplace of the user is never repointed or removed', t => {
  const { state, markersDir, fake, options } = setup(t, { harnesses: ['claude'], markers: [superpowers] });
  // The user's own clone, added and installed before adw.
  fake.run(['claude', 'plugin', 'marketplace', 'add', '/home/me/src/superpowers']);
  fake.run(['claude', 'plugin', 'install', 'superpowers@superpowers-dev', '--scope', 'user']);
  fake.calls.length = 0;
  const r = configure(options);
  assert.deepEqual(r.failed, []);
  assert.deepEqual(writeCalls(fake.calls), []);
  assert.match(r.warnings.join('\n'), /claude: plugin marketplace superpowers-dev comes from \/home\/me\/src\/superpowers.*left as is/);
  assert.ok(!existsSync(path.join(state, 'managed.json')));
  writeMarkers(markersDir, []);
  configure(options);
  assert.deepEqual(writeCalls(fake.calls), []);
  assert.deepEqual(JSON.parse(fake.run(['claude', 'plugin', 'marketplace', 'list', '--json']).stdout).map(entry => entry.path), ['/home/me/src/superpowers']);
});

test('configure: a failing plugin command fails that harness only', t => {
  const { state, fake, options } = setup(t, { harnesses: ['claude', 'codex'], markers: [superpowers] });
  const run = argv => (argv[0] === 'claude' && argv[2] === 'install' ? fail('network down') : fake.run(argv));
  const r = configure({ ...options, run });
  assert.equal(r.failed.length, 1);
  assert.match(r.failed[0], /^claude: .*network down/);
  const managed = JSON.parse(readFileSync(path.join(state, 'managed.json'), 'utf8'));
  assert.equal(managed.plugins.claude, undefined);
  assert.ok(managed.plugins.codex.superpowers);
});

test('configure: the Codex base config trusts the workspace and is written only on a difference', t => {
  const { home, options } = setup(t, { harnesses: ['codex'], markers: [] });
  configure(options);
  const config = readCodexConfig(home);
  assert.equal(config.cli_auth_credentials_store, 'file');
  assert.equal(config.check_for_update_on_startup, false);
  assert.equal(config.projects['/work'].trust_level, 'trusted');
  const file = path.join(home, '.codex', 'config.toml');
  backdate(file);
  const mtime = statSync(file).mtimeMs;
  assert.equal(configure(options).changed, false);
  assert.equal(statSync(file).mtimeMs, mtime);
  const unset = setup(t, { harnesses: [], markers: [] });
  configure(unset.options);
  assert.ok(!existsSync(path.join(unset.home, '.codex', 'config.toml')));
});

test('configure: an invalid ~/.codex/config.toml fails codex once, the others go on', t => {
  const { home, fake, options } = setup(t, { markers: [playwright, superpowers] });
  mkdirSync(path.join(home, '.codex'));
  writeFileSync(path.join(home, '.codex', 'config.toml'), 'nope = [');
  const r = configure(options);
  assert.equal(r.failed.length, 1);
  assert.match(r.failed[0], /^codex: .*~\/\.codex\/config\.toml/);
  assert.ok(!fake.calls.some(argv => argv[0] === 'codex'));
  assert.ok(fake.calls.some(argv => argv[0] === 'claude' && argv[1] === 'plugin'));
});

test('configure imports the legacy home once, before the Codex base config', t => {
  const { root, home, state, legacy, logs, options } = setup(t, { harnesses: ['codex'], markers: [] });
  const stateHome = path.join(state, 'home');
  mkdirSync(path.join(stateHome, '.codex'), { recursive: true });
  rmSync(home, { recursive: true });
  mkdirSync(home);
  symlinkSync(path.join(stateHome, '.codex'), path.join(home, '.codex'));
  mkdirSync(path.join(legacy, '.codex'), { recursive: true });
  writeFileSync(path.join(legacy, '.codex', 'config.toml'), 'model = "old"\n');
  writeFileSync(path.join(legacy, '.codex', 'auth.json'), '{"token":"old"}');
  const r = configure(options);
  assert.deepEqual(r.failed, []);
  assert.ok(logs.includes('imported .codex (2 files) from the old home'));
  const config = readCodexConfig(home);
  assert.equal(config.model, 'old');
  assert.equal(config.projects['/work'].trust_level, 'trusted');
  assert.equal(readFileSync(path.join(stateHome, '.codex', 'auth.json'), 'utf8'), '{"token":"old"}');
  assert.equal(JSON.parse(readFileSync(path.join(state, 'managed.json'), 'utf8')).legacyHomeImported, true);
  assert.ok(root);
});

test('configure runs the startup hooks after the registration, then the advisories', t => {
  const { root, startupDir, fake, options } = setup(t, { harnesses: ['claude', 'git'], markers: [playwright, superpowers] });
  const workspace = path.join(root, 'project');
  mkdirSync(workspace, { recursive: true });
  writeFileSync(path.join(workspace, '.git'), `gitdir: ${path.join(root, 'elsewhere', '.git')}\n`);
  mkdirSync(startupDir);
  writeFileSync(path.join(startupDir, '10-hook'), '#!/bin/sh\nexit 0\n');
  chmodSync(path.join(startupDir, '10-hook'), 0o755);
  const order = [];
  const run = argv => {
    order.push(argv[0] === path.join(startupDir, '10-hook') ? 'hook' : argv.slice(0, 3).join(' '));
    return argv[0].startsWith('/') ? ok() : fake.run(argv);
  };
  const r = configure({ ...options, workspace, run });
  assert.deepEqual(r.failed, []);
  const first = name => order.indexOf(name);
  assert.ok(first('claude mcp add-json') < first('claude plugin list'));
  assert.ok(first('claude plugin install') < first('hook'));
  assert.ok(first('hook') < first('git config --global'));
  assert.deepEqual(fake.calls.filter(argv => argv[0] === 'git').at(-1), ['git', 'config', '--global', '--add', 'safe.directory', workspace]);
  const warnings = r.warnings.join('\n');
  assert.match(warnings, /Git directory/);
  // safe.directory is set once: the next start only reads it.
  fake.calls.length = 0;
  configure({ ...options, workspace, run });
  assert.deepEqual(fake.calls.filter(argv => argv[0] === 'git'), [['git', 'config', '--global', '--get-all', 'safe.directory']]);
});

test('configure: safe.directory is added next to the user\'s entries, and left alone when listed or *', t => {
  const { home, fake, options } = setup(t, { harnesses: ['git'], markers: [] });
  const file = path.join(home, '.gitconfig-safe');
  const gitCalls = () => fake.calls.filter(argv => argv[0] === 'git');
  writeFileSync(file, '/other\n');
  configure(options);
  assert.equal(readFileSync(file, 'utf8'), '/other\n/work\n');
  assert.deepEqual(gitCalls().at(-1), ['git', 'config', '--global', '--add', 'safe.directory', '/work']);
  for (const listed of ['/other\n/work\n', '*\n']) {
    writeFileSync(file, listed);
    fake.calls.length = 0;
    configure(options);
    assert.deepEqual(gitCalls(), [['git', 'config', '--global', '--get-all', 'safe.directory']]);
    assert.equal(readFileSync(file, 'utf8'), listed);
  }
});

test('configure works without .adw/project.json and never reads it', t => {
  const { root, options } = setup(t, { markers: [playwright, superpowers] });
  const workspace = path.join(root, 'project');
  mkdirSync(path.join(workspace, '.adw'), { recursive: true });
  writeFileSync(path.join(workspace, '.adw', 'project.json'), '{ not json');
  const reads = t.mock.method(fs, 'readFileSync');
  syncBuiltinESMExports();
  let r;
  try { r = configure({ ...options, workspace }); }
  finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.deepEqual(r.failed, []);
  assert.ok(reads.mock.calls.length > 0);
  const read = reads.mock.calls.map(call => String(call.arguments[0]));
  assert.ok(!read.some(file => file.includes(path.join('.adw', 'project.json'))), read.join('\n'));
});

test('managedKey: the default config dir keeps the harness name, another one is named after its directory', () => {
  const home = '/home/dev';
  assert.equal(managedKey('claude', home, {}), 'claude');
  assert.equal(managedKey('claude', home, { CLAUDE_CONFIG_DIR: '' }), 'claude');
  assert.equal(managedKey('claude', home, { CLAUDE_CONFIG_DIR: '/logs/agent/sessions' }), 'claude@/logs/agent/sessions');
  assert.equal(managedKey('codex', home, { CODEX_HOME: '/tmp/codex-acp-home' }), 'codex@/tmp/codex-acp-home');
  assert.equal(managedKey('codex', home, { CODEX_HOME: '/home/dev/.codex' }), 'codex', 'the default dir named explicitly');
  assert.equal(managedKey('codex', home, { CODEX_HOME: '/home/dev/.codex/' }), 'codex');
  assert.equal(managedKey('opencode', home, { CLAUDE_CONFIG_DIR: '/x', CODEX_HOME: '/y' }), 'opencode');
  assert.equal(managedKey('vibe', '/h', { VIBE_HOME: '/x' }), 'vibe@/x');
  assert.equal(managedKey('vibe', '/h', {}), 'vibe');
  assert.equal(managedKey('vibe', '/h', { VIBE_HOME: '/h/.vibe' }), 'vibe');
});

test('configure with CLAUDE_CONFIG_DIR and CODEX_HOME registers there, keeps its own record, and leaves the default dirs alone', t => {
  const { root, home, state, options } = setup(t, { harnesses: ['claude', 'codex'], markers: [playwright, superpowers] });
  // A state file of an earlier version: the default keys only.
  configure(options);
  const defaultClaude = readFileSync(path.join(home, '.claude.json'), 'utf8');
  const defaultCodex = readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8');
  const before = JSON.parse(readFileSync(path.join(state, 'managed.json'), 'utf8'));
  const claudeDir = path.join(root, 'sessions');
  const codexHome = path.join(root, 'codex-acp-home');
  const env = { CLAUDE_CONFIG_DIR: claudeDir, CODEX_HOME: codexHome };
  // Harbor writes its own settings first; they stay.
  mkdirSync(codexHome);
  writeFileSync(path.join(codexHome, 'config.toml'), 'model = "gpt"\ncli_auth_credentials_store = "file"\n');
  const fake = fakeHarnesses(home, env);
  const logs = [];
  const r = configure({ ...options, env, run: fake.run, log: message => logs.push(message) });
  assert.deepEqual(r.failed, []);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(path.join(claudeDir, '.claude.json'), 'utf8')).mcpServers), ['playwright']);
  const codex = readCodexConfig(home, env);
  assert.equal(codex.model, 'gpt');
  assert.deepEqual(Object.keys(codex.mcp_servers), ['playwright']);
  assert.deepEqual(codex.mcp_servers.playwright.env, { PLAYWRIGHT_BROWSERS_PATH: '/opt/ms-playwright' }, 'extras go to CODEX_HOME');
  assert.equal(codex.projects['/work'].trust_level, 'trusted', 'base config goes to CODEX_HOME');
  assert.ok(codex.plugins['superpowers@agent-runtime']);
  assert.equal(readFileSync(path.join(home, '.claude.json'), 'utf8'), defaultClaude);
  assert.equal(readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8'), defaultCodex);
  assert.match(logs.join('\n'), new RegExp(`claude@${claudeDir}: add MCP server playwright`));
  const managed = JSON.parse(readFileSync(path.join(state, 'managed.json'), 'utf8'));
  assert.deepEqual(Object.keys(managed.mcp).sort(), ['claude', `claude@${claudeDir}`, 'codex', `codex@${codexHome}`]);
  assert.deepEqual(Object.keys(managed.plugins).sort(), ['claude', `claude@${claudeDir}`, 'codex', `codex@${codexHome}`]);
  for (const kind of ['mcp', 'plugins']) {
    for (const key of ['claude', 'codex']) assert.deepEqual(managed[kind][key], before[kind][key], `${kind}.${key} unchanged`);
  }
  // Each dir is reconciled against its own record: an unchanged run in either dir writes nothing.
  fake.calls.length = 0;
  assert.equal(configure({ ...options, env, run: fake.run }).changed, false);
  assert.deepEqual(writeCalls(fake.calls), []);
  const again = fakeHarnesses(home);
  again.calls.length = 0;
  const unchanged = configure({ ...options, run: again.run });
  assert.deepEqual(unchanged.failed, []);
  assert.deepEqual(writeCalls(again.calls).filter(argv => argv[1] === 'mcp'), []);
});

test('configure: a server the user added under a managed name in another config dir is left alone', t => {
  const { root, home, options } = setup(t, { harnesses: ['claude'], markers: [playwright] });
  configure(options);
  const claudeDir = path.join(root, 'sessions');
  mkdirSync(claudeDir);
  writeFileSync(path.join(claudeDir, '.claude.json'), JSON.stringify({ mcpServers: { playwright: { command: 'mine' } } }));
  const env = { CLAUDE_CONFIG_DIR: claudeDir };
  const fake = fakeHarnesses(home, env);
  const r = configure({ ...options, env, run: fake.run });
  assert.deepEqual(fake.calls, []);
  assert.match(r.warnings.join('\n'), new RegExp(`claude@${claudeDir}: MCP server playwright exists and is not managed by adw; left as is`));
  assert.deepEqual(JSON.parse(readFileSync(path.join(claudeDir, '.claude.json'), 'utf8')).mcpServers, { playwright: { command: 'mine' } });
});

test('configure: an invalid config file in CLAUDE_CONFIG_DIR names that file', t => {
  const { root, home, options } = setup(t, { harnesses: ['claude'], markers: [playwright] });
  const claudeDir = path.join(root, 'sessions');
  mkdirSync(claudeDir);
  writeFileSync(path.join(claudeDir, '.claude.json'), '{ broken');
  const env = { CLAUDE_CONFIG_DIR: claudeDir };
  const r = configure({ ...options, env, run: fakeHarnesses(home, env).run });
  assert.equal(r.failed.length, 1);
  assert.ok(r.failed[0].startsWith(`claude@${claudeDir}: ${claudeDir}/.claude.json is not valid JSON`), r.failed[0]);
});

test('configure registerOnly registers, but neither imports the old home nor runs the startup hooks or advisories', t => {
  const { root, state, legacy, startupDir, fake, options } = setup(t, { harnesses: ['claude', 'git'], markers: [playwright, superpowers] });
  mkdirSync(path.join(legacy, '.codex'), { recursive: true });
  writeFileSync(path.join(legacy, '.codex', 'config.toml'), 'model = "old"\n');
  mkdirSync(startupDir);
  writeFileSync(path.join(startupDir, '50-e2e-seed'), '#!/bin/sh\nexit 0\n');
  chmodSync(path.join(startupDir, '50-e2e-seed'), 0o755);
  const workspace = path.join(root, 'project');
  const hooks = [];
  const run = argv => (argv[0].startsWith('/') ? (hooks.push(argv[0]), ok()) : fake.run(argv));
  const r = configure({ ...options, workspace, run, registerOnly: true });
  assert.deepEqual(r.failed, []);
  assert.deepEqual(r.warnings, [], 'no advisories');
  assert.deepEqual(hooks, []);
  assert.ok(!fake.calls.some(argv => argv[0] === 'git'), 'no safe.directory');
  assert.ok(fake.calls.some(argv => argv.join(' ') === 'claude plugin install superpowers@superpowers-dev --scope user'));
  const managed = JSON.parse(readFileSync(path.join(state, 'managed.json'), 'utf8'));
  assert.ok(managed.mcp.claude.playwright);
  assert.equal(managed.legacyHomeImported, undefined);
  assert.ok(!existsSync(path.join(state, 'home', '.codex')));
});

const BIN = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'bin', 'adw-configure');

function runBin(t, args, { managed } = {}) {
  const root = temp(t, 'adw-configure-bin-');
  const state = path.join(root, 'state');
  mkdirSync(state);
  if (managed !== undefined) writeFileSync(path.join(state, 'managed.json'), managed);
  // No harness on PATH: only the arguments and managed.json are exercised.
  return spawnSync(process.execPath, [BIN, ...args], {
    encoding: 'utf8',
    env: { HOME: root, PATH: path.join(root, 'empty-bin'), ADW_STATE: state, ADW_WORKSPACE: root },
  });
}

test('adw-configure: a failure fails --register-only, never the container start', t => {
  const plain = runBin(t, [], { managed: '{ broken' });
  assert.equal(plain.status, 0);
  assert.match(plain.stderr, /adw-configure: failed: .*managed\.json/);
  const registerOnly = runBin(t, ['--register-only'], { managed: '{ broken' });
  assert.equal(registerOnly.status, 1);
  assert.match(registerOnly.stderr, /adw-configure: failed: .*managed\.json/);
  assert.equal(runBin(t, ['--register-only']).status, 0);
});

test('adw-configure refuses an unknown argument', t => {
  const result = runBin(t, ['--bogus']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--bogus/);
  assert.match(result.stderr, /--register-only/);
});

test('configure registerOnly fails when CLAUDE_CONFIG_DIR or CODEX_HOME is set but its CLI is missing; a start only skips it', t => {
  const { root, home, fake, options } = setup(t, { harnesses: ['opencode'], markers: [playwright] });
  const env = { CLAUDE_CONFIG_DIR: path.join(root, 'sessions'), CODEX_HOME: path.join(root, 'codex-acp-home') };
  const r = configure({ ...options, env, registerOnly: true, run: fakeHarnesses(home, env).run });
  assert.deepEqual(r.failed, [
    `CLAUDE_CONFIG_DIR is set (${env.CLAUDE_CONFIG_DIR}), but claude is not on PATH; nothing was registered there`,
    `CODEX_HOME is set (${env.CODEX_HOME}), but codex is not on PATH; nothing was registered there`,
  ]);
  const start = configure({ ...options, env, run: fake.run });
  assert.deepEqual(start.failed, []);
  const unset = configure({ ...options, registerOnly: true, run: fake.run });
  assert.deepEqual(unset.failed, []);
});

const vibeNames = home => Object.keys(readVibeServers(home)).sort();

test('configure: vibe gets every server once, and an unchanged second start runs no command', t => {
  const { home, state, fake, options } = setup(t, { harnesses: ['vibe'] });
  const r = configure(options);
  assert.deepEqual(r.failed, []);
  assert.deepEqual(r.warnings, []);
  assert.equal(r.changed, true);
  assert.deepEqual(vibeNames(home), ['context7', 'playwright', 'serena']);
  assert.deepEqual(fake.calls.map(argv => argv.slice(0, 4).join(' ')).sort(),
    ['vibe mcp add context7', 'vibe mcp add playwright', 'vibe mcp add serena']);
  const serenaEntry = readVibeServers(home).serena;
  assert.equal(serenaEntry.command, MCP_ENV_WRAPPER);
  assert.equal(serenaEntry.tool_timeout_sec, 300);
  assert.deepEqual(serenaEntry.args.slice(-2), ['--context', 'ide']);
  const managed = JSON.parse(readFileSync(path.join(state, 'managed.json'), 'utf8'));
  assert.deepEqual(Object.keys(managed.mcp), ['vibe']);
  assert.equal(managed.mcp.vibe.serena, defHash(desiredServers([serena], 'vibe', { workspace: '/work', home }).serena));
  const files = [path.join(state, 'managed.json'), vibeConfigFile(home)];
  files.forEach(backdate);
  const mtimes = files.map(file => statSync(file).mtimeMs);
  fake.calls.length = 0;
  assert.deepEqual(configure(options), { changed: false, warnings: [], failed: [] });
  assert.deepEqual(fake.calls, []);
  assert.deepEqual(files.map(file => statSync(file).mtimeMs), mtimes);
});

test('configure: a changed server is removed and added again in vibe, a dropped Feature removed, the user\'s own kept', t => {
  const { home, markersDir, fake, options } = setup(t, { harnesses: ['vibe'] });
  configure(options);
  const file = vibeConfigFile(home);
  writeFileSync(file, `${readFileSync(file, 'utf8')}\n[[mcp_servers]]\nname = "mine"\ntransport = "stdio"\ncommand = "/mine"\n`);
  const changed = { id: 'playwright', mcp: { ...playwright.mcp, args: [...playwright.mcp.args, '--new'] } };
  writeMarkers(markersDir, [changed, serena]);
  fake.calls.length = 0;
  const r = configure(options);
  assert.deepEqual(r.failed, []);
  assert.deepEqual(fake.calls.map(argv => argv.slice(0, 4).join(' ')),
    ['vibe mcp remove playwright', 'vibe mcp add playwright', 'vibe mcp remove context7']);
  assert.deepEqual(vibeNames(home), ['mine', 'playwright', 'serena']);
  assert.deepEqual(readVibeServers(home).playwright.args.at(-1), '--new');
});

test('configure: a vibe server of the user with a managed name is never touched', t => {
  const { home, fake, options } = setup(t, { harnesses: ['vibe'], markers: [playwright] });
  const file = vibeConfigFile(home);
  mkdirSync(path.dirname(file));
  const mine = '[[mcp_servers]]\nname = "playwright"\ntransport = "stdio"\ncommand = "mine"\n';
  writeFileSync(file, mine);
  const r = configure(options);
  assert.deepEqual(fake.calls, []);
  assert.deepEqual(r.failed, []);
  assert.match(r.warnings.join('\n'), /vibe: MCP server playwright exists and is not managed by adw; left as is/);
  assert.equal(readFileSync(file, 'utf8'), mine);
});

test('configure: an invalid ~/.vibe/config.toml fails vibe only and names the file', t => {
  const { home, state, fake, options } = setup(t, { harnesses: ['claude', 'vibe'] });
  mkdirSync(path.join(home, '.vibe'));
  writeFileSync(vibeConfigFile(home), '[[mcp_servers]\n');
  const r = configure(options);
  assert.equal(r.failed.length, 1);
  assert.match(r.failed[0], /^vibe: ~\/\.vibe\/config\.toml is not valid TOML/);
  assert.ok(!fake.calls.some(argv => argv[0] === 'vibe'));
  const managed = JSON.parse(readFileSync(path.join(state, 'managed.json'), 'utf8'));
  assert.equal(managed.mcp.vibe, undefined);
  assert.deepEqual(Object.keys(managed.mcp.claude).sort(), ['context7', 'playwright', 'serena']);
});

test('configure with VIBE_HOME registers there under its own record and leaves ~/.vibe alone', t => {
  const { root, home, state, options } = setup(t, { harnesses: ['vibe'], markers: [playwright] });
  configure(options);
  const before = readFileSync(vibeConfigFile(home), 'utf8');
  const vibeHome = path.join(root, 'vibe-acp-home');
  const env = { VIBE_HOME: vibeHome };
  const fake = fakeHarnesses(home, env);
  const logs = [];
  const r = configure({ ...options, env, registerOnly: true, run: fake.run, log: message => logs.push(message) });
  assert.deepEqual(r.failed, []);
  assert.deepEqual(Object.keys(readVibeServers(home, env)), ['playwright']);
  assert.equal(readFileSync(vibeConfigFile(home), 'utf8'), before);
  assert.match(logs.join('\n'), new RegExp(`vibe@${vibeHome}: add MCP server playwright`));
  const managed = JSON.parse(readFileSync(path.join(state, 'managed.json'), 'utf8'));
  assert.deepEqual(Object.keys(managed.mcp).sort(), ['vibe', `vibe@${vibeHome}`]);
  fake.calls.length = 0;
  assert.equal(configure({ ...options, env, registerOnly: true, run: fake.run }).changed, false);
  assert.deepEqual(fake.calls, []);
});

const vibeLink = (home, env = {}) => path.join(env.VIBE_HOME ?? path.join(home, '.vibe'), 'plugins', 'superpowers');
const trustFile = (home, env = {}) => path.join(env.VIBE_HOME ?? path.join(home, '.vibe'), 'trusted_folders.toml');

test('configure: superpowers is a managed link in vibe, written once, and removed with the Feature', t => {
  const { home, state, markersDir, fake, options } = setup(t, { harnesses: ['vibe'], markers: [superpowers] });
  const r = configure(options);
  assert.deepEqual(r.failed, []);
  assert.deepEqual(r.warnings, []);
  const link = vibeLink(home);
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.equal(readlinkSync(link), '/opt/superpowers');
  assert.deepEqual(fake.calls, []);
  const managed = JSON.parse(readFileSync(path.join(state, 'managed.json'), 'utf8'));
  assert.deepEqual(managed.plugins.vibe, { superpowers: superpowers.plugin });
  // A second start changes nothing.
  const files = [path.join(state, 'managed.json'), trustFile(home)];
  files.forEach(backdate);
  const mtimes = files.map(file => statSync(file).mtimeMs);
  const linkTime = lstatSync(link).ctimeMs;
  assert.deepEqual(configure(options), { changed: false, warnings: [], failed: [] });
  assert.deepEqual(files.map(file => statSync(file).mtimeMs), mtimes);
  assert.equal(lstatSync(link).ctimeMs, linkTime);
  // The superpowers Feature dropped: the managed link goes.
  writeMarkers(markersDir, []);
  const dropped = configure(options);
  assert.deepEqual(dropped.failed, []);
  assert.equal(dropped.changed, true);
  assert.throws(() => lstatSync(link), { code: 'ENOENT' });
  assert.equal(JSON.parse(readFileSync(path.join(state, 'managed.json'), 'utf8')).plugins.vibe, undefined);
});

test('configure: a directory, or a link elsewhere, at ~/.vibe/plugins/superpowers is the user\'s and left as is', t => {
  const warning = 'vibe: ~/.vibe/plugins/superpowers exists and is not managed by adw; left as is';
  for (const kind of ['directory', 'link']) {
    const { home, state, markersDir, options } = setup(t, { harnesses: ['vibe'], markers: [superpowers] });
    const link = vibeLink(home);
    mkdirSync(path.dirname(link), { recursive: true });
    if (kind === 'directory') {
      mkdirSync(link);
      writeFileSync(path.join(link, 'mine.md'), 'mine');
    } else {
      symlinkSync('/home/me/src/superpowers', link);
    }
    const r = configure(options);
    assert.deepEqual(r.failed, [], kind);
    assert.deepEqual(r.warnings, [warning], kind);
    if (kind === 'directory') assert.equal(readFileSync(path.join(link, 'mine.md'), 'utf8'), 'mine');
    else assert.equal(readlinkSync(link), '/home/me/src/superpowers');
    // Nothing was registered, so nothing was recorded.
    assert.ok(!existsSync(path.join(state, 'managed.json')), kind);
    // Nor is it removed once the Feature is dropped.
    writeMarkers(markersDir, []);
    assert.deepEqual(configure(options).warnings, [], kind);
    assert.ok(kind === 'directory' ? lstatSync(link).isDirectory() : readlinkSync(link) === '/home/me/src/superpowers', kind);
  }
});

test('configure: vibe trusts the workspace in trusted_folders.toml, keeps the user\'s entries, and writes only on a difference', t => {
  const { home, options } = setup(t, { harnesses: ['vibe'], markers: [] });
  const file = trustFile(home);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, 'trusted = [\n    "/home/dev/src",\n]\nuntrusted = [\n    "/tmp/x",\n]\n');
  assert.deepEqual(configure(options), { changed: true, warnings: [], failed: [] });
  assert.equal(readFileSync(file, 'utf8'), 'trusted = ["/home/dev/src", "/work"]\nuntrusted = ["/tmp/x"]\n');
  backdate(file);
  const mtime = statSync(file).mtimeMs;
  assert.deepEqual(configure(options), { changed: false, warnings: [], failed: [] });
  assert.equal(statSync(file).mtimeMs, mtime);
});

test('configure: an invalid trusted_folders.toml fails vibe only, names the file, and skips Vibe\'s other steps', t => {
  const { home, state, fake, options } = setup(t, { harnesses: ['claude', 'vibe'], markers: [playwright, superpowers] });
  const file = trustFile(home);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, 'trusted = [\n');
  const r = configure(options);
  assert.equal(r.failed.length, 1);
  assert.match(r.failed[0], /^vibe: ~\/\.vibe\/trusted_folders\.toml is not valid TOML/);
  assert.equal(readFileSync(file, 'utf8'), 'trusted = [\n');
  assert.ok(!fake.calls.some(argv => argv[0] === 'vibe'));
  assert.ok(!existsSync(vibeLink(home)));
  const managed = JSON.parse(readFileSync(path.join(state, 'managed.json'), 'utf8'));
  assert.equal(managed.mcp.vibe, undefined);
  assert.equal(managed.plugins.vibe, undefined);
  assert.deepEqual(Object.keys(managed.mcp.claude), ['playwright']);
  assert.ok(managed.plugins.claude.superpowers);
});

test('configure: an unreadable trusted_folders.toml fails vibe only, names the file, and skips Vibe\'s other steps',
  { skip: process.getuid?.() === 0 }, t => {
    const { home, state, fake, options } = setup(t, { harnesses: ['claude', 'vibe'], markers: [playwright, superpowers] });
    const file = trustFile(home);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, 'trusted = []\n');
    chmodSync(file, 0o000);
    const r = configure(options);
    assert.equal(r.failed.length, 1);
    assert.match(r.failed[0], /^vibe: ~\/\.vibe\/trusted_folders\.toml could not be read \(EACCES/);
    assert.ok(!fake.calls.some(argv => argv[0] === 'vibe'));
    assert.ok(!existsSync(vibeLink(home)));
    const managed = JSON.parse(readFileSync(path.join(state, 'managed.json'), 'utf8'));
    assert.equal(managed.plugins.vibe, undefined);
    assert.ok(managed.plugins.claude.superpowers);
  });

test('configure registerOnly with VIBE_HOME trusts the workspace and links superpowers there, ~/.vibe stays as it is', t => {
  const { root, home, state, options } = setup(t, { harnesses: ['vibe'], markers: [playwright, superpowers] });
  configure(options);
  const before = readFileSync(trustFile(home), 'utf8');
  const env = { VIBE_HOME: path.join(root, 'vibe-acp-home') };
  const fake = fakeHarnesses(home, env);
  const r = configure({ ...options, env, registerOnly: true, run: fake.run });
  assert.deepEqual(r.failed, []);
  assert.equal(readFileSync(trustFile(home, env), 'utf8'), 'trusted = ["/work"]\nuntrusted = []\n');
  assert.equal(readlinkSync(vibeLink(home, env)), '/opt/superpowers');
  assert.equal(readFileSync(trustFile(home), 'utf8'), before);
  const managed = JSON.parse(readFileSync(path.join(state, 'managed.json'), 'utf8'));
  assert.deepEqual(managed.plugins[`vibe@${env.VIBE_HOME}`], { superpowers: superpowers.plugin });
  assert.deepEqual(managed.plugins.vibe, { superpowers: superpowers.plugin });
  fake.calls.length = 0;
  assert.deepEqual(configure({ ...options, env, registerOnly: true, run: fake.run }), { changed: false, warnings: [], failed: [] });
  assert.deepEqual(fake.calls, []);
});

test('configure registerOnly fails when VIBE_HOME is set but vibe is missing; a start only skips it', t => {
  const { root, fake, options } = setup(t, { harnesses: ['claude'], markers: [playwright] });
  const env = { VIBE_HOME: path.join(root, 'vibe-acp-home') };
  const r = configure({ ...options, env, registerOnly: true });
  assert.deepEqual(r.failed, [`VIBE_HOME is set (${env.VIBE_HOME}), but vibe is not on PATH; nothing was registered there`]);
  assert.deepEqual(configure({ ...options, env, run: fake.run }).failed, []);
});

test('adw-configure passes VIBE_HOME on: --register-only without vibe on PATH fails naming it', t => {
  const root = temp(t, 'adw-configure-bin-vibe-');
  const state = path.join(root, 'state');
  mkdirSync(state);
  const result = spawnSync(process.execPath, [BIN, '--register-only'], {
    encoding: 'utf8',
    env: { HOME: root, PATH: path.join(root, 'empty-bin'), ADW_STATE: state, ADW_WORKSPACE: root, VIBE_HOME: path.join(root, 'v') },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /VIBE_HOME is set .*, but vibe is not on PATH/);
});

const MCP_ENV = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'bin', 'adw-mcp-env');

// As Vibe starts a stdio server: from a parent that has the variables, with a cleared environment.
// unreadable: the parent is a copy of bash the user may only execute, so the kernel makes it non-dumpable and
// its /proc/<pid>/environ root's.
function viaParent(t, parentEnv, serverEnv, argv, { unreadable = false } = {}) {
  const dir = temp(t, 'adw-mcp-env-');
  const out = path.join(dir, 'env');
  let bash = 'bash';
  if (unreadable) {
    bash = path.join(dir, 'bash');
    fs.copyFileSync(spawnSync('bash', ['-c', 'command -v bash'], { encoding: 'utf8' }).stdout.trim(), bash);
    chmodSync(bash, 0o111);
  }
  // `; true` keeps bash the parent instead of letting it exec env.
  const script = 'env -i "$@" > "$OUT"; true';
  const result = spawnSync(bash, ['-c', script, 'bash', ...Object.entries(serverEnv).map(([key, value]) => `${key}=${value}`), MCP_ENV, ...argv], {
    encoding: 'utf8', env: { ...parentEnv, OUT: out },
  });
  return { ...result, stdout: existsSync(out) ? readFileSync(out, 'utf8') : '' };
}

// The variables a server sees (bash sets PWD and SHLVL itself).
function serverEnv(stdout) {
  const env = Object.fromEntries(stdout.split('\0').filter(Boolean).map(entry => [entry.split('=')[0], entry.slice(entry.indexOf('=') + 1)]));
  delete env.PWD;
  delete env.SHLVL;
  return env;
}

test('adw-mcp-env passes the named variables of its parent on, keeps the server\'s own, and execs the command', t => {
  const parent = { PATH: process.env.PATH, FOO: 'bar\nwith a newline', BAZ: 'parent', OTHER: 'x', CONTEXT7_API_KEY: 'k=v' };
  const server = { PATH: '/usr/bin:/bin', BAZ: 'own', ADW_MCP_ENV_VARS: 'FOO,BAZ,MISSING,CONTEXT7_API_KEY' };
  const r = viaParent(t, parent, server, ['/usr/bin/env', '-0']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(serverEnv(r.stdout), { PATH: '/usr/bin:/bin', BAZ: 'own', FOO: 'bar\nwith a newline', CONTEXT7_API_KEY: 'k=v' });
});

test('adw-mcp-env without names only execs; arguments starting with - stay arguments', t => {
  const r = viaParent(t, { PATH: process.env.PATH, FOO: 'bar' }, { PATH: '/usr/bin:/bin' }, ['/bin/echo', '-n', '--headless']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '--headless');
});

// As root the parent's environ stays readable.
test('adw-mcp-env: an unreadable parent environment is reported once on stderr, and the command still runs', { skip: process.getuid?.() === 0 }, t => {
  const parent = { PATH: process.env.PATH, FOO: 'bar' };
  const r = viaParent(t, parent, { PATH: '/usr/bin:/bin', ADW_MCP_ENV_VARS: 'FOO' }, ['/usr/bin/env', '-0'], { unreadable: true });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /^adw-mcp-env: cannot read \/proc\/\d+\/environ; variables not passed\n$/);
  assert.deepEqual(serverEnv(r.stdout), { PATH: '/usr/bin:/bin' });
  // Without names it has nothing to pass, so nothing to report.
  const quiet = viaParent(t, parent, { PATH: '/usr/bin:/bin' }, ['/bin/echo', 'ok'], { unreadable: true });
  assert.equal(quiet.status, 0, quiet.stderr);
  assert.equal(quiet.stderr, '');
  assert.equal(quiet.stdout, 'ok\n');
});

test('adw-mcp-env skips invalid names in ADW_MCP_ENV_VARS and passes the valid ones', t => {
  const dir = temp(t, 'adw-mcp-env-names-');
  const parent = { PATH: process.env.PATH, FOO: 'foo', BAR: 'bar', 'A-B': 'dash' };
  const names = ['FOO', '', '1BAD', 'A-B', 'BAR BAZ', `$(touch ${dir}/pwned)`, 'x[$(touch ${dir}/pwned2)]', 'BAR'].join(',');
  const r = viaParent(t, parent, { PATH: '/usr/bin:/bin', ADW_MCP_ENV_VARS: names }, ['/usr/bin/env', '-0']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  assert.deepEqual(serverEnv(r.stdout), { PATH: '/usr/bin:/bin', FOO: 'foo', BAR: 'bar' });
  assert.deepEqual(readdirSync(dir), []);
});

test('adw-mcp-env: only a variable of the server\'s own environment counts as set, never one of the wrapper\'s', t => {
  const requested = ['name', 'entry', 'names', 'wanted', 'IFS'];
  const parent = { PATH: process.env.PATH, ...Object.fromEntries(requested.map(name => [name, `parent-${name}`])) };
  const r = viaParent(t, parent, { PATH: '/usr/bin:/bin', ADW_MCP_ENV_VARS: requested.join(',') }, ['/usr/bin/env', '-0']);
  assert.equal(r.status, 0, r.stderr);
  const env = serverEnv(r.stdout);
  for (const name of requested) assert.equal(env[name], `parent-${name}`, name);
});
