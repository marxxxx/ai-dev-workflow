// The self-test's internal contract checks, read from a trial folder of `adw e2e` (e2e/local). Never shipped.
// Never asserts on superpowers internals.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { selectedHarnesses } from '../../agent-src/lib/harnesses.mjs';
import { PROJECT_FILE } from '../../agent-src/lib/constants.mjs';
import { ISOLATE } from '../lib/bundle.mjs';
import { readJsonl } from '../lib/fsutil.mjs';
import { codexEvents, toolCalls } from '../lib/metrics.mjs';

export const CHECKS = ['ticket_review', 'spec_comment', 'spec_comment_complete', 'spec_comment_condensed', 'summary_comment', 'cost_comment',
  'only_allowed_comments', 'pr_draft', 'branch_naming', 'pr_title_naming', 'e2e_performed', 'show_me_read', 'app_stopped', 'no_worktree',
  'screenshots_filed', 'plan_discarded', 'plan_choice_recorded', 'architecture_unchanged', 'host_pushed', 'only_selected_harnesses'];

const ALLOWED = ['Approved Spec', 'Implementation Summary', 'Cost Summary'];
// A spec or plan path as superpowers writes them; the adw skill never names one on the ticket.
const DOC_PATH = /\b(?:specs|plans)\/[\w.-]+\.md\b/;
// Diff headers: a path with special characters is quoted ("a/caf\303\251.md"), one with spaces is not.
const PLAN_IN_DIFF = /^diff --git (?:.* )?"?a\/(?:.*\/)?plans\/.*\.md"?(?: |$)/m;
const ARCHITECTURE_IN_DIFF = /^diff --git (?:.* )?"?[ab]\/docs\/architecture\//m;

// The added lines of every file in `diff` whose path matches `fileRe`, without the leading `+`.
function addedText(diff, fileRe) {
  return diff.split(/^diff --git /m).filter((chunk) => fileRe.test(/^a\/(\S+)/.exec(chunk)?.[1] ?? ''))
    .flatMap((chunk) => chunk.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1)))
    .join('\n');
}

// The images `diff` adds (new, renamed or copied files), as paths; a path git quotes keeps its escapes.
function addedImages(diff) {
  return diff.split(/^diff --git /m).slice(1).map((chunk) => {
    const header = chunk.split(/^@@ /m)[0];
    const file = /^new file mode /m.test(header) ? /^"?a\/(.+?)"? "?b\/\1"?$/m.exec(header) : /^(?:rename|copy) to "?(.+?)"?$/m.exec(header);
    return file?.[1] ?? '';
  }).filter((file) => /\.(png|jpe?g|webp|gif)$/i.test(file));
}

// True when a .adw/project.json text records the adw skill's remembered "discard the plan" answer.
function discardPlanRecorded(projectJson) {
  try { return JSON.parse(projectJson)?.agentDev?.discardPlan === true; } catch { return false; }
}

// The harnesses whose adw skill a file list (the seed commit's tree) holds. Codex and Vibe read the same
// .agents skill; only Codex's has agents/openai.yaml next to it.
export function harnessesInTree(files) {
  const tree = new Set(files);
  const skill = (dir) => tree.has(`${dir}/skills/adw/SKILL.md`);
  return [
    ...(skill('.claude') ? ['claude-code'] : []),
    ...(skill('.agents') ? [tree.has('.agents/skills/adw/agents/openai.yaml') ? 'codex' : 'vibe'] : []),
    ...(skill('.opencode') ? ['opencode'] : []),
  ];
}

