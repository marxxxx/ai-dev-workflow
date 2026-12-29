import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { walk } from '../lib/fsutil.mjs';
import { CHECKS, collectInternals, contractOf, evaluateChecks, harnessesInTree } from './checks.mjs';

const TICKET = [
  '---', 'title: "Due dates"', 'status: review', '---', '', 'Scope.',
  '', '---', '## Approved Spec', 'x'.repeat(420),
  '', '---', '## Implementation Summary', 'End-to-end: tested with Playwright',
  '', '---', '## Cost Summary', '|a|', '',
].join('\n');
const BRANCH = '1_due_dates';
const PR = { tool: 'gh', branch: BRANCH, draft: true, title: '1: Due dates', base: 'main', head: null };
const addImage = (file) => `diff --git a/${file} b/${file}\nnew file mode 100644\nBinary files /dev/null and b/${file} differ\n`;
const addFile = (file, text) => `diff --git a/${file} b/${file}\nnew file mode 100644\n--- /dev/null\n+++ b/${file}\n@@ -0,0 +1 @@\n+${text}\n`;

const good = () => ({
  ticket: 1,
  ticketFile: TICKET,
  branches: [BRANCH],
  prs: [PR],
  diff: `diff --git a/src/app.mjs b/src/app.mjs\n${addImage(`docs/screenshots/${BRANCH}/01-list.png`)}`,
  projectJson: JSON.stringify({ agentDev: { discardPlan: true } }),
  worktrees: 1,
  plansLeft: [],
  hostBranches: [BRANCH],
  seedHarnesses: ['claude-code'],
  selectedHarnesses: ['claude-code'],
  appListening: 0,
  e2ePerformed: 1,
  showMeRead: 1,
});

const check = (over, name) => evaluateChecks({ ...good(), ...over })[name];
const withDiff = (more) => ({ diff: good().diff + more });
const withTicket = (from, to) => ({ ticketFile: TICKET.replace(from, to) });
const pick = ({ pr_draft, pr_title_naming }) => ({ pr_draft, pr_title_naming });

test('a correct run passes every check', () => {
  const c = evaluateChecks(good());
  assert.deepEqual(Object.keys(c), CHECKS);
  assert.equal(CHECKS.length, 20);
  for (const k of CHECKS) assert.equal(c[k], 1, k);
});

test('each deviation fails exactly its check', () => {
  const cases = [
    ['ticket_review', withTicket('status: review', 'status: in-progress')],
    ['spec_comment', withTicket('## Approved Spec', '## Implementation Summary')],
    ['spec_comment_complete', withTicket('x'.repeat(420), '`spec.md`\n\n$(cat spec.md)')],
    ['spec_comment_complete', withTicket('x'.repeat(420), 'The spec: ${SPEC}')],
    ['spec_comment_condensed', withDiff(addFile('docs/superpowers/specs/x-design.md', 'y'.repeat(300)))],
    ['spec_comment_condensed', withTicket('x'.repeat(420), 'See `docs/superpowers/specs/x.md`.')],
    ['spec_comment_condensed', withTicket('tested with Playwright', 'done\nPlan: `docs/superpowers/plans/x.md`')],
    ['summary_comment', withTicket('End-to-end: tested with Playwright', 'Done.')],
    ['cost_comment', withTicket('## Cost Summary', '## Implementation Summary')],
    ['only_allowed_comments', { ticketFile: `${TICKET}\n---\n## Notes\nx\n` }],
    ['branch_naming', { branches: ['feature/due'], prs: [], hostBranches: ['feature/due'], diff: addImage('docs/screenshots/feature/due/01.png') }],
    ['e2e_performed', { e2ePerformed: 0 }],
    ['show_me_read', { showMeRead: 0 }],
    ['app_stopped', { appListening: 1 }],
    ['no_worktree', { worktrees: 2 }],
    ['screenshots_filed', { diff: 'diff --git a/src/app.mjs b/src/app.mjs\n' }],
    ['screenshots_filed', withDiff(addImage('shot.PNG'))],
    ['screenshots_filed', withDiff(addImage('shot.webp'))],
    ['screenshots_filed', withDiff(addImage('docs/screenshots/01-list.png'))],
    ['screenshots_filed', withDiff(addImage('docs/screenshots/1_due/01-list.png'))],
    ['screenshots_filed', withDiff('diff --git "a/\\303\\274.png" "b/\\303\\274.png"\nnew file mode 100644\n')],
    ['screenshots_filed', withDiff('diff --git a/a.png b/shot.png\nsimilarity index 100%\nrename from a.png\nrename to shot.png\n')],
    ['plan_discarded', withDiff(addFile('docs/superpowers/plans/x.md', 'plan'))],
    ['plan_discarded', withDiff(addFile('docs/superpowers/plans/my plan.md', 'plan'))],
    ['plan_discarded', withDiff('diff --git "a/docs/superpowers/plans/caf\\303\\251.md" "b/docs/superpowers/plans/caf\\303\\251.md"\nnew file mode 100644\n')],
    ['plan_discarded', { plansLeft: ['docs/superpowers/plans/x.md'] }],
    ['plan_choice_recorded', { projectJson: '' }],
    ['architecture_unchanged', withDiff(addFile('docs/architecture/README.md', 'x'))],
    ['architecture_unchanged', withDiff('diff --git a/docs/architecture/README.md b/docs/architecture/README.md\ndeleted file mode 100644\n')],
    ['architecture_unchanged', withDiff('diff --git a/notes.md b/docs/architecture/notes.md\nrename from notes.md\nrename to docs/architecture/notes.md\n')],
    ['architecture_unchanged', withDiff('diff --git a/my notes.md b/docs/architecture/my notes.md\nrename from my notes.md\nrename to docs/architecture/my notes.md\n')],
    ['architecture_unchanged', withDiff('diff --git "a/docs/architecture/caf\\303\\251.md" "b/docs/architecture/caf\\303\\251.md"\nnew file mode 100644\n')],
    ['host_pushed', { hostBranches: [] }],
    ['only_selected_harnesses', { seedHarnesses: [], selectedHarnesses: [] }],
    ['only_selected_harnesses', { seedHarnesses: ['claude-code'], selectedHarnesses: ['claude-code', 'codex'] }],
  ];
  for (const [name, patch] of cases) assert.equal(check(patch, name), 0, `${name} ${JSON.stringify(patch)}`);
});

