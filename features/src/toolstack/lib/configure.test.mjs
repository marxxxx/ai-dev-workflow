import assert from 'node:assert/strict';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  NETWORK_ENV, configure, defHash, desiredServers, mcpCommands, planMcp, readMarkers, withCodexServerExtras,
} from './configure.mjs';
import { readCodexConfig, readOpenCodeConfig, writeCodexConfig } from './harness-config.mjs';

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
    harnessArgs: { claude: ['--context', 'claude-code'], codex: ['--context', 'codex'], opencode: ['--context', 'ide-assistant'] },
    env: { SERENA_HOME: '${home}/.cache/ai-dev-workflow/serena' },
    codex: { tool_timeout_sec: 300 },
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

// Behaves as the harness CLIs do (established against claude, codex and opencode 2.4.4): claude
// add-json is no upsert, codex mcp add replaces the whole entry, opencode mcp add upserts into the
// global config and has no remove.
function fakeHarnesses(home) {
  const calls = [];
  const claudeFile = path.join(home, '.claude.json');
  const run = argv => {
    calls.push(argv);
    const [bin, group, sub, ...rest] = argv;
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
      writeFileSync(claudeFile, JSON.stringify(data));
    } else if (bin === 'codex') {
      const config = readCodexConfig(home);
      config.mcp_servers ??= {};
      if (sub === 'add') {
        const [name, separator, command, ...args] = rest;
        assert.equal(separator, '--');
        config.mcp_servers[name] = { command, args };
      } else if (sub === 'remove') {
        delete config.mcp_servers[rest[0]];
      }
      writeCodexConfig(home, config);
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
    }
    return { status: 0, stdout: '', stderr: '' };
  };
  return { calls, run };
}

function setup(t, { harnesses = ['claude', 'codex', 'opencode'], markers = [playwright, context7, serena] } = {}) {
  const root = temp(t, 'adw-configure-');
  const home = path.join(root, 'home');
  const state = path.join(root, 'state');
  const markersDir = path.join(root, 'features.d');
  mkdirSync(home);
  mkdirSync(state);
  writeMarkers(markersDir, markers);
  const fake = fakeHarnesses(home);
  const logs = [];
  const options = {
    home, state, workspace: '/work', markersDir, run: fake.run,
    commandExists: name => harnesses.includes(name), log: message => logs.push(message),
  };
  return { root, home, state, markersDir, fake, logs, options };
}

const backdate = file => utimesSync(file, new Date(2000, 0, 1), new Date(2000, 0, 1));

test('readMarkers sorts by id and skips an invalid marker with a warning', t => {
  const dir = temp(t, 'adw-markers-');
  writeFileSync(path.join(dir, 'b.json'), JSON.stringify({ id: 'serena', mcp: serena.mcp }));
  writeFileSync(path.join(dir, 'a.json'), JSON.stringify(playwright));
  writeFileSync(path.join(dir, 'broken.json'), '{ nope');
  writeFileSync(path.join(dir, 'bad-name.json'), JSON.stringify({ id: 'bad', mcp: { name: 'a b', command: '/x' } }));
  writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id: 'superpowers', plugin: { name: 'superpowers' } }));
  writeFileSync(path.join(dir, 'notes.txt'), 'ignored');
  const warnings = [];
  const markers = readMarkers(dir, warning => warnings.push(warning));
  assert.deepEqual(markers.map(marker => marker.id), ['playwright', 'serena', 'superpowers']);
  assert.equal(warnings.length, 2);
  assert.match(warnings.join('\n'), /broken\.json/);
  assert.match(warnings.join('\n'), /bad-name\.json/);
  assert.deepEqual(readMarkers(path.join(dir, 'missing')), []);
});

test('desiredServers: env var names become placeholders, never values', () => {
  process.env.CONTEXT7_API_KEY = 'secret-value';
  try {
    for (const h of ['claude', 'codex', 'opencode']) {
      assert.ok(!JSON.stringify(desiredServers([context7], h, ctx)).includes('secret-value'));
    }
    assert.equal(desiredServers([context7], 'claude', ctx).context7.env.CONTEXT7_API_KEY, '${CONTEXT7_API_KEY:-}');
    assert.equal(desiredServers([context7], 'opencode', ctx).context7.environment.CONTEXT7_API_KEY, '{env:CONTEXT7_API_KEY}');
    assert.deepEqual(desiredServers([context7], 'codex', ctx).context7.env_vars.slice(0, 1), ['CONTEXT7_API_KEY']);
    assert.deepEqual(desiredServers([context7], 'codex', ctx).context7.env_vars.slice(1), NETWORK_ENV);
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

test('configure: an invalid managed.json changes nothing and names the file', t => {
  const { state, fake, options } = setup(t);
  writeFileSync(path.join(state, 'managed.json'), '{ broken');
  const r = configure(options);
  assert.deepEqual(fake.calls, []);
  assert.match(r.failed.join('\n'), /managed\.json/);
  assert.equal(readFileSync(path.join(state, 'managed.json'), 'utf8'), '{ broken');
});
