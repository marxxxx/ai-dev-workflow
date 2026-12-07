# `architecture` skill: agent-maintained architecture diagrams — design

Issue: #130

## Intent

Every adw project gets current architecture documentation without anyone drawing it: the agent reads
what the code shows and asks the user only what the code cannot show (protocol, direction, purpose
of an external system). The workflow lives in the repo, so the setup documents itself; this
strengthens adw's reproducibility argument over platform hubs, which must be documented by hand.

## Goals

- A new generated skill `architecture`, rendered for Claude Code, Codex and OpenCode like `adr`.
- Two layers of Mermaid diagrams in `docs/architecture/`:
  1. **Deployment**: deployments as groups, external interfaces (services, databases, queues, APIs)
     with protocol and direction as edge labels.
  2. **Components**: the main modules of one deployment and their internal dependencies.
- Three modes: `init`, `update`, `check`.
- `agent-dev` keeps the diagrams current when a change touches the architecture.

## Non-goals

- No deterministic renderer, no `gen-arch.mjs`, no CI gate (user decision: fully agentic).
- No manifest file (`manifest.json`) and no section in `.adw/project.json` (user decision: the
  diagrams are the record).
- No class- or file-level diagrams; no diagram tooling, images or Mermaid CLI.

## Anti-goals

- A diagram that states as fact what nobody confirmed: every non-obvious fact is traceable.
- `agent-dev` runs that bring up architecture docs when the change does no architecture work.
- A bloated `agent-dev`: the hook is a few lines; the procedure lives in the `architecture` skill,
  which is read only when invoked.

## Approaches

- **A. Deterministic renderer** (`adw arch render|check`) from a JSON manifest, agent only scans and
  interviews. Real CI drift check; costs a `lib/*.mjs` plus tests and two files that must agree.
  Not chosen.
- **B. Fully agentic, with the user's input** — the agent scans, interviews and writes the diagrams
  directly. Less code, `check` is a read-only drift review instead of a CI gate. **Chosen by the
  user.**
- Within B, **manifest kept** (`docs/arch/manifest.json` as the record, diagrams derived from it)
  vs **dropped** (diagrams are the record, sources in Mermaid comments). **Dropped, chosen by the
  user**: one artifact, nothing to keep in sync.

## Decided

- Skill name `architecture`; folder `docs/architecture/` (user: aligns with the `adr` skill and
  `docs/adr/`).
- Fully agentic; no manifest; `check` is read-only and asks nothing.
- `init` and `update` interview the user until they approve the diagrams, with no question limit.
- `init` is the initial creation, built like the `adr` backfill (evidence, sources, `inferred —
  confirm`).
- Whether a change affects the diagrams is settled with the user when the scope is agreed.
- Architecture work in a project without `docs/architecture/` (an ADR, or an architecture change)
  runs `init`, which creates it.
- A .NET namespace counts as a module.

## Design

### Files in a consuming project

- `docs/architecture/README.md` — short intro, the deployment diagram, and an index linking each
  component diagram.
- `docs/architecture/<deployment-id>.md` — one per deployment that has its own code (a frontend, a
  backend). Infrastructure deployments without project code (a reverse proxy, a collector) appear only
  in the deployment diagram.
