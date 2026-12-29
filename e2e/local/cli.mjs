// `adw e2e`: one replayable E2E run of the adw skill on a consumer project's ticket, wired from the e2e/local modules.
// Per trial: sandbox → agent session → answer loop → collect → own tests → close; then acceptance (first
// time), judges, run.json, compare. Every dev container it starts is torn down, on Ctrl-C too.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { AGENT_HARNESSES, HARNESSES, callLlm, dockerRunArgs, isInterrupt, InterruptError, throwIfInterrupted } from '../lib/llm.mjs';
import { parseCriteria } from '../lib/criteria.mjs';
import { redactSecrets } from '../lib/secrets.mjs';
import { applyPostVerification, emptyOutcome } from '../lib/trial.mjs';
import { createMountPoints, postVerify, verifierHash } from '../lib/postverify.mjs';
import { cmdInit } from '../../agent-src/lib/onboard.mjs';
import { DEVCONTAINER_FILE } from '../../agent-src/lib/constants.mjs';
import { assertCurrentLayout } from '../../agent-src/lib/layout.mjs';
import { cleanupSetup, makePrompter, newSetupState, runSetup } from './setup.mjs';
import { detectLanguage, textsFor } from './language.mjs';
import { loadLocalConfig, selfJudged } from './config.mjs';
import { appendAnswer, ensureGitignore, newRunDir, readAnswers, readTicket, ticketDir } from './store.mjs';
import { importTicket } from './ticket-import.mjs';
import { ensureE2eImage } from './image.mjs';
import { dockerExecArgs, launchEnv, removeDevcontainer, trialIdLabel, upDevcontainer, writeInContainer } from './devcontainer.mjs';
import { collectSandbox, createSandbox, snapshotWorkingTree } from './sandbox.mjs';
import { appPortFromAgentsMd, e2eSectionOf, hasE2eSection } from './e2e-section.mjs';
import { OPENCODE_LOGIN_HELP, authEnvNames, authMounts, composeProject, stageCredentials, startSession } from './session.mjs';
import { askHumanTty, makeDecide, runConversation } from './answerer.mjs';
import { confirmAcceptance, draftAcceptance, renderAcceptance, spawnEditor } from './acceptance.mjs';
import { buildLocalTrialRecord, compareWithBaseline, localFingerprint, writeRun } from './record.mjs';

export const USAGE = 'usage: adw e2e <base-commit|.> <ticket> [claude-code|codex|opencode|vibe] [--repetitions n] [--model m] [--ticket-file f] [--baseline runDir] [--root dir] [--no-input] [--answers file] [--reconfigure]';
const ROLES = ['agent', 'answerer', 'verifier', 'review'];
// YYYY-MM-DDTHHMMSSZ: a quick re-run gets its own run dir and compose names; sorts by time.
export const timestamp = (date = new Date()) => date.toISOString().replace(/\.\d+Z$/, 'Z').replace(/:/g, '');
// spawnSync blocks the event loop: yielding once lets a pending Ctrl-C handler run before the next step.
const tick = () => new Promise((resolve) => setImmediate(resolve));
// One short call per answerer/judge harness and model: an unknown model or a dead login fails before the trial is spent.
const PROBE = 'Reply with exactly this JSON object and nothing else: {"ok": true}';
const probeModel = ({ harness, model, buildArgs, name, checkout, run }) => callLlm({ role: 'probe', harness, model, tools: 'none', input: PROBE,
  buildArgs, name, checkout, readOnly: true, timeoutMs: 120_000, run });

const usageError = (message) => Object.assign(new Error(message), { usage: true });

export function parseE2eArgs(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { repetitions: { type: 'string' }, model: { type: 'string' },
      'ticket-file': { type: 'string' }, baseline: { type: 'string' }, root: { type: 'string' },
      'no-input': { type: 'boolean' }, answers: { type: 'string' }, reconfigure: { type: 'boolean' } } });
  } catch (err) { throw usageError(err.message); }
  const { positionals: [baseCommit, ticket, harness = null, ...extra], values: v } = parsed;
  if (!baseCommit || !ticket) throw usageError('base commit and ticket are required');
  if (extra.length) throw usageError(`unexpected argument: ${extra.join(' ')}`);
  if (!/^[1-9]\d*$/.test(ticket)) throw usageError(`the ticket must be a positive integer, got "${ticket}"`);
  if (harness !== null && !AGENT_HARNESSES.includes(harness)) throw usageError(`unknown harness "${harness}" (${AGENT_HARNESSES.join(', ')})`);
  if (v.repetitions !== undefined && !/^[1-9]\d*$/.test(v.repetitions)) throw usageError(`--repetitions must be a positive integer, got "${v.repetitions}"`);
  return { baseCommit, ticket: Number(ticket), harness, repetitions: Number(v.repetitions ?? 1), model: v.model ?? null,
    ticketFile: v['ticket-file'] ?? null, baseline: v.baseline ?? null, root: v.root ?? null,
    noInput: v['no-input'] ?? false, answers: v.answers ?? null, reconfigure: v.reconfigure ?? false };
}

