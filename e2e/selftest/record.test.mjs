import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { compareRuns } from '../lib/compare.mjs';
import { loadConfig } from '../lib/config.mjs';
import { diffFingerprints } from '../lib/fingerprint.mjs';
import { renderRunReport } from '../lib/report.mjs';
import { loadLocalConfig } from '../local/config.mjs';
import { layerTag, projectImageTag } from '../local/image.mjs';
import { localFingerprint, writeRun } from '../local/record.mjs';
import { ticketDir } from '../local/store.mjs';
import { CHECKS, collectInternals } from './checks.mjs';
import { e2eBlock } from './project.mjs';
import { selftestFingerprint, strictRecord, writeEvidence } from './record.mjs';
import { PR, TICKET, git, makeEmptyTrial, makeTrial, put } from './fixtures/trial.mjs';

const config = loadConfig();
const role = (model) => ({ harness: 'claude-code', model, cliVersion: '1' });
const CORE_FINGERPRINT = { adw: { version: '0.50.0', sha: null }, baseCommit: 'c0ffee', image: { ref: 'r', id: 'i', e2e: 'e' },
  roles: { agent: role('a'), answerer: role('b'), verifier: role('b'), review: role('b') },
  models: { target: 'claude-code/a', answerer: 'claude-code/b', verifier: 'claude-code/b', review: 'claude-code/b' },
  ticket: 't', answers: 'an', acceptance: 'ac', verifierHash: 'vh', language: 'de', e2eSection: 's', config: 'c' };
const trial = (n, over = {}) => ({ id: `claude-code-${n}`, reward: 1, ownTests: 1, acceptance: 1, acceptanceCriteria: { AC1: 'pass' }, verifierError: null,
  review: { scope: 5 }, reviewReasons: {}, reviewError: null, durations: { agent: 10 }, tokens: { total: 100 }, cost: 1,
  errors: { bridge: null, tool: 0, timeout: false, quota: false, 'no-branch': null }, humanAsked: 0, nudged: 0, ...over });
const failedCheck = TICKET.replace('## Cost Summary', '## Notes');

