# `architecture` skill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A third generated skill, `architecture`, that creates and keeps Mermaid deployment and component diagrams in `docs/architecture/` of a consuming project, hooked into `agent-dev`.

**Architecture:** A new unit `agent-src/skills/architecture/` (manifest + body, like `adr`), rendered by the existing pipeline for Claude Code, Codex and OpenCode. `agent-dev`'s body gains two hook lines. No new `lib/*.mjs`. E2E gains a negative contract check on the shared demo tasks.

**Tech Stack:** Node ≥24 builtins, `node:test`; Markdown skill bodies; Mermaid as text.

**Spec:** `docs/superpowers/specs/2026-12-05-architecture-skill-design.md`

## Global Constraints

- Rule 1: never hand-edit generated files; seeds' `.claude/`, `.agents/`, `.opencode/` are regenerated with `node agent-src/generate.mjs generate --root <seed repo>`.
- No new `lib/*.mjs`, so `package.json` `files` stays as is (`agent-src/skills` is listed as a whole).
- Zero runtime dependencies; LF line endings.
- Keep it lean: `agent-dev` gains at most ~8 lines; the procedure lives in the `architecture` body, target ≤ 5 KB like `adr` (4.4 KB).
- Folder `docs/architecture/`; skill name `architecture`; node limit 15 per diagram; source comments `%% source: <file | user YYYY-MM-DD | ADR-NNNN | inferred — confirm>`.
- `init`/`update` interview until the user approves (no question limit); `check` never writes and never asks.
- A module: feature folder, package, project in a solution, .NET namespace, workspace member — never a file.
- Version 0.43.0.
- TDD only for logic; prose changes (skill bodies, README) are covered by the existing render tests' `assert.match` style, not by new TDD cycles for wording.

## Review Focus

1. A project with `docs/architecture/` and a change that is neither an ADR nor an architecture change: `agent-dev` must not touch `docs/architecture/` — pinned by the E2E check `architecture_unchanged` (Task 3) and the hook wording test (Task 2).
2. A project without `docs/architecture/` whose change records an ADR: `agent-dev` runs `init`, not `update` — pinned by the hook wording test (Task 2).
3. A module count above 15 (dursthelfer backend ~25 modules): clustered with sub-diagrams — pinned by the body test (Task 1) and the manual dursthelfer run (Task 5).
4. `check` writing files or asking questions — pinned by the body test (Task 1).
5. A PR diff that only renames or deletes a file under `docs/architecture/` must fail `architecture_unchanged`, not only additions — test in Task 3.

---

### Task 1: The `architecture` skill unit

**Files:**
- Create: `agent-src/skills/architecture/manifest.json`
- Create: `agent-src/skills/architecture/body.md`
- Modify: `agent-src/lib/pipeline.test.mjs:62-77` (paths + `renderAll` list) and add one test after the `adr` test (~line 113)

**Interfaces:**
- Produces: rendered skill named `architecture` at `.claude/skills/architecture/SKILL.md`, `.agents/skills/architecture/SKILL.md`, `.agents/skills/architecture/agents/openai.yaml`, `.opencode/skills/architecture/SKILL.md`; modes `init`, `update`, `check` invoked as `/architecture <mode>` / `$architecture <mode>`.

- [ ] **Step 1: Write the failing tests** in `pipeline.test.mjs`

Add `ARCHITECTURE_PATHS` (same four shapes as `ADR_PATHS` with `architecture`), include it in the `renderAll emits only …` test (rename to `…the agent-dev, adr and architecture skills…`), and add:

```js
test('architecture keeps sourced diagrams in docs/architecture with init, update and a read-only check', () => {
  const { root, cleanup } = tmpProject();
  try {
    const outputs = renderAll(root);
    for (const p of ARCHITECTURE_PATHS.filter((p) => p.endsWith('SKILL.md'))) {
      const body = outputs.find((o) => o.path === p).content;
      assert.match(body, /\nname: architecture\n/);
      assert.match(body, /`docs\/architecture\/README\.md`/);
      assert.match(body, /`%% source: inferred — confirm`/, `${p}: unconfirmed facts are marked`);
      assert.match(body, /until the user approves/, `${p}: no question limit`);
      assert.match(body, /at most 15 nodes/i);
      assert.match(body, /namespace/, `${p}: a .NET namespace is a module`);
      assert.match(body, /\*\*`check`\*\*[^\n]*never writes/i, `${p}: check is read-only`);
      assert.doesNotMatch(body, /\{\{.*?\}\}/);
    }
  } finally {
    cleanup();
  }
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test agent-src/lib/pipeline.test.mjs`
Expected: FAIL — `renderAll` list lacks the architecture paths; `find(...)` is undefined.

- [ ] **Step 3: Write `manifest.json`** — copy `adr/manifest.json`'s shape. `name: "architecture"`; description starts "Use when creating, updating or checking the architecture diagrams of {{project.name}} in docs/architecture/…" and names the triggers from the spec (new dependency, compose, Dockerfile, k8s, Bicep, connection string, external service, deployment, module boundaries, ADR) and "when the user runs /architecture or $architecture"; `interface.display_name` "{{project.name}} Architecture", `short_description` "Create, update or check the architecture diagrams", `default_prompt` "Use $architecture to update the {{project.name}} architecture diagrams.".

