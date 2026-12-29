// What the self-test keeps of a finished `adw e2e` run: the core's record with the internal checks and the strict reward,
// a fingerprint of this checkout, and the evidence of each trial. The core's run folder is only read.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { bundleLeaks, copyTracked } from '../lib/bundle.mjs';
import { skillHashes } from '../lib/fingerprint.mjs';
import { sha256Dir } from '../lib/fsutil.mjs';
import { isQuotaError } from '../lib/llm.mjs';
import { redactSecrets } from '../lib/secrets.mjs';
import { summarizeTrials } from '../lib/summary.mjs';
import { SHARED, taskDir, tasksRoot } from '../lib/tasks.mjs';
import { rewardOf } from '../lib/trial.mjs';
import { collectInternals, contractOf, evaluateChecks } from './checks.mjs';
import { TICKET } from './project.mjs';

// The core knows a usage limit only from its own roles; one the persona hit is an error there, `<trial id>: <callLlm's error>`.
export const abortedBy = ({ aborted, error }) => (aborted && isQuotaError(String(error ?? '').replace(/^\S+: /, '')) ? 'quota' : aborted);

function strictTrial(trial, { runDir, harness }) {
  const facts = collectInternals({ trialDir: path.join(runDir, trial.id), harness, ticket: TICKET });
  const checks = evaluateChecks(facts);
  const strict = { ...trial, checks, contract: contractOf(checks), prOpened: facts.prs.length > 0 };
  return { ...strict, reward: rewardOf(strict) };
}

// `run` is the core's run.json. An unjudged trial (its judge failed) keeps the reward null unless something else failed it.
export function strictRecord({ run, runDir, task, harness, config, calibration, asked, fingerprint }) {
  const { model, subagentModel = null, reasoningEffort = null } = config.harnesses[harness];
  const trials = run.trials.map((t) => strictTrial(t, { runDir, harness }));
  const aborted = abortedBy(run);
  return {
    schema: 2, task, harness, ...(aborted ? { aborted } : {}), ...(run.error ? { error: run.error } : {}),
    fingerprint, calibration, config: { model, subagentModel, reasoningEffort }, personaAnswers: asked.length,
    trials, summary: summarizeTrials(trials),
  };
}

// The task's own and the shared files as tracked: anything else lying there does not count.
function taskHash(config, task) {
  const dir = mkdtempSync(path.join(tmpdir(), 'adw-task-'));
  try {
    copyTracked({ root: config.root, from: taskDir(config, task), to: path.join(dir, 'task') });
    copyTracked({ root: config.root, from: path.join(tasksRoot(config), SHARED), to: path.join(dir, SHARED) });
    return sha256Dir(dir);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// `root` is the demo project. Its commit and its path are new ones in every run, so the core's baseCommit and image.ref (named
// after the path) would always differ, as would the core's hash of the answers, which by then hold the persona's (the task hash
// covers the tracked file); image.id and image.e2e (the layer's tag) follow the image's content. `adw` is the
// adwState of before the self-test: its own results make the checkout dirty.
export function selftestFingerprint({ run, config, task, harness, root, adw }) {
  const { baseCommit, answers, image: { ref, ...image }, ...core } = run.fingerprint;
  const { subagentModel = null, reasoningEffort = null } = config.harnesses[harness];
  const inventory = JSON.parse(readFileSync(path.join(config.root, 'docker/tools/inventory.json'), 'utf8'));
  return {
    ...core,
    image,
    adw,
    skill: skillHashes(root, harness),
    superpowers: inventory.sourceRevisions.superpowers,
    acp: inventory.e2eNpmPackages,
    code: ['lib', 'local', 'selftest'].map((d) => sha256Dir(path.join(config.root, 'e2e', d), { exclude: /(^|\/)fixtures\/|\.test\.mjs$/ })).join(':'),
    models: { ...core.models, subagents: subagentModel, reasoningEffort },
    task: taskHash(config, task),
  };
}

const note = ([name, value]) => `${name}: ${value === null ? 'not checked' : 'failed'}\n`;

/**
 * Writes the evidence of one strict `trial` into `dir`, its own folder: text through `write(file, text)`, redacted, and the
 * PR head as a bundle for `verify`. `bundleError` says why an existing bundle was not stored: it holds a secret (a binary
 * cannot be redacted) or could not be scanned. A trial that delivered no branch has none, which is no error.
 */
export function writeEvidence({ runDir, trial, facts, dir, write, secrets }) {
  const trialDir = path.join(runDir, trial.id);
  const store = (name, text) => { if (text) write(path.join(dir, name), redactSecrets(text, secrets)); };
  store('ticket.md', facts.ticketFile);
  store('pulls.json', `${JSON.stringify(facts.prs, null, 2)}\n`);
  store('pr.diff', facts.diff);
  for (const f of ['own-tests.txt', 'acceptance.json', 'review.json']) {
    const file = path.join(trialDir, f);
    if (existsSync(file)) store(f, readFileSync(file, 'utf8'));
  }
  store('notes.txt', Object.entries(trial.checks).filter(([, v]) => v !== 1).map(note).join(''));

  const bundle = path.join(trialDir, 'pr-head.bundle');
  if (!existsSync(bundle)) return { bundleStored: false, bundleError: null };
  try {
    if (bundleLeaks(bundle, secrets)) return { bundleStored: false, bundleError: 'a secret occurs in the PR history' };
  } catch (err) {
    return { bundleStored: false, bundleError: redactSecrets(`could not be scanned for secrets: ${err.message}`, secrets) };
  }
  mkdirSync(dir, { recursive: true });
  copyFileSync(bundle, path.join(dir, 'pr-head.bundle'));
  return { bundleStored: true, bundleError: null };
}
