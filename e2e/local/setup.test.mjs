import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { COMPOSE_FILES, DEVCONTAINER_FILE, ENV_FILE, PROJECT_FILE } from '../../agent-src/lib/constants.mjs';
import { createScriptedPrompter } from '../../agent-src/lib/onboard.mjs';
import { cleanupSetup, copyProjectLogins, detectTestCommand, e2eChanges, makePrompter, newSetupState, runSetup, renderE2eSection, stepContainerFiles, stepE2eSection, stepEnvValues, stepInterview, stepLogins, stepProjectConfig, stepTicket } from './setup.mjs';
import { OPENCODE_LOGIN, VIBE_OIDC_HINT } from './session.mjs';
import { devcontainerCli } from './devcontainer.mjs';
import { readLocalState, readTicket, ticketDir, writeLocalState, writeTicket } from './store.mjs';
import { spawnSync } from 'node:child_process';

const putProject = (root, text) => { mkdirSync(path.join(root, '.adw'), { recursive: true }); writeFileSync(path.join(root, PROJECT_FILE), text); };

const tmp = () => mkdtempSync(path.join(tmpdir(), 'adw-setup-'));
const noop = { log() {}, error() {} };

test('stepProjectConfig: runs the init interview on yes, not without an answer', async () => {
  const root = tmp();
  const calls = [];
  const d = { ...noop, cmdInit: async (r, o) => { calls.push([r, o]); return 0; } };
  const prompter = createScriptedPrompter({ setup: { init: 'y' } });
  await stepProjectConfig({ root, opts: {}, d, prompter, state: {} });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], root);
  assert.equal(calls[0][1].prompter, prompter);
  await stepProjectConfig({ root, opts: {}, d, prompter: createScriptedPrompter({}), state: {} });
  assert.equal(calls.length, 1);
  rmSync(root, { recursive: true });
});

test('stepProjectConfig: nothing to do with an .adw/project.json or without a prompter', async () => {
  const root = tmp();
  const d = { ...noop, cmdInit: async () => { throw new Error('no'); } };
  await stepProjectConfig({ root, opts: {}, d, prompter: null, state: {} });
  putProject(root, '{}');
  await stepProjectConfig({ root, opts: {}, d, prompter: createScriptedPrompter({ setup: { init: 'y' } }), state: {} });
  rmSync(root, { recursive: true });
});

test("stepContainerFiles: offers init's container questions when devcontainer.json is missing", async () => {
  const root = tmp();
  putProject(root, JSON.stringify({ ticketing: { backend: 'file' } }));
  const prompter = createScriptedPrompter({ setup: { container: 'y' }, container: { enabled: 'y', stack: 'node' } });
  await stepContainerFiles({ root, opts: {}, d: noop, prompter, state: {} });
  assert.ok(existsSync(path.join(root, DEVCONTAINER_FILE)));
  assert.match(readFileSync(path.join(root, '.gitignore'), 'utf8'), /\.adw\/\.env/);
  rmSync(root, { recursive: true });
});

test('stepContainerFiles: waits for the container setup, so its failure rejects and runSetup cleans up', async () => {
  const root = tmp();
  putProject(root, JSON.stringify({ ticketing: { backend: 'file' } }));
  writeFileSync(path.join(root, '.devcontainer'), 'not a directory');
  const answers = { setup: { container: 'y' }, container: { enabled: 'y', stack: 'node' } };
  await assert.rejects(stepContainerFiles({ root, opts: {}, d: noop, prompter: createScriptedPrompter(answers), state: {} }));
  const fallbackHome = path.join(root, 'fallback-home');
  mkdirSync(fallbackHome);
  const prompter = { ...createScriptedPrompter(answers), closeReal() {} };
  await assert.rejects(runSetup({ root, opts: { ticket: 1 }, d: noop, prompter, state: { ...newSetupState(), fallbackHome } }));
  assert.equal(existsSync(fallbackHome), false);
  rmSync(root, { recursive: true });
});

test('stepContainerFiles: no question when devcontainer.json exists; no write without an answer', async () => {
  const root = tmp();
  const asked = [];
  const prompter = { ...createScriptedPrompter({}), ask: async (q) => { asked.push(q); return 'y'; } };
  mkdirSync(path.join(root, '.devcontainer'), { recursive: true });
  writeFileSync(path.join(root, DEVCONTAINER_FILE), '{}\n');
  await stepContainerFiles({ root, opts: {}, d: noop, prompter, state: {} });
  assert.deepEqual(asked, []);
  rmSync(path.join(root, DEVCONTAINER_FILE));
  await stepContainerFiles({ root, opts: {}, d: noop, prompter: createScriptedPrompter({}), state: {} });
  assert.equal(existsSync(path.join(root, DEVCONTAINER_FILE)), false);
  rmSync(root, { recursive: true });
});

test('stepContainerFiles: an old compose setup fails with the upgrade message', async () => {
  const root = tmp();
  putProject(root, JSON.stringify({ ticketing: { backend: 'file' } }));
  writeFileSync(path.join(root, COMPOSE_FILES.base), 'services: {}\n');
  const asked = [];
  const prompter = { ...createScriptedPrompter({}), ask: async (q) => { asked.push(q); return 'y'; } };
  await assert.rejects(stepContainerFiles({ root, opts: {}, d: noop, prompter, state: {} }),
    { message: "Old compose setup found (.adw/compose.yml). Run adw's `upgrade` command to move it to a Dev Container." });
  assert.deepEqual(asked, []);
  assert.equal(existsSync(path.join(root, DEVCONTAINER_FILE)), false);
  rmSync(root, { recursive: true });
});

test('makePrompter: null without interactivity, scripted for --answers, close is a no-op', () => {
  const tty = { stdin: true, stdout: true };
  const no = { stdin: false, stdout: false };
  assert.equal(makePrompter({ noInput: true, answers: null }, { isTTY: tty }), null);
  assert.equal(makePrompter({ noInput: true, answers: 'a.json' }, { isTTY: tty }), null);
  assert.equal(makePrompter({ noInput: false, answers: null }, { isTTY: no }), null);
  const root = tmp();
  const file = path.join(root, 'a.json');
  writeFileSync(file, JSON.stringify({ setup: { init: 'y' } }));
  const p = makePrompter({ noInput: false, answers: file }, { isTTY: no });
  assert.equal(p.scripted, true);
  p.close();
  rmSync(root, { recursive: true });
});

test('runSetup: without a prompter returns the empty state; closes a real prompter', async () => {
  const root = tmp();
  writeTicket(ticketDir(root, 7), { title: 'X', body: 'Y' });
  const empty = await runSetup({ root, opts: { ticket: 7 }, d: noop, prompter: null });
  assert.deepEqual({ ...empty, config: null, creds: null }, { envAdditions: {}, ticketText: null, config: null, creds: null, fallbackHome: null });
  let closed = 0;
  const prompter = { ...createScriptedPrompter({}), close: () => {}, closeReal: () => { closed++; } };
  await runSetup({ root, opts: { ticket: 7 }, d: noop, prompter });
  assert.equal(closed, 1);
  rmSync(root, { recursive: true });
});

const ghProject = (root, backend = 'github') => putProject(root,
  JSON.stringify({ ticketing: { backend }, repository: { slug: 'o/r' } }));
const hostFails = ({ exec }) => { if (!exec) throw new Error('ticket import (github) failed: gh issue view'); return JSON.parse(exec('gh', ['issue', 'view', '7'])); };
const ticketOpts = { ticket: 7, ticketFile: null };

