# ai-dev-workflow

A lean AI development workflow for **Claude Code**, **Codex**, **OpenCode** and, opt-in, **Mistral Vibe**: one `adw`
skill that takes a change from an (optional) ticket to a pull request by running the unmodified
[superpowers](https://github.com/obra/superpowers) workflow, generated per project from one small
config file.

The generator is a zero-dependency Node script, published to npm as
[`@strobl_dev/adw`](https://www.npmjs.com/package/@strobl_dev/adw). The consuming project does
**not** need to be a Node project. It works in any repo (C#/.NET, Go, Rust, …) — the only
requirement is Node on the machine that runs the generator (your dev box and CI). Pin a version
(e.g. `@0.49.0`) so devs and CI stay in sync.

## What lands in your repo

| File / dir | Owner | Committed? |
|---|---|---|
| `.adw/project.json` | **you** — project identity + ticketing backend choice | yes |
| `AGENTS.md` | **you** — create with your coding agent's native `/init`; the `adw` skill reads it first (add an [End-to-end testing](#end-to-end-testing) section for agent-run e2e checks) | yes |
| `.adw/custom/` | **you** (optional) — per-project tweaks to the skill body (see [Customizing the skill](#customizing-the-skill)) | yes |
| `.devcontainer/devcontainer.json` (and a `Dockerfile` for company certificates), `.adw/README.md` | dev-container files, written once by `init` when you set up the container; yours afterwards; adw only ever moves its own version pins in them (`upgrade`, and `./adw.sh rebuild` in latest mode; see [Run in a container](#run-in-a-container)) and, on a version that changes how the container works, updates them in place (`upgrade` says what it changed) | yes |
| `.devcontainer/devcontainer-lock.json` | written by the Dev Container CLI on the first start: the digest of each Feature; `./adw.sh rebuild` updates it together with `devcontainer.json` | yes |
| `adw.sh`, `adw.ps1`, `.adw/launch.mjs` | the launchers: generated, with a `DO NOT EDIT` banner; `generate` writes them and `check` flags drift | yes |
| `.adw/.env` | per-machine container settings | no (git-ignored) |
| `docs/superpowers/{specs,plans}/` | written by superpowers when a change needs them; the agreed scope is also posted to the ticket | yes |
| `docs/adr/` (or your project's ADR folder) | **you** — [architecture decision records](#architecture-decisions-adrs), written by the `adr` skill, for example when a run of the `adw` skill makes an architecture decision | yes |
| `docs/architecture/` | **you** — [architecture diagrams](#architecture-diagrams), written and kept current by the `architecture` skill | yes |
| `.agents/skills/show-me/`, `.claude/skills/show-me/`, `skills-lock.json` | third-party [show-me](#reviewing-specs-and-plans-with-show-me) skill, installed by `init`/`upgrade` with `npx skills` at the commit this adw version pins; never rendered or checked | yes |
| `.claude/`, `.codex/`, `.opencode/`, `.agents/` | generated output for the harnesses in `harnesses` of `.adw/project.json` (default: Claude Code, Codex and OpenCode); `.agents/includes/` is shared, and Codex and Mistral Vibe share `.agents/skills/` | yes (review diffs on update) |
| `.mcp.json` | merged (azure-devops backend only) — the shared `ado` server entry; other servers preserved | yes |
| `.codex/config.toml` | merged (azure-devops backend only) — the Codex project-local `ado` MCP server entry; other Codex settings preserved | yes |
| `.vibe/config.toml` | merged (azure-devops backend, `vibe` selected) — the Mistral Vibe `ado` MCP server entry; other Vibe settings preserved | yes |

Everything else (the skill source, ticketing/cost includes, the generator) lives in the package and
updates with it. See [`agent-src/README.md`](agent-src/README.md) for how the sources are authored.

## Quick start (any project, incl. C# — no `package.json` needed)

`npx` runs the bin straight from npm — nothing is installed into the repo:

```bash
# 1. run the guided onboarding — asks which harnesses you use, writes .adw/project.json, prints the recommended tooling
npx @strobl_dev/adw@0.49.0 init

# 2. (the interview sets project identity, repository, and ticketing.backend.
#    For azure-devops it also captures org/project + process template and pre-fills
#    the state mapping; generate then merges the `ado` server into .mcp.json
#    and .codex/config.toml.
#    Install the tooling it lists — see Tooling below — then create AGENTS.md
#    with your coding agent's native /init.)

# 3. generate the platform files
npx @strobl_dev/adw@0.49.0 generate

# 4. commit .adw/project.json and the generated dirs
```

Pin the version (`@0.49.0`) so devs and CI stay in sync — a C# repo has no lockfile to do it for you.

Versions up to v0.23.0 were only distributed from Git (`npx github:marxxxx/ai-dev-workflow#v0.23.0`).
npm 12 refuses git specs by default (`EALLOWGIT`); add `--allow-git=all` if you still need one.

## Tooling

`init` prints this list. **You install them** — for whichever of Claude Code / Codex / OpenCode / Mistral Vibe you
run. This workflow deliberately does not carry install instructions: they differ per harness and go
stale. Follow each project's own docs.

| Tool | | What the `adw` skill uses it for |
|---|---|---|
| [superpowers](https://github.com/obra/superpowers) | **required** | The whole workflow: brainstorming → worktree → plan → implementation (TDD, review, verification) → finishing the branch |
| [serena](https://github.com/oraios/serena) | recommended | MCP server: semantic, symbol-level code navigation and editing |
| [playwright](https://github.com/microsoft/playwright-mcp) | recommended | MCP server: drives a real browser for the optional [end-to-end check](#end-to-end-testing) |
| [context7](https://github.com/upstash/context7) | recommended | MCP server: up-to-date library and framework documentation |
| [ccusage](https://ccusage.com) | recommended | CLI behind the [cost summary](#cost-summary); without it the summary names the gap |
| [show-me](https://github.com/humanlayer/skills) | installed for you | Compact views of a spec or plan for your review — see [below](#reviewing-specs-and-plans-with-show-me) |

For the `azure-devops` backend, `generate` merges the `ado` MCP server (pinned to
`@azure-devops/mcp@2`, whose tool names the Azure DevOps ticketing include is written against) into
`.mcp.json` and `.codex/config.toml` — nothing to install by hand.

The `gitea` backend requires [`tea`](https://gitea.com/gitea/tea), Gitea's official CLI, installed
and logged in — see [Gitea backend setup](docs/gitea-backend-setup.md).

## Commands

| Command | Effect |
|---|---|
| `generate` (default) | Render the platform files of the selected harnesses to the project root and delete the generated files of the others (only files with the generator's banner). Warns when `.devcontainer/devcontainer.json` installs a harness Feature you did not select, or lacks one you did. |
| `check` | Render in memory and diff against disk; exit 1 on drift, including generated files of an unselected harness still on disk (CI / pre-commit gate) |
| `upgrade` | The command for every version bump. First moves the files of the pre-v0.40 layout into `.adw/` and deletes the old launchers (the generator writes `adw.sh` / `adw.ps1`), listing each, then moves a Docker Compose container setup to a Dev Container. Deletes the files the pre-v0.23 workflow generated and strips obsolete keys from `.adw/project.json`, then `generate`s, then installs or updates the pinned [show-me](#reviewing-specs-and-plans-with-show-me) skill (unless `"skills": { "show-me": false }`). Only deletes files carrying the generator's banner for a removed unit; other skills and subagents are never touched. A failed skill install is a warning with the manual command, never an error. `--dry-run` lists the changes without writing anything. See [Updating](#updating). |
| `init` | Interactive onboarding: prompts for project name, repository, ticketing backend (for azure-devops, the org/project and process template, pre-filling the state mapping; for gitea, the `tea` login profile), the PR target branch, the harnesses you use (`claude-code`, `codex`, `opencode`, `vibe`; default the first three), asks whether to install the [show-me](#reviewing-specs-and-plans-with-show-me) skill (default yes; runs `npx skills add`), then writes `.adw/project.json`. If `.devcontainer/devcontainer.json` exists and installs an adw harness Feature, it adds the Features of the selected harnesses and removes those of the others. It prints the [tooling](#tooling) for you to install, and points you to create `AGENTS.md` with your coding agent's native `/init`. Falls back to a template scaffold when stdin is not a TTY. Never overwrites without confirmation. |
| `e2e` | `adw e2e <base-commit\|.> <ticket> [harness]`: replay the `adw` skill on one of your tickets in a throwaway clone and score the result. See [E2E on your project](#e2e-on-your-project). |

All commands accept `--root <dir>` to target a project root other than the current directory.

## Customizing the skill

`.adw/project.json` and per-unit `tokens` cover most tuning. To change the instructions of the shipped
skill, add a committed **`.adw/custom/`** directory that mirrors the source layout
(`.adw/custom/skills/<name>/`). Two knobs:

| File | Effect |
|---|---|
| `.adw/custom/skills/adw/append.md` | **Appended** to the package body. The safe default — upstream improvements keep flowing on update. |
| `.adw/custom/skills/adw/body.md` | **Full override** — replaces the package body. You then own that body (it no longer tracks upstream). |

Both files support the same `{{tokens}}` as package bodies (`{{project.name}}`, `{{repo.slug}}`, …);
an unresolved token fails the generator with a clear error. Example:

```md
<!-- .adw/custom/skills/adw/append.md -->
## House rules
Always run `npm run lint` before finishing the branch.
```

Then `generate` and commit. `.adw/custom/` files are **inputs** to generation, so `check` still
passes and still catches hand-edits to the generated files.

## The `adw` workflow

Run `/adw [ticket-id]` (Codex: `$adw`). The skill adds only what superpowers doesn't know
about — the ticket and its comments — and otherwise follows the superpowers skills as written:

1. **Start** — record the start time, read `AGENTS.md`; with a ticket, read it and move it to
   `in-progress`. Without one, it asks whether to **create a ticket**; if you say yes, it creates one
   once brainstorming has settled the scope and uses it for the rest of the run. A ticket already
   `in-progress` **resumes** where the earlier run stopped: straight to planning if the ticket has an
   approved spec and its spec file is in the ticket's branch or worktree, to the next unfinished plan
   task if a plan exists (offering a partial cost summary for the interrupted session), otherwise
   back into brainstorming with the ticket as context.
2. **Brainstorming** — the full requirements interview with you. A ticket (often an upstream ticket
   with too little detail to implement from) is only background context; it never replaces the
   interview. For changes with user-visible behavior it also asks whether the agent should test
   end to end or you prefer to test manually. Superpowers sizes the work: a quick task goes ahead,
   a small change is agreed in chat, a larger one gets a written spec in `docs/superpowers/specs/`.
   Once the scope is agreed, the ticket must say what gets built, posted as an **Approved Spec**
   comment: for a written spec a condensed view of the final version (a few sentences on what gets
   built and what does not, plus show-me's views where they help), so people can read what was
   agreed without the full file; otherwise the agreements from the conversation. Nothing is posted
   if the ticket already said everything. Spec and plan files are local working files: their paths
   never go onto the ticket, and the plan never does. Before the design is settled it reads your
   ADRs for the area, and with the scope it settles whether the change makes an
   [architecture decision](#architecture-decisions-adrs) or changes the
   [architecture diagrams](#architecture-diagrams).
3. **The rest of the superpowers workflow** — whatever superpowers chains from brainstorming
   (today: worktree, plan, implementation with TDD and review, finishing the branch). The `adw` skill
   does not restate that chain; it only hooks in at events (scope agreed, branch created,
   integration offered or the workflow finished), so superpowers releases need no changes here.
   If you chose agent testing, an [end-to-end check](#end-to-end-testing) runs before integrating.
   Instead of superpowers' merge/PR/keep menu, the run always ends with a **draft PR**
   (Gitea: a `WIP:` title), so a human reviews and tests before publishing it. Before that it asks
   whether to discard the plan (default yes); if so, the plan file is deleted, and the answer is
   recorded in the PR's `.adw/project.json` (`agentDev.discardPlan`): once merged, later runs don't ask.
4. **Close-out** — with a ticket, post an **Implementation Summary** comment (approach,
   consequences, possible side effects, what to watch when testing, the ADRs the change adds or
   supersedes) and a **Cost Summary** comment,
   then move the ticket to `review`. Without a ticket, both are printed instead.

Names derive from the ticket's number and a short version of its title: branch
`<number>_<short_title_slug>` (e.g. `42_user_login_form`), PR title `<number>: <short title>` (e.g.
`42: User login form`). Without a ticket, both drop the number.

Ticket states are just `new → in-progress → review`; acceptance and closing stay with the human.
Nothing beyond the agreed scope and those two comments is written to the ticket.

### Reviewing specs and plans with show-me

Superpowers' specs and plans are thorough, which makes them long. When one is handed to you for
review, the `adw` skill leads with a compact view of its design from HumanLayer's
[show-me](https://github.com/humanlayer/skills) skill — pseudocode, call and file trees, `diff`-shaped
changes, Mermaid diagrams — so you can judge the approach before reading the file. The file stays
the record. show-me is user-invoked only (`/show-me` works any time); the `adw` skill reads it at those
two moments, and once more for the condensed view of the approved spec it posts on the ticket.
`init` and `upgrade` install it into the project at the commit the adw version pins; `generate` and
`check` print a note (exit code unchanged) when it is missing or outdated. Opt out
with `"skills": { "show-me": false }` in `.adw/project.json`.

### Using Mistral Vibe

Mistral Vibe is opt-in: add `"vibe"` to `harnesses` in `.adw/project.json` and run `generate`. A project
without `harnesses` keeps Claude Code, Codex and OpenCode. Vibe reads the skills from `.agents/skills/`,
the same files Codex reads, so selecting both does not show a skill twice.

- **In the Dev Container**, `init` adds the `mistral-vibe` Feature: it installs Vibe, registers the Serena, Playwright and
  Context7 servers, links superpowers into `~/.vibe/plugins/` and trusts `/workspace`, so Vibe loads the project's skills
  and `AGENTS.md` without asking. Log in once with `./adw.sh vibe --setup` (a Mistral API key or the Mistral browser
  sign-in); `~/.vibe` stays in the state volume. The Feature turns Vibe's telemetry and update checks off. Mistral
  connectors from your Mistral account (Gmail, Slack, GitHub, …) stay at Vibe's default, on; to turn them off set
  `VIBE_ENABLE_CONNECTORS=false`, e.g. in `remoteEnv` of `devcontainer.json`.
  In a project that already has a `devcontainer.json` with adw's harness Features, run `init` and add `vibe` to the harnesses: it adds the Feature.
  A `devcontainer.json` without them is left alone: add `"ghcr.io/marxxxx/ai-dev-workflow/mistral-vibe:<v>": {}` to its `features` yourself.
- **On the host**, trust the project folder when Vibe asks, and install superpowers yourself:
  `git clone https://github.com/obra/superpowers ~/.vibe/plugins/superpowers`.
- **Cost summaries do not count Vibe sessions**: ccusage cannot read them, and the comment says so.

### End-to-end testing

Superpowers itself never starts your app: its verification is satisfied by passing tests. So
The `adw` skill adds one decision and one step. During brainstorming, for a change with user-visible
behavior (UI, user flows), it asks whether **you want the agent to test it end to end** or **you
prefer to test it manually**, and records the answer in the agreed scope. If you chose the agent, it starts
the app, exercises the changed flows in a browser via Playwright, captures evidence, and shuts the
app down before opening the draft PR. The **Implementation Summary** always states the outcome:
tested by the agent (with what was checked), left to manual testing at your request, or not tested
and why. A missing setup, missing browser tooling, or a failed startup never blocks the PR; it is
reported there instead.

The workflow ships no start/stop scripts, because starting the app differs per stack and per OS.
Describe it in prose in an **End-to-end testing** section of your `AGENTS.md`, and the agent turns
that into commands for the OS it runs on. Cover:

- the backing services to start (database, cache, broker) and any migrate/seed steps;
- how to start the app and how to tell it's reachable;
- the base URL and ports;
- the **test-locator attribute** to select elements by (for example `data-testid`).

Without that section, the agent tells you during brainstorming if you ask it to test end to end.

### Architecture decisions (ADRs)

Specs and plans are working files; they do not keep the *why* of a decision for later readers. The
generated `adr` skill (`/adr`, Codex: `$adr`) writes an architecture decision record instead, and
The `adw` skill uses it at three events:

- **Approaches compared** — it reads the ADRs for the area; an approach that contradicts an
  accepted ADR is named as superseding it.
- **Scope agreed** — it settles with you whether the change makes an architecture decision (one your
  ADR guidance lists, or one expensive to reverse: a new dependency, module boundaries, storage, a
  public API, a security default). If so, it records the ADR on the branch once the implementation is
  verified, and the PR review accepts it. The Implementation Summary names the ADRs.
- **Close-out** — an earlier, unrecorded decision the work relied on is named as a backfill
  candidate.

The skill follows your project's convention (found through `AGENTS.md` and your ADR folder: location,
numbering, template, index); without one it asks before introducing `docs/adr/`. Accepted ADRs are
never rewritten, only superseded. For past decisions it has a **backfill** mode: every reason ends
with its source (commit, PR, ticket, document) or is marked `(inferred — confirm)`, and inferred
reasons and unknown fields go under *Open* for reviewers, so a guess never becomes the
team's history. Point `AGENTS.md` at your ADR folder so agents find it.

### Architecture diagrams

The generated `architecture` skill (`/architecture <mode>`, Codex: `$architecture <mode>`) keeps
Mermaid diagrams in the views of the [C4 model](https://c4model.com). `docs/architecture/README.md`
introduces them and links each one; the diagrams themselves all live in `docs/architecture/diagrams/`:

- `context.md` — **system context**: your system, its users and the external systems it uses.
- `containers.md` — **containers**: the separately running parts (a single-page app, an API, a
  database, a job), with protocol and direction on every arrow.
- `deployment.md` — **deployment**: where each container runs (hosts, Docker, proxies, volumes) and
  how it is built and delivered.
- `<container>.md` — **components** of each container with its own code: its modules and their code
  dependencies, plus a table linking each module to its source. Dependencies that break your rules
  (a cycle, a feature reaching into another's internals) are drawn red.

The diagrams are the record; there is no other model behind them.

- **`init`** — creates them: it gathers evidence from compose files, Dockerfiles, k8s/Bicep, proxy
  configs, settings, connection strings, dependencies, module folders and namespaces, ADRs and git
  history, and writes draft views into `docs/architecture/` right away, linking the files so you can
  review them rendered (in your IDE's Markdown preview, for example). Then it interviews you one
  question at a time and updates the files after each answer, until you approve.
- **`update`** — after a change: redraws only what changed, with the same interview.
- **`check`** — reports drift (missing, stale, unconfirmed) without asking or writing anything; with
  no diagrams yet, it suggests `init`.

Every node and edge carries its source in a `%% source:` comment (a file, your answer with its date,
an ADR); what nobody confirmed is marked `inferred — confirm`. A diagram aims for about 15 nodes:
larger views are grouped first, larger containers into clusters with their own child diagrams. For a
large system it proposes a larger diagram or child diagrams you open from the coarser diagram's node. The `adw` skill asks with the scope
whether the change touches the architecture; if it does, or if it records an ADR, it runs `update`,
or `init` when `docs/architecture/README.md` does not exist yet.

### Cost summary

One total per run — tokens and estimated USD — from a single `ccusage@20 session --json` report,
which covers every harness in one JSON shape. It counts the sessions active in the run's **time
window**, which includes Codex/OpenCode subagent sessions with no bookkeeping during the run. The
report has no project field, so on a shared host other sessions active in that window are counted
too; the comment lists every counted session. In the container runtime the home volume is per
project, so the count is project-scoped there. ccusage's JSON is not a stable API, which is why the
major version is pinned; models ccusage cannot price are named instead of shown as $0. If a run
fails, is abandoned, or is interrupted, the `adw` skill offers a **partial** cost summary so failed
attempts still count; a ticket can therefore carry several cost comments, which together are its
cost. Cost reporting never blocks the close-out. The procedure lives in the generated
`.agents/includes/cost.md`.

## In a Node project

Add it as a dev dependency with an exact version, and wire up scripts:

```jsonc
"devDependencies": {
  "@strobl_dev/adw": "0.25.0"
},
"scripts": {
  "agents:generate": "adw generate",
  "agents:upgrade":  "adw upgrade",
  "agents:check":    "adw check"
}
```

## Updating

```bash
npx @strobl_dev/adw@<new-version> upgrade --dry-run   # list what would change
npx @strobl_dev/adw@<new-version> upgrade             # or bump the pinned version, then `upgrade`
```

`upgrade` cleans up what older versions left behind, generates, and brings the pinned third-party
skills (show-me) to this version's commit. Review the diff in `.claude/`/`.codex/`/`.agents/` and
commit. `generate` never touches `.adw/project.json`; `upgrade` only removes keys that are obsolete
and records the `skills` opt-in. Run
`check` in CI to catch a stale or mismatched version. Every generated file carries a
`DO NOT EDIT — generated from @strobl_dev/adw@<version>` banner.

**`adw e2e` first-run setup.** The first `adw e2e` run after this update starts a new baseline (`e2e.language`
changes the config hash); no `upgrade` step is needed.

**Upgrading to v0.49.** Rider and other JetBrains IDEs can open the Dev Container, and `./adw.sh`, VS Code and the IDE now share one clone of the project, the logins and the caches. **Push your container work first** (`git push host <branch>` in the container, `git fetch adw` on the host), then run `upgrade`. The next `./adw.sh` starts on new volumes: it clones `/workspace` from your committed state, and you log in once more. Agent sessions and settings and, with docker-in-docker, images and databases stay in the old volumes too. Teammates should push their container work before they pull this change. `upgrade` prints how to remove the old volumes; that deletes what is in them for good. With docker-in-docker, do not run the container of a JetBrains IDE at the same time as the one of `./adw.sh` or VS Code: two Docker daemons on one volume can corrupt it. A second checkout of the same project now shares its volumes; [how to separate them, and how to run parallel sessions](agent-src/container/README.md#several-tools-checkouts-and-sessions).

**Upgrading to v0.48.** The `agent-dev` skill is now called `adw`: run `/adw [ticket-id]` (Codex: `$adw`). `upgrade` removes the old skill and moves `.adw/custom/skills/agent-dev/` to `.adw/custom/skills/adw/`; if both exist, it keeps both and tells you to merge them. The `agentDev` key in `.adw/project.json` keeps its name.

**Upgrading to v0.47.** `.adw/project.json` gets a `harnesses` list, and adw writes files only for the harnesses in it. `upgrade` records all three (`"harnesses": ["claude-code", "codex", "opencode"]`). To use fewer, remove the others from the list and run `generate`: it deletes their generated files. show-me is installed only for the harnesses you keep. `generate` warns when `.devcontainer/devcontainer.json` installs the Feature of a harness you dropped, or lacks one you kept; adw never edits that file, so remove or add the Feature yourself. Mistral Vibe is a new, opt-in harness: `upgrade` does not add it. To use it, add `"vibe"` to `harnesses`, run `generate`, then `upgrade` to install show-me for it (see [Using Mistral Vibe](#using-mistral-vibe)). With the `azure-devops` backend, `git fetch` from a `dev.azure.com` remote now works in a VS Code terminal of the container on a Windows host; `upgrade` does it.

**Upgrading to v0.46.** The project now lives in a Docker volume inside the container instead of a bind mount of your folder, which is much faster on Windows and macOS. `upgrade` switches your project (and git-ignores `.adw/outbox`). Commit your host work first: the next `./adw.sh` recreates the container and clones `/workspace` from your committed state. Uncommitted changes and git-ignored files are not carried in. Your work reaches the host with `git push host <branch>` in the container and `git fetch adw` on the host (`.adw/README.md` explains it). `./adw.sh` now needs a `.git` in the project root. The per-`node_modules` volumes are no longer used; remove the old ones with `docker volume rm $(docker volume ls -q --filter name=adw-nm-)`.

**Upgrading to v0.45.** The container moves from Docker Compose to a Dev Container; `upgrade` does it, including logins, and lists anything it could not move. Claude Code now loads the project's `.mcp.json` natively, with its usual approval prompt. `./adw.sh` / `.\adw.ps1` now need Node.js 24 or later on the host. When `upgrade` moves the pins, the next `./adw.sh` recreates the container; logins and caches are kept. `./adw.sh rebuild` now also updates the container to the newest versions and recreates it only when something moved (`./adw.sh rebuild --force` recreates it anyway); set `"container": { "updates": "pinned" }` in `.adw/project.json` to keep fixed ones.

**Upgrading to v0.44.1.** `architecture` gives a boundary and a node different ids, so diagrams whose
cluster is named after one of its modules render again. `upgrade` does it.

**Upgrading to v0.44.0.** Discarding the plan before the PR now deletes the plan file instead of only
keeping it out of the PR, and `agent-dev` records a yes in `.adw/project.json`
(`"agentDev": { "discardPlan": true }`), committed with that PR; once it is merged, later runs don't ask.
Remove the key to be asked again. Generated files now carry a one-line banner naming the adw version.
`upgrade` does it.

**Upgrading to v0.43.0.** A third generated skill, `architecture`, keeps C4 diagrams (system context,
containers, deployment, components) of your project in `docs/architecture/` (see [Architecture diagrams](#architecture-diagrams)).
Run `/architecture init` once (Codex: `$architecture init`), or let `agent-dev` create them with the
next change that makes an architecture decision or changes the architecture; it now also asks about
that when the scope is agreed. `upgrade` does the rest.

**Upgrading to v0.42.1.** The implementation summary and the PR description `agent-dev` writes list
each point as its own bullet under its heading. `upgrade` does it.

**Upgrading to v0.42.0.** A second generated skill, `adr`, lands next to `agent-dev`
(`.claude/skills/adr/`, `.agents/skills/adr/`, `.opencode/skills/adr/`), and `agent-dev` asks about
architecture decisions (see [Architecture decisions](#architecture-decisions-adrs)). Add your ADR
folder to `AGENTS.md`; `upgrade` does the rest.

**Upgrading to v0.41.0.** `agent-dev` no longer creates git worktrees: it works on the ticket's
branch in your current checkout, so you can see and check out the work from the host before it is
pushed. `upgrade` does it. Remove leftover worktrees with `git worktree list` and `git worktree remove`.

The `Approved Spec` ticket comment is now short: 3–5 sentences on what gets built and what does not,
plus the text views show-me produced, never the spec's file path. When a run resumes with an approved
spec but no plan, `agent-dev` asks whether to discard a plan left from an earlier run. `upgrade` does it.

**Upgrading to v0.40.3.** The show-me skill is now installed as a copy in `.claude/skills/show-me/`
instead of a link. A link created on Windows pointed to a host path, so Claude Code in the dev
container could not load the skill. `upgrade` replaces an existing link.

**Upgrading to v0.40.2.** Projects whose `.adw/compose.yml` builds its own image (`build:`) no
longer get a failing pull on every start: `adw.sh` / `adw.ps1` rebuild that image on the newest base
image. The launchers are project-owned, so `upgrade` does not change them; `upgrade`, `generate` and
`check` print a note until you replace them: delete `adw.sh` and `adw.ps1`, run `init`, keep
`.adw/project.json` and set up the dev container. `init` writes only the missing launchers.

**Upgrading to v0.40.0.** adw's files move into `.adw/` (`ai-project.json` → `.adw/project.json`, `compose.ai-dev*.yml` → `.adw/compose*.yml`, `AI-DEV.md` → `.adw/README.md`, `.env.ai-dev` → `.adw/.env`, `agent-custom/` → `.adw/custom/`), and the launchers are now `adw.sh` / `adw.ps1`. `upgrade` does the move and lists every file. Teammates move their own `.env.ai-dev` to `.adw/.env` or run `upgrade`. The container needs an image built for v0.40.0 or later: `./adw.sh` pulls the newest one, and a pinned `AGENT_IMAGE` in `.adw/.env` must be moved to such a tag.

**Upgrading to v0.31.0.** `ai-dev.sh` / `ai-dev.ps1` now pull the newest build of the container
image (`AGENT_IMAGE` from `.env.ai-dev`, or the default) before each start; offline they warn and
start the local image. The launchers are project-owned and `upgrade` does not change them;
`upgrade`, `generate` and `check` print a note until you delete them and run `init` again (keep
`ai-project.json`, set up the container), which writes only the missing launchers.

**Upgrading to v0.30.0.** `agent-dev` now names the superpowers skills by bare id (`brainstorming`, not
`superpowers:brainstorming`), which OpenCode 2 needs; `upgrade` regenerates it.

**Upgrading to v0.29.1.** The `compose.ai-dev.yml` that `init` wrote lacked the `KILL` capability,
so the container's init process (tini) could not forward signals to the agent and stopped the
container with `Unexpected error when forwarding signal: 'Operation not permitted'` (for example
on a terminal resize). The file is project-owned and `upgrade` does not change it; `upgrade`,
`generate` and `check` print a note until you add `- KILL` under `cap_add` of the `ai-dev-workflow`
service.

**Upgrading to v0.29.0.** adw now installs the show-me skill. Run `upgrade` instead of
`generate`: it records `"skills": { "show-me": true }` in `ai-project.json` and installs the skill
with `npx skills` (needs network access to npm and GitHub). To decline, set `"show-me": false` first. Until it is
installed, `generate` and `check` print a note, and `agent-dev` mentions it once per review.

**Upgrading to v0.25.0.** New `upgrade` command: it cleans up after the pre-v0.23 workflow (see
v0.23.0 below). `init` no longer asks for the project slug, Serena project name, description or
default branch, and `{{project.slug}}`, `{{project.serena}}`, `{{project.description}}` and
`{{repo.defaultBranch}}` are no longer tokens. `upgrade` removes those keys from `ai-project.json`;
`generate` ignores them. The generated output is unchanged unless an `agent-custom/` file used one of
these tokens.

**Upgrading to v0.24.0.** The package moved to the npm registry as `@strobl_dev/adw`; replace
`github:marxxxx/ai-dev-workflow#vX.Y.Z` with `@strobl_dev/adw@X.Y.Z` in scripts, CI and
`devDependencies`. The generated output is unchanged. The bin is now `adw`; `ai-dev-workflow` still
works as an alias.

**Upgrading to v0.23.0.** The custom multi-agent workflow is replaced by the single `agent-dev`
skill. `dev-cycle`, `product-architect`, the `developer` / `code-reviewer` / `qa-engineer` agents,
the developer journal/handoff, and the e2e include are gone; ticket states shrink to
`new → in-progress → review`. **superpowers is now required.** `generate` does not delete files it no
longer produces; run `upgrade` instead, which removes them and then generates:

```bash
npx @strobl_dev/adw@0.49.0 upgrade --dry-run   # list what would change
npx @strobl_dev/adw@0.49.0 upgrade
```

It deletes these files, but only where they still carry the generator's `DO NOT EDIT` banner (a
hand-written file with the same name is kept and reported), plus the unit directories left empty:

```
.claude/agents/{developer,code-reviewer,qa-engineer}.md
.codex/agents/{developer,code-reviewer,qa-engineer}.toml
.opencode/agents/{developer,code-reviewer,qa-engineer}.md
.claude/skills/{dev-cycle,product-architect}/SKILL.md
.agents/skills/{dev-cycle,product-architect}/{SKILL.md,agents/openai.yaml}
.opencode/skills/{dev-cycle,product-architect}/SKILL.md
.agents/includes/{handoff,e2e-runtime}.md
```

It also removes the keys nothing reads anymore from `ai-project.json`: `git.branchPattern` (branch
and PR names now derive from the ticket), `ticketing.azureDevOps.stateMapping.{test,failed,acceptance-test}`,
`project.{slug,serenaProject,description}`, `repository.defaultBranch`, and the older `ticketing.itemNoun`,
`e2e.{up,down,readinessTimeout,logsDir}`, `app` and `handoff` blocks (the rest of `e2e` is
[`adw e2e`](#e2e-on-your-project)'s settings and stays). If a project's `tokens` or `agent-custom/` files used
`{{project.slug}}`, `{{project.serena}}`, `{{project.description}}` or `{{repo.defaultBranch}}`,
generation now fails on that token; replace it, or define it under `tokens` in `ai-project.json`.

`agent-custom/` files for the removed units and the `scripts/e2e-up` / `scripts/e2e-down` scaffolded
by early versions are project-owned: `upgrade` reports them but leaves them in place. Move anything
you still need to `agent-custom/skills/agent-dev/append.md`. Tickets left in retired states
(`test`, `failed`, `acceptance-test`) need a manual move.

**Upgrading to v0.20.0.** The generator now requires **Node >= 24** (previously `>=18`). Upgrade Node
on dev boxes and CI runners before bumping the pinned tag — older runtimes are unsupported and only get
an engine warning, not a clear error.

## E2E on your project

`adw e2e` replays the `adw` workflow on one of your real tickets, at a fixed commit, and scores
the outcome. Compare runs after you change `.adw/custom/`, `AGENTS.md`, the model or the adw version.

```bash
npx @strobl_dev/adw e2e <base-commit|.> <ticket> [claude-code|codex|opencode|vibe] [--repetitions n] [--model m] \
  [--ticket-file <file>] [--baseline <runDir>] [--no-input] [--answers <file>] [--reconfigure]
```

The ticket is read once from your real backend and never written: `gh issue view`, `tea api`,
`az boards work-item show` (the host needs `az` with the `azure-devops` extension, logged in or with
`AZURE_DEVOPS_EXT_PAT` set), or the file backend. `--ticket-file <file>` is the manual fallback: a
Markdown file whose first line is `# <title>`, followed by the body. `--baseline <runDir>` compares
with that run (`.adw/e2e/<ticket>/runs/<ts>/<harness>`) instead of the newest earlier one.

Every run happens in a throwaway clone at `<base-commit>` on the `file` ticketing backend, with its
remote pointing at a local bare repo, so nothing reaches your tracker or your real remote. Opening the draft PR
(`gh`, `tea` or `az`) is recorded and answered with a placeholder link, never sent to your git host. Its containers publish no host
ports, so a run does not clash with your own `./adw.sh`. The first run asks you the spec questions and
confirms drafted acceptance criteria; later runs replay your stored answers. When the agent only reports progress
and asks nothing, the run tells it to carry on (counted as `nudged`) instead of asking you.

Prerequisites: Docker, Node.js 24 or later on the host, and a git repo. On the first run `adw e2e` asks for the rest
and writes it:

- `.adw/project.json`, if there is none: it offers the `init` interview first;
- the container files, if `init` did not write them. The run builds the image of `.devcontainer/devcontainer.json`
  and a thin layer on it with `acpx` and the ACP adapters (about 480 MB, cached until the image or the pins change;
  older layers are removed; the build uses your proxy variables and `AGENT_CA_DIR`);
- the `e2e` block of `.adw/project.json`: the agent's harness and model, the judge model, `testCommand`, provider
  variables and the language, shown before it is written;
- values that `e2e.env` names but nothing sets (secrets are read without echo). They can be saved to `.adw/.env`
  next to the project, which the containers read;
- the ticket, when your backend cannot be read from the host: it is fetched in your dev container, then by opening
  `$EDITOR` (both interactive only). `--ticket-file` skips this;
- the logins, see below;
- an `AGENTS.md` section "End-to-end testing" saying how to start and exercise the app, for the app-level check.
  If it is missing you can have the answerer role's harness and model draft it from your committed files ([d]raft),
  answer four questions ([a]sk) or [s]kip it; it is appended only after you confirm. `e2e.testCommand` optionally
  runs your own tests too.

`--no-input` asks nothing, on a terminal too, and fails on what is missing; without a terminal nothing is asked
either. `--answers <file>` answers the questions from a JSON file nested by the dotted question keys, e.g.
`{"setup":{"writeE2e":"y"},"e2e":{"agent":{"harness":"codex"}}}`; every yes/no question it leaves out counts as
"no", so nothing is written without an explicit answer. `--reconfigure` asks the `e2e` questions again, with the
stored values as defaults. `.adw/e2e/local.json` (git-ignored) keeps this machine's choices: the login copies from your dev
container and a skipped `AGENTS.md` section are not asked again; delete it to be asked again.
When the base commit predates the `AGENTS.md` section, the run overlays the current one onto the clone.

`.` as the base commit runs on your working tree: uncommitted changes and untracked files on top of `HEAD`, without
committing anything (git-ignored files such as `.adw/.env` stay out; `.adw/e2e/` stays as committed). Use it to try a
change, e.g. to `AGENTS.md`, before you commit it: `adw e2e . 1 codex`. The run is compared with the newest run on
the committed `HEAD`, and is itself never picked as a baseline; its report says `+ working tree`.

Logins: the run's containers share no state with your dev container (the one `./adw.sh` starts). Each gets a login
staged from the host or copied out of your dev container for this run; the copy is offered only when that container
exists. A trial may refresh a copied login; then log in again with `./adw.sh`.
- Codex: `~/.codex/auth.json` on the host, or `OPENAI_API_KEY`. If you only logged in through `./adw.sh`, the
  setup offers to copy the login from your dev container.
- OpenCode: `~/.config/adw/opencode-credentials.json`, an `opencode auth export` file, or provider variables in `e2e.env`.
  The containers import it with `opencode auth import`. If the file is missing, the setup offers to export the login of
  your dev container (after `./adw.sh opencode auth login`); without a login the run prints the host command.
- Mistral Vibe: `MISTRAL_API_KEY` in `e2e.env`, or the key in `~/.vibe/.env` of your dev container (after
  `./adw.sh vibe --setup`); a browser sign-in is not carried into the run.
- Claude Code: a long-lived token, never copied from your dev container. Run `claude setup-token` on the host and export
  `CLAUDE_CODE_OAUTH_TOKEN`, or let the setup run it in your dev container (it asks you to paste the token without echo
  and offers to save it to `.adw/.env`). For
  Bedrock or Vertex set `CLAUDE_CODE_USE_BEDROCK` / `CLAUDE_CODE_USE_VERTEX` and that provider's variables in `e2e.env`.

Each of the four LLM roles (agent, answerer, verifier, review) has its own harness and model, so a
project can stay inside the providers it may use. In `.adw/project.json`:

```json
"e2e": {
  "agent":    { "harness": "codex",       "model": "gpt-6.1-sol" },
  "answerer": { "harness": "opencode",    "model": "azure/gpt-6.1-mini" },
  "verifier": { "harness": "opencode",    "model": "azure/gpt-6.1", "timeoutSec": 900 },
  "review":   { "harness": "opencode",    "model": "azure/gpt-6.1" },
  "env": ["AZURE_API_KEY", "AZURE_RESOURCE_NAME"],
  "secretEnv": ["AZURE_API_KEY"],
  "language": "en"
}
```

A role without its own harness uses the agent's; a role without its own model uses that CLI's default
model. So one login is enough. Every role runs in your project's image, so its harness must be in `harnesses`.
Vibe runs only as the agent: with `vibe` as the agent, the other roles use the first
other selected harness (Claude Code, Codex, OpenCode in that order) with its default model, so a project that selects
only `vibe` needs a second harness in `harnesses` (and its Feature in `devcontainer.json`). Cost is not recorded for Vibe runs. `language` (`en` or `de`) is the language of the simulated user's answers; the
setup detects it from the ticket.
`env` lists variable names passed into the containers by name. Values of names in `e2e.secretEnv` are removed from transcripts and logs; other `e2e.env` values are kept as they are, so list every key or token there.

Under `.adw/e2e/<ticket>/`, commit `ticket.md`, `answers.json` and `acceptance.md`; `runs/` holds the
per-run records and reports and is git-ignored (the command writes `.adw/e2e/.gitignore`). A run is
compared with the newest earlier fully replayed run with the same base commit, ticket and harness.
Before the first trial, one short call per answerer and judge harness and model checks that the model exists and the
login works, so a misspelled model fails in seconds, not after the agent's trial. A run whose verifier or review fails
(other than the verifier being skipped) is aborted: it gets no compare verdict and is never a baseline.

Trade-offs: no calibration, one repetition by default, and your first-time answers shape the result, so
scores are less precise than the Harbor self-test. Variance between identical runs is large: compare
medians over several repetitions, never single runs. When a judge shares the agent's harness and model,
the report warns that it is self-judging.

## Run in a container

The workflow ships a **container runtime** with Claude Code, Codex, OpenCode, Mistral Vibe (opt-in Feature), Serena,
Playwright/Chromium, Context7, Azure DevOps MCP, Azure CLI (with the `azure-devops` extension),
Superpowers and ccusage.
Answer **yes** to *Set up the dev container?* during `init`: it writes `.devcontainer/devcontainer.json`
(the published base image and the Features for your harnesses, detected stack and ticketing backend), the launchers
`adw.sh` / `adw.ps1` (with `.adw/launch.mjs`) and `.adw/README.md` with the logins for your coding agents and
ticketing backend, then prints the exact next steps. It also asks whether to add the Docker daemon
(the `docker-in-docker` Feature, root-equivalent) and company root certificates (`AGENT_CA_DIR`, in the
git-ignored `.adw/.env`; a `.devcontainer/Dockerfile` then trusts them). `devcontainer.json` and the README are
project-owned; adw only ever moves its own version pins in them (`upgrade`, and `./adw.sh rebuild` in latest mode). Run the generator on
the host; the container does not install or run it. The launchers start the container with the pinned Dev
Container CLI (they need Node.js 24 or later on the host), and VS Code opens the same container with
*Dev Containers: Reopen in Container*.

`./adw.sh rebuild` moves the adw Features, the base image and the harness CLIs to their newest versions (harness
releases at least two days old, within the major version adw pins) and recreates the container when something moved.
Commit `devcontainer.json` and `devcontainer-lock.json` so your team follows; other launchers recreate their container
after pulling. `./adw.sh rebuild --force` recreates it anyway. To keep fixed versions, set
`"container": { "updates": "pinned" }` in `.adw/project.json`: versions then move only with `upgrade`, your own
Dependabot (`devcontainers` ecosystem, GitHub) or Renovate. `container.harnessMinAgeDays` (default 2, `0` takes the
newest at once) sets the wait. `./adw.sh refresh [--dry-run]` does the version move without the recreate.

```bash
./adw.sh claude --dangerously-skip-permissions   # PowerShell: .\adw.ps1 …
```

The container is composed from Dev Container Features, so a project takes only what it uses. Each of these
goes into the `features` of `.devcontainer/devcontainer.json`; `init` writes the version pins
(`ghcr.io/marxxxx/ai-dev-workflow/<id>:<version>`, shown here as `<v>`).

Claude Code only:

```json
"features": {
  "ghcr.io/marxxxx/ai-dev-workflow/toolstack:<v>": {},
  "ghcr.io/marxxxx/ai-dev-workflow/claude-code:<v>": {},
  "ghcr.io/marxxxx/ai-dev-workflow/superpowers:<v>": {}
}
```

All harnesses (Mistral Vibe only if selected) with the MCP servers:

```json
"features": {
  "ghcr.io/marxxxx/ai-dev-workflow/toolstack:<v>": {},
  "ghcr.io/marxxxx/ai-dev-workflow/claude-code:<v>": {},
  "ghcr.io/marxxxx/ai-dev-workflow/codex:<v>": {},
  "ghcr.io/marxxxx/ai-dev-workflow/opencode:<v>": {},
  "ghcr.io/marxxxx/ai-dev-workflow/mistral-vibe:<v>": {},
  "ghcr.io/marxxxx/ai-dev-workflow/superpowers:<v>": {},
  "ghcr.io/marxxxx/ai-dev-workflow/serena:<v>": {},
  "ghcr.io/marxxxx/ai-dev-workflow/playwright:<v>": {},
  "ghcr.io/marxxxx/ai-dev-workflow/context7:<v>": {}
}
```

Plain toolstack, no harness (for a project that only wants the tools and the state volume):

```json
"features": { "ghcr.io/marxxxx/ai-dev-workflow/toolstack:<v>": {} }
```

Stack and backend Features (`node-stack`, `dotnet-stack`, `github-cli`, `tea`, `azure-cli`, `docker-in-docker`)
add to any of these. The container assets live under `docker/` and `features/` and are **hand-maintained, not
generated**. See [`docker/README.md`](docker/README.md) for the run model, mounts, auth/persistence and how a
consuming project extends the base, and each Feature's README under `features/src/<id>/`.

To work on **this repository itself** in a container, use its own `./adw.sh` (it dogfoods the same
`.devcontainer/devcontainer.json`, without the generated `adw` skill):

```bash
./adw.sh claude --dangerously-skip-permissions
```

See [`docker/README.md`](docker/README.md) → *Working on this repo in a container*.

Behind a TLS-inspecting corporate proxy, set `AGENT_CA_DIR` and the proxy variables in the
project's git-ignored `.adw/.env`; the launchers copy the certificates into `.devcontainer/certs/`, which the
`.devcontainer/Dockerfile` that `init` writes trusts before the Features install (to switch certificates on
later, see the project's `.adw/README.md` section 4). A changed `.devcontainer/` recreates the container on
the next start. See
[`docker/README.md`](docker/README.md) → *Corporate TLS inspection*.

**End-to-end self-test.** `node e2e/run.mjs run` exercises the whole workflow in Claude Code, Codex,
OpenCode and Mistral Vibe and compares the result with the previous run — see `docs/adw-e2e/README.md`.

## License

Apache-2.0
