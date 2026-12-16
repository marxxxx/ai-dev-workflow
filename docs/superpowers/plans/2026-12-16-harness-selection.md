# Harness Selection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `.adw/project.json` `"harnesses"` decides which harnesses adw renders, cleans up, installs show-me for and checks the Dev Container against.

**Architecture:** One harness table (`agent-src/lib/harnesses.mjs`) owns everything per harness. `renderAll` keeps rendering every harness and tags each output with its owning harnesses; `generate` writes shared + selected outputs and deletes unselected outputs that carry adw's banner; `check` flags those leftovers.

**Tech Stack:** Node ≥24, builtins only, `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-16-harness-selection-design.md` (ticket #168)

## Global Constraints

- Zero runtime dependencies; LF endings; ESM `.mjs`.
- New non-test `agent-src/lib/*.mjs` → add to `package.json` `files` in the same commit (`npm pack --dry-run` lists it).
- Harness ids: `claude-code`, `codex`, `opencode` (the Feature ids). Render platforms stay `claude`, `codex`, `opencode`.
- Missing `harnesses` key = all three ids, in table order.
- Never delete a file that lacks the banner of this package (`BANNER_PREFIX` followed by `PACKAGE_NAME@`, any version); never delete `.mcp.json`, `.codex/config.toml` or show-me copies.
- Tests only for logic; no tests for prose changes. Run `npm test` before each commit.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A project with a hand-written `.codex/agents/foo.toml` (no banner) and `harnesses: ["claude-code"]`: `generate` keeps it and does not remove `.codex/` (Task 3 test).
2. `harnesses` is a string, `[]`, `["claude"]`, or `["codex","codex"]`: `generate`/`check` exit 1 with a message listing the valid ids (Task 1 + Task 3 CLI test).
3. azure-devops project dropping Codex: `.codex/config.toml` is neither rewritten nor deleted, and a note is printed (Task 3 test).
4. Claude-only project: rendered `agent-dev` for Claude points at `.claude/skills/show-me/SKILL.md`, and `skillWarnings` reports a missing `.claude/skills/show-me/SKILL.md` even when the lock is current (Task 5 tests).
5. Re-running `init` on an existing project without overwrite changes only `harnesses` and keeps every other key and key order (Task 6 test).

---

### Task 1: Harness table and selection

**Files:**
- Create: `agent-src/lib/harnesses.mjs`, `agent-src/lib/harnesses.test.mjs`
- Modify: `agent-src/lib/constants.mjs` (`KNOWN_PLATFORMS`), `agent-src/lib/container.mjs` (`HARNESSES`, `HARNESS_FEATURE`), `agent-src/lib/skills.mjs` (`AGENTS`), `package.json` (`files`)

**Interfaces:**
- Produces:
  - `HARNESS_TABLE: { [id]: { platform: string, feature: string, skillsAgent: string, showMe: string } }` with exactly
    `claude-code → { platform: 'claude', feature: 'claude-code', skillsAgent: 'claude-code', showMe: '.claude/skills/show-me/SKILL.md' }`,
    `codex → { platform: 'codex', feature: 'codex', skillsAgent: 'codex', showMe: '.agents/skills/show-me/SKILL.md' }`,
    `opencode → { platform: 'opencode', feature: 'opencode', skillsAgent: 'opencode', showMe: '.agents/skills/show-me/SKILL.md' }`.
  - `HARNESS_IDS: string[]` (table order).
  - `harnessOfPlatform(platform: string): string` (throws on unknown).
  - `selectedHarnesses(project: object|null): string[]` — missing key → `HARNESS_IDS`; otherwise validates and returns the array as given.
  - `validateHarnesses(value): string[]` — throws `Error` whose message starts with `.adw/project.json: "harnesses" must be` and names `claude-code, codex, opencode` when value is not an array, is empty, has an unknown id, or repeats one.
- `container.mjs` keeps exporting `HARNESSES` / `HARNESS_FEATURE`, now keyed by the new ids (`HARNESSES = HARNESS_IDS`, `HARNESS_FEATURE[id] = HARNESS_TABLE[id].feature`). Update its callers (`onboard.mjs` `parseHarnesses`, `layout.mjs`, `devcontainer-migrate.mjs`) and tests to the new ids; `featureIds` output must not change for "all harnesses".
- `KNOWN_PLATFORMS` = platforms of the table; `skills.mjs` `AGENTS` = `skillsAgent`s of the table (Task 5 replaces its use).

- [ ] **Step 1: Write failing tests** in `harnesses.test.mjs`: `selectedHarnesses(null)` and `({})` deep-equal `['claude-code','codex','opencode']`; `({ harnesses: ['codex'] })` → `['codex']`; `validateHarnesses` throws for `'codex'`, `[]`, `['claude']`, `['codex','codex']`, each message matching `/claude-code, codex, opencode/`; `harnessOfPlatform('claude') === 'claude-code'`.
- [ ] **Step 2:** `node --test agent-src/lib/harnesses.test.mjs` → FAIL (module missing).
- [ ] **Step 3:** Implement `harnesses.mjs` (leaf module: imports only `constants.mjs` if anything); derive the constants listed above; update callers and their tests to the new ids; add `"agent-src/lib/harnesses.mjs"` to `package.json` `files`.
- [ ] **Step 4:** `npm test` → PASS; `npm pack --dry-run | grep harnesses.mjs` prints it.
- [ ] **Step 5: Commit** `feat(harnesses): one table for the supported harnesses and the project's selection (#168)`.

### Task 2: Outputs carry their owning harnesses

**Files:**
- Modify: `agent-src/lib/pipeline.mjs` (`renderAll`), `agent-src/lib/pipeline.test.mjs`

**Interfaces:**
- Consumes: `harnessOfPlatform`.
- Produces: every output of `renderAll(projectRoot)` has `owners: string[]` — `[]` for shared outputs (ticketing/cost includes, launchers), `['claude-code']` for `.mcp.json`, `['codex']` for `.codex/config.toml`, `[harnessOfPlatform(platform)]` for unit renders. When two renders declare the same path with identical content, they become one output whose `owners` is the union (table order); different content still throws `Duplicate output path declared`.

- [ ] **Step 1: Failing tests:** `renderAll owners: includes and launchers are shared`, `unit outputs are owned by their harness` (`.claude/skills/agent-dev/SKILL.md` → `['claude-code']`, `.agents/skills/agent-dev/SKILL.md` → `['codex']`, `.opencode/skills/agent-dev/SKILL.md` → `['opencode']`), `azure-devops merged files are owned by claude-code and codex`. For the merge rule, export a small pure helper `addOutput(outputs: Output[], byPath: Map, out: Output): void` from `pipeline.mjs` and test: same path + same content → one output with both owners; same path + different content → throws `/Duplicate output path declared/`.
- [ ] **Step 2:** run `node --test agent-src/lib/pipeline.test.mjs` → FAIL.
- [ ] **Step 3:** implement; replace the `seenPaths` checks with `addOutput`.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(pipeline): tag every output with the harnesses that read it (#168)`.

### Task 3: `generate` deletes unselected outputs, `check` reports them

**Files:**
- Modify: `agent-src/lib/pipeline.mjs`, `agent-src/generate.mjs` (generate/check/upgrade flows), `agent-src/lib/upgrade.mjs` (export `hasPackageBanner` from the existing `hasBanner` logic, or move it to `pipeline.mjs`), `e2e/local/sandbox.mjs` (its `writeAll` call), tests in `pipeline.test.mjs` and `agent-src/generate.test.mjs`

**Interfaces:**
- Consumes: `owners` (Task 2), `selectedHarnesses` (Task 1).
- Produces:
  - `partitionOutputs(outputs, selected: string[]) -> { write: Output[], unselected: Output[] }` — `write` = owners empty or any owner selected.
  - `removeUnselected(unselected, projectRoot, { dryRun = false } = {}) -> { deleted: string[], kept: string[], merged: string[] }` — for each unselected output: missing file → skip; `.mcp.json` / `.codex/config.toml` (outputs flagged `merged: true` by their renderers in `ticketing.mjs`) → `merged` (never touched); file with the package banner → delete, then remove its parent dirs while empty, stopping at the project root; else → `kept`.
  - `checkAll(outputs, projectRoot, { unselected = [] } = {})` — additionally lists each unselected, non-merged output whose file exists with the banner as `  [unselected] <path>` and returns 1.
  - `generate`: `selectedHarnesses(project)` (validation error → stderr, exit 1), write `write`, run `removeUnselected`, print `Deleted <path> (harness <ids> not selected)`, `Kept <path>: not generated by adw, left in place.`, and for merged: `Note: <path> still holds the azure-devops "ado" entry for an unselected harness; remove it yourself if you no longer need it.`
  - `upgrade` and `e2e/local/sandbox.mjs` use the same write + remove steps as `generate`.

- [ ] **Step 1: Failing tests:** `partitionOutputs keeps shared and selected`; `removeUnselected deletes banner files and emptied dirs` (claude-only project after a full generate: `.codex/` and `.opencode/` gone, `.agents/skills/agent-dev` gone, `.agents/includes/` and `.agents/skills/show-me/SKILL.md` (fake, no banner, not an output) remain); `removeUnselected keeps a file without the banner` (`.codex/agents/foo.toml` hand-written AND a hand-edited `.codex/agents/<unit>`-path file without banner → `kept`, `.codex/` stays); `removeUnselected never touches merged files` (azure-devops, codex unselected, `.codex/config.toml` unchanged byte-for-byte, listed in `merged`); `checkAll reports unselected leftovers` (exit 1, stderr contains `[unselected] .codex/`); CLI tests in `generate.test.mjs`: `generate with harnesses ["claude-code"] removes codex and opencode outputs`, `check exits 1 on an invalid harnesses value` with stderr matching `/claude-code, codex, opencode/`, and `check passes on a claude-only project after generate`.
- [ ] **Step 2:** run them → FAIL.
- [ ] **Step 3:** implement.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(generate): write only the selected harnesses and remove the files of the others (#168)`.

### Task 4: Dev Container Feature warnings

**Files:**
- Modify: `agent-src/lib/harnesses.mjs`, `agent-src/lib/harnesses.test.mjs`, `agent-src/generate.mjs`

**Interfaces:**
- Consumes: `HARNESS_TABLE`, `loadFeaturesConfig().registry` (`container.mjs`), `DEVCONTAINER_FILE`.
- Produces: `harnessFeatureWarnings(projectRoot, selected: string[], registry: string) -> string[]`. Reads `.devcontainer/devcontainer.json` as text (absent → `[]`); finds keys `"<registry>/<feature>:<anything>"`. For each present harness Feature of an unselected harness: `Note: .devcontainer/devcontainer.json installs the <feature> Feature, but "harnesses" does not select <id>; remove it from devcontainer.json.` If at least one harness Feature is present, for each selected harness without its Feature: `Note: "harnesses" selects <id>, but .devcontainer/devcontainer.json lacks the <feature> Feature; add it.` No harness Feature at all → no "add" notes.
- `generate` and `check` print these to stderr like `pinWarnings` (no exit status change).

- [ ] **Step 1: Failing tests:** remove-note for codex Feature with `['claude-code']`; add-note for missing opencode when claude-code+codex Features present and all selected; no notes when no harness Feature present; no notes without devcontainer.json; a JSONC comment line mentioning the Feature does not count (match only `"…":` keys).
- [ ] **Step 2–4:** fail → implement → `npm test` PASS.
- [ ] **Step 5: Commit** `feat(generate): warn when devcontainer.json and the harness selection disagree (#168)`.

### Task 5: show-me follows the selection

**Files:**
- Modify: `agent-src/lib/skills.mjs`, `agent-src/lib/skills.test.mjs`, `agent-src/lib/config.mjs` (`buildGlobalTokens`), `agent-src/skills/agent-dev/body.md`, `agent-src/generate.mjs`, `agent-src/lib/onboard.mjs` (its `installSkills` call)

**Interfaces:**
- Consumes: `HARNESS_TABLE`, `selectedHarnesses`.
- Produces:
  - `installArgs(pins, name, harnesses: string[])` → `-a` followed by the `skillsAgent`s of `harnesses` (table order). `manualCommand(pins, name, harnesses)` likewise.
  - `installSkills(projectRoot, names, { harnesses, pins, run, dryRun })`, `syncSkills(projectRoot, { …, harnesses })` default `harnesses` from the project file via `selectedHarnesses`.
  - "Current" = lock entry current (as today) AND every `HARNESS_TABLE[h].showMe` of the selection exists (show-me only — the path is show-me specific; generalize as `skills/<name>/SKILL.md` under `.claude` / `.agents`). A missing copy makes `syncSkills` reinstall and `skillWarnings(projectRoot, project, pins)` say `<name> is not installed for <id>`.
  - Global per-platform token `showMe.skill` = `{ claude: '.claude/skills/show-me/SKILL.md', codex: '.agents/skills/show-me/SKILL.md', opencode: '.agents/skills/show-me/SKILL.md' }` from the table; `body.md` uses `{{showMe.skill}}` instead of the literal path. `reportSkills` names the installed locations from the selection instead of the fixed `.agents/skills/ and .claude/skills/`.

- [ ] **Step 1: Failing tests:** `installArgs passes only the selected agents` (`['claude-code']` → `-a claude-code` and no `codex`); `syncSkills reinstalls when a selected harness lacks its copy`; `skillWarnings reports a missing per-harness copy`; pipeline test `agent-dev reads its own harness's show-me copy` (claude render contains `.claude/skills/show-me/SKILL.md`, codex and opencode renders contain `.agents/skills/show-me/SKILL.md`).
- [ ] **Step 2–4:** fail → implement → `npm test` PASS.
- [ ] **Step 5: Commit** `feat(skills): install show-me for the selected harnesses; agent-dev reads its own copy (#168)`.

### Task 6: `init` asks for and saves the selection

**Files:**
- Modify: `agent-src/lib/onboard.mjs`, `agent-src/lib/config.mjs` (`buildProjectConfig`), `agent-src/lib/onboard.test.mjs`, `agent-src/config/ai-project.template.json` (add `"harnesses"` with all three)

**Interfaces:**
- Consumes: `HARNESS_IDS`, `validateHarnesses`, `selectedHarnesses`.
- Produces:
  - `parseHarnesses(answer: string|string[]) -> string[]` (exported): comma string or array; maps legacy `claude` → `claude-code`; dedupes; validates; `none` throws.
  - `askHarnesses(prompter, def: string[]) -> string[]`: question `Harnesses (claude-code,codex,opencode)`, key `harnesses`, default `def.join(',')`; the scripted prompter also reads `container.harnesses` when `harnesses` is absent (array values are joined with `,` before parsing).
  - `runInterview` asks it after the PR target and returns `answers.harnesses`; `buildProjectConfig` writes `harnesses` after `git`. `askContainer` no longer asks harnesses; `setUpContainer` receives them from the config.
  - Existing project, overwrite declined: ask `askHarnesses(prompter, selectedHarnesses(existing))`, write back only the `harnesses` value (other keys and order kept; key appended at the end when new), then the container questions as today.
  - `installSkills` gets the selection.

- [ ] **Step 1: Failing tests:** scripted interview with `harnesses: 'claude-code'` writes `"harnesses": ["claude-code"]`; no `harnesses` answer → all three; `container.harnesses: 'claude,codex'` → `['claude-code','codex']`; `harnesses: 'none'` → rejects `/claude-code, codex, opencode/`; existing project + `overwrite: 'N'` + `harnesses: 'codex'` → file equals the old JSON with only `harnesses` changed/appended; container with `harnesses: ['codex']` writes a devcontainer.json with the codex Feature and no claude-code/opencode Feature.
- [ ] **Step 2–4:** fail → implement → `npm test` PASS.
- [ ] **Step 5: Commit** `feat(init): ask which harnesses the project runs and save the selection (#168)`.

### Task 7: `upgrade` records the selection

**Files:**
- Modify: `agent-src/lib/upgrade.mjs`, `agent-src/lib/upgrade.test.mjs`, `agent-src/generate.mjs` (`upgrade`)

**Interfaces:**
- Produces: `recordHarnesses(projectRoot, { dryRun = false } = {}) -> { recorded: string[] | null }` — when `.adw/project.json` exists without `harnesses`, appends `"harnesses": HARNESS_IDS` (keeping other keys) unless `dryRun`, returns the ids; otherwise `null`. `upgrade` calls it right after `cleanProjectConfig` and prints `Recorded "harnesses": ["claude-code", "codex", "opencode"] in .adw/project.json; remove a harness there and run generate to drop its files.` (`Would record …` on dry-run).

- [ ] **Step 1: Failing tests:** records all three when missing; leaves an existing value alone; dry-run writes nothing; CLI `upgrade` on a fixture without the key prints the line and the file then has the key.
- [ ] **Step 2–4:** fail → implement → `npm test` PASS.
- [ ] **Step 5: Commit** `feat(upgrade): record the harness selection (#168)`.

### Task 8: local `adw e2e` follows the selection

**Files:**
- Modify: `e2e/local/sandbox.mjs` (`sandboxConfig`), `e2e/local/config.mjs` or `e2e/local/cli.mjs` (early check), their tests

**Interfaces:**
- Consumes: `selectedHarnesses`, `HARNESS_IDS`. e2e harness names are `claude-code` / `codex` / `opencode` already (verify in `e2e/local/config.mjs`).
- Produces: `sandboxConfig(work, root, agentHarness)` adds `harnesses` = base commit's selection (`selectedHarnesses(base)`), with `agentHarness` appended when missing. `loadLocalConfig` (or `cli.mjs` right after it) throws `harness <id> is not in .adw/project.json "harnesses"` when the agent harness is not in the host working tree's selection.

- [ ] **Step 1: Failing tests:** sandbox of a base commit with `harnesses: ['claude-code']` and agent `claude-code` → checkout has only claude outputs (no `.codex/`); base commit without the key → all three; agent `codex` with base `['claude-code']` → checkout selection `['claude-code','codex']`; loadLocalConfig with host selection `['claude-code']` and harness `codex` → throws with that message.
- [ ] **Step 2–4:** fail → implement → `npm test` PASS.
- [ ] **Step 5: Commit** `feat(e2e): adw e2e reproduces the project's harness selection (#168)`.

### Task 9: Harbor E2E seeds single-harness projects

**Files:**
- Modify: `e2e/run.mjs` (`run`: seed + image build per harness iteration), `e2e/tasks/_shared/tests/checks.mjs`, `e2e/tasks/_shared/tests/verify.mjs`, `e2e/tasks/_shared/tests/checks.test.mjs`, `e2e/lib/trial.mjs` (`CONTRACT_CHECKS` gets `only_own_harness`), tests that pin `CONTRACT_CHECKS`

**Interfaces:**
- Produces:
  - `run.mjs`: a helper `seedTask(t, harness)` doing today's rm + `init --answers` + `generate` + `buildTaskImage`, where the answers are the task's `answers.json` plus `harnesses: [harness]` (written to a temp file). Called at the start of each harness iteration for every selected task (seed dir cleaned of the previous harness's generated files by `generate`'s own cleanup). The calibration check stays per task.
  - `evaluateContract` input `harnessSkills: string[]` = which of `.claude/skills/agent-dev/SKILL.md`, `.agents/skills/agent-dev/SKILL.md`, `.opencode/skills/agent-dev/SKILL.md` exist in the seeded `main` commit (`verify.mjs` lists them with `git ls-tree` on the initial commit); `only_own_harness: ok(harnessSkills.length === 1)`.

- [ ] **Step 1: Failing tests:** in `checks.test.mjs`, the `good` fixture gets `harnessSkills: ['.claude/skills/agent-dev/SKILL.md']`; cases `['only_own_harness', { harnessSkills: [] }]` and `['only_own_harness', { harnessSkills: [<claude>, <codex>] }]` → 0. Any test asserting the `CONTRACT_CHECKS` list includes the new id.
- [ ] **Step 2–4:** fail → implement → `npm test` PASS.
- [ ] **Step 5: Commit** `test(e2e): Harbor trials run in single-harness projects (#168)`.

### Task 10: Docs

**Files:**
- Modify: `README.md` (What lands in your repo: generated dirs "for the harnesses in `harnesses`"; Commands `init` and `generate`/`check` rows; Quick start comment; Updating: an "Upgrading to v0.47.0" note — `upgrade` records all three harnesses in `.adw/project.json`; remove one there and run `generate` to drop its files; `generate` warns when `devcontainer.json` installs a Feature of an unselected harness), `AGENTS.md` (Architecture: `harnesses.mjs` bullet; `pipeline.mjs` cleanup sentence; E2E: single-harness seeds), `agent-src/README.md` (output map: per-harness ownership), `docs/adw-e2e/README.md` (single-harness seeds, `only_own_harness`).

- [ ] **Step 1:** edit; keep user docs to what the user needs (AGENTS.md convention).
- [ ] **Step 2: Commit** `docs: harness selection (#168)`.
