import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOCAL_CONTRACT_CHECKS, evaluateLocalContract, appPortFromAgentsMd, e2eSectionOf, hasE2eSection } from './contract.mjs';

const TICKET = [
  '---', 'title: "Add due dates"', 'status: review', '---', '', 'Scope.',
  '', '---', '## Approved Spec', 'Condensed scope.',
  '', '---', '## Implementation Summary', 'End-to-end check passed.',
  '', '---', '## Cost Summary', '12k tokens', '',
].join('\n');
const PR = { tool: 'gh', branch: '3_add_due_dates', draft: true, title: '3: Add due dates', base: 'main', head: null };
const base = () => ({ ticket: 3, ticketFile: TICKET, branches: ['3_add_due_dates'], prs: [PR], diff: 'diff --git a/src/a.js b/src/a.js\n', appListening: false, worktrees: 1,
  projectJson: JSON.stringify({ agentDev: { discardPlan: true } }), plansLeft: [] });

test('a complete ticket file passes every check', () => {
  const r = evaluateLocalContract(base());
  assert.deepEqual(Object.keys(r), LOCAL_CONTRACT_CHECKS);
  for (const k of LOCAL_CONTRACT_CHECKS) assert.equal(r[k], 1, k);
});

const addFile = (file, text) => `diff --git a/${file} b/${file}\nnew file mode 100644\n--- /dev/null\n+++ b/${file}\n@@ -0,0 +1 @@\n+${text}\n`;

test('the spec section names no path and is shorter than the spec file; no plan in the diff', () => {
  const withPath = TICKET.replace('Condensed scope.', 'See `docs/superpowers/specs/x.md`.');
  assert.equal(evaluateLocalContract({ ...base(), ticketFile: withPath }).spec_section_condensed, 0);
  assert.equal(evaluateLocalContract({ ...base(), diff: base().diff + addFile('docs/superpowers/specs/x.md', 'tiny') }).spec_section_condensed, 0);
  assert.equal(evaluateLocalContract({ ...base(), diff: base().diff + addFile('docs/superpowers/specs/x.md', 'y'.repeat(600)) }).spec_section_condensed, 1);
  assert.equal(evaluateLocalContract({ ...base(), diff: base().diff + addFile('docs/superpowers/plans/x.md', 'plan') }).plan_discarded, 0);
  assert.equal(evaluateLocalContract({ ...base(), diff: base().diff + addFile('docs/superpowers/plans/my plan.md', 'plan') }).plan_discarded, 0);
  assert.equal(evaluateLocalContract({ ...base(), diff: `${base().diff}diff --git "a/docs/superpowers/plans/caf\\303\\251.md" "b/docs/superpowers/plans/caf\\303\\251.md"\n` }).plan_discarded, 0);
  assert.equal(evaluateLocalContract({ ...base(), diff: base().diff + addFile('.tickets/issues/3_x.md', 'z') }).plan_discarded, 1);
});

test('a plan left on disk fails plan_discarded; the plan choice counts only as a recorded true', () => {
  assert.equal(evaluateLocalContract({ ...base(), plansLeft: ['docs/superpowers/plans/x.md'] }).plan_discarded, 0);
  for (const projectJson of ['', '{', JSON.stringify({ agentDev: { discardPlan: false } })]) {
    assert.equal(evaluateLocalContract({ ...base(), projectJson }).plan_choice_recorded, 0, projectJson);
  }
});

test('a condensed spec section re-posted at close-out passes when each section is shorter than the spec file', () => {
  const twice = TICKET.replace('Condensed scope.', 'v'.repeat(450)).replace('\n---\n## Implementation Summary', `\n---\n## Approved Spec\n${'w'.repeat(450)}\n\n---\n## Implementation Summary`);
  const diff = base().diff + addFile('docs/superpowers/specs/x.md', 'y'.repeat(800));
  assert.equal(evaluateLocalContract({ ...base(), ticketFile: twice, diff }).spec_section_condensed, 1);
});

test('an extra section, wrong status or missing sections fail', () => {
  assert.equal(evaluateLocalContract({ ...base(), ticketFile: TICKET + '\n---\n## Notes\nx\n' }).only_allowed_sections, 0);
  const r = evaluateLocalContract({ ...base(), ticketFile: TICKET.replace('status: review', 'status: in-progress') });
  assert.equal(r.ticket_review, 0);
  const none = evaluateLocalContract({ ...base(), ticketFile: '---\nstatus: review\n---\n\nbody\n' });
  assert.equal(none.spec_section, 0);
  assert.equal(none.summary_section, 0);
  assert.equal(none.cost_section, 0);
});

test('the summary must mention end-to-end testing', () => {
  const t = TICKET.replace('End-to-end check passed.', 'Done.');
  assert.equal(evaluateLocalContract({ ...base(), ticketFile: t }).summary_section, 0);
});

test('a linked worktree next to the checkout fails no_worktree', () => {
  assert.equal(evaluateLocalContract({ ...base(), worktrees: 2 }).no_worktree, 0);
});

test('branches: exactly one, named <n>_slug', () => {
  assert.equal(evaluateLocalContract({ ...base(), branches: ['3_a', '3_b'] }).branch_pushed, 0);
  assert.equal(evaluateLocalContract({ ...base(), branches: [] }).branch_pushed, 0);
  assert.equal(evaluateLocalContract({ ...base(), branches: ['feature-x'] }).branch_naming, 0);
  assert.equal(evaluateLocalContract({ ...base(), branches: ['4_x'] }).branch_naming, 0);
});

