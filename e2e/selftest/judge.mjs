// `node e2e/run.mjs verify` and `calibrate`: the judges of `adw e2e` on stored PR heads, without a trial. They run where a
// trial's judges run: on the image of a demo project, the verifier in a dev container on its own checkout of the bundle.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createCalibrationBundle } from '../lib/bundle.mjs';
import { evaluateCalibration, renderCalibrationReport } from '../lib/calibration.mjs';
import { HARNESSES, isInterrupt, isQuotaError } from '../lib/llm.mjs';
import { verifierHash } from '../lib/postverify.mjs';
import { summarizeTrials } from '../lib/summary.mjs';
import { seedRepo, taskDir } from '../lib/tasks.mjs';
import { applyPostVerification } from '../lib/trial.mjs';
import { sectionOf } from '../local/cli.mjs';
import { loadLocalConfig } from '../local/config.mjs';
import { launchEnv, removeDevcontainer } from '../local/devcontainer.mjs';
import { createJudges } from '../local/judges.mjs';
import { authEnvNames, composeProject, stageCredentials } from '../local/session.mjs';
import { DEFAULT_DEPS, createBench, settle } from './bench.mjs';
import { JUDGE } from './project.mjs';
import { calibrationDir, calibrationOf, criteriaOf, jobsRoot, json, leaksIn, readRun, resultWriter, resultsRoot, sharedFile, usageError, writeRun, writeSummary } from './results.mjs';

const acLine = (x) => Object.entries(x.acceptanceCriteria).map(([id, v]) => `${id} ${v ?? '—'}`).join(' · ');
const hitLimit = (pv) => isQuotaError(pv.verifierError) || isQuotaError(pv.reviewError);

// Calls `work({ judge, write, secrets })` with the judges ready for `task` and returns its exit code, 1 after a throw.
// `judge({ bundle, spec, summary, transcripts })` gives postVerify's outcome; each judge's raw output lands in
// `<transcripts>-<kind>.jsonl`: it explains a surprising verdict or an unparsable answer.
async function withJudges({ config, task, invocation, criteria, d }, work) {
  const jobsDir = path.join(jobsRoot(config), invocation);
  const active = new Map();
  let run;
  const down = (project) => {
    const a = active.get(project);
    active.delete(project);
    removeDevcontainer({ ...a, exec: run, warn: d.error });
  };
  const bench = createBench({ config, task, harness: JUDGE, jobsDir, deps: d, teardown: () => { for (const p of [...active.keys()]) down(p); } });
  try {
    const { root, layer, env: staged, home } = await bench.open();
    const env = launchEnv(root, staged);
    run = (cmd, args, o = {}) => d.exec(cmd, args, { ...o, env: { ...o.env, ...env } });
    const creds = stageCredentials({ harnesses: [JUDGE], env: staged, home });
    const judges = createJudges({ projectOf: (n) => composeProject(root, `${invocation}-${n}`), containerDir: path.join(jobsDir, 'containers'), layer, env,
      envNames: authEnvNames(creds, HARNESSES), uid: d.uid, gid: d.gid, exec: d.exec, run, creds, active, down, postVerify: d.postVerify });
    const judgeConfig = loadLocalConfig(root);
    const write = resultWriter(bench.secrets);
    const judge = async ({ bundle, spec, summary, transcripts }) => {
      const pv = judges.judge({ config: judgeConfig, bundle, criteria, spec, summary, onTranscript: (kind, text) => write(`${transcripts}-${kind}.jsonl`, text) });
      // Before anything is written: a Ctrl-C during the judges is no verdict.
      await settle();
      return { ...pv, verifierError: pv.verifierError && bench.redact(pv.verifierError), reviewError: pv.reviewError && bench.redact(pv.reviewError) };
    };
    return await work({ judge, write, secrets: bench.secrets, jobsDir });
  } catch (e) {
    // A child that Ctrl-C ended looks like any failure.
    await settle();
    if (isInterrupt(e)) throw e;
    d.error(`✗ ${task}: ${bench.redact(e.message)}`);
    return 1;
  } finally {
    bench.close();
  }
}

