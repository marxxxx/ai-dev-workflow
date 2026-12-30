# AGENTS.md

Guidance for coding agents working in this repository.

## What this repo is

A **generator**, not an application. It renders a lean `adw` skill (a thin wrapper around the
[superpowers](https://github.com/obra/superpowers) workflow) for **Claude Code**, **Codex**,
**OpenCode** and, opt-in, **Mistral Vibe** from one canonical source (`agent-src/`) plus a small per-project config
(`.adw/project.json` in the consuming project). Zero-dependency Node (builtins only, `>=24`),
published to npm as `@strobl_dev/adw` (`npx @strobl_dev/adw@X.Y.Z`), and
language-agnostic — consuming projects need not be Node projects.

This repo dogfoods its own dev container: it has an `.adw/project.json`, the generated launchers `adw.sh`,
`adw.ps1` and `.adw/launch.mjs`, and a project-owned `.devcontainer/`. The generated agent units (`.claude/`,
`.codex/`, `.opencode/`, `.agents/`) are not committed here (`.gitignore` lists them); run the generator against a consuming project with
`--root`.

## Commands

```bash
npm test          # node --test over agent-src/*.test.mjs + agent-src/lib/*.test.mjs
node --test agent-src/lib/pipeline.test.mjs                               # single file
node --test --test-name-pattern "azure" agent-src/lib/*.test.mjs          # single test

node agent-src/generate.mjs init     --root <project>  # interactive; --answers <file.json> for non-interactive
node agent-src/generate.mjs generate --root <project>  # render all platform files into the project
node agent-src/generate.mjs check    --root <project>  # render in memory, diff against disk, exit 1 on drift
node agent-src/generate.mjs upgrade  --root <project>  # move the old root layout into .adw/, delete pre-0.23 generated files + obsolete .adw/project.json keys, generate, install/update pinned skills (--dry-run)
node agent-src/generate.mjs refresh  --root <project>  # move the Dev Container pins to the newest versions container.updates allows (--dry-run)
```

## Rule 1: never hand-edit generated files

`agent-src/` is the single source of truth. Everything the generator writes into a consuming project
(`.claude/`, `.codex/`, `.opencode/`, `.agents/`, the launchers `adw.sh`, `adw.ps1` and `.adw/launch.mjs`, plus
the merged `.mcp.json` / `.codex/config.toml` / `.vibe/config.toml` for azure-devops) is generated; files carry a `DO NOT EDIT` banner. Change behavior in `agent-src/`:
a unit's `body.md`, `manifest.json`, or an `includes/*.md`.

## Rule 2: keep the `package.json` `files` allowlist in sync

`files` lists each runtime `agent-src/lib/*.mjs` **individually** (tests excluded). npm honors it
when installing from Git too, so a module missing from the list works locally and in CI but fails at
import time for consumers (`ERR_MODULE_NOT_FOUND`). **When you add, rename, or delete a non-test
`lib/*.mjs`, or any runtime asset under `config/` or `includes/`, update `files` in the same
commit.** Verify with `npm pack --dry-run`.

## Architecture

`agent-src/generate.mjs` is a thin CLI (parse argv → dispatch). `lib/pipeline.mjs` composes a linear
pipeline: **config → tokens → units → renderers → outputs**.

- **`harnesses.mjs`** — the one table of supported harnesses (id, output dirs, Dev Container Feature, show-me copy) and the
  project's selection (`.adw/project.json` `harnesses`, missing = `DEFAULT_HARNESSES`: claude-code, codex, opencode; `vibe` is opt-in
  and installs the `mistral-vibe` Feature, invalid fails with the valid ids). `vibe` reads the `.agents/skills/<name>/SKILL.md` Codex gets
  (its renderer emits it byte-identical, so the file is owned by both) and installs show-me through Codex's skills target. Every pipeline output
  is tagged with the harnesses that read it; shared outputs (`.agents/includes/`, launchers) are always written. `generate` deletes the
  banner-carrying files of unselected harnesses (a same-named file without the banner is kept and reported; `.mcp.json`,
  `.codex/config.toml` and `.vibe/config.toml` are never deleted), `check` reports leftovers as `[unselected]`, and both warn when `devcontainer.json`
  disagrees with the selection. `init` asks for it and brings the harness Features of an existing `devcontainer.json` in line
  with it (textually, only when the file already has one), `upgrade` records it, show-me follows it.
- **`config.mjs`** — merges package-owned `agent-src/config/ai-workflow.json` (workflow states,
  artifacts, include paths — coupled to the skills) with project-owned `.adw/project.json` (identity,
  repository, git, `ticketing.backend`). Package wins on `workflow` and include paths. Flattens the
  result into dotted `{{tokens}}`.
- **`tokens.mjs`** — `{{token}}` substitution. **Unresolved tokens throw** (fail-closed), re-checked
  over every output in the pipeline.
- **`units.mjs`** — loads units (`body.md` + `manifest.json`) from `agent-src/{agents,skills}/<name>/`. Every
  harness and every project gets the same body; a project's own rules belong in its `AGENTS.md`.
- **`renderers.mjs`** — `RENDERERS[kind][platform]`; emits Markdown+frontmatter (Claude/OpenCode),
  `.toml` (Codex agents) or `.agents/skills/…` + `openai.yaml` (Codex skills). `smokeCheck` validates
  required fields.
- **Runtime includes** (`ticketing.mjs`, `cost.mjs` + `includes/`) — shared procedures are **rendered
  once to `.agents/includes/*.md` and read at runtime, never inlined** into bodies.
  `includes/ticketing-<backend>.md` (github | gitea | file | azure-devops) is where a new backend
  goes. azure-devops also merges an `ado` MCP server into `.mcp.json` / `.codex/config.toml` / `.vibe/config.toml`.
- **`upgrade.mjs`** — the `upgrade` command's explicit list of generated files and `.adw/project.json`
  keys that earlier versions wrote and the current one no longer does. It deletes a file only if the
  file carries the banner of that exact unit; the one exception is `.adw/custom/` (dropped in v0.50; `agent-custom/` in the
  old layout), which goes whole, each file named. When you remove or rename a unit, include, or project
  key, add the old one there. `upgrade` is the documented command for every version bump.
- **`layout.mjs`** — everything adw owns in a project lives in `.adw/` (paths in `constants.mjs`); the launchers
  `adw.sh` / `adw.ps1` stay at the root. It migrates the old root layout (`ai-project.json`, `compose.ai-dev*.yml`,
  `AI-DEV.md`, `.env.ai-dev`) for `upgrade`, which runs it first and then the compose migration
  (`devcontainer-migrate.mjs`); the old `ai-dev.sh`/`.ps1` are in `LEGACY_DELETES` (the launchers are generated now).
  `generate`, `check`, `init` and `adw e2e` refuse a project that still has the old layout or `.adw/compose.yml`.
  When you rename or move a project file, add the old path to `LEGACY_MOVES` / `LEGACY_REWRITES` (or
  `LEGACY_DELETES`).
- **`skills.mjs`** — third-party skills (today `show-me`) that `init` and `upgrade` install into the
  project with `npx skills add`, pinned by `config/skills.json` (CLI version + commit; derived from
  `docker/tools/inventory.json`). `.adw/project.json` `skills.<name>` records the opt-in (missing =
  yes, `false` = opt-out); `skills-lock.json` tells which commit is installed. The installed files
  are project-owned: never rendered, checked or deleted. `generate`/`check` only warn. A failed
  install is a warning, never an error. Tests run `npx` as `ADW_NPX` (a fake in `test-helpers.mjs`).
- **`container.mjs`** + `container/` — the Dev Container files `init` offers to write (`.devcontainer/devcontainer.json`
  built from the Features pinned in `config/features.json`, the certificates `Dockerfile` only with certificates,
  `.adw/README.md`) from `@@KEY@@` templates. Written once when missing, then **project-owned**: never rendered or
  checked by the pipeline. The devcontainer.json has `/workspace` as the named volume `adw-workspace-<project>` (the `workspaceMount`) and in `mounts` the host `.git` read-only at
  `/var/lib/adw/host.git`, `.adw/outbox` at `/var/lib/adw/outbox.git` and a fixed name for each shared volume of the installed Features (`FEATURE_VOLUMES` in `constants.mjs`: logins, .NET), which replaces the Feature's
  own mount on that target. `<project>` is `volumeSlug` (`identity.mjs`) of the project name. Never `${devcontainerId}`: it differs per tool, and all tools share the clone, logins and caches. The one exception is the Docker data of docker-in-docker: two daemons on one volume corrupt it, so no mount is written and the Feature's own `adw-dind-${devcontainerId}` applies. No `node_modules` masks. `init` git-ignores
  `.adw/outbox` (except `.gitkeep`), creates it and adds the host remote `adw` (never fatal). The same module syncs `AGENT_CA_DIR` into `.devcontainer/certs/`.
  The toolstack Feature's `adw-seed-workspace` (`onCreateCommand`) clones `/workspace` from host.git and sets the container remote `host`.
- **`launchers.mjs`** + `container/{adw.sh,adw.ps1,launch.mjs}` — the launchers are **generated** (banner, written by
  `generate`/`init`/`upgrade` once the project has a `devcontainer.json`, checked by `check`): `adw.sh`/`adw.ps1` hand over to `.adw/launch.mjs`, which runs the
  pinned `@devcontainers/cli` (`up` with its output on stderr, then `exec`; `rebuild`). A changed `.devcontainer/` (hash in
  the git-ignored `.adw/.devcontainer.sha256`) recreates the container. `rebuild` in latest mode runs `refresh` first and
  recreates only when the config then differs from that hash; `rebuild --force`, or pinned mode, always recreates; `AGENT_CA_DIR` is synced only while
  `.devcontainer/Dockerfile` copies `certs/`. Before `up`, `main` refuses a config that mounts the host `.git` when the project has none, creates `.adw/outbox/.gitkeep` and ensures the `adw` remote (`ensureOutbox`, `ensureHostRemote`, never fatal). `refresh [--dry-run]` only runs `refresh` on the host, without starting the container. `launch.mjs` runs in consumer projects: Node builtins only. A launcher of the user's own that lacks the banner is
  kept as `<file>.orig`, never overwritten.
- **`workspace-volume.mjs`** — the `upgrade` step that switches a Dev Container project (`devcontainer.json`, `compose.yml` in compose mode) to the
  volumes named after the project, textually like `pins.mjs`: replaces the `workspaceMount` adw wrote before (the bind up to v0.45, the empty one of v0.46–v0.48) with the workspace volume, or with the user's own mount of `/workspace`, adds the git and Feature volume mounts where the target is free, removes only `adw-nm-${devcontainerId}-*`
  masks and the `adw-dind-<project>` mount of v0.49, git-ignores the outbox, adds the `adw` remote, and adds the "Your code in the container" section (from the template) to an existing
  `.adw/README.md`. A customized `workspaceMount` is left and reported. Idempotent; prints what to do before the next start: commit, unpushed container work, the new login, the old volumes and one note per mount kept below `/workspace`.
- **`old-volumes.mjs`** — the exact names of the project's old `${devcontainerId}` volumes, from its containers, for the cleanup note. Never a name filter: it would match the logins of other projects; never `adw-dind-<id>`: it is in use. Best effort (10 s, then the general note).
- **`pins.mjs`** — what `upgrade` edits in the project-owned pin files (`devcontainer.json`, its `compose.yml` and
  Dockerfile): it moves the `ghcr.io/marxxxx/ai-dev-workflow/*` Feature versions and explicit harness `version` options
  up to this version's `config/features.json`, the base image digest only in pinned mode, textually (JSONC, comments
  and every other byte kept). Pins only ever move forward.
