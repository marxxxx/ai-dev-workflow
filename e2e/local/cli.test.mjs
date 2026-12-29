import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { COMPOSE_FILES, DEVCONTAINER_FILE, ENV_FILE, PROJECT_FILE } from '../../agent-src/lib/constants.mjs';
import { fileURLToPath } from 'node:url';
import * as metrics from '../lib/metrics.mjs';
import { makeClaudeTrial } from '../lib/fixtures/make.mjs';
import { parseCriteria } from '../lib/criteria.mjs';
import { InterruptError } from '../lib/llm.mjs';
import { buildLocalTrialRecord } from './record.mjs';
import { confirmAcceptance } from './acceptance.mjs';
import { USAGE, main, parseE2eArgs, runE2e, timestamp } from './cli.mjs';
import { runSetup } from './setup.mjs';
import { OPENCODE_LOGIN_HELP, composeProject, startSession } from './session.mjs';
import { cliDataFolder, uidImageName } from './devcontainer.mjs';
import { createScriptedPrompter } from '../../agent-src/lib/onboard.mjs';
import { assertCurrentLayout } from '../../agent-src/lib/layout.mjs';

const GENERATE = fileURLToPath(new URL('../../agent-src/generate.mjs', import.meta.url));
const E2E_SECTION = '# Agents\n\n## End-to-end testing\n\nStart with `npm start`, open http://localhost:3000/.\n';
const DEPS = { ...metrics, ccusageUsage: () => ({ ccusageTotal: null, deviation: null, warning: null, cost: 0.5, models: null }) };
const TICKET_FILE = '---\nstatus: review\n---\n\nbody\n\n---\n## Approved Spec\n\nthe spec\n\n---\n## Implementation Summary\n\nTested end to end.\n\n---\n## Cost Summary\n\n$1\n';

// A consumer project root with .devcontainer/devcontainer.json and .adw/project.json; `e2e` is its e2e block.
function project(e2e = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'adw-cli-'));
  mkdirSync(path.join(root, '.adw'), { recursive: true });
  mkdirSync(path.join(root, '.devcontainer'));
  writeFileSync(path.join(root, DEVCONTAINER_FILE), '{ "image": "base" }\n');
  writeFileSync(path.join(root, PROJECT_FILE), JSON.stringify({ ticketing: { backend: 'file' }, e2e }));
  writeFileSync(path.join(root, 'issue.md'), '# Fälligkeitsdatum\n\nTodos bekommen ein Datum, das nicht leer ist und mit der Liste erscheint.\n');
  mkdirSync(path.join(root, 'home'));
  return root;
}

// The devcontainer CLI's result line of `up`.
const upResult = (containerId) => ({ status: 0, stdout: `log\n${JSON.stringify({ outcome: 'success', containerId, remoteUser: 'dev', remoteWorkspaceFolder: '/workspace' })}\n`, stderr: '' });
const IMAGE_DEVCONTAINER = (root) => ({ config: { image: 'base' }, file: path.join(root, DEVCONTAINER_FILE), dir: path.join(root, '.devcontainer'), composeMode: false });

// Every external effect stubbed; `calls` is the order of the orchestration steps, `exec` every docker/git/npx call.
// `up` returns the container ids cid-1, cid-2, … in order.
function stubs(root, over = {}) {
  const calls = []; const exec = []; const out = []; const seen = {}; let ups = 0;
  const rec = (name, fn) => (...a) => { calls.push(name); return fn(...a); };
  const session = { prompt: async () => 'ok', close: rec('close', () => null), appListening: rec('appListening', () => 0), cliVersion: (h) => `${h} 1.0` };
  const deps = {
    assertCurrentLayout: () => {},
    isTTY: { stdin: false, stdout: false },
    env: { CLAUDE_CODE_OAUTH_TOKEN: 'tok-secret', PATH: process.env.PATH }, home: path.join(root, 'home'), uid: 1000, gid: 1000,
    exec: (cmd, args, opts = {}) => {
      exec.push({ argv: [cmd, ...args], env: opts.env, input: opts.input });
      if (cmd === 'git') return { status: 0, stdout: 'abc123\n', stderr: '' };
      if (cmd === 'npx' && args.includes('up')) return upResult(`cid-${++ups}`);
      return { status: 0, stdout: '', stderr: '' };
    },
    createSandbox: rec('sandbox', ({ trialDir }) => {
      const work = path.join(trialDir, 'work');
      mkdirSync(work, { recursive: true });
      writeFileSync(path.join(work, 'AGENTS.md'), E2E_SECTION);
      makeClaudeTrial(trialDir);
      return { work, origin: path.join(trialDir, 'origin.git'), host: path.join(trialDir, 'host.git') };
    }),
    startSession: rec('session', (a) => { seen.session = a; return session; }),
    ensureE2eImage: rec('image', (a) => { seen.image = a; return { image: 'img:1', imageId: 'sha256:1', tag: 'adw-e2e:abc', devcontainer: IMAGE_DEVCONTAINER(root), mountPoints: [{ path: 'n_m', file: false }] }; }),
    makeDecide: rec('makeDecide', (a) => { seen.decide = a; return () => ({ action: 'done', stuck: false }); }),
    runConversation: rec('conversation', async (a) => { seen.conversation = a; return { turns: 2, humanAsked: 0, done: true, stuck: false, error: null }; }),
    askHuman: () => 'x',
    collectSandbox: rec('collect', () => ({ ticketFile: TICKET_FILE, branches: ['7_due'], bundle: '/b.bundle' })),
    draftAcceptance: rec('draft', (a) => { seen.draft = a; return [{ id: 'AC1', text: 'a date shows' }]; }),
    confirmAcceptance: rec('confirm', async ({ draft, file }) => { writeFileSync(file, draft); return parseCriteria(draft); }),
    prompt: async () => 'a',
    postVerify: rec('postVerify', (a) => {
      seen.postVerify = a;
      const skip = a.skipVerifier;
      return { acceptanceCriteria: Object.fromEntries(a.criteria.map((c) => [c.id, skip ? null : 'pass'])), acceptanceEvidence: skip ? null : { AC1: 'seen' },
        acceptance: skip ? null : 1, verifierError: skip ?? null, review: { scope: 5 }, reviewReasons: { scope: 'ok' }, reviewError: null };
    }),
    buildLocalTrialRecord: rec('record', (a) => { seen.record = a; return buildLocalTrialRecord({ ...a, deps: DEPS }); }),
    probeModel: rec('probe', (a) => { (seen.probes ??= []).push(a); }),
    now: () => '2026-10-19T1000Z', clock: () => 0,
    log: (s) => out.push(String(s)), error: (s) => out.push(String(s)),
    onSignal: (h) => { seen.signal = h; return () => { seen.signalOff = true; }; },
    exit: (code) => { seen.exit = code; },
    ...over,
  };
  return { deps, calls, exec, out, seen, session };
}

const opts = (root, over = {}) => ({ baseCommit: 'HEAD', ticket: 7, harness: 'claude-code', repetitions: 1, model: null,
  ticketFile: path.join(root, 'issue.md'), baseline: null, root, ...over });
const downs = (exec) => exec.filter((c) => c.argv.includes('down')).map((c) => c.argv[c.argv.indexOf('-p') + 1]);
const ups = (exec) => exec.filter((c) => c.argv[0] === 'npx' && c.argv.includes('up'));
const flag = (argv, name) => argv[argv.indexOf(name) + 1];
const removed = (exec) => exec.filter((c) => c.argv[1] === 'rm' && c.argv[2] === '-f').map((c) => c.argv.at(-1));
const imagesRemoved = (exec) => exec.filter((c) => c.argv[1] === 'image' && c.argv[2] === 'rm').map((c) => c.argv[3]);
const runJson = (root) => JSON.parse(readFileSync(path.join(root, '.adw/e2e/7/runs/2026-10-19T1000Z/claude-code/run.json'), 'utf8'));

test('parseE2eArgs: positionals and flags; the harness is optional', () => {
  assert.deepEqual(parseE2eArgs(['abc', '7', 'codex', '--repetitions', '2', '--model', 'm', '--ticket-file', 'i.md', '--baseline', 'b', '--root', '/p']),
    { baseCommit: 'abc', ticket: 7, harness: 'codex', repetitions: 2, model: 'm', ticketFile: 'i.md', baseline: 'b', root: '/p',
      noInput: false, answers: null, reconfigure: false });
  assert.deepEqual(parseE2eArgs(['HEAD', '12']),
    { baseCommit: 'HEAD', ticket: 12, harness: null, repetitions: 1, model: null, ticketFile: null, baseline: null, root: null,
      noInput: false, answers: null, reconfigure: false });
});

