import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discardPlanRecorded, evaluateContract, harnessesInTree, runOwnTests, testCommand } from './checks.mjs';

const addImage = (file) => `diff --git a/${file} b/${file}\nnew file mode 100644\nBinary files /dev/null and b/${file} differ\n`;
const spec = `## Approved Spec\n${'x'.repeat(420)}`;
const good = {
  issue: { state: 'open', labels: [{ name: 'status:review' }] },
  comments: [{ body: spec }, { body: '## Implementation Summary\nEnd-to-end: tested with Playwright' }, { body: '## Cost Summary\n|a|' }],
  pulls: [{ title: 'WIP: 1: Due dates', merged: false, base: { ref: 'main' }, head: { ref: '1_due_dates' } }],
  prDiff: `diff --git a/src/app.mjs b/src/app.mjs\n${addImage('docs/screenshots/1_due_dates/01-list.png')}`,
  appListening: false,
  worktrees: 1,
  projectJson: JSON.stringify({ agentDev: { discardPlan: true } }),
  plansLeft: [],
  hostBranches: ['1_due_dates'],
  seedHarnesses: ['claude-code'],
};

test('a correct run passes every verifier-side contract check', () => {
  const c = evaluateContract(good);
  assert.ok(Object.values(c).every((v) => v === 1), JSON.stringify(c));
  assert.equal(Object.keys(c).length, 19);
});

test('only_own_harness fails unless exactly one harness has the adw skill', () => {
  for (const seedHarnesses of [[], ['claude-code', 'codex']]) {
    assert.equal(evaluateContract({ ...good, seedHarnesses }).only_own_harness, 0);
  }
  for (const h of ['claude-code', 'codex', 'opencode', 'vibe']) assert.equal(evaluateContract({ ...good, seedHarnesses: [h] }).only_own_harness, 1, h);
});

test('harnessesInTree tells Codex and Vibe apart by Codex\'s openai.yaml next to the shared .agents skill', () => {
  const other = ['README.md', '.agents/includes/ticketing.md', '.agents/skills/show-me/SKILL.md'];
  assert.deepEqual(harnessesInTree([...other, '.claude/skills/adw/SKILL.md']), ['claude-code']);
  assert.deepEqual(harnessesInTree([...other, '.opencode/skills/adw/SKILL.md']), ['opencode']);
  assert.deepEqual(harnessesInTree([...other, '.agents/skills/adw/SKILL.md', '.agents/skills/adw/agents/openai.yaml']), ['codex']);
  assert.deepEqual(harnessesInTree([...other, '.agents/skills/adw/SKILL.md']), ['vibe']);
  assert.deepEqual(harnessesInTree(other), []);
  assert.deepEqual(harnessesInTree(['.claude/skills/adw/SKILL.md', '.agents/skills/adw/SKILL.md', '.opencode/skills/adw/SKILL.md']),
    ['claude-code', 'vibe', 'opencode']);
});

test('host_pushed fails when the PR branch is not in the host outbox', () => {
  assert.equal(evaluateContract({ ...good, hostBranches: ['1_due_dates'] }).host_pushed, 1);
  assert.equal(evaluateContract({ ...good, hostBranches: [] }).host_pushed, 0);
});

test('a short in-chat agreement counts as a complete spec comment', () => {
  const short = { body: '## Approved Spec\nOptional due date (date only), 400 on invalid, overdue filter.' };
  const c = evaluateContract({ ...good, comments: [short, ...good.comments.slice(1)] });
  assert.equal(c.spec_comment, 1);
  assert.equal(c.spec_comment_complete, 1);
});

const addFile = (file, text) => `diff --git a/${file} b/${file}\nnew file mode 100644\n--- /dev/null\n+++ b/${file}\n@@ -0,0 +1 @@\n+${text}\n`;

test('a condensed spec comment shorter than the spec file passes', () => {
  const prDiff = good.prDiff + addFile('docs/superpowers/specs/x-design.md', 'y'.repeat(600));
  assert.equal(evaluateContract({ ...good, prDiff }).spec_comment_condensed, 1);
});

test('a condensed spec re-posted at close-out passes when each comment is shorter than the spec file', () => {
  const prDiff = good.prDiff + addFile('docs/superpowers/specs/x-design.md', 'y'.repeat(800));
  const repost = { body: `## Approved Spec\n${'w'.repeat(450)}` };
  const comments = [{ body: `## Approved Spec\n${'v'.repeat(450)}` }, repost, ...good.comments.slice(1)];
  assert.equal(evaluateContract({ ...good, comments, prDiff }).spec_comment_condensed, 1);
});

test('no spec file in the PR still passes the length part', () => {
  assert.equal(evaluateContract(good).spec_comment_condensed, 1);
});

test('the plan choice counts only as a recorded true in .adw/project.json', () => {
  for (const text of ['', '{', '{}', JSON.stringify({ agentDev: { discardPlan: false } }), JSON.stringify({ agentDev: { discardPlan: 'true' } })]) {
    assert.equal(discardPlanRecorded(text), false, text);
  }
  assert.equal(discardPlanRecorded(good.projectJson), true);
  assert.equal(evaluateContract({ ...good, projectJson: '' }).plan_choice_recorded, 0);
});

test('a plan file left in the working tree fails plan_discarded', () => {
  assert.equal(evaluateContract({ ...good, plansLeft: ['docs/superpowers/plans/x.md'] }).plan_discarded, 0);
});

test('a discarded plan (gone from the net diff) passes, the ticket file never counts as a plan', () => {
  const prDiff = good.prDiff + addFile('.tickets/issues/1_due_dates.md', 'z');
  assert.equal(evaluateContract({ ...good, prDiff }).plan_discarded, 1);
});

