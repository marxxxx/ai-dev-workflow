import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PROJECT_FILE } from '../../agent-src/lib/constants.mjs';
import { loadLocalConfig, selfJudged } from './config.mjs';

function project(e2e) {
  const root = mkdtempSync(join(tmpdir(), 'adw-cfg-'));
  mkdirSync(join(root, '.adw'), { recursive: true });
  writeFileSync(join(root, PROJECT_FILE), JSON.stringify(e2e === undefined ? {} : { e2e }));
  return root;
}

test('project overrides defaults; CLI harness overrides e2e.agent', () => {
  const c = loadLocalConfig(project({ agent: { harness: 'codex', model: 'm1' }, maxTurns: 10, review: { timeoutSec: 5 } }), { harness: 'opencode' });
  assert.deepEqual(c.agent, { harness: 'opencode', model: 'm1' });
  assert.equal(c.maxTurns, 10);
  assert.equal(c.review.timeoutSec, 5);
  assert.ok(c.review.criteria.scope);
  assert.equal(c.turnTimeoutSec, 1800);
});

test('CLI model overrides the project model', () => {
  const c = loadLocalConfig(project({ agent: { harness: 'codex', model: 'm1' } }), { model: 'm2' });
  assert.deepEqual(c.agent, { harness: 'codex', model: 'm2' });
});

test('roles inherit the agent harness with a null model', () => {
  const c = loadLocalConfig(project({ agent: { harness: 'codex' } }));
  for (const role of ['answerer', 'verifier', 'review']) assert.deepEqual({ h: c[role].harness, m: c[role].model }, { h: 'codex', m: null });
  assert.equal(c.answerer.timeoutSec, 300);
});

test('an explicit role harness and model are kept', () => {
  const c = loadLocalConfig(project({ agent: { harness: 'codex' }, review: { harness: 'opencode', model: 'azure/x' } }));
  assert.equal(c.review.harness, 'opencode');
  assert.equal(c.review.model, 'azure/x');
  assert.equal(c.verifier.harness, 'codex');
});

test('a role with a model but no harness keeps the model on the agent harness', () => {
  const c = loadLocalConfig(project({ agent: { harness: 'codex', model: 'm1' }, verifier: { model: 'gpt-5-mini' } }));
  assert.equal(c.verifier.harness, 'codex');
  assert.equal(c.verifier.model, 'gpt-5-mini');
  assert.equal(c.review.model, null);
});

test('errors: unknown key, bad harness, missing harness', () => {
  assert.throws(() => loadLocalConfig(project({ bogus: 1 }), { harness: 'codex' }), /unknown e2e setting: bogus/);
  assert.throws(() => loadLocalConfig(project({ review: { harness: 'nope' } }), { harness: 'codex' }), /e2e\.review\.harness must be one of claude-code, codex, opencode/);
  assert.throws(() => loadLocalConfig(project({}), { harness: 'nope' }), /e2e\.agent\.harness must be one of/);
  assert.throws(() => loadLocalConfig(project({})), /no agent harness: pass one or set e2e\.agent\.harness/);
});

test('secretEnv: defaults to [], accepts a subset of env, rejects strays and non-string arrays', () => {
  assert.deepEqual(loadLocalConfig(project({}), { harness: 'codex' }).secretEnv, []);
  const ok = loadLocalConfig(project({ env: ['A', 'B'], secretEnv: ['B'] }), { harness: 'codex' });
  assert.deepEqual(ok.secretEnv, ['B']);
  assert.throws(() => loadLocalConfig(project({ env: ['A'], secretEnv: ['A', 'B', 'C'] }), { harness: 'codex' }), /e2e\.secretEnv names must also be listed in e2e\.env: B, C/);
  assert.throws(() => loadLocalConfig(project({ env: ['A'], secretEnv: 'A' }), { harness: 'codex' }), /e2e\.secretEnv must be an array of strings/);
  assert.throws(() => loadLocalConfig(project({ env: ['A'], secretEnv: [1] }), { harness: 'codex' }), /e2e\.secretEnv must be an array of strings/);
});

test('a project without .adw/project.json uses defaults', () => {
  const c = loadLocalConfig(mkdtempSync(join(tmpdir(), 'adw-cfg-')), { harness: 'claude-code' });
  assert.equal(c.testCommand, null);
  assert.deepEqual(c.env, []);
});

// A project selecting `harnesses`, with the e2e block `e2e`.
function selecting(harnesses, e2e = {}) {
  const root = mkdtempSync(join(tmpdir(), 'adw-cfg-'));
  mkdirSync(join(root, '.adw'), { recursive: true });
  writeFileSync(join(root, PROJECT_FILE), JSON.stringify({ harnesses, e2e }));
  return root;
}
const roleHarnesses = (c) => ['answerer', 'verifier', 'review'].map((r) => c[r].harness);

