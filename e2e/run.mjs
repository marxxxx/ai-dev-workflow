#!/usr/bin/env node
// ADW E2E self-test CLI. See docs/adw-e2e/README.md.
import { execFileSync } from 'node:child_process';
import { copyFileSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig } from './lib/config.mjs';
import { buildFingerprint } from './lib/fingerprint.mjs';
import { buildHarborArgs, cleanupCompose, runHarbor } from './lib/harbor.mjs';
import { runPreflight } from './lib/preflight.mjs';
import { stageSecrets, scanForSecrets, redactSecrets, scrubSecretsInTree, removeOpenCodeDbCredentials, removeVibeEnvFiles, trialEnv } from './lib/secrets.mjs';
import { applyPostVerification, buildTrialRecord, emptyOutcome, section, unjudgedOutcome } from './lib/trial.mjs';
import { summarizeTrials } from './lib/summary.mjs';
import { compareRuns, findBaseline } from './lib/compare.mjs';
import { renderCompare, renderRunReport, renderSummary } from './lib/report.mjs';
import { loadCriteria } from './lib/criteria.mjs';
import { buildTaskImage, postVerify, verifierHash } from './lib/postverify.mjs';
import { bundleLeaks, createCalibrationBundle } from './lib/bundle.mjs';
import { evaluateCalibration, findCalibration, renderCalibrationReport } from './lib/calibration.mjs';
import { isInterrupt, isQuota } from './lib/claude.mjs';
import { prepareTaskDir, seedRepo, selectTasks, taskDir } from './lib/tasks.mjs';

const config = loadConfig();
const { positionals, values: opts } = parseArgs({ allowPositionals: true,
  options: { harness: { type: 'string', multiple: true }, task: { type: 'string', multiple: true }, repetitions: { type: 'string' },
    trial: { type: 'string' }, runs: { type: 'string' } } });
const [command, ...rest] = positionals;
const harnesses = opts.harness?.length ? opts.harness : Object.keys(config.harnesses);
const fail = (msg) => { console.error(`✗ ${msg}`); process.exit(2); };
const unknown = harnesses.filter((h) => !Object.hasOwn(config.harnesses, h));
if (unknown.length) fail(`unknown harness: ${unknown.join(', ')} (known: ${Object.keys(config.harnesses).join(', ')})`);
let tasks;
try { tasks = selectTasks(config, opts.task ?? []); } catch (e) { fail(e.message); }
for (const name of ['repetitions', 'runs']) {
  if (opts[name] !== undefined && !/^[1-9]\d*$/.test(opts[name])) fail(`--${name} must be a positive integer, got "${opts[name]}"`);
}
const git = (...a) => execFileSync('git', a, { cwd: config.root, encoding: 'utf8' }).trim();
const timestamp = () => new Date().toISOString().replace(/:\d\d\.\d+Z$/, 'Z').replace(/:/g, '');
const resultsDir = path.join(config.root, config.resultsDir);
// postVerify blocks the event loop (spawnSync), so a Ctrl-C handler cannot run during it: yield once
// afterwards, before anything is written, so a pending signal handler gets its turn first.
const tick = () => new Promise((resolve) => setImmediate(resolve));
const acLine = (x) => Object.entries(x.acceptanceCriteria).map(([id, v]) => `${id} ${v ?? '—'}`).join(' · ');

// Mirrors _shared/ into the task directory, then reads what the task is judged against. Every task has
// its own calibrations: the verifier hash is the same for tasks with the same criteria, the stack is not.
function loadTask(name) {
  try { prepareTaskDir(config, name); } catch (e) { fail(e.message); }
  const dir = taskDir(config, name);
  const criteria = loadCriteria(path.join(dir, 'acceptance-criteria.md'));
  const hash = verifierHash({ config, criteria });
  const calibrationDir = path.join(resultsDir, 'calibration', name);
  return { name, dir, seed: seedRepo(config, name), criteria, hash, calibrationDir,
    calibration: () => findCalibration({ dir: calibrationDir, hash }) };
}

