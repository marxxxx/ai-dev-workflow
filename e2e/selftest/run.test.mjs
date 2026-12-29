import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { InterruptError } from '../lib/llm.mjs';
import { walk } from '../lib/fsutil.mjs';
import { verifierHash } from '../lib/postverify.mjs';
import { projectImageTag } from '../local/image.mjs';
import { loadLocalConfig } from '../local/config.mjs';
import { runSelftest } from './run.mjs';
import { LAYER, TOKEN, coreRun, coreTrial, makeBench } from './fixtures/bench.mjs';
import { put } from './fixtures/trial.mjs';

const TASKS = ['demo-todo', 'demo-todo-dotnet'];
const QUOTA = "codex-1: persona (claude-code): quota: You've hit your session limit";

// `runs` are the outcomes of the runE2e calls, in order: a function of the demo project, or coreRun's options.
function selftest(t, runs = [], { harnesses = ['codex'], tasks = TASKS, repetitions = 1, deps = () => ({}) } = {}) {
  const b = makeBench();
  t.after(b.remove);
  const seen = [];
  const runE2e = async (opts, d) => {
    seen.push({ opts, deps: d, pair: `${opts.harness}/${path.basename(opts.root)}`, staged: b.staged(opts.harness), layer: b.images.has(LAYER) });
    const run = runs[seen.length - 1] ?? {};
    return typeof run === 'function' ? run(opts, d, b) : coreRun({ root: opts.root, harness: opts.harness, ...run });
  };
  const start = () => runSelftest({ config: b.config, harnesses, tasks, repetitions, deps: { ...b.deps, runE2e, ...deps(b.deps, runE2e) } });
  const record = (harness, task) => JSON.parse(readFileSync(path.join(b.results, task, harness, 'run.json'), 'utf8'));
  return { ...b, seen, start, record, pairs: () => seen.map((s) => s.pair) };
}
// Nothing of a finished self-test stays: logins, its images, the exit hook. Images of others do.
const listeners = process.listenerCount('exit');
function assertClean(s) {
  assert.deepEqual(walk(s.jobs).filter((f) => f.includes('.secrets')), []);
  assert.deepEqual([...s.images.keys()], ['adw-e2e:others']);
  assert.equal(process.listenerCount('exit'), listeners);
}

test('every harness runs every task as adw e2e, with only env, home and askHuman as deps', async (t) => {
  const s = selftest(t, [], { harnesses: ['codex', 'claude-code'], repetitions: 2 });
  assert.equal(await s.start(), 0);
  assert.deepEqual(s.pairs(), ['codex/demo-todo', 'codex/demo-todo-dotnet', 'claude-code/demo-todo', 'claude-code/demo-todo-dotnet']);
  const [seen] = s.seen;
  assert.deepEqual(Object.keys(seen.deps).sort(), ['askHuman', 'env', 'home']);
  assert.deepEqual(seen.opts, { baseCommit: 'HEAD', ticket: 1, harness: 'codex', repetitions: 2, model: null, ticketFile: '/ticket.md', baseline: null,
    root: path.join(s.jobs, 'codex', 'demo-todo'), noInput: true, answers: null, reconfigure: false });
  assert.equal(seen.deps.env.CLAUDE_CODE_OAUTH_TOKEN, TOKEN);
  assert.ok(seen.deps.home.startsWith(s.jobs));
  assert.ok(seen.staged && seen.layer);
  assertClean(s);
});

test('the strict record, its report, the evidence and a summary of all pairs are written', async (t) => {
  const s = selftest(t);
  assert.equal(await s.start(), 0);
  const record = s.record('codex', 'demo-todo');
  assert.equal(record.trials[0].checks.spec_comment, 1);
  assert.deepEqual([record.task, record.harness, record.personaAnswers], ['demo-todo', 'codex', 0]);
  const dir = path.join(s.results, 'demo-todo', 'codex');
  for (const f of ['report.md', 'evidence/codex-1/ticket.md', 'evidence/codex-1/pr-head.bundle']) assert.ok(existsSync(path.join(dir, f)), f);
  assert.equal(existsSync(path.join(dir, 'persona-answers.json')), false);
  assert.match(readFileSync(path.join(s.results, 'summary.md'), 'utf8'), /demo-todo \| codex[\s\S]*demo-todo-dotnet \| codex/);
});