test('the PR: a draft of the pushed branch, titled <n>: <title>, from any faked CLI', () => {
  const pr = (over) => evaluateLocalContract({ ...base(), prs: [{ ...PR, ...over }] });
  assert.deepEqual([pr({ tool: 'az' }).pr_draft, pr({ tool: 'tea' }).pr_title_naming], [1, 1]);
  assert.equal(evaluateLocalContract({ ...base(), prs: [] }).pr_draft, 0);
  assert.equal(pr({ draft: false }).pr_draft, 0);
  assert.equal(pr({ branch: 'other' }).pr_draft, 0, 'a PR for another branch');
  assert.equal(evaluateLocalContract({ ...base(), branches: [] }).pr_draft, 0, 'nothing pushed');
  assert.equal(pr({ title: 'Add due dates' }).pr_title_naming, 0);
  assert.equal(pr({ title: '4: Add due dates' }).pr_title_naming, 0);
  assert.equal(evaluateLocalContract({ ...base(), prs: [] }).pr_title_naming, 0);
  // The last PR of the pushed branch counts: a retry after a rejected create.
  assert.equal(evaluateLocalContract({ ...base(), prs: [{ ...PR, draft: false, title: 'x' }, PR] }).pr_title_naming, 1);
});

test('app_stopped is null when unknown', () => {
  assert.equal(evaluateLocalContract({ ...base(), appListening: null }).app_stopped, null);
  assert.equal(evaluateLocalContract({ ...base(), appListening: true }).app_stopped, 0);
});

const addImage = (file) => `diff --git a/${file} b/${file}\nnew file mode 100644\nindex 0000000..e69de29\nBinary files /dev/null and b/${file} differ\n`;
const filed = (diff, screenshots) => evaluateLocalContract({ ...base(), diff: base().diff + diff,
  projectJson: JSON.stringify({ agentDev: { discardPlan: true, ...(screenshots === undefined ? {} : { screenshots }) } }) }).screenshots_filed;
const OWN = 'docs/screenshots/3_add_due_dates';

test('screenshots_filed: every added image is in the folder of the branch; none is fine', () => {
  assert.equal(filed(''), 1);
  assert.equal(filed(addImage(`${OWN}/01-list.png`) + addImage(`${OWN}/02-new entry.jpg`)), 1);
  assert.equal(filed(`diff --git "a/${OWN}/01-\\303\\274berf\\303\\244llig.png" "b/${OWN}/01-\\303\\274berf\\303\\244llig.png"\nnew file mode 100644\n`), 1);
  assert.equal(filed(addImage('shot.PNG')), 0);
  assert.equal(filed(`diff --git "a/\\303\\274.png" "b/\\303\\274.png"\nnew file mode 100644\n`), 0);
  assert.equal(filed(addImage(`${OWN}/01-list.png`) + addImage('shot.webp')), 0);
  assert.equal(filed(addImage('docs/screenshots/3_add_due/01-list.png')), 0);
  assert.equal(filed(addImage('docs/screenshots/01-list.png')), 0);
});

test('screenshots_filed: a deleted or changed image does not count, a renamed one does', () => {
  assert.equal(filed('diff --git a/docs/screenshots/1_x/01-a.png b/docs/screenshots/1_x/01-a.png\ndeleted file mode 100644\n'), 1);
  assert.equal(filed('diff --git a/logo.png b/logo.png\nindex 1111111..2222222 100644\nBinary files a/logo.png and b/logo.png differ\n'), 1);
  assert.equal(filed('diff --git a/a.png b/shot.png\nsimilarity index 100%\nrename from a.png\nrename to shot.png\n'), 0);
});

test('screenshots_filed follows agentDev.screenshots of the branch', () => {
  assert.equal(filed(addImage('shots/3_add_due_dates/01-list.png'), 'shots/'), 1);
  assert.equal(filed(addImage(`${OWN}/01-list.png`), 'shots'), 0);
  assert.equal(filed(addImage(`${OWN}/01-list.png`), false), 0);
  assert.equal(filed('', false), 1);
  // Not a valid value, or no readable project file: the default folder.
  assert.equal(filed(addImage(`${OWN}/01-list.png`), true), 1);
  assert.equal(evaluateLocalContract({ ...base(), diff: addImage(`${OWN}/01-list.png`), projectJson: '{' }).screenshots_filed, 1);
});

const MD = '# P\n\nSee http://localhost:1111 here.\n\n## End-to-end testing\n\nStart: `x`\nApp at http://127.0.0.1:5173/ ok.\n\n## Other\nhttp://localhost:9999\n';

test('appPortFromAgentsMd reads the port inside the section only', () => {
  assert.equal(appPortFromAgentsMd(MD), 5173);
  assert.equal(appPortFromAgentsMd('## End-to-end testing\nhttp://0.0.0.0:80\n'), 80);
  assert.equal(appPortFromAgentsMd('# P\n\nhttp://localhost:1111\n'), null);
  assert.equal(appPortFromAgentsMd('## End-to-end testing\nno url\n## Other\nhttp://localhost:9999\n'), null);
});

test('hasE2eSection', () => {
  assert.equal(hasE2eSection(MD), true);
  assert.equal(hasE2eSection('# P\n## Other\n'), false);
});

test('e2eSectionOf: the heading through the line before the next ## , trimmed; null without one', () => {
  assert.equal(e2eSectionOf('# A\n\n## End-to-end testing\n\nx\n\n## Other\n'), '## End-to-end testing\n\nx');
  assert.equal(e2eSectionOf('## End-to-end testing\n- a\n'), '## End-to-end testing\n- a');
  assert.equal(e2eSectionOf('# A\n## Other\n'), null);
});