// Every text file under the results dir goes through here so known secret values never reach disk.
let secretValues = [];
function writeResult(file, text) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, redactSecrets(text, secretValues));
}
const readRun = (dir) => JSON.parse(readFileSync(path.join(dir, 'run.json'), 'utf8'));
function writeRun(dir, record) {
  writeResult(path.join(dir, 'run.json'), `${JSON.stringify(record, null, 2)}\n`);
  writeResult(path.join(dir, 'report.md'), renderRunReport(record));
}
// summary.md covers every task × harness of one result set (<ts>/<task>/<harness>/run.json).
function writeSummary(outRoot) {
  const runs = readdirSync(outRoot, { withFileTypes: true }).filter((t) => t.isDirectory())
    .flatMap((t) => readdirSync(path.join(outRoot, t.name)).map((h) => path.join(outRoot, t.name, h)))
    .filter((d) => existsSync(path.join(d, 'run.json'))).map(readRun);
  writeResult(path.join(outRoot, 'summary.md'), renderSummary(runs));
}

function safeCleanupCompose() {
  try { cleanupCompose({ prefixes: tasks }); } catch (e) { console.warn(`! compose cleanup failed: ${e.message}`); }
}

function preflight() {
  const staged = stageSecrets({ config, invocationDir: path.join(config.root, config.jobsDir, 'preflight') });
  const has = { 'claude-code': 'CLAUDE_CODE_OAUTH_TOKEN', codex: 'CODEX_AUTH_JSON_PATH', opencode: 'OPENCODE_CREDENTIALS_PATH', vibe: 'MISTRAL_API_KEY' };
  let r;
  try {
    r = runPreflight({ config, harnesses, tasks, env: staged.env, authPresent: (h) => Boolean(staged.env[has[h]]) });
  } finally {
    staged.cleanup();
  }
  for (const w of r.warnings ?? []) console.warn(`! ${w}`);
  for (const p of r.problems) console.error(`✗ ${p}`);
  console.log(r.ok ? 'preflight ok' : 'preflight failed');
  return r.ok;
}

// verify and calibrate need only the Claude login (verifier and review). Ctrl-C removes the staged
// copies (and whatever else `onExit` cleans up), like run() does.
function stageClaude(name, onExit = () => {}) {
  const staged = stageSecrets({ config, invocationDir: path.join(config.root, config.jobsDir, name) });
  if (!staged.env.CLAUDE_CODE_OAUTH_TOKEN) { staged.cleanup(); fail(`claude login missing: put CLAUDE_CODE_OAUTH_TOKEN into ${config.auth.claudeEnvFile}`); }
  secretValues = staged.values;
  process.on('SIGINT', () => { staged.cleanup(); onExit(); process.exit(130); });
  process.on('SIGTERM', () => { staged.cleanup(); onExit(); process.exit(143); });
  return staged;
}

// Each judge's raw claude transcript lands next to the Harbor output, e.g. <prefix>-verifier.jsonl: never committed,
// it is what explains a surprising verdict or an unparsable answer.
const transcripts = (prefix) => (kind, text) => writeResult(`${prefix}-${kind}.jsonl`, text);

// The E2E verifier and the review judge on one PR head (e2e/lib/postverify.mjs).
function postVerifyTrial(task, bundle, evidenceDir, env, image, transcriptPrefix) {
  const ticket = JSON.parse(readFileSync(path.join(evidenceDir, 'ticket.json'), 'utf8'));
  return postVerify({ config, bundle, criteria: task.criteria, env, image, onTranscript: transcripts(transcriptPrefix),
    spec: section(ticket.comments, 'Approved Spec'), summary: section(ticket.comments, 'Implementation Summary') });
}
function writeVerdicts(evidenceDir, pv) {
  writeResult(path.join(evidenceDir, 'acceptance.json'),
    `${JSON.stringify({ criteria: pv.acceptanceCriteria, evidence: pv.acceptanceEvidence, error: pv.verifierError }, null, 2)}\n`);
  writeResult(path.join(evidenceDir, 'review.json'), `${JSON.stringify({ scores: pv.review, reasons: pv.reviewReasons, error: pv.reviewError }, null, 2)}\n`);
}

function compareDirs(baseDir, candDir) {
  const base = readRun(baseDir); const cand = readRun(candDir);
  for (const [dir, r] of [[baseDir, base], [candDir, cand]]) {
    if (r.schema !== 2) fail(`${dir}: schema ${r.schema ?? 1} runs cannot be compared (no bundles to re-verify)`);
  }
  if (!base.task || base.task !== cand.task) {
    fail(`only runs of the same task can be compared: ${baseDir} is ${base.task ?? '(no task)'}, ${candDir} is ${cand.task ?? '(no task)'}`);
  }
  const result = compareRuns(base, cand, config.thresholds);
  writeResult(path.join(candDir, 'compare.md'), renderCompare({ task: cand.task, harness: cand.harness, base: baseDir, cand: candDir, result,
    calibrated: Boolean(cand.calibration) }));
  console.log(`${cand.task} · ${cand.harness}: ${result.verdict} (${path.join(candDir, 'compare.md')})`);
  return result;
}

