import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { InterruptError } from '../lib/llm.mjs';
import { walk } from '../lib/fsutil.mjs';
import { loadConfig } from '../lib/config.mjs';
import { calibrate, rejudged, verify } from './judge.mjs';
import { runSelftest } from './run.mjs';
import { criteriaOf } from './results.mjs';
import { LAYER, TOKEN, coreRun, coreTrial, makeBench } from './fixtures/bench.mjs';

const RUBRIC = Object.keys(loadConfig().review.criteria);
// What the judges say about a PR head; `fail` lists criteria.
const verdict = ({ criteria, fail = [], error = null, score = 5 }) => ({
  acceptanceCriteria: Object.fromEntries(criteria.map(({ id }) => [id, error ? null : fail.includes(id) ? 'fail' : 'pass'])),
  acceptanceEvidence: error ? null : Object.fromEntries(criteria.map(({ id }) => [id, `saw ${TOKEN}`])),
  acceptance: error ? null : (criteria.length - fail.length) / criteria.length, verifierError: error,
  review: Object.fromEntries(RUBRIC.map((k) => [k, score])), reviewReasons: {}, reviewError: null });
const UNJUDGED = { reward: null, acceptance: null, acceptanceCriteria: { AC1: null }, verifierError: 'verifier: x', judgeFailed: true };
const QUOTA = "verifier (claude-code): quota: You've hit your session limit";
const listeners = process.listenerCount('exit');

// A stored result of claude-code on demo-todo with `trials`, written by the real run command, and verify on it. `judge` answers postVerify.
async function stored(t, trials, judge = verdict) {
  const b = makeBench();
  t.after(b.remove);
  await runSelftest({ config: b.config, harnesses: ['claude-code'], tasks: ['demo-todo'], repetitions: 1,
    deps: { ...b.deps, runE2e: async ({ root, harness }) => coreRun({ root, harness, trials }) } });
  b.calls.length = 0; b.lines.length = 0;
  const dir = path.join(b.results, 'demo-todo', 'claude-code');
  const judged = [];
  const deps = { ...b.deps, now: () => '2026-12-30T0900Z', postVerify: (a) => { judged.push(a); return judge(a, judged.length); } };
  return { ...b, dir, judged, deps, record: () => JSON.parse(readFileSync(path.join(dir, 'run.json'), 'utf8')),
    verify: (trialId, over = {}) => verify({ config: b.config, harnessDir: dir, trialId, deps: { ...deps, ...over } }) };
}
function assertClean(b) {
  assert.deepEqual([...b.images.keys()], ['adw-e2e:others']);
  assert.deepEqual(walk(b.config.jobsDir).filter((f) => f.includes('.secrets')), []);
  assert.equal(process.listenerCount('exit'), listeners);
}

test('verify judges a stored bundle in the demo project\'s container and clears the failed judge', async (t) => {
  const b = await stored(t, [[coreTrial('claude-code-1', UNJUDGED), {}]]);
  assert.equal(b.record().trials[0].judgeFailed, true);
  assert.equal(await b.verify(), 0);
  const [{ bundle, spec, summary, criteria, config, mountPoints, buildArgs }] = b.judged;
  assert.equal(bundle, path.join(b.dir, 'evidence/claude-code-1/pr-head.bundle'));
  assert.match(spec, /^Approved Spec\n/);
  assert.match(summary, /^Implementation Summary\n/);
  assert.deepEqual(criteria, criteriaOf(b.config));
  assert.deepEqual([config.verifier.harness, config.review.harness, mountPoints], ['claude-code', 'claude-code', []]);
  const argv = buildArgs({ name: 'r', checkout: '/c', readOnly: true, argv: ['claude'] });
  assert.ok(argv.includes(LAYER) && argv.includes('CLAUDE_CODE_OAUTH_TOKEN') && !argv.includes('CLAUDE_CODE_SUBAGENT_MODEL'));

  const { trials: [trial], summary: totals, fingerprint } = b.record();
  assert.deepEqual(['judgeFailed' in trial, trial.acceptance, trial.contract, trial.reward, trial.verifierError], [false, 1, 1, 1, null]);
  assert.equal(totals.rewardRate, 1);
  assert.equal(fingerprint.models.verifier, `claude-code/${b.config.verifier.model}`);
  assert.equal(fingerprint.roles.verifier.model, b.config.verifier.model);
  assert.match(fingerprint.verifierHash, /^[0-9a-f]{64}$/);
  assert.match(readFileSync(path.join(b.dir, 'evidence/claude-code-1/acceptance.json'), 'utf8'), /saw \*\*\*/);
  assert.match(readFileSync(path.join(b.dir, '..', '..', 'summary.md'), 'utf8'), /demo-todo \| claude-code \| 1 /);
  assert.equal(/judge failed/.test(readFileSync(path.join(b.dir, 'report.md'), 'utf8')), false);
  assertClean(b);
});

