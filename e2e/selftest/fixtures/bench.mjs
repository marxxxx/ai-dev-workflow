// e2e/selftest/fixtures/bench.mjs: a self-test without Docker, models or real logins, for tests
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { projectImageTag } from '../../local/image.mjs';
import { loadConfig } from '../../lib/config.mjs';
import { writeRun } from '../../local/record.mjs';
import { e2eBlock, selectedFor } from '../project.mjs';
import { makeTrial, put } from './trial.mjs';

export const TOKEN = 'cl-tok-5';
export const LAYER = 'adw-e2e:abc';

// A successful probe in the output format of each CLI.
const event = (o) => `${JSON.stringify(o)}\n`;
export const vibeOutput = (text) => JSON.stringify([{ type: 'message', role: 'user', content: 'Reply with exactly: OK' }, { type: 'reasoning', content: 'thinking' },
  { type: 'message', role: 'assistant', content: [{ type: 'text', text }] }]);
const ANSWERS = {
  claude: event({ type: 'result', result: '{"ok":true}' }),
  codex: event({ type: 'item.completed', item: { type: 'agent_message', text: '{"ok":true}' } }),
  opencode: event({ type: 'text', part: { messageID: 'm', text: '{"ok":true}' } }),
  vibe: vibeOutput('OK'),
};

const role = (model) => ({ harness: 'claude-code', model, cliVersion: '1' });
const FINGERPRINT = { adw: { version: '0.50.0', sha: null }, baseCommit: 'c0ffee', image: { ref: 'r', id: 'i', e2e: 'e' },
  roles: { agent: role('a'), answerer: role('b'), verifier: role('b'), review: role('b') },
  models: { target: 'claude-code/a', answerer: 'claude-code/b', verifier: 'claude-code/b', review: 'claude-code/b' },
  ticket: 't', answers: 'an', acceptance: 'ac', verifierHash: 'vh', language: 'de', e2eSection: 's', config: 'c' };
export const coreTrial = (id, over = {}) => ({ id, reward: 1, ownTests: 1, acceptance: 1, acceptanceCriteria: { AC1: 'pass' }, verifierError: null,
  review: { scope: 5 }, reviewReasons: {}, reviewError: null, durations: { agent: 10 }, tokens: { total: 100 }, cost: 1,
  errors: { harbor: null, bridge: null, tool: 0, timeout: false, quota: false, 'no-branch': null }, humanAsked: 0, nudged: 0, ...over });

// What the core leaves of a run in the demo project `root`, as runE2e returns it. `trials` are [record, makeTrial options].
export function coreRun({ root, harness, trials = [[coreTrial(`${harness}-1`), {}]], aborted = null, error = null }) {
  const runDir = path.join(root, '.adw/e2e/1/runs/ts', harness);
  for (const [rec, opts] of trials) makeTrial(path.join(runDir, rec.id), opts);
  const fingerprint = { ...FINGERPRINT, roles: { ...FINGERPRINT.roles, agent: { ...role('a'), harness } } };
  const run = writeRun({ runDir, ticket: 1, fingerprint, trials: trials.map(([rec]) => rec), aborted, error });
  return { code: aborted || run.trials.some((t) => t.judgeFailed) ? 1 : 0, runDir };
}

/**
 * A config with folders and logins below a temp dir, and deps without Docker: `exec` keeps the image tags it "built" and
 * records every call in `calls` (`replies.<subcommand>`, `.persona` or `.probe` answers instead; probes succeed); the demo project is only its .adw/project.json. `lines` is what was logged.
 */
export function makeBench() {
  const tmp = mkdtempSync(path.join(tmpdir(), 'adw-selftest-run-'));
  put(tmp, 'claude.env', `CLAUDE_CODE_OAUTH_TOKEN=${TOKEN}\n`);
  put(tmp, 'codex.json', '{"tokens":{"access_token":"cx-acc-3"}}');
  const config = { ...loadConfig(), resultsDir: path.join(tmp, 'results'), jobsDir: path.join(tmp, 'jobs'),
    auth: { claudeEnvFile: path.join(tmp, 'claude.env'), codexAuthJson: path.join(tmp, 'codex.json'), opencodeCredentials: path.join(tmp, 'none.json') } };
  const calls = []; const lines = []; const replies = {};
  // tag → the project its label names; one that was there before belongs to somebody else.
  const images = new Map([['adw-e2e:others', '/home/me/project']]);
  const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
  const exec = (cmd, args, opts = {}) => {
    calls.push({ argv: [cmd, ...args], env: opts.env });
    // `docker run` is told apart by the container's name.
    const kind = args[0] === 'run' ? /^adw-(persona|probe)-/.exec(args[args.indexOf('--name') + 1])?.[1] : args[0];
    const reply = replies[kind]?.(args);
    if (reply) return reply;
    if (kind === 'probe') return ok(ANSWERS[args.includes('sh') ? 'opencode' : ['claude', 'codex', 'vibe'].find((c) => args.includes(c))]);
    if (cmd === 'git') return ok({ 'rev-parse': 'abc123\n' }[args[0]] ?? '');
    if (args[0] === 'image' && args[1] === 'ls') {
      const root = args[args.indexOf('--filter') + 1].slice('label=adw.e2e.root='.length);
      return ok([...images].filter(([tag, label]) => label === root && !tag.startsWith('adw-e2e-project:')).map(([tag]) => `${tag}\n`).join(''));
    }
    if (args[0] === 'image' && args[1] === 'rm') return images.delete(args[2]) ? ok() : { status: 1, stdout: '', stderr: `Error: No such image: ${args[2]}` };
    return ok();
  };
  const deps = {
    exec, now: () => '2026-12-29T1200Z',
    buildProject: ({ task, harness, dir }) => {
      mkdirSync(path.join(dir, '.adw'), { recursive: true });
      writeFileSync(path.join(dir, '.adw/project.json'), JSON.stringify({ harnesses: selectedFor(harness), e2e: e2eBlock({ config, task, harness }) }));
      return { root: dir, ticketFile: '/ticket.md' };
    },
    ensureE2eImage: ({ root }) => {
      images.set(projectImageTag(root), root);
      if (!images.has(LAYER)) images.set(LAYER, root);
      return { tag: LAYER, image: projectImageTag(root), devcontainer: { config: { image: 'base' }, dir: path.join(root, '.devcontainer'), composeMode: false }, mountPoints: [] };
    },
    log: (s) => lines.push(s), error: (s) => lines.push(s),
  };
  const jobs = path.join(config.jobsDir, '2026-12-29T1200Z');
  const staged = (harness) => existsSync(path.join(jobs, harness, '.secrets'));
  return { tmp, config, deps, calls, lines, replies, images, jobs, staged, results: path.join(config.resultsDir, '2026-12-29T1200Z'),
    remove: () => rmSync(tmp, { recursive: true, force: true }) };
}
