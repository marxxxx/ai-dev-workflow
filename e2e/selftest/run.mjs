// `node e2e/run.mjs run`: every harness runs every task as a customer's `adw e2e` on a demo project. What the core leaves is
// then judged by the internal checks and kept in the results.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { findBaseline } from '../lib/compare.mjs';
import { adwState } from '../lib/fingerprint.mjs';
import { isInterrupt, isQuotaError, settle, settled } from '../lib/llm.mjs';
import { verifierHash } from '../lib/postverify.mjs';
import { DEFAULT_DEPS, createBench, dockerRunner } from './bench.mjs';
import { collectInternals } from './checks.mjs';
import { makePersona } from './persona.mjs';
import { probeAgent } from './probe.mjs';
import { TICKET } from './project.mjs';
import { abortedBy, selftestFingerprint, strictRecord, writeEvidence } from './record.mjs';
import { calibrationOf, compareDirs, criteriaOf, jobsRoot, json, leaksIn, readRun, resultWriter, resultsRoot, sharedFile, writeRun, writeSummary } from './results.mjs';

const INTERRUPTED = 130;

// Returns the exit code: 1 when anything was aborted, unjudged or not stored, 130 after an interrupt.
export async function runSelftest({ config, harnesses, tasks, repetitions, deps = {} }) {
  const d = { ...DEFAULT_DEPS, ...deps };
  const git = (...args) => d.exec('git', args, { cwd: config.root });
  const adw = adwState(config.root, (cmd, args) => {
    const r = git(...args);
    if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${String(r.stderr ?? '').trim()}`);
    return r.stdout;
  });
  const hash = verifierHash({ config, criteria: criteriaOf(config) });
  for (const task of tasks) {
    if (!calibrationOf(config, task, hash)) d.error(`! ${task}: verifier not calibrated for this verifier hash: run node e2e/run.mjs calibrate --task ${task}`);
  }
  const ts = d.now();
  const jobsDir = path.join(jobsRoot(config), ts);
  const outRoot = path.join(resultsRoot(config), ts);
  mkdirSync(jobsRoot(config), { recursive: true });
  // Fails when another run of the same minute has it: their projects and images would mix.
  mkdirSync(jobsDir);
  const isAncestor = (sha) => git('merge-base', '--is-ancestor', sha, 'main').status === 0;

  let failed = false;
  // Harness outside, task inside: one limit window can run one harness over every task.
  for (const harness of harnesses) {
    const agent = { probed: false };
    for (const [i, task] of tasks.entries()) {
      d.log(`▶ ${harness} · ${task}`);
      const outcome = await runPair({ config, harness, task, repetitions, ts, jobsDir, outRoot, adw, isAncestor, agent, remaining: tasks.slice(i), d });
      await settle();
      if (outcome === 'interrupted') return INTERRUPTED;
      if (outcome !== 'ok') failed = true;
      if (outcome === 'unusable') break;
      if (outcome !== 'quota') continue;
      d.error(`✗ usage limit reached in ${harness} · ${task}: self-test stopped, an aborted result is no baseline`);
      d.log(`results: ${outRoot}`);
      return 1;
    }
  }
  d.log(`results: ${outRoot}`);
  return failed ? 1 : 0;
}

// One task on one harness: 'ok', 'failed' (the next pair runs), 'unusable' (the harness fails its probe), 'quota' (every later
// pair would hit the same limit) or 'interrupted'. `agent.probed` is kept for the pairs of a harness, `remaining` are the
// tasks that a failed probe takes along.
async function runPair({ config, harness, task, repetitions, ts, jobsDir, outRoot, adw, isAncestor, agent, remaining, d }) {
  const bench = createBench({ config, task, harness, jobsDir, deps: d });
  const dir = path.join(outRoot, task, harness);
  const write = (file, text) => resultWriter(bench.secrets)(file, text);
  let outcome = 'ok';
  // A usage limit stops the self-test, whatever else goes wrong with the result.
  let quota = false;
  const fail = (message) => { outcome = 'failed'; d.error(`✗ ${harness} · ${task}: ${bench.redact(message)}`); };
  try {
    const { root, ticketFile, layer, env, home } = await bench.open();
    if (!agent.probed) {
      try {
        await settled(() => probeAgent({ config, harness, layer, env, home, uid: d.uid, gid: d.gid, name: `adw-probe-${ts}-${harness}`, exec: d.exec }));
      } catch (e) {
        if (isInterrupt(e)) throw e;
        d.error(`✗ ${harness}: the probe of its model and login failed, not run: ${remaining.join(', ')}: ${bench.redact(e.message)}`);
        return isQuotaError(e.message) ? 'quota' : 'unusable';
      }
      agent.probed = true;
    }
    const asked = [];
    const persona = makePersona({ briefing: readFileSync(sharedFile(config, 'briefing.md'), 'utf8'), persona: readFileSync(sharedFile(config, 'persona.md'), 'utf8'),
      model: config.answerer.model, image: layer.tag, env, uid: d.uid, gid: d.gid, name: `adw-persona-${ts}-${harness}-${task}`, asked,
      run: dockerRunner({ exec: d.exec, env }) });
    // Written at once: a run that ends without a result keeps them too.
    const askHuman = async (...question) => {
      const answer = await persona(...question);
      write(path.join(dir, 'persona-answers.json'), json(asked));
      return answer;
    };

    const { code, runDir } = await d.runE2e({ baseCommit: 'HEAD', ticket: TICKET, harness, repetitions, model: null, ticketFile, baseline: null, root,
      noInput: true, answers: null, reconfigure: false }, { env, home, askHuman });
    if (code === INTERRUPTED) return 'interrupted';
    if (!runDir || !existsSync(path.join(runDir, 'run.json'))) {
      fail(`adw e2e ended with exit code ${code} and nothing recorded, see its messages above${runDir ? ` and ${runDir}` : ''}`);
      return outcome;
    }
    if (code !== 0) outcome = 'failed';

    const run = readRun(runDir);
    quota = abortedBy(run) === 'quota';
    let record;
    try {
      record = strictRecord({ run, runDir, task, harness, config, asked, calibration: calibrationOf(config, task, run.fingerprint.verifierHash),
        fingerprint: selftestFingerprint({ run, config, task, harness, root, adw }) });
    } catch (e) {
      // Under another name: without the internal checks it is no result to compare with.
      const kept = path.join(dir, 'core-run.json');
      write(kept, json(run));
      throw new Error(`the internal checks failed: ${e.message}; the result of adw e2e is kept in ${kept}, the run in ${runDir}`);
    }
    writeRun(dir, record, write);
    for (const trial of record.trials) {
      try {
        const facts = collectInternals({ trialDir: path.join(runDir, trial.id), harness, ticket: TICKET });
        const { bundleError } = writeEvidence({ runDir, trial, facts, dir: path.join(dir, 'evidence', trial.id), write, secrets: bench.secrets });
        if (bundleError) fail(`${trial.id}: bundle not stored, the trial cannot be re-verified: ${bundleError}`);
      } catch (e) { fail(`${trial.id}: evidence not stored: ${e.message}; the trial is in ${path.join(runDir, trial.id)}`); }
      d.log(`  ${trial.id}: strict reward ${trial.reward ?? '—'} · contract ${trial.contract} · acceptance ${trial.acceptance ?? '—'}`);
    }
    writeSummary(outRoot, write);
    const leaks = leaksIn(dir, bench.secrets);
    if (leaks) fail(leaks);

    const unjudged = record.trials.some((t) => t.judgeFailed);
    if (unjudged) d.error(`! ${harness} · ${task}: a judge failed; judge again with node e2e/run.mjs verify ${dir}`);
    if (quota) return 'quota';
    if (!record.aborted && !unjudged) {
      try {
        const base = findBaseline({ resultsDir: resultsRoot(config), task, harness, before: ts, isAncestor });
        if (base) d.log(compareDirs({ base, cand: dir, thresholds: config.thresholds, write }));
      } catch (e) { d.error(`! baseline compare failed: ${bench.redact(e.message)}`); }
    }
    return outcome;
  } catch (e) {
    // A child that Ctrl-C ended looks like any failure.
    await settle();
    if (isInterrupt(e)) return 'interrupted';
    fail(e.message);
    return quota ? 'quota' : outcome;
  } finally {
    bench.close();
  }
}