// One line typed on the terminal (the acceptance confirmation). Not a TTY readline, so Ctrl-C stays a SIGINT.
async function promptLine(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: false });
  try { return await rl.question(question); } finally { rl.close(); }
}

// Ctrl-C and SIGTERM call `handler` until the returned function uninstalls it.
function onSignal(handler) {
  const h = () => handler();
  process.on('SIGINT', h);
  process.on('SIGTERM', h);
  return () => { process.off('SIGINT', h); process.off('SIGTERM', h); };
}

const DEFAULT_DEPS = {
  assertCurrentLayout,
  env: process.env, cwd: process.cwd(), home: homedir(), uid: process.getuid?.() ?? 1000, gid: process.getgid?.() ?? 1000,
  exec: (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts }),
  runSetup, makePrompter, cmdInit, isTTY: { stdin: process.stdin.isTTY, stdout: process.stdout.isTTY },
  importTicket, editor: spawnEditor, ensureE2eImage, snapshotWorkingTree, createSandbox, collectSandbox, startSession, makeDecide, runConversation, askHuman: askHumanTty(),
  draftAcceptance, confirmAcceptance, prompt: promptLine, postVerify, buildLocalTrialRecord, probeModel,
  now: timestamp, clock: () => Date.now(), log: (s) => console.log(s), error: (s) => console.error(s), onSignal, exit: (code) => process.exit(code),
};

// Every problem that would stop the run later, found before any container starts.
function preflight({ root, config, baseCommit, d, env, fallbackHome = null }) {
  const problems = [];
  const docker = d.exec('docker', ['version', '--format', '{{.Server.Version}}']);
  if (docker.error || docker.status !== 0) problems.push('docker not found or not running');
  // The old layout was refused earlier (assertCurrentLayout).
  if (!existsSync(path.join(root, DEVCONTAINER_FILE))) problems.push('no .devcontainer/devcontainer.json: run adw init (an old compose setup: adw upgrade)');
  const creds = stageCredentials({ harnesses: ROLES.map((r) => config[r].harness), env, home: d.home, fallbackHome });
  // Optional, so no problem: providers may come from e2e.env alone.
  if (ROLES.some((r) => config[r].harness === 'opencode') && !creds.authFiles.some((f) => f.harness === 'opencode')) d.log(OPENCODE_LOGIN_HELP);
  for (const role of ROLES) {
    for (const m of creds.missing.filter((x) => x.harness === config[role].harness)) {
      problems.push(`${role} uses ${m.harness}: ${m.what} not found${m.hint ? `; ${m.hint}` : ''}`);
    }
  }
  for (const name of config.env) if (!env[name]) problems.push(`e2e.env: ${name} is not set`);
  // `.` is the working tree: a snapshot commit on top of HEAD; `head` is what the run records as its base commit.
  if (baseCommit === '.') {
    try {
      const snap = d.snapshotWorkingTree(root);
      return { problems, creds, sha: snap.commit, head: snap.head, worktree: snap.worktree };
    } catch (err) {
      problems.push(`cannot snapshot the working tree: ${String(err.stderr || err.message).trim()}`);
      return { problems, creds, sha: null, head: null, worktree: null };
    }
  }
  const git = d.exec('git', ['-C', root, 'rev-parse', '--verify', `${baseCommit}^{commit}`]);
  const sha = git.status === 0 ? String(git.stdout).trim() : null;
  if (!sha) problems.push(`base commit ${baseCommit} does not resolve`);
  return { problems, creds, sha, head: sha, worktree: null };
}