test('quota stops the whole self-test; an error only that task and harness', async (t) => {
  const s = selftest(t, [{ trials: [], aborted: 'error', error: 'codex-1: boom' }, {}, { trials: [], aborted: 'quota' }], { harnesses: ['codex', 'claude-code'] });
  assert.equal(await s.start(), 1);
  assert.deepEqual(s.pairs(), ['codex/demo-todo', 'codex/demo-todo-dotnet', 'claude-code/demo-todo']);
  assert.equal(s.record('codex', 'demo-todo').aborted, 'error');
  assert.equal(s.record('codex', 'demo-todo-dotnet').aborted, undefined);
  assert.equal(s.record('claude-code', 'demo-todo').aborted, 'quota');
  assertClean(s);
});

test('a usage limit of the persona, an error for the core, stops the self-test too', async (t) => {
  const s = selftest(t, [{ trials: [], aborted: 'error', error: QUOTA }]);
  assert.equal(await s.start(), 1);
  assert.equal(s.seen.length, 1);
  assert.match(s.lines.join('\n'), /usage limit/);
});

test('a run without a run folder is reported, the next task runs, exit 1', async (t) => {
  const s = selftest(t, [async () => ({ code: 1, runDir: null })]);
  assert.equal(await s.start(), 1);
  assert.equal(s.seen.length, 2);
  assert.match(s.lines.join('\n'), /✗ codex · demo-todo: .*nothing recorded/);
  assert.equal(existsSync(path.join(s.results, 'demo-todo')), false);
  assertClean(s);
});

test('a run folder without a run.json counts as nothing recorded', async (t) => {
  const s = selftest(t, [async (opts) => ({ code: 1, runDir: opts.root })]);
  assert.equal(await s.start(), 1);
  assert.equal(s.seen.length, 2);
  assert.match(s.lines.join('\n'), /✗ codex · demo-todo: .*nothing recorded/);
});

// `fn`, but its first call throws (after it ran, when `after`).
const failsOnce = (fn, message, { after = false } = {}) => {
  let n = 0;
  return (...a) => {
    if (n++) return fn(...a);
    if (after) fn(...a);
    throw new Error(message);
  };
};

test('a throw of the demo project, the image, the run or a missing login ends only that pair', async (t) => {
  const cases = {
    'no show-me': (deps) => ({ buildProject: failsOnce(deps.buildProject, `no show-me ${TOKEN}`) }),
    // The layer is built, but its tag never comes back.
    'compose config failed': (deps) => ({ ensureE2eImage: failsOnce(deps.ensureE2eImage, `compose config failed ${TOKEN}`, { after: true }) }),
    'invalid e2e config': (deps, runE2e) => ({ runE2e: failsOnce(runE2e, `invalid e2e config ${TOKEN}`) }),
  };
  for (const [message, over] of Object.entries(cases)) {
    const s = selftest(t, [], { deps: over });
    assert.equal(await s.start(), 1);
    assert.ok(s.lines.includes(`✗ codex · demo-todo: ${message} ***`), message);
    assert.deepEqual(s.pairs(), ['codex/demo-todo-dotnet']);
    assertClean(s);
  }
  // No OpenCode login here.
  const s = selftest(t, [], { harnesses: ['opencode', 'codex'] });
  assert.equal(await s.start(), 1);
  assert.match(s.lines.join('\n'), /✗ opencode · demo-todo: login missing/);
  assert.deepEqual(s.pairs(), ['codex/demo-todo', 'codex/demo-todo-dotnet']);
  assertClean(s);
});

test('exit code 130 of the core ends the self-test with 130, and so does an interrupt', async (t) => {
  for (const run of [async () => ({ code: 130, runDir: null }), async () => { throw new InterruptError('SIGINT'); }]) {
    const s = selftest(t, [run]);
    assert.equal(await s.start(), 130);
    assert.equal(s.seen.length, 1);
    assertClean(s);
  }
});

const probesOf = (s) => s.calls.filter((c) => c.argv.some((a) => a.startsWith('adw-probe-')));

