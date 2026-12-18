# Mistral Vibe as a generator harness — design

Ticket: #167 (generator part; the Dev Container Feature and E2E coverage are deferred).

## Intent

adw renders its skills for exchangeable harnesses; adding a CLI is a new generator target, which keeps adw
vendor-neutral. Mistral Vibe (Vibe Code CLI, `vibe`) is the fourth: a project selects it in `.adw/project.json`
`harnesses` and gets `agent-dev`, `adr` and `architecture` in a form Vibe loads, plus the azure-devops `ado` MCP
server in Vibe's config.

## What the spike established (Vibe 3.2.4, Mistral Large 4, superpowers v7.0.0)

- Vibe discovers project skills in `.vibe/skills/` **and** `.agents/skills/` (and the user-level equivalents),
  only in a folder the user has trusted. The skills adw renders for Codex at `.agents/skills/<name>/SKILL.md`
  load as they are. Vibe reads `AGENTS.md` (trusted folders only).
- Upstream superpowers loads unmodified as a Claude-format plugin (`~/.vibe/plugins/superpowers` or a trusted
  project's `.vibe/plugins/superpowers`); its skills are namespaced `superpowers:<skill>`. Vibe ignores the
  SessionStart hook with a warning. `agent-dev`'s bare "invoke the superpowers `brainstorming` skill" resolved to
  `superpowers:brainstorming`; subagent-driven development ran a two-task plan with per-task and final reviews.
- Model compliance, not loading: in one multi-turn run Mistral Large 4 skipped the design doc and `writing-plans`
  after approval. Recorded for the E2E follow-up; nothing in the generator addresses it.
- The community port `saschalichtenstein/superpowers-vibe` is safe (scripts byte-identical to upstream v7.0.0,
  prose-only edits) but unnecessary; adw does not use it.
- ccusage does not read Vibe sessions.

## Goals

- `vibe` is a valid id in `.adw/project.json` `harnesses`; `init` offers it.
- A project selecting `vibe` gets each skill's `SKILL.md` at `.agents/skills/<name>/SKILL.md`; Codex's
  `agents/openai.yaml` is written only when Codex is selected.
- With azure-devops ticketing, the `ado` MCP server is merged into `.vibe/config.toml`.
- show-me is installed where Vibe reads it (`.agents/skills/show-me/`), and `agent-dev`'s show-me path for Vibe
  points there.
- Docs say what a Vibe user needs: select it, trust the project folder, install superpowers themselves.

## Non-goals

- A Dev Container Feature for Vibe, `adw-configure` registration (superpowers, MCP, trust, telemetry) and
  `inventory.mjs`/`refresh` support for a PyPI harness: the deferred Feature project.
- E2E coverage (Harbor agent, `adw e2e` via `vibe-acp`): the deferred E2E project. Per the AGENTS.md convention,
  this change states why it has none: the E2E harness runs each trial in the dev container, which cannot run
  Vibe until the Feature exists.
- Cost support for Vibe (decided: skip, ccusage has no Vibe support). `cost.md` only gains the one sentence
  under **Cost include** below.
- Vibe agent units (`.vibe/agents/*.toml`): no agent units exist; `RENDERERS.agent` gets no `vibe` entry.
- The community port.

## Anti-goals

- Existing projects change without opting in: a project that does not list `vibe` sees no new file, warning or
  question after `upgrade`/`generate`.
- Vibe sees a skill twice (would happen with a `.vibe/skills/` copy next to Codex's `.agents/skills/`).
- Deselecting Vibe or Codex deletes a file the other still reads.

## Approaches considered

- **A. `vibe` as its own platform writing the same path (chosen).** A `vibe` render platform whose skill
  renderer emits only `.agents/skills/<name>/SKILL.md`, content-identical to Codex's; each unit manifest lists
  `"vibe": {}`. `addOutput` already turns a path declared twice with identical content into one output owned by
  both harnesses, so selection, deletion of unselected files and `check` work unchanged. Trade-off: a
  Vibe-specific overlay that changes the text collides with Codex's output and fails loudly (no overlays exist).
- **B. Vibe borrows Codex's output.** No renderer; the pipeline tags Codex `SKILL.md` outputs as Vibe's too.
  Smaller diff, but a special case in the pipeline, ownership by path pattern, and no per-unit opt-out.
- **C. Render to `.vibe/skills/`.** Rejected: Vibe also reads `.agents/skills/`, so with Codex selected every
  skill appears twice.

## Design

### Harness table (`harnesses.mjs`)

- New entry `vibe`: `platform: 'vibe'`, `feature: null` (no Feature yet), `showMe: '.agents/skills/show-me/SKILL.md'`,
  and a show-me install target that lands in `.agents/skills/` (see show-me).
- `HARNESS_IDS` gains `vibe` (table order: last). A new `DEFAULT_HARNESSES` = the three existing ids:
  `selectedHarnesses` returns it for a project without the key, `upgrade`'s "record the selection" writes it,
  and `init` proposes it as its default answer. Vibe is opt-in.
- `harnessFeatureWarnings` skips harnesses whose `feature` is null (no "lacks the Feature" note for `vibe`).

### Rendering

- `KNOWN_PLATFORMS` follows the table, so `vibe` becomes a known platform.
- `RENDERERS.skill.vibe`: the Codex skill's `SKILL.md` output only (same fields `name`, `description`, same
  banner and body), without `openai.yaml`. Implemented by sharing the code that builds Codex's `SKILL.md` so
  the two cannot drift. Vibe documents a 1,024-character limit on `description`; `smokeCheck` enforces it for
  `vibe`.
- `agent-src/skills/{agent-dev,adr,architecture}/manifest.json` add `"vibe": {}`.
- A project override/append in `.adw/custom/` applies to every platform alike, so outputs stay identical.

### `ado` MCP server (`ticketing.mjs`)

- For azure-devops with `vibe` selected, merge a managed block into `.vibe/config.toml` (project config, loaded
  only in a trusted folder), mirroring the Codex block:

  ```toml
  # BEGIN ai-dev-workflow managed mcp_servers ado
  [[mcp_servers]]
  name = "ado"
  transport = "stdio"
  command = "npx"
  args = ["-y", "<ADO_MCP_PACKAGE>", "<org>", "-d", "core", "work", "work-items"]
  # END ai-dev-workflow managed mcp_servers ado
  ```

- Verified with Vibe 3.2.4: a trusted project's `[[mcp_servers]]` are added to the user's servers (merged by
  `name`; a project server named like a user server replaces it for that project), so the block never hides the
  user's own servers.
- The merge keeps everything outside the block, replaces the managed block, and appends it when missing. An
  unmanaged `[[mcp_servers]]` entry named `ado` that the user wrote in the project file is left alone and
  reported (the file would then define `ado` twice). The output is `merged` and owned by `vibe`: like
  `.mcp.json` and `.codex/config.toml` it is never deleted, and `generate` notes it when Vibe is deselected.

### Cost include (`includes/cost.md`)

- One sentence (decided): ccusage does not read Mistral Vibe sessions, so a run in Vibe still posts the cost
  comment but says there that Vibe sessions are not counted and the numbers do not cover this run. A runtime
  include, so the Vibe and Codex `SKILL.md` stay identical.

### show-me (`skills.mjs`)

- Vibe's copy is `.agents/skills/show-me/`. The `skills` CLI's own `mistral-vibe` target writes `.vibe/skills/`,
  which would duplicate show-me for a project that also selects Codex. So Vibe installs through an agent id whose
  directory is `.agents/skills/`, and the `-a` list is de-duplicated (one id when Codex and Vibe are both
  selected). Which id is the builder's call; verify the resulting path with the pinned CLI version.

### `init` and the Dev Container (`onboard.mjs`, `container.mjs`)

- The harness question lists `vibe`; its default stays the three existing ids.
- `devcontainerConfig`/`featureIds` skip harnesses without a Feature. When `vibe` is selected with a container
  setup, `init` prints one note: Vibe is not installed in the Dev Container yet; run it on the host.
- `nextSteps` gives Vibe no `./adw.sh` login/start line; if Vibe is the only selected harness, the container steps
  say to start `vibe` on the host in the project folder.

### Upgrade path

- `npx @strobl_dev/adw@<new> upgrade` changes nothing for an existing project (Vibe is opt-in). To use Vibe: add
  `"vibe"` to `harnesses` (or rerun `init`, which re-asks the selection), then `generate`; `upgrade` installs
  show-me for the newly selected harness. README "Updating" gets that note.

### Docs

- README: harness list, the opt-in, and a short "Using Mistral Vibe" note: trust the project folder in Vibe,
  install superpowers yourself (`git clone https://github.com/obra/superpowers ~/.vibe/plugins/superpowers`, or
  a pinned revision), not in the Dev Container yet, cost summaries do not count Vibe sessions.- `agent-src/README.md` output map: `vibe` → `.agents/skills/<name>/SKILL.md` (shared with Codex),
  `.vibe/config.toml` (ado).
- AGENTS.md: harness list and `vibe` mentions where the three are named.

## Testing

TDD for the logic: harness table and selection defaults, the vibe renderer and shared ownership (Vibe-only,
Codex-only, both), deletion when one of the two is deselected, `check` drift, the `.vibe/config.toml` merge
(new file, existing content, user-written `ado` entry), show-me install args, `featureIds`/warnings skipping
Vibe, `upgrade` recording the defaults, `init` accepting `vibe`. No browser E2E: no UI.

## Left to the builder

- Which `skills` CLI agent id installs Vibe's show-me into `.agents/skills/`.
- Exact wording of notes and docs.
- How the Codex/Vibe `SKILL.md` builder is shared.

## Calls made by the designer (not discussed)

- Vibe is opt-in through `DEFAULT_HARNESSES`, so existing projects and `upgrade` are unaffected.
- `feature: null` for Vibe: no Feature warnings, no Feature in `devcontainer.json`, a printed note in `init`.
- show-me for Vibe lives in `.agents/skills/show-me/`, not `.vibe/skills/`.
- README points at upstream superpowers, not the community port.
- `description` limit of 1,024 characters checked by `smokeCheck` for `vibe`.
