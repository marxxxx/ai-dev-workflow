// Post-verification of one PR head: fresh checkouts of its bundle on the host, then the E2E verifier and
// the review judge, each in its own task container, independently of each other. Runs after each trial, and again
// with `run.mjs verify` and `run.mjs calibrate`.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkoutBundle } from './bundle.mjs';
import { isInterrupt, isQuota } from './claude.mjs';
import { settled } from './llm.mjs';
import { REVIEW_ALLOWED_TOOLS, REVIEW_DENIED_TOOLS, buildReviewPrompt, runReview } from './review.mjs';
import { taskDir } from './tasks.mjs';
import { VERIFIER_ALLOWED_TOOLS, VERIFIER_DENIED_TOOLS, buildVerifierPrompt, runVerifier } from './verifier.mjs';

export const taskImage = (task) => `adw-e2e-${task}`;

// The verifier and the review judge run in the task's own image; the Docker layer cache makes rebuilding cheap.
export function buildTaskImage({ config, task, exec = (cmd, args) => execFileSync(cmd, args, { stdio: ['ignore', 'ignore', 'inherit'] }) }) {
  const dir = path.join(taskDir(config, task), 'environment');
  exec('docker', ['build', '-t', taskImage(task), '-f', path.join(dir, 'Dockerfile'), dir]);
  return taskImage(task);
}

// Changes whenever anything that shapes a verdict changes: prompts, tools, models, rubric, criteria.
export function verifierHash({ config, criteria }) {
  const material = {
    verifierPrompt: buildVerifierPrompt({ criteria }), verifierTools: [VERIFIER_ALLOWED_TOOLS, VERIFIER_DENIED_TOOLS],
    reviewPrompt: buildReviewPrompt({ rubric: config.review.criteria, criteria, spec: '', summary: '', diffPath: '' }),
    reviewTools: [REVIEW_ALLOWED_TOOLS, REVIEW_DENIED_TOOLS], reviewRuntime: 'container', verifierRuntime: 'devcontainer',
    models: { verifier: config.verifier.model, review: config.review.model },
  };
  // Only a non-default judge harness enters the material, so naming the default changes nothing.
  const harness = { verifier: config.verifier.harness ?? 'claude-code', review: config.review.harness ?? 'claude-code' };
  if (Object.values(harness).some((h) => h !== 'claude-code')) material.harness = harness;
  return createHash('sha256').update(JSON.stringify(material)).digest('hex');
}

// The coding agent authored this tree: its Claude settings (hooks, env, apiKeyHelper) must neither run nor steer a judge.
// A committed `.claude` symlink (to e.g. ~/.claude) is removed itself, never followed.
function stripAgentSettings(dir) {
  const claude = path.join(dir, '.claude');
  const st = lstatSync(claude, { throwIfNoEntry: false });
  if (!st) return;
  if (!st.isDirectory()) { unlinkSync(claude); return; } // unlink never follows a symlink
  for (const f of ['settings.json', 'settings.local.json']) rmSync(path.join(claude, f), { force: true });
}

// The judges' container may mount volumes inside /workspace (adw e2e: image.mjs mountPoints). Their mount points are
// mostly gitignored (node_modules), so a fresh checkout lacks them, and Docker cannot create them in the review's read-only
// /workspace. Created only inside the checkout: a path leaving it, or running through a committed symlink, is skipped.
export function createMountPoints(dir, mountPoints) {
  for (const { path: rel, file } of mountPoints) {
    const parts = path.posix.normalize(rel).split('/').filter(Boolean);
    if (path.posix.isAbsolute(rel) || parts.includes('..')) continue;
    let cur = dir;
    for (const [i, part] of parts.entries()) {
      cur = path.join(cur, part);
      const st = lstatSync(cur, { throwIfNoEntry: false });
      const last = i === parts.length - 1;
      if (!st) {
        if (last && file) writeFileSync(cur, ''); else mkdirSync(cur);
      } else if (!last && (st.isSymbolicLink() || !st.isDirectory())) break;
    }
  }
}

