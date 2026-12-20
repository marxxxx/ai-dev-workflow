# Rename the `agent-dev` skill to `adw` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The generated `agent-dev` skill becomes `adw` (`/adw`, `$adw`), and one `upgrade` brings existing projects along.

**Architecture:** Rename the unit dir `agent-src/skills/agent-dev/` → `agent-src/skills/adw/`. `upgrade.mjs` gains a `RENAMED_UNITS` table: its old names feed `obsoleteOutputs()` (banner-checked deletion, existing mechanism) and a new `moveRenamedCustom()` that moves `.adw/custom/skills/<old>/` to `<new>/`. `upgrade` and the `adw e2e` sandbox call it before rendering.

**Tech Stack:** Node ≥24 builtins only, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-20-rename-agent-dev-to-adw-design.md` (ticket #190)

## Global Constraints

- New skill name: `adw`; invoked as `/adw [ticket]` (Claude Code, OpenCode, Vibe) and `$adw [ticket]` (Codex).
- `.adw/project.json` key `agentDev.discardPlan` keeps its name (the body still writes/reads `"agentDev": { "discardPlan": true }`).
- No `agent-dev` alias skill. Historical records (`docs/adw-e2e/<ts>/`, `docs/superpowers/`, `docs/debriefs/`, `e2e/lib/fixtures/vibe/`, `agent-src/lib/fixtures/`) stay untouched.
- Docs: the skill is "the `adw` skill" / `/adw`; the CLI is always `npx @strobl_dev/adw …`, `adw e2e`, or `./adw.sh`.
- No version bump in this branch (release is its own PR); the README note is titled **Upgrading to v0.48.**
- Zero dependencies, LF endings. Never hand-edit generated files.

## Review Focus

1. Second `upgrade` run after the rename: nothing to move, nothing deleted, no conflict note (idempotent) — Task 2 test.
2. Both `.adw/custom/skills/agent-dev/` and `.adw/custom/skills/adw/` exist: both kept, one warning, upgrade exits 0, `adw` customization applies — Task 2 test.
3. `upgrade --dry-run` neither moves the custom dir nor deletes the old skill — Task 2 test.
4. A hand-written `.claude/skills/agent-dev/SKILL.md` without the banner is kept and reported — covered by the existing `keeps same-named files` test once `agent-dev` is in `obsoleteOutputs()` (Task 2 extends `LEGACY_FILES`).
5. The `adw e2e` opening "Nutze den adw Skill …" is not mistaken for "unknown skill" by `answerer.mjs`'s regex — Task 3 test (existing cases, renamed).

Accepted: a consumer's project-owned `.adw/README.md` written by an earlier `init` keeps saying `agent-dev`; adw never rewrites it.

---

### Task 1: Rename the unit

**Files:**
- Move: `agent-src/skills/agent-dev/` → `agent-src/skills/adw/` (`git mv`)
- Modify: `agent-src/skills/adw/manifest.json`, `agent-src/skills/adw/body.md` (self-references only)
- Modify (prose naming the skill): `agent-src/includes/{cost,ticketing-github,ticketing-gitea,ticketing-file,ticketing-azure-devops}.md`, `agent-src/config/ai-workflow.json` (`"meaning": "adw is working on it"`), `agent-src/lib/{onboard,container,config,cost,pipeline}.mjs`, `agent-src/generate.mjs` (comments/copy), `agent-src/container/README.md` (template), `.gitignore` (`/.claude/skills/adw/`, `/.agents/skills/adw/`, `/.opencode/skills/adw/`)
- Test: `agent-src/lib/pipeline.test.mjs`, `agent-src/cli.test.mjs`, `agent-src/lib/container.test.mjs`, `e2e/local/sandbox.test.mjs` (generated paths `skills/agent-dev/` → `skills/adw/`, custom paths `skills/agent-dev/` → `skills/adw/`, banner `+ .adw/custom/skills/adw`, test titles)

**Interfaces:**
- Produces: generated paths `.claude/skills/adw/SKILL.md`, `.opencode/skills/adw/SKILL.md`, `.agents/skills/adw/SKILL.md`, `.agents/skills/adw/agents/openai.yaml`; custom dir `.adw/custom/skills/adw/`.

- [ ] **Step 1: Update the tests to the new paths and names.** In the test files above, replace generated/custom paths and copy assertions; add in `pipeline.test.mjs`: `renderAll` output has no path containing `agent-dev`, and the Claude `adw/SKILL.md` frontmatter has `name: adw` and a description matching `/\/adw or \$adw/`. `container.test.mjs:126` expects `then ask for adw on a ticket.` (keep the sentence as the copy in `container.mjs` says it).
- [ ] **Step 2: Run** `npm test` — Expected: the updated tests FAIL (paths missing).
- [ ] **Step 3: Rename.** `git mv agent-src/skills/agent-dev agent-src/skills/adw`. Manifest: `"name": "adw"`, description `… Use when the user runs /adw or $adw, with or without a ticket id.`, `display_name` `{{project.name}} ADW`, `default_prompt` `Use $adw to implement this {{project.name}} change (optionally: ticket <id>).` Then the prose files listed above, `.gitignore`, and comments.
- [ ] **Step 4: Run** `npm test` — Expected: all PASS except upgrade/e2e tests owned by Tasks 2–3 (none should fail yet; if one does, it belongs to those tasks' files — fix there).
- [ ] **Step 5: Verify** `git grep -n "agent-dev" -- agent-src ':!agent-src/lib/fixtures' ':!agent-src/lib/upgrade*' ':!agent-src/lib/layout.test.mjs'` — Expected: no output. (`layout.test.mjs` keeps `agent-custom/skills/agent-dev`: it models a pre-rename old layout.)
- [ ] **Step 6: Commit** `feat(skill)!: rename the agent-dev skill to adw (#190)`.

### Task 2: Upgrade path

**Files:**
- Modify: `agent-src/lib/upgrade.mjs`, `agent-src/generate.mjs` (`upgrade()`), `e2e/local/sandbox.mjs`
- Test: `agent-src/lib/upgrade.test.mjs`, `agent-src/cli.test.mjs`, `e2e/local/sandbox.test.mjs`

**Interfaces:**
- Produces (in `upgrade.mjs`):
  - `export const RENAMED_UNITS = { skills: { 'agent-dev': 'adw' } };`
  - `obsoleteOutputs()` and `obsoleteUnitDirs()` also cover every old name in `RENAMED_UNITS.skills` (same four files / four dirs per skill as `OBSOLETE_UNITS.skills`, source `agent-src/skills/<old>`). `findCustomLeftovers` is unchanged (renamed units are not "removed workflow").
  - `export function moveRenamedCustom(projectRoot, { dryRun = false } = {}) → { moved: Array<{from, to}>, conflicts: Array<{from, to}> }` — project-relative paths `.adw/custom/skills/<old>` / `.adw/custom/skills/<new>`. Moves (`fs.renameSync`) when `from` exists and `to` does not; when both exist, moves nothing and lists the pair in `conflicts`; with `dryRun`, reports `moved` without moving.

- [ ] **Step 1: Write failing tests in `upgrade.test.mjs`.**
  - Add the four `agent-dev` paths (`.claude/skills/agent-dev/SKILL.md`, `.opencode/skills/agent-dev/SKILL.md`, `.agents/skills/agent-dev/SKILL.md`, `.agents/skills/agent-dev/agents/openai.yaml`) to `LEGACY_FILES`; the existing exact-list, delete, keep and dry-run tests then cover them. In `leaves other skills … untouched`, replace `.claude/skills/agent-dev/SKILL.md` with `.claude/skills/adw/SKILL.md`. In the `findCustomLeftovers` test, replace the `agent-dev` custom dir with `${CUSTOM_DIR}/skills/adw/append.md` (still not a leftover).
  - `moveRenamedCustom moves .adw/custom/skills/agent-dev to adw`: seed `agent-dev/append.md` = `'x'`; result `moved` = `[{ from: '.adw/custom/skills/agent-dev', to: '.adw/custom/skills/adw' }]`, `conflicts` = `[]`; `adw/append.md` reads `'x'`; `agent-dev` gone; a second call returns both arrays empty.
  - `moveRenamedCustom keeps both dirs when the new one exists`: seed both; `moved` `[]`, `conflicts` one pair; both files unchanged.
  - `moveRenamedCustom with dryRun moves nothing`: `moved` has the pair, `agent-dev/append.md` still there, `adw` absent.
- [ ] **Step 2: Run** `node --test agent-src/lib/upgrade.test.mjs` — Expected: FAIL (`moveRenamedCustom` not exported, list mismatch).
- [ ] **Step 3: Implement** `RENAMED_UNITS`, the `obsoleteOutputs`/`obsoleteUnitDirs` extension and `moveRenamedCustom` in `upgrade.mjs`; update the header comment.
- [ ] **Step 4: Run** `node --test agent-src/lib/upgrade.test.mjs` — Expected: PASS.
- [ ] **Step 5: Write failing CLI test in `cli.test.mjs`** — `upgrade renames agent-dev to adw: old skill deleted, customization moved and applied`: project (as in the existing upgrade tests) with `.claude/skills/agent-dev/SKILL.md` carrying the package banner and `.adw/custom/skills/agent-dev/append.md` = `'House rule for {{project.name}}.\n'`. After `upgrade`: status 0; stdout matches `/Moved \.adw\/custom\/skills\/agent-dev → \.adw\/custom\/skills\/adw/` and `/Deleted \.claude\/skills\/agent-dev\/SKILL\.md/`; `.claude/skills/agent-dev` gone; `.claude/skills/adw/SKILL.md` contains `House rule for` and `+ .adw/custom/skills/adw`; `check` then exits 0. A second `upgrade` prints no `Moved` line. Second test — both custom dirs present: status 0, stderr matches `/Kept \.adw\/custom\/skills\/agent-dev: \.adw\/custom\/skills\/adw exists too/`, both dirs remain.
- [ ] **Step 6: Run** `node --test agent-src/cli.test.mjs` — Expected: FAIL.
- [ ] **Step 7: Wire `upgrade()`** in `generate.mjs`: right after `if (conflicts.length) return 1;`, call `moveRenamedCustom(projectRoot, { dryRun })`; print `${dryRun ? 'Would move' : 'Moved'} ${from} → ${to}` per move, and per conflict `console.warn(\`Kept ${from}: ${to} exists too; merge it into ${to} by hand, then delete ${from}.\`)`. Count moves in the `Nothing obsolete found.` condition.
- [ ] **Step 8: Write failing sandbox test in `sandbox.test.mjs`** — base commit with `.adw/custom/skills/agent-dev/append.md` = `'Old custom.\n'`: the trial's `.claude/skills/adw/SKILL.md` contains `Old custom.`
- [ ] **Step 9: Wire `createSandbox`**: call `moveRenamedCustom(work)` before `renderAll(work)`; extend the "Same steps as `upgrade`" comment.
- [ ] **Step 10: Run** `npm test` — Expected: PASS.
- [ ] **Step 11: Commit** `feat(upgrade): move agent-dev outputs and customizations to adw (#190)`.

### Task 3: E2E checks and prompts

**Files:**
- Modify: `e2e/tasks/_shared/tests/checks.mjs` (`harnessesInTree`: `skills/adw/SKILL.md`, `.agents/skills/adw/agents/openai.yaml`), `e2e/tasks/_shared/tests/verify.mjs`, `e2e/lib/fingerprint.mjs` (`skills/adw/SKILL.md`), `e2e/lib/metrics.mjs` (comments), `e2e/local/language.mjs` (openings `Use the adw skill for ticket ${ticket}.` / `Nutze den adw Skill für Ticket ${ticket}.`), `e2e/local/answerer.mjs` (`fallbackCommand` → `/adw` / `$adw`; comment), `e2e/local/{cli,setup,contract,sandbox}.mjs` (comments), `e2e/tasks/_shared/instruction.md` (`adw` skill, `/adw 1`, `$adw 1`, `Nutze den adw Skill für Ticket 1.`), `e2e/tasks/{demo-todo,demo-todo-dotnet}/task.toml` (description)
- Test: `e2e/tasks/_shared/tests/checks.test.mjs`, `e2e/lib/fingerprint.test.mjs`, `e2e/lib/metrics.test.mjs`, `e2e/local/{answerer,language,cli,contract}.test.mjs`

- [ ] **Step 1: Update the tests** to the new paths, openings (`'Nutze den adw Skill für Ticket 7.'`, `'Use the adw skill for ticket 7.'`), fallback commands (`'/adw 7'`, `'$adw 7'`), and unknown-skill replies (`'Unknown skill: adw'`, `'There is no skill named adw.'`, `'Ich kenne den adw Skill nicht.'`; the starting reply `'Ich kenne den adw Skill und starte.'` must still not count as unknown). `metrics.test.mjs:209`: `{ id: 'adw', … }` stays `false`.
- [ ] **Step 2: Run** `npm test` — Expected: those tests FAIL.
- [ ] **Step 3: Implement** the source changes listed above; `UNKNOWN_SKILL` regex unchanged.
- [ ] **Step 4: Run** `npm test` — Expected: PASS. Then `git grep -n "agent-dev" -- e2e ':!e2e/lib/fixtures'` — Expected: no output.
- [ ] **Step 5: Commit** `test(e2e): look for the adw skill and ask for it by name (#190)`.

### Task 4: Docs

**Files:**
- Modify: `README.md`, `AGENTS.md`, `agent-src/README.md`, `docker/README.md`, `docs/adw-e2e/README.md`, `docs/gitea-backend-setup.md` (label description `adw is working on it`), `.adw/README.md`, `.claude/skills/dependency-update-check/SKILL.md`

- [ ] **Step 1: Rename prose.** Every mention of the skill becomes `adw` per the Global Constraints wording (README section heading "The `adw` workflow", `Run /adw [ticket-id] (Codex: $adw)`, custom paths `.adw/custom/skills/adw/…`). Old "Upgrading to v0.x" notes keep `agent-dev` (they describe that release).
- [ ] **Step 2: Add the README note** above "Upgrading to v0.47.": **Upgrading to v0.48.** The `agent-dev` skill is now `adw`: run `/adw [ticket-id]` (Codex: `$adw`). `upgrade` removes the old skill and moves `.adw/custom/skills/agent-dev/` to `.adw/custom/skills/adw/`; if both exist it keeps both and tells you to merge them. `agentDev.discardPlan` in `.adw/project.json` keeps its name.
- [ ] **Step 3: Verify** `git grep -n "agent-dev" -- README.md AGENTS.md agent-src/README.md docker/README.md docs/adw-e2e/README.md docs/gitea-backend-setup.md .adw/README.md .claude/skills` — Expected: only the Upgrading notes (v0.48 and older). `npm test` PASS; `npm pack --dry-run` lists `agent-src/skills/adw/` and no `agent-dev`.
- [ ] **Step 4: Commit** `docs: the agent-dev skill is now adw (#190)`.

### Task 5: E2E run

- [ ] **Step 1:** Run the `e2e-run` skill for one harness (claude-code, `demo-todo`) and confirm the contract checks pass, including `only_own_harness`, and that the agent started the `adw` skill. Report against the previous run.

### Task 6: Release v0.48.0 (as `chore: release v0.47.0`, 804fead)

- [ ] **Step 1:** `package.json` + `package-lock.json` version `0.48.0`; README pins `@0.47.0` → `@0.48.0` (the four places the last release changed; "Upgrading to" notes untouched).
- [ ] **Step 2:** Dogfood: `node agent-src/generate.mjs upgrade --root .` — Expected: regenerated launchers (`adw.sh`, `adw.ps1`, `.adw/launch.mjs`) with the `0.48.0` banner, the local `.claude|.agents|.opencode/skills/agent-dev/` deleted, `adw` written; `node agent-src/generate.mjs check --root .` exits 0.
- [ ] **Step 3:** `npm test` PASS; `npm pack --dry-run` lists `agent-src/skills/adw/`.
- [ ] **Step 4: Commit** `chore: release v0.48.0`.
- [ ] **Step 5 (after a human merges the PR):** tag `v0.48.0` on the merge commit and push the tag; `release.yml` publishes. Not done by the agent before merge.
