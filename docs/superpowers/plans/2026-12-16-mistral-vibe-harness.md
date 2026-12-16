# Mistral Vibe Harness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `vibe` becomes an opt-in harness id: it reads the skills at `.agents/skills/<name>/SKILL.md` (shared with Codex), gets the azure-devops `ado` MCP server in `.vibe/config.toml`, and show-me in `.agents/skills/show-me/`.

**Architecture:** A `vibe` row in the harness table and a `vibe` render platform whose skill renderer emits only Codex's `SKILL.md`, byte-identical; `addOutput` already merges identical outputs into one owned by both harnesses. A `DEFAULT_HARNESSES` list keeps a project without `harnesses` (and `upgrade`) on the three existing harnesses. Vibe has no Dev Container Feature (`feature: null`); container code only looks at harnesses that have one.

**Tech Stack:** Node ≥ 24, builtins only, `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-16-mistral-vibe-harness-design.md`

## Global Constraints

- Zero runtime dependencies; LF line endings; no new `agent-src/lib/*.mjs` file (so the `package.json` `files` allowlist stays as it is — verify with `npm pack --dry-run` at the end).
- Never hand-edit generated files; change `agent-src/` only.
- Harness id `vibe`, platform `vibe`, table order last: `['claude-code', 'codex', 'opencode', 'vibe']`.
- `DEFAULT_HARNESSES = ['claude-code', 'codex', 'opencode']`: a missing `harnesses` key, `upgrade`'s recorded selection and `init`'s default answer.
- Vibe's skill file is `.agents/skills/<name>/SKILL.md`, never `.vibe/skills/`; show-me for Vibe is `.agents/skills/show-me/`.
- Vibe skill `description` limit: 1,024 characters.
- `cost.md` gets exactly one sentence about Vibe; no other cost support.
- User docs say only what the user needs (AGENTS.md "Conventions").
- Tests only for logic, none for prose changes (AGENTS.md "TDD Workstyle").

## Review Focus