test('the agent\'s model and login are probed once per harness, in the image of its first pair, before the run', async (t) => {
  const probedAtRun = [];
  const s = selftest(t, [(opts, d, b) => { probedAtRun.push(probesOf(b).length); return coreRun({ root: opts.root, harness: opts.harness }); }], { harnesses: ['codex', 'claude-code'] });
  assert.equal(await s.start(), 0);
  assert.deepEqual(probedAtRun, [1]);
  assert.deepEqual(probesOf(s).map((c) => ['codex', 'claude'].find((cli) => c.argv.includes(cli))), ['codex', 'claude']);
  assert.ok(probesOf(s).every((c) => c.argv.includes(LAYER)));
});

test('a failed probe ends its harness with one message and no further image; the next harness runs', async (t) => {
  const s = selftest(t, [], { harnesses: ['codex', 'claude-code'] });
  const built = [];
  const { ensureE2eImage } = s.deps;
  s.deps.ensureE2eImage = (a) => { built.push(path.relative(s.jobs, a.root)); return ensureE2eImage(a); };
  s.replies.probe = (args) => (args.includes('codex') ? { status: 1, stdout: '', stderr: `model not supported ${TOKEN}` } : undefined);
  assert.equal(await s.start(), 1);
  assert.deepEqual(s.pairs(), ['claude-code/demo-todo', 'claude-code/demo-todo-dotnet']);
  assert.deepEqual(built, ['codex/demo-todo', 'claude-code/demo-todo', 'claude-code/demo-todo-dotnet']);
  const said = s.lines.filter((l) => /codex/.test(l) && l.startsWith('✗'));
  assert.equal(said.length, 1);
  assert.match(said[0], /demo-todo, demo-todo-dotnet.*model not supported \*\*\*/);
  assertClean(s);
});

test('a usage limit in the probe stops the whole self-test, an interrupt ends it with 130', async (t) => {
  for (const [reply, code] of [[{ status: 1, stdout: '{"type":"turn.failed","error":{"message":"You\'ve hit your usage limit"}}\n', stderr: '' }, 1], [{ status: 130, stdout: '' }, 130]]) {
    const s = selftest(t, [], { harnesses: ['codex', 'claude-code'] });
    s.replies.probe = () => reply;
    assert.equal(await s.start(), code);
    assert.deepEqual([s.seen.length, probesOf(s).length], [0, 1]);
    assert.equal(/usage limit reached/.test(s.lines.join('\n')), code === 1);
    assertClean(s);
  }
});

test('a pair that fails before its probe leaves it to the next one', async (t) => {
  const s = selftest(t, [], { deps: (deps) => ({ buildProject: failsOnce(deps.buildProject, 'no show-me') }) });
  assert.equal(await s.start(), 1);
  assert.deepEqual([s.seen.length, probesOf(s).length], [1, 1]);
});

test('an image that was there before under the layer\'s tag stays', async (t) => {
  const s = selftest(t);
  s.images.set(LAYER, '/home/me/project');
  assert.equal(await s.start(), 0);
  assert.deepEqual([...s.images.keys()], ['adw-e2e:others', LAYER]);
  const removed = s.calls.filter((c) => c.argv[2] === 'rm').map((c) => c.argv[3]);
  assert.deepEqual(removed, TASKS.map((task) => projectImageTag(path.join(s.jobs, 'codex', task))));
});

test('an image that could not be removed is reported, and tried again when the process exits', async (t) => {
  const s = selftest(t, [], { tasks: ['demo-todo'] });
  const { exec } = s.deps;
  let busy = true;
  const start = () => runSelftest({ config: s.config, harnesses: ['codex'], tasks: ['demo-todo'], repetitions: 1, deps: { ...s.deps,
    runE2e: async ({ root, harness }) => coreRun({ root, harness }),
    exec: (cmd, args, opts) => (busy && args[1] === 'rm' && args[2] === LAYER ? { status: 1, stdout: '', stderr: 'image is being used' } : exec(cmd, args, opts)) } });
  assert.equal(await start(), 0);
  assert.ok(s.lines.includes(`! image ${LAYER} was not removed: image is being used`));
  assert.equal(process.listenerCount('exit'), listeners + 1);
  busy = false;
  process.listeners('exit').at(-1)();
  assertClean(s);
});

