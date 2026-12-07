# Auto-delete the plan file Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "yes" to discarding the plan deletes the plan file and records `agentDev.discardPlan: true` in `.adw/project.json`, so later runs delete without asking; both E2E contracts check it.

**Architecture:** Prose change in `agent-dev`'s integration hook (the agent reads/writes the key at runtime; no generator change). The E2E contracts get a new `plan_choice_recorded` check (PR head's `.adw/project.json` has the key) and `plan_discarded` also fails when a plan file is left untracked/ignored in the working tree.

**Tech Stack:** Node >=24 builtins, `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-07-auto-delete-plan-design.md`

## Global Constraints

- Zero runtime dependencies; LF line endings.
- Key: `"agentDev": { "discardPlan": true }` in `.adw/project.json`. Only `true` counts; a "no" is never recorded.
- New check name: `plan_choice_recorded` (both contracts).
- Plan files left on disk: `git ls-files --others -z -- ':(glob)**/plans/**/*.md'` (untracked incl. ignored), run in the agent's checkout.
- `e2e/tasks/_shared/tests/checks.mjs` cannot import from `e2e/local/` (not shipped together): duplicate the small helper, as `DOC_PATH` already is.
- Version 0.44.0.

## Review Focus

- `.adw/project.json` missing at PR head (or invalid JSON) → `plan_choice_recorded` is 0, never a throw. Tested in Tasks 1 and 2.
- `discardPlan: "true"` (string) or `false` → 0. Tested in Task 1.
- A plan path with spaces in the working tree (`plans/my plan.md`) still counts as left. Tested in Task 2 (sandbox).
- The ticket file (`.tickets/issues/…md`) is never a plan left on disk. Tested in Task 2 (sandbox).
- No PR branch (Harbor clone failed / local no branch) → `projectJson` is `''`, check 0, no crash. Covered by the `''` default in Tasks 1–2.

---

### Task 1: Harbor contract

**Files:**
- Modify: `e2e/tasks/_shared/tests/checks.mjs`
- Modify: `e2e/tasks/_shared/tests/verify.mjs:33-55`
- Modify: `e2e/lib/trial.mjs:9-11` (`CONTRACT_CHECKS`: append `'plan_choice_recorded'` after `'plan_discarded'`)
- Test: `e2e/tasks/_shared/tests/checks.test.mjs`

**Interfaces:**
- Produces: `export function discardPlanRecorded(projectJson: string): boolean` in `checks.mjs`; `evaluateContract({ …, projectJson = '', plansLeft = [] })` returns the existing keys plus `plan_choice_recorded` (inserted after `plan_discarded`).

- [ ] **Step 1: Write the failing tests** in `checks.test.mjs`:
  - extend `good` with `projectJson: JSON.stringify({ agentDev: { discardPlan: true } })`, `plansLeft: []`; the "every check" test now expects `17` keys.
  - `test('the plan choice counts only as a recorded true in .adw/project.json')`: `discardPlanRecorded` is `false` for `''`, `'{'`, `'{}'`, `JSON.stringify({ agentDev: { discardPlan: false } })`, `JSON.stringify({ agentDev: { discardPlan: 'true' } })`; `true` for the `good` value; `evaluateContract({ ...good, projectJson: '' }).plan_choice_recorded === 0`.
  - `test('a plan file left in the working tree fails plan_discarded')`: `evaluateContract({ ...good, plansLeft: ['docs/superpowers/plans/x.md'] }).plan_discarded === 0`.