- Diagrams are fenced ` ```mermaid ` blocks so GitHub/Gitea/Azure DevOps render them inline.
- Under each component diagram, a table `Module | Path | Responsibility` with relative links to the
  source folders. This replaces the issue's Mermaid `click` links, which hosted renderers may not
  honor; a table link always works.
- **Sources** as Mermaid comments right above the node or edge they back:
  `%% source: docker-compose.yml`, `%% source: user 2026-12-05`, `%% source: ADR-0001`. A fact the
  code shows directly may cite the file; a fact only the user gave cites the user and the date. This
  is the ADR link of the issue: edges or nodes that exist because of a decision cite the ADR. A fact
  the agent inferred and nobody confirmed (the user did not know, or `update` ran out of questions)
  goes in with `%% source: inferred — confirm`, like the `adr` skill's backfill; a node or edge with
  no source line counts as unconfirmed too. *(Builder's call, settled by the designer.)*
- Files carry no `DO NOT EDIT` banner: they are project-owned documentation that the agent
  maintains, never rendered by the generator. A human may edit them; `update` keeps those edits
  unless the code contradicts them, and then asks.

### What a module is

A module is a unit the project itself groups code by: a feature folder, a package, a project in a
solution, a .NET namespace (user decision), a workspace member. Files are never nodes. A deployment whose code has no such grouping
(a handful of files in one folder, or only framework-scaffolded folders) gets no component file; the
deployment diagram is enough. A change "touches a module boundary" when it adds, removes, splits or
merges a module, or adds or removes a dependency between modules as drawn. *(Designer's call.)*

### Node limit

About 15 nodes per diagram, as a recommendation for grouping, not a hard limit (`check` does not
report it). A deployment with more modules is grouped into named clusters (by
folder structure or the project's own grouping, e.g. ADR or `AGENTS.md`); the component diagram then
shows clusters as nodes, and each cluster gets a child diagram linked from its node: a section of the
same deployment file, or its own file when the container is large. Where grouping would hide what
matters in a large system, the agent proposes a larger diagram or child diagrams that drill into a
coarse node (Mermaid `click … href` plus a Markdown link, since many viewers disable clicks). The
agent proposes the clustering during `init` and the user confirms it.

### Modes

The skill is invoked as `/architecture <mode>` / `$architecture <mode>`; without a mode it picks
`init` if `docs/architecture/README.md` is missing, otherwise `update`.

- **`init`** — the initial creation for a project that has diagrams of nothing yet, built like the
  `adr` skill's backfill: what exists is usually findable, why and how it talks to the outside often
  is not, so every fact is traceable.
  1. Gather evidence: `docker-compose*.yml`/`compose*.yml`, `Dockerfile`s, k8s manifests,
     Bicep/Terraform, nginx/traefik config, `appsettings*.json`, `.env*.example`, connection-string
     patterns (`mongodb+srv://`, `amqp://`, `postgres://`, `https://api.…`), infrastructure
     dependencies in package manifests (database drivers, queue clients, SDKs of external
     services), module folders; `AGENTS.md`, existing architecture docs and the ADRs for the
     project's own terms; `git log` / `git log -S`, pull requests and tickets where the code leaves
     a question open. If an earlier architecture document exists (a wiki page, an old diagram), tell
     the user before writing a new one.
  2. Draft the diagrams with a source on every node and edge; what the agent inferred is marked
     `inferred — confirm`.
  3. Interview the user, one question at a time, each with the agent's proposed answer to confirm or
     correct: what an external system is for, protocol and direction where the evidence is
     ambiguous, which deployments are real (dev-only compose services are not), the module
     clustering, every `inferred — confirm`. **No question limit**: the interview goes on until the
     user approves the diagrams (user decision). Answers replace the marker with
     `user <date>`; what the user leaves open keeps it.
  4. The draft is written into the files before the first question and updated after each answer,
     so the user reviews rendered diagrams (IDE Markdown preview), not Mermaid text in the chat; the
     agent links the files it wrote. Approval makes them final; stopping without approval asks
     whether to keep the drafts or restore the files.
- **`update`** — read the existing diagrams and their sources, compare with the current code (for a
  change: the branch diff first, then whatever it touches), draft the changed parts with sources
  like in `init`, and interview the user the same way, until they approve. Rewrite only the parts
  that changed.
- **`check`** — read-only, no questions: compare diagrams and code and report drift as a list
  (missing: in the code, not drawn; stale: drawn, no longer in the code; unconfirmed: `inferred —
  confirm` or no source), or "no drift". Never writes files.

### `agent-dev` hook

Two lines in `agent-dev`'s section 2 (user decision: settled with the user when the scope is
agreed):

- **Scope agreed: architecture decision?** — the existing question gains a second part: does the
  agreed design add, remove or change a deployment, an external interface, or a module boundary?
  The agent proposes yes or no with a one-line reason, the user confirms, and the answer is recorded
  in the agreed scope next to the ADR answer.
- **Implementation verified, before integrating** — if the agreed scope records an ADR or says the
  architecture changes, the architecture is documented with the `architecture` skill (after the ADR,
  so the diagram can cite it), and the result is committed on the branch:
  - `docs/architecture/README.md` exists: `update`.
  - it does not exist: `init` (user decision: architecture work creates the diagrams when they are
    missing). `init` covers the whole project, not only the change.

A change that records no ADR and changes no architecture never touches `docs/architecture/`, whether
it exists or not.

### Upgrade path