const tmp = (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'adw-selftest-record-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

// `trials` are [record, makeTrial options] pairs; null options leave the trial folder empty of any delivery.
function coreRun(t, trials, over = {}) {
  const runDir = tmp(t);
  for (const [rec, opts] of trials) (opts ? makeTrial : makeEmptyTrial)(path.join(runDir, rec.id), opts ?? undefined);
  const run = writeRun({ runDir, ticket: 1, fingerprint: CORE_FINGERPRINT, trials: trials.map(([rec]) => rec), aborted: null, ...over });
  return { run, runDir };
}
const strict = ({ run, runDir }, over = {}) => strictRecord({ run, runDir, task: 'demo-todo', harness: 'claude-code', config, calibration: '2026-12-29T0900Z',
  asked: [], fingerprint: { adw: { version: '0.50.0', sha: 'abc' } }, ...over });

test('strictRecord: one failed internal check costs the reward the outcome earned', (t) => {
  const core = coreRun(t, [[trial(1), { ticket: failedCheck }], [trial(2), {}]]);
  const { run } = core;
  const record = strict(core, { asked: [{ question: 'q', answer: 'a' }] });
  assert.equal(run.trials[0].reward, 1);
  assert.equal(record.trials[0].reward, 0);
  assert.ok(record.trials[0].contract < 1);
  assert.equal(record.trials[0].checks.cost_comment, 0);
  assert.deepEqual(Object.keys(record.trials[1].checks), CHECKS);
  assert.deepEqual([record.trials[1].contract, record.trials[1].reward, record.trials[1].prOpened], [1, 1, true]);
  // Recomputed, not taken from the core's run.
  assert.deepEqual([run.summary.rewardRate, record.summary.rewardRate, record.summary.checkRates.cost_comment], [1, 0.5, 0.5]);
  assert.equal(run.trials[0].checks, undefined, 'the core\'s run stays as it is');

  assert.deepEqual([record.schema, record.task, record.harness, record.calibration, record.personaAnswers], [2, 'demo-todo', 'claude-code', '2026-12-29T0900Z', 1]);
  assert.deepEqual(record.fingerprint, { adw: { version: '0.50.0', sha: 'abc' } });
  assert.deepEqual(record.config, { model: config.harnesses['claude-code'].model, subagentModel: config.harnesses['claude-code'].subagentModel, reasoningEffort: null });
  for (const k of ['local', 'aborted', 'error']) assert.equal(k in record, false, k);
  assert.equal(compareRuns(record, record, config.thresholds).verdict, 'same');
});

test('strictRecord: a trial without a PR leaves its checks unscored and is counted in the report', (t) => {
  const record = strict(coreRun(t, [[trial(1), { prs: [] }], [trial(2), { prs: [{ ...PR, branch: 'other' }] }]]));
  assert.deepEqual(record.trials.map((x) => [x.prOpened, x.checks.pr_draft, x.reward]), [[false, null, 1], [true, null, 1]]);
  assert.match(renderRunReport(record), /Pull request opened in 1 of 2 trials · questions the persona answered: 0/);
});

test('strictRecord: a failed judge is not scored 0; a failed check still is', (t) => {
  const unjudged = { reward: null, acceptance: null, acceptanceCriteria: { AC1: null }, verifierError: 'verifier: x', judgeFailed: true };
  const record = strict(coreRun(t, [[trial(1, unjudged), {}], [trial(2, unjudged), { ticket: failedCheck }]]));
  assert.deepEqual(record.trials.map((x) => [x.reward, x.acceptance, x.judgeFailed]), [[null, null, true], [0, null, true]]);
  assert.equal(record.summary.checkRates.acceptance, null);
});

test('strictRecord: an aborted run stays aborted, with its reason and its finished trials', (t) => {
  const dead = trial(2, { reward: 0, acceptance: 0, errors: { ...trial(2).errors, quota: true } });
  const quota = strict(coreRun(t, [[trial(1), {}], [dead, null]], { aborted: 'quota' }));
  assert.equal(quota.aborted, 'quota');
  assert.deepEqual(quota.trials.map((x) => x.reward), [1, 0]);
  assert.equal(quota.trials[1].prOpened, false);
  const none = strict(coreRun(t, [], { aborted: 'error', error: 'claude-code-1: persona: empty answer' }));
  assert.deepEqual([none.aborted, none.error, none.trials, none.summary.rewardRate], ['error', 'claude-code-1: persona: empty answer', [], null]);
});

test('strictRecord: a usage limit of the persona aborts as quota, like the core\'s own', (t) => {
  const record = strict(coreRun(t, [], { aborted: 'error', error: "claude-code-1: persona (claude-code): quota: You've hit your session limit" }));
  assert.equal(record.aborted, 'quota');
});

test('selftestFingerprint: the core\'s without the base commit and the answers, plus this checkout\'s state', (t) => {
  const root = tmp(t);
  makeTrial(root);
  // The state at the start of the run: by now its own results make the checkout dirty.
  const adw = { version: '0.50.0', sha: 'abc123', dirty: false };
  const fingerprint = (harness, task = 'demo-todo') => selftestFingerprint({ run: { fingerprint: CORE_FINGERPRINT }, config, task, harness, root: path.join(root, 'work'), adw });
  const fp = fingerprint('claude-code');
  assert.equal('baseCommit' in fp, false);
  assert.deepEqual(fp.image, { id: 'i', e2e: 'e' });
  assert.equal('answers' in fp, false);
  for (const k of ['roles', 'ticket', 'acceptance', 'verifierHash', 'language', 'e2eSection', 'config']) assert.deepEqual(fp[k], CORE_FINGERPRINT[k], k);
  assert.deepEqual(fp.adw, adw);
  assert.match(fp.skill.claude, /^[0-9a-f]{64}$/);
  assert.equal(fingerprint('vibe').skill.vibe, fp.skill.codex);
  const inventory = JSON.parse(readFileSync(path.join(config.root, 'docker/tools/inventory.json'), 'utf8'));
  assert.equal(fp.superpowers, inventory.sourceRevisions.superpowers);
  assert.deepEqual(fp.acp, inventory.e2eNpmPackages);
  assert.deepEqual(fp.models, { ...CORE_FINGERPRINT.models, subagents: config.harnesses['claude-code'].subagentModel, reasoningEffort: null });
  assert.equal(fingerprint('codex').models.reasoningEffort, 'high');
  assert.notEqual(fp.task, fingerprint('claude-code', 'demo-todo-dotnet').task);
});

test('selftestFingerprint: two runs of one checkout do not differ, whatever their project paths and the persona\'s answers', (t) => {
  // The core's own fingerprint of a demo project, as runE2e builds it.
  const print = (root, answers) => {
    const work = makeTrial(root, {});
    put(work, '.adw/project.json', JSON.stringify({ harnesses: ['codex', 'claude-code'], e2e: e2eBlock({ config, task: 'demo-todo', harness: 'codex' }) }));
    const store = ticketDir(work, 1);
    for (const f of ['ticket.md', 'acceptance.md']) put(store, f, f);
    put(store, 'answers.json', answers);
    const fingerprint = localFingerprint({ image: projectImageTag(work), imageId: 'sha256:1', e2eImage: layerTag('sha256:1', 'layer'), cliVersions: { codex: '1' },
      baseCommit: git('-C', work, 'rev-parse', 'HEAD').trim(), dir: store, config: loadLocalConfig(work, { harness: 'codex' }), verifierHash: 'vh', language: 'de', e2eSection: 's' });
    return { fingerprint, strict: selftestFingerprint({ run: { fingerprint }, config, task: 'demo-todo', harness: 'codex', root: work, adw: { sha: 'x' } }) };
  };
  const [a, b] = [print(tmp(t), 'tracked'), print(tmp(t), 'tracked, and one of the persona')];
  assert.notEqual(a.fingerprint.answers, b.fingerprint.answers);
  assert.notEqual(a.fingerprint.image.ref, b.fingerprint.image.ref);
  assert.deepEqual(diffFingerprints(a.strict, b.strict), []);
  assert.deepEqual(a.strict.image, { id: 'sha256:1', e2e: layerTag('sha256:1', 'layer') });
});

test('selftestFingerprint: the code hash covers the core and the self-test, not tests and fixtures; the task hash only tracked files', (t) => {
  const root = tmp(t);
  const seed = 'e2e/tasks/demo-todo/repo';
  for (const f of ['e2e/lib/a.mjs', 'e2e/local/b.mjs', 'e2e/selftest/c.mjs', `${seed}/app.mjs`, 'e2e/tasks/_shared/ticket.md']) put(root, f, 'x');
  put(root, 'package.json', '{"version":"1.0.0"}');
  put(root, 'docker/tools/inventory.json', '{"sourceRevisions":{"superpowers":"s"},"e2eNpmPackages":{}}');
  git('init', '-q', '--template=', root);
  git('-C', root, 'add', '-A');
  const print = () => {
    const fp = selftestFingerprint({ run: { fingerprint: CORE_FINGERPRINT }, config: { ...config, root }, task: 'demo-todo', harness: 'codex', root, adw: { sha: 'x' } });
    return [fp.code, fp.task];
  };
  let before = print();
  const step = (file, changes) => {
    put(root, file, 'changed');
    const after = print();
    assert.deepEqual(after.map((h, i) => h !== before[i]), changes, file);
    before = after;
  };
  for (const f of ['e2e/lib/a.mjs', 'e2e/local/b.mjs', 'e2e/selftest/c.mjs']) step(f, [true, false]);
  for (const f of ['e2e/selftest/c.test.mjs', 'e2e/lib/fixtures/f.mjs']) step(f, [false, false]);
  for (const f of [`${seed}/app.mjs`, 'e2e/tasks/_shared/ticket.md']) step(f, [false, true]);
  // Untracked.
  step('e2e/tasks/demo-todo/notes.md', [false, false]);
});

// The results writer of run.mjs, without its redaction: writeEvidence redacts on its own.
const write = (file, text) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };
function evidence(t, opts, { secrets = ['sk-secret-1'], rec = {} } = {}) {
  const runDir = tmp(t);
  const trialDir = path.join(runDir, 'claude-code-1');
  (opts ? makeTrial : makeEmptyTrial)(trialDir, opts ?? undefined);
  put(trialDir, 'own-tests.txt', 'ok sk-secret-1\n');
  put(trialDir, 'acceptance.json', '{"evidence":{"AC1":"saw sk-secret-1"}}\n');
  put(trialDir, 'review.json', '{"scores":{"scope":5}}\n');
  const dir = path.join(runDir, 'evidence', 'claude-code-1');
  const facts = collectInternals({ trialDir, harness: 'claude-code', ticket: 1 });
  const r = writeEvidence({ runDir, trial: trial(1, { checks: { spec_comment: 1 }, ...rec }), facts, dir, write, secrets });
  const read = (f) => readFileSync(path.join(dir, f), 'utf8');
  return { r, dir, trialDir, read };
}