// A fake exec for the project's own dev container: `up` succeeds (container c1, user dev), `docker exec` answers `onExec(argv)`.
const UP_OK = '{"outcome":"success","containerId":"c1","remoteUser":"dev","remoteWorkspaceFolder":"/workspace"}';
const projectContainer = (onExec, calls = []) => (cmd, args, o = {}) => {
  calls.push([cmd, args, o]);
  if (cmd === 'npx' && args.includes('up')) return { status: 0, stdout: `${UP_OK}\n` };
  if (cmd === 'docker' && args[0] === 'exec') return onExec(args.slice(args.indexOf('c1') + 1), o);
  return { status: 0, stdout: '' };
};
const isUp = (root) => ([cmd, args]) => cmd === devcontainerCli().command && args.join(' ') === [...devcontainerCli().prefix, 'up', '--workspace-folder', root].join(' ');

test('the ticket import falls back to the CLI inside the project dev container', async () => {
  const root = tmp();
  ghProject(root);
  const calls = [];
  const d = { ...noop, importTicket: hostFails, env: {}, uid: 1, gid: 1, exec: projectContainer(() => ({ status: 0, stdout: '{"title":"T","body":"B"}' }), calls) };
  const state = { envAdditions: {}, ticketText: null };
  const events = [];
  const prompter = { ...createScriptedPrompter({}), suspend: () => events.push('suspend'), resume: () => events.push('resume') };
  await stepTicket({ root, opts: ticketOpts, d, prompter, state });
  assert.deepEqual(events, ['suspend', 'resume']);
  assert.equal(readFileSync(path.join(ticketDir(root, 7), 'ticket.md'), 'utf8'), '# T\n\nB\n');
  assert.deepEqual(state.ticketText, { title: 'T', body: 'B' });
  // `up` on the project's own config (the container ./adw.sh starts), then the CLI as its remote user: the login is the container's own.
  assert.ok(isUp(root)(calls[0]), JSON.stringify(calls[0]));
  assert.deepEqual(calls[1].slice(0, 2), ['docker', ['exec', '-u', 'dev', '-w', '/workspace', 'c1', 'gh', 'issue', 'view', '7']]);
  assert.equal(calls.length, 2);
  rmSync(root, { recursive: true });
});

test('stepTicket: both imports fail, the editor fallback writes the ticket', async () => {
  const root = tmp();
  ghProject(root);
  const d = { ...noop, importTicket: hostFails, env: {}, uid: 1, gid: 1, exec: () => ({ status: 1, stdout: '', stderr: 'no' }),
    editor: (file) => writeFileSync(file, '# Real\n\nbody') };
  const state = { envAdditions: {}, ticketText: null };
  await stepTicket({ root, opts: ticketOpts, d, prompter: createScriptedPrompter({ setup: { ticketEditor: 'y' } }), state });
  assert.deepEqual(state.ticketText, { title: 'Real', body: 'body' });
  rmSync(root, { recursive: true });
});

test('stepTicket: both fail without a prompter or on decline, ticket.md is removed and the host error thrown', async () => {
  const root = tmp();
  ghProject(root);
  const d = { ...noop, importTicket: hostFails, env: {}, uid: 1, gid: 1, exec: () => ({ status: 1, stdout: '', stderr: 'no' }), editor: () => {} };
  const state = { envAdditions: {}, ticketText: null };
  await assert.rejects(stepTicket({ root, opts: ticketOpts, d, prompter: null, state }), /ticket import \(github\) failed/);
  assert.equal(existsSync(path.join(ticketDir(root, 7), 'ticket.md')), false);
  await assert.rejects(stepTicket({ root, opts: ticketOpts, d, prompter: createScriptedPrompter({}), state }), /ticket import \(github\) failed/);
  assert.equal(existsSync(path.join(ticketDir(root, 7), 'ticket.md')), false);
  rmSync(root, { recursive: true });
});

test('stepTicket: without a prompter the dev container is not tried', async () => {
  const root = tmp();
  ghProject(root);
  const d = { ...noop, importTicket: hostFails, env: {}, exec: () => { throw new Error('container tried'); } };
  await assert.rejects(stepTicket({ root, opts: ticketOpts, d, prompter: null, state: {} }), /ticket import \(github\) failed/);
  rmSync(root, { recursive: true });
});

test('stepTicket: Ctrl-C in the dev container import is an interrupt', async () => {
  const root = tmp();
  ghProject(root);
  // In `up` (the image build of a first start) and in the CLI itself.
  for (const exec of [() => ({ status: 130, stdout: '', stderr: '' }), projectContainer(() => ({ status: 130, stdout: '' })),
    projectContainer(() => ({ status: null, signal: 'SIGINT', stdout: '' }))]) {
    const d = { ...noop, importTicket: hostFails, env: {}, exec };
    await assert.rejects(stepTicket({ root, opts: ticketOpts, d, prompter: createScriptedPrompter({}), state: {} }), (e) => e.interrupted === true);
  }
  rmSync(root, { recursive: true });
});

// Both imports fail; `editor` stands in for $EDITOR on ticket.md.
const editorRun = (root, editor) => {
  ghProject(root);
  const d = { ...noop, importTicket: hostFails, env: {}, exec: () => ({ status: 1, stdout: '', stderr: 'no' }), editor };
  const state = { envAdditions: {}, ticketText: null };
  return { state, run: () => stepTicket({ root, opts: ticketOpts, d, prompter: createScriptedPrompter({ setup: { ticketEditor: 'y' } }), state }) };
};

test('stepTicket: the editor text is read leniently and rewritten as a ticket', async () => {
  const root = tmp();
  const { state, run } = editorRun(root, (file) => writeFileSync(file, 'note\n# Title  \nbody line\n\n'));
  await run();
  assert.deepEqual(state.ticketText, { title: 'Title', body: 'body line' });
  assert.equal(readFileSync(path.join(ticketDir(root, 7), 'ticket.md'), 'utf8'), '# Title\n\nbody line\n');
  rmSync(root, { recursive: true });
});

test('stepTicket: a kept placeholder, an empty title or a failing editor abort once with the host error', async () => {
  for (const editor of [() => {}, (file) => writeFileSync(file, '# \nbody'), () => { throw new Error('editor exited with 1'); }]) {
    const root = tmp();
    let calls = 0;
    const { run } = editorRun(root, (file) => { calls++; return editor(file); });
    await assert.rejects(run(), /ticket import \(github\) failed/);
    assert.equal(calls, 1);
    assert.equal(existsSync(path.join(ticketDir(root, 7), 'ticket.md')), false);
    rmSync(root, { recursive: true });
  }
});

test('stepTicket: the file backend never tries the container; an existing ticket is left alone', async () => {
  const root = tmp();
  ghProject(root, 'file');
  const d = { ...noop, importTicket: () => { throw new Error('ticket import (file) failed: none'); }, env: {}, uid: 1, gid: 1,
    exec: () => { throw new Error('container tried'); } };
  await assert.rejects(stepTicket({ root, opts: ticketOpts, d, prompter: null, state: {} }), /ticket import \(file\) failed/);
  const dir = ticketDir(root, 7);
  writeTicket(dir, { title: 'X', body: 'Y' });
  const state = { ticketText: null };
  await stepTicket({ root, opts: ticketOpts, d, prompter: null, state });
  assert.equal(state.ticketText, null);
  assert.equal(readTicket(dir).title, 'X');
  rmSync(root, { recursive: true });
});