const DEFAULT_DEPS = { checkoutBundle, runVerifier, runReview };

// `onTranscript(kind, text)` receives each judge's raw CLI output ('verifier', 'review'), so its verdict can be traced.
// `buildArgs` (llm.mjs dockerRunArgs, or judges.mjs's buildArgs) picks the judges' container; by default the task image.
// `skipVerifier` (a reason) leaves acceptance unjudged with that reason as its error; the review still runs.
// `mountPoints` ({ path, file } relative to /workspace) are created in both checkouts.
export async function postVerify({ config, bundle, criteria, spec, summary, env = {}, image, buildArgs, skipVerifier, mountPoints = [], deps = DEFAULT_DEPS,
  onTranscript = () => {} }) {
  const nulls = Object.fromEntries(Object.keys(config.review.criteria).map((k) => [k, null]));
  const work = mkdtempSync(path.join(tmpdir(), 'adw-postverify-'));
  const remove = () => {
    try { rmSync(work, { recursive: true, force: true }); } catch (e) { console.warn(`! could not remove ${work}: ${e.message}`); }
  };
  // A Ctrl-C handler exits the process in between.
  process.on('exit', remove);
  try {
    let verdict; let review;
    try {
      // Separate checkouts: the verifier runs the app in its tree, the review reads a pristine one.
      const { diff } = deps.checkoutBundle(bundle, path.join(work, skipVerifier ? 'review' : 'verify'));
      if (!skipVerifier) deps.checkoutBundle(bundle, path.join(work, 'review'));
      if (!skipVerifier) stripAgentSettings(path.join(work, 'verify'));
      stripAgentSettings(path.join(work, 'review'));
      if (!skipVerifier) createMountPoints(path.join(work, 'verify'), mountPoints);
      createMountPoints(path.join(work, 'review'), mountPoints);
      // The diff gets its own directory: the review's --add-dir exposes only the diff, never the checkouts.
      mkdirSync(path.join(work, 'diff'));
      const diffPath = path.join(work, 'diff', 'pr.diff');
      writeFileSync(diffPath, diff);
      verdict = skipVerifier ? { criteria: null, error: skipVerifier }
        : await settled(() => deps.runVerifier({ config, checkout: path.join(work, 'verify'), criteria, env, image, buildArgs,
          onTranscript: (text) => onTranscript('verifier', text) }));
      review = isQuota(verdict.error) ? { scores: nulls, reasons: {}, error: verdict.error }
        : await settled(() => deps.runReview({ config, checkout: path.join(work, 'review'), diffPath, criteria, spec, summary, env, image, buildArgs,
          onTranscript: (text) => onTranscript('review', text) }));
    } catch (err) {
      if (isInterrupt(err)) throw err; // Ctrl-C ends the command; it is no verdict
      const error = `checkout: ${err.message}`;
      verdict = { criteria: null, error };
      review = { scores: nulls, reasons: {}, error };
    }
    return outcome(criteria, verdict, review);
  } finally {
    process.off('exit', remove);
    remove();
  }
}

function outcome(criteria, verdict, review) {
  const v = verdict.criteria;
  const acceptanceCriteria = Object.fromEntries(criteria.map(({ id }) => [id, v ? (v[id].pass ? 'pass' : 'fail') : null]));
  const passed = Object.values(acceptanceCriteria).filter((x) => x === 'pass').length;
  return {
    acceptanceCriteria,
    acceptanceEvidence: v ? Object.fromEntries(criteria.map(({ id }) => [id, v[id].evidence])) : null,
    acceptance: v ? Number((passed / criteria.length).toFixed(4)) : null,
    verifierError: verdict.error,
    review: review.scores, reviewReasons: review.reasons, reviewError: review.error,
  };
}
