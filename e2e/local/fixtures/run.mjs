// e2e/local/fixtures/run.mjs: a consumer project and `runE2e` without Docker, models or logins, for tests
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DEVCONTAINER_FILE, PROJECT_FILE } from '../../../agent-src/lib/constants.mjs';
import { parseCriteria } from '../../lib/criteria.mjs';
import { makeClaudeTrial } from '../../lib/fixtures/make.mjs';
import * as metrics from '../../lib/metrics.mjs';
import { buildLocalTrialRecord } from '../record.mjs';

const E2E_SECTION = '# Agents\n\n## End-to-end testing\n\nStart with `npm start`, open http://localhost:3000/.\n';
const DEPS = { ...metrics, ccusageUsage: () => ({ ccusageTotal: null, deviation: null, warning: null, cost: 0.5, models: null }) };
const TICKET_FILE = '---\nstatus: review\n---\n\nbody\n\n---\n## Approved Spec\n\nthe spec\n\n---\n## Implementation Summary\n\nTested end to end.\n\n---\n## Cost Summary\n\n$1\n';

const roots = [];
process.on('exit', () => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });

// A consumer project root with .devcontainer/devcontainer.json and .adw/project.json; `e2e` is its e2e block. It goes when
// the process exits, unless `keep`.
export function project(e2e = {}, { keep = false } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'adw-cli-'));
  if (!keep) roots.push(root);
  mkdirSync(path.join(root, '.adw'), { recursive: true });
  mkdirSync(path.join(root, '.devcontainer'));
  writeFileSync(path.join(root, DEVCONTAINER_FILE), '{ "image": "base" }\n');
  writeFileSync(path.join(root, PROJECT_FILE), JSON.stringify({ ticketing: { backend: 'file' }, e2e }));
  writeFileSync(path.join(root, 'issue.md'), '# Fälligkeitsdatum\n\nTodos bekommen ein Datum, das nicht leer ist und mit der Liste erscheint.\n');
  mkdirSync(path.join(root, 'home'));
  return root;
}

// The devcontainer CLI's result line of `up`.
export const upResult = (containerId) => ({ status: 0, stdout: `log\n${JSON.stringify({ outcome: 'success', containerId, remoteUser: 'dev', remoteWorkspaceFolder: '/workspace' })}\n`, stderr: '' });
export const IMAGE_DEVCONTAINER = (root) => ({ config: { image: 'base' }, file: path.join(root, DEVCONTAINER_FILE), dir: path.join(root, '.devcontainer'), composeMode: false });

// Every external effect stubbed; `calls` is the order of the orchestration steps, `exec` every docker/git/npx call.
// `up` returns the container ids cid-1, cid-2, … in order.
export function stubs(root, over = {}) {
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

export const opts = (root, over = {}) => ({ baseCommit: 'HEAD', ticket: 7, harness: 'claude-code', repetitions: 1, model: null,
  ticketFile: path.join(root, 'issue.md'), baseline: null, root, ...over });