test('a failed judge is no abort: the result is written, not compared, the next task runs, exit 1', async (t) => {
  const unjudged = coreTrial('codex-1', { reward: null, acceptance: null, verifierError: 'verifier: x', judgeFailed: true });
  const s = selftest(t, [{ trials: [[unjudged, {}]] }]);
  earlier(s, 'demo-todo');
  assert.equal(await s.start(), 1);
  assert.equal(s.seen.length, 2);
  assert.equal(s.record('codex', 'demo-todo').trials[0].judgeFailed, true);
  assert.equal(existsSync(path.join(s.results, 'demo-todo', 'codex', 'compare.md')), false);
});

// An earlier result of codex on `task`, the baseline.
function earlier(s, task) {
  const dir = path.join(s.config.resultsDir, '2026-12-28T1200Z', task, 'codex');
  mkdirSync(dir, { recursive: true });
  const trial = { ...coreTrial('codex-1'), contract: 1, checks: { spec_comment: 1 } };
  writeFileSync(path.join(dir, 'run.json'), JSON.stringify({ schema: 2, task, harness: 'codex', fingerprint: { adw: { version: '0', sha: 'old' } }, trials: [trial],
    summary: { rewardRate: 1, checkRates: { spec_comment: 1 }, median: { tokens: 100, cost: 1, agent: 10 }, reviewMedian: {}, errorClasses: [], mcp: {} } }));
  return dir;
}

test('a complete result is compared with the newest baseline, an aborted one is not', async (t) => {
  const s = selftest(t, [{}, { trials: [], aborted: 'error', error: 'codex-1: boom' }]);
  const baseline = earlier(s, 'demo-todo');
  earlier(s, 'demo-todo-dotnet');
  assert.equal(await s.start(), 1);
  assert.match(readFileSync(path.join(s.results, 'demo-todo', 'codex', 'compare.md'), 'utf8'), new RegExp(`Baseline: \`${baseline}\``));
  assert.equal(existsSync(path.join(s.results, 'demo-todo-dotnet', 'codex', 'compare.md')), false);
});

test('the persona answers in the layer image with the staged login; its answers are kept as evidence, redacted', async (t) => {
  process.env.CONTEXT7_API_KEY = 'shell-key';
  t.after(() => delete process.env.CONTEXT7_API_KEY);
  const s = selftest(t, [async (opts, deps) => {
    await deps.askHuman('Soll ich?', 'Darf der Agent?');
    return coreRun({ root: opts.root, harness: opts.harness });
  }], { tasks: ['demo-todo'] });
  s.replies.persona = () => ({ status: 0, stdout: `${JSON.stringify({ type: 'result', result: `{"answer":"Ja ${TOKEN}"}` })}\n`, stderr: '' });
  assert.equal(await s.start(), 0);
  const call = s.calls.find((c) => c.argv.some((a) => a.startsWith('adw-persona-')));
  assert.ok(call.argv.includes(LAYER));
  assert.equal(call.env.CLAUDE_CODE_OAUTH_TOKEN, TOKEN);
  assert.equal(call.env.CONTEXT7_API_KEY, undefined);
  assert.equal(s.record('codex', 'demo-todo').personaAnswers, 1);
  assert.deepEqual(JSON.parse(readFileSync(path.join(s.results, 'demo-todo/codex/persona-answers.json'), 'utf8')), [{ question: 'Darf der Agent?', answer: 'Ja ***' }]);
});

test('the persona\'s answers survive a run that records nothing', async (t) => {
  for (const [end, code] of [[async () => ({ code: 1, runDir: null }), 1], [async () => { throw new Error('boom'); }, 1], [async () => ({ code: 130, runDir: null }), 130]]) {
    const s = selftest(t, [async (opts, deps) => { await deps.askHuman('Soll ich?', 'Darf der Agent?'); return end(); }], { tasks: ['demo-todo'] });
    s.replies.persona = () => ({ status: 0, stdout: `${JSON.stringify({ type: 'result', result: `{"answer":"Ja ${TOKEN}"}` })}\n`, stderr: '' });
    assert.equal(await s.start(), code);
    assert.deepEqual(JSON.parse(readFileSync(path.join(s.results, 'demo-todo/codex/persona-answers.json'), 'utf8')), [{ question: 'Darf der Agent?', answer: 'Ja ***' }]);
  }
});