// A stored trial with new verdicts; the internal checks and the own tests stay, and with them the strict reward. What went
// wrong with the earlier judges goes with them, a usage limit too, unless it was the agent's.
export function rejudged(trial, pv) {
  const { judgeFailed, ...rest } = trial;
  const next = applyPostVerification({ ...rest, errors: { ...rest.errors, quota: rest.errors?.bridge === 'quota' } }, pv);
  return pv.verifierError || pv.reviewError ? { ...next, judgeFailed: true } : next;
}

function storedRun(config, harnessDir, trialId) {
  if (!existsSync(path.join(harnessDir, 'run.json'))) throw usageError(`${harnessDir}: no run.json — pass a harness dir, e.g. docs/adw-e2e/<ts>/<task>/<harness>`);
  const record = readRun(harnessDir);
  if (record.schema !== 2) throw usageError(`${harnessDir}: schema ${record.schema ?? 1} runs have no bundles to re-verify`);
  if (record.fingerprint?.harbor) throw usageError(`${harnessDir}: a result of the Harbor self-test cannot be re-verified`);
  const task = path.basename(path.dirname(harnessDir));
  if (record.task !== task) throw usageError(`${harnessDir}: run.json records task ${record.task ?? '(none)'}, but the path says ${task}`);
  if (!Object.hasOwn(config.tasks, task)) throw usageError(`${harnessDir}: task ${task} is not in config.tasks`);
  if (trialId && !record.trials.some((t) => t.id === trialId)) throw usageError(`no trial ${trialId} in ${harnessDir}`);
  return { record, task };
}

// The fingerprint of `record` with the judges of now.
function judgedNow({ fingerprint }, config, hash) {
  const { roles, models } = fingerprint;
  const role = (r) => ({ ...roles?.[r], harness: JUDGE, model: config[r].model });
  const model = (r) => `${JUDGE}/${config[r].model}`;
  return { ...fingerprint, verifierHash: hash, roles: { ...roles, verifier: role('verifier'), review: role('review') },
    models: { ...models, verifier: model('verifier'), review: model('review') } };
}

// Judges the stored bundles of a result again (all, or the one of `trialId`), then rewrites its run.json, report.md and
// summary.md. Returns the exit code: 1 when a usage limit stopped it (nothing written) or a judge failed again.
export async function verify({ config, harnessDir, trialId, deps = {} }) {
  const d = { ...DEFAULT_DEPS, ...deps };
  const { record, task } = storedRun(config, harnessDir, trialId);
  const criteria = criteriaOf(config);
  const evidence = (id, file) => path.join(harnessDir, 'evidence', id, file);
  return withJudges({ config, task, invocation: `verify-${d.now()}`, criteria, d }, async ({ judge, write, secrets, jobsDir }) => {
    const verified = new Map();
    for (const { id } of record.trials) {
      if (trialId && id !== trialId) continue;
      const bundle = evidence(id, 'pr-head.bundle');
      if (!existsSync(bundle)) { d.log(`- ${id}: no bundle (no PR head), kept as is`); continue; }
      d.log(`▶ verify ${task} · ${id}`);
      const ticket = readFileSync(evidence(id, 'ticket.md'), 'utf8');
      const pv = await judge({ bundle, spec: sectionOf(ticket, 'Approved Spec'), summary: sectionOf(ticket, 'Implementation Summary'),
        transcripts: path.join(jobsDir, task, record.harness, id) });
      if (hitLimit(pv)) {
        d.error(`✗ usage limit reached in ${id}: nothing written, rerun after the reset`);
        return 1;
      }
      verified.set(id, pv);
      d.log(`  ${acLine(pv)}`);
      for (const e of [pv.verifierError, pv.reviewError].filter(Boolean)) d.error(`! ${id}: ${e}`);
    }
    for (const [id, pv] of verified) {
      write(evidence(id, 'acceptance.json'), json({ criteria: pv.acceptanceCriteria, evidence: pv.acceptanceEvidence, error: pv.verifierError }));
      write(evidence(id, 'review.json'), json({ scores: pv.review, reasons: pv.reviewReasons, error: pv.reviewError }));
    }
    const trials = record.trials.map((t) => (verified.has(t.id) ? rejudged(t, verified.get(t.id)) : t));
    const hash = verifierHash({ config, criteria });
    writeRun(harnessDir, { ...record, calibration: calibrationOf(config, task, hash), trials, summary: summarizeTrials(trials),
      fingerprint: judgedNow(record, config, hash) }, write);
    writeSummary(path.dirname(path.dirname(harnessDir)), write);
    const leaks = leaksIn(harnessDir, secrets);
    if (leaks) d.error(`✗ ${leaks}`);
    d.log(`verified: ${harnessDir}`);
    return leaks || trials.some((t) => verified.has(t.id) && t.judgeFailed) ? 1 : 0;
  });
}