// Last line of defence: no staged secret value may stay under the jobs dir (e.g. in agent logs).
function scrubJobs(jobsDir, values) {
  try {
    const { redacted, skippedWithSecret } = scrubSecretsInTree(jobsDir, values,
      { skip: (f) => path.relative(jobsDir, f).split(path.sep)[0] === '.secrets' });
    if (redacted.length) console.warn(`! redacted secrets in:\n${redacted.join('\n')}`);
    if (skippedWithSecret.length) console.warn(`! secrets in binary/db files left untouched (remove manually):\n${skippedWithSecret.join('\n')}`);
  } catch (e) { console.warn(`! jobs secret scan failed: ${e.message}`); }
}

function reportLeaks(dir, values) {
  const leaks = scanForSecrets(dir, values);
  if (leaks.length) {
    console.error(`✗ secrets found in results despite redaction:\n${leaks.join('\n')}`);
    process.exitCode = 1;
  }
}

// Whether the container verifier saw at least one PR (an unreadable file counts as none).
function hasPull(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')).length > 0; } catch { return false; }
}

// Seeds the task repo as a project that runs only `harness` (generate removes the previous harness's files) and builds its image.
function seedTask(t, harness) {
  // init --answers needs a fresh tree: no project config, neither the current one nor a stale one of the old layout.
  rmSync(path.join(t.seed, '.adw/project.json'), { force: true });
  rmSync(path.join(t.seed, 'ai-project.json'), { force: true });
  const tmp = mkdtempSync(path.join(tmpdir(), 'adw-answers-'));
  try {
    const answers = path.join(tmp, 'answers.json');
    const base = JSON.parse(readFileSync(path.join(t.dir, 'environment/seed/answers.json'), 'utf8'));
    writeFileSync(answers, JSON.stringify({ ...base, harnesses: [harness] }));
    execFileSync('node', ['agent-src/generate.mjs', 'init', '--answers', answers, '--root', t.seed], { cwd: config.root, stdio: 'inherit', input: '' });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  execFileSync('node', ['agent-src/generate.mjs', 'generate', '--root', t.seed], { cwd: config.root, stdio: 'inherit' });
  t.image = buildTaskImage({ config, task: t.name });
}

async function run() {
  const selected = tasks.map(loadTask);
  if (!preflight()) process.exit(1);
  for (const t of selected) {
    t.calibrated = t.calibration();
    if (!t.calibrated) console.warn(`! ${t.name}: verifier not calibrated for this verifier hash: run node e2e/run.mjs calibrate --task ${t.name}`);
  }
  const ts = timestamp();
  const jobsDir = path.join(config.root, config.jobsDir, ts);
  const outRoot = path.join(resultsDir, ts);
  mkdirSync(jobsDir, { recursive: true });
  const repetitions = Number(opts.repetitions ?? config.repetitions);
  let aborted = null;
  let staged;
  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    try { removeOpenCodeDbCredentials(jobsDir); } catch (e) { console.warn(`! opencode.db credential removal failed: ${e.message}`); }
    try { removeVibeEnvFiles(jobsDir); } catch (e) { console.warn(`! vibe-home/.env removal failed: ${e.message}`); }
    if (staged) scrubJobs(jobsDir, staged.values);
    staged?.cleanup();
    safeCleanupCompose();
  };
  process.on('SIGINT', () => { cleanup(); process.exit(130); });
  process.on('SIGTERM', () => { cleanup(); process.exit(143); });
  try {
    staged = stageSecrets({ config, invocationDir: jobsDir });
    secretValues = staged.values;
    // Harness outside, task inside: one limit window can run one harness over every task.
    for (const harness of harnesses) {
      for (const t of selected) {
        if (aborted) break;
        seedTask(t, harness);
        const fingerprint = buildFingerprint({ config, harness, task: t.name, verifierHash: t.hash });
        const taskJobs = path.join(jobsDir, t.name);
        mkdirSync(taskJobs, { recursive: true });
        const trials = [];
        for (let i = 1; i <= repetitions; i++) {
          const id = `${harness}-${i}`;
          console.log(`▶ ${t.name} · ${id}`);
          const failed = (harbor) => ({ id, reward: 0, contract: 0, checks: {}, ownTests: 0, ...emptyOutcome(t.criteria),
            errors: { harbor, bridge: null, tool: 0, timeout: false, quota: false } });
          let trial;
          try {
            const log = createWriteStream(path.join(taskJobs, `${id}.log`));
            log.on('error', (e) => console.warn(`! log stream error: ${e.message}`));
            const code = await runHarbor({ args: buildHarborArgs({ config, task: t.name, harness, jobName: id, jobsDir: taskJobs }), cwd: config.root,
              logStream: log, timeoutMs: 7_200_000,
              env: { ...trialEnv(staged.env, harness), PYTHONPATH: path.join(config.root, 'e2e'), E2E_CLAUDE_SUBAGENT_MODEL: config.harnesses[harness].subagentModel ?? '' } });
            log.end();
            safeCleanupCompose();
            const jobDir = path.join(taskJobs, id);
            const trialDir = existsSync(jobDir) ? readdirSync(jobDir).map((d) => path.join(jobDir, d)).find((d) => path.basename(d).startsWith(`${t.name}__`)) : null;
            trial = trialDir ? buildTrialRecord({ id, harness, trialDir, config, criteria: t.criteria }) : failed(`harbor exit ${code}`);
            if (trialDir && code !== 0 && !trial.errors.harbor) trial.errors.harbor = `harbor exit ${code}`;
            // The OpenCode adapter imports its login into opencode.db in the bind-mounted logs dir, which therefore
            // loses its credential rows; the Vibe adapter's vibe-home/.env (the Mistral key) goes.
            if (trialDir) {
              // The run's cleanup tries again.
              try { removeOpenCodeDbCredentials(trialDir); } catch (e) { console.warn(`! opencode.db credential removal failed: ${e.message}`); }
              try { removeVibeEnvFiles(trialDir); } catch (e) { console.warn(`! vibe-home/.env removal failed: ${e.message}`); }
            }
            if (trialDir && existsSync(path.join(trialDir, 'verifier'))) {
              const ev = path.join(outRoot, t.name, harness, 'evidence', id);
              mkdirSync(ev, { recursive: true });
              for (const f of ['ticket.json', 'pulls.json', 'pr.diff', 'pr-commits.txt', 'own-tests.txt', 'notes.txt', 'clone-error.txt', 'plans-left.txt']) {
                const src = path.join(trialDir, 'verifier', f);
                if (existsSync(src)) writeResult(path.join(ev, f), readFileSync(src, 'utf8'));
              }
              const bundle = path.join(trialDir, 'verifier/pr-head.bundle');
              if (existsSync(bundle)) {
                try {
                  if (bundleLeaks(bundle, staged.values)) {
                    console.error(`✗ ${t.name} · ${id}: a secret occurs in the PR history: bundle not stored, the trial cannot be re-verified`);
                    process.exitCode = 1;
                  } else copyFileSync(bundle, path.join(ev, 'pr-head.bundle'));
                } catch (e) {
                  console.error(`✗ ${t.name} · ${id}: bundle could not be scanned for secrets (${e.message}): not stored, the trial cannot be re-verified`);
                  process.exitCode = 1;
                }
                console.log('  post-verifying (E2E verifier, review)');
                try {
                  const pv = postVerifyTrial(t, bundle, ev, staged.env, t.image, path.join(taskJobs, id));
                  await tick();
                  writeVerdicts(ev, pv);
                  trial = applyPostVerification(trial, pv);
                } catch (e) {
                  if (isInterrupt(e)) throw e; // Ctrl-C is no verdict
                  // A broken verifier is no agent failure: keep the trial, leave it unjudged.
                  const error = `post-verification: ${e.message}`;
                  console.error(`✗ ${t.name} · ${id}: ${error}`);
                  trial = applyPostVerification(trial, unjudgedOutcome(t.criteria, config, error));
                }
                console.log(`  ${acLine(trial)}`);
              } else if (hasPull(path.join(trialDir, 'verifier/pulls.json'))) {
                // A PR exists but its head could not be bundled: a verifier failure, not an agent failure.
                trial = applyPostVerification(trial, unjudgedOutcome(t.criteria, config, 'no PR-head bundle (see clone-error.txt)'));
                console.log(`  ${acLine(trial)}`);
              }
            }
          } catch (e) {
            if (isInterrupt(e)) throw e;
            trial = failed(`runner error: ${e.message}`);
            safeCleanupCompose();
          }
          trials.push(trial);
          console.log(`  reward ${trial.reward} · contract ${trial.contract} · acceptance ${trial.acceptance}`);
          // Every later trial would fail the same way and poison the comparison: stop here.
          if (trial.errors?.quota) {
            aborted = 'quota';
            console.error(`✗ subscription usage limit reached in ${t.name} · ${id}: run aborted, results are not a valid baseline`);
            break;
          }
        }
        const h = config.harnesses[harness];
        const runRecord = { schema: 2, task: t.name, harness, ...(aborted ? { aborted } : {}), fingerprint, calibration: t.calibrated,
          config: { model: h.model, subagentModel: h.subagentModel ?? null, agentKwargs: h.agentKwargs, repetitions },
          trials, summary: summarizeTrials(trials) };
        const dir = path.join(outRoot, t.name, harness);
        writeRun(dir, runRecord);
        try {
          const baseline = findBaseline({ resultsDir, task: t.name, harness, before: ts,
            isAncestor: (sha) => { try { git('merge-base', '--is-ancestor', sha, 'main'); return true; } catch { return false; } } });
          if (baseline && !aborted) compareDirs(baseline, dir);
        } catch (e) { console.warn(`! baseline compare failed: ${e.message}`); }
      }
      if (aborted) break;
    }
    writeSummary(outRoot);
    reportLeaks(outRoot, staged.values);
    if (aborted) process.exitCode = 1;
    console.log(`results: ${outRoot}`);
  } finally {
    cleanup();
  }
}