test('a persona call that timed out leaves no container behind', async (t) => {
  const s = selftest(t, [async (opts, deps) => {
    await assert.rejects(deps.askHuman('Soll ich?', 'Darf der Agent?'), /timed out/);
    return coreRun({ root: opts.root, harness: opts.harness, trials: [], aborted: 'error', error: 'codex-1: persona: timed out' });
  }], { tasks: ['demo-todo'] });
  s.replies.persona = () => ({ status: null, error: Object.assign(new Error('x'), { code: 'ETIMEDOUT' }) });
  assert.equal(await s.start(), 1);
  const { argv } = s.calls.find((c) => c.argv.some((a) => a.startsWith('adw-persona-')));
  assert.ok(s.calls.some((c) => c.argv.join(' ') === `docker rm -f ${argv[argv.indexOf('--name') + 1]}`));
});

test('a bundle that holds a secret is not stored and makes the exit code 1', async (t) => {
  const s = selftest(t, [{ trials: [[coreTrial('codex-1'), { files: { 'leak.txt': TOKEN } }]] }]);
  assert.equal(await s.start(), 1);
  assert.equal(s.seen.length, 2);
  assert.match(s.lines.join('\n'), /✗ codex · demo-todo: codex-1: .*a secret occurs in the PR history/);
  assert.equal(existsSync(path.join(s.results, 'demo-todo/codex/evidence/codex-1/pr-head.bundle')), false);
});

// Blocks the evidence folder of codex-1 with a file of its name.
const blockEvidence = (b) => put(b.results, 'demo-todo/codex/evidence/codex-1', '');

test('evidence that cannot be written costs only its own trial, and hides no usage limit', async (t) => {
  const trials = ['codex-1', 'codex-2'].map((id) => [coreTrial(id), {}]);
  for (const [aborted, runs] of [[null, 2], ['quota', 1]]) {
    const s = selftest(t, [(opts, d, b) => { blockEvidence(b); return coreRun({ root: opts.root, harness: 'codex', trials, aborted }); }]);
    assert.equal(await s.start(), 1);
    assert.equal(s.seen.length, runs);
    assert.match(s.lines.join('\n'), /✗ codex · demo-todo: codex-1: evidence not stored/);
    assert.ok(existsSync(path.join(s.results, 'demo-todo/codex/evidence/codex-2/pr-head.bundle')));
    assert.equal(s.record('codex', 'demo-todo').trials.length, 2);
  }
});

test('a result the internal checks cannot be read from is kept as the core left it, and hides no usage limit', async (t) => {
  for (const [aborted, runs] of [[null, 2], ['quota', 1]]) {
    const s = selftest(t, [(opts) => {
      const r = coreRun({ root: opts.root, harness: 'codex', aborted, error: `x ${TOKEN}` });
      const file = path.join(r.runDir, 'run.json');
      const run = JSON.parse(readFileSync(file, 'utf8'));
      writeFileSync(file, JSON.stringify({ ...run, trials: [...run.trials, null] }));
      return r;
    }]);
    assert.equal(await s.start(), 1);
    assert.equal(s.seen.length, runs);
    const kept = path.join(s.results, 'demo-todo/codex/core-run.json');
    const said = s.lines.find((l) => l.startsWith('✗ codex · demo-todo: '));
    assert.ok(said.includes('internal checks failed') && said.includes(kept) && said.includes(s.jobs), said);
    assert.deepEqual([JSON.parse(readFileSync(kept, 'utf8')).trials[0].id, JSON.parse(readFileSync(kept, 'utf8')).error], ['codex-1', 'x ***']);
    // No strict result, so nothing takes it for one.
    assert.equal(existsSync(path.join(s.results, 'demo-todo/codex/run.json')), false);
  }
});

test('the jobs folder keeps the run with its logs, without secrets', async (t) => {
  let log;
  const s = selftest(t, [async (opts) => {
    log = path.join(opts.root, 'agent.log');
    writeFileSync(log, `token ${TOKEN}\n`);
    return coreRun({ root: opts.root, harness: opts.harness });
  }]);
  assert.equal(await s.start(), 0);
  assert.equal(readFileSync(log, 'utf8'), 'token ***\n');
});

test('the fingerprint has the checkout\'s state of the start, not that of the results it wrote', async (t) => {
  const s = selftest(t);
  s.replies.status = () => ({ status: 0, stdout: existsSync(s.results) || existsSync(s.jobs) ? ' M x\n' : '', stderr: '' });
  assert.equal(await s.start(), 0);
  for (const task of TASKS) {
    const { sha, dirty } = s.record('codex', task).fingerprint.adw;
    assert.deepEqual([sha, dirty], ['abc123', false]);
  }
});