- [ ] **Step 2: Run** `node --test e2e/tasks/_shared/tests/checks.test.mjs` — Expected: FAIL (`discardPlanRecorded` not exported, 16 keys).
- [ ] **Step 3: Implement** `discardPlanRecorded` (try `JSON.parse`, `?.agentDev?.discardPlan === true`, catch → false); add `projectJson = ''`, `plansLeft = []` params; `plan_discarded: ok(!PLAN_IN_DIFF.test(prDiff) && plansLeft.length === 0)`; `plan_choice_recorded: ok(discardPlanRecorded(projectJson))`. Update the `worktrees` comment block to also describe `projectJson` (PR head's `.adw/project.json` text, `''` when absent) and `plansLeft`.
- [ ] **Step 4: Wire `verify.mjs`:** declare `let projectJson = ''` next to `prDiff`; inside the PR `try`, after the diff, read `path.join(dir, '.adw/project.json')` when it exists. After the worktree list: `const plansLeft = run('/workspace', 'git', ['-c', 'safe.directory=*', 'ls-files', '--others', '-z', '--', ':(glob)**/plans/**/*.md']).out.split('\0').filter(Boolean);` write it as `plans-left.txt` (one per line); pass both to `evaluateContract`. Import `existsSync`/`readFileSync` if not yet imported.
- [ ] **Step 5: Add `'plan_choice_recorded'` to `CONTRACT_CHECKS`** in `e2e/lib/trial.mjs`.
- [ ] **Step 6: Run** `node --test e2e/tasks/_shared/tests/checks.test.mjs e2e/lib/trial.test.mjs` — Expected: PASS.
- [ ] **Step 7: Commit** `feat(e2e): check the recorded plan choice and no plan left on disk (Harbor)`.

### Task 2: Local (`adw e2e`) contract

**Files:**
- Modify: `e2e/local/contract.mjs`
- Modify: `e2e/local/sandbox.mjs:101-116` (`collectSandbox`)
- Modify: `e2e/local/cli.mjs:292-293`
- Test: `e2e/local/contract.test.mjs`, `e2e/local/sandbox.test.mjs`

**Interfaces:**
- Consumes: the same semantics as Task 1's `discardPlanRecorded` (duplicate it here, exported from `contract.mjs`).
- Produces: `evaluateLocalContract({ …, projectJson = '', plansLeft = [] })` with `plan_choice_recorded` appended after `plan_discarded` in `LOCAL_CONTRACT_CHECKS` and the result; `collectSandbox` returns `{ …, projectJson: string, plansLeft: string[] }` (both also in the no-branch early return: `projectJson: ''`).

- [ ] **Step 1: Write the failing tests:**
  - `contract.test.mjs`: `base()` gains `projectJson: JSON.stringify({ agentDev: { discardPlan: true } })`, `plansLeft: []` (the all-pass test then covers the new key); add asserts that `projectJson: ''` gives `plan_choice_recorded === 0` and `plansLeft: ['docs/superpowers/plans/x.md']` gives `plan_discarded === 0`.
  - `sandbox.test.mjs`, in the collectSandbox test: `none.projectJson === ''` and `none.plansLeft` deep-equals `[]`; on `feat/7`, before the commit, write `.adw/project.json` containing `{"agentDev":{"discardPlan":true}}` into `sb.work` (mkdir `.adw` if needed) so `JSON.parse(one.projectJson).agentDev.discardPlan === true`; then write untracked `docs/superpowers/plans/my plan.md` in `sb.work` and assert `collectSandbox(...).plansLeft` deep-equals `['docs/superpowers/plans/my plan.md']` (the ticket file under `.tickets/issues/` is not listed).
- [ ] **Step 2: Run** `node --test e2e/local/contract.test.mjs e2e/local/sandbox.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** in `contract.mjs` as in Task 1 Step 3. In `collectSandbox`: `plansLeft` from `git(['-C', work, 'ls-files', '--others', '-z', '--', ':(glob)**/plans/**/*.md']).split('\0').filter(Boolean)` (computed before the early return); `projectJson` from `git(['-C', origin, 'show', `${branches[0]}:.adw/project.json`])`, `''` when that throws.
- [ ] **Step 4: Pass both** from `collected` into `evaluateLocalContract` in `cli.mjs`; add `projectJson: ''`, `plansLeft: []` to the two `collectSandbox` fakes in `cli.test.mjs` only if a test then fails.
- [ ] **Step 5: Run** `npm test` — Expected: PASS (includes `record.test.mjs`, `cli.test.mjs`, `package.test.mjs`).
- [ ] **Step 6: Commit** `feat(e2e): check the recorded plan choice and no plan left on disk (adw e2e)`.

### Task 3: agent-dev hook, README, version

**Files:**
- Modify: `agent-src/skills/agent-dev/body.md:93-96`
- Modify: `README.md` (line ~150, a new "Upgrading to v0.44.0" note above v0.43.0's at ~299, every `@0.43.0`)
- Modify: `package.json` (`version` → `0.44.0`)

Prose only: no new tests (AGENTS.md TDD workstyle).

- [ ] **Step 1: Rewrite the plan sentences** of the **Integration options offered** hook to say: if a plan file exists for this work (also from an earlier run) and `.adw/project.json` has `"agentDev": { "discardPlan": true }`, delete it without asking. Otherwise ask whether to discard the plan documents (default: yes); on yes, delete it (`git rm` if tracked on the branch, otherwise delete the file), set that key in `.adw/project.json` keeping every other key, commit both, and tell the user once that removing the key brings the question back. A no is not recorded. The spec is not affected. Drop "the local file stays for a resume". Keep it about as short as today.
- [ ] **Step 2: README.** Step 3 text: "Before that it asks whether to discard the plan (default yes); if so, the plan file is deleted, and the answer is remembered in `.adw/project.json` (`agentDev.discardPlan`) so later runs don't ask." New note: `**Upgrading to v0.44.0.** Discarding the plan before the PR now deletes the plan file instead of only keeping it out of the PR, and \`agent-dev\` remembers a yes in \`.adw/project.json\` (\`"agentDev": { "discardPlan": true }\`); remove the key to be asked again. \`upgrade\` does it.` Replace every `@0.43.0` with `@0.44.0` (not the "Upgrading to v0.43.0" heading).
- [ ] **Step 3: Bump** `package.json` `version` to `0.44.0`.
- [ ] **Step 4: Run** `npm test` and `npm pack --dry-run` — Expected: tests PASS; no `files` change needed (no new lib modules).
- [ ] **Step 5: Commit** `feat(agent-dev): delete a discarded plan and remember the choice (#142)`.