// Re-runs post-verification from the committed bundles, then rewrites run.json, report.md and summary.md.
async function verify(harnessDir, trialId) {
  if (!existsSync(path.join(harnessDir, 'run.json'))) fail(`${harnessDir}: no run.json — pass a harness dir, e.g. docs/adw-e2e/<ts>/<task>/<harness>`);
  const record = readRun(harnessDir);
  if (record.schema !== 2) fail(`${harnessDir}: schema ${record.schema ?? 1} runs have no bundles to re-verify`);
  const name = path.basename(path.dirname(harnessDir));
  if (record.task !== name) fail(`${harnessDir}: run.json records task ${record.task ?? '(none)'}, but the path says ${name}`);
  if (!Object.hasOwn(config.tasks, name)) fail(`${harnessDir}: task ${name} is not in config.tasks`);
  if (trialId && !record.trials.some((t) => t.id === trialId)) fail(`no trial ${trialId} in ${harnessDir}`);
  const task = loadTask(name);
  const image = buildTaskImage({ config, task: name });
  const invocation = `verify-${timestamp()}`;
  const staged = stageClaude(invocation);
  try {
    const verified = new Map();
    for (const t of record.trials) {
      if (trialId && t.id !== trialId) continue;
      const ev = path.join(harnessDir, 'evidence', t.id);
      const bundle = path.join(ev, 'pr-head.bundle');
      if (!existsSync(bundle)) { console.log(`- ${t.id}: no bundle (no PR head), kept as is`); continue; }
      console.log(`▶ verify ${name} · ${t.id}`);
      const pv = postVerifyTrial(task, bundle, ev, staged.env, image,
        path.join(config.root, config.jobsDir, invocation, name, path.basename(harnessDir), t.id));
      await tick();
      if (isQuota(pv.verifierError) || isQuota(pv.reviewError)) {
        console.error(`✗ subscription usage limit reached in ${t.id}: nothing written, rerun after the reset`);
        process.exitCode = 1;
        return;
      }
      verified.set(t.id, pv);
      console.log(`  ${acLine(pv)}`);
    }
    for (const [id, pv] of verified) writeVerdicts(path.join(harnessDir, 'evidence', id), pv);
    const trials = record.trials.map((t) => (verified.has(t.id) ? applyPostVerification(t, verified.get(t.id)) : t));
    writeRun(harnessDir, { ...record, calibration: task.calibration(), trials, summary: summarizeTrials(trials),
      fingerprint: { ...record.fingerprint, verifierHash: task.hash,
        models: { ...record.fingerprint.models, verifier: config.verifier.model, review: config.review.model } } });
    writeSummary(path.dirname(path.dirname(harnessDir)));
    reportLeaks(harnessDir, staged.values);
    console.log(`verified: ${harnessDir}`);
  } finally {
    staged.cleanup();
  }
}