test('parseE2eArgs: vibe is a harness for the agent under test; USAGE lists it', () => {
  assert.equal(parseE2eArgs(['HEAD', '7', 'vibe']).harness, 'vibe');
  assert.match(USAGE, /\[claude-code\|codex\|opencode\|vibe\]/);
});

test('parseE2eArgs: --no-input, --answers and --reconfigure', () => {
  assert.deepEqual(
    (({ noInput, answers, reconfigure }) => ({ noInput, answers, reconfigure }))(parseE2eArgs(['HEAD', '7', '--no-input', '--answers', 'a.json', '--reconfigure'])),
    { noInput: true, answers: 'a.json', reconfigure: true });
});

test('parseE2eArgs: root is null without --root', () => {
  assert.equal(parseE2eArgs(['HEAD', '7']).root, null);
});

test('parseE2eArgs: usage errors', () => {
  for (const argv of [[], ['HEAD'], ['HEAD', '0'], ['HEAD', 'x'], ['HEAD', '1.5'], ['HEAD', '7', 'gpt'], ['HEAD', '7', 'codex', 'extra'],
    ['HEAD', '7', '--repetitions', '0'], ['HEAD', '7', '--nope']]) {
    assert.throws(() => parseE2eArgs(argv), (e) => e.usage === true, JSON.stringify(argv));
  }
});

test('main: a usage error exits 2 with the usage line first; --help exits 0', async () => {
  const out = [];
  assert.equal(await main([], { error: (s) => out.push(s), log: (s) => out.push(s) }), 2);
  assert.equal(out[0], USAGE);
  assert.equal(await main(['--help'], { log: (s) => out.push(s) }), 0);
});

test('preflight: a project without .devcontainer/devcontainer.json fails with the init message', async () => {
  const root = project();
  rmSync(path.join(root, DEVCONTAINER_FILE));
  const s = stubs(root);
  let asked = 0;
  s.deps.cmdInit = async () => { asked++; return 0; };
  const code = await runE2e(opts(root), s.deps);
  assert.equal(code, 1);
  assert.ok(s.out.includes('✗ preflight: no .devcontainer/devcontainer.json: run adw init (an old compose setup: adw upgrade)'), s.out.join('\n'));
  assert.equal(asked, 0);
  assert.deepEqual(s.calls, []);
  rmSync(root, { recursive: true });
});

test('adw e2e refuses the old layout before any setup step', async () => {
  const root = project();
  writeFileSync(path.join(root, 'compose.ai-dev.yml'), 'services: {}\n');
  const s = stubs(root, { assertCurrentLayout });
  let setups = 0;
  s.deps.runSetup = async () => { setups++; return { envAdditions: {} }; };
  assert.equal(await runE2e(opts(root), s.deps), 1);
  assert.ok(s.out.some((l) => l.startsWith('✗ Old adw layout found: ') && l.includes('compose.ai-dev.yml') && l.includes('upgrade')), s.out.join('\n'));
  assert.equal(setups, 0);
  assert.equal(s.exec.length, 0);
  rmSync(root, { recursive: true });
});

test('adw e2e refuses an old compose setup before any setup step', async () => {
  const root = project();
  writeFileSync(path.join(root, COMPOSE_FILES.base), 'services: {}\n');
  const s = stubs(root, { assertCurrentLayout });
  let setups = 0;
  s.deps.runSetup = async () => { setups++; return { envAdditions: {} }; };
  assert.equal(await runE2e(opts(root), s.deps), 1);
  assert.ok(s.out.includes("✗ Old compose setup found (.adw/compose.yml). Run adw's `upgrade` command to move it to a Dev Container."), s.out.join('\n'));
  assert.equal(setups, 0);
  assert.equal(s.exec.length, 0);
  rmSync(root, { recursive: true });
});

test('runE2e: the fallbackHome of the setup is removed afterwards, also on a preflight failure', async () => {
  const root = project();
  const fb = mkdtempSync(path.join(tmpdir(), 'adw-fb-'));
  const s = stubs(root, { runSetup: async () => ({ envAdditions: {}, ticketText: { title: 'T', body: 'b' }, fallbackHome: fb }) });
  assert.equal(await runE2e(opts(root, { baseCommit: 'x' }), { ...s.deps, exec: () => ({ status: 1, stdout: '', stderr: '' }) }), 1);
  assert.equal(existsSync(fb), false);
  const fb2 = mkdtempSync(path.join(tmpdir(), 'adw-fb-'));
  const t = stubs(root, { runSetup: async () => ({ envAdditions: {}, ticketText: { title: 'T', body: 'b' }, fallbackHome: fb2 }) });
  assert.equal(await runE2e(opts(root), t.deps), 0);
  assert.equal(existsSync(fb2), false);
  rmSync(root, { recursive: true });
});

test('runE2e: the signal handler removes the fallbackHome before exiting', async () => {
  const root = project();
  const fb = mkdtempSync(path.join(tmpdir(), 'adw-fb-'));
  const s = stubs(root, { runSetup: async () => ({ envAdditions: {}, ticketText: { title: 'T', body: 'b' }, fallbackHome: fb }) });
  let gone = null;
  s.deps.exit = (code) => { s.seen.exit = code; gone = !existsSync(fb); };
  // Ctrl-C in the middle of a trial: process.exit would skip the outer finally.
  s.deps.runConversation = async () => { s.seen.signal(); return { turns: 1, humanAsked: 0, done: true, stuck: false, error: null }; };
  await runE2e(opts(root), s.deps);
  assert.equal(s.seen.exit, 130);
  assert.equal(gone, true);
  rmSync(root, { recursive: true });
});

// A scripted prompter that rejects like Ctrl-C at the question `key`; closeReal as makePrompter gives it.
const interruptingPrompter = (answers, key) => {
  const inner = createScriptedPrompter(answers);
  const interrupted = () => Object.assign(new Error('interrupted (SIGINT)'), { interrupted: true, signal: 'SIGINT' });
  return { ...inner, closeReal() {}, ask: async (q, k, def) => { if (k === key) throw interrupted(); return inner.ask(q, k, def); } };
};

