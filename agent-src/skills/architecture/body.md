# {{project.name}} Architecture Diagrams

Mermaid diagrams in the views of the C4 model show how the project is built, how its parts talk to
each other and where they run. The diagrams are the record: there is no other model behind them.
Code shows most of it; what it cannot show (what an external system is for, protocol, direction)
comes from the user, and every fact is traceable.

## Files and views

A **container** is a separately running unit of the system (a single-page app in the browser, an
API, a database, a scheduled job), not a Docker container.

- `docs/architecture/README.md` — a short intro and an index linking every diagram file. It
  holds no diagrams.
- `docs/architecture/diagrams/` — every diagram, one file per view:
  - `context.md` — **System context**: the system as one box, the people and systems that use it,
    and the external systems it uses.
  - `containers.md` — **Containers**: the containers inside the system and the external systems,
    without infrastructure such as proxies. An edge is communication, labelled with protocol and
    direction (REST and WebSocket, a SQLite file, SMTP).
  - `deployment.md` — **Deployment**: where each container runs (hosts, clusters, Docker
    containers, proxies, volumes) and how it is built and delivered (CI, registry). An edge is
    network traffic or delivery.
  - `<container-id>.md` — one per container with its own code: the **component** diagram of its
    modules, followed by a table `Module | Path | Responsibility` with relative links to the source.
    An edge is a code dependency: one module uses another, through the framework's module system or
    a plain import, tests excluded. Draw edges that break the project's rules in red (declared before
    every other edge and coloured with one `linkStyle 0,1 stroke:red` line: indices count edges in
    declaration order from 0, so edges added later do not shift them) and name the rule below the
    diagram:
    - A cycle: the edges against the direction a project rule states (an ADR, `AGENTS.md`), so that
      the other edges have no cycle. Where no project rule states a direction, only both edges of a
      two-module cycle are red; name longer cycles in the text.
    - Reaching into another module's internals: what is not in its public API (its framework
      exports, or its index/barrel file), such as a repository or entity it registers for itself.

Use `flowchart`, not Mermaid's C4 diagram types, with the element's C4 kind and technology in its
label: `user(["Customer<br/>[Person]"])`, `api["API<br/>[Container: NestJS]"]`,
`db[("Database<br/>[Container: SQLite]")]`, `mail[["Mail provider<br/>[External system]"]]`.
Boundaries are subgraphs labelled the same way: `subgraph shop["Shop<br/>[Software system]"]`,
`subgraph vps["VPS<br/>[Deployment node: Ubuntu 24.04]"]`.
An id names one element per diagram: a subgraph never shares its id with a node, or Mermaid nests
the node in itself and refuses to render the diagram ("would create a cycle"). A cluster named after
one of its modules gets its own id, e.g. `subgraph reporting_cluster` beside the node `reporting`.
`end` is reserved and never an id.

Aim for about 15 nodes per diagram. Past that, group first: the external systems of the context or
container view by purpose (e.g. one `Payment providers` node), the deployment view by environment, the
modules of a component diagram into clusters (see Modules). This is a guide, not a limit, and
`check` does not report it. Where grouping would hide what matters in a large system, propose to the
user a larger diagram or child diagrams that drill into a coarse node: the node links to its child
diagram in `diagrams/` with (example) `click payments href "payments.md"` and, because many viewers disable Mermaid clicks,
with a Markdown link below the diagram.

Diagrams are fenced `mermaid` blocks. Above each node or edge, a comment names its source:
`%% source: docker-compose.yml`, `%% source: user 2026-12-05`, `%% source: ADR-0001`, or
`%% source: inferred — confirm` for what nobody confirmed; a file may be cited as `path:line`, a
folder as its path. A comment covers the lines below it up to the next comment, including nodes
declared inside an edge; a `subgraph` gets its own comment. A node or edge without a source line
counts as unconfirmed too.