// The argv builders of the judge-side calls, for the logins `harnesses` need. A read-only call (answerer, acceptance draft,
// review, model probes) or one with extra mounts is a `docker run` of the layer image; the verifier, which runs the
// project, execs into `judgeContainer(checkout, harnesses)`: a dev container on its own checkout.
function judgeArgs({ layerTag, uid, gid, envNames, creds, judgeContainer }) {
  return (harnesses) => {
    const run = dockerRunArgs({ image: layerTag, uid, gid, envNames, authMounts: authMounts(creds, harnesses) });
    return (a) => {
      const { checkout, readOnly = false, mounts = [], argv, env = {} } = a;
      if (readOnly || mounts.length) return run(a);
      const c = judgeContainer(checkout, harnesses);
      return dockerExecArgs({ containerId: c.containerId, user: c.user, workspace: c.workspace, envNames })(argv, { interactive: true, env });
    };
  };
}

// The judge-side dev containers of one trial: one per checkout, started at first use (`projectOf(n)` names the n-th).
// Logins go in by stdin, never as mounts: `~/.codex` links into the container's fresh state volume, and `up --mount` has
// no readonly. Each is in `active` before its `up`, so a failed or interrupted `up` is torn down too.
function judgeContainers({ projectOf, containerDir, layer, env, exec, run, creds, active, down }) {
  const byCheckout = new Map(); const projects = [];
  const get = (checkout, harnesses) => {
    let c = byCheckout.get(checkout);
    if (!c) {
      const p = projectOf(projects.length + 1);
      const idLabel = trialIdLabel(p);
      const dir = path.join(containerDir, p);
      projects.push(p);
      active.set(p, { containerId: null, composeProject: p, idLabel, checkout, dir });
      const up = upDevcontainer({ dir, checkout, devcontainer: layer.devcontainer, tag: layer.tag, idLabel,
        composeProject: p, env, exec });
      active.get(p).containerId = up.containerId;
      c = { containerId: up.containerId, user: up.remoteUser, workspace: up.remoteWorkspaceFolder, logins: new Set() };
      byCheckout.set(checkout, c);
    }
    for (const f of creds.authFiles.filter((a) => harnesses.includes(a.harness) && !c.logins.has(a.to))) {
      writeInContainer({ exec: run, containerId: c.containerId, user: c.user, to: f.to, input: readFileSync(f.from) });
      c.logins.add(f.to);
    }
    return c;
  };
  // Removes the containers of every checkout but `keep`.
  const remove = (keep = null) => {
    for (const p of projects) {
      const checkout = active.get(p)?.checkout;
      if (checkout === undefined || checkout === keep) continue;
      byCheckout.delete(checkout);
      down(p);
    }
  };
  return { get, remove };
}

// The text of the `## <title>` section the adw skill appended to the ticket file.
const sectionOf = (ticketFile, title) => ticketFile.split('\n---\n## ').slice(1).filter((s) => s.split('\n')[0].trim() === title).join('\n');
const readIf = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '');

export async function runE2e(opts, deps = {}) {
  let d = { ...DEFAULT_DEPS, ...deps };
  // Without --root the project is the git toplevel of the working directory, so adw e2e works from any subdirectory.
  const top = opts.root ? null : d.exec('git', ['-C', d.cwd, 'rev-parse', '--show-toplevel']);
  const root = path.resolve(opts.root ?? (top.status === 0 ? String(top.stdout).trim() : d.cwd));
  // The old root layout is never read: nothing runs before `upgrade` has moved it.
  try { d.assertCurrentLayout(root); } catch (err) { d.error(`✗ ${err.message}`); return 1; }
  // First-run setup (init interview, container files, …) before the config is read; its env values join the run's env.
  // Ctrl-C at a question (an interrupted rejection) or a signal during a docker call leaves nothing behind: exit 130.
  const state = newSetupState();
  const offSetup = d.onSignal(() => { cleanupSetup({ root, state }); d.exit(130); });
  let setup;
  try { setup = await d.runSetup({ root, opts, d, prompter: d.makePrompter(opts, d), state }); } catch (err) {
    if (!isInterrupt(err)) throw err;
    cleanupSetup({ root, state });
    d.error(`✗ ${err.message}: setup stopped`);
    return 130;
  } finally { offSetup(); }
  d = { ...d, env: { ...d.env, ...setup.envAdditions } };
  // The login copies taken from the project's dev container live only for this run, also on every early return.
  try { return await runPrepared({ opts, d, root, setup }); } finally {
    if (setup.fallbackHome) rmSync(setup.fallbackHome, { recursive: true, force: true });
  }
}