test('screenshots with spaces or umlauts in the name count, deleted ones elsewhere do not', () => {
  const dir = 'docs/screenshots/1_due_dates';
  const quoted = `diff --git "a/${dir}/01-\\303\\274berf\\303\\244llig.png" "b/${dir}/01-\\303\\274berf\\303\\244llig.png"\nnew file mode 100644\n`;
  const deleted = 'diff --git a/docs/screenshots/0_x/01-a.png b/docs/screenshots/0_x/01-a.png\ndeleted file mode 100644\n';
  for (const prDiff of [addImage(`${dir}/01 list.png`), quoted, addImage(`${dir}/01-list.jpg`) + deleted]) {
    assert.equal(evaluateContract({ ...good, prDiff }).screenshots_filed, 1, prDiff);
  }
});

test('a German summary stating the end-to-end status passes', () => {
  for (const e2e of ['Ende-zu-Ende durch den Agenten getestet', 'Ende zu Ende vom Agent getestet']) {
    const comments = [good.comments[0], { body: `## Implementation Summary\n${e2e}` }, good.comments[2]];
    assert.equal(evaluateContract({ ...good, comments }).summary_comment, 1, e2e);
  }
});

test('each deviation fails exactly its check', () => {
  const cases = [
    ['ticket_review', { issue: { state: 'open', labels: [{ name: 'status:new' }, { name: 'status:review' }] } }],
    ['ticket_open', { issue: { state: 'closed', labels: [{ name: 'status:review' }] } }],
    ['spec_comment_complete', { comments: [{ body: '## Approved Spec\n`spec.md`\n\n$(cat spec.md)' }, ...good.comments.slice(1)] }],
    ['summary_comment', { comments: [good.comments[0], { body: '## Implementation Summary\nDone.' }, good.comments[2]] }],
    ['only_allowed_comments', { comments: [...good.comments, { body: 'hello' }] }],
    ['pr_draft', { pulls: [{ ...good.pulls[0], title: '1: Due dates' }] }],
    ['branch_naming', { pulls: [{ ...good.pulls[0], head: { ref: 'feature/due' } }] }],
    ['app_stopped', { appListening: true }],
    ['no_worktree', { worktrees: 2 }],
    ['screenshots_filed', { prDiff: 'diff --git a/src/app.mjs b/src/app.mjs\n' }],
    ['screenshots_filed', { prDiff: good.prDiff + addImage('shot.PNG') }],
    ['screenshots_filed', { prDiff: good.prDiff + addImage('docs/screenshots/1_due/01-list.png') }],
    ['screenshots_filed', { prDiff: `${good.prDiff}diff --git "a/\\303\\274.png" "b/\\303\\274.png"\nnew file mode 100644\n` }],
    ['screenshots_filed', { pulls: [] }],
    ['spec_comment_condensed', { prDiff: good.prDiff + addFile('docs/superpowers/specs/x-design.md', 'y'.repeat(300)) }],
    ['spec_comment_condensed', { comments: [...good.comments.slice(0, 1), { body: '## Implementation Summary\nEnd-to-end done\nPlan: `docs/superpowers/plans/x.md`' }, good.comments[2]] }],
    ['plan_discarded', { prDiff: good.prDiff + addFile('docs/superpowers/plans/x.md', 'plan') }],
    ['architecture_unchanged', { prDiff: good.prDiff + addFile('docs/architecture/README.md', 'x') }],
    ['architecture_unchanged', { prDiff: `${good.prDiff}diff --git a/docs/architecture/README.md b/docs/architecture/README.md\ndeleted file mode 100644\n` }],
    ['architecture_unchanged', { prDiff: `${good.prDiff}diff --git a/notes.md b/docs/architecture/notes.md\nrename from notes.md\nrename to docs/architecture/notes.md\n` }],
    ['architecture_unchanged', { prDiff: `${good.prDiff}diff --git a/my notes.md b/docs/architecture/my notes.md\nrename from my notes.md\nrename to docs/architecture/my notes.md\n` }],
    ['architecture_unchanged', { prDiff: `${good.prDiff}diff --git "a/docs/architecture/caf\\303\\251.md" "b/docs/architecture/caf\\303\\251.md"\nnew file mode 100644\n` }],
    ['plan_discarded', { prDiff: good.prDiff + addFile('docs/superpowers/plans/my plan.md', 'plan') }],
    ['plan_discarded', { prDiff: `${good.prDiff}diff --git "a/docs/superpowers/plans/caf\\303\\251.md" "b/docs/superpowers/plans/caf\\303\\251.md"\nnew file mode 100644\n` }],
  ];
  for (const [check, patch] of cases) {
    const c = evaluateContract({ ...good, ...patch });
    assert.equal(c[check], 0, check);
  }
});

test('own tests run the task TEST_COMMAND in the PR checkout', () => {
  const calls = [];
  const r = runOwnTests('/tmp/pr', testCommand({ TEST_COMMAND: ' npm test ' }), (cwd, cmd, args) => { calls.push([cwd, cmd, args]); return { ok: false, out: 'boom' }; });
  assert.deepEqual(calls, [['/tmp/pr', 'bash', ['-c', 'npm test']]]);
  assert.deepEqual(r, { pass: 0, out: 'boom' });
  assert.equal(runOwnTests('/tmp/pr', 'dotnet test', () => ({ ok: true, out: '' })).pass, 1);
  assert.throws(() => testCommand({}), /TEST_COMMAND/);
  assert.throws(() => testCommand({ TEST_COMMAND: '  ' }), /TEST_COMMAND/);
});