1. A project with `harnesses: ["codex", "vibe"]` that drops `codex` must keep `.agents/skills/<name>/SKILL.md` (still Vibe's) and delete only the `openai.yaml` files — Task 2.
2. A project without `harnesses` (or after `upgrade`) gets no Vibe output: no `.vibe/config.toml` with azure-devops, no Feature warning, `recordHarnesses` writes the three — Tasks 1 and 3.
3. A user's `.vibe/config.toml` with top-level keys, comments and their own `[[mcp_servers]]` keeps all of it, and a second `generate` is a no-op (`check` clean) — Task 3.
4. `init` with a container and `vibe` selected writes a `devcontainer.json` without a null/`vibe` Feature, and `refresh` never iterates a null Feature — Tasks 1 and 5.
5. Codex and Vibe both selected: show-me installs with one `-a codex`, not twice — Task 4.

---

### Task 1: Harness table row, default selection, Feature-less harnesses

**Files:**
- Modify: `agent-src/lib/harnesses.mjs` (table, `DEFAULT_HARNESSES`, `selectedHarnesses`, `harnessFeatureWarnings`)
- Modify: `agent-src/lib/upgrade.mjs:151-158` (`recordHarnesses`)
- Modify: `agent-src/lib/onboard.mjs:185` (`askHarnesses(prompter, DEFAULT_HARNESSES)`)
- Modify: `agent-src/lib/container.mjs:21-22` (`HARNESSES` = harnesses with a Feature)
- Test: `agent-src/lib/harnesses.test.mjs`, `agent-src/lib/upgrade.test.mjs`, `agent-src/lib/container.test.mjs`, `agent-src/lib/refresh.test.mjs` (only if an existing assertion breaks)

**Interfaces:**
- Produces: `HARNESS_TABLE.vibe = { platform: 'vibe', feature: null, skillsAgent: 'codex', showMe: '.agents/skills/show-me/SKILL.md' }`; `export const DEFAULT_HARNESSES` (array of ids); `HARNESS_IDS` now ends with `'vibe'`; `container.mjs` `HARNESSES` = `HARNESS_IDS.filter((h) => HARNESS_TABLE[h].feature)` and `HARNESS_FEATURE` built from it (so `refresh.mjs:168` and `featureIds` never see `null`).

- [ ] **Step 1: Write the failing tests** in `harnesses.test.mjs` (adjust the existing ones that hard-code three ids):

```js
test('the table lists four harnesses; vibe shares the .agents show-me copy and has no Feature', () => {
  assert.deepEqual(HARNESS_IDS, ['claude-code', 'codex', 'opencode', 'vibe']);
  assert.deepEqual(HARNESS_TABLE.vibe, { platform: 'vibe', feature: null, skillsAgent: 'codex', showMe: '.agents/skills/show-me/SKILL.md' });
  assert.equal(harnessOfPlatform('vibe'), 'vibe');
});
test('a missing selection means the three default harnesses, not vibe', () => {
  assert.deepEqual(DEFAULT_HARNESSES, ['claude-code', 'codex', 'opencode']);
  assert.deepEqual(selectedHarnesses({}), DEFAULT_HARNESSES);
  assert.deepEqual(selectedHarnesses({ harnesses: ['vibe'] }), ['vibe']);
});
test('harnessFeatureWarnings never asks for a Feature of a harness that has none', () => {
  // devcontainer.json with the claude-code Feature only; selection ['claude-code', 'vibe'] → []
});
```

In `upgrade.test.mjs`: `recordHarnesses` on a project without the key writes and returns `['claude-code', 'codex', 'opencode']`. In `container.test.mjs`: `featureIds({ stack: 'generic', harnesses: ['codex', 'vibe'], backend: 'file' })` contains `'codex'` and no `null`/`'vibe'`; `HARNESS_FEATURE` has no `vibe` key.

- [ ] **Step 2: Run** `node --test agent-src/lib/harnesses.test.mjs agent-src/lib/upgrade.test.mjs agent-src/lib/container.test.mjs` — expect FAIL (no `vibe`, no `DEFAULT_HARNESSES`).
- [ ] **Step 3: Implement.** Add the row and `DEFAULT_HARNESSES`; `selectedHarnesses` returns `[...DEFAULT_HARNESSES]` for a missing key; `harnessFeatureWarnings` only considers ids whose `feature` is truthy (both in `found` and in the "lacks the Feature" loop); `recordHarnesses` writes `DEFAULT_HARNESSES`; `askHarnesses` default `DEFAULT_HARNESSES` (the question still lists all `HARNESS_IDS`); `container.mjs` `HARNESSES` filtered as above. `KNOWN_PLATFORMS` and the `showMe.skill` token follow the table without edits.
- [ ] **Step 4: Run** `npm test` — expect PASS. Fix existing tests whose only failure is the fourth id or the `owners` of `.agents/skills/*` (e.g. `pipeline.test.mjs` "unit outputs are owned by their harness" stays `['codex']` until Task 2 adds the manifests).
- [ ] **Step 5: Commit** `feat(harnesses): add vibe as an opt-in harness without a Feature (#167)`.

### Task 2: The `vibe` skill renderer and manifests

**Files:**
- Modify: `agent-src/lib/renderers.mjs` (`renderCodexSkill` split, `renderVibeSkill`, `RENDERERS.skill.vibe`, `smokeCheck`)
- Modify: `agent-src/skills/{agent-dev,adr,architecture}/manifest.json` (`"vibe": {}`)
- Test: `agent-src/lib/renderers.test.mjs`, `agent-src/lib/pipeline.test.mjs`

**Interfaces:**
- Consumes: `HARNESS_TABLE.vibe` (Task 1).
- Produces: `RENDERERS.skill.vibe(unit, body) → [{ path: '.agents/skills/<name>/SKILL.md', content }]`, content identical to the `SKILL.md` entry of `RENDERERS.skill.codex` (share one helper that builds that entry, so they cannot drift). No `RENDERERS.agent.vibe` (the pipeline's "No renderer for agent/vibe" error stays the guard).

- [ ] **Step 1: Write the failing tests.**
  - `renderers.test.mjs`: `RENDERERS.skill.vibe(unit, body)` returns exactly one output whose `path` and `content` equal the codex `SKILL.md` output for the same unit/body; `smokeCheck` throws `/description exceeds Vibe's 1024-character limit/` for platform `vibe` and a 1,025-character description, passes at 1,024.
  - `pipeline.test.mjs` "unit outputs are owned by their harness": `owners('.agents/skills/agent-dev/SKILL.md')` → `['codex', 'vibe']`; `owners('.agents/skills/agent-dev/agents/openai.yaml')` → `['codex']`.
  - `pipeline.test.mjs` new `test('dropping codex keeps the SKILL.md vibe still reads and deletes openai.yaml', …)`: project with `harnesses: ['codex', 'vibe']`, `writeSelected` (quiet), then set `['vibe']`, `writeSelected` again → `.agents/skills/agent-dev/SKILL.md` exists, `.agents/skills/agent-dev/agents/openai.yaml` does not; and the reverse (`['codex', 'vibe']` → `['codex']`) deletes nothing.
  - `pipeline.test.mjs` "agent-dev reads its own harness's show-me copy" needs no change (vibe shares the `.agents` file); keep it passing.
- [ ] **Step 2: Run** `node --test agent-src/lib/renderers.test.mjs agent-src/lib/pipeline.test.mjs` — expect FAIL.
- [ ] **Step 3: Implement** the shared `SKILL.md` builder, `renderVibeSkill`, the `RENDERERS` entry, the `smokeCheck` branch (`platform === 'vibe' && unit.kind === 'skill'`, message `Skill ${unit.name}: description exceeds Vibe's 1024-character limit (${n})`), and `"vibe": {}` in the three manifests.
- [ ] **Step 4: Run** `npm test` — expect PASS (update any count-based assertion in `generate.test.mjs`/`cli.test.mjs` only if it counts outputs per owner).
- [ ] **Step 5: Commit** `feat(render): vibe reads the .agents/skills SKILL.md shared with codex (#167)`.

### Task 3: `ado` MCP server in `.vibe/config.toml`

**Files:**
- Modify: `agent-src/lib/ticketing.mjs` (Vibe block render + merge)
- Modify: `agent-src/lib/pipeline.mjs` (`renderAll` wiring, `holdsAdoEntry`, `writeSelected` prints `out.note`)
- Test: `agent-src/lib/pipeline.test.mjs`

**Interfaces:**
- Produces in `ticketing.mjs`:
  - `export const VIBE_ADO_BEGIN = '# BEGIN ai-dev-workflow managed mcp_servers ado'` (and a matching `END` marker);
  - `renderVibeAdoMcpBlock(org) → string`: the markers around `[[mcp_servers]]`, `name = "ado"`, `transport = "stdio"`, `command = "npx"`, `args = [<same args as Codex: "-y", ADO_MCP_PACKAGE, org, "-d", "core", "work", "work-items">]`;
  - `mergeVibeAdoMcpBlock(existing, org) → { content, foreignAdo }`: drops an existing managed block, keeps every other line, appends the block after one blank line (like `mergeCodexAdoMcpBlock`); `foreignAdo` is true when an `[[mcp_servers]]` table outside the block has `name = "ado"` (that table is kept);
  - `renderVibeAdoMcpToml(config, projectRoot) → { path: '.vibe/config.toml', content, merged: true, note? } | null` (null unless azure-devops; same organization check as Codex). `note` when `foreignAdo`: `Note: .vibe/config.toml defines an "ado" MCP server outside adw's managed block; remove yours so Vibe loads only adw's.`
- `pipeline.mjs`: `addOutput(..., { ...vibeAdoMcp, owners: ['vibe'] })`; `holdsAdoEntry` also recognizes `VIBE_ADO_BEGIN` in a `.toml`; `writeSelected` warns each written output's `note`.

- [ ] **Step 1: Write the failing tests** in `pipeline.test.mjs` (reuse `ADO_CONFIG`):
  - `azure-devops backend emits the Vibe ado MCP block owned by vibe`: output `.vibe/config.toml` exists, `owners` `['vibe']`, content matches `/\[\[mcp_servers\]\]\nname = "ado"\ntransport = "stdio"\ncommand = "npx"\nargs = \["-y", "@azure-devops\/mcp@2", "acme", "-d", "core", "work", "work-items"\]/` between the markers.
  - `Vibe ado block keeps the user's config and replaces only its own block`: existing file with `active_model = "x"`, a comment, `[[mcp_servers]]` `name = "context7"` …, and an old managed block with org `old-org` → all user lines kept, `old-org` gone, one managed block, no `note`.
  - `Vibe ado block reports a user-written ado server and keeps it`: existing unmanaged `[[mcp_servers]]` `name = "ado"` → kept verbatim, `note` set.
  - `generate then check is clean for azure-devops with vibe selected` (write, then `checkAll` returns 0).
  - `removeUnselected lists .vibe/config.toml while it holds the ado block` (extend the existing "lists a merged file only while it holds the ado entry" test).
  - `file backend emits no .vibe/config.toml`.
- [ ] **Step 2: Run** `node --test agent-src/lib/pipeline.test.mjs` — expect FAIL.
- [ ] **Step 3: Implement** as in Interfaces. Detecting a foreign `ado`: a table starts at a line matching `/^\s*\[/`; inside an `[[mcp_servers]]` table, a line matching `/^\s*name\s*=\s*["']ado["']\s*(#.*)?$/` marks it.
- [ ] **Step 4: Run** `npm test` — expect PASS.
- [ ] **Step 5: Commit** `feat(ticketing): merge the ado MCP server into .vibe/config.toml (#167)`.

### Task 4: show-me for Vibe

**Files:**
- Modify: `agent-src/lib/skills.mjs:26-32` (`installArgs`: de-duplicate agent ids)
- Test: `agent-src/lib/skills.test.mjs`

**Interfaces:**
- Consumes: `HARNESS_TABLE.vibe.skillsAgent === 'codex'` (Task 1).
- Produces: `installArgs(pins, name, harnesses)` passes each `skillsAgent` once, in table order.

- [ ] **Step 1: Verify the CLI target.** In a scratch git repo outside this one, run the pinned CLI with `-a codex` (`npx --yes skills@<config/skills.json cli> add https://github.com/<repository>/tree/<revision>/<path> -y --copy -a codex`, values from `agent-src/config/skills.json`) and confirm the copy lands in `.agents/skills/show-me/` and nothing in `.vibe/`. If it lands elsewhere, pick the agent id that writes `.agents/skills/` and use it in Task 1's row and these tests.
- [ ] **Step 2: Write the failing tests:** `installArgs(pins, 'show-me', ['codex', 'vibe'])` ends with `'-a', 'codex'` (once); `installArgs(pins, 'show-me', ['vibe'])` ends with `'-a', 'codex'`; `installArgs(pins, 'show-me', ['claude-code', 'vibe'])` ends with `'-a', 'claude-code', 'codex'`. `skillWarnings` for a `['vibe']` project with `.agents/skills/show-me/SKILL.md` and a current lock entry → `[]`.
- [ ] **Step 3: Run** `node --test agent-src/lib/skills.test.mjs` — expect FAIL on the duplicate.
- [ ] **Step 4: Implement** the de-duplication (`[...new Set(...)]`).
- [ ] **Step 5: Run** `npm test` — expect PASS. **Commit** `feat(skills): install show-me for vibe into .agents/skills (#167)`.

### Task 5: `init` and the Dev Container next steps

**Files:**
- Modify: `agent-src/lib/container.mjs:249-276` (`nextSteps`)
- Test: `agent-src/lib/container.test.mjs` (or wherever `nextSteps` is tested today; `grep -rn nextSteps agent-src --include=*.test.mjs`)

**Interfaces:**
- Produces: `nextSteps({ backend, version, harnesses })` handles harnesses without a container command: the login and start steps use only harnesses in `HARNESS_COMMANDS`; when `vibe` is selected a step says `Mistral Vibe is not in the Dev Container yet: run vibe on the host in the project folder, trust the folder, and install superpowers (README, "Using Mistral Vibe").`; when no selected harness has a container command, the login step is omitted and the start step is `Start working: vibe on the host, then ask for agent-dev on a ticket.`

- [ ] **Step 1: Write the failing tests:** `nextSteps({ backend: 'file', version: '1.0.0', harnesses: ['codex', 'vibe'] })` contains `./adw.sh codex login --device-auth`, the Vibe step, and no `undefined`; `harnesses: ['vibe']` contains no `Log in once` and contains `Start working: vibe on the host`. A `setUpContainer`/`writeContainerFiles` test with `harnesses: ['codex', 'vibe']` writes a `devcontainer.json` whose `features` keys include the codex Feature and none ending in `/null:` or containing `vibe`.
- [ ] **Step 2: Run** the test file — expect FAIL.
- [ ] **Step 3: Implement** in `nextSteps`.
- [ ] **Step 4: Run** `npm test` — expect PASS. **Commit** `feat(init): next steps for vibe, which runs on the host (#167)`.

### Task 6: Cost sentence and docs

**Files:**
- Modify: `agent-src/includes/cost.md` (one sentence, under "Report")
- Modify: `README.md` (harness list line 3, the `harnesses` table row line 29, `init` row line 91, a new short "Using Mistral Vibe" section, an "Upgrading to v<next>" note under "Updating")
- Modify: `agent-src/README.md` (output map table: a `→ Vibe (vibe)` column or a note that Vibe reads the Codex `SKILL.md`; `platforms` list; `.vibe/config.toml` next to `.codex/config.toml`; show-me line 55)
- Modify: `AGENTS.md` (the "What this repo is" harness list and the `harnesses.mjs` bullet: vibe is opt-in, no Feature yet; `.vibe/config.toml` among merged files in Rule 1)

- [ ] **Step 1: cost.md sentence** (exact meaning, wording free): ccusage does not read Mistral Vibe sessions; when you run in Vibe, post the comment anyway and add a line saying Vibe sessions are not counted, so the numbers do not cover this run.
- [ ] **Step 2: README "Using Mistral Vibe"**: add `"vibe"` to `harnesses` and run `generate` (opt-in; a project without the key stays on the three); trust the project folder in Vibe (it loads project skills, `AGENTS.md` and `.vibe/config.toml` only there); install superpowers yourself: `git clone https://github.com/obra/superpowers ~/.vibe/plugins/superpowers`; not in the Dev Container yet, run it on the host; cost summaries do not count Vibe sessions. "Upgrading" note: `upgrade` changes nothing; to use Vibe, add it to `harnesses`, run `generate`, then `upgrade` installs show-me for it.
- [ ] **Step 3: Verify** `npm test` still passes (prose-only tests such as the cost-include test may assert text — keep them green) and `node agent-src/generate.mjs check --root <a scratch project with harnesses ["vibe"]>` reports up to date after `generate`.
- [ ] **Step 4: Commit** `docs: Mistral Vibe harness (#167)`.

### Task 7: Whole-change verification

- [ ] **Step 1:** `npm test` — all pass.
- [ ] **Step 2:** `npm pack --dry-run` — no new `agent-src/lib/*.mjs`, nothing missing.
- [ ] **Step 3:** Scratch project `harnesses: ["vibe"]`, azure-devops backend: `generate` writes `.agents/skills/{agent-dev,adr,architecture}/SKILL.md`, `.vibe/config.toml`, no `openai.yaml`, no `.claude/`, `.codex/`, `.opencode/`; `check` clean. Then `harnesses: ["claude-code"]` → `generate` deletes the three `SKILL.md` and prints the `.vibe/config.toml` note.
- [ ] **Step 4:** With the spike's Vibe (`/tmp/claude-1002/s/826162147109/scratchpad/vibe/bin/vibe`, if still present): in that scratch project, `vibe --trust -p "list your skills"` shows `agent-dev`, `adr`, `architecture`. Skip and say so if the binary is gone.