// Judges one task's known patch variants (e2e/tasks/<task>/calibration) against expected.json.
// Returns false when a usage limit stopped it (nothing written for this task).
async function calibrateTask(task, { runs, ts, work, staged }) {
  const calDir = path.join(task.dir, 'calibration');
  const expected = JSON.parse(readFileSync(path.join(calDir, 'expected.json'), 'utf8'));
  const spec = readFileSync(path.join(calDir, 'spec.md'), 'utf8');
  const summary = readFileSync(path.join(calDir, 'summary.md'), 'utf8');
  const bundles = Object.fromEntries(Object.keys(expected).map((variant) => {
    const out = path.join(work, `${task.name}-${variant}.bundle`);
    createCalibrationBundle({ root: config.root, seedRepo: task.seed, patch: path.join(calDir, `${variant}.patch`), out, name: task.name });
    return [variant, out];
  }));
  const results = Object.fromEntries(Object.keys(expected).map((v) => [v, []]));
  for (let i = 1; i <= runs; i++) {
    for (const [variant, bundle] of Object.entries(bundles)) {
      console.log(`▶ ${task.name} · ${variant} (run ${i}/${runs})`);
      const pv = postVerify({ config, bundle, criteria: task.criteria, spec, summary, env: staged.env, image: task.image,
        onTranscript: transcripts(path.join(config.root, config.jobsDir, `calibrate-${ts}`, task.name, `${variant}-run${i}`)) });
      await tick();
      if (isQuota(pv.verifierError) || isQuota(pv.reviewError)) {
        console.error(`✗ subscription usage limit reached: calibration of ${task.name} aborted, nothing written for it`);
        process.exitCode = 1;
        return false;
      }
      results[variant].push(pv);
      console.log(`  ${acLine(pv)}${pv.verifierError ? ` · verifier: ${pv.verifierError}` : ''}${pv.reviewError ? ` · review: ${pv.reviewError}` : ''}`);
    }
  }
  const evaluation = evaluateCalibration({ expected, results, criteria: task.criteria, rubric: config.review.criteria });
  const cal = { schema: 1, task: task.name, ts, hash: task.hash, pass: evaluation.pass, runs,
    models: { verifier: config.verifier.model, review: config.review.model },
    findings: evaluation.findings, reviewMedians: evaluation.reviewMedians, variants: results };
  const out = path.join(task.calibrationDir, ts);
  writeResult(path.join(out, 'calibration.json'), `${JSON.stringify(cal, null, 2)}\n`);
  writeResult(path.join(out, 'report.md'), renderCalibrationReport(cal));
  reportLeaks(out, staged.values);
  console.log(`calibration of ${task.name} ${cal.pass ? 'passed' : 'FAILED'}: ${out}`);
  if (!cal.pass) process.exitCode = 1;
  return true;
}