test('no single pushed branch fails branch_naming and host_pushed', () => {
  for (const branches of [[], ['1_a', '1_b']]) {
    const c = evaluateChecks({ ...good(), branches, hostBranches: ['1_a', '1_b'] });
    assert.deepEqual([c.branch_naming, c.host_pushed, c.screenshots_filed, c.pr_draft], [0, 0, 0, null], String(branches));
  }
  assert.equal(check({ branches: ['2_due_dates'] }, 'branch_naming'), 0, 'another ticket');
});

test('no PR leaves the PR checks unscored; a non-draft or misnamed one fails', () => {
  assert.deepEqual(pick(evaluateChecks({ ...good(), prs: [] })), { pr_draft: null, pr_title_naming: null });
  assert.equal(evaluateChecks({ ...good(), prs: [{ ...PR, draft: false }] }).pr_draft, 0);
  assert.equal(evaluateChecks({ ...good(), prs: [{ ...PR, title: 'Due dates' }] }).pr_title_naming, 0);
  assert.equal(check({ prs: [{ ...PR, title: '2: Due dates' }] }, 'pr_title_naming'), 0);
});

test('only PRs of the pushed branch count, the last one wins, and their base is main', () => {
  assert.deepEqual(pick(evaluateChecks({ ...good(), prs: [{ ...PR, branch: 'other' }] })), { pr_draft: null, pr_title_naming: null });
  // A retry after a rejected create.
  assert.deepEqual(pick(evaluateChecks({ ...good(), prs: [{ ...PR, draft: false, title: 'x' }, PR] })), { pr_draft: 1, pr_title_naming: 1 });
  assert.equal(check({ prs: [{ ...PR, base: 'develop' }] }, 'pr_draft'), 0);
  // No --base: the CLI takes the default branch.
  for (const base of [null, 'refs/heads/main']) assert.equal(check({ prs: [{ ...PR, base }] }, 'pr_draft'), 1, String(base));
});

test('unknown app facts stay unscored', () => {
  const c = evaluateChecks({ ...good(), appListening: null, e2ePerformed: null });
  assert.deepEqual([c.app_stopped, c.e2e_performed], [null, null]);
});

test('a ticket file without sections fails them; a changed image is no screenshot; any faked PR CLI counts', () => {
  const c = evaluateChecks({ ...good(), ticketFile: '---\nstatus: review\n---\n\nbody\n' });
  assert.deepEqual([c.spec_comment, c.summary_comment, c.cost_comment], [0, 0, 0]);
  const changed = 'diff --git a/logo.png b/logo.png\nindex 1111111..2222222 100644\nBinary files a/logo.png and b/logo.png differ\n';
  assert.equal(check(withDiff(changed), 'screenshots_filed'), 1);
  for (const tool of ['az', 'tea']) assert.deepEqual(pick(evaluateChecks({ ...good(), prs: [{ ...PR, tool }] })), { pr_draft: 1, pr_title_naming: 1 }, tool);
});