// Judges the known patch variants of each task (tasks/<task>/calibration) `runs` times against expected.json. Returns the
// exit code: 1 when a calibration failed or could not be done. A usage limit stops the rest.
export async function calibrate({ config, tasks, runs, deps = {} }) {
  const d = { ...DEFAULT_DEPS, ...deps };
  const ts = d.now();
  const criteria = criteriaOf(config);
  let code = 0; let limit = false;
  for (const task of tasks) {
    const done = await withJudges({ config, task, invocation: `calibrate-${ts}`, criteria, d }, async (bench) => {
      const cal = await calibrateTask({ config, task, runs, ts, criteria, d, ...bench });
      limit = cal === null;
      return cal?.pass ? 0 : 1;
    });
    code ||= done;
    await settle();
    if (limit) break;
  }
  return code;
}

// The written calibration, or null when a usage limit stopped it (nothing written).
async function calibrateTask({ config, task, runs, ts, criteria, d, judge, write, secrets, jobsDir }) {
  const dir = path.join(jobsDir, task);
  mkdirSync(dir, { recursive: true });
  const shared = (file) => readFileSync(sharedFile(config, 'calibration', file), 'utf8');
  const expected = JSON.parse(shared('expected.json'));
  const [spec, summary] = [shared('spec.md'), shared('summary.md')];
  const variants = Object.keys(expected);
  for (const v of variants) {
    createCalibrationBundle({ root: config.root, seedRepo: seedRepo(config, task), patch: path.join(taskDir(config, task), 'calibration', `${v}.patch`),
      out: path.join(dir, `${v}.bundle`), name: task });
  }
  const results = Object.fromEntries(variants.map((v) => [v, []]));
  for (let i = 1; i <= runs; i++) {
    for (const v of variants) {
      d.log(`▶ ${task} · ${v} (run ${i}/${runs})`);
      const pv = await judge({ bundle: path.join(dir, `${v}.bundle`), spec, summary, transcripts: path.join(dir, `${v}-run${i}`) });
      if (hitLimit(pv)) {
        d.error(`✗ usage limit reached: calibration of ${task} stopped, nothing written for it`);
        return null;
      }
      results[v].push(pv);
      d.log(`  ${acLine(pv)}${pv.verifierError ? ` · verifier: ${pv.verifierError}` : ''}${pv.reviewError ? ` · review: ${pv.reviewError}` : ''}`);
    }
  }
  const { pass, findings, reviewMedians } = evaluateCalibration({ expected, results, criteria, rubric: config.review.criteria });
  const cal = { schema: 1, task, ts, hash: verifierHash({ config, criteria }), pass, runs,
    models: { verifier: config.verifier.model, review: config.review.model }, findings, reviewMedians, variants: results };
  const out = path.join(calibrationDir(config, task), ts);
  write(path.join(out, 'calibration.json'), json(cal));
  write(path.join(out, 'report.md'), renderCalibrationReport(cal));
  const leaks = leaksIn(out, secrets);
  if (leaks) d.error(`✗ ${leaks}`);
  d.log(`calibration of ${task} ${pass ? 'passed' : 'FAILED'}: ${out}`);
  return { ...cal, pass: pass && !leaks };
}
