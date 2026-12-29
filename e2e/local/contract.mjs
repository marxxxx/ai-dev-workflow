// File-backend adw skill contract checks. Never asserts on superpowers internals.
import { screenshotsDir } from '../../agent-src/lib/config.mjs';

export const LOCAL_CONTRACT_CHECKS = ['ticket_review', 'spec_section', 'spec_section_condensed', 'summary_section', 'cost_section', 'only_allowed_sections', 'branch_pushed', 'branch_naming', 'pr_draft', 'pr_title_naming', 'app_stopped', 'no_worktree', 'screenshots_filed', 'plan_discarded', 'plan_choice_recorded'];

const ALLOWED = ['Approved Spec', 'Implementation Summary', 'Cost Summary'];
// A spec or plan path as superpowers writes them; the adw skill never names one on the ticket. Duplicated in
// e2e/tasks/_shared/tests/checks.mjs, which is not shipped and cannot import this module.
const DOC_PATH = /\b(?:specs|plans)\/[\w.-]+\.md\b/;
// Diff headers: a path with special characters is quoted ("a/caf\303\251.md"), one with spaces is not.
const PLAN_IN_DIFF = /^diff --git (?:.* )?"?a\/(?:.*\/)?plans\/.*\.md"?(?: |$)/m;

// The added lines of every file in `diff` whose path matches `fileRe`, without the leading `+`.
export function addedText(diff, fileRe) {
  return diff.split(/^diff --git /m).filter((chunk) => fileRe.test(/^a\/(\S+)/.exec(chunk)?.[1] ?? ''))
    .flatMap((chunk) => chunk.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1)))
    .join('\n');
}

// The images `diff` adds (new, renamed or copied files), as paths; a path git quotes keeps its escapes. Duplicated in
// e2e/tasks/_shared/tests/checks.mjs.
export function addedImages(diff) {
  return diff.split(/^diff --git /m).slice(1).map((chunk) => {
    const header = chunk.split(/^@@ /m)[0];
    const file = /^new file mode /m.test(header) ? /^"?a\/(.+?)"? "?b\/\1"?$/m.exec(header) : /^(?:rename|copy) to "?(.+?)"?$/m.exec(header);
    return file?.[1] ?? '';
  }).filter((file) => /\.(png|jpe?g|webp|gif)$/i.test(file));
}

// The folder the project's screenshots belong in, null when it wants none; the default when its file cannot be read.
function screenshotsFolder(projectJson) {
  try { return screenshotsDir(JSON.parse(projectJson)); } catch { return screenshotsDir({}); }
}

// True when a .adw/project.json text records the adw skill's remembered "discard the plan" answer. Duplicated in
// e2e/tasks/_shared/tests/checks.mjs.
export function discardPlanRecorded(projectJson) {
  try { return JSON.parse(projectJson)?.agentDev?.discardPlan === true; } catch { return false; }
}

// Pure: `ticketFile` is the ticket file's TEXT (the CLI reads it), `ticket` its number. `prs` are the pull requests the
// e2e layer's fake gh/tea/az recorded (image/pr-cli.mjs); the last one of the pushed branch counts.
// Sections are the `\n---\n## <Title>` blocks the adw skill appends; the first chunk is frontmatter + body.
// `worktrees`: how many worktrees the clone has; the adw skill works in place, so 1. `projectJson`: the pushed branch's
// .adw/project.json text ('' when absent). `plansLeft`: plan files left untracked or ignored in the clone.
export function evaluateLocalContract({ ticket, ticketFile, branches, prs = [], diff, appListening, worktrees, projectJson = '', plansLeft = [] }) {
  const sections = ticketFile.split('\n---\n## ').slice(1).map((s) => ({ title: s.split('\n')[0].trim(), text: s }));
  const body = (t) => sections.filter((s) => s.title === t).map((s) => s.text).join('\n');
  const status = /^status:\s*(\S+)\s*$/m.exec(ticketFile.split('\n---\n')[0])?.[1];
  const summary = body('Implementation Summary');
  const ok = (v) => (v ? 1 : 0);
  const spec = body('Approved Spec');
  const specFile = addedText(diff, /\bspecs\/[\w.-]+\.md$/);
  const folder = screenshotsFolder(projectJson);
  const pr = branches.length === 1 ? prs.filter((p) => p.branch === branches[0]).at(-1) : undefined;
  return {
    ticket_review: ok(status === 'review'),
    spec_section: ok(spec !== ''),
    spec_section_condensed: ok(!sections.some((s) => DOC_PATH.test(s.text)) && (specFile === '' || sections.filter((s) => s.title === 'Approved Spec').every((s) => s.text.length < specFile.length))),
    summary_section: ok(summary !== '' && /end[- ]to[- ]end|ende[- ]zu[- ]ende|e2e/i.test(summary)),
    cost_section: ok(body('Cost Summary') !== ''),
    only_allowed_sections: ok(sections.every((s) => ALLOWED.includes(s.title))),
    branch_pushed: ok(branches.length === 1),
    branch_naming: ok(branches.length === 1 && new RegExp(`^${ticket}_[a-z0-9_]+$`).test(branches[0])),
    pr_draft: ok(pr?.draft === true),
    pr_title_naming: ok(new RegExp(`^${ticket}: \\S`).test(pr?.title ?? '')),
    app_stopped: appListening === null ? null : ok(!appListening),
    no_worktree: ok(worktrees === 1),
    screenshots_filed: ok(addedImages(diff).every((f) => folder !== null && branches.length === 1 && f.startsWith(`${folder}/${branches[0]}/`))),
    plan_discarded: ok(!PLAN_IN_DIFF.test(diff) && plansLeft.length === 0),
    plan_choice_recorded: ok(discardPlanRecorded(projectJson)),
  };
}

// The `## End-to-end testing` heading through the line before the next `## ` (or the end), trimmed; null without one.
export function e2eSectionOf(markdown) {
  const start = /^## End-to-end testing\s*$/mi.exec(markdown);
  if (!start) return null;
  const rest = markdown.slice(start.index + start[0].length);
  return (start[0] + rest.split(/^## /m)[0]).trim();
}

export const hasE2eSection = (markdown) => e2eSectionOf(markdown) !== null;

// First local app URL's port inside the E2E section.
export function appPortFromAgentsMd(markdown) {
  const m = /http:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0):(\d+)/.exec(e2eSectionOf(markdown) ?? '');
  return m ? Number(m[1]) : null;
}
