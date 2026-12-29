import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ENV_FILE } from '../../agent-src/lib/constants.mjs';
import { OPENCODE_CREDENTIALS, scanForSecrets } from '../lib/secrets.mjs';
import { OPENCODE_LOGIN, OPENCODE_LOGIN_HELP, VIBE_KEY_MISSING, VIBE_OIDC_HINT, acpCommand, authEnvNames, acpxConfig, authMounts, composeProject, listening, stageCredentials, startSession } from './session.mjs';
import { VIBE_SESSIONS } from '../lib/metrics.mjs';
import { cliDataFolder, devcontainerId, uidImageName } from './devcontainer.mjs';

const tmp = () => mkdtempSync(path.join(tmpdir(), 'adw-session-'));

test('acpCommand per harness, with and without a model or the image CLI', () => {
  assert.deepEqual(acpCommand('claude-code', null), ['env', '-u', 'CLAUDECODE', 'claude-agent-acp']);
  assert.deepEqual(acpCommand('claude-code', 'opus', { cli: '/usr/local/bin/claude' }),
    ['env', '-u', 'CLAUDECODE', 'ANTHROPIC_MODEL=opus', 'CLAUDE_CODE_EXECUTABLE=/usr/local/bin/claude', 'claude-agent-acp']);
  assert.deepEqual(acpCommand('codex', null), ['env', 'NO_BROWSER=1', 'INITIAL_AGENT_MODE=agent-full-access', 'codex-acp']);
  assert.deepEqual(acpCommand('codex', 'openai/gpt-5', { cli: '/usr/local/bin/codex' }),
    ['env', 'NO_BROWSER=1', 'INITIAL_AGENT_MODE=agent-full-access', 'CODEX_CONFIG={"model":"gpt-5"}', 'CODEX_PATH=/usr/local/bin/codex', 'codex-acp']);
  assert.deepEqual(acpCommand('opencode', null), ['env', 'opencode', 'acp']);
  assert.deepEqual(acpCommand('opencode', 'anthropic/x'), ['env', 'OPENCODE_CONFIG=/home/dev/.adw-e2e/opencode.json', 'opencode', 'acp']);
  assert.throws(() => acpCommand('gemini', null), /unknown harness/);
});

// The Mistral account's connectors (mail, chat, …) would become the agent's tools; telemetry is off as in the Feature.
// The model goes in by VIBE_ACTIVE_MODEL: ACP's set_config_option would persist it into config.toml.
test('acpCommand for vibe: vibe-acp without connectors and telemetry, the model by VIBE_ACTIVE_MODEL', () => {
  assert.deepEqual(acpCommand('vibe', null), ['env', 'VIBE_ENABLE_CONNECTORS=false', 'VIBE_ENABLE_TELEMETRY=false', 'vibe-acp']);
  assert.deepEqual(acpCommand('vibe', 'mistral-large-4-0', { cli: '/ignored' }),
    ['env', 'VIBE_ENABLE_CONNECTORS=false', 'VIBE_ENABLE_TELEMETRY=false', 'VIBE_ACTIVE_MODEL=mistral-large-4-0', 'vibe-acp']);
});

test('acpxConfig shape', () => {
  assert.deepEqual(acpxConfig(['env', 'NO_BROWSER=1', 'codex-acp'], 900), {
    agents: { target: { command: 'env', args: ['NO_BROWSER=1', 'codex-acp'] } },
    defaultAgent: 'target', defaultPermissions: 'approve-all', ttl: 0, timeout: 900, format: 'quiet',
  });
  assert.equal(acpxConfig(['x']).timeout, 1800);
});

test('composeProject sanitizes and stays within 63 chars', () => {
  assert.equal(composeProject('/src/My Repo', 't1'), 'adw-e2e-my-repo-t1');
  assert.equal(composeProject('/src/repo', '2026-10-16T0742Z-1'), 'adw-e2e-repo-2026-10-16t0742z-1');
  const long = composeProject(`/src/${'A'.repeat(100)}`, 'abc');
  assert.ok(long.length <= 63);
  assert.match(long, /^adw-e2e-a+-abc$/);
});