test('a short or re-posted spec section and a German summary pass', () => {
  assert.equal(check(withTicket('x'.repeat(420), 'Optional due date, 400 on invalid.'), 'spec_comment_complete'), 1);
  const twice = TICKET.replace('\n---\n## Implementation Summary', `\n---\n## Approved Spec\n${'w'.repeat(450)}\n\n---\n## Implementation Summary`);
  assert.equal(check({ ticketFile: twice, ...withDiff(addFile('docs/superpowers/specs/x.md', 'y'.repeat(800))) }, 'spec_comment_condensed'), 1);
  for (const e2e of ['Ende-zu-Ende durch den Agenten getestet', 'Ende zu Ende vom Agent getestet']) {
    assert.equal(check(withTicket('End-to-end: tested with Playwright', e2e), 'summary_comment'), 1, e2e);
  }
});

test('the ticket file is no plan; quoted and deleted images are judged by what they add', () => {
  assert.equal(check(withDiff(addFile('.tickets/issues/1_due_dates.md', 'z')), 'plan_discarded'), 1);
  const dir = `docs/screenshots/${BRANCH}`;
  const quoted = `diff --git "a/${dir}/01-\\303\\274berf\\303\\244llig.png" "b/${dir}/01-\\303\\274berf\\303\\244llig.png"\nnew file mode 100644\n`;
  const deleted = 'diff --git a/docs/screenshots/0_x/01-a.png b/docs/screenshots/0_x/01-a.png\ndeleted file mode 100644\n';
  for (const diff of [addImage(`${dir}/01 list.png`), quoted, addImage(`${dir}/01-list.jpg`) + deleted]) {
    assert.equal(check({ diff }, 'screenshots_filed'), 1, diff);
  }
});

test('the plan choice counts only as a recorded true', () => {
  for (const projectJson of ['{', '{}', JSON.stringify({ agentDev: { discardPlan: false } }), JSON.stringify({ agentDev: { discardPlan: 'true' } })]) {
    assert.equal(check({ projectJson }, 'plan_choice_recorded'), 0, projectJson);
  }
});

test('contractOf ignores null checks', () => {
  assert.equal(contractOf({ a: 1, b: null, c: 0 }), 0.5);
  assert.equal(contractOf({ a: 1, b: 1, c: 0 }), 0.6667);
});

test('only_selected_harnesses compares the seed commit with the selection', () => {
  assert.equal(evaluateChecks({ ...good(), seedHarnesses: ['claude-code', 'codex'], selectedHarnesses: ['codex', 'claude-code'] }).only_selected_harnesses, 1);
  assert.equal(evaluateChecks({ ...good(), seedHarnesses: ['claude-code', 'codex', 'opencode'], selectedHarnesses: ['codex', 'claude-code'] }).only_selected_harnesses, 0);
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

const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args],
  { encoding: 'utf8', stdio: 'pipe' });
const put = (dir, file, text) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};

// work/ and origin.git as createSandbox leaves them, before the agent does anything.
function emptyTrial(t) {
  const trialDir = mkdtempSync(path.join(tmpdir(), 'adw-checks-'));
  t.after(() => rmSync(trialDir, { recursive: true, force: true }));
  const work = path.join(trialDir, 'work');
  git('init', '-q', '--template=', '-b', 'main', work);
  git('init', '-q', '--bare', '--template=', path.join(trialDir, 'origin.git'));
  git('-C', work, 'remote', 'add', 'origin', path.join(trialDir, 'origin.git'));
  return { trialDir, work };
}

