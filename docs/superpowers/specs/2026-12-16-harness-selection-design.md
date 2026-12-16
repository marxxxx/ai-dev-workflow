# Harness selection — design

Ticket: #168 (GitHub, marxxxx/ai-dev-workflow)

## Intent

A project records which coding agents (harnesses) it runs, and that one selection decides what adw writes:
the rendered skills, the show-me install targets and the harness Features of the Dev Container. Two
things drive it now: Mistral Vibe support is planned (#167) and must slot in as one more harness, and some
projects want to drop Codex completely. So adding a harness must be one registration, and removing one
must really remove its files.

## Goals

- `.adw/project.json` `"harnesses": ["claude-code", "codex", "opencode"]` is the single source of truth.
- `init` asks for it (multi-select, all three preselected) and saves it; re-running `init` can change it.
- `generate` writes only the selected harnesses' files and **deletes** the generated files of the
  unselected ones; `check` reports such leftovers as drift.
- show-me is installed only for the selected harnesses, and `agent-dev` finds it in every selection.
- The Dev Container side follows the selection at `init`; afterwards `generate`/`check` warn when
  `devcontainer.json` and the selection disagree.
- Existing projects keep today's behavior: a missing key means all three.
- Adding a harness (Vibe) is one entry in a harness table plus its renderers.

## Non-goals

- Implementing Vibe (#167). This change only makes room for it.
- Editing `devcontainer.json` after `init`: it is project-owned; adw only moves version pins there.
- Per-harness container images (#124 / #132) or changes to `features/versions.json`: Feature versions stay global.
- Deleting merged files (`.mcp.json`, `.codex/config.toml`) or show-me copies.

## Anti-goals

- adw deleting anything it did not write (a file without this package's banner, show-me, merged files).
- A project losing a harness's files without someone having selected that.
- Breaking `agent-dev` in a single-harness project (show-me path, shared includes).

## Constraints

- Zero dependencies, Node builtins only; LF endings.
- Rule 2: a new `lib/*.mjs` is added to `package.json` `files` in the same commit.
- Every feature has an upgrade path (`upgrade`) and E2E coverage.
- `.agents/includes/` (ticketing, cost) is read at runtime by every harness and is always generated.
  `.agents/skills/<unit>/` is the Codex render; `.agents/skills/show-me/` is the show-me copy of Codex
  *and* OpenCode.

## Approaches (how `generate` knows what to delete)

1. **Render everything, partition, clean up — chosen.** `renderAll` keeps rendering every harness and
   tags each output with its harness (or none, for shared outputs). `generate` writes the selected and
   shared outputs and deletes every unselected output path that exists and carries this package's banner.
   `check` flags the same paths. The delete list is exactly what adw would write for that harness, so
   show-me, merged files and hand-written files cannot be hit, and a new harness gets cleanup with its
   renderer. A renamed or removed unit is not caught here; that stays `upgrade.mjs`'s job, as today.
2. Scan each harness's directories for banner files. Catches renamed units too, but needs a hand-kept
   list of directories per harness, and `.agents/skills/` is shared with show-me (and maybe Vibe), so a
   wrong list deletes the wrong things.
3. A committed record of generated files (`.adw/generated.json`), deleting what dropped out of it. Most
   general, but new state that conflicts in merges and drifts from disk when edited by hand.

## Design

### The harness table

One module (`agent-src/lib/harnesses.mjs`, added to `package.json` `files`) owns everything per harness:

| id | render platform | Dev Container Feature | `npx skills` agent | show-me copy it reads |
|---|---|---|---|---|
| `claude-code` | `claude` | `claude-code` | `claude-code` | `.claude/skills/show-me/SKILL.md` |
| `codex` | `codex` | `codex` | `codex` | `.agents/skills/show-me/SKILL.md` |
| `opencode` | `opencode` | `opencode` | `opencode` | `.agents/skills/show-me/SKILL.md` |

The ids are the Feature ids, as the issue writes them. `HARNESSES` / `HARNESS_FEATURE` in `container.mjs`,
`AGENTS` in `skills.mjs` and `KNOWN_PLATFORMS` are derived from it. The azure-devops merged files belong
to harnesses too: `.mcp.json` to `claude-code`, `.codex/config.toml` to `codex`; they are rendered only when
their harness is selected (and never deleted, see below).

Reading the selection: `selectedHarnesses(project)` returns the `harnesses` array, or all ids when the key is
missing. A value that is not a non-empty array of known ids, or that repeats an id, fails `generate`,
`check` and `upgrade` with a message naming the valid ids.

### `generate` / `check`

- `renderAll` returns every output with an `owners` field: the harness ids that read it (empty for shared
  outputs: includes, launchers). An output is *selected* when any owner is selected, *unselected* when none
  is. *(Builder's call.)* One path can have several owners: if Vibe renders to `.agents/skills/<unit>/` like
  Codex, the renderers produce the same content for the same path, `renderAll` merges it into one output
  with both owners (identical content required, otherwise the duplicate-path error stays), and dropping
  Codex keeps the file while Vibe is selected.
- `generate` writes shared and selected outputs, then for each unselected output whose file exists and
  carries the banner of this package (`BANNER_PREFIX` + package name, any version), deletes it and then the
  unit dirs it leaves empty (e.g. `.codex/agents`, `.opencode/skills/agent-dev`, `.codex`). It prints
  `Deleted <path> (harness <id> is not selected)` per file. A same-named file without the banner is kept
  and reported.
- `check` diffs shared and selected outputs as today, and reports every unselected output that exists with
  the banner as `[unselected] <path>`; exit 1. Unselected files without the banner are ignored.
- Merged files of an unselected harness (an existing `.mcp.json` with `ado`, `.codex/config.toml` with the
  managed `ado` block) are neither written nor deleted; `generate` prints a note that they still hold the
  `ado` entry.
- Devcontainer consistency warning (`generate` and `check`, not drift): when `.devcontainer/devcontainer.json`
  exists, a `ghcr.io/marxxxx/ai-dev-workflow/<feature>` key of an unselected harness is named with "remove
  it from devcontainer.json"; a selected harness without its Feature is named with "add it". Read textually,
  as `pins.mjs` does. *(Builder's call.)* The "add it" warning only fires when the file has at least one
  adw harness Feature: a container with none installs its harnesses some other way (the old
  `container.harnesses: none`), so it gets no warning and needs no opt-out key.

### show-me

- `npx skills add … -a <agents>` gets the selected harnesses' agents only (`installArgs` takes them).
- `agent-dev` reads its own harness's copy: a per-platform global token (from the table) replaces the
  hard-coded `.agents/skills/show-me/SKILL.md` in `agent-src/skills/agent-dev/body.md`.
- "Installed" means: the lock entry is current (as today) **and** the SKILL.md each selected harness reads
  exists. So `upgrade` (via `syncSkills`) installs again when a newly selected harness lacks its copy, and
  `skillWarnings` reports it. Copies of a dropped harness stay (project-owned, as today).

### `init`

- The harness question moves from `askContainer` into the main interview, after the ticketing questions:
  `Harnesses (claude-code,codex,opencode)`, default all three; the answers-file key is `harnesses`
  (a comma string or an array). The old `container.harnesses` answers key and the old ids `claude` are still
  accepted there (answers files in the wild); `none` is no longer valid.
- The answer is saved as `"harnesses"` in `.adw/project.json` and passed to the container setup.
- When `.adw/project.json` exists and is not overwritten, `init` still asks the harness question with the
  current selection as default and writes only that key back (other keys and their order kept). The
  container questions follow as today, using that selection.
- show-me (installed by `init`) is installed for the selection.

### `upgrade`

- Writes `"harnesses": ["claude-code", "codex", "opencode"]` into a project that lacks the key (like the
  `skills` opt-in) and prints: `Recorded "harnesses": [...] in .adw/project.json; remove a harness there and
  run generate to drop its files.` It never infers the selection from `devcontainer.json`. `--dry-run` only
  says it would.
- Then generates (with the cleanup above) and syncs skills (with the per-harness check above).

### Local `adw e2e`

The throwaway checkout reproduces the project's selection: `sandboxConfig` (`e2e/local/sandbox.mjs`) copies
`harnesses` from the base commit's `.adw/project.json` (as it does `project`/`repository`), so a trial runs
in the layout users have, and the cleanup removes an older base commit's unselected files. *(Builder's call.)*
The agent's harness must be in the host working tree's selection (the same file `loadLocalConfig` reads):
otherwise `adw e2e` stops before any container work with `harness <id> is not in .adw/project.json
"harnesses"`. A base commit whose selection lacks the agent's harness (older than the change) gets it added
in the checkout, so the agent always finds its skills. Judges and the answerer need no generated skills and
are unaffected.

### Harbor E2E

Each harness's trials run in a single-harness project: `e2e/run.mjs` seeds the task with `init --answers`
plus `harnesses: [<trial harness>]` and `generate` inside the harness loop (and builds the task image then),
not once per task. The existing `show_me_read` check then shows that `agent-dev` finds show-me with only its
own harness generated. A new contract check `only_own_harness` asserts the seed had no other harness's
generated dirs (`.claude/skills/agent-dev`, `.codex/agents`, `.opencode/skills/agent-dev`,
`.agents/skills/agent-dev` per the table) — a guard that the run really was single-harness. The multi-harness
shape is covered by unit tests and by this repo, which keeps all three.

### Docs

- README: "What lands in your repo" row for the generated dirs says "for the selected harnesses";
  Quick start / Commands `init` row mention the harness question; Updating gets an "Upgrading to vX"
  note: `upgrade` records all three; remove one from `"harnesses"` and run `generate` to drop its files.
- `AGENTS.md` architecture: `harnesses.mjs` and the generate cleanup.

## Left to the builder

- Function names and signatures beyond the ones named; how `renderAll` callers that only want written
  outputs (tests, `e2e`) adapt.
- The exact wording of messages, kept in the style of the existing ones.
- Whether `layout.mjs` / `devcontainer-migrate.mjs` (which pass `HARNESSES` to `devcontainerConfig`) read the
  project selection; default: they keep all three, as a migration predates the selection.