test('stageCredentials is a pure lookup per harness', () => {
  const home = tmp();
  try {
    let c = stageCredentials({ harnesses: ['claude-code', 'codex', 'opencode'], env: {}, home });
    assert.deepEqual(c.missing.map((m) => m.harness), ['claude-code', 'codex']);
    assert.match(c.missing[1].what, /~\/\.codex\/auth\.json or OPENAI_API_KEY/);

    mkdirSync(path.join(home, '.codex'));
    writeFileSync(path.join(home, '.codex/auth.json'), JSON.stringify({ auth_mode: 'chatgpt', tokens: { access_token: 'AT1', account_id: 'acc' } }));
    mkdirSync(path.join(home, '.config/adw'), { recursive: true });
    writeFileSync(path.join(home, OPENCODE_LOGIN), JSON.stringify([{ id: 'c', integrationID: 'x', label: 'API key', active: true, value: { type: 'key', key: 'RT2' } }]));
    c = stageCredentials({ harnesses: ['claude-code', 'codex', 'opencode', 'codex'], env: { CLAUDE_CODE_OAUTH_TOKEN: 'TOK' }, home });
    assert.deepEqual(c.missing, []);
    assert.deepEqual(c.envNames, ['CLAUDE_CODE_OAUTH_TOKEN']);
    assert.deepEqual(c.authFiles, [
      { harness: 'codex', from: path.join(home, '.codex/auth.json'), to: '/home/dev/.codex/auth.json' },
      { harness: 'opencode', from: path.join(home, OPENCODE_LOGIN), to: '/home/dev/.adw-e2e/opencode-credentials.json' },
    ]);
    assert.deepEqual(c.secrets.sort(), ['AT1', 'RT2', 'TOK']);

    c = stageCredentials({ harnesses: ['claude-code', 'codex'], env: { CLAUDE_CODE_USE_BEDROCK: '1', OPENAI_API_KEY: 'sk' }, home: tmp() });
    assert.deepEqual(c.missing, []);
    assert.deepEqual(c.envNames, ['CLAUDE_CODE_USE_BEDROCK', 'OPENAI_API_KEY']);
    assert.deepEqual(c.secrets, ['sk']);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('stageCredentials: a login under fallbackHome counts; the host file wins', () => {
  const home = tmp(); const fb = tmp();
  try {
    mkdirSync(path.join(fb, '.codex'));
    writeFileSync(path.join(fb, '.codex/auth.json'), JSON.stringify({ tokens: { refresh_token: 'FB' } }));
    let c = stageCredentials({ harnesses: ['codex'], env: {}, home, fallbackHome: fb });
    assert.deepEqual(c.missing, []);
    assert.deepEqual(c.authFiles, [{ harness: 'codex', from: path.join(fb, '.codex/auth.json'), to: '/home/dev/.codex/auth.json' }]);
    mkdirSync(path.join(home, '.codex'));
    writeFileSync(path.join(home, '.codex/auth.json'), JSON.stringify({ tokens: { refresh_token: 'HOST' } }));
    c = stageCredentials({ harnesses: ['codex'], env: {}, home, fallbackHome: fb });
    assert.equal(c.authFiles[0].from, path.join(home, '.codex/auth.json'));
    assert.deepEqual(c.secrets, ['HOST']);
  } finally { rmSync(home, { recursive: true, force: true }); rmSync(fb, { recursive: true, force: true }); }
});

test('stageCredentials: vibe takes MISTRAL_API_KEY from the env, else the key in ~/.vibe/.env (host, then fallbackHome)', () => {
  const home = tmp(); const fb = tmp();
  try {
    let c = stageCredentials({ harnesses: ['vibe'], env: { MISTRAL_API_KEY: 'k' }, home });
    assert.deepEqual(c.missing, []);
    assert.deepEqual(c.envNames, ['MISTRAL_API_KEY']);
    assert.deepEqual(c.secrets, ['k']);
    assert.deepEqual(c.env, {}, 'the env value is passed by name as it is');

    c = stageCredentials({ harnesses: ['vibe'], env: {}, home, fallbackHome: fb });
    assert.deepEqual(c.missing, [{ harness: 'vibe', what: 'MISTRAL_API_KEY (e2e.env) or ~/.vibe/.env' }]);
    assert.equal(VIBE_KEY_MISSING, 'MISTRAL_API_KEY (e2e.env) or ~/.vibe/.env');

    // vibe --setup writes the key quoted (python-dotenv); the rest of the file is not the trial's.
    mkdirSync(path.join(fb, '.vibe'));
    writeFileSync(path.join(fb, '.vibe/.env'), "HTTPS_PROXY='http://proxy:3128'\nMISTRAL_API_KEY='FBKEY'\n");
    c = stageCredentials({ harnesses: ['vibe'], env: {}, home, fallbackHome: fb });
    assert.deepEqual(c.missing, []);
    assert.deepEqual(c.envNames, ['MISTRAL_API_KEY']);
    assert.deepEqual(c.env, { MISTRAL_API_KEY: 'FBKEY' });
    assert.deepEqual(c.secrets, ['FBKEY']);
    assert.deepEqual(c.authFiles, [], 'the key goes in by name, never as a file');

    mkdirSync(path.join(home, '.vibe'));
    writeFileSync(path.join(home, '.vibe/.env'), 'export MISTRAL_API_KEY="HOSTKEY"\n');
    assert.deepEqual(stageCredentials({ harnesses: ['vibe'], env: {}, home, fallbackHome: fb }).env, { MISTRAL_API_KEY: 'HOSTKEY' });
    assert.deepEqual(stageCredentials({ harnesses: ['vibe'], env: { MISTRAL_API_KEY: 'ENV' }, home }).env, {}, 'the env wins');
  } finally { rmSync(home, { recursive: true, force: true }); rmSync(fb, { recursive: true, force: true }); }
});

test('stageCredentials: a Vibe browser sign-in (OIDC) without a key is not carried into trials; the hint asks for an API key', () => {
  const home = tmp();
  try {
    mkdirSync(path.join(home, '.vibe'));
    writeFileSync(path.join(home, '.vibe/auth_mechanism.json'), JSON.stringify({ version: 1, mechanism: 'oidc', source: 'explicit' }));
    writeFileSync(path.join(home, '.vibe/.env'), "MISTRAL_API_KEY=''\n");
    const c = stageCredentials({ harnesses: ['vibe'], env: {}, home });
    assert.deepEqual(c.missing, [{ harness: 'vibe', what: VIBE_KEY_MISSING, hint: VIBE_OIDC_HINT }]);
    assert.match(VIBE_OIDC_HINT, /browser sign-in \(OIDC\) is not carried into trials/);
    assert.match(VIBE_OIDC_HINT, /API key/);
    // An API-key mechanism without a key is the plain missing key.
    writeFileSync(path.join(home, '.vibe/auth_mechanism.json'), JSON.stringify({ version: 1, mechanism: 'api_key' }));
    assert.deepEqual(stageCredentials({ harnesses: ['vibe'], env: {}, home }).missing, [{ harness: 'vibe', what: VIBE_KEY_MISSING }]);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('authEnvNames keeps the staged env names of the given harnesses only', () => {
  const creds = { envNames: ['CLAUDE_CODE_OAUTH_TOKEN', 'OPENAI_API_KEY', 'MISTRAL_API_KEY'] };
  assert.deepEqual(authEnvNames(creds, ['codex', 'claude-code']), ['CLAUDE_CODE_OAUTH_TOKEN', 'OPENAI_API_KEY']);
  assert.deepEqual(authEnvNames(creds, ['vibe']), ['MISTRAL_API_KEY']);
  assert.deepEqual(authEnvNames(creds, ['opencode']), []);
});

const UP_OK = { status: 0, stdout: '{"outcome":"success","containerId":"c1","remoteUser":"dev","remoteWorkspaceFolder":"/workspace"}\n' };

// Records every call; `fail` maps a predicate over the argv to a thrown error or a failing result. `devcontainer up`
// succeeds with container c1 unless `results` says otherwise.
function recorder({ throwOn, results = () => null } = {}) {
  const calls = [];
  const exec = (cmd, args, opts = {}) => {
    calls.push({ cmd, args, opts });
    if (throwOn?.(args)) throw new Error('boom');
    return results(args, cmd) ?? (cmd === 'npx' ? UP_OK : { status: 0, stdout: '', stderr: '' });
  };
  return { calls, exec };
}

// The agent's docker exec into c1 as dev in /workspace: [-i,] -u dev -w /workspace, the env names, c1, argv.
const agentExec = (call) => call.cmd === 'docker' && call.args[0] === 'exec' && call.args.includes('c1') && call.args.includes('-w');
const argvOf = (call) => call.args.slice(call.args.indexOf('c1') + 1);
const execEnvNames = (call) => call.args.slice(0, call.args.indexOf('c1')).flatMap((a, i, all) => (all[i - 1] === '-e' ? [a] : []));
// The dev container c1 of trial p1 was removed: its container, its compose project.
function assertTornDown(calls, after = -1) {
  const rm = calls.findIndex((c) => c.args.join(' ') === 'rm -f -v c1');
  assert.ok(rm > after, 'the container goes last');
  assert.ok(calls.some((c) => c.args.join(' ') === 'ps -aq --no-trunc --filter label=adw.e2e.trial=p1'), 'containers of the id label');
  assert.ok(calls.some((c) => c.args.join(' ') === 'compose -p p1 down -v'), 'the compose project');
}

function fixture() {
  const dir = tmp();
  const root = path.join(dir, 'root');
  const work = path.join(dir, 'work');
  mkdirSync(root);
  mkdirSync(work);
  const authFile = path.join(dir, 'codex-auth.json');
  writeFileSync(authFile, '{"tokens":{"access_token":"AT1"}}');
  const creds = {
    envNames: ['CLAUDE_CODE_OAUTH_TOKEN', 'OPENAI_API_KEY'],
    authFiles: [{ harness: 'codex', from: authFile, to: '/home/dev/.codex/auth.json' }, { harness: 'opencode', from: authFile, to: '/x' }],
    secrets: ['AT1'],
    missing: [],
  };
  // ensureE2eImage's devcontainer (image mode) and layer tag; containerDir holds one directory per container.
  const dc = { devcontainer: { config: { image: 'base', remoteUser: 'dev', workspaceFolder: '/workspace',
    containerEnv: { CONTEXT7_API_KEY: '${localEnv:CONTEXT7_API_KEY}' } }, dir: path.join(root, '.devcontainer'), composeMode: false },
  tag: 'adw-e2e:abc', containerDir: path.join(dir, 'containers') };
  return { dir, root, work, creds, dc };
}

test('startSession: up with a per-trial id label, then docker exec', () => {
  const { dir, root, work, creds, dc } = fixture();
  try {
    const { calls, exec } = recorder({ results: (a) => (a.includes('command -v codex') ? { status: 0, stdout: '/usr/local/bin/codex\n' } : null) });
    startSession({ root, work, harness: 'codex', model: 'gpt-5', project: 'p1', ...dc, creds, envNames: ['AZURE_X'], exec, env: {}, turnTimeoutSec: 60 });
    const configFile = path.join(dc.containerDir, 'p1', 'devcontainer.json');
    assert.equal(calls[0].cmd, 'npx');
    assert.deepEqual(calls[0].args.slice(2), ['up', '--workspace-folder', work, '--override-config', configFile, '--id-label', 'adw.e2e.trial=p1',
      '--user-data-folder', cliDataFolder(path.join(dc.containerDir, 'p1'))]);
    assert.equal(JSON.parse(readFileSync(configFile, 'utf8')).image, 'adw-e2e:abc');
    // up runs postStartCommand (adw-configure) before it returns: no readiness polling, everything else is docker exec into c1.
    assert.ok(calls.slice(1).every((c) => c.cmd === 'docker' && c.args[0] === 'exec' && c.args.includes('c1')));
    // Only the codex auth file, by stdin, never on argv.
    const staged = calls.filter((c) => c.opts.input !== undefined);
    assert.equal(staged.length, 1);
    assert.deepEqual(staged[0].args.slice(0, 5), ['exec', '-i', '-u', 'dev', 'c1']);
    assert.equal(staged[0].args.at(-1), '/home/dev/.codex/auth.json');
    assert.ok(!staged[0].args.join(' ').includes('AT1'));
    assert.deepEqual(calls.at(-1).args, ['exec', '-u', 'dev', '-w', '/workspace', '-e', 'OPENAI_API_KEY', '-e', 'AZURE_X', 'c1', 'acpx', 'sessions', 'ensure']);
    assert.deepEqual(argvOf(calls.find((c) => c.args.includes('command -v codex'))), ['sh', '-c', 'command -v codex']);
    const rc = JSON.parse(readFileSync(path.join(work, '.acpxrc.json'), 'utf8'));
    assert.deepEqual(rc.agents.target, { command: 'env',
      args: ['NO_BROWSER=1', 'INITIAL_AGENT_MODE=agent-full-access', 'CODEX_CONFIG={"model":"gpt-5"}', 'CODEX_PATH=/usr/local/bin/codex', 'codex-acp'] });
    assert.equal(rc.timeout, 60);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('startSession: logins by name at docker exec, never in the override config', async () => {
  const { dir, root, work, creds, dc } = fixture();
  try {
    mkdirSync(path.join(root, '.adw'));
    writeFileSync(path.join(root, ENV_FILE), 'AZURE_X=from-file\n');
    const TOKEN = 'sk-ant-oat-SECRET';
    const { calls, exec } = recorder({ results: (a) => (a.includes('prompt') ? { status: 0, stdout: 'ok' } : null) });
    const s = startSession({ root, work, harness: 'claude-code', model: null, project: 'p1', ...dc, creds, envNames: ['AZURE_X'], exec,
      env: { CLAUDE_CODE_OAUTH_TOKEN: TOKEN, OPENAI_API_KEY: 'sk-openai' } });
    await s.prompt('Hallo');
    const acpx = calls.filter((c) => agentExec(c) && argvOf(c)[0] === 'acpx');
    assert.deepEqual(acpx.map((c) => argvOf(c).slice(0, 2)), [['acpx', 'sessions'], ['acpx', 'prompt']]);
    for (const c of acpx) {
      // Names only: docker copies the values from its own env, which is launchEnv (the process env over .adw/.env).
      assert.deepEqual(execEnvNames(c), ['CLAUDE_CODE_OAUTH_TOKEN', 'AZURE_X', 'ACPX_CLAUDE_INCLUDE_USER_SETTINGS=1']);
      assert.equal(c.opts.env.CLAUDE_CODE_OAUTH_TOKEN, TOKEN);
      assert.equal(c.opts.env.AZURE_X, 'from-file');
    }
    // Every agent exec carries them; the codex login is not the claude agent's.
    assert.ok(calls.filter(agentExec).every((c) => execEnvNames(c).slice(0, 2).join() === 'CLAUDE_CODE_OAUTH_TOKEN,AZURE_X'));
    const written = readFileSync(path.join(dc.containerDir, 'p1', 'devcontainer.json'), 'utf8');
    assert.ok(!written.includes('CLAUDE_CODE_OAUTH_TOKEN'));
    assert.ok(!written.includes('${localEnv:CLAUDE'));
    assert.ok(!written.includes('AZURE_X'));
    assert.deepEqual(JSON.parse(written).containerEnv, { CONTEXT7_API_KEY: '${localEnv:CONTEXT7_API_KEY}' }, 'the project\'s own stays as it is');
    for (const c of calls) assert.ok(!c.args.some((a) => String(a).includes(TOKEN) || String(a).includes('sk-openai')), c.args.join(' '));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('startSession tears down after a failed up, including named volumes and the uid image', () => {
  const { dir, root, work, creds, dc } = fixture();
  try {
    const id = devcontainerId('adw.e2e.trial=p1');
    const { calls, exec } = recorder({ results: (a, cmd) => {
      if (cmd === 'npx') return { status: 1, stdout: '{"outcome":"error","message":"Command failed: docker run"}\n', stderr: null };
      // up got as far as a container: only its id label finds it.
      if (a[0] === 'ps') return { status: 0, stdout: 'c7\n' };
      if (a[0] === 'inspect') return { status: 0, stdout: JSON.stringify([{ Config: { Image: 'vsc-work-0a1b-uid' },
        Mounts: [{ Type: 'volume', Name: `adw-state-${id}` }, { Type: 'volume', Name: `adw-nm-${id}-root` }, { Type: 'bind', Source: work }] }]) };
      return null;
    } });
    assert.throws(() => startSession({ root, work, harness: 'codex', model: null, project: 'p1', ...dc, creds, exec, env: {} }),
      /devcontainer up: Command failed: docker run/);
    assert.equal(existsSync(cliDataFolder(path.join(dc.containerDir, 'p1'))), false, 'the CLI folder of the container');
    assert.deepEqual(calls.slice(1).map((c) => c.args.join(' ')), [
      'ps -aq --no-trunc --filter label=adw.e2e.trial=p1', 'inspect c7', 'rm -f -v c7', 'compose -p p1 down -v',
      `volume rm adw-state-${id}`, `volume rm adw-nm-${id}-root`, 'image rm vsc-work-0a1b-uid', `image rm ${uidImageName(work)}`]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('startSession: an up that fails before any container still removes the trial\'s uid image', () => {
  const { dir, root, work, creds, dc } = fixture();
  try {
    // The CLI builds vsc-…-uid before docker run; a failing docker run (or Ctrl-C) leaves no container to inspect.
    const { calls, exec } = recorder({ results: (a, cmd) => (cmd === 'npx' ? { status: 1, stdout: '{"outcome":"error","message":"Command failed: docker run"}\n' } : null) });
    assert.throws(() => startSession({ root, work, harness: 'codex', model: null, project: 'p1', ...dc, creds, exec, env: {} }), /docker run/);
    assert.deepEqual(calls.slice(1).map((c) => c.args.join(' ')), ['ps -aq --no-trunc --filter label=adw.e2e.trial=p1', 'compose -p p1 down -v',
      `image rm ${uidImageName(work)}`]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('startSession: compose mode, the trial\'s compose project is its own', () => {
  const { dir, root, work, creds, dc } = fixture();
  try {
    const devcontainer = { config: { dockerComposeFile: 'compose.yml', service: 'dev', workspaceFolder: '/workspace' },
      dir: path.join(root, '.devcontainer'), composeMode: true, services: ['dev', 'db'] };
    const { calls, exec } = recorder();
    startSession({ root, work, harness: 'opencode', model: null, project: 'p1', ...dc, devcontainer, creds: { ...creds, authFiles: [] }, exec, env: {} });
    assert.equal(calls[0].opts.env.COMPOSE_PROJECT_NAME, 'p1');
    assert.match(readFileSync(path.join(dc.containerDir, 'p1', 'compose.adw-e2e.yml'), 'utf8'), new RegExp(`- ${work}:/workspace`));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('claude-code: the model and the Manual default mode are merged into settings.json, the image claude is the executable', () => {
  const { dir, root, work, creds, dc } = fixture();
  try {
    const { calls, exec } = recorder({ results: (a) => (a.includes('command -v claude') ? { status: 0, stdout: '/usr/local/bin/claude\n' }
      : a.at(-1) === '/home/dev/.claude/settings.json' && a.includes('sh') && !a.includes('-i') ? { status: 0, stdout: '{"theme":"dark","model":"old"}' } : null) });
    startSession({ root, work, harness: 'claude-code', model: 'opus', project: 'p1', ...dc, creds, exec, env: {} });
    const write = calls.find((c) => c.opts.input !== undefined && c.args.at(-1) === '/home/dev/.claude/settings.json');
    assert.deepEqual(JSON.parse(write.opts.input), { theme: 'dark', model: 'opus', permissions: { defaultMode: 'default' } });
    const rc = JSON.parse(readFileSync(path.join(work, '.acpxrc.json'), 'utf8'));
    assert.deepEqual(rc.agents.target.args, ['-u', 'CLAUDECODE', 'ANTHROPIC_MODEL=opus', 'CLAUDE_CODE_EXECUTABLE=/usr/local/bin/claude', 'claude-agent-acp']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('opencode: the model goes into an OPENCODE_CONFIG file', () => {
  const { dir, root, work, creds, dc } = fixture();
  try {
    let r = recorder();
    startSession({ root, work, harness: 'opencode', model: 'anthropic/x', project: 'p1', ...dc, creds: { ...creds, authFiles: [] }, exec: r.exec, env: {} });
    const write = r.calls.find((c) => c.opts.input !== undefined);
    assert.equal(write.args.at(-1), '/home/dev/.adw-e2e/opencode.json');
    assert.deepEqual(JSON.parse(write.opts.input), { model: 'anthropic/x' });
    assert.ok(!r.calls.some((c) => c.args.some((a) => String(a).startsWith('command -v'))));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// claude-agent-acp >= 0.101 starts a session without a configured defaultMode in Auto, where the classifier
// denies what acpx's approve-all would have allowed. Manual plus approve-all is what every trial ran with before.
test('claude-code: without a model only the Manual default mode is merged; a configured mode stays', () => {
  const { dir, root, work, creds, dc } = fixture();
  try {
    const settingsWrite = (stdout) => {
      const r = recorder({ results: (a) => (a.at(-1) === '/home/dev/.claude/settings.json' && !a.includes('-i') ? { status: 0, stdout } : null) });
      startSession({ root, work, harness: 'claude-code', model: null, project: 'p1', ...dc, creds, exec: r.exec, env: {} });
      return JSON.parse(r.calls.find((c) => c.opts.input !== undefined && c.args.at(-1) === '/home/dev/.claude/settings.json').opts.input);
    };
    assert.deepEqual(settingsWrite(''), { permissions: { defaultMode: 'default' } });
    assert.deepEqual(settingsWrite('{"permissions":{"allow":["Bash"],"defaultMode":"acceptEdits"}}'),
      { permissions: { allow: ['Bash'], defaultMode: 'acceptEdits' } });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('opencode: the export file is staged and imported, then removed', () => {
  const { dir, root, work, dc } = fixture();
  try {
    const home = path.join(dir, 'home');
    mkdirSync(path.join(home, '.config/adw'), { recursive: true });
    const from = path.join(home, OPENCODE_LOGIN);
    const bytes = `${JSON.stringify([{ id: 'cred_1', integrationID: 'mistral', label: 'API key', active: true, value: { type: 'key', key: 'MK' } }], null, 2)}\n`;
    writeFileSync(from, bytes);
    const staged = stageCredentials({ harnesses: ['opencode'], env: {}, home });
    assert.deepEqual(staged.authFiles, [{ harness: 'opencode', from, to: OPENCODE_CREDENTIALS }]);
    const r = recorder();
    startSession({ root, work, harness: 'opencode', model: null, project: 'p1', ...dc, creds: staged, exec: r.exec, env: {} });
    const write = r.calls.find((c) => c.opts.input !== undefined);
    assert.equal(write.args.at(-1), OPENCODE_CREDENTIALS);
    assert.equal(String(write.opts.input), bytes);
    const imported = r.calls.findIndex((c) => c.args.join(' ').includes('opencode auth import --standalone'));
    assert.ok(imported > r.calls.indexOf(write), 'imported after it was written');
    assert.ok(r.calls[imported].args.join(' ').includes('rm -f'), 'the staged copy does not stay in the container');
    assert.ok(imported < r.calls.findIndex((c) => c.args.includes('ensure')), 'before the ACP session starts');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('stageCredentials rejects an OpenCode 1 auth.json as the login file', () => {
  const home = tmp();
  try {
    mkdirSync(path.join(home, '.config/adw'), { recursive: true });
    writeFileSync(path.join(home, OPENCODE_LOGIN), JSON.stringify({ anthropic: { type: 'oauth', refresh: 'RT' } }));
    assert.throws(() => stageCredentials({ harnesses: ['opencode'], env: {}, home }), /opencode auth export/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('OPENCODE_LOGIN_HELP names the file and both ways to create it', () => {
  assert.equal(OPENCODE_LOGIN, '.config/adw/opencode-credentials.json');
  assert.equal(OPENCODE_LOGIN_HELP, 'No OpenCode login file (~/.config/adw/opencode-credentials.json); providers then come from e2e.env only. To use an OpenCode login: ./adw.sh opencode auth login, then rerun adw e2e and let it copy the login from the dev container, or with OpenCode 2 on the host: (umask 077; mkdir -p ~/.config/adw && opencode auth export > ~/.config/adw/opencode-credentials.json)');
});

test('authMounts mounts every login file as-is', () => {
  const { dir } = fixture();
  try {
    const codex = path.join(dir, 'codex.json'), oc = path.join(dir, 'oc.json');
    const creds = { authFiles: [{ harness: 'codex', from: codex, to: '/home/dev/.codex/auth.json' },
      { harness: 'opencode', from: oc, to: OPENCODE_CREDENTIALS }] };
    assert.deepEqual(authMounts(creds, ['codex']), [`${codex}:/home/dev/.codex/auth.json`]);
    assert.deepEqual(authMounts(creds, ['opencode']), [`${oc}:${OPENCODE_CREDENTIALS}`]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('startSession mounts the sandbox origin at its host path, so the clone\'s remote URL works in the container', () => {
  const { dir, root, work, creds, dc } = fixture();
  try {
    const { exec } = recorder();
    startSession({ root, work, origin: '/trial/origin.git', harness: 'opencode', model: null, project: 'p1', ...dc, creds, exec, env: {} });
    const config = JSON.parse(readFileSync(path.join(dc.containerDir, 'p1', 'devcontainer.json'), 'utf8'));
    assert.deepEqual(config.mounts, [`source=${work},target=/workspace,type=bind`, 'source=/trial/origin.git,target=/trial/origin.git,type=bind']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('startSession mounts origin and host at their host paths', () => {
  const { dir, root, work, creds, dc } = fixture();
  try {
    const { exec } = recorder();
    startSession({ root, work, origin: '/trial/origin.git', host: '/trial/host.git', harness: 'opencode', model: null, project: 'p1', ...dc, creds, exec, env: {} });
    const config = JSON.parse(readFileSync(path.join(dc.containerDir, 'p1', 'devcontainer.json'), 'utf8'));
    assert.deepEqual(config.mounts, [`source=${work},target=/workspace,type=bind`, 'source=/trial/origin.git,target=/trial/origin.git,type=bind',
      'source=/trial/host.git,target=/trial/host.git,type=bind']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('startSession tears down when ensure fails', () => {
  const { dir, root, work, creds, dc } = fixture();
  try {
    const { calls, exec } = recorder({ results: (a) => (a.includes('ensure') ? { status: 1, stdout: '', stderr: 'nope' } : null) });
    assert.throws(() => startSession({ root, work, harness: 'claude-code', model: null, project: 'p1', ...dc, creds, exec, env: {} }),
      /nope/);
    assertTornDown(calls, calls.findIndex((c) => c.args.includes('ensure')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('prompt returns stdout and rejects on timeout or failure, quota labelled', async () => {
  const { dir, root, work, creds, dc } = fixture();
  try {
    let next = { status: 0, stdout: 'Fertig.\n', stderr: '' };
    const { calls, exec } = recorder({ results: (a) => (a.includes('prompt') ? next : null) });
    const s = startSession({ root, work, harness: 'codex', model: null, project: 'p1', ...dc, creds, exec, env: {}, turnTimeoutSec: 60 });
    assert.equal(await s.prompt('Hallo'), 'Fertig.');
    assert.deepEqual(calls.at(-1).args, ['exec', '-i', '-u', 'dev', '-w', '/workspace', '-e', 'OPENAI_API_KEY', 'c1', 'acpx', 'prompt', 'Hallo']);
    assert.ok(calls.at(-1).opts.timeout > 60_000);
    next = { status: null, error: Object.assign(new Error('t'), { code: 'ETIMEDOUT' }) };
    await assert.rejects(s.prompt('x'), /timed out/);
    next = { status: 1, stdout: '', stderr: 'You hit your usage limit' };
    await assert.rejects(s.prompt('x'), /^Error: agent \(codex\): quota: /);
    const claude = startSession({ root, work, harness: 'claude-code', model: null, project: 'p1', ...dc, creds, exec, env: {}, turnTimeoutSec: 60 });
    next = { status: 1, stdout: '', stderr: 'Internal error: You\'ve hit your session limit · resets 7:30pm (UTC)' };
    await assert.rejects(claude.prompt('x'), /^Error: agent \(claude-code\): quota: /);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('close copies the harness logs, removes auth copies, scrubs secrets, and always tears down', () => {
  const { dir, root, work, creds, dc } = fixture();
  try {
    const trialDir = path.join(dir, 'trial');
    // docker cp stands in: writes a session log with a secret plus an auth.json copy.
    const { calls, exec } = recorder({ results: (a) => {
      if (a[0] !== 'cp') return null;
      const dest = a[2];
      mkdirSync(dest, { recursive: true });
      writeFileSync(path.join(dest, 'auth.json'), '{"x":"AT1"}');
      writeFileSync(path.join(dest, 'rollout-1.jsonl'), '{"token":"AT1"}\n');
      return null;
    } });
    const s = startSession({ root, work, harness: 'opencode', model: null, project: 'p1', ...dc, creds, exec, env: {} });
    s.close(trialDir);
    const cp = calls.find((c) => c.args[0] === 'cp');
    assert.deepEqual(cp.args, ['cp', 'c1:/home/dev/.local/share/opencode/.', path.join(trialDir, 'agent/opencode/xdg-data/opencode')]);
    assert.ok(!existsSync(path.join(trialDir, 'agent/opencode/xdg-data/opencode/auth.json')));
    assert.deepEqual(scanForSecrets(path.join(trialDir, 'agent'), creds.secrets), []);
    assertTornDown(calls, calls.findIndex((c) => c.args[0] === 'cp'));
    const closeIdx = calls.findIndex((c) => c.args.includes('close'));
    assert.ok(closeIdx >= 0 && closeIdx < calls.indexOf(cp));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('close maps claude-code and codex logs into the metrics layout', () => {
  for (const [harness, src, dest] of [
    ['claude-code', '/home/dev/.claude/projects/.', 'agent/sessions/projects'],
    ['codex', '/home/dev/.codex/sessions/.', 'agent/sessions'],
  ]) {
    const { dir, root, work, creds, dc } = fixture();
    try {
      const { calls, exec } = recorder();
      startSession({ root, work, harness, model: null, project: 'p1', ...dc, creds, exec, env: {} }).close(path.join(dir, 't'));
      assert.deepEqual(calls.find((c) => c.args[0] === 'cp').args, ['cp', `c1:${src}`, path.join(dir, 't', dest)]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

// acpx hides ~/.claude (settings, MCP servers, plugins) from a Claude adapter unless its own env has this variable.
test('claude-code: every acpx call includes the user settings; the other harnesses\' execs carry no setting', async () => {
  for (const harness of ['claude-code', 'codex', 'opencode', 'vibe']) {
    const { dir, root, work, creds, dc } = fixture();
    try {
      const { calls, exec } = recorder({ results: (a) => (a.includes('prompt') ? { status: 0, stdout: 'ok' } : null) });
      const s = startSession({ root, work, harness, model: null, project: 'p1', ...dc, creds: { ...creds, envNames: [], authFiles: [] }, exec, env: {} });
      await s.prompt('Hallo');
      s.close(path.join(dir, 't'));
      const acpx = calls.filter((c) => agentExec(c) && argvOf(c)[0] === 'acpx');
      assert.deepEqual(acpx.map((c) => argvOf(c).slice(1)), [['sessions', 'ensure'], ['prompt', 'Hallo'], ['sessions', 'close']], harness);
      const expected = harness === 'claude-code' ? ['ACPX_CLAUDE_INCLUDE_USER_SETTINGS=1'] : [];
      for (const c of acpx) assert.deepEqual(execEnvNames(c), expected, `${harness}: ${argvOf(c).join(' ')}`);
      assert.ok(calls.filter((c) => agentExec(c) && !acpx.includes(c)).every((c) => execEnvNames(c).length === 0), harness);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test('close skips a missing log dir and tears down after a throwing cp', () => {
  const { dir, root, work, creds, dc } = fixture();
  try {
    let r = recorder({ results: (a) => (a.includes('test') ? { status: 1, stdout: '', stderr: '' } : null) });
    const s1 = startSession({ root, work, harness: 'codex', model: null, project: 'p1', ...dc, creds, exec: r.exec, env: {} });
    assert.equal(existsSync(cliDataFolder(path.join(dc.containerDir, 'p1'))), true);
    s1.close(path.join(dir, 't'));
    assert.ok(!r.calls.some((c) => c.args[0] === 'cp'));
    assert.equal(existsSync(cliDataFolder(path.join(dc.containerDir, 'p1'))), false, 'the CLI folder of the container');

    // A partial copy leaves an auth copy and a secret behind before cp fails: both must go.
    const t2 = path.join(dir, 't2');
    r = recorder({ throwOn: (a) => {
      if (a[0] !== 'cp') return false;
      mkdirSync(a[2], { recursive: true });
      writeFileSync(path.join(a[2], 'auth.json'), '{"x":"AT1"}');
      writeFileSync(path.join(a[2], 'rollout-1.jsonl'), '{"token":"AT1"}\n');
      return true;
    } });
    const s = startSession({ root, work, harness: 'codex', model: null, project: 'p1', ...dc, creds, exec: r.exec, env: {} });
    assert.throws(() => s.close(t2), /boom/);
    assert.ok(!existsSync(path.join(t2, 'agent/sessions/auth.json')));
    assert.deepEqual(scanForSecrets(path.join(t2, 'agent'), creds.secrets), []);
    assertTornDown(r.calls, r.calls.findIndex((c) => c.args[0] === 'cp'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('close still scrubs the logs and warns when the opencode.db credential removal fails', () => {
  const { dir, root, work, creds, dc } = fixture();
  try {
    const trialDir = path.join(dir, 'trial');
    const { calls, exec } = recorder({ results: (a) => {
      if (a[0] !== 'cp') return null;
      mkdirSync(a[2], { recursive: true });
      writeFileSync(path.join(a[2], 'opencode.db'), 'not a database, but long enough to fail the sqlite header check');
      writeFileSync(path.join(a[2], 'session.log'), '{"token":"AT1"}\n');
      return null;
    } });
    const warnings = [];
    const s = startSession({ root, work, harness: 'opencode', model: null, project: 'p1', ...dc, creds, exec, env: {}, warn: (m) => warnings.push(m) });
    const scrubbed = s.close(trialDir);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /^! opencode\.db credential removal failed: .*opencode\.db/);
    assert.equal(readFileSync(path.join(trialDir, 'agent/opencode/xdg-data/opencode/session.log'), 'utf8'), '{"token":"***"}\n');
    assert.deepEqual(scrubbed.redacted, [path.join(trialDir, 'agent/opencode/xdg-data/opencode/session.log')]);
    assertTornDown(calls, calls.findIndex((c) => c.args[0] === 'cp'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('listening parses /proc/net/tcp LISTEN sockets', () => {
  const tcp = [
    '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
    '   0: 00000000:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 1',
    '   1: 0100007F:1F90 0100007F:9C40 01 00000000:00000000 00:00000000 00000000  1000        0 2',
  ].join('\n');
  assert.equal(listening(tcp, 3000), 1);
  assert.equal(listening(tcp, 8080), 0);
});

test('vibe: the key goes in by name at every exec, its value only in the docker client env; no CLI lookup', async () => {
  const { dir, root, work, creds, dc } = fixture();
  try {
    const KEY = 'mistral-SECRET';
    const vibeCreds = { ...creds, envNames: [...creds.envNames, 'MISTRAL_API_KEY'], env: { MISTRAL_API_KEY: KEY }, secrets: [...creds.secrets, KEY] };
    let next = { status: 0, stdout: 'ok', stderr: '' };
    const { calls, exec } = recorder({ results: (a) => (a.includes('prompt') ? next : null) });
    const s = startSession({ root, work, harness: 'vibe', model: 'mistral-large-4-0', project: 'p1', ...dc, creds: vibeCreds, exec,
      env: { OPENAI_API_KEY: 'sk-openai' } });
    await s.prompt('Hallo');
    assert.ok(calls.filter(agentExec).length > 0);
    for (const c of calls.filter(agentExec)) {
      assert.deepEqual(execEnvNames(c), ['MISTRAL_API_KEY'], "only vibe's login, never codex's");
      assert.equal(c.opts.env.MISTRAL_API_KEY, KEY);
    }
    for (const c of calls) assert.ok(!c.args.some((a) => String(a).includes(KEY)), c.args.join(' '));
    assert.ok(!calls.some((c) => c.args.some((a) => String(a).startsWith('command -v'))));
    assert.ok(!calls.some((c) => c.opts.input), 'nothing written into the container');
    const rc = JSON.parse(readFileSync(path.join(work, '.acpxrc.json'), 'utf8'));
    assert.deepEqual([rc.agents.target.command, ...rc.agents.target.args],
      ['env', 'VIBE_ENABLE_CONNECTORS=false', 'VIBE_ENABLE_TELEMETRY=false', 'VIBE_ACTIVE_MODEL=mistral-large-4-0', 'vibe-acp']);
    assert.ok(!readFileSync(path.join(dc.containerDir, 'p1', 'devcontainer.json'), 'utf8').includes('MISTRAL'));
    next = { status: 1, stdout: '', stderr: 'Error: {"code":-31001,"message":"Rate limit exceeded"}' };
    await assert.rejects(s.prompt('x'), /^Error: agent \(vibe\): quota: /);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('close copies only the vibe session store (not its read-only plugin store) into the layout metrics.mjs reads', () => {
  const { dir, root, work, creds, dc } = fixture();
  try {
    const { calls, exec } = recorder();
    startSession({ root, work, harness: 'vibe', model: null, project: 'p1', ...dc, creds, exec, env: {} }).close(path.join(dir, 't'));
    assert.deepEqual(calls.find((c) => c.args[0] === 'cp').args, ['cp', 'c1:/home/dev/.vibe/logs/session/unified/.', path.join(dir, 't', VIBE_SESSIONS)]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('appListening and cliVersion exec in the agent container', () => {
  const { dir, root, work, creds, dc } = fixture();
  try {
    const { calls, exec } = recorder({ results: (a) => (a.includes('--version') ? { status: 0, stdout: 'codex-cli 1.0\n' } : a.some((x) => x.includes('/proc/net/tcp')) ? { status: 0, stdout: '0: 00000000:0BB8 00000000:0000 0A x' } : null) });
    const s = startSession({ root, work, harness: 'codex', model: null, project: 'p1', ...dc, creds, exec, env: {} });
    assert.equal(s.appListening(3000), 1);
    assert.equal(s.cliVersion('codex'), 'codex-cli 1.0');
    assert.deepEqual(calls.at(-1).args, ['exec', '-u', 'dev', '-w', '/workspace', '-e', 'OPENAI_API_KEY', 'c1', 'codex', '--version']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