test('writeEvidence stores what explains the trial, and the bundle verify judges', (t) => {
  const { r, dir, trialDir, read } = evidence(t, {}, { rec: { checks: { spec_comment: 1, pr_draft: null, host_pushed: 0 } } });
  assert.equal(r.bundleStored, true);
  assert.deepEqual(readdirSync(dir).sort(), ['acceptance.json', 'notes.txt', 'own-tests.txt', 'pr-head.bundle', 'pr.diff', 'pulls.json', 'review.json', 'ticket.md']);
  assert.equal(read('ticket.md'), TICKET);
  assert.deepEqual(JSON.parse(read('pulls.json')), [PR]);
  assert.match(read('pr.diff'), /^diff --git a\/src\/app\.mjs/m);
  assert.equal(read('notes.txt'), 'pr_draft: not checked\nhost_pushed: failed\n');
  assert.deepEqual(readFileSync(path.join(dir, 'pr-head.bundle')), readFileSync(path.join(trialDir, 'pr-head.bundle')));
});

test('a bundle with a secret in its history is not stored, and no text file holds the secret', (t) => {
  const { r, dir, read } = evidence(t, { ticket: `${TICKET}\nsk-secret-1\n`, prs: [{ ...PR, title: '1: sk-secret-1' }] });
  assert.equal(r.bundleStored, false);
  assert.match(r.bundleError, /secret/);
  assert.equal(existsSync(path.join(dir, 'pr-head.bundle')), false);
  for (const f of ['ticket.md', 'pulls.json', 'pr.diff', 'own-tests.txt', 'acceptance.json']) {
    assert.ok(read(f).includes('***') && !read(f).includes('sk-secret-1'), f);
  }
});

test('writeEvidence: a trial without a delivery has no bundle, which is no error; an unreadable bundle is one', (t) => {
  const none = evidence(t, null);
  assert.deepEqual(none.r, { bundleStored: false, bundleError: null });
  assert.deepEqual(JSON.parse(none.read('pulls.json')), []);
  assert.equal(existsSync(path.join(none.dir, 'pr.diff')), false);

  const runDir = tmp(t);
  put(runDir, 'claude-code-1/pr-head.bundle', 'no bundle');
  const facts = collectInternals({ trialDir: path.join(runDir, 'claude-code-1'), harness: 'claude-code', ticket: 1 });
  const r = writeEvidence({ runDir, trial: trial(1, { checks: {} }), facts, dir: path.join(runDir, 'ev'), write, secrets: ['sk-secret-1'] });
  assert.equal(r.bundleStored, false);
  assert.match(r.bundleError, /could not be scanned/);
});
