# {{project.name}} Architecture Diagrams

Two layers of Mermaid diagrams show how the project is deployed and built. The diagrams are the
record: there is no other model behind them. Code shows most of it; what it cannot show (what an
external system is for, protocol, direction) comes from the user, and every fact is traceable.

## Files

- `docs/architecture/README.md` — a short intro, the **deployment diagram** and an index linking
  each component file. Deployments are subgraphs or nodes; external services, databases, queues and
  APIs are nodes; so is how the deployments are built and delivered (CI pushing images to a
  registry). An arrow is communication between two of them, always labeled with protocol or medium
  (`REST + WebSocket`, `SMTP`, `file`).
- `docs/architecture/<deployment-id>.md` — one per deployment with its own code: the **component
  diagram** of its modules and their dependencies, followed by a table
  `Module | Path | Responsibility` with relative links to the source. An arrow is a code
  dependency: code in A imports code from B (a module, service, type or util), tests excluded;
  draw every one. Arrows of a cycle between two modules are red (`linkStyle`), as is any arrow that
  breaks a rule the project states (`AGENTS.md`, an ADR); say in the text which rule, and name
  longer cycles there instead of coloring them. Deployments without project
  code (a proxy, a collector) appear only in the deployment diagram.

Diagrams are fenced `mermaid` blocks. Above each node or edge, a comment names its source:
`%% source: docker-compose.yml`, `%% source: user 2026-12-05`, `%% source: ADR-0001`, or
`%% source: inferred — confirm` for what nobody confirmed. A comment covers the lines below it up to
the next comment, including nodes declared inside an edge; a subgraph gets its own. A node or edge
without a source line counts as unconfirmed too.

```mermaid
flowchart LR
  %% source: .env.example; user 2026-12-05
  api -- "SMTP, outbound" --> mail[(Mail provider)]
```

The files are the project's documentation, not generated output: people may edit them. Keep their
edits unless the code contradicts them; then ask.

## Modules

A module is a unit the project itself groups code by: a feature folder, a package, a project in a
solution, a .NET namespace, a workspace member; not the folders or namespaces a framework scaffolds
(such as Blazor's `Components/Pages`). Folders of shared helpers (`utils`, `pipes`, `validators`)
are modules too; small ones may share one node. Composition roots (the app module, `main`,
environment config) are not. A file is never a node. A deployment whose code has no such
grouping gets no component file.

A diagram has at most 15 nodes. With more modules, group them into named clusters (by folder
structure, or the project's own grouping in `AGENTS.md` or the ADRs), confirmed by the user: the
component diagram shows the clusters (an arrow: some module of one imports from the other; never
red), and each cluster gets its own section with a sub-diagram in the same file: its modules, their
outgoing arrows, and the incoming arrows that close a cycle.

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
2. Draft both layers with a source on every node and edge; mark what you inferred.
3. Interview the user, one question at a time, each with your proposed answer to confirm or correct:
   which deployments are real (dev-only services are not), what each external system is for,
   protocol and direction where the evidence is ambiguous, the module clustering, every
   `inferred — confirm`. There is no question limit: go on until the user approves the diagrams. An
   answer replaces the marker with `user <date>`; what the user leaves open keeps it.
4. Write the files once approved.

### `update`: after a change

Read the diagrams and their sources, then compare with the code: for a change, its branch diff
first, then what it touches. Draft only the parts that changed, sourced as in `init`, and interview
the user the same way until the user approves. Rewrite only those parts. An ADR the change records
is cited as the source of what it decided.

### `check`: drift report

**`check`** never writes files and asks nothing. Compare everything the files state with the code:
nodes, edges, labels, sources, and the prose and tables around them (counts, descriptions). Report
one item per line, grouped by file: the
node, edge or statement, and the evidence (`path:line`), as **missing** (in the code, not drawn),
**stale** (drawn or stated, no longer true, including a wrong source or description, or a rule of
this skill broken, such as an unlabeled arrow) or **unconfirmed** (`inferred — confirm` or no
source). A fact sourced to the user is reported only where the code contradicts it. Or report
"no drift".