test('detectTestCommand: npm, dotnet, make, else null', () => {
  const root = tmp();
  assert.equal(detectTestCommand(root), null);
  writeFileSync(path.join(root, 'package.json'), '{"scripts":{"build":"x"}}');
  assert.equal(detectTestCommand(root), null);
  writeFileSync(path.join(root, 'Makefile'), 'build:\n\tx\ntest:\n\ty\n');
  assert.equal(detectTestCommand(root), 'make test');
  writeFileSync(path.join(root, 'App.csproj'), '<Project/>');
  assert.equal(detectTestCommand(root), 'dotnet test');
  writeFileSync(path.join(root, 'package.json'), '{"scripts":{"test":"x"}}');
  assert.equal(detectTestCommand(root), 'npm test');
  rmSync(root, { recursive: true });
});

test('e2eChanges: keeps current keys, sets answers, drops default-valued ones', () => {
  const out = e2eChanges({ maxTurns: 10, agent: { model: 'old' } },
    { agent: { harness: 'codex', model: '' }, testCommand: 'npm test', language: 'en', verifier: { model: '' }, env: [] });
  assert.deepEqual(out, { maxTurns: 10, agent: { harness: 'codex' }, testCommand: 'npm test', language: 'en' });
});

const interviewProject = (root, extra = {}) => {
  const project = { project: { name: 'p' }, ticketing: { backend: 'file' }, ...extra };
  putProject(root, JSON.stringify(project, null, 2) + '\n');
  return project;
};
const interviewD = { ...noop, home: '/nonexistent-home', env: {}, log() {} };
const run = (root, opts, answers, state = { envAdditions: {}, ticketText: { title: 'The ticket', body: 'it is for the team' } }) =>
  stepInterview({ root, opts, d: interviewD, prompter: createScriptedPrompter(answers), state });
const readProject = (root) => JSON.parse(readFileSync(path.join(root, PROJECT_FILE), 'utf8'));

test('stepInterview: confirmed answers are written as the e2e block, nothing else changes', async () => {
  const root = tmp();
  const project = interviewProject(root);
  await run(root, {}, { e2e: { agent: { harness: 'codex' }, testCommand: 'npm test', language: 'en' }, setup: { writeE2e: 'y' } });
  assert.deepEqual(readProject(root), { ...project, e2e: { agent: { harness: 'codex' }, testCommand: 'npm test', language: 'en' } });
  assert.match(readFileSync(path.join(root, PROJECT_FILE), 'utf8'), /\n$/);
  rmSync(root, { recursive: true });
});

test('stepInterview: no confirmation, no write', async () => {
  const root = tmp();
  const project = interviewProject(root);
  await run(root, {}, { e2e: { agent: { harness: 'codex' }, testCommand: 'npm test', language: 'en' } });
  assert.deepEqual(readProject(root), project);
  rmSync(root, { recursive: true });
});

test('stepInterview: an existing e2e key skips the questions unless --reconfigure', async () => {
  const root = tmp();
  const project = interviewProject(root, { e2e: { maxTurns: 10 } });
  const prompter = { ...createScriptedPrompter({}), ask: async () => { throw new Error('asked'); }, askChoice: async () => { throw new Error('asked'); } };
  await stepInterview({ root, opts: {}, d: interviewD, prompter, state: { envAdditions: {}, ticketText: null } });
  assert.deepEqual(readProject(root), project);
  await run(root, { reconfigure: true }, { setup: { writeE2e: 'y' }, e2e: { agent: { harness: 'codex' } } });
  assert.deepEqual(readProject(root).e2e, { maxTurns: 10, agent: { harness: 'codex' }, language: 'en' });
  rmSync(root, { recursive: true });
});

test('stepInterview: --reconfigure defaults the harness to the current one', async () => {
  const root = tmp();
  interviewProject(root, { e2e: { agent: { harness: 'opencode' }, maxTurns: 10 } });
  await run(root, { reconfigure: true }, { setup: { writeE2e: 'y' } });
  assert.equal(readProject(root).e2e.agent.harness, 'opencode');
  assert.equal(readProject(root).e2e.maxTurns, 10);
  rmSync(root, { recursive: true });
});

test('stepInterview: the judge model goes to verifier and review; the harness default is opts.harness', async () => {
  const root = tmp();
  interviewProject(root);
  await run(root, { harness: 'codex' }, { e2e: { judgeModel: 'm' }, setup: { writeE2e: 'y' } });
  const e2e = readProject(root).e2e;
  assert.equal(e2e.verifier.model, 'm');
  assert.equal(e2e.review.model, 'm');
  assert.equal(e2e.agent.harness, 'codex');
  rmSync(root, { recursive: true });
});

test('stepInterview: env and secretEnv are asked for opencode; secretEnv defaults to all names', async () => {
  const root = tmp();
  interviewProject(root);
  await run(root, {}, { e2e: { agent: { harness: 'opencode' }, env: 'A_KEY, B_URL' }, setup: { writeE2e: 'y' } });
  assert.deepEqual(readProject(root).e2e.env, ['A_KEY', 'B_URL']);
  assert.deepEqual(readProject(root).e2e.secretEnv, ['A_KEY', 'B_URL']);
  rmSync(root, { recursive: true });
});

test('stepInterview: language is detected from the ticket; the only harness with a login is the default', async () => {
  const root = tmp();
  interviewProject(root);
  const state = { envAdditions: { OPENAI_API_KEY: 'k' }, ticketText: { title: 'Das ist der Titel', body: 'und nicht mit dem Rest für die Welt' } };
  await run(root, {}, { setup: { writeE2e: 'y' } }, state);
  assert.deepEqual(readProject(root).e2e, { agent: { harness: 'codex' }, language: 'de' });
  rmSync(root, { recursive: true });
});

test('stepInterview: vibe is offered for the agent under test', async () => {
  const root = tmp();
  interviewProject(root, { harnesses: ['vibe', 'codex'] });
  let choices;
  const prompter = createScriptedPrompter({ e2e: { agent: { harness: 'vibe' }, language: 'en' }, setup: { writeE2e: 'y' } });
  const askChoice = prompter.askChoice;
  prompter.askChoice = (q, key, opts, def) => { if (key === 'e2e.agent.harness') choices = opts; return askChoice(q, key, opts, def); };
  await stepInterview({ root, opts: {}, d: interviewD, prompter, state: { envAdditions: {}, ticketText: null } });
  assert.deepEqual(choices, ['claude-code', 'codex', 'opencode', 'vibe']);
  assert.deepEqual(readProject(root).e2e, { agent: { harness: 'vibe' }, language: 'en' });
  rmSync(root, { recursive: true });
});

test('stepInterview: the provider env question follows the role harnesses a vibe agent falls back to', async () => {
  const root = tmp();
  interviewProject(root, { harnesses: ['vibe', 'opencode'] });
  await run(root, {}, { e2e: { agent: { harness: 'vibe' }, env: 'A_KEY' }, setup: { writeE2e: 'y' } });
  assert.deepEqual(readProject(root).e2e.env, ['A_KEY']);
  rmSync(root, { recursive: true });
});

test('stepInterview: without a prompter nothing happens', async () => {
  const root = tmp();
  const project = interviewProject(root);
  await stepInterview({ root, opts: {}, d: interviewD, prompter: null, state: { envAdditions: {}, ticketText: null } });
  assert.deepEqual(readProject(root), project);
  rmSync(root, { recursive: true });
});

// stepLogins: a project whose only harness is `harness`; `exec` records every call and answers like the project's own
// dev container (`up` → container c1 of user dev; the reads by their argv).
const EXPORT = '[{"id":"c","integrationID":"x","label":"API key","active":true,"value":{"type":"key","key":"k"}}]';
const CODEX_LOGIN = '{"tokens":{"refresh_token":"r"}}';
const READ_CODEX = ['sh', '-c', 'cat "$HOME/.codex/auth.json"'];
const EXPORT_OPENCODE = ['sh', '-c', 'cd /tmp && opencode --standalone auth export'];