test('the calibration of the verifier hash holds for a run: the demo project judges with the hash of e2e/config.json', (t) => {
  const { config, deps, jobs, remove } = makeBench();
  t.after(remove);
  const { root } = deps.buildProject({ task: 'demo-todo', harness: 'codex', dir: path.join(jobs, 'codex/demo-todo') });
  const criteria = [{ id: 'AC1', text: 'a' }];
  assert.equal(verifierHash({ config: loadLocalConfig(root), criteria }), verifierHash({ config, criteria }));
});

// A self-test in a process of its own. `deps` is source: the stub under test calls `ready()` when the signal may come.
function child(t, deps) {
  const b = makeBench();
  t.after(b.remove);
  const url = (f) => JSON.stringify(new URL(f, import.meta.url).href);
  const script = path.join(b.tmp, 'child.mjs');
  writeFileSync(script, `
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { exitOnSignal } from ${url('./bench.mjs')};
import { runSelftest } from ${url('./run.mjs')};
import { makeBench } from ${url('./fixtures/bench.mjs')};
const b = makeBench();
const note = (s) => appendFileSync(${JSON.stringify(path.join(b.tmp, 'notes'))}, s + '\\n');
// Registered last, so it sees what the self-test's own exit hook left.
const ready = () => { process.on('exit', (code) => note('exit ' + code + ' secrets ' + b.staged('codex') + ' images ' + [...b.images.keys()].join() + ' log ' + existsSync(b.jobs + '/codex/demo-todo/log'))); note('ready'); };
exitOnSignal();
const { buildProject } = b.deps;
note('started ' + b.tmp);
await runSelftest({ config: b.config, harnesses: ['codex'], tasks: ['demo-todo', 'demo-todo-dotnet'], repetitions: 1, deps: { ...b.deps, ${deps} } });
note('returned');
`);
  const p = spawn(process.execPath, [script], { detached: true, stdio: ['ignore', 'ignore', 'inherit'] });
  const notes = () => { try { return readFileSync(path.join(b.tmp, 'notes'), 'utf8').trim().split('\n'); } catch { return []; } };
  t.after(() => { const dir = notes()[0]?.split(' ')[1]; if (dir) rmSync(dir, { recursive: true, force: true }); });
  const closed = new Promise((resolve) => p.on('close', resolve));
  const until = async (line) => {
    for (let i = 0; i < 400 && !notes().includes(line); i++) await new Promise((r) => setTimeout(r, 25));
    assert.ok(notes().includes(line), `child never said "${line}": ${notes().join(' | ')}`);
  };
  return { p, notes, closed, until };
}
const posix = { skip: process.platform === 'win32' && 'no POSIX signals on Windows' };
const CLEAN = 'exit 130 secrets false images adw-e2e:others';

test('Ctrl-C during a run: the core removes its containers first, then logins and images go', posix, async (t) => {
  // The core's contract: its own handler tears down and exits.
  const c = child(t, `runE2e: ({ root }) => {
    writeFileSync(root + '/log', 'x');
    process.on('SIGINT', () => { note('core teardown, staged ' + b.staged('codex')); process.exit(130); });
    ready();
    return new Promise(() => setInterval(() => {}, 1000));
  }`);
  await c.until('ready');
  process.kill(c.p.pid, 'SIGINT');
  assert.equal(await c.closed, 130);
  assert.deepEqual(c.notes().slice(2), ['core teardown, staged true', `${CLEAN} log true`]);
});

test('Ctrl-C and SIGTERM while the demo project is built: exit 130, no further task', posix, async (t) => {
  for (const signal of ['SIGINT', 'SIGTERM']) {
    const c = child(t, `buildProject: (a) => {
      buildProject(a);
      ready();
      const r = spawnSync('sleep', ['20']);
      note('build ' + (r.signal ?? r.status));
      throw new Error('init failed');
    }, runE2e: () => note('must not run')`);
    await c.until('ready');
    await new Promise((r) => setTimeout(r, 150));
    // Like a terminal: the whole process group gets it.
    process.kill(-c.p.pid, signal);
    assert.equal(await c.closed, 130);
    assert.deepEqual(c.notes().slice(2), [`build ${signal}`, `${CLEAN} log false`]);
  }
});