- [ ] **Step 4: Write `body.md`** — from the spec's sections *Files in a consuming project*, *What a module is*, *Node limit*, *Modes*, in that order, written like `adr/body.md` (imperative, lean, ≤ 5 KB). Must contain: the file layout (README with deployment diagram + index, one `<deployment-id>.md` per deployment with its own code, fenced ```` ```mermaid ````, module table `Module | Path | Responsibility` instead of `click`); the source comment forms incl. `` `%% source: inferred — confirm` `` and "no source line counts as unconfirmed"; no DO-NOT-EDIT banner, keep human edits unless the code contradicts them, then ask; the module definition incl. ".NET namespace"; "at most 15 nodes" with clustering confirmed by the user; mode selection without argument; `init` as backfill (evidence list, earlier document → tell the user first, draft with sources, interview one question at a time with a proposed answer "until the user approves", write once approved); `update` (branch diff first, same interview, rewrite only what changed); `**`check`**` "never writes files and asks nothing", reports missing / stale / unconfirmed or "no drift". One short Mermaid example of a sourced edge.

- [ ] **Step 5: Run tests to verify they pass**

Run: `npm test`
Expected: PASS, all tests.

- [ ] **Step 6: Commit**

```bash
git add agent-src/skills/architecture agent-src/lib/pipeline.test.mjs
git commit -m "feat(architecture): new skill for sourced Mermaid architecture diagrams"
```

### Task 2: `agent-dev` hooks

**Files:**
- Modify: `agent-src/skills/agent-dev/body.md` — the "Scope agreed: architecture decision?" bullet and the "Implementation verified, before integrating" bullet
- Modify: `agent-src/lib/pipeline.test.mjs` — test `agent-dev settles architecture decisions…` (~line 79)

**Interfaces:**
- Consumes: skill name `architecture`, modes `init`/`update` (Task 1).

- [ ] **Step 1: Extend the failing test** — add to the loop of `agent-dev settles architecture decisions and records them with the adr skill`:

```js
assert.match(body, /add, remove or change a deployment, an external interface, or a module boundary/);
assert.match(body, /`architecture` skill/);
assert.match(body, /`docs\/architecture\/README\.md` exists[^\n]*`update`/);
assert.match(body, /otherwise `init`/);
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test --test-name-pattern "settles architecture" agent-src/lib/pipeline.test.mjs`
Expected: FAIL on the first new assertion.

- [ ] **Step 3: Edit `agent-dev/body.md`**
  - "Scope agreed: architecture decision?": append that the same question settles whether the design will add, remove or change a deployment, an external interface, or a module boundary; the agent proposes yes/no with a one-line reason, the user confirms, the answer goes into the agreed scope.
  - "Implementation verified, before integrating": after the ADR sentence, add: if the agreed scope records an ADR or an architecture change, document it with the `architecture` skill after the ADR — `update` if `docs/architecture/README.md` exists, otherwise `init` — and commit the result on the branch. A change with neither never touches `docs/architecture/`.
  - Close-out template **Decisions**: no change.