function loginsFixture(harness, { setupExit = 0, catStatus = 0, catSignal = null, cat = CODEX_LOGIN, envFile = null, exportOut = EXPORT, exportStatus = 0, up = `${UP_OK}\n`,
  container = true } = {}) {
  const root = tmp();
  const home = tmp();
  putProject(root, JSON.stringify({ ticketing: { backend: 'file' }, e2e: { agent: { harness }, answerer: { harness }, verifier: { harness }, review: { harness } } }));
  if (envFile) writeFileSync(path.join(root, ENV_FILE), envFile);
  const calls = [];
  const out = [];
  const exec = (cmd, args, o = {}) => {
    calls.push([cmd, args, o]);
    if (cmd === 'npx') return { status: up.includes('success') ? 0 : 1, stdout: up };
    if (args[0] === 'ps') return { status: 0, stdout: container ? 'own\n' : '' };
    const argv = args.slice(args.indexOf('c1') + 1).join(' ');
    if (argv === 'claude setup-token') return { status: setupExit };
    if (argv === EXPORT_OPENCODE.join(' ')) return { status: exportStatus, stdout: exportOut };
    if (argv === READ_CODEX.join(' ')) return { status: catStatus, signal: catSignal, stdout: cat };
    return { status: 0, stdout: '' };
  };
  const d = { log: (s) => out.push(String(s)), error() {}, env: {}, home, exec };
  return { root, home, calls, out, d, state: { envAdditions: {}, ticketText: null },
    execs: () => calls.filter(([cmd, a]) => cmd === 'docker' && a[0] === 'exec').map(([, a, o]) => ({ argv: a.slice(a.indexOf('c1') + 1), args: a, opts: o })),
    clean: () => { rmSync(root, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }); } };
}
const runLogins = async (f, answers, prompter = createScriptedPrompter(answers)) => {
  await stepLogins({ root: f.root, opts: {}, d: f.d, prompter, state: f.state });
  return f.state;
};
const mode = (file) => statSync(file).mode & 0o777;

test('copyProjectLogins reads the logins in the project dev container and the caller removes the copy', async () => {
  const f = loginsFixture('codex');
  const into = tmp();
  const copied = copyProjectLogins({ root: f.root, env: {}, exec: f.d.exec, harnesses: ['codex', 'opencode'], into, log: f.d.log });
  assert.deepEqual(copied, ['.codex/auth.json', OPENCODE_LOGIN]);
  assert.equal(readFileSync(path.join(into, '.codex/auth.json'), 'utf8'), CODEX_LOGIN);
  assert.equal(readFileSync(path.join(into, OPENCODE_LOGIN), 'utf8'), EXPORT);
  if (process.platform !== 'win32') for (const rel of copied) assert.equal(mode(path.join(into, rel)), 0o600); // no POSIX modes on Windows
  // Read inside the container as its remote user; nothing goes in, no login name or value on argv.
  assert.deepEqual(f.execs().map((e) => e.argv), [READ_CODEX, EXPORT_OPENCODE]);
  for (const e of f.execs()) assert.deepEqual(e.args.slice(0, 6), ['exec', '-u', 'dev', '-w', '/workspace', 'c1']);
  assert.ok(f.calls.filter(([cmd]) => cmd === 'npx').every(isUp(f.root)));
  // The log names the harness, never the content.
  assert.deepEqual(f.out, ["using the codex login of this project's dev container for this run",
    "using the opencode login of this project's dev container for this run"]);
  rmSync(into, { recursive: true, force: true });

  // stepLogins puts the copy in fallbackHome, which the login check reads and cleanupSetup (or runE2e after the run) removes.
  const state = await runLogins(f, { setup: { volumeLogin: { codex: 'y' } } });
  const file = path.join(state.fallbackHome, '.codex/auth.json');
  assert.equal(readFileSync(file, 'utf8'), CODEX_LOGIN);
  assert.deepEqual(state.creds.missing, []);
  assert.equal(state.creds.authFiles[0].from, file);
  cleanupSetup({ root: f.root, state });
  assert.equal(existsSync(state.fallbackHome), false);
  f.clean();
});

test('copyProjectLogins: opencode is exported with opencode auth export, an unusable login is skipped', () => {
  const cases = [
    [{ exportOut: 'oops' }, 'opencode', "! no usable OpenCode login in this project's dev container"],
    [{ exportOut: '[]' }, 'opencode', "! no usable OpenCode login in this project's dev container"],
    [{ exportStatus: 1, exportOut: '' }, 'opencode', "! reading the OpenCode login in this project's dev container failed (exit 1)"],
    [{ cat: 'not json' }, 'codex', "! no usable .codex/auth.json in this project's dev container"],
    [{ catStatus: 1, cat: '' }, 'codex', "! reading .codex/auth.json in this project's dev container failed (exit 1)"],
    [{ up: '{"outcome":"error","message":"no docker"}\n' }, 'codex', "! reading .codex/auth.json in this project's dev container failed: devcontainer up: no docker"],
  ];
  for (const [over, harness, line] of cases) {
    const f = loginsFixture(harness, over);
    const into = tmp();
    assert.deepEqual(copyProjectLogins({ root: f.root, env: {}, exec: f.d.exec, harnesses: [harness], into, log: f.d.log }), []);
    assert.deepEqual(f.out, [line]);
    assert.equal(existsSync(path.join(into, '.codex')) || existsSync(path.join(into, '.config')), false);
    rmSync(into, { recursive: true, force: true });
    f.clean();
  }
  const f = loginsFixture('codex', { catStatus: 130 });
  assert.throws(() => copyProjectLogins({ root: f.root, env: {}, exec: f.d.exec, harnesses: ['codex'], into: f.home, log() {} }), (e) => e.interrupted === true);
  f.clean();
  const g = loginsFixture('codex', { catStatus: null, catSignal: 'SIGTERM' });
  assert.throws(() => copyProjectLogins({ root: g.root, env: {}, exec: g.d.exec, harnesses: ['codex'], into: g.home, log() {} }),
    (e) => e.interrupted === true && e.signal === 'SIGTERM');
  g.clean();
});

// A vibe agent's project (vibe + codex selected, codex for the roles) whose dev container answers the two Vibe reads.
const READ_VIBE_ENV = ['sh', '-c', 'cat "$HOME/.vibe/.env"'];
const READ_VIBE_AUTH = ['sh', '-c', 'cat "$HOME/.vibe/auth_mechanism.json"'];
function vibeFixture({ env = { status: 0, stdout: "HTTPS_PROXY='http://p:3128'\nMISTRAL_API_KEY='MKEY'\n" }, auth = { status: 1, stdout: '' } } = {}) {
  const f = loginsFixture('codex');
  putProject(f.root, JSON.stringify({ harnesses: ['vibe', 'codex'], ticketing: { backend: 'file' }, e2e: { agent: { harness: 'vibe' } } }));
  // The codex login is on the host: only vibe's is missing.
  mkdirSync(path.join(f.home, '.codex'));
  writeFileSync(path.join(f.home, '.codex/auth.json'), CODEX_LOGIN);
  const inner = f.d.exec;
  f.d.exec = (cmd, args, o = {}) => {
    const argv = args.slice(args.indexOf('c1') + 1).join(' ');
    if (cmd === 'docker' && args[0] === 'exec' && argv === READ_VIBE_ENV.join(' ')) { f.calls.push([cmd, args, o]); return env; }
    if (cmd === 'docker' && args[0] === 'exec' && argv === READ_VIBE_AUTH.join(' ')) { f.calls.push([cmd, args, o]); return auth; }
    return inner(cmd, args, o);
  };
  return f;
}