async function runPrepared({ opts, d, root, setup }) {
  const config = loadLocalConfig(root, { harness: opts.harness ?? undefined, model: opts.model ?? undefined });
  // Same sources as the containers: `.adw/.env` under the process env. Every docker client of a judge-side call gets it,
  // so `-e NAME` takes the values from it.
  const env = launchEnv(root, d.env);
  const runDocker = (cmd, args, o = {}) => d.exec(cmd, args, { ...o, env: { ...o.env, ...env } });
  const { problems, creds, sha, head, worktree } = preflight({ root, config, baseCommit: opts.baseCommit, d, env, fallbackHome: setup.fallbackHome ?? null });
  if (problems.length) {
    for (const p of problems) d.error(`✗ preflight: ${p}`);
    return 1;
  }
  // Only the values of e2e.secretEnv names are scrubbed and redacted like logins; other e2e.env values stay readable.
  creds.secrets.push(...config.secretEnv.map((n) => env[n]).filter(Boolean));
  for (const r of ROLES) d.log(`${r.padEnd(9)} ${config[r].harness}/${config[r].model ?? 'default'}`);
  if (opts.baseCommit === '.') d.log(worktree ? `working tree: uncommitted changes on top of ${head}` : `working tree: clean, same as ${head}`);
  const self = selfJudged(config);
  if (self.length) d.log(`! ${self.join(', ')} judge with the agent's own harness and model: self-judging`);

  ensureGitignore(root);
  const dir = ticketDir(root, opts.ticket);
  const ticketText = setup.ticketText ?? readTicket(dir);
  // The simulated user speaks the language of the ticket unless e2e.language says otherwise.
  const lang = config.language ?? detectLanguage(`${ticketText.title}\n${ticketText.body}`);
  const texts = textsFor(lang);
  const acceptanceFile = path.join(dir, 'acceptance.md');
  let criteria = existsSync(acceptanceFile) ? parseCriteria(readFileSync(acceptanceFile, 'utf8')) : null;
  const ts = d.now();
  const harness = config.agent.harness;
  const runDir = newRunDir(dir, harness, ts);
  const store = { list: () => readAnswers(dir, texts.defaultAnswers), append: (a) => appendAnswer(dir, a, texts.defaultAnswers) };
  const containerDir = path.join(runDir, 'containers');
  // The judge-side calls get every staged login name of the role harnesses (HARNESSES): Vibe's Mistral key stays with the agent.
  const envNames = [...config.env, ...authEnvNames(creds, HARNESSES)];
  let layer;
  const buildArgsWith = (judgeContainer) => judgeArgs({ layerTag: layer.tag, uid: d.uid, gid: d.gid, envNames, creds, judgeContainer });

  // Dev containers started and not yet removed: project → { containerId, composeProject, idLabel, checkout, dir }.
  const active = new Map();
  const down = (project) => {
    const a = active.get(project);
    active.delete(project);
    removeDevcontainer({ ...a, exec: runDocker, warn: d.log });
  };
  const teardownAll = () => { for (const project of [...active.keys()]) down(project); };
  // Probes every distinct answerer/judge harness and model (read-only `docker run`s); returns the first failure, or null.
  const probeModels = (mountPoints) => {
    const pairs = new Map();
    for (const r of ['answerer', 'verifier', 'review']) {
      const key = `${config[r].harness}/${config[r].model ?? 'default'}`;
      pairs.set(key, { harness: config[r].harness, model: config[r].model ?? null, roles: [...(pairs.get(key)?.roles ?? []), r] });
    }
    const name = composeProject(root, `${opts.ticket}-${ts}-probe`);
    const checkout = path.join(runDir, 'probe');
    mkdirSync(checkout, { recursive: true });
    // Like the judges' checkouts: Docker cannot create the image's volume mount points in a read-only /workspace.
    createMountPoints(checkout, mountPoints);
    const buildArgs = buildArgsWith(() => { throw new Error('a model probe runs read-only'); });
    d.log(`checking models: ${[...pairs.keys()].join(', ')}`);
    try {
      for (const [key, { harness, model, roles }] of pairs) {
        try {
          d.probeModel({ harness, model, buildArgs: buildArgs([harness]), name: `${name}-${harness}`, checkout, run: runDocker });
        } catch (err) {
          if (isInterrupt(err)) throw err;
          return `${roles.join(', ')} use ${key}: ${redactSecrets(err.message, creds.secrets)}`;
        }
      }
      return null;
    } finally {
      rmSync(checkout, { recursive: true, force: true });
    }
  };
  const off = d.onSignal(() => {
    teardownAll();
    // process.exit skips the outer finally: the login copies must go here.
    if (setup.fallbackHome) rmSync(setup.fallbackHome, { recursive: true, force: true });
    d.exit(130);
  });

  const cliVersions = {};
  const trials = [];
  let aborted = null; let error = null; let e2eSectionUsed = null;
  try {
    layer = d.ensureE2eImage({ root, env: d.env, exec: d.exec, log: d.log });
    const probeFailed = probeModels(layer.mountPoints);
    if (probeFailed) { d.error(`✗ preflight: ${probeFailed}`); return 1; }
    for (let i = 1; i <= opts.repetitions; i++) {
      const id = `${harness}-${i}`;
      const trialDir = path.join(runDir, id);
      const project = composeProject(root, `${opts.ticket}-${ts}-${i}`);
      // The container names of the trial's judge-side calls.
      const judgeName = composeProject(root, `${opts.ticket}-${ts}-${i}-judge`);
      d.log(`trial ${id}`);
      const { work, origin, host, e2eOverlay } = d.createSandbox({ root, baseCommit: sha, ticket: opts.ticket, ticketText, trialDir, agentHarness: config.agent.harness,
        e2eSection: e2eSectionOf(readIf(path.join(root, 'AGENTS.md'))) });
      if (e2eOverlay) d.log(`  AGENTS.md at ${sha} has no E2E section: using the working tree's`);
      e2eSectionUsed = e2eSectionOf(readIf(path.join(work, 'AGENTS.md')));
      const judges = judgeContainers({ projectOf: (n) => composeProject(root, `${opts.ticket}-${ts}-${i}-judge-${n}`), containerDir, layer,
        env, exec: d.exec, run: runDocker, creds, active, down });
      const buildArgs = buildArgsWith(judges.get);
      const transcript = (kind) => (text) => {
        mkdirSync(trialDir, { recursive: true });
        appendFileSync(path.join(trialDir, `${kind}.jsonl`), redactSecrets(text, creds.secrets));
      };

      let trial;
      // The session removes its own container; this entry covers a signal before it could.
      active.set(project, { containerId: null, composeProject: project, idLabel: trialIdLabel(project), checkout: work,
        dir: path.join(containerDir, project) });
      try {
        let conversation; let agentSeconds = null;
        const session = d.startSession({ root, work, origin, host, harness, model: config.agent.model, project, creds, envNames: config.env,
          exec: d.exec, env: d.env, turnTimeoutSec: config.turnTimeoutSec, devcontainer: layer.devcontainer, tag: layer.tag, containerDir, warn: d.log });
        try {
          for (const h of new Set(ROLES.map((r) => config[r].harness))) {
            try { cliVersions[h] ??= session.cliVersion(h); } catch { cliVersions[h] ??= 'unknown'; }
          }
          const decide = d.makeDecide({ ticket: ticketText, harness: config.answerer.harness, model: config.answerer.model,
            buildArgs: buildArgs([config.answerer.harness]), name: `${judgeName}-answerer`, checkout: work,
            timeoutMs: config.answerer.timeoutSec * 1000, run: runDocker, onStdout: transcript('answerer'), replyLanguage: texts.replyLanguage });
          const t0 = d.clock();
          conversation = await d.runConversation({ ticket: opts.ticket, harness, opening: texts.opening(opts.ticket), session, decide,
            askHuman: d.askHuman, store, maxTurns: config.maxTurns, continueText: texts.continueText });
          agentSeconds = Math.round((d.clock() - t0) / 1000);
          await tick();
          const appPort = appPortFromAgentsMd(readIf(path.join(work, 'AGENTS.md'))) ?? config.appPort;
          let appListening = null;
          if (appPort) {
            try { appListening = session.appListening(appPort); } catch { appListening = null; }
          }
          // What only the running container can tell, for whoever reads the trial folder later.
          mkdirSync(trialDir, { recursive: true });
          writeFileSync(path.join(trialDir, 'facts.json'), `${JSON.stringify({ appPort, appListening })}\n`);
        } finally {
          try {
            const skipped = session.close(trialDir)?.skippedWithSecret ?? [];
            if (skipped.length) d.log(`! secrets in binary/db files left untouched (remove manually):\n${skipped.join('\n')}`);
          } finally { active.delete(project); }
        }

        const collected = d.collectSandbox({ work, origin, ticket: opts.ticket });
        let ownTests = null;
        if (config.testCommand) {
          // `bash -l` finds the CLIs through the toolstack's /etc/profile.d/adw-path.sh.
          const c = judges.get(work, []);
          const r = runDocker('docker', dockerExecArgs({ containerId: c.containerId, user: c.user, workspace: c.workspace })(['bash', '-lc', config.testCommand]));
          throwIfInterrupted(r);
          writeFileSync(path.join(trialDir, 'own-tests.txt'), redactSecrets(`${r.stdout ?? ''}${r.stderr ?? ''}`, creds.secrets));
          ownTests = r.status === 0 ? 1 : 0;
          await tick();
        }

        // The first PR head without stored criteria: draft them from ticket + answers, the human confirms.
        if (!criteria && collected.bundle) {
          try {
            const draft = d.draftAcceptance({ ticket: ticketText, answers: readAnswers(dir, texts.defaultAnswers), harness: config.answerer.harness,
              model: config.answerer.model, buildArgs: buildArgs([config.answerer.harness]), name: `${judgeName}-acceptance`,
              checkout: work, timeoutMs: config.answerer.timeoutSec * 1000, run: runDocker });
            // A readline aborted by Ctrl-C rejects with an AbortError: that is an interrupt, not a failed draft.
            const prompt = (q) => Promise.resolve(d.prompt(q)).catch((err) => { throw err?.code === 'ABORT_ERR' ? new InterruptError('SIGINT') : err; });
            criteria = await d.confirmAcceptance({ draft: renderAcceptance(ticketText.title, draft), file: acceptanceFile, prompt });
          } catch (err) {
            if (isInterrupt(err)) throw err;
            d.error(`! acceptance draft failed: ${err.message}`);
          }
        }

        trial = d.buildLocalTrialRecord({ id, harness, trialDir, config, criteria: criteria ?? [], branches: collected.branches,
          ownTests, conversation, agentSeconds });
        let outcome;
        // Without criteria or an E2E section the verifier is skipped (acceptance null); the review still runs.
        let skipVerifier;
        if (!criteria) skipVerifier = 'verifier skipped: no acceptance criteria (acceptance.md missing)';
        else if (!hasE2eSection(readIf(path.join(work, 'AGENTS.md')))) {
          d.log('  hint: add an "## End-to-end testing" section to AGENTS.md so the verifier can run the app');
          skipVerifier = 'verifier skipped: AGENTS.md has no "## End-to-end testing" section';
        }
        // Whether the verifier error is only the reason it was skipped for.
        let skipped = false;
        if (!collected.bundle) outcome = emptyOutcome(criteria ?? []);
        else {
          d.log(skipVerifier ? '  post-verifying (review)' : '  post-verifying (E2E verifier, review)');
          try {
            outcome = d.postVerify({ config, bundle: collected.bundle, criteria: criteria ?? [], env, skipVerifier, mountPoints: layer.mountPoints,
              buildArgs: buildArgs([...(skipVerifier ? [] : [config.verifier.harness]), config.review.harness]),
              spec: sectionOf(collected.ticketFile, 'Approved Spec'), summary: sectionOf(collected.ticketFile, 'Implementation Summary'),
              onTranscript: (kind, text) => transcript(kind)(text) });
          } finally {
            // The verifier's container, right away. postVerify has removed its checkout already: the CLI's uid update gave the
            // container's files to the host user.
            judges.remove(work);
          }
          await tick();
          // Before the redaction, which may rewrite the skip message itself.
          skipped = outcome.verifierError === skipVerifier;
          // A judge's error quotes its CLI output, and lands in every result file.
          for (const k of ['verifierError', 'reviewError']) outcome[k] &&= redactSecrets(outcome[k], creds.secrets);
          writeFileSync(path.join(trialDir, 'acceptance.json'),
            `${JSON.stringify({ criteria: outcome.acceptanceCriteria, evidence: outcome.acceptanceEvidence, error: outcome.verifierError }, null, 2)}\n`);
          writeFileSync(path.join(trialDir, 'review.json'),
            `${JSON.stringify({ scores: outcome.review, reasons: outcome.reviewReasons, error: outcome.reviewError }, null, 2)}\n`);
        }
        trial = applyPostVerification(trial, outcome);
        // A judge that failed (unlike a skipped verifier) leaves its part of the trial unscored.
        const judgeError = [skipped ? null : outcome.verifierError, outcome.reviewError].find(Boolean);
        if (judgeError) {
          trial.judgeFailed = true;
          d.error(`! judge failed in ${id}: ${judgeError}`);
        }
      } catch (err) {
        // Finished trials survive a failing one; the run is recorded as aborted, so it is never a baseline.
        if (isInterrupt(err)) throw err;
        error = redactSecrets(`${id}: ${err.message}`, creds.secrets);
        aborted = 'error';
        d.error(`✗ ${error}: run aborted, not a valid baseline`);
        break;
      } finally {
        if (active.has(project)) down(project);
        judges.remove();
      }
      trials.push(trial);
      d.log(`  reward ${trial.reward} · acceptance ${trial.acceptance ?? '—'}`);
      if (trial.errors?.['no-branch']) d.log(`  ${trial.errors['no-branch']}`);
      // Every later trial would hit the same limit and poison the comparison.
      if (trial.errors?.quota) { aborted = 'quota'; d.error(`✗ usage limit reached in ${id}: run aborted, not a valid baseline`); break; }
    }

    const fingerprint = localFingerprint({ image: layer.image, imageId: layer.imageId, e2eImage: layer.tag, cliVersions, baseCommit: head, worktree, dir, config,
      verifierHash: criteria ? verifierHash({ config, criteria }) : null, language: lang, e2eSection: e2eSectionUsed });
    const run = writeRun({ runDir, ticket: opts.ticket, fingerprint, trials, aborted, error });
    let cmp = null;
    // An aborted run or a failed judge leaves no complete verdict to compare.
    const unscored = Boolean(aborted) || trials.some((t) => t.judgeFailed);
    if (!unscored) {
      try { cmp = compareWithBaseline({ dir, runDir, run, config, baseline: opts.baseline }); } catch (err) { d.error(`! baseline compare failed: ${err.message}`); }
    }
    printSummary(d, run, cmp, runDir);
    return unscored ? 1 : 0;
  } catch (err) {
    teardownAll();
    if (isInterrupt(err)) { d.error(`✗ ${err.message}: stopped, nothing written for the interrupted trial`); return 130; }
    d.error(`✗ ${err.message}`);
    return 1;
  } finally {
    off();
  }
}