`upgrade` already runs `generate`, which renders the new unit into `.claude/`, `.agents/`,
`.opencode/`; nothing in `upgrade.mjs` changes (no unit or key is removed or renamed). The README's
"Updating" notes get one line: the `architecture` skill arrives with `upgrade`; run it once in `init`
mode to create the diagrams, or let `agent-dev` create them with the next change that does
architecture work.

### E2E coverage

The demo tasks' change (a due date on todos) touches no architecture. Coverage is therefore the
**negative** case, which also guards the anti-goal of over-triggering:

- The shared demo seeds get a `docs/architecture/README.md` with the deployment diagram matching the
  seed app (one app deployment, its file store, the browser), plus the regenerated `architecture`
  skill files. The seeds have no module grouping (three files in `src/`; one `DemoTodo` namespace in a scaffolded Blazor
  project), so per "What a module is" they get no component file, and the due-date change touches
  no boundary.
- The simulated user's process answers (`e2e/tasks/_shared/instruction.md`) gain one line: when
  asked whether the change affects the architecture diagrams, confirm the agent's proposal if it is
  "no", otherwise say no.
- A new contract check `architecture_unchanged` in `e2e/tasks/_shared/tests/checks.mjs` (and
  `CONTRACT_CHECKS`): the PR head leaves `docs/architecture/` untouched.

The positive path (init interview, update after an architecture change) is verified manually on
`dursthelfer`, see below; a positive E2E task would need a new scenario with an architecture change
and is out of scope.

### Verification on dursthelfer

On a local branch in `~/src/dursthelfer`, nothing pushed:

1. `node agent-src/generate.mjs generate --root ~/src/dursthelfer` from this branch; `check` is clean.
2. Run `architecture init` by following the rendered `SKILL.md`, with the user answering the
   interview. Expect: one deployment diagram (traefik, frontend, backend, otel-collector; Anthropic
   API, Mailjet SMTP, SQLite, container registry), a frontend file, and a backend file whose ~25
   modules exceed the node limit and are clustered.
3. Run `architecture check` afterwards: expect "no drift".

## Changes in this repo

- `agent-src/skills/architecture/{manifest.json,body.md}` (new unit).
- `agent-src/skills/agent-dev/body.md` (hook).
- `agent-src/README.md` output map; `README.md` skills list and "Updating" note.
- `agent-src/lib/pipeline.test.mjs`: the new unit renders on all three platforms.
- E2E: seeds, `checks.mjs` + test, `CONTRACT_CHECKS`.
- No new `lib/*.mjs`, so `package.json` `files` is unchanged.

## Left to the builder

- Exact wording of the skill body and its description's trigger words (dependency, compose, k8s,
  Bicep, connection string, ADR, deployment, module boundaries), within the "keep it lean" rule.
- Mermaid style details (`flowchart LR` vs `TB`, subgraph styling), consistent across files.

## Amendment 2026-12-06: C4 views (user decision)

The dursthelfer trial showed that the "deployment diagram" mixed two views: runtime communication
(the SPA in the browser calls the API) and physical placement (VPS, Docker, proxy, volumes). The
user decided to align with the **C4 model**, in Mermaid `flowchart` notation with C4 labels
(`api["API<br/>[Container: NestJS]"]`), not Mermaid's experimental C4 diagram types:

| File | C4 view | An edge is |
|---|---|---|
| `docs/architecture/diagrams/context.md` | System context | communication |
| `docs/architecture/diagrams/containers.md` | Containers | communication, with protocol and direction |
| `docs/architecture/diagrams/deployment.md` | Deployment | network traffic or delivery (CI, registry) |
| `docs/architecture/diagrams/<container-id>.md` | Components | a code dependency (framework module system or plain import) |

All diagrams share the one folder `docs/architecture/diagrams/` (user decision, 2026-12-07);
`docs/architecture/README.md` keeps only the intro and the index, and stays the file whose existence
selects `update` over `init`.

A container is a separately running unit (SPA, API, database, job), not a Docker container;
infrastructure such as proxies appears only in the deployment view. Edges that break the project's
rules (cycles, a feature reaching into another's internals) are drawn red with the rule named below
(user decision, same day). arc42 as a whole is out of scope. The rest of the design (sources,
modes, node limit, `agent-dev` hooks) is unchanged; "deployment" in the sections above now reads
"container" where it means a running unit.

`check`, also from the trial: one source comment covers the lines below it up to the next one; the
report covers prose and tables too and gives the evidence (`path:line`) per item.