test('copyProjectLogins: vibe copies only the API key out of ~/.vibe/.env', () => {
  const f = vibeFixture();
  const into = tmp();
  assert.deepEqual(copyProjectLogins({ root: f.root, env: {}, exec: f.d.exec, harnesses: ['vibe'], into, log: f.d.log }), ['.vibe/.env']);
  assert.equal(readFileSync(path.join(into, '.vibe/.env'), 'utf8'), 'MISTRAL_API_KEY=MKEY\n');
  if (process.platform !== 'win32') assert.equal(mode(path.join(into, '.vibe/.env')), 0o600);
  assert.deepEqual(f.execs().map((e) => e.argv), [READ_VIBE_ENV]);
  assert.deepEqual(f.out, ["using the vibe login of this project's dev container for this run"]);
  rmSync(into, { recursive: true, force: true });
  f.clean();
});

test('copyProjectLogins: a Vibe browser sign-in is carried as the OIDC marker only, so the preflight can say why', () => {
  const oidc = JSON.stringify({ version: 1, mechanism: 'oidc', source: 'explicit' });
  for (const [over, copied, lines] of [
    [{ env: { status: 1, stdout: '' }, auth: { status: 0, stdout: oidc } }, ['.vibe/auth_mechanism.json'],
      ["! reading Vibe's API key (~/.vibe/.env) in this project's dev container failed (exit 1)", `! ${VIBE_OIDC_HINT}`]],
    [{ env: { status: 0, stdout: 'OTHER=1\n' }, auth: { status: 0, stdout: JSON.stringify({ mechanism: 'api_key' }) } }, [],
      ["! no usable Vibe API key in this project's dev container"]],
    [{ env: { status: 1, stdout: '' } }, [], ["! reading Vibe's API key (~/.vibe/.env) in this project's dev container failed (exit 1)"]],
  ]) {
    const f = vibeFixture(over);
    const into = tmp();
    assert.deepEqual(copyProjectLogins({ root: f.root, env: {}, exec: f.d.exec, harnesses: ['vibe'], into, log: f.d.log }), copied);
    assert.deepEqual(f.out, lines);
    if (copied.length) assert.equal(readFileSync(path.join(into, copied[0]), 'utf8'), oidc);
    assert.equal(existsSync(path.join(into, '.vibe/.env')), false);
    rmSync(into, { recursive: true, force: true });
    f.clean();
  }
});