```mermaid
flowchart LR
  %% source: .env.example; user 2026-12-05
  api -- "SMTP, outbound" --> mail[["Mail provider<br/>[External system]"]]
```

The files are the project's documentation, not generated output: people may edit them. Keep their
edits unless the code contradicts them; then ask.

## Modules

A module is a unit the project itself groups code by: a feature folder, a package, a project in a
solution, a .NET namespace, a workspace member; not the folders or namespaces a framework scaffolds
(such as Blazor's `Components/Pages`). Folders of shared helpers (`utils`, `pipes`, `validators`)
are modules too; small ones may share one node. Composition roots (the app module, `main`,
environment config) are not. A file is never a node. A container whose code has
no such grouping gets no component file.

When the modules outgrow one readable diagram, group them into named clusters (by folder
structure, or the project's own grouping in `AGENTS.md` or the ADRs), confirmed by the user: the
component diagram shows the clusters (an edge: some module of one uses the other; never red), and
each cluster gets a child diagram, linked from its node: its modules, their outgoing edges, and the
incoming edges that close a cycle. A child diagram is a section of the same file
(`click orders href "#orders"`), or its own file `diagrams/<container-id>-<cluster>.md` when the
container is large.

## Modes

Run `/architecture <mode>` (Codex: `$architecture <mode>`). Without a mode: `init` if
`docs/architecture/README.md` is missing, otherwise `update`.

### `init`: the first diagrams

What exists is findable; why, and how it talks to the outside, often is not.

1. Gather evidence: compose files, Dockerfiles, k8s, Bicep or Terraform, proxy configs (nginx,
   traefik), `appsettings*.json`, `.env*.example`, connection strings (`postgres://`, `amqp://`,
   `mongodb+srv://`, API base URLs), infrastructure dependencies in package manifests (database
   drivers, queue clients, SDKs of external services), module folders and namespaces. Read
   `AGENTS.md`, existing architecture docs and the ADRs for the project's own terms. Use
   `git log`, pull requests and tickets where the code leaves a question open. If an earlier
   architecture document exists (a wiki page, an old diagram), tell the user before writing new ones.
2. Draft the views with a source on every node and edge; mark what you inferred. Write the draft
   into the files right away and do not paste diagrams into the chat: the user reviews them
   rendered (in the IDE's Markdown preview, for example). Link the folder and each file you wrote,
   relative to the project root: `[docs/architecture/README.md](docs/architecture/README.md)`.
3. Interview the user, one question at a time, each with your proposed answer to confirm or correct:
   which containers and hosts are real (dev-only services are not), what each external system is for,
   protocol and direction where the evidence is ambiguous, the module clustering, every
   `inferred — confirm`. After each answer, update the files before the next question, naming the
   files it changed. An answer replaces the marker with `user <date>`; what the user leaves open
   keeps it. The user may edit the files too: reread them before changing them. There is no question
   limit: go on until the user approves the diagrams. Ask for approval with links to every file you
   wrote or changed.
4. Approval makes the files final. If the user stops without approving, ask whether to keep the
   drafts or restore the files.

### `update`: after a change

Read the diagrams and their sources, then compare with the code: for a change, its branch diff
first, then what it touches. Draft only the parts that changed, sourced as in `init`, write them
into the files, and interview the user the same way until the user approves. Change only those
parts. An ADR the change records is cited as the source of what it decided.

### `check`: drift report

**`check`** never writes files and asks nothing. Without `docs/architecture/README.md`, say so and
suggest `init`. Otherwise compare everything the files state with the code:
nodes, edges, labels, sources, and the prose and tables around them (counts, descriptions). Report
one item per line, grouped by file: the
node, edge or statement, and the evidence (`path:line`), as **missing** (in the code, not drawn),
**stale** (drawn or stated, no longer true, including a wrong source or description, a rule break
not drawn red, or a breach of this skill's format) or
**unconfirmed** (`inferred — confirm` or no source). A fact sourced to the user is reported only where the code
contradicts it. Or report "no drift".