test('verify keeps the reward strict: a failed internal check still costs it', async (t) => {
  const b = await stored(t, [[coreTrial('claude-code-1', UNJUDGED), { ticket: '---\nstatus: new\n---\n\nScope.\n' }]]);
  assert.equal(await b.verify(), 0);
  const [trial] = b.record().trials;
  assert.deepEqual([trial.acceptance, trial.reward], [1, 0]);
});

test('verify --trial judges only that trial; a judge that fails again leaves it unjudged, exit 1', async (t) => {
  const trials = ['claude-code-1', 'claude-code-2'].map((id) => [coreTrial(id, UNJUDGED), {}]);
  const b = await stored(t, trials, ({ criteria }) => verdict({ criteria, error: `verifier: broken ${TOKEN}` }));
  assert.equal(await b.verify('claude-code-2'), 1);
  assert.equal(b.judged.length, 1);
  assert.deepEqual(b.record().trials.map((x) => [x.judgeFailed, x.verifierError]), [[true, 'verifier: x'], [true, 'verifier: broken ***']]);
  assert.match(b.lines.join('\n'), /claude-code-2: verifier: broken \*\*\*/);
});

test('verify writes nothing when a usage limit stops it', async (t) => {
  const trials = ['claude-code-1', 'claude-code-2'].map((id) => [coreTrial(id, UNJUDGED), {}]);
  const b = await stored(t, trials, ({ criteria }, n) => verdict({ criteria, error: n === 2 ? QUOTA : null }));
  const before = readFileSync(path.join(b.dir, 'run.json'), 'utf8');
  assert.equal(await b.verify(), 1);
  assert.equal(readFileSync(path.join(b.dir, 'run.json'), 'utf8'), before);
  assert.match(b.lines.join('\n'), /usage limit/);
  assertClean(b);
});

test('verify refuses Harbor results, other schemas and paths that hold no result, before it builds anything', async (t) => {
  const b = await stored(t, [[coreTrial('claude-code-1'), {}]]);
  const record = b.record();
  const refuses = async (over, re, trialId) => {
    writeFileSync(path.join(b.dir, 'run.json'), JSON.stringify({ ...record, ...over }));
    await assert.rejects(b.verify(trialId, { buildProject: () => assert.fail('built') }), (e) => e.usage === true && re.test(e.message), String(re));
  };
  await refuses({ fingerprint: { ...record.fingerprint, harbor: { version: '0.24.0' } } }, /Harbor/);
  await refuses({ schema: 1 }, /schema 1/);
  await refuses({ task: 'demo-todo-dotnet' }, /demo-todo-dotnet/);
  await refuses({}, /no trial claude-code-9/, 'claude-code-9');
  await assert.rejects(verify({ config: b.config, harnessDir: b.tmp, deps: b.deps }), (e) => e.usage === true && /no run\.json/.test(e.message));
});

test('verify removes the judges\' container, image and logins after a throw and an interrupt', async (t) => {
  for (const [error, outcome] of [[new Error(`boom ${TOKEN}`), 1], [new InterruptError('SIGINT'), null]]) {
    const b = await stored(t, [[coreTrial('claude-code-1', UNJUDGED), {}]], (a) => {
      a.buildArgs({ name: 'v', checkout: '/checkout', argv: ['claude'] });
      throw error;
    });
    const { exec } = b.deps;
    const up = (cmd, args, o) => (cmd === 'npx' ? { ...exec(cmd, args, o), stdout: JSON.stringify({ outcome: 'success', containerId: 'cid-1', remoteUser: 'dev', remoteWorkspaceFolder: '/workspace' }) } : exec(cmd, args, o));
    if (outcome === null) await assert.rejects(b.verify(undefined, { exec: up }), InterruptError);
    else {
      assert.equal(await b.verify(undefined, { exec: up }), outcome);
      assert.match(b.lines.join('\n'), /✗ .*boom \*\*\*/);
    }
    const argvs = b.calls.map((c) => c.argv.join(' '));
    const removed = argvs.indexOf('docker rm -f -v cid-1');
    assert.ok(removed > 0 && removed < argvs.indexOf(`docker image rm ${LAYER}`));
    const upCall = b.calls.find((c) => c.argv[0] === 'npx');
    assert.equal(upCall.env.CLAUDE_CODE_OAUTH_TOKEN, TOKEN);
    assertClean(b);
  }
});

