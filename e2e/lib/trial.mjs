// The outcome of a trial: its reward, and the acceptance and review verdicts that post-verification (postverify.mjs) gives it.
import { isQuota } from './claude.mjs';

// null only when the verifier could not judge and nothing else already fails the trial: a broken verifier is no agent failure.
// ownTests null means no test command to run (local runs), which fails nothing. A trial without a contract (adw e2e) is
// judged on the outcome alone.
const contractPass = (t) => (t.contract ?? 1) === 1;
const ownTestsPass = (t) => (t.ownTests ?? 1) === 1;
export const rewardOf = (t) => (t.acceptance === null && contractPass(t) && ownTestsPass(t) ? null
  : contractPass(t) && ownTestsPass(t) && t.acceptance === 1 ? 1 : 0);

// A trial without a PR head to verify: every criterion failed, nothing reviewed.
export function emptyOutcome(criteria) {
  return { acceptanceCriteria: Object.fromEntries(criteria.map(({ id }) => [id, 'fail'])), acceptance: 0,
    verifierError: null, review: null, reviewReasons: null, reviewError: null };
}

// A PR head exists but could not be judged (verifier or checkout broke): no verdicts, never a failed criterion.
export function unjudgedOutcome(criteria, config, error) {
  return { acceptanceCriteria: Object.fromEntries(criteria.map(({ id }) => [id, null])), acceptanceEvidence: null, acceptance: null,
    verifierError: error, review: Object.fromEntries(Object.keys(config.review.criteria).map((k) => [k, null])), reviewReasons: {}, reviewError: error };
}

// Merges a post-verification outcome into a trial; the per-criterion evidence stays in acceptance.json.
export function applyPostVerification(trial, pv) {
  const { acceptanceEvidence, ...verdicts } = pv;
  const quota = Boolean(trial.errors?.quota || isQuota(pv.verifierError) || isQuota(pv.reviewError));
  const next = { ...trial, ...verdicts, errors: { ...trial.errors, quota } };
  return { ...next, reward: rewardOf(next) };
}