test('vibe as the agent: roles without a harness fall back to the first other selected harness, in table order', () => {
  assert.deepEqual(roleHarnesses(loadLocalConfig(selecting(['vibe', 'codex']), { harness: 'vibe' })), ['codex', 'codex', 'codex']);
  assert.deepEqual(roleHarnesses(loadLocalConfig(selecting(['claude-code', 'vibe']), { harness: 'vibe' })), ['claude-code', 'claude-code', 'claude-code']);
  assert.deepEqual(roleHarnesses(loadLocalConfig(selecting(['vibe', 'opencode', 'codex']), { harness: 'vibe' })), ['codex', 'codex', 'codex']);
  const c = loadLocalConfig(selecting(['vibe', 'codex', 'opencode'], { agent: { harness: 'vibe', model: 'mistral-large-4-0' }, review: { harness: 'opencode' } }));
  assert.deepEqual(c.agent, { harness: 'vibe', model: 'mistral-large-4-0' });
  assert.deepEqual(roleHarnesses(c), ['codex', 'codex', 'opencode']);
  assert.equal(c.verifier.model, null, "a fallback role never inherits the agent's model");
});

test('vibe as the agent: no other harness to fall back to, a role harness outside "harnesses", or vibe as a role, is refused', () => {
  assert.throws(() => loadLocalConfig(selecting(['vibe']), { harness: 'vibe' }),
    /^Error: no harness for the answerer: Vibe runs only as the agent under test; add a second harness to \.adw\/project\.json "harnesses" so its CLI is in the project's image$/);
  assert.throws(() => loadLocalConfig(selecting(['vibe'], { answerer: { harness: 'codex' } }), { harness: 'vibe' }),
    /^Error: e2e\.answerer\.harness codex is not in \.adw\/project\.json "harnesses": the answerer runs in the project's image, which has only the selected harnesses$/);
  const all = loadLocalConfig(selecting(['vibe', 'codex', 'claude-code'], { answerer: { harness: 'codex' }, verifier: { harness: 'codex' }, review: { harness: 'claude-code' } }), { harness: 'vibe' });
  assert.deepEqual(roleHarnesses(all), ['codex', 'codex', 'claude-code']);
  assert.throws(() => loadLocalConfig(selecting(['vibe', 'codex'], { verifier: { harness: 'vibe' } }), { harness: 'vibe' }),
    /e2e\.verifier\.harness must be one of claude-code, codex, opencode$/);
  assert.throws(() => loadLocalConfig(selecting(['codex'], { agent: { harness: 'vibe' } })), /harness vibe is not in \.adw\/project\.json "harnesses"/);
});

test('other agents keep "roles follow the agent" also when vibe is selected', () => {
  assert.deepEqual(roleHarnesses(loadLocalConfig(selecting(['vibe', 'claude-code', 'codex']), { harness: 'codex' })), ['codex', 'codex', 'codex']);
});

test('selfJudged lists roles on the agent harness and model', () => {
  const same = loadLocalConfig(project({ agent: { harness: 'codex' } }));
  assert.deepEqual(selfJudged(same), ['verifier', 'review']);
  const mixed = loadLocalConfig(project({ agent: { harness: 'codex' }, review: { harness: 'claude-code' } }));
  assert.deepEqual(selfJudged(mixed), ['verifier']);
  const model = loadLocalConfig(project({ agent: { harness: 'codex', model: 'a' } }));
  assert.deepEqual(selfJudged(model), []);
});

test('e2e.language defaults to null, accepts en and de, rejects anything else', () => {
  assert.equal(loadLocalConfig(project({ agent: { harness: 'codex' } })).language, null);
  assert.equal(loadLocalConfig(project({ agent: { harness: 'codex' }, language: 'de' })).language, 'de');
  assert.throws(() => loadLocalConfig(project({ agent: { harness: 'codex' }, language: 'fr' })), /e2e.language must be one of en, de or null/);
});

test('the agent harness must be in the project\'s harness selection', () => {
  const withSelection = (harnesses) => {
    const root = project({});
    writeFileSync(join(root, PROJECT_FILE), JSON.stringify({ harnesses }));
    return root;
  };
  assert.throws(() => loadLocalConfig(withSelection(['claude-code']), { harness: 'codex' }), /harness codex is not in \.adw\/project\.json "harnesses"/);
  assert.equal(loadLocalConfig(withSelection(['codex']), { harness: 'codex' }).agent.harness, 'codex');
  assert.throws(() => loadLocalConfig(withSelection(['nope']), { harness: 'codex' }), /"harnesses" must be a non-empty list/);
});
