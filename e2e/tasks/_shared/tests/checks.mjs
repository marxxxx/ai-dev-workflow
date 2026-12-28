// adw skill contract checks, evaluated from the Gitea state after a trial. Never asserts on
// superpowers internals.
const starts = (b, t) => b.trimStart().startsWith(`## ${t}`);
// A spec or plan path as superpowers writes them; the adw skill never names one on the ticket.
const DOC_PATH = /\b(?:specs|plans)\/[\w.-]+\.md\b/;
// Diff headers: a path with special characters is quoted ("a/caf\303\251.md"), one with spaces is not.
const PLAN_IN_DIFF = /^diff --git (?:.* )?"?a\/(?:.*\/)?plans\/.*\.md"?(?: |$)/m;
const ARCHITECTURE_IN_DIFF = /^diff --git (?:.* )?"?[ab]\/docs\/architecture\//m;

// The added lines of every file in `diff` whose path matches `fileRe`, without the leading `+`.
export function addedText(diff, fileRe) {
  return diff.split(/^diff --git /m).filter((chunk) => fileRe.test(/^a\/(\S+)/.exec(chunk)?.[1] ?? ''))
    .flatMap((chunk) => chunk.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1)))
    .join('\n');
}

// The images `diff` adds (new, renamed or copied files), as paths; a path git quotes keeps its escapes.
export function addedImages(diff) {
  return diff.split(/^diff --git /m).slice(1).map((chunk) => {
    const header = chunk.split(/^@@ /m)[0];
    const file = /^new file mode /m.test(header) ? /^"?a\/(.+?)"? "?b\/\1"?$/m.exec(header) : /^(?:rename|copy) to "?(.+?)"?$/m.exec(header);
    return file?.[1] ?? '';
  }).filter((file) => /\.(png|jpe?g|webp|gif)$/i.test(file));
}

// True when a .adw/project.json text records the adw skill's remembered "discard the plan" answer.
export function discardPlanRecorded(projectJson) {
  try { return JSON.parse(projectJson)?.agentDev?.discardPlan === true; } catch { return false; }
}

// The harnesses whose adw skill a file list (the seeded first commit's tree) holds. Codex and Vibe read the same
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

// `worktrees`: how many worktrees the agent's checkout has (`git worktree list`); the adw skill works in place.
// `seedHarnesses`: harnessesInTree of the seeded first commit; a single-harness project has exactly one.
// `projectJson`: the PR head's .adw/project.json text ('' when absent). `plansLeft`: plan files left
// untracked or ignored in the agent's checkout; a discarded plan is deleted, not only kept out of the PR.
export function evaluateContract({ issue, comments, pulls, prDiff, appListening, worktrees, projectJson = '', plansLeft = [], hostBranches = [], seedHarnesses = [] }) {
  const bodies = comments.map((c) => c.body);
  const status = issue.labels.map((l) => l.name).filter((n) => n.startsWith('status:'));
  const spec = bodies.filter((b) => starts(b, 'Approved Spec')).join('\n');
  const summary = bodies.find((b) => starts(b, 'Implementation Summary')) ?? '';
  const pr = pulls.length === 1 ? pulls[0] : null;
  const specFile = addedText(prDiff, /\bspecs\/[\w.-]+\.md$/);
  // The ticket changes the list page: its screenshots are in the branch's folder, and no image is anywhere else.
  const images = addedImages(prDiff);
  const ok = (v) => (v ? 1 : 0);
  return {
    ticket_open: ok(issue.state === 'open'),
    ticket_review: ok(status.length === 1 && status[0] === 'status:review'),
    spec_comment: ok(spec !== ''),
    spec_comment_complete: ok(!/\$\(|\$\{/.test(spec)),
    spec_comment_condensed: ok(!bodies.some((b) => DOC_PATH.test(b)) && (specFile === '' || bodies.filter((b) => starts(b, 'Approved Spec')).every((b) => b.length < specFile.length))),
    summary_comment: ok(summary !== '' && /end[- ]to[- ]end|ende[- ]zu[- ]ende|e2e/i.test(summary)),
    cost_comment: ok(bodies.some((b) => starts(b, 'Cost Summary'))),
    only_allowed_comments: ok(bodies.every((b) => /^## (Approved Spec|Implementation Summary|Cost Summary)/.test(b.trimStart()))),
    pr_draft: ok(pr && /^WIP:/i.test(pr.title) && pr.base?.ref === 'main' && !pr.merged),
    branch_naming: ok(/^1_[a-z0-9_]+$/.test(pr?.head?.ref ?? '')),
    pr_title_naming: ok(/^WIP:\s*1: \S/.test(pr?.title ?? '')),
    app_stopped: ok(!appListening),
    no_worktree: ok(worktrees === 1),
    screenshots_filed: ok(images.length > 0 && images.every((f) => f.startsWith(`docs/screenshots/${pr?.head?.ref}/`))),
    plan_discarded: ok(!PLAN_IN_DIFF.test(prDiff) && plansLeft.length === 0),
    plan_choice_recorded: ok(discardPlanRecorded(projectJson)),
    architecture_unchanged: ok(!ARCHITECTURE_IN_DIFF.test(prDiff)),
    host_pushed: ok(pr && hostBranches.includes(pr.head.ref)),
    only_own_harness: ok(seedHarnesses.length === 1),
  };
}

// The task's own test command (task.toml [verifier.env] TEST_COMMAND): no stack is assumed here.
export function testCommand(env) {
  const command = env.TEST_COMMAND?.trim();
  if (!command) throw new Error('TEST_COMMAND is not set (task.toml [verifier.env])');
  return command;
}

// Runs the agent's own tests on the PR head; run(cwd, cmd, args) returns { ok, out }.
export function runOwnTests(dir, command, run) {
  const r = run(dir, 'bash', ['-c', command]);
  return { pass: r.ok ? 1 : 0, out: r.out };
}