function printSummary(d, run, cmp, runDir) {
  const s = run.summary;
  const tokens = s.median.tokens ?? '—';
  const cost = s.median.cost == null ? '—' : `$${s.median.cost.toFixed(2)}`;
  d.log(`reward      ${s.rewardRate ?? '—'}`);
  d.log(`acceptance  ${s.checkRates.acceptance ?? '—'}`);
  d.log(`tokens/cost ${tokens} · ${cost}`);
  const none = run.comparable ? 'no earlier fully replayed run; this run is the new baseline' : 'no baseline';
  d.log(`baseline    ${cmp ? `${cmp.result.verdict} vs ${cmp.baseline}` : none}`);
  const unjudged = run.trials.filter((t) => t.judgeFailed).map((t) => t.id).join(', ');
  const why = run.aborted ? `aborted (${run.aborted})` : unjudged ? `a judge failed in ${unjudged}` : `${run.humanAsked} new answers`;
  if (!run.comparable) d.log(`not comparable: ${why}`);
  d.log(`results: ${runDir}`);
}

// Entry point of `adw e2e`; returns the exit code.
export async function main(argv, deps = {}) {
  const d = { ...DEFAULT_DEPS, ...deps };
  if (argv.includes('--help') || argv.includes('-h')) { d.log(USAGE); return 0; }
  let opts;
  try { opts = parseE2eArgs(argv); } catch (err) {
    d.error(USAGE);
    d.error(`✗ ${err.message}`);
    return 2;
  }
  try { return await runE2e(opts, deps); } catch (err) {
    d.error(`✗ ${err.message}`);
    return 1;
  }
}