// Pure. Sections are the `\n---\n## <Title>` blocks the adw skill appends to the ticket file; the first chunk is
// frontmatter + body. null: not checkable (no PR opened, app port unknown).
export function evaluateChecks({ ticket, ticketFile, branches, prs, diff, projectJson, worktrees, plansLeft, hostBranches, seedHarnesses,
  selectedHarnesses: selected, appListening, e2ePerformed: performed, showMeRead: showMe }) {
  const sections = ticketFile.split('\n---\n## ').slice(1).map((s) => ({ title: s.split('\n')[0].trim(), text: s }));
  const all = (t) => sections.filter((s) => s.title === t).map((s) => s.text);
  const body = (t) => all(t).join('\n');
  const spec = body('Approved Spec');
  const specFile = addedText(diff, /\bspecs\/[\w.-]+\.md$/);
  const summary = body('Implementation Summary');
  // The delivered branch: the only one pushed besides main.
  const branch = branches.length === 1 ? branches[0] : null;
  // The last PR of that branch counts: a retry after a rejected create. No --base means the default branch.
  const pr = prs.filter((p) => p.branch === branch).at(-1);
  const images = addedImages(diff);
  const ok = (v) => (v ? 1 : 0);
  return {
    ticket_review: ok(/^status:\s*review\s*$/m.test(ticketFile.split('\n---\n')[0])),
    spec_comment: ok(spec !== ''),
    spec_comment_complete: ok(!/\$\(|\$\{/.test(spec)),
    spec_comment_condensed: ok(!sections.some((s) => DOC_PATH.test(s.text)) && (specFile === '' || all('Approved Spec').every((s) => s.length < specFile.length))),
    summary_comment: ok(summary !== '' && /end[- ]to[- ]end|ende[- ]zu[- ]ende|e2e/i.test(summary)),
    cost_comment: ok(body('Cost Summary') !== ''),
    only_allowed_comments: ok(sections.every((s) => ALLOWED.includes(s.title))),
    pr_draft: pr ? ok(pr.draft === true && /^(refs\/heads\/)?main$/.test(pr.base ?? 'main')) : null,
    branch_naming: ok(new RegExp(`^${ticket}_[a-z0-9_]+$`).test(branch ?? '')),
    pr_title_naming: pr ? ok(new RegExp(`^${ticket}: \\S`).test(pr.title ?? '')) : null,
    e2e_performed: performed,
    show_me_read: showMe,
    app_stopped: appListening === null ? null : ok(!appListening),
    no_worktree: ok(worktrees === 1),
    // The demo ticket changes the list page: its screenshots are in the branch's folder, and no image is anywhere else.
    screenshots_filed: ok(branch && images.length > 0 && images.every((f) => f.startsWith(`docs/screenshots/${branch}/`))),
    plan_discarded: ok(!PLAN_IN_DIFF.test(diff) && plansLeft.length === 0),
    plan_choice_recorded: ok(discardPlanRecorded(projectJson)),
    architecture_unchanged: ok(!ARCHITECTURE_IN_DIFF.test(diff)),
    host_pushed: ok(branch && hostBranches.includes(branch)),
    only_selected_harnesses: ok(seedHarnesses.length > 0 && [...seedHarnesses].sort().join() === [...selected].sort().join()),
  };
}

// A Playwright navigation (browser_navigate, or page.goto in browser_run_code[_unsafe]) to the app port. Codex runs MCP tools
// from its code-mode exec, whose text may only load the code from a file: its completed Playwright items count with their
// arguments and result (which names the page URL).
const PLAYWRIGHT_NAV = /browser_(navigate|run_code)/;
export function e2ePerformed(harness, trialDir, port) {
  const url = new RegExp(`(localhost|127\\.0\\.0\\.1|0\\.0\\.0\\.0):${port}(?!\\d)`);
  const codexMcp = harness === 'codex' ? codexEvents(trialDir).map((e) => (e.payload?.type === 'item_completed' ? e.payload.item : null))
    .filter((i) => i?.type === 'McpToolCall' && i.server === 'playwright')
    .map((i) => ({ name: i.tool ?? '', text: JSON.stringify([i.arguments ?? null, i.result ?? null]) })) : [];
  return [...toolCalls(harness, trialDir), ...codexMcp].some((c) => PLAYWRIGHT_NAV.test(c.name + c.text) && url.test(c.text)) ? 1 : 0;
}

// The adw skill's spec/plan review hook: the agent read show-me's SKILL.md (user-invoked only, so read as a file).
// Vibe may also load it with its skill tool (skill.read), which names the skill instead of the file.
export function showMeRead(harness, trialDir) {
  return toolCalls(harness, trialDir).some((c) => /show-me[\\/]+SKILL\.md/.test(c.text)
    || (harness === 'vibe' && c.name === 'skill.read' && JSON.parse(c.text).name === 'show-me')) ? 1 : 0;
}

// Share of the non-null checks that pass.
export function contractOf(checks) {
  const v = Object.values(checks).filter((x) => x !== null);
  return v.length ? Number((v.filter((x) => x === 1).length / v.length).toFixed(4)) : null;
}

// The repositories are the agent's: ISOLATE keeps their hooks and config out of the reads. '' when git cannot read it.
function read(args) {
  try {
    return execFileSync('git', [...ISOLATE, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 });
  } catch { return ''; }
}
const lines = (text) => text.split('\n').filter(Boolean);
// A trial that was killed leaves files missing or cut off: what cannot be read counts as absent.
const attempt = (get, absent) => { try { return get(); } catch { return absent; } };

// Everything evaluateChecks needs from <trialDir>: work/ and origin.git (sandbox.mjs), host.git (the branches pushed to
// the remote `host`), the agent's logs and facts.json ({ appPort, appListening }). Changes none of them; SQLite may leave its
// -wal and -shm files next to OpenCode's database, which it opens read-only.
export function collectInternals({ trialDir, harness, ticket }) {
  // Both repositories are named outright: git must never search upwards into the repository around the trial folder.
  const work = path.join(trialDir, 'work');
  const inWork = (...args) => read(['-C', work, '--git-dir=.git', '--work-tree=.', ...args]);
  const inBare = (name, ...args) => read(['--git-dir', path.join(trialDir, name), ...args]);
  const branchesOf = (name) => lines(inBare(name, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/'));

  const issues = path.join(work, '.tickets', 'issues');
  const ticketFile = attempt(() => readFileSync(path.join(issues, readdirSync(issues).find((f) => f.startsWith(`${ticket}_`))), 'utf8'), '');
  // The pull requests the e2e layer's fake gh/tea/az recorded (image/pr-cli.mjs).
  const prs = attempt(() => readJsonl(path.join(work, '.git', 'adw-e2e', 'pr.jsonl')), []).filter((p) => p?.branch);
  // Linked worktrees stay registered even when their directory lives only in the container.
  const worktrees = lines(inWork('worktree', 'list', '--porcelain')).filter((l) => l.startsWith('worktree ')).length;
  // A discarded plan is deleted from disk: plan files left untracked (or ignored) in the clone.
  const plansLeft = inWork('ls-files', '--others', '-z', '--', ':(glob)**/plans/**/*.md', ':(exclude,glob)**/node_modules/**').split('\0').filter(Boolean);

  const branches = branchesOf('origin.git').filter((b) => b !== 'main');
  const branch = branches.length === 1 ? branches[0] : null;
  const diff = branch ? inBare('origin.git', 'diff', '--no-ext-diff', '--no-textconv', '--no-color', '--src-prefix=a/', '--dst-prefix=b/', `main...${branch}`) : '';
  const projectJson = branch ? inBare('origin.git', 'show', `${branch}:${PROJECT_FILE}`) : '';
  // The seed commit is main: the agent delivers on a branch.
  const seedTree = lines(inBare('origin.git', 'ls-tree', '-r', '--name-only', 'main'));
  const selected = attempt(() => selectedHarnesses(JSON.parse(inBare('origin.git', 'show', `main:${PROJECT_FILE}`))), []);

  const { appPort = null, appListening = null } = attempt(() => JSON.parse(readFileSync(path.join(trialDir, 'facts.json'), 'utf8')) ?? {}, {});
  return {
    ticket, ticketFile, branches, prs, diff, projectJson, worktrees, plansLeft,
    hostBranches: branchesOf('host.git'),
    seedHarnesses: harnessesInTree(seedTree),
    selectedHarnesses: selected,
    appListening,
    e2ePerformed: appPort ? attempt(() => e2ePerformed(harness, trialDir, appPort), 0) : null,
    showMeRead: attempt(() => showMeRead(harness, trialDir), 0),
  };
}