test('stepLogins: an unusable login of the project dev container leaves no login copy, not even an empty one', async (t) => {
  const f = loginsFixture('codex', { cat: 'not json' });
  // os.tmpdir() follows TMPDIR: an empty one shows that no temporary directory is left behind.
  const tmpBase = tmp();
  const saved = process.env.TMPDIR;
  process.env.TMPDIR = tmpBase;
  t.after(() => { if (saved === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved; rmSync(tmpBase, { recursive: true, force: true }); });
  const state = await runLogins(f, { setup: { volumeLogin: { codex: 'y' } } });
  assert.equal(state.fallbackHome, null);
  assert.equal(state.creds.missing.length, 1);
  assert.deepEqual(readdirSync(tmpBase), []);
  f.clean();
});

// An interactive (not scripted) prompter answering every question with `answer`; `asked` lists the keys.
const ttyPrompter = (answer, asked = [], questions = []) => ({ ...createScriptedPrompter({}), scripted: false,
  ask: async (q, key) => { asked.push(key); questions.push(q); return answer; } });

test('stepLogins: no project dev container means no up and no question, also for a stored yes', async () => {
  for (const stored of [undefined, true]) {
    const f = loginsFixture('codex', { container: false });
    if (stored) writeLocalState(f.root, { loginFromVolume: { codex: true } });
    const asked = [];
    const state = await runLogins(f, {}, ttyPrompter('y', asked));
    // Only the lookup by the label `up` finds the project's container by; `up` would build and start one.
    assert.deepEqual(f.calls.map(([cmd, a]) => [cmd, a.slice(0, 4)]), [['docker', ['ps', '-aq', '--filter', `label=devcontainer.local_folder=${f.root.replace(/^[A-Z]:/, (drive) => drive.toLowerCase())}`]]]);
    assert.deepEqual(asked, []);
    assert.equal(state.creds.missing.length, 1);
    assert.equal(state.fallbackHome, null);
    f.clean();
  }
});

test('stepLogins: a declined login of the project dev container (or none scripted) reads nothing', async () => {
  const f = loginsFixture('codex');
  const state = await runLogins(f, {});
  assert.equal(f.calls.some(([cmd]) => cmd === 'npx'), false);
  assert.equal(f.execs().length, 0);
  assert.equal(state.fallbackHome, null);
  f.clean();
});

test("stepLogins: the question names this project's dev container; an interactive answer is stored in local.json", async () => {
  for (const [harness, answer, stored] of [['codex', 'y', true], ['codex', 'n', false], ['opencode', 'n', false]]) {
    const f = loginsFixture(harness);
    const questions = [];
    const state = await runLogins(f, {}, ttyPrompter(answer, [], questions));
    assert.deepEqual(readLocalState(f.root), { loginFromVolume: { [harness]: stored } });
    assert.match(readFileSync(path.join(f.root, '.adw/e2e/.gitignore'), 'utf8'), /^local\.json$/m);
    assert.match(questions[0], /this project's dev container\? A trial may refresh it; then log in again with \.\/adw\.sh\. \(Y\/n\)$/);
    assert.doesNotMatch(questions[0], /volume/);
    if (state.fallbackHome) rmSync(state.fallbackHome, { recursive: true, force: true });
    f.clean();
  }
});

test('stepLogins: a stored yes reads the project dev container without a question, also without a prompter', async () => {
  for (const prompter of [null, ttyPrompter('n')]) {
    const f = loginsFixture('codex');
    writeLocalState(f.root, { loginFromVolume: { codex: true } });
    const asked = [];
    if (prompter) prompter.ask = async (_q, key) => { asked.push(key); return 'n'; };
    const state = await runLogins(f, {}, prompter);
    assert.deepEqual(asked, []);
    assert.deepEqual(state.creds.missing, []);
    assert.ok(state.fallbackHome);
    rmSync(state.fallbackHome, { recursive: true, force: true });
    f.clean();
  }
});

test('stepLogins: a stored no never asks and reads nothing', async () => {
  const f = loginsFixture('opencode');
  writeLocalState(f.root, { loginFromVolume: { opencode: false } });
  const asked = [];
  const state = await runLogins(f, {}, ttyPrompter('y', asked));
  assert.deepEqual(asked, []);
  assert.deepEqual(f.calls, []);
  assert.equal(state.fallbackHome, null);
  f.clean();
});

test('stepLogins: a scripted answer is not stored', async () => {
  const f = loginsFixture('codex');
  await runLogins(f, {});
  assert.deepEqual(readLocalState(f.root), {});
  f.clean();
});

test('stepLogins: the terminal is handed over around the reads in the project dev container', async () => {
  const f = loginsFixture('codex');
  const events = [];
  const inner = createScriptedPrompter({ setup: { volumeLogin: { codex: 'y' } } });
  const prompter = { ...inner, suspend: () => events.push('suspend'), resume: () => events.push('resume') };
  const state = await runLogins(f, {}, prompter);
  assert.deepEqual(events, ['suspend', 'resume']);
  rmSync(state.fallbackHome, { recursive: true, force: true });
  f.clean();
});

test('stepLogins: opencode without a login file is offered an export of the project dev container login', async () => {
  const f = loginsFixture('opencode');
  const state = await runLogins(f, { setup: { volumeLogin: { opencode: 'y' } } });
  const file = path.join(state.fallbackHome, OPENCODE_LOGIN);
  assert.equal(readFileSync(file, 'utf8'), EXPORT);
  assert.equal(state.creds.authFiles[0].from, file);
  assert.deepEqual(f.execs().map((e) => e.argv), [EXPORT_OPENCODE]);
  rmSync(state.fallbackHome, { recursive: true, force: true });
  f.clean();
});

test('stepLogins: opencode with a host login file asks nothing', async () => {
  const f = loginsFixture('opencode');
  mkdirSync(path.join(f.home, '.config/adw'), { recursive: true });
  writeFileSync(path.join(f.home, OPENCODE_LOGIN), EXPORT);
  await runLogins(f, { setup: { volumeLogin: { opencode: 'y' } } });
  assert.deepEqual(f.calls, []);
  f.clean();
});

test('stepLogins: a vibe agent without a key is offered the API key of the project dev container', async () => {
  const f = vibeFixture();
  const questions = [];
  const state = await runLogins(f, {}, ttyPrompter('y', [], questions));
  assert.deepEqual(questions, ["Use the Mistral API key of this project's dev container (~/.vibe/.env) for this run? (Y/n)"]);
  assert.deepEqual(state.creds.missing, []);
  assert.deepEqual(state.creds.env, { MISTRAL_API_KEY: 'MKEY' });
  assert.ok(state.creds.secrets.includes('MKEY'));
  rmSync(state.fallbackHome, { recursive: true, force: true });
  f.clean();
});

test('claude setup-token runs interactively in the project dev container', async () => {
  const f = loginsFixture('claude-code');
  const events = [];
  const inner = createScriptedPrompter({ setup: { claudeToken: 'y', claudeTokenValue: 'tok-1' } });
  const prompter = { ...inner, suspend: () => events.push('suspend'), resume: () => events.push('resume') };
  const state = await runLogins(f, {}, prompter);
  assert.deepEqual(events, ['suspend', 'resume']);
  assert.ok(isUp(f.root)(f.calls[0]), JSON.stringify(f.calls[0]));
  // A terminal on both ends; `claude` from the container's PATH, in the container ./adw.sh starts.
  const [setup] = f.execs();
  assert.deepEqual(setup.args, ['exec', '-i', '-t', '-u', 'dev', '-w', '/workspace', 'c1', 'claude', 'setup-token']);
  assert.equal(setup.opts.stdio, 'inherit');
  assert.equal(f.calls.length, 2);
  assert.equal(state.envAdditions.CLAUDE_CODE_OAUTH_TOKEN, 'tok-1');
  f.clean();
});

test('stepLogins: a failed up of the project dev container stops claude setup-token without a paste question', async () => {
  const f = loginsFixture('claude-code', { up: '{"outcome":"error","message":"no docker"}\n' });
  const asked = [];
  const inner = createScriptedPrompter({ setup: { claudeToken: 'y', claudeTokenValue: 'tok-x' } });
  const errors = [];
  f.d.error = (s) => errors.push(s);
  const state = await runLogins(f, {}, { ...inner, askSecret: async (...a) => { asked.push('paste'); return inner.askSecret(...a); } });
  assert.deepEqual(errors, ['claude setup-token failed: devcontainer up: no docker']);
  assert.deepEqual(asked, []);
  assert.deepEqual(state.envAdditions, {});
  assert.equal(f.execs().length, 0);
  f.clean();
});

test('stepLogins: Ctrl-C in claude setup-token (exit 130) is an interrupt', async () => {
  const f = loginsFixture('claude-code', { setupExit: 130 });
  await assert.rejects(runLogins(f, { setup: { claudeToken: 'y' } }), (e) => e.interrupted === true && e.signal === 'SIGINT');
  f.clean();
});

test('stepLogins: a pasted Claude token is saved, trimmed, and never reaches argv or the log', async () => {
  const f = loginsFixture('claude-code');
  const state = await runLogins(f, { setup: { claudeToken: 'y', claudeTokenValue: '  tok-123 \n', saveClaudeToken: 'y' } });
  assert.match(readFileSync(path.join(f.root, ENV_FILE), 'utf8'), /^CLAUDE_CODE_OAUTH_TOKEN=tok-123$/m);
  assert.equal(state.envAdditions.CLAUDE_CODE_OAUTH_TOKEN, 'tok-123');
  assert.deepEqual(state.creds.missing, []);
  assert.deepEqual(state.creds.secrets, ['tok-123']);
  assert.equal(JSON.stringify(f.calls.map(([, a]) => a)).includes('tok-123'), false);
  assert.equal(f.out.join('\n').includes('tok-123'), false);
  f.clean();
});

test('stepLogins: the terminal is handed over around setup-token; a failing run is declined without a paste question', async () => {
  const f = loginsFixture('claude-code', { setupExit: 1 });
  const events = [];
  const inner = createScriptedPrompter({ setup: { claudeToken: 'y', claudeTokenValue: 'tok-x', saveClaudeToken: 'y' } });
  const prompter = { ...inner, suspend: () => events.push('suspend'), resume: () => events.push('resume'),
    askSecret: async (...a) => { events.push('paste'); return inner.askSecret(...a); } };
  const errors = [];
  f.d.error = (s) => errors.push(s);
  const state = await runLogins(f, {}, prompter);
  assert.deepEqual(events, ['suspend', 'resume']);
  assert.deepEqual(errors, ['claude setup-token failed (exit 1)']);
  assert.deepEqual(state.envAdditions, {});
  f.clean();
});

test('stepLogins: without the save answer the token is only in envAdditions', async () => {
  const f = loginsFixture('claude-code');
  const state = await runLogins(f, { setup: { claudeToken: 'y', claudeTokenValue: 'tok-9' } });
  assert.equal(existsSync(path.join(f.root, ENV_FILE)), false);
  assert.equal(state.envAdditions.CLAUDE_CODE_OAUTH_TOKEN, 'tok-9');
  f.clean();
});

test('stepLogins: an empty paste saves nothing and the login stays missing', async () => {
  const f = loginsFixture('claude-code');
  const state = await runLogins(f, { setup: { claudeToken: 'y', claudeTokenValue: '   ', saveClaudeToken: 'y' } });
  assert.equal(existsSync(path.join(f.root, ENV_FILE)), false);
  assert.deepEqual(state.envAdditions, {});
  assert.equal(state.creds.missing.length, 1);
  f.clean();
});

test('stepLogins: a CLAUDE_CODE_OAUTH_TOKEN already assigned in .adw/.env is kept', async () => {
  const f = loginsFixture('claude-code', { envFile: 'CLAUDE_CODE_OAUTH_TOKEN=\n' });
  await runLogins(f, { setup: { claudeToken: 'y', claudeTokenValue: 'new', saveClaudeToken: 'y' } });
  assert.equal(readFileSync(path.join(f.root, ENV_FILE), 'utf8'), 'CLAUDE_CODE_OAUTH_TOKEN=\n');
  assert.ok(f.out.some((l) => /already sets CLAUDE_CODE_OAUTH_TOKEN/.test(l)));
  f.clean();
});

test('stepLogins: a declined Claude login points to Bedrock and Vertex', async () => {
  const f = loginsFixture('claude-code');
  await runLogins(f, {});
  assert.ok(f.out.some((l) => /^For Bedrock or Vertex, set CLAUDE_CODE_USE_BEDROCK or CLAUDE_CODE_USE_VERTEX and list that provider's variables in e2e\.env\.$/.test(l)));
  f.clean();
});

test('stepLogins: without a prompter nothing is asked and no docker call is made; a broken config is left to preflight', async () => {
  const f = loginsFixture('codex');
  const state = await runLogins(f, {}, null);
  assert.deepEqual(f.calls, []);
  assert.equal(state.creds.missing.length, 1);
  assert.ok(state.config);
  putProject(f.root, '{ nope');
  const other = { envAdditions: {}, ticketText: null };
  await stepLogins({ root: f.root, opts: {}, d: f.d, prompter: null, state: other });
  assert.equal(other.config, undefined);
  f.clean();
});

test('runSetup: returns fallbackHome, config and creds', async () => {
  const f = loginsFixture('codex');
  const r = await runSetup({ root: f.root, opts: { ticket: 1 }, d: { ...f.d, cmdInit: async () => 0, importTicket: () => ({ title: 't', body: 'b' }) }, prompter: null });
  assert.ok('fallbackHome' in r && r.config && r.creds);
  f.clean();
});

// stepEnvValues: a project with e2e.env AZ_KEY (secret) and AZ_NAME.
function envFixture(envFile = null) {
  const root = tmp();
  putProject(root, JSON.stringify({ ticketing: { backend: 'file' } }));
  if (envFile !== null) { mkdirSync(path.join(root, '.adw'), { recursive: true }); writeFileSync(path.join(root, ENV_FILE), envFile); }
  const config = { env: ['AZ_KEY', 'AZ_NAME'], secretEnv: ['AZ_KEY'] };
  const spy = [];
  const inner = createScriptedPrompter({ setup: { env: { AZ_KEY: 'k1', AZ_NAME: 'n1' }, saveEnv: 'y' } });
  const prompter = { ...inner, ask: async (q, k, ...r) => { spy.push(['ask', k]); return inner.ask(q, k, ...r); },
    askSecret: async (q, k) => { spy.push(['askSecret', k]); return inner.askSecret(q, k); } };
  return { root, spy, prompter, state: { envAdditions: {}, config }, d: { env: {}, log() {} } };
}
const envFile = (root) => (existsSync(path.join(root, ENV_FILE)) ? readFileSync(path.join(root, ENV_FILE), 'utf8') : null);

test('stepEnvValues: secrets via askSecret, others via ask, saved to .adw/.env on yes', async () => {
  const f = envFixture();
  await stepEnvValues({ root: f.root, opts: {}, d: f.d, prompter: f.prompter, state: f.state });
  assert.deepEqual(f.spy.filter(([, k]) => k.startsWith('setup.env.')), [['askSecret', 'setup.env.AZ_KEY'], ['ask', 'setup.env.AZ_NAME']]);
  assert.match(envFile(f.root), /AZ_KEY=k1/);
  assert.match(envFile(f.root), /AZ_NAME=n1/);
  assert.deepEqual(f.state.envAdditions, { AZ_KEY: 'k1', AZ_NAME: 'n1' });
});

test('stepEnvValues: without the save answer .adw/.env is unchanged but envAdditions holds the values', async () => {
  const f = envFixture('OTHER=1\n');
  const inner = createScriptedPrompter({ setup: { env: { AZ_KEY: 'k1', AZ_NAME: 'n1' } } });
  await stepEnvValues({ root: f.root, opts: {}, d: f.d, prompter: inner, state: f.state });
  assert.equal(envFile(f.root), 'OTHER=1\n');
  assert.deepEqual(f.state.envAdditions, { AZ_KEY: 'k1', AZ_NAME: 'n1' });
});

test('stepEnvValues: names already set (env file, process env) are not asked; no config or prompter is a no-op', async () => {
  const f = envFixture('AZ_KEY=x\n');
  f.d.env = { AZ_NAME: 'y' };
  await stepEnvValues({ root: f.root, opts: {}, d: f.d, prompter: f.prompter, state: f.state });
  assert.deepEqual(f.spy, []);
  const g = envFixture();
  await stepEnvValues({ root: g.root, opts: {}, d: g.d, prompter: null, state: g.state });
  await stepEnvValues({ root: g.root, opts: {}, d: g.d, prompter: g.prompter, state: { envAdditions: {} } });
  assert.deepEqual(g.spy, []);
  assert.equal(envFile(g.root), null);
});

test('renderE2eSection: the heading and four lines in order', () => {
  assert.equal(renderE2eSection({ start: 'npm start', ready: 'port 3000 listens', url: 'http://localhost:3000', stop: 'npm run stop' }),
    '## End-to-end testing\n\n- Start: npm start\n- Ready when: port 3000 listens\n- Base URL: http://localhost:3000\n- Stop: npm run stop');
});

const e2eFixture = (agentsMd = '# P\n') => {
  const root = tmp();
  putProject(root, JSON.stringify({ ticketing: { backend: 'file' } }));
  if (agentsMd !== null) writeFileSync(path.join(root, 'AGENTS.md'), agentsMd);
  const out = []; const errors = []; const execs = [];
  const images = [];
  const d = { log: (s) => out.push(String(s)), error: (s) => errors.push(String(s)), env: {}, uid: 1001, gid: 1002,
    exec: (c, a) => { execs.push(a); return { status: 0 }; }, callLlm: () => { throw new Error('no llm'); },
    ensureE2eImage: (a) => { images.push(a); return { image: 'adw-e2e-project:p', tag: 'adw-e2e:abc', mountPoints: [{ path: 'node_modules', file: false }] }; } };
  const state = { envAdditions: {}, ticketText: { title: 'T', body: 'b' },
    config: { language: 'en', answerer: { harness: 'claude-code', model: null, timeoutSec: 60 }, env: [] }, creds: { envNames: [], authFiles: [] } };
  return { root, out, errors, execs, images, d, state, draft: path.join(root, '.adw', 'e2e', 'agents-e2e-section.md'),
    run: (answers, over = {}) => stepE2eSection({ root, opts: {}, d: { ...d, ...over.d }, prompter: over.prompter === undefined ? createScriptedPrompter(answers) : over.prompter, state: over.state ?? state }) };
};

test('stepE2eSection: [a]sk writes the four lines, accepted, to AGENTS.md and deletes the draft', async () => {
  const f = e2eFixture();
  await f.run({ setup: { e2eSection: 'a', e2eSectionConfirm: 'a', e2e: { start: 'npm start', ready: 'up', url: 'http://localhost:3000', stop: 'npm stop' } } });
  assert.equal(readFileSync(path.join(f.root, 'AGENTS.md'), 'utf8'),
    `# P\n\n${renderE2eSection({ start: 'npm start', ready: 'up', url: 'http://localhost:3000', stop: 'npm stop' })}\n`);
  assert.equal(existsSync(f.draft), false);
  assert.match(f.out.join('\n'), /Commit AGENTS\.md so later base commits include it; \/init in your coding agent writes the rest of the file\./);
  rmSync(f.root, { recursive: true });
});

test('stepE2eSection: AGENTS.md is created when missing', async () => {
  const f = e2eFixture(null);
  await f.run({ setup: { e2eSection: 'a', e2eSectionConfirm: 'a', e2e: { start: 's', ready: 'r', url: 'u', stop: 'x' } } });
  assert.match(readFileSync(path.join(f.root, 'AGENTS.md'), 'utf8'), /^## End-to-end testing\n\n- Start: s\n/);
  rmSync(f.root, { recursive: true });
});

test('stepE2eSection: scripted default, a missing confirm, a present section, no prompter or no config change nothing', async () => {
  const f = e2eFixture();
  await f.run({});
  await f.run({ setup: { e2eSection: 'a', e2e: { start: 's', ready: 'r', url: 'u', stop: 'x' } } });
  assert.equal(readFileSync(path.join(f.root, 'AGENTS.md'), 'utf8'), '# P\n');
  assert.equal(existsSync(f.draft), false);
  await f.run({ setup: { e2eSection: 'a', e2eSectionConfirm: 'a' } }, { prompter: null });
  await f.run({ setup: { e2eSection: 'a', e2eSectionConfirm: 'a' } }, { state: { ...f.state, config: null } });
  writeFileSync(path.join(f.root, 'AGENTS.md'), '## End-to-end testing\n\nown\n');
  await f.run({ setup: { e2eSection: 'a', e2eSectionConfirm: 'a', e2e: { start: 's', ready: 'r', url: 'u', stop: 'x' } } });
  assert.equal(readFileSync(path.join(f.root, 'AGENTS.md'), 'utf8'), '## End-to-end testing\n\nown\n');
  rmSync(f.root, { recursive: true });
});

// A git repo with AGENTS.md committed and a git-ignored .adw/.env beside it; git runs for real, docker is recorded.
const gitE2eFixture = () => {
  const f = e2eFixture();
  const git = (...a) => spawnSync('git', ['-C', f.root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
  writeFileSync(path.join(f.root, '.gitignore'), '.adw/.env\n');
  writeFileSync(path.join(f.root, ENV_FILE), 'SECRET=s\n');
  git('init', '-q'); git('add', '.'); git('commit', '-qm', 'init');
  f.d.exec = (c, a, o) => { f.execs.push(a); f.lastOpts = o; return c === 'git' ? spawnSync(c, a, { encoding: 'utf8', ...o }) : { status: 0 }; };
  return f;
};

test('the AGENTS.md draft runs read-only on the layer image and starts no dev container', async () => {
  const f = gitE2eFixture();
  f.state.config.env = ['AZ_KEY'];
  f.state.creds = { envNames: ['CLAUDE_CODE_OAUTH_TOKEN'], authFiles: [{ harness: 'codex', from: '/h/auth.json', to: '/home/dev/.codex/auth.json' }] };
  f.state.envAdditions = { AZ_KEY: 'v' };
  let seen; let clone;
  const events = [];
  const section = renderE2eSection({ start: 'make run', ready: 'ok', url: 'http://localhost:1', stop: 'make stop' });
  const prompter = { ...createScriptedPrompter({ setup: { e2eSection: 'd', e2eSectionConfirm: 'a' } }),
    suspend: () => events.push('suspend'), resume: () => events.push('resume') };
  await f.run({}, { prompter, d: {
    ensureE2eImage: (a) => { events.push('image'); return f.d.ensureE2eImage(a); },
    callLlm: (a) => {
      seen = a;
      events.push('llm');
      clone = { agents: existsSync(path.join(a.checkout, 'AGENTS.md')), env: existsSync(path.join(a.checkout, ENV_FILE)),
        mountPoint: existsSync(path.join(a.checkout, 'node_modules')) };
      return { section };
    } } });
  // The layer image the run reuses (cached by its tag), built with the terminal handed over.
  assert.deepEqual(events, ['suspend', 'image', 'llm', 'resume']);
  assert.equal(f.images.length, 1);
  assert.equal(f.images[0].root, f.root);
  assert.deepEqual(f.images[0].env, { AZ_KEY: 'v' });
  assert.equal(seen.role, 'agents-e2e');
  assert.equal(seen.harness, 'claude-code');
  assert.equal(seen.tools, 'read');
  assert.equal(seen.readOnly, true);
  // The model sees a clone of the committed HEAD only: never the live root with its git-ignored secrets.
  assert.notEqual(seen.checkout, f.root);
  assert.deepEqual(clone, { agents: true, env: false, mountPoint: true });
  assert.equal(existsSync(seen.checkout), false);
  const cloneCall = f.execs.find((a) => a.includes('clone'));
  assert.deepEqual(cloneCall.slice(-6), ['clone', '-q', '--no-hardlinks', '--template=', f.root, seen.checkout]);
  assert.ok(cloneCall.includes('core.hooksPath=/dev/null'));
  assert.match(seen.input, /Four parts, in English:/);
  assert.match(seen.input, /\{"section":/);
  // A plain `docker run` of the layer image on the read-only clone; logins by name, only the answerer's login files.
  const argv = seen.buildArgs({ name: 'n', checkout: seen.checkout, readOnly: true, argv: ['x'] });
  assert.deepEqual(argv.slice(0, 3), ['run', '--rm', '-i']);
  assert.deepEqual(argv.slice(-2), ['adw-e2e:abc', 'x']);
  assert.equal(argv[argv.indexOf(`${seen.checkout}:/workspace:ro`) - 1], '-v');
  for (const e of ['HOST_UID=1001', 'HOST_GID=1002', 'AZ_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']) assert.equal(argv[argv.indexOf(e) - 1], '-e', e);
  assert.ok(!argv.includes('AZ_KEY=v') && !argv.join(' ').includes('/h/auth.json'));
  // The docker client gets .adw/.env under the env, so `-e NAME` finds the values.
  seen.run('docker', ['x'], { env: { OWN: '1' } });
  assert.deepEqual(f.execs.at(-1), ['x']);
  assert.deepEqual([f.lastOpts.env.OWN, f.lastOpts.env.SECRET, f.lastOpts.env.AZ_KEY], ['1', 's', 'v']);
  assert.match(readFileSync(path.join(f.root, 'AGENTS.md'), 'utf8'), /- Start: make run/);
  // No dev container and no compose project: nothing to start, nothing to tear down.
  assert.equal(f.execs.some((a) => a.includes('up') || a.includes('compose') || a.includes('down')), false);
  rmSync(f.root, { recursive: true });
});

test('stepE2eSection: a failed draft is reported and writes nothing', async () => {
  const f = e2eFixture();
  await f.run({ setup: { e2eSection: 'd', e2eSectionConfirm: 'a' } }, { d: { callLlm: () => ({ section: 'no heading' }) } });
  assert.equal(readFileSync(path.join(f.root, 'AGENTS.md'), 'utf8'), '# P\n');
  assert.match(f.errors.join('\n'), /! AGENTS\.md draft failed/);
  assert.equal(existsSync(f.draft), false);
  rmSync(f.root, { recursive: true });
});

test('stepE2eSection: a scripted confirm answer other than a, e or s skips instead of looping', async () => {
  const f = e2eFixture();
  await f.run({ setup: { e2eSection: 'a', e2eSectionConfirm: 'y', e2e: { start: 's', ready: 'r', url: 'u', stop: 'x' } } });
  assert.equal(readFileSync(path.join(f.root, 'AGENTS.md'), 'utf8'), '# P\n');
  assert.equal(existsSync(f.draft), false);
  rmSync(f.root, { recursive: true });
});

test('stepE2eSection: an interactive [s]kip is stored and the section is not offered again', async () => {
  const f = e2eFixture();
  const asked = [];
  await f.run({}, { prompter: ttyPrompter('s', asked) });
  assert.deepEqual(readLocalState(f.root), { e2eSectionDeclined: true });
  await f.run({}, { prompter: ttyPrompter('a', asked) });
  assert.deepEqual(asked, ['setup.e2eSection']);
  assert.equal(readFileSync(path.join(f.root, 'AGENTS.md'), 'utf8'), '# P\n');
  rmSync(f.root, { recursive: true });
});

test('stepE2eSection: a failing editor at the confirmation is reported, not fatal', async () => {
  const f = e2eFixture();
  await f.run({ setup: { e2eSection: 'a', e2eSectionConfirm: 'e', e2e: { start: 's', ready: 'r', url: 'u', stop: 'x' } } },
    { d: { editor: () => { throw new Error('editor exited with 1'); } } });
  assert.match(f.errors.join('\n'), /editor exited with 1/);
  assert.equal(existsSync(f.draft), false);
  rmSync(f.root, { recursive: true });
});