test('a second Ctrl-C, during the removal of the judges\' container, leaves neither container nor image', async (t) => {
  const b = await stored(t, [[coreTrial('claude-code-1', UNJUDGED), {}]], (a) => {
    a.buildArgs({ name: 'v', checkout: '/checkout', argv: ['claude'] });
    throw new InterruptError('SIGINT');
  });
  const { exec } = b.deps;
  const containers = new Set(); const hit = new Set();
  const cut = (cmd, args, o) => {
    if (cmd === 'npx') { containers.add('cid-1'); return { status: 0, stdout: JSON.stringify({ outcome: 'success', containerId: 'cid-1', remoteUser: 'dev', remoteWorkspaceFolder: '/workspace' }), stderr: '' }; }
    const removal = args[0] === 'rm' || (args[0] === 'image' && args[1] === 'rm');
    // Ctrl-C reaches the docker client of every removal once.
    if (removal && !hit.has(args.join(' '))) { hit.add(args.join(' ')); return { status: null, signal: 'SIGINT', stdout: '', stderr: '' }; }
    if (args[0] === 'rm') containers.delete(args.at(-1));
    return exec(cmd, args, o);
  };
  await assert.rejects(b.verify(undefined, { exec: cut }), InterruptError);
  assert.deepEqual([...containers], []);
  assertClean(b);
});

test('rejudged: a limit of the earlier judges goes with them, one of the agent stays', () => {
  const pv = verdict({ criteria: [{ id: 'AC1' }] });
  const trial = (bridge) => ({ ...coreTrial('x-1', UNJUDGED), contract: 1, errors: { bridge, quota: true } });
  assert.equal(rejudged(trial(null), pv).errors.quota, false);
  assert.equal(rejudged(trial('quota'), pv).errors.quota, true);
});

test('calibrate judges every variant and stores the calibration that later runs find', async (t) => {
  const b = makeBench();
  t.after(b.remove);
  const shared = JSON.parse(readFileSync(new URL('../tasks/_shared/calibration/expected.json', import.meta.url), 'utf8'));
  const seen = [];
  const judge = ({ criteria, bundle, spec, summary, onTranscript }) => {
    const variant = path.basename(bundle, '.bundle');
    seen.push(variant);
    assert.ok(existsSync(bundle) && spec.startsWith('## Approved Spec') && summary);
    onTranscript('verifier', `line ${TOKEN}`);
    return verdict({ criteria, fail: shared[variant].fail, score: variant === 'messy' ? 1 : 5 });
  };
  const deps = { ...b.deps, postVerify: judge };
  assert.equal(await calibrate({ config: b.config, tasks: ['demo-todo'], runs: 2, deps }), 0);
  assert.deepEqual(seen, [...Object.keys(shared), ...Object.keys(shared)]);
  const dir = path.join(b.config.resultsDir, 'calibration/demo-todo/2026-12-29T1200Z');
  assert.equal(JSON.parse(readFileSync(path.join(dir, 'calibration.json'), 'utf8')).pass, true);
  assert.ok(existsSync(path.join(dir, 'report.md')));
  assert.equal(readFileSync(path.join(b.config.jobsDir, 'calibrate-2026-12-29T1200Z/demo-todo/messy-run2-verifier.jsonl'), 'utf8'), 'line ***');
  assertClean(b);
  // The next run no longer warns, and a run judged with this hash is calibrated.
  await runSelftest({ config: b.config, harnesses: ['codex'], tasks: ['demo-todo'], repetitions: 1, deps: { ...b.deps, now: () => '2026-12-30T0900Z', runE2e: async () => ({ code: 1, runDir: null }) } });
  assert.equal(b.lines.some((l) => /not calibrated/.test(l)), false);
});

test('calibrate: a failed calibration exits 1, a usage limit stops it with nothing written, a throw ends only its task', async (t) => {
  const run = async (judge, over = {}) => {
    const b = makeBench();
    t.after(b.remove);
    const seen = [];
    const code = await calibrate({ config: b.config, tasks: ['demo-todo', 'demo-todo-dotnet'], runs: 1, deps: { ...b.deps, postVerify: (a) => { seen.push(a); return judge(a); }, ...over(b.deps) } });
    assertClean(b);
    const written = walk(path.join(b.config.resultsDir, 'calibration')).filter((f) => f.endsWith('calibration.json')).length;
    return { code, written, calls: seen.length, lines: b.lines.join('\n') };
  };
  const wrong = await run((a) => verdict(a), () => ({}));
  assert.deepEqual([wrong.code, wrong.written], [1, 2]);
  const quota = await run((a) => verdict({ ...a, error: QUOTA }), () => ({}));
  assert.deepEqual([quota.code, quota.written, quota.calls], [1, 0, 1]);
  let n = 0;
  const thrown = await run((a) => verdict(a), ({ buildProject }) => ({ buildProject: (a) => { if (n++ === 0) throw new Error('no show-me'); return buildProject(a); } }));
  assert.deepEqual([thrown.code, thrown.written], [1, 1]);
  assert.match(thrown.lines, /✗ demo-todo: no show-me/);
});