test('runE2e: Ctrl-C at a setup question after the logins returns 130 and leaves no login copy or draft', async () => {
  const root = project({ agent: { harness: 'codex' } });
  try {
    let state;
    const prompter = interruptingPrompter({ setup: { volumeLogin: { codex: 'y' }, e2eSection: 'a', e2e: { start: 's', ready: 'r', url: 'u', stop: 'x' } } },
      'setup.e2eSectionConfirm');
    const s = stubs(root, {
      makePrompter: () => prompter,
      runSetup: (a) => { state = a.state; return runSetup(a); },
      // The project's own dev container holds the codex login.
      exec: (cmd, args) => {
        if (cmd === 'npx' && args.includes('up')) return upResult('own');
        if (args[0] === 'ps') return { status: 0, stdout: 'own\n' };
        if (args.at(-1) === 'cat "$HOME/.codex/auth.json"') return { status: 0, stdout: '{"tokens":{"refresh_token":"r"}}' };
        return { status: 0, stdout: '', stderr: '' };
      },
    });
    assert.equal(await runE2e(opts(root, { harness: null }), s.deps), 130);
    assert.ok(state.fallbackHome, 'the login of the project dev container was copied before the interrupt');
    assert.equal(existsSync(state.fallbackHome), false);
    assert.equal(existsSync(path.join(root, '.adw/e2e/agents-e2e-section.md')), false);
    assert.equal(s.calls.includes('image'), false);
    assert.equal(s.seen.signalOff, true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('runE2e: a signal during the setup cleans up (login copy, draft) and exits 130', async () => {
  const root = project();
  try {
    const fb = mkdtempSync(path.join(tmpdir(), 'adw-fb-'));
    const draft = path.join(root, '.adw/e2e/agents-e2e-section.md');
    let seenAtExit = null;
    const s = stubs(root, {
      runSetup: async ({ state }) => {
        state.fallbackHome = fb;
        mkdirSync(path.dirname(draft), { recursive: true });
        writeFileSync(draft, 'x');
        s.seen.signal();
        throw new InterruptError('SIGTERM');
      },
    });
    s.deps.exit = (code) => { s.seen.exit = code; seenAtExit = { fb: existsSync(fb), draft: existsSync(draft) }; };
    assert.equal(await runE2e(opts(root), s.deps), 130);
    assert.equal(s.seen.exit, 130);
    assert.deepEqual(seenAtExit, { fb: false, draft: false });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('runE2e: Ctrl-C in claude setup-token (exit 130) stops the setup with 130', async () => {
  const root = project();
  try {
    const s = stubs(root, {
      env: { PATH: process.env.PATH },
      makePrompter: () => ({ ...createScriptedPrompter({ setup: { claudeToken: 'y' } }), closeReal() {} }),
      exec: (cmd, args) => {
        if (cmd === 'npx' && args.includes('up')) return upResult('own');
        if (args.includes('setup-token')) return { status: 130 };
        return { status: 0, stdout: '', stderr: '' };
      },
    });
    assert.equal(await runE2e(opts(root), s.deps), 130);
    assert.equal(s.calls.includes('image'), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('node agent-src/generate.mjs e2e without args exits 2 with the usage line', () => {
  const r = spawnSync(process.execPath, [GENERATE, 'e2e'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.equal(r.stderr.split('\n')[0], USAGE);
});

test('preflight: a judge harness without login fails before any compose call, naming role, harness and login', async () => {
  const root = project({ review: { harness: 'codex' } });
  try {
    const s = stubs(root);
    assert.equal(await runE2e(opts(root), s.deps), 1);
    assert.ok(s.out.some((l) => l.includes('review uses codex: ~/.codex/auth.json or OPENAI_API_KEY not found')), s.out.join('\n'));
    assert.deepEqual(s.calls, []);
    assert.equal(s.exec.some((c) => c.argv.includes('compose')), false);
    assert.equal(existsSync(path.join(root, '.adw', 'e2e', '7', 'runs')), false); // the ticket is imported in setup, before preflight
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('preflight: an unset e2e.env name, a missing devcontainer.json and an unresolvable base commit fail before any container', async () => {
  const root = project({ env: ['AZURE_API_KEY'] });
  try {
    rmSync(path.join(root, DEVCONTAINER_FILE));
    const s = stubs(root);
    s.deps.exec = (cmd, args) => { s.exec.push({ argv: [cmd, ...args] }); return cmd === 'git' ? { status: 128, stdout: '', stderr: 'bad' } : { status: 0, stdout: '' }; };
    assert.equal(await runE2e(opts(root), s.deps), 1);
    const text = s.out.join('\n');
    assert.match(text, /e2e\.env: AZURE_API_KEY is not set/);
    assert.match(text, /no \.devcontainer\/devcontainer\.json: run adw init/);
    assert.match(text, /base commit HEAD does not resolve/);
    assert.deepEqual(s.calls, []);
    assert.equal(s.exec.some((c) => c.argv[0] === 'docker' && c.argv[1] !== 'version'), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('runE2e: the order of a first run; the ticket is imported, acceptance drafted, judged and recorded', async () => {
  const root = project();
  try {
    const s = stubs(root);
    assert.equal(await runE2e(opts(root), s.deps), 0);
    assert.deepEqual(s.calls, ['image', 'probe', 'sandbox', 'session', 'makeDecide', 'conversation', 'appListening', 'close', 'collect', 'draft', 'confirm', 'record', 'postVerify']);
    const dir = path.join(root, '.adw/e2e/7');
    assert.equal(readFileSync(path.join(dir, 'ticket.md'), 'utf8'), '# Fälligkeitsdatum\n\nTodos bekommen ein Datum, das nicht leer ist und mit der Liste erscheint.\n');
    assert.equal(readFileSync(path.join(root, '.adw/e2e/.gitignore'), 'utf8'), '*/runs/\nlocal.json\n');
    assert.ok(existsSync(path.join(dir, 'acceptance.md')));
    assert.equal(s.seen.conversation.opening, 'Nutze den adw Skill für Ticket 7.');
    assert.equal(s.seen.conversation.ticket, 7);
    assert.deepEqual(s.seen.conversation.store.list().map((a) => a.id).slice(0, 2), ['A1', 'A2']);
    assert.equal(s.seen.session.envNames.length, 0);
    assert.equal(s.seen.postVerify.spec.includes('the spec'), true);
    assert.deepEqual(s.seen.postVerify.mountPoints, [{ path: 'n_m', file: false }]);
    const run = runJson(root);
    assert.equal(run.fingerprint.baseCommit, 'abc123');
    assert.match(run.fingerprint.e2eSection, /^[0-9a-f]{64}$/);
    assert.equal(run.fingerprint.roles.agent.cliVersion, 'claude-code 1.0');
    assert.equal(run.trials[0].acceptance, 1);
    assert.equal(run.trials[0].reward, 1);
    assert.ok(s.seen.signalOff, 'signal handlers restored');
    // Summary printed with no baseline.
    const text = s.out.join('\n');
    assert.match(text, /reward\s+1/);
    assert.match(text, /no earlier fully replayed run; this run is the new baseline/);
    assert.doesNotMatch(text, /not comparable/);

    // A second run reuses ticket.md and acceptance.md: no import, no draft; it compares with the first.
    const t = stubs(root, { now: () => '2026-10-19T1100Z' });
    assert.equal(await runE2e(opts(root, { ticketFile: null }), t.deps), 0);
    assert.equal(t.calls.includes('draft'), false);
    assert.match(t.out.join('\n'), /baseline\s+same/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('runE2e: judges and answerer get their own role harness and provider env by name; their docker client gets launchEnv', async () => {
  const root = project({ verifier: { harness: 'opencode', model: 'azure/gpt' }, review: { harness: 'codex' }, answerer: { harness: 'codex' }, env: ['AZURE_API_KEY'] });
  try {
    writeFileSync(path.join(root, ENV_FILE), 'FROM_FILE=1\n');
    const s = stubs(root);
    s.deps.env = { ...s.deps.env, OPENAI_API_KEY: 'sk-x', AZURE_API_KEY: 'az' };
    assert.equal(await runE2e(opts(root), s.deps), 0);
    const pv = s.seen.postVerify;
    assert.equal(pv.config.verifier.harness, 'opencode');
    assert.equal(pv.config.verifier.model, 'azure/gpt');
    assert.equal(pv.config.review.harness, 'codex');
    assert.equal(s.seen.decide.harness, 'codex');
    assert.equal(s.seen.draft.harness, 'codex');
    const argv = pv.buildArgs({ name: 'n', checkout: '/c', readOnly: true, argv: ['x'] });
    assert.equal(argv[argv.indexOf('AZURE_API_KEY') - 1], '-e');
    assert.equal(argv[argv.indexOf('OPENAI_API_KEY') - 1], '-e');
    assert.equal(argv.some((a) => a.includes('sk-x') || a.includes('=az')), false, 'values never in argv');
    assert.equal(pv.env.FROM_FILE, '1');
    assert.equal(pv.env.AZURE_API_KEY, 'az');
    assert.deepEqual(s.seen.session.envNames, ['AZURE_API_KEY']);
    // The answerer's docker calls get launchEnv (.adw/.env under the process env), so -e NAME finds the values.
    s.seen.decide.run('docker', ['x'], { env: { A: '1' } });
    const env = s.exec.at(-1).env;
    assert.equal(env.FROM_FILE, '1');
    assert.equal(env.AZURE_API_KEY, 'az');
    assert.equal(env.A, '1');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// A project selecting vibe and codex, with a vibe agent.
function vibeProject(e2e = {}, harnesses = ['vibe', 'codex']) {
  const root = project({ agent: { harness: 'vibe' }, ...e2e });
  const file = path.join(root, PROJECT_FILE);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), harnesses }));
  return root;
}

test('runE2e: vibe as the agent; the roles run on codex, only the session gets the Mistral key', async () => {
  const root = vibeProject();
  try {
    const s = stubs(root);
    s.deps.env = { ...s.deps.env, OPENAI_API_KEY: 'sk-x', MISTRAL_API_KEY: 'mk-secret' };
    assert.equal(await runE2e(opts(root, { harness: null }), s.deps), 0);
    assert.equal(s.seen.session.harness, 'vibe');
    assert.equal(s.seen.decide.harness, 'codex');
    assert.equal(s.seen.postVerify.config.verifier.harness, 'codex');
    assert.equal(s.seen.postVerify.config.review.harness, 'codex');
    assert.deepEqual(s.seen.probes.map((p) => p.harness), ['codex']);
    assert.ok(s.seen.session.creds.envNames.includes('MISTRAL_API_KEY'));
    assert.ok(s.seen.session.creds.secrets.includes('mk-secret'), 'the key is redacted and scrubbed like a login');
    // The judges get the logins of their own harnesses, never the agent's Mistral key.
    const argv = s.seen.postVerify.buildArgs({ name: 'n', checkout: '/c', readOnly: true, argv: ['x'] });
    assert.equal(argv[argv.indexOf('OPENAI_API_KEY') - 1], '-e');
    assert.equal(argv.includes('MISTRAL_API_KEY'), false);
    assert.ok(s.out.some((l) => /^agent\s+vibe\/default$/.test(l)), s.out.join('\n'));
    assert.ok(existsSync(path.join(root, '.adw/e2e/7/runs/2026-10-19T1000Z/vibe/run.json')));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// The `-e NAME` names (no value) of a judge-side docker run.
const envNamesOf = (argv) => argv.flatMap((a, i) => (argv[i - 1] === '-e' && !a.includes('=') ? [a] : []));

test('runE2e: role containers get every staged login name of the other harnesses, as before; never the Mistral key', async () => {
  // Roles on opencode, which has no login names of its own: it still gets the agent's (an OpenAI provider uses OPENAI_API_KEY).
  for (const [agent, staged] of [['claude-code', ['CLAUDE_CODE_OAUTH_TOKEN']], ['codex', ['OPENAI_API_KEY']], ['opencode', []], ['vibe', []]]) {
    const roles = { answerer: { harness: 'opencode' }, verifier: { harness: 'opencode' }, review: { harness: 'opencode' } };
    const root = agent === 'vibe' ? vibeProject(roles, ['vibe', 'opencode']) : project(roles);
    try {
      const s = stubs(root);
      s.deps.env = { ...s.deps.env, OPENAI_API_KEY: 'sk-x', MISTRAL_API_KEY: 'mk-secret' };
      assert.equal(await runE2e(opts(root, { harness: agent }), s.deps), 0, agent);
      const argv = s.seen.postVerify.buildArgs({ name: 'n', checkout: '/c', readOnly: true, argv: ['x'] });
      assert.deepEqual(envNamesOf(argv), ['CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_FORCE_OAUTH', ...staged], agent);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

test('preflight: a vibe agent without a key fails naming the agent and both sources; a browser sign-in says why', async () => {
  const root = vibeProject();
  try {
    let s = stubs(root);
    s.deps.env = { ...s.deps.env, OPENAI_API_KEY: 'sk-x' };
    assert.equal(await runE2e(opts(root, { harness: null }), s.deps), 1);
    assert.ok(s.out.includes('✗ preflight: agent uses vibe: MISTRAL_API_KEY (e2e.env) or ~/.vibe/.env not found'), s.out.join('\n'));
    assert.deepEqual(s.calls, []);

    mkdirSync(path.join(root, 'home', '.vibe'));
    writeFileSync(path.join(root, 'home', '.vibe/auth_mechanism.json'), '{"version":1,"mechanism":"oidc"}');
    s = stubs(root);
    s.deps.env = { ...s.deps.env, OPENAI_API_KEY: 'sk-x' };
    assert.equal(await runE2e(opts(root, { harness: null }), s.deps), 1);
    assert.ok(s.out.some((l) => l.startsWith('✗ preflight: agent uses vibe: MISTRAL_API_KEY (e2e.env) or ~/.vibe/.env not found; ')
      && l.includes('browser sign-in (OIDC) is not carried into trials')), s.out.join('\n'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('runE2e: a vibe agent in a vibe-only project is refused with the harness to add', async () => {
  const root = project({ agent: { harness: 'vibe' } });
  try {
    const file = path.join(root, PROJECT_FILE);
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), harnesses: ['vibe'] }));
    const s = stubs(root);
    await assert.rejects(runE2e(opts(root, { harness: null }), s.deps),
      /no harness for the answerer: Vibe runs only as the agent under test; add a second harness to \.adw\/project\.json "harnesses"/);
    assert.deepEqual(s.calls, []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('runE2e: without an E2E section in AGENTS.md the verifier is skipped with a hint, the review still runs', async () => {
  const root = project();
  try {
    const s = stubs(root);
    const sandbox = s.deps.createSandbox;
    s.deps.createSandbox = (a) => { const r = sandbox(a); writeFileSync(path.join(r.work, 'AGENTS.md'), '# Agents\n'); return r; };
    assert.equal(await runE2e(opts(root), s.deps), 0);
    assert.match(s.seen.postVerify.skipVerifier, /End-to-end testing/);
    assert.deepEqual(s.seen.postVerify.criteria.map((c) => c.id), ['AC1']);
    assert.match(s.out.join('\n'), /hint: add an "## End-to-end testing" section/);
    const t = runJson(root).trials[0];
    assert.equal(t.acceptance, null);
    assert.match(t.verifierError, /End-to-end testing/);
    assert.deepEqual(t.review, { scope: 5 });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('runE2e: skipped acceptance criteria skip the verifier; the review runs with no criteria', async () => {
  const root = project();
  try {
    const s = stubs(root, { confirmAcceptance: async () => null });
    assert.equal(await runE2e(opts(root), s.deps), 0);
    assert.deepEqual(s.seen.postVerify.criteria, []);
    assert.match(s.seen.postVerify.skipVerifier, /no acceptance criteria/);
    const t = runJson(root).trials[0];
    assert.equal(t.acceptance, null);
    assert.deepEqual(t.review, { scope: 5 });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('runE2e: Ctrl-C at the acceptance prompt (readline AbortError) aborts with 130 and leaves no draft', async () => {
  const root = project();
  try {
    const s = stubs(root, { confirmAcceptance, prompt: async () => { throw Object.assign(new Error('Aborted with Ctrl+C'), { code: 'ABORT_ERR', name: 'AbortError' }); } });
    assert.equal(await runE2e(opts(root), s.deps), 130);
    assert.equal(existsSync(path.join(root, '.adw/e2e/7/acceptance.md')), false);
    assert.equal(s.calls.includes('postVerify'), false);
    assert.doesNotMatch(s.out.join('\n'), /acceptance draft failed/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('runE2e: no PR head gives the empty outcome; a human answer marks the run not comparable', async () => {
  const root = project();
  try {
    const s = stubs(root, {
      collectSandbox: () => ({ ticketFile: '', branches: [], bundle: null }),
      runConversation: async () => ({ turns: 3, humanAsked: 2, done: true, stuck: false, error: null }),
    });
    const code = await runE2e(opts(root), s.deps);
    assert.equal(code, 0, s.out.join("\n"));
    assert.equal(s.calls.includes('draft'), false);
    assert.equal(s.calls.includes('postVerify'), false);
    const run = runJson(root);
    assert.equal(run.trials[0].acceptance, 0);
    assert.equal(run.comparable, false);
    assert.match(s.out.join('\n'), /not comparable: 2 new answers/);
    assert.match(s.out.join('\n'), /baseline\s+no baseline/);
    assert.doesNotMatch(s.out.join('\n'), /new baseline/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('run.json and report.md of adw e2e name no internal check', async () => {
  const root = project();
  try {
    const s = stubs(root);
    assert.equal(await runE2e(opts(root), s.deps), 0);
    const run = runJson(root);
    assert.equal('contract' in run.trials[0], false);
    assert.equal('checks' in run.trials[0], false);
    const report = readFileSync(path.join(root, '.adw/e2e/7/runs/2026-10-19T1000Z/claude-code/report.md'), 'utf8');
    assert.doesNotMatch(report, /contract|Failed checks|spec_|show_me/);
    assert.doesNotMatch(s.out.join('\n'), /contract|pushed/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a run without a pushed branch says so in terminal, report and error classes', async () => {
  const root = project();
  try {
    const s = stubs(root, { collectSandbox: () => ({ ticketFile: '', branches: [], bundle: null }) });
    assert.equal(await runE2e(opts(root), s.deps), 0, s.out.join('\n'));
    const run = runJson(root);
    assert.deepEqual(run.summary.errorClasses, ['no-branch']);
    assert.equal(run.trials[0].acceptance, 0);
    assert.match(s.out.join('\n'), /the agent pushed no branch/);
    assert.match(readFileSync(path.join(root, '.adw/e2e/7/runs/2026-10-19T1000Z/claude-code/report.md'), 'utf8'), /the agent pushed no branch/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('facts.json records the port and whether the app still listens, before the sandbox is collected', async () => {
  const root = project();
  try {
    const file = path.join(root, '.adw/e2e/7/runs/2026-10-19T1000Z/claude-code/claude-code-1/facts.json');
    const s = stubs(root, { collectSandbox: () => { throw new Error('git exploded'); } });
    assert.equal(await runE2e(opts(root), s.deps), 1);
    // The port comes from the AGENTS.md E2E section.
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { appPort: 3000, appListening: 0 });

    const t = stubs(root);
    const sandbox = t.deps.createSandbox;
    t.deps.createSandbox = (a) => { const r = sandbox(a); writeFileSync(path.join(r.work, 'AGENTS.md'), '# Agents\n'); return r; };
    assert.equal(await runE2e(opts(root), t.deps), 0);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { appPort: null, appListening: null });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the own test command runs in a dev container on the work tree', async () => {
  const root = project({ testCommand: 'npm test' });
  try {
    writeFileSync(path.join(root, ENV_FILE), 'FROM_FILE=1\n');
    const s = stubs(root);
    const exec = s.deps.exec;
    s.deps.exec = (cmd, args, o) => (args.includes('bash') ? (s.exec.push({ argv: [cmd, ...args], env: o?.env }), { status: 1, stdout: 'fail', stderr: '' }) : exec(cmd, args, o));
    assert.equal(await runE2e(opts(root), s.deps), 0);
    const work = s.seen.session.work;
    const [up] = ups(s.exec);
    assert.equal(flag(up.argv, '--workspace-folder'), work);
    const p = composeProject(root, '7-2026-10-19T1000Z-1-judge-1');
    assert.equal(flag(up.argv, '--id-label'), `adw.e2e.trial=${p}`);
    assert.equal(flag(up.argv, '--override-config'), path.join(root, '.adw/e2e/7/runs/2026-10-19T1000Z/claude-code/containers', p, 'devcontainer.json'));
    const call = s.exec.find((c) => c.argv.includes('bash'));
    assert.deepEqual(call.argv, ['docker', 'exec', '-u', 'dev', '-w', '/workspace', 'cid-1', 'bash', '-lc', 'npm test']);
    assert.equal(call.env.FROM_FILE, '1');
    assert.equal(s.seen.record.ownTests, 0);
    assert.equal(readFileSync(path.join(root, '.adw/e2e/7/runs/2026-10-19T1000Z/claude-code/claude-code-1/own-tests.txt'), 'utf8'), 'fail');
    assert.equal(runJson(root).trials[0].reward, 0);
    // Torn down at the end of the trial: the container, its compose project and the uid image of the work tree.
    assert.ok(removed(s.exec).includes('cid-1'));
    assert.ok(downs(s.exec).includes(p));
    assert.ok(imagesRemoved(s.exec).includes(uidImageName(work)));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the own tests: exit 130 is an interrupt; the dev container still goes', async () => {
  const root = project({ testCommand: 'npm test' });
  try {
    const s = stubs(root);
    const exec = s.deps.exec;
    s.deps.exec = (cmd, args, o) => (args.includes('bash') ? { status: 130, stdout: '', stderr: '' } : exec(cmd, args, o));
    assert.equal(await runE2e(opts(root), s.deps), 130);
    assert.ok(removed(s.exec).includes('cid-1'));
    assert.equal(existsSync(path.join(root, '.adw/e2e/7/runs/2026-10-19T1000Z/claude-code/run.json')), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('runE2e: an opencode role without a login file logs OPENCODE_LOGIN_HELP once, not as a problem', async () => {
  const root = project({ verifier: { harness: 'opencode', model: 'azure/gpt' }, review: { harness: 'opencode', model: 'azure/gpt' }, env: ['AZURE_API_KEY'] });
  try {
    const s = stubs(root);
    s.deps.env = { ...s.deps.env, OPENAI_API_KEY: 'sk-x', AZURE_API_KEY: 'az' };
    assert.equal(await runE2e(opts(root), s.deps), 0);
    assert.equal(s.out.filter((l) => l === OPENCODE_LOGIN_HELP).length, 1);
    assert.ok(!s.out.some((l) => l.startsWith('✗ preflight')));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('timestamp has second resolution and sorts lexicographically', () => {
  assert.equal(timestamp(new Date('2026-10-19T10:00:05.123Z')), '2026-10-19T100005Z');
  assert.ok(timestamp(new Date('2026-10-19T10:00:05Z')) < timestamp(new Date('2026-10-19T10:00:06Z')));
});

test('runE2e: only e2e.secretEnv values are scrubbed like logins; other e2e.env values stay as they are', async () => {
  const root = project({ env: ['AZURE_API_KEY', 'AZURE_RESOURCE_NAME'], secretEnv: ['AZURE_API_KEY'] });
  try {
    const s = stubs(root);
    s.deps.env = { ...s.deps.env, AZURE_API_KEY: 'az-secret-value', AZURE_RESOURCE_NAME: 'acme', EMPTY: '' };
    assert.equal(await runE2e(opts(root), s.deps), 0);
    assert.ok(s.seen.session.creds.secrets.includes('az-secret-value'));
    assert.ok(!s.seen.session.creds.secrets.includes('acme'));
    s.seen.decide.onStdout('{"leak":"az-secret-value","name":"acme"}\n');
    const file = path.join(root, '.adw/e2e/7/runs/2026-10-19T1000Z/claude-code/claude-code-1/answerer.jsonl');
    const text = readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /az-secret-value/);
    assert.match(text, /acme/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('runE2e: an error in a later repetition keeps the finished trials in an aborted run', async () => {
  const root = project();
  try {
    let n = 0;
    const s = stubs(root, { runConversation: async () => {
      if (++n === 2) throw new Error('docker exploded');
      return { turns: 2, humanAsked: 0, done: true, stuck: false, error: null };
    } });
    assert.equal(await runE2e(opts(root, { repetitions: 3 }), s.deps), 1);
    const run = runJson(root);
    assert.equal(run.trials.length, 1);
    assert.equal(run.aborted, 'error');
    assert.equal(run.comparable, false);
    assert.match(run.error, /claude-code-2: docker exploded/);
    assert.equal(n, 2, 'no further repetitions');
    assert.match(s.out.join('\n'), /claude-code-2: docker exploded/);
    assert.match(s.out.join('\n'), /not comparable: aborted \(error\)/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('runE2e: a failing judge leaves its trial unjudged, the other repetitions run', async () => {
  const root = project({ secretEnv: ['API_KEY'], env: ['API_KEY'] });
  try {
    let n = 0;
    const s = stubs(root, { postVerify: (a) => (++n === 1
      ? { acceptanceCriteria: Object.fromEntries(a.criteria.map((c) => [c.id, null])), acceptanceEvidence: null, acceptance: null,
        verifierError: 'verifier: exit 1: key sk-judge-secret', review: { scope: 5 }, reviewReasons: {}, reviewError: null }
      : { acceptanceCriteria: Object.fromEntries(a.criteria.map((c) => [c.id, 'pass'])), acceptanceEvidence: null, acceptance: 1,
        verifierError: null, review: { scope: 5 }, reviewReasons: {}, reviewError: null }) });
    s.deps.env = { ...s.deps.env, API_KEY: 'sk-judge-secret' };
    assert.equal(await runE2e(opts(root, { repetitions: 3 }), s.deps), 1);
    const run = runJson(root);
    assert.equal(run.trials.length, 3);
    assert.equal(run.aborted, undefined);
    assert.equal(run.comparable, false);
    assert.deepEqual(run.trials.map((t) => t.judgeFailed === true), [true, false, false]);
    assert.equal(run.trials[0].acceptance, null);
    assert.equal(run.summary.rewardRate, 1, 'the unjudged trial counts in no rate');
    const dir = path.join(root, '.adw/e2e/7/runs/2026-10-19T1000Z/claude-code');
    assert.equal(existsSync(path.join(dir, 'compare.md')), false);
    const report = readFileSync(path.join(dir, 'report.md'), 'utf8');
    assert.match(report, /a judge failed in claude-code-1\b/);
    assert.match(report, /- verifier error: verifier: exit 1: key \*\*\*/);
    for (const f of ['run.json', 'report.md', 'claude-code-1/acceptance.json']) {
      assert.doesNotMatch(readFileSync(path.join(dir, f), 'utf8'), /sk-judge-secret/, f);
    }
    const text = s.out.join('\n');
    assert.match(text, /! judge failed in claude-code-1: verifier: exit 1: key \*\*\*/);
    assert.match(text, /not comparable: a judge failed in claude-code-1$/m);
    assert.match(text, /baseline\s+no baseline/);
    assert.doesNotMatch(text, /sk-judge-secret/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('runE2e: a quota error from a judge aborts the run', async () => {
  const root = project();
  try {
    const s = stubs(root, { postVerify: (a) => ({ acceptanceCriteria: Object.fromEntries(a.criteria.map((c) => [c.id, null])), acceptanceEvidence: null,
      acceptance: null, verifierError: 'verifier (claude-code): quota: limit', review: { scope: null }, reviewReasons: {}, reviewError: null }) });
    assert.equal(await runE2e(opts(root, { repetitions: 2 }), s.deps), 1);
    const run = runJson(root);
    assert.equal(run.trials.length, 1);
    assert.equal(run.aborted, 'quota');
    assert.equal(run.comparable, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('runE2e: a skipped verifier is no judge failure', async () => {
  const root = project();
  try {
    const s = stubs(root, { createSandbox: (a) => {
      const r = stubs(root).deps.createSandbox(a);
      writeFileSync(path.join(r.work, 'AGENTS.md'), '# Agents\n');
      return r;
    } });
    assert.equal(await runE2e(opts(root), s.deps), 0);
    assert.equal(runJson(root).aborted, undefined);
    assert.equal(runJson(root).trials[0].judgeFailed, undefined);
    assert.equal(runJson(root).comparable, true);
    assert.match(s.seen.postVerify.skipVerifier, /verifier skipped/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// A postVerify result with a passing verifier and review, `over` what differs.
const judged = (a, over = {}) => ({ acceptanceCriteria: Object.fromEntries(a.criteria.map((c) => [c.id, 'pass'])), acceptanceEvidence: null, acceptance: 1,
  verifierError: null, review: { scope: 5 }, reviewReasons: {}, reviewError: null, ...over });
const reviewFailed = { review: { scope: null }, reviewError: 'review (claude-code): exit 1' };

test('runE2e: a secret inside the skip message leaves a skipped verifier no judge failure', async () => {
  const root = project({ secretEnv: ['API_KEY'], env: ['API_KEY'] });
  try {
    const s = stubs(root, { confirmAcceptance: async () => null,
      postVerify: (a) => judged(a, { acceptance: null, verifierError: a.skipVerifier }) });
    s.deps.env = { ...s.deps.env, API_KEY: 'acceptance criteria' };
    assert.equal(await runE2e(opts(root), s.deps), 0, s.out.join('\n'));
    const t = runJson(root).trials[0];
    assert.equal(t.judgeFailed, undefined);
    assert.match(t.verifierError, /verifier skipped: no \*\*\*/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('runE2e: a failed review alone leaves the trial unjudged, also after a skipped verifier', async () => {
  for (const [over, outcome] of [[{}, () => reviewFailed],
    [{ confirmAcceptance: async () => null }, (a) => ({ ...reviewFailed, acceptance: null, verifierError: a.skipVerifier })]]) {
    const root = project();
    try {
      const s = stubs(root, { ...over, postVerify: (a) => judged(a, outcome(a)) });
      assert.equal(await runE2e(opts(root), s.deps), 1);
      assert.equal(runJson(root).trials[0].judgeFailed, true);
      assert.match(s.out.join('\n'), /! judge failed in claude-code-1: review \(claude-code\): exit 1/);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

test('runE2e: every distinct answerer/judge harness and model is probed once, before the first sandbox', async () => {
  const root = project({ verifier: { model: 'opus-x' }, review: { model: 'opus-x' } });
  try {
    const s = stubs(root);
    const mounted = [];
    s.deps.probeModel = (a) => { mounted.push(existsSync(path.join(a.checkout, 'n_m'))); s.calls.push('probe'); (s.seen.probes ??= []).push(a); };
    assert.equal(await runE2e(opts(root), s.deps), 0);
    assert.deepEqual(mounted, [true, true], 'the volume mount points exist in the read-only probe checkout');
    assert.deepEqual(s.seen.probes.map((p) => [p.harness, p.model]), [['claude-code', null], ['claude-code', 'opus-x']]);
    assert.ok(s.calls.lastIndexOf('probe') < s.calls.indexOf('sandbox'));
    assert.ok(s.calls.indexOf('image') < s.calls.indexOf('probe'));
    const p = s.seen.probes[1];
    assert.equal(p.name, `${composeProject(root, '7-2026-10-19T1000Z-probe')}-claude-code`);
    const judge = p.buildArgs({ name: p.name, checkout: p.checkout, readOnly: true, argv: ['x'] });
    assert.deepEqual(judge.slice(0, 3), ['run', '--rm', '-i']);
    assert.deepEqual(judge.slice(-2), ['adw-e2e:abc', 'x']);
    assert.ok(judge.includes(`${p.checkout}:/workspace:ro`));
    assert.equal(ups(s.exec).length, 0, 'probes start no dev container');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('runE2e: a failing probe stops before any trial and names the roles', async () => {
  const root = project({ verifier: { model: 'opus-5-5' }, review: { model: 'opus-5-5' } });
  try {
    const s = stubs(root, { probeModel: ({ model }) => {
      if (model === 'opus-5-5') throw new Error('probe (claude-code): exit 1: There is an issue with the selected model (opus-5-5)');
    } });
    assert.equal(await runE2e(opts(root), s.deps), 1);
    assert.match(s.out.join('\n'), /✗ preflight: verifier, review use claude-code\/opus-5-5: probe \(claude-code\): exit 1: .*opus-5-5/);
    assert.equal(s.calls.includes('sandbox'), false);
    assert.equal(ups(s.exec).length, 0);
    assert.equal(existsSync(path.join(root, '.adw/e2e/7/runs/2026-10-19T1000Z/claude-code/run.json')), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('runE2e: files close() could not scrub are named in a warning; the session warns through d.log', async () => {
  const root = project();
  try {
    const s = stubs(root);
    s.session.close = () => ({ redacted: [], skippedWithSecret: ['/t/agent/opencode.db-wal', '/t/agent/blob.bin'] });
    await runE2e(opts(root), s.deps);
    assert.ok(s.out.includes('! secrets in binary/db files left untouched (remove manually):\n/t/agent/opencode.db-wal\n/t/agent/blob.bin'), s.out.join('\n'));
    assert.equal(s.seen.session.warn, s.deps.log);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('runE2e: a throwing conversation still closes the session', async () => {
  const root = project();
  try {
    const s = stubs(root, { runConversation: async () => { throw new Error('no answer: input closed'); } });
    assert.equal(await runE2e(opts(root), s.deps), 1);
    assert.ok(s.calls.includes('close'));
    assert.match(s.out.join('\n'), /input closed/);
    assert.ok(s.seen.signalOff);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('runE2e: an InterruptError exits 130 after teardown, nothing recorded', async () => {
  const root = project();
  try {
    const s = stubs(root, { runConversation: async () => { throw new InterruptError('SIGINT'); } });
    assert.equal(await runE2e(opts(root), s.deps), 130);
    assert.ok(s.calls.includes('close'));
    assert.equal(existsSync(path.join(root, '.adw/e2e/7/runs/2026-10-19T1000Z/claude-code/run.json')), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('onSignal removes every active dev container', async () => {
  const root = project();
  try {
    const s = stubs(root);
    const agent = composeProject(root, '7-2026-10-19T1000Z-1');
    const judge = composeProject(root, '7-2026-10-19T1000Z-1-judge-1');
    const exec = s.deps.exec;
    // The session's container is found by its id label (the stub session never reports its id).
    s.deps.exec = (cmd, args, o) => (args[0] === 'ps' && args.includes(`label=adw.e2e.trial=${agent}`)
      ? (s.exec.push({ argv: [cmd, ...args] }), { status: 0, stdout: 'agent-cid\n', stderr: '' }) : exec(cmd, args, o));
    let atExit = null;
    s.deps.exit = (code) => { s.seen.exit = code; atExit = s.exec.length; };
    s.deps.runConversation = async () => {
      // A judge container on its own checkout is up while the session runs.
      s.seen.decide.buildArgs({ name: 'n', checkout: '/c/verify', argv: ['x'] });
      s.seen.signal();
      return { turns: 1, humanAsked: 0, done: false, stuck: false, error: null };
    };
    await runE2e(opts(root), s.deps);
    assert.equal(s.seen.exit, 130);
    const before = s.exec.slice(0, atExit);
    assert.deepEqual(removed(before), ['agent-cid', 'cid-1']);
    assert.deepEqual(downs(before), [agent, judge]);
    assert.deepEqual(imagesRemoved(before), [uidImageName(s.seen.session.work), uidImageName('/c/verify')]);
    // The judge's CLI folder too (the stub session never ran up).
    const [up] = ups(s.exec);
    assert.equal(existsSync(flag(up.argv, '--user-data-folder')), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the e2e layer is ensured once, before the first sandbox, and the session gets its dev container config', async () => {
  const root = project();
  const { deps, calls, seen } = stubs(root);
  await runE2e(opts(root, { repetitions: 2 }), deps);
  assert.equal(calls.filter((c) => c === 'image').length, 1);
  assert.ok(calls.indexOf('image') < calls.indexOf('sandbox'));
  assert.deepEqual(seen.session.devcontainer, IMAGE_DEVCONTAINER(root));
  assert.equal(seen.session.tag, 'adw-e2e:abc');
  assert.equal(seen.session.containerDir, path.join(root, '.adw/e2e/7/runs/2026-10-19T1000Z/claude-code/containers'));
  assert.equal(seen.session.exec, deps.exec);
  assert.equal('overrideFile' in seen.session, false);
  assert.match(seen.session.origin, /origin\.git$/);
  assert.match(seen.session.host, /host\.git$/);
  assert.deepEqual(Object.keys(seen.image).sort(), ['env', 'exec', 'log', 'root']);
  assert.equal(seen.image.root, root);
  assert.deepEqual(seen.image.env, deps.env);
  assert.equal(seen.image.exec, deps.exec);
});

test('a failed layer build stops before any trial', async () => {
  const root = project();
  const { deps, calls, out } = stubs(root, { ensureE2eImage: () => { throw new Error('docker build failed (exit 1): see the output above'); } });
  assert.equal(await runE2e(opts(root), deps), 1);
  assert.ok(!calls.includes('sandbox'));
  assert.ok(out.some((l) => l.includes('docker build failed')));
});

test('run.json records the base image and the e2e layer', async () => {
  const root = project();
  const { deps } = stubs(root);
  await runE2e(opts(root), deps);
  assert.deepEqual(runJson(root).fingerprint.image, { ref: 'img:1', id: 'sha256:1', e2e: 'adw-e2e:abc' });
});

test('base "." runs on a snapshot of the working tree: HEAD is the base commit, the tree is in the fingerprint', async () => {
  const root = project();
  try {
    const s = stubs(root, {
      snapshotWorkingTree: (r) => { s.seen.snapshot = r; return { head: 'head1', commit: 'snap1', worktree: 'tree1' }; },
      createSandbox: (a) => { s.seen.sandbox = a; return stubs(root).deps.createSandbox(a); },
    });
    assert.equal(await runE2e(opts(root, { baseCommit: '.' }), s.deps), 0);
    assert.equal(s.seen.snapshot, root);
    assert.equal(s.seen.sandbox.baseCommit, 'snap1');
    assert.equal(s.exec.some((c) => c.argv.includes('rev-parse') && c.argv.some((a) => a.endsWith('^{commit}'))), false);
    assert.equal(runJson(root).fingerprint.baseCommit, 'head1');
    assert.equal(runJson(root).fingerprint.worktree, 'tree1');
    assert.match(s.out.join('\n'), /working tree: uncommitted changes on top of head1/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the sandbox is created for the agent harness of the run', async () => {
  const root = project();
  try {
    const s = stubs(root, { createSandbox: (a) => { s.seen.sandbox = a; return stubs(root).deps.createSandbox(a); } });
    s.deps.env = { ...s.deps.env, OPENAI_API_KEY: 'sk-x' };
    assert.equal(await runE2e(opts(root, { harness: 'codex' }), s.deps), 0);
    assert.equal(s.seen.sandbox.agentHarness, 'codex');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('base ".": a clean working tree is HEAD, without a worktree key; a failed snapshot is a preflight problem', async () => {
  const root = project();
  try {
    const s = stubs(root, { snapshotWorkingTree: () => ({ head: 'head1', commit: 'head1', worktree: null }) });
    assert.equal(await runE2e(opts(root, { baseCommit: '.' }), s.deps), 0);
    assert.equal(runJson(root).fingerprint.baseCommit, 'head1');
    assert.equal('worktree' in runJson(root).fingerprint, false);

    const f = stubs(root, { snapshotWorkingTree: () => { throw new Error('no HEAD'); } });
    assert.equal(await runE2e(opts(root, { baseCommit: '.' }), f.deps), 1);
    assert.match(f.out.join('\n'), /preflight: cannot snapshot the working tree: no HEAD/);
    assert.deepEqual(f.calls, []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('readOnly judge calls and calls with mounts use docker run of the layer image', async () => {
  const root = project({ answerer: { harness: 'codex' } });
  try {
    mkdirSync(path.join(root, 'home/.codex'), { recursive: true });
    writeFileSync(path.join(root, 'home/.codex/auth.json'), '{"tokens":{"refresh_token":"r"}}');
    const s = stubs(root);
    assert.equal(await runE2e(opts(root), s.deps), 0);
    const auth = `${path.join(root, 'home/.codex/auth.json')}:/home/dev/.codex/auth.json:ro`;
    const answerer = s.seen.decide.buildArgs({ name: 'a', checkout: '/c', readOnly: true, argv: ['codex', 'exec'], env: { K: 'v' } });
    assert.deepEqual(answerer.slice(0, 5), ['run', '--rm', '-i', '--name', 'a']);
    assert.deepEqual(answerer.slice(-3), ['adw-e2e:abc', 'codex', 'exec']);
    assert.ok(answerer.includes('/c:/workspace:ro') && answerer.includes(auth) && answerer.includes('K=v'));
    assert.equal(answerer[answerer.indexOf('CLAUDE_CODE_OAUTH_TOKEN') - 1], '-e');
    const mounted = s.seen.postVerify.buildArgs({ name: 'r', checkout: '/c', mounts: ['/d:/diff:ro'], argv: ['x'] });
    assert.equal(mounted[0], 'run');
    assert.equal(mounted.at(-2), 'adw-e2e:abc');
    assert.ok(mounted.includes('/c:/workspace') && mounted.includes('/d:/diff:ro'));
    assert.equal(ups(s.exec).length, 0, 'no dev container for them');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the verifier execs into a dev container on its own checkout, removed right after postVerify', async () => {
  const root = project({ testCommand: 'npm test' });
  try {
    const s = stubs(root);
    const verify = path.join(root, 'pv', 'verify');
    s.deps.postVerify = (a) => {
      s.seen.verifierArgv = a.buildArgs({ name: 'v', checkout: verify, argv: ['claude', '-p'], env: { K: 'v' } });
      a.buildArgs({ name: 'v2', checkout: verify, argv: ['true'] });
      s.seen.removedInPostVerify = removed(s.exec);
      return { acceptanceCriteria: { AC1: 'pass' }, acceptanceEvidence: { AC1: 'seen' }, acceptance: 1, verifierError: null,
        review: { scope: 5 }, reviewReasons: {}, reviewError: null };
    };
    assert.equal(await runE2e(opts(root), s.deps), 0);
    // cid-1 is the own tests' container on the work tree, cid-2 the verifier's on its checkout.
    const [tests, verifier] = ups(s.exec);
    assert.equal(flag(tests.argv, '--workspace-folder'), s.seen.session.work);
    assert.equal(flag(verifier.argv, '--workspace-folder'), verify);
    assert.equal(flag(verifier.argv, '--id-label'), `adw.e2e.trial=${composeProject(root, '7-2026-10-19T1000Z-1-judge-2')}`);
    assert.equal(ups(s.exec).length, 2, 'one dev container per checkout');
    assert.deepEqual(s.seen.verifierArgv, ['exec', '-i', '-u', 'dev', '-w', '/workspace', '-e', 'CLAUDE_CODE_OAUTH_TOKEN', '-e', 'K=v', 'cid-2', 'claude', '-p']);
    assert.deepEqual(s.seen.removedInPostVerify, []);
    // Removed right after postVerify, before the own tests' container at the end of the trial.
    assert.deepEqual(removed(s.exec), ['cid-2', 'cid-1']);
    assert.ok(imagesRemoved(s.exec).includes(uidImageName(verify)));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the verifier\'s dev container goes also when postVerify throws', async () => {
  const root = project();
  try {
    const s = stubs(root);
    s.deps.postVerify = (a) => {
      a.buildArgs({ name: 'v', checkout: path.join(root, 'pv', 'verify'), argv: ['x'] });
      throw new Error('checkout exploded');
    };
    assert.equal(await runE2e(opts(root), s.deps), 1);
    assert.deepEqual(removed(s.exec), ['cid-1']);
    assert.match(s.out.join('\n'), /checkout exploded/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a failed up of a judge container is still torn down (by id label and checkout)', async () => {
  const root = project();
  try {
    const s = stubs(root);
    const exec = s.deps.exec;
    const verify = path.join(root, 'pv', 'verify');
    s.deps.exec = (cmd, args, o) => (cmd === 'npx' && args.includes('up') ? (s.exec.push({ argv: [cmd, ...args] }), { status: 1, stdout: '', stderr: 'boom' }) : exec(cmd, args, o));
    s.deps.postVerify = (a) => {
      assert.throws(() => a.buildArgs({ name: 'v', checkout: verify, argv: ['x'] }), /devcontainer up failed/);
      return { acceptanceCriteria: { AC1: null }, acceptanceEvidence: null, acceptance: null, verifierError: null, review: { scope: 5 }, reviewReasons: {}, reviewError: null };
    };
    await runE2e(opts(root), s.deps);
    const p = composeProject(root, '7-2026-10-19T1000Z-1-judge-1');
    assert.ok(s.exec.some((c) => c.argv[1] === 'ps' && c.argv.includes(`label=adw.e2e.trial=${p}`)));
    assert.ok(downs(s.exec).includes(p));
    assert.ok(imagesRemoved(s.exec).includes(uidImageName(verify)));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('judge dev containers get the login files by stdin, never as mounts', async () => {
  const root = project({ verifier: { harness: 'codex' } });
  try {
    const login = '{"tokens":{"refresh_token":"r-secret"}}';
    mkdirSync(path.join(root, 'home/.codex'), { recursive: true });
    writeFileSync(path.join(root, 'home/.codex/auth.json'), login);
    const s = stubs(root);
    const verify = path.join(root, 'pv', 'verify');
    s.deps.postVerify = (a) => {
      s.seen.verifierArgv = a.buildArgs({ name: 'v', checkout: verify, argv: ['codex', 'exec'] });
      return { acceptanceCriteria: { AC1: 'pass' }, acceptanceEvidence: { AC1: 'seen' }, acceptance: 1, verifierError: null,
        review: { scope: 5 }, reviewReasons: {}, reviewError: null };
    };
    assert.equal(await runE2e(opts(root), s.deps), 0);
    const write = s.exec.find((c) => c.input !== undefined);
    assert.deepEqual(write.argv.slice(0, 6), ['docker', 'exec', '-i', '-u', 'dev', 'cid-1']);
    assert.equal(write.argv.at(-1), '/home/dev/.codex/auth.json');
    assert.equal(String(write.input), login);
    const [up] = ups(s.exec);
    const config = readFileSync(flag(up.argv, '--override-config'), 'utf8');
    for (const text of [up.argv.join(' '), config, s.seen.verifierArgv.join(' ')]) {
      assert.doesNotMatch(text, /auth\.json|r-secret/);
    }
    // Only the judge's checkout is mounted (at the workspace), nothing with a login.
    assert.deepEqual(JSON.parse(config).mounts.map((m) => m.replace(/^source=.*,target=/, 'target=')), ['target=/workspace,type=bind']);
    assert.equal(s.seen.verifierArgv.includes('-v'), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('agent and judge containers get different compose projects and id labels', async () => {
  const root = project({ testCommand: 'npm test' });
  try {
    const devcontainer = { config: { dockerComposeFile: 'compose.yml', service: 'dev', workspaceFolder: '/workspace' }, file: path.join(root, DEVCONTAINER_FILE),
      dir: path.join(root, '.devcontainer'), composeMode: true, services: ['dev', 'db'] };
    const s = stubs(root);
    const exec = s.deps.exec;
    s.deps.exec = (cmd, args, o = {}) => {
      if (args.includes('command -v claude')) return { status: 0, stdout: '/usr/bin/claude\n', stderr: '' };
      return exec(cmd, args, o);
    };
    s.deps.ensureE2eImage = (a) => ({ image: 'img:1', imageId: 'sha256:1', tag: 'adw-e2e:abc', devcontainer, mountPoints: [] });
    // The real session: its `up` goes through the same exec as the judge's.
    s.deps.startSession = (a) => { s.seen.session = a; return startSession(a); };
    assert.equal(await runE2e(opts(root), s.deps), 0, s.out.join('\n'));
    const [agent, judge] = ups(s.exec);
    const work = s.seen.session.work;
    assert.equal(flag(agent.argv, '--workspace-folder'), work);
    assert.equal(flag(judge.argv, '--workspace-folder'), work);
    const projects = [agent.env.COMPOSE_PROJECT_NAME, judge.env.COMPOSE_PROJECT_NAME];
    assert.deepEqual(projects, [composeProject(root, '7-2026-10-19T1000Z-1'), composeProject(root, '7-2026-10-19T1000Z-1-judge-1')]);
    assert.deepEqual([agent, judge].map((u) => flag(u.argv, '--id-label')), projects.map((p) => `adw.e2e.trial=${p}`));
    // Each has its own override config and compose file.
    assert.notEqual(flag(agent.argv, '--override-config'), flag(judge.argv, '--override-config'));
    assert.deepEqual(downs(s.exec), projects);
    // And its own CLI folder (resolved containerEnv in compose mode), removed with it.
    for (const u of [agent, judge]) {
      assert.equal(flag(u.argv, '--user-data-folder'), cliDataFolder(path.dirname(flag(u.argv, '--override-config'))));
      assert.equal(existsSync(flag(u.argv, '--user-data-folder')), false);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('Ctrl-C during the up of the agent\'s dev container stops the run: exit 130, no run.json, the container goes', async () => {
  const root = project();
  try {
    const s = stubs(root);
    const exec = s.deps.exec;
    s.deps.exec = (cmd, args, o) => (cmd === 'npx' && args.includes('up') ? (s.exec.push({ argv: [cmd, ...args] }), { status: 130, stdout: '', stderr: '' }) : exec(cmd, args, o));
    s.deps.startSession = (a) => { s.seen.session = a; return startSession(a); };
    assert.equal(await runE2e(opts(root), s.deps), 130);
    assert.equal(existsSync(path.join(root, '.adw/e2e/7/runs/2026-10-19T1000Z/claude-code/run.json')), false);
    assert.ok(downs(s.exec).includes(composeProject(root, '7-2026-10-19T1000Z-1')));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('runE2e resolves the root from git toplevel', async () => {
  const root = project(); const sub = path.join(root, 'sub'); mkdirSync(sub);
  const { deps, calls, exec, out } = stubs(root, { cwd: sub });
  const base = deps.exec;
  deps.exec = (cmd, args, o) => (cmd === 'git' && args.includes('--show-toplevel') ? { status: 0, stdout: `${root}\n`, stderr: '' } : base(cmd, args, o));
  assert.equal(await runE2e(opts(root, { root: null }), deps), 0, out.join('\n'));
  assert.ok(calls.includes('sandbox'));
  assert.ok(exec.some((c) => c.argv.includes('rev-parse') && c.argv.includes(root)));
});

test('runE2e falls back to cwd when git finds no toplevel', async () => {
  const root = project();
  const { deps, calls, out } = stubs(root, { cwd: root });
  const base = deps.exec;
  deps.exec = (cmd, args, o) => (cmd === 'git' && args.includes('--show-toplevel') ? { status: 128, stdout: '', stderr: 'not a git repo' } : base(cmd, args, o));
  assert.equal(await runE2e(opts(root, { root: null }), deps), 0, out.join('\n'));
  assert.ok(calls.includes('sandbox'));
});

test('preflight reads .adw/.env', async () => {
  const root = project();
  writeFileSync(path.join(root, ENV_FILE), 'CLAUDE_CODE_OAUTH_TOKEN=file-tok\n');
  const { deps, out, seen } = stubs(root, { env: { PATH: process.env.PATH } });
  assert.equal(await runE2e(opts(root), deps), 0, out.join('\n'));
  assert.ok(!out.some((l) => l.includes('✗ preflight')), out.join('\n'));
  seen.decide.onStdout('{"leak":"file-tok"}\n');
  assert.ok(!readFileSync(path.join(root, '.adw/e2e/7/runs/2026-10-19T1000Z/claude-code/claude-code-1/answerer.jsonl'), 'utf8').includes('file-tok'));
});

test('e2e.env value from .adw/.env passes preflight', async () => {
  const root = project({ env: ['AZ_KEY'] });
  writeFileSync(path.join(root, ENV_FILE), 'AZ_KEY=x\n');
  const { deps, out } = stubs(root);
  await runE2e(opts(root), deps);
  assert.ok(!out.some((l) => l.includes('e2e.env: AZ_KEY is not set')), out.join('\n'));
});

test('language: an English ticket gets the English opening and fingerprint; e2e.language overrides the detection', async () => {
  for (const [e2e, opening, lang] of [[{}, 'Use the adw skill for ticket 7.', 'en'], [{ language: 'de' }, 'Nutze den adw Skill für Ticket 7.', 'de']]) {
    const root = project(e2e);
    try {
      writeFileSync(path.join(root, 'issue.md'), '# Due dates\n\nTodos get a due date that is shown with the list.\n');
      const s = stubs(root);
      await runE2e(opts(root), s.deps);
      assert.equal(s.seen.conversation.opening, opening);
      assert.equal(runJson(root).fingerprint.language, lang);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});