- **`refresh.mjs`** — the `refresh` command, which `./adw.sh rebuild` runs in latest mode (`.adw/project.json`
  `container.updates`, the default): it resolves the newest allowed state (adw Features within their major, the base
  image's `latest` digest, harness releases within the pinned major and at least `container.harnessMinAgeDays` old; Vibe's from PyPI, honoring the proxy and system CA store) and
  writes each pin file once, after all lookups. A failed lookup keeps its pin, a new major is only reported, nothing
  moves backwards.
- **`devcontainer-migrate.mjs`** — `upgrade` turns an old `.adw/compose.yml` setup into `.devcontainer/devcontainer.json`
  (ports, mounts, environment, the dind and certs overlays, the logins in the old home volume; a project that runs
  services of its own also gets a `.devcontainer/compose.yml`). It reports every element it cannot translate and then keeps
  the old files; once everything moved, `upgrade` retires them. Obsolete `.adw/.env` keys are commented out, never deleted.
- **`e2e/local/`** — the `adw e2e` command (`cli.mjs`, dispatched from `generate.mjs`): replays
  the `adw` skill on a consumer project's real ticket in a throwaway clone on the `file` backend, on the project's
  Dev Container image (`devcontainer build`) plus a locally built layer with `acpx` (`image.mjs`, `e2e/local/image/`;
  its pins derive from `inventory.json` `e2eNpmPackages`). Trials keep binding their throwaway checkout (the label's host git and outbox mounts are masked in image mode). Each trial and judge gets its own dev container
  (`devcontainer up` with an override config, no published ports; `devcontainer.mjs`), driven by `docker exec` and removed
  with its volumes and `vsc-…-uid` image. The ticket is read once, never written.
  The result holds outcomes only (acceptance, own tests, review, tokens, cost, time), no internal check of the skill.
  Vibe runs only as the agent under test (connectors and telemetry off); the other roles fall back to the first other selected harness. The layer fakes the PR CLIs (`gh`, `tea`, `az` in `e2e/local/image/pr-cli.mjs`): opening a draft PR is recorded for the
  self-test's `pr_draft`/`pr_title_naming` checks, never sent. **A new ticketing backend whose PR command uses another CLI needs a
  fake there too**; `e2e/local/pr-fake.test.mjs` fails for any PR command an `includes/ticketing-*.md` documents unfaked. It ships
  in the package together with the `e2e/lib` modules it imports, each listed in `files`
  (`e2e/local/package.test.mjs` fails if the import closure of `cli.mjs` is not).
- **`onboard.mjs`** — the `init` interview. Writes `.adw/project.json` (and, on request, the container files); recommended tooling is
  *printed*, never installed or documented with install steps — except the pinned skills of
  `skills.mjs`, which it offers to install.

Units: three skills. The `adw` skill adds only the ticket edges around the unmodified superpowers chain:
`in-progress` at the start, the approved spec as a comment, and the implementation summary, cost
summary and `review` at the end, plus the architecture-decision hooks. `adr` records, supersedes
and backfills architecture decision records; the `adw` skill calls it, and users can invoke it directly.
`architecture` creates, updates and checks the C4 diagrams (Mermaid flowcharts: context, containers,
deployment, components) in a project's `docs/architecture/`, every fact sourced or marked `inferred — confirm`; the `adw` skill runs it
when the agreed scope records an ADR or an architecture change.
It names only entry skills, by bare id (OpenCode 2 cannot resolve `superpowers:<skill>`) — the
superpowers `brainstorming` skill, plus `writing-plans` when resuming an in-progress ticket whose spec
is already approved — declares the worktree preference as *none* (a branch in the current checkout,
which the host sees; worktrees created in the dev container are unreachable or collide with the
checkout), and hooks in at events (spec or plan
handed over for review → a `show-me` view, spec approved, branch created, integration offered), never
at superpowers' internal skill order — that is theirs to
change. **Keep it lean**: every rendered byte is read on every run, so do not restate superpowers
skills or invent process of their own — the spec/plan files superpowers writes are the working artifacts.
See `agent-src/README.md` for the output map and manifest schema.

**Workflow states** (`ai-workflow.json`): `new → in-progress → review`. Bodies refer to states
logically; the ticketing include defines their encoding per backend.

## Releasing

The Git tag is the release: bump `version` in `package.json`, run `node agent-src/generate.mjs upgrade --root .`
(launchers and Dev Container pins of this repo), merge to `main`, then tag `vX.Y.Z` and push the tag. The user docs
name no current version.
`.github/workflows/release.yml` checks that the tag matches `package.json`, runs the tests and
publishes to npm via trusted publishing (it skips versions already on npm).

## Container images (`docker/`)

Hand-maintained, not generated. `docker/tools/inventory.json` is the single source for tool pins;
`features/src/*/{pins.env,package.json,package-lock.json}`, `features/versions.json`,
`docker/tools/build/` (the `@devcontainers/cli` install), `e2e/local/image/package.json` and its lockfile, the `mistral-vibe` pin of its Feature (`harnessPyPackages`, a uv tool from PyPI; only Vibe's version is pinned here, Vibe pins its dependencies itself),
the `ARG` pins of `docker/base/Dockerfile`, `agent-src/config/skills.json` (`agentSkills`) and
`agent-src/config/features.json` are derived — never hand-edit them
(`node docker/tools/inventory.mjs update | sync | check`). See `docker/README.md`.

`node docker/build.mjs` builds the base image from `docker/base/Dockerfile`, then the test images
(`ai-dev-workflow[-node|-dotnet]`) from the Features with `devcontainer build`; `verify-runtime.sh` and
`docker/scan.mjs` check them (`ai-dev-workflow-dind`, generic plus docker-in-docker, is only scanned),
`build.mjs published` builds what GHCR serves. Nothing is published to
Docker Hub any more.

The Dev Container Features live in `features/` (`src/<id>/`, tests in `test/`, run through
`node features/run-tests.mjs`) and their base image in `docker/base/`; both are published to GHCR by
`.github/workflows/features.yml`. A Feature's version follows its content hash (`sync` bumps the
patch; `check` fails without it). `release.yml` gates on `node docker/tools/ghcr.mjs check-published`.

Nothing is published unscanned: CI's `container` job runs `docker/scan.mjs` (Trivy) after
`verify-runtime.sh` and fails on fixable CRITICAL/HIGH findings; `features.yml` scans again before it publishes. Accepted findings
go in `docker/.trivyignore.yaml`, each with a statement and an expiry. `image-scan.yml` rescans the
published composition nightly and opens a core-refresh PR. Every `uses:` is pinned to a commit SHA
(zizmor enforces it). Dependabot (`.github/dependabot.yml`) bumps the Actions pins only; never add npm
or docker ecosystems there, because `inventory.mjs` owns those pins. Maintainer duties, finding triage and incidents:
`docs/supply-chain-security.md` (skill `supply-chain-security`).

## E2E self-test (`e2e/`)

Hand-maintained, not generated. `node e2e/run.mjs run` runs `adw e2e` (`e2e/local/`) like a customer does, on every
task in `e2e/config.json` (`demo-todo` in Node, `demo-todo-dotnet` in Blazor Server) in all four harnesses, one trial after the
other. `e2e/selftest/` (never in the npm package) is what it adds:

- `project.mjs` builds the demo project of a run in `e2e/jobs/<ts>/<harness>/<task>/`: the task's seed repo set up with
  `adw init` (file backend; the harness under test plus claude-code for the judges), its dev container built from this
  checkout's Features on the local base image (`node docker/build.mjs base` first).
- `persona.mjs` is the simulated user: it answers what the stored answers (`e2e/tasks/_shared/answers.json`) do not cover.
- `checks.mjs` holds the internal checks of the `adw` skill's contract, read from the run folder afterwards. They and the
  strict reward are in the self-test's results only; **the core knows no internal checks, has no branch for the self-test and
  imports nothing from `e2e/selftest/`** (`e2e/local/package.test.mjs`).

Results land in `docs/adw-e2e/<ts>/<task>/<harness>/`. An agentic verifier judges each trial's PR head against
`acceptance-criteria.md`, and a review judge with read access scores the code; `node e2e/run.mjs calibrate` checks both on
known variants. Stack-neutral task files live once in `e2e/tasks/_shared/`. `vibe` runs `mistral-large-4-0` with the Mistral key
from the OpenCode credentials; its cost is `null`. Runs use subscription logins and are triggered locally, never in CI; the
unit tests run in `npm test`. Checks cover only the `adw` skill's own contract and observable outcomes — never superpowers
internals. See `docs/adw-e2e/README.md`.

## Conventions

- **Every new feature needs an upgrade path and E2E coverage.** Before calling a change done, answer
  two questions in its spec and plan. How does an existing project get it with one
  `npx @strobl_dev/adw@<new> upgrade`, without reading release notes? Extend `upgrade.mjs` /
  `skills.mjs` and the notes in `docs/updating.md`. And how does `e2e/` show that it works? Add or
  adjust an internal check in `e2e/selftest/checks.mjs` or the task in `e2e/tasks/_shared/` and run it with the
  `e2e-run` skill. If a feature needs neither, say why.

- **The README is a landing page** for users of the workflow: what the three areas (workflow, Dev Container, E2E
  testing) are worth to them, at most about 120 lines, public commands only (`npx @strobl_dev/adw …`, `./adw.sh`), nothing
  about this repo's internals. Details go to one page per topic in `docs/`.
- **User docs say only what the user needs.** The version notes in `docs/updating.md` (newest first) state the
  user-visible change and what to do, usually "`upgrade` does it". No states that existed only
  during development, no implementation details; those belong in commit messages.
- **Zero runtime dependencies** — don't add packages.
- **LF line endings** everywhere.
- Guidance goes in `body.md`, written so that it holds for every harness.
- A consuming project's `AGENTS.md` / `CLAUDE.md` are hand-owned and never generated; the `adw` skill's
  optional e2e check reads its End-to-end testing section instead of shipping start/stop scripts.

## TDD Workstyle
- Write tests only for logic / code.
- Never write tests when changing prose just for the sake of following the TDD cycle. 