async function calibrate() {
  const runs = Number(opts.runs ?? 2);
  const selected = tasks.map(loadTask);
  for (const t of selected) t.image = buildTaskImage({ config, task: t.name });
  const ts = timestamp();
  let work;
  const staged = stageClaude(`calibrate-${ts}`, () => work && rmSync(work, { recursive: true, force: true }));
  work = mkdtempSync(path.join(tmpdir(), 'adw-calibrate-'));
  try {
    for (const t of selected) {
      if (!(await calibrateTask(t, { runs, ts, work, staged }))) return;
    }
  } finally {
    staged.cleanup();
    rmSync(work, { recursive: true, force: true });
  }
}

// An interrupt that propagates out of post-verification has already run the finally blocks (staged
// secrets, work dir); nothing was written for the interrupted trial.
try {
  if (command === 'preflight') process.exit(preflight() ? 0 : 1);
  else if (command === 'run') await run();
  else if (command === 'verify' && rest.length === 1) await verify(path.resolve(rest[0]), opts.trial);
  else if (command === 'calibrate' && rest.length === 0) await calibrate();
  else if (command === 'compare' && rest.length === 2) compareDirs(path.resolve(rest[0]), path.resolve(rest[1]));
  else if (command === 'report' && rest.length === 1) {
    const r = JSON.parse(readFileSync(path.join(rest[0], 'run.json'), 'utf8'));
    writeFileSync(path.join(rest[0], 'report.md'), renderRunReport(r));
  } else {
    console.error('usage: node e2e/run.mjs preflight [--task t]... | run [--harness h]... [--task t]... [--repetitions n] | verify <harnessDir> [--trial id] | calibrate [--task t]... [--runs n] | compare <baseDir> <candDir> | report <harnessDir>');
    process.exit(2);
  }
} catch (e) {
  if (!isInterrupt(e)) throw e;
  console.error(`✗ ${e.message}: stopped, nothing written for the interrupted trial`);
  process.exit(e.signal === 'SIGTERM' ? 143 : 130);
}
