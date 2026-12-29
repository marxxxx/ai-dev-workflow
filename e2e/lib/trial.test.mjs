import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPostVerification, emptyOutcome, rewardOf, unjudgedOutcome } from './trial.mjs';

const criteria = [{ id: 'AC1', text: 'a' }, { id: 'AC2', text: 'b' }];

test('post-verification sets verdicts and reward; a usage limit in either role marks quota', () => {
  const base = { id: 'x', contract: 1, ownTests: 1, checks: {}, ...emptyOutcome(criteria), errors: { bridge: null, quota: false } };
  const pv = { acceptanceCriteria: { AC1: 'pass', AC2: 'pass' }, acceptanceEvidence: { AC1: 'e', AC2: 'e' }, acceptance: 1,
    verifierError: null, review: { scope: 5 }, reviewReasons: { scope: 'ok' }, reviewError: null };
  const t = applyPostVerification(base, pv);
  assert.equal(t.reward, 1);
  assert.deepEqual(t.review, { scope: 5 });
  assert.equal('acceptanceEvidence' in t, false, 'evidence stays in acceptance.json');
  assert.equal(applyPostVerification({ ...base, ownTests: 0 }, pv).reward, 0);
  const unjudged = applyPostVerification(base, { ...pv, acceptanceCriteria: { AC1: null, AC2: null }, acceptance: null,
    verifierError: 'verifier exit 1: usage_limit_reached: x' });
  assert.equal(unjudged.errors.quota, true);
  assert.equal(unjudged.reward, null, 'an unjudged trial has no reward');
  assert.equal(applyPostVerification(base, { ...pv, reviewError: 'review exit 1: usage_limit_reached' }).errors.quota, true);
});

test('an unjudged trial has a reward only while nothing already forces zero', () => {
  const unjudged = { acceptance: null, contract: 1, ownTests: 1 };
  assert.equal(rewardOf(unjudged), null, 'a broken verifier is no agent failure');
  assert.equal(rewardOf({ ...unjudged, ownTests: 0 }), 0, 'failing own tests already fail the trial');
  assert.equal(rewardOf({ ...unjudged, contract: 0.9231 }), 0, 'a contract miss already fails the trial');
  assert.equal(rewardOf({ acceptance: 1, contract: 1, ownTests: 1 }), 1);
  assert.equal(rewardOf({ acceptance: 0.5, contract: 1, ownTests: 1 }), 0);
  assert.equal(rewardOf({ acceptance: 1, contract: 1, ownTests: null }), 1, 'no own tests to run (local runs without testCommand)');
  assert.equal(rewardOf({ ...unjudged, ownTests: null }), null);
});

test('unjudgedOutcome leaves every verdict null and carries the error for both roles', () => {
  const cfg = { review: { criteria: { scope: 'q', tests: 'q' } } };
  assert.deepEqual(unjudgedOutcome(criteria, cfg, 'no PR-head bundle (see clone-error.txt)'), {
    acceptanceCriteria: { AC1: null, AC2: null }, acceptanceEvidence: null, acceptance: null,
    verifierError: 'no PR-head bundle (see clone-error.txt)', review: { scope: null, tests: null }, reviewReasons: {},
    reviewError: 'no PR-head bundle (see clone-error.txt)' });
  const base = { id: 'x', contract: 1, ownTests: 1, checks: {}, ...emptyOutcome(criteria), errors: { bridge: null, quota: false } };
  assert.equal(applyPostVerification(base, unjudgedOutcome(criteria, cfg, 'e')).reward, null);
  assert.equal(applyPostVerification({ ...base, ownTests: 0 }, unjudgedOutcome(criteria, cfg, 'e')).reward, 0);
});

test('rewardOf: without a contract only acceptance and own tests count', () => {
  assert.equal(rewardOf({ acceptance: 1, ownTests: null }), 1);
  assert.equal(rewardOf({ acceptance: 1, ownTests: 0 }), 0);
  assert.equal(rewardOf({ acceptance: 0.5, ownTests: 1 }), 0);
  assert.equal(rewardOf({ acceptance: null, ownTests: 1 }), null);
  assert.equal(rewardOf({ acceptance: null, ownTests: 0 }), 0);
  assert.equal(rewardOf({ acceptance: 1, ownTests: 1, contract: 0.9 }), 0);
});