- [ ] **Step 4: Run tests**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add agent-src/skills/agent-dev/body.md agent-src/lib/pipeline.test.mjs
git commit -m "feat(agent-dev): settle architecture changes with the scope and document them with the architecture skill"
```

### Task 3: E2E negative check and seeds

**Files:**
- Modify: `e2e/tasks/_shared/tests/checks.mjs` (`evaluateContract`), `e2e/tasks/_shared/tests/checks.test.mjs`
- Modify: `e2e/lib/trial.mjs:9-11` (`CONTRACT_CHECKS` gains `'architecture_unchanged'`)
- Modify: `e2e/tasks/_shared/instruction.md` (Process answers)
- Create: `e2e/tasks/demo-todo/environment/seed/repo/docs/architecture/README.md`, `e2e/tasks/demo-todo-dotnet/environment/seed/repo/docs/architecture/README.md`
- Regenerate: both seeds' `.claude/`, `.agents/`, `.opencode/`

**Interfaces:**
- Produces: contract key `architecture_unchanged` (0/1) in `evaluateContract`'s result.

Not added to `e2e/local/contract.mjs`: `adw e2e` replays a real ticket of the consumer, which may legitimately be architecture work.

- [ ] **Step 1: Write the failing tests** in `checks.test.mjs`: change the key count assertion from `15` to `16`, and add to the table of single-failure cases (`['plan_discarded', …]` neighbourhood):

```js
['architecture_unchanged', { prDiff: good.prDiff + addFile('docs/architecture/README.md', 'x') }],
['architecture_unchanged', { prDiff: good.prDiff + 'diff --git a/docs/architecture/README.md b/docs/architecture/README.md\ndeleted file mode 100644\n' }],
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test e2e/tasks/_shared/tests/checks.test.mjs`
Expected: FAIL (15 ≠ 16; key missing).

- [ ] **Step 3: Implement** `architecture_unchanged: ok(!/^diff --git (?:a\/docs\/architecture\/|\S+ b\/docs\/architecture\/)/m.test(prDiff))` in `evaluateContract` (covers add, edit, delete and renames into the folder). Add `'architecture_unchanged'` to `CONTRACT_CHECKS` in `e2e/lib/trial.mjs` after `'plan_discarded'`.

- [ ] **Step 4: Run tests**

Run: `npm test`
Expected: PASS (incl. `e2e/lib/trial.test.mjs`, which derives its expectation from `CONTRACT_CHECKS.length`).

- [ ] **Step 5: Process answer** — in `instruction.md`, under "Process answers", add: `- When asked whether the change affects the architecture (deployments, external interfaces, module boundaries) or makes an architecture decision: no.`

- [ ] **Step 6: Seed diagrams** — write each seed's `docs/architecture/README.md` per the Task 1 body: one deployment diagram (browser → app over HTTP; the app's in-memory store inside the app deployment; demo-todo: Node, `src/`; dotnet: Blazor Server, `src/DemoTodo/`), every node/edge with a `%% source:` line citing the seed file, and an index saying the app has no module grouping, so there is no component diagram.

- [ ] **Step 7: Regenerate seeds and check**

Run: `for t in demo-todo demo-todo-dotnet; do node agent-src/generate.mjs generate --root e2e/tasks/$t/environment/seed/repo && node agent-src/generate.mjs check --root e2e/tasks/$t/environment/seed/repo; done`
Expected: `architecture` skill files appear in both seeds; `check` exits 0.

- [ ] **Step 8: Commit**

```bash
git add e2e
git commit -m "test(e2e): agent-dev leaves docs/architecture untouched when a change does no architecture work"
```

Note for the run report: the seed change alters the fingerprint, so the next Harbor run starts a new baseline; a full `e2e-run` is left to the maintainer (subscription logins).

### Task 4: Docs and version

**Files:**
- Modify: `README.md` — "What lands in your repo" table (row for `docs/architecture/`), agent-dev workflow step 2 (one clause), new section `### Architecture diagrams` after `### Architecture decisions (ADRs)`, `**Upgrading to v0.43.0.**` note at the top of the version notes, all `0.42.1` pins → `0.43.0`
- Modify: `agent-src/README.md:152` — output-map row for `skills/architecture`
- Modify: `AGENTS.md` — "Units: two skills" paragraph → three, one sentence on `architecture`
- Modify: `package.json`, `package-lock.json` — version `0.43.0`

- [ ] **Step 1: Write the docs** — Upgrading note (user-visible only): "A third generated skill, `architecture`, keeps Mermaid diagrams of your deployments and modules in `docs/architecture/`. Run `/architecture init` once (Codex: `$architecture init`), or let `agent-dev` create them with the next change that makes an architecture decision or changes the architecture; it now also asks about that when the scope is agreed. `upgrade` does the rest." The section explains the three modes, sources and `inferred — confirm`, the 15-node limit, and that `check` only reports.

- [ ] **Step 2: Bump version** — `npm version 0.43.0 --no-git-tag-version`.

- [ ] **Step 3: Verify**

Run: `npm test && npm pack --dry-run 2>&1 | grep architecture`
Expected: tests PASS; `agent-src/skills/architecture/body.md` and `manifest.json` listed.

- [ ] **Step 4: Commit**

```bash
git add README.md agent-src/README.md AGENTS.md package.json package-lock.json
git commit -m "docs: architecture skill; bump to 0.43.0"
```

### Task 5: Verify on dursthelfer (manual, nothing pushed)

- [ ] **Step 1:** In `~/src/dursthelfer`: `git switch -c try/architecture-skill` (from its `main`, clean tree).
- [ ] **Step 2:** `node ~/src/ai-dev-workflow/agent-src/generate.mjs generate --root ~/src/dursthelfer` then `… check --root ~/src/dursthelfer`. Expected: `architecture` skill in `.claude/`, `.agents/`, `.opencode/`; check exits 0. Commit on that branch.
- [ ] **Step 3:** Follow the rendered `.claude/skills/architecture/SKILL.md` in `init` mode inside `~/src/dursthelfer`, with the user answering the interview. Expected: `docs/architecture/README.md` (traefik, frontend, backend, otel-collector; Anthropic API, Mailjet SMTP, SQLite, container registry, MCP clients), `frontend.md`, `backend.md` clustered (~25 modules > 15), every node/edge sourced, ADR-0001 cited.
- [ ] **Step 4:** Run `check` mode. Expected: "no drift" or only the facts the user left as `inferred — confirm`.
- [ ] **Step 5:** Report findings that call for changes to the skill body back to the user; fix them in `agent-src/skills/architecture/body.md` (re-run Task 1's tests), regenerate dursthelfer, and commit in ai-dev-workflow.