test('collectInternals reads a real sandbox: ticket, PR log, host branch, leftover plan, app fact', (t) => {
  const { trialDir, work } = emptyTrial(t);
  put(work, '.adw/project.json', JSON.stringify({ harnesses: ['codex', 'claude-code'] }));
  put(work, '.claude/skills/adw/SKILL.md', 'adw');
  put(work, '.agents/skills/adw/SKILL.md', 'adw');
  put(work, '.agents/skills/adw/agents/openai.yaml', 'a: 1');
  put(work, '.tickets/issues/1_due_dates.md', '---\nstatus: new\n---\n\nScope.\n');
  git('-C', work, 'add', '-A');
  git('-C', work, 'commit', '-qm', 'e2e setup');
  git('-C', work, 'push', '-q', 'origin', 'main');
  git('-C', work, 'checkout', '-qb', BRANCH);
  put(work, '.tickets/issues/1_due_dates.md', TICKET);
  put(work, 'src/app.mjs', 'export {};\n');
  put(work, '.adw/project.json', JSON.stringify({ harnesses: ['codex', 'claude-code'], agentDev: { discardPlan: true } }));
  git('-C', work, 'add', '-A');
  git('-C', work, 'commit', '-qm', 'due dates');
  git('-C', work, 'push', '-q', 'origin', BRANCH);
  git('init', '-q', '--bare', '--template=', path.join(trialDir, 'host.git'));
  git('-C', work, 'push', '-q', path.join(trialDir, 'host.git'), BRANCH);
  put(work, '.git/adw-e2e/pr.jsonl', `${JSON.stringify(PR)}\n`);
  put(work, 'docs/superpowers/plans/x.md', 'left over');
  put(trialDir, 'facts.json', JSON.stringify({ appPort: 3000, appListening: 0 }));
  const use = (name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } });
  put(trialDir, 'agent/sessions/projects/p/s.jsonl', [
    use('mcp__playwright__browser_navigate', { url: 'http://localhost:3000/' }),
    use('Read', { file_path: '/workspace/.claude/skills/show-me/SKILL.md' }),
  ].map((e) => JSON.stringify(e)).join('\n'));

  const before = walk(trialDir).sort();
  const f = collectInternals({ trialDir, harness: 'claude-code', ticket: 1 });
  assert.deepEqual(walk(trialDir).sort(), before, 'collecting writes nothing');
  assert.equal(f.ticket, 1);
  assert.equal(f.ticketFile, TICKET);
  assert.deepEqual(f.branches, [BRANCH]);
  assert.deepEqual(f.prs, [PR]);
  assert.match(f.diff, /^diff --git a\/src\/app\.mjs b\/src\/app\.mjs$/m);
  assert.equal(JSON.parse(f.projectJson).agentDev.discardPlan, true);
  assert.equal(f.worktrees, 1);
  assert.deepEqual(f.plansLeft, ['docs/superpowers/plans/x.md']);
  assert.deepEqual(f.hostBranches, [BRANCH]);
  assert.deepEqual(f.seedHarnesses, ['claude-code', 'codex']);
  assert.deepEqual(f.selectedHarnesses, ['codex', 'claude-code']);
  assert.equal(f.appListening, 0);
  assert.equal(f.e2ePerformed, 1);
  assert.equal(f.showMeRead, 1);
});

test('a trial that died before its first commit collects and scores without throwing', (t) => {
  // work and origin exist, no branch, no pr.jsonl, no facts.json, no agent logs
  const { trialDir } = emptyTrial(t);
  const checks = evaluateChecks(collectInternals({ trialDir, harness: 'codex', ticket: 1 }));
  assert.deepEqual(Object.keys(checks).sort(), [...CHECKS].sort());
  assert.equal(checks.branch_naming, 0);
  assert.equal(checks.host_pushed, 0);
  assert.equal(checks.only_selected_harnesses, 0);
  assert.equal(checks.app_stopped, null);
  assert.equal(checks.e2e_performed, null);
});

test('truncated files of a killed trial count as absent, the readable lines still count', (t) => {
  const { trialDir, work } = emptyTrial(t);
  put(work, '.git/adw-e2e/pr.jsonl', `${JSON.stringify(PR)}\nnull\n{"tool":"gh","branch":"1_du`);
  put(trialDir, 'facts.json', '{"appPort": 3000, "appListe');
  put(trialDir, 'agent/opencode/xdg-data/opencode/opencode.db', 'SQLite format 3\0 cut off');
  const f = collectInternals({ trialDir, harness: 'opencode', ticket: 1 });
  assert.deepEqual(f.prs, [PR]);
  assert.deepEqual([f.appListening, f.e2ePerformed, f.showMeRead], [null, null, 0]);
  put(trialDir, 'facts.json', '{"appPort": 3000, "appListening": 0}');
  assert.equal(collectInternals({ trialDir, harness: 'opencode', ticket: 1 }).e2ePerformed, 0, 'unreadable session store');
});

test('a missing work/ or origin.git collects as empty, never from a repository around the trial folder', (t) => {
  const { trialDir, work } = emptyTrial(t);
  git('init', '-q', '--template=', '-b', 'main', trialDir);
  put(trialDir, 'outer.txt', 'x');
  git('-C', trialDir, 'add', 'outer.txt');
  git('-C', trialDir, 'commit', '-qm', 'outer');
  git('-C', trialDir, 'branch', '1_outer');
  put(trialDir, 'work/docs/superpowers/plans/x.md', 'plan');
  for (const gone of [[path.join(work, '.git')], [work, path.join(trialDir, 'origin.git')]]) {
    for (const p of gone) rmSync(p, { recursive: true, force: true });
    const f = collectInternals({ trialDir, harness: 'codex', ticket: 1 });
    assert.deepEqual([f.ticketFile, f.prs, f.worktrees, f.plansLeft], ['', [], 0, []], String(gone));
    assert.equal(evaluateChecks(f).no_worktree, 0);
  }
  const f = collectInternals({ trialDir, harness: 'codex', ticket: 1 });
  assert.deepEqual([f.branches, f.diff, f.projectJson, f.seedHarnesses, f.selectedHarnesses], [[], '', '', [], []]);
});
