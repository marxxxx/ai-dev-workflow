# Architecture decisions and diagrams

Specs and plans are working files. What a team needs in two years is *why* the system is built this way and *what* it
looks like now. Two skills keep that record in your repository, as plain Markdown that is reviewed with the code.

Both run as part of [the workflow](workflow.md) when a change touches the architecture, and you can call them yourself.

## Decision records: `/adr`

An architecture decision record (ADR) states one decision, the reasons, the options and the consequences, short enough
to read in a minute. In Codex, call `$adr`.

ADRs are guardrails for the agents:

- **Before a design is settled**, the agent reads the ADRs of the area. If an approach contradicts one, it tells you:
  choosing it means replacing that decision.
- **When the scope is agreed**, you settle whether the change makes a decision worth recording: one that is expensive to
  reverse, such as a new dependency, a module boundary, storage, a public API or a security default.
- **After the implementation**, the agent writes the ADR on the same branch, so the pull request review accepts it.

An accepted ADR is never rewritten, only replaced by a new one that names it.

**Decisions from the past.** `/adr` can also record a decision that was taken long ago. Every reason names its source (a
commit, a pull request, a document) or is marked `(inferred — confirm)`, so a guess never becomes the team's history.

The skill follows the convention your project already has. If there is none, it asks before it creates `docs/adr/`. Mention
the folder in `AGENTS.md`, so agents find it.

## Diagrams: `/architecture`

The skill draws your system in the views of the [C4 model](https://c4model.com), as Mermaid diagrams that GitHub and most
IDEs render. In Codex, call `$architecture`.

| View | Shows |
|---|---|
| System context | Your system, its users and the external systems it uses |
| Containers | The parts that run separately, such as a web app, an API or a database, and how they communicate |
| Deployment | Where each part runs, and how it is built and delivered |
| Components | The modules inside one part and their dependencies; dependencies that break your rules are red |

For example, a container view:

```mermaid
flowchart LR
  user(["Customer<br/>[Person]"])
  subgraph shop["Shop<br/>[Software system]"]
    web["Web app<br/>[Container: Angular]"]
    api["API<br/>[Container: ASP.NET Core]"]
    db[("Database<br/>[Container: PostgreSQL]")]
  end
  mail[["Mail provider<br/>[External system]"]]
  user -- "HTTPS" --> web
  web -- "REST" --> api
  api -- "SQL" --> db
  api -- "SMTP" --> mail
```

The skill has three modes:

- **`/architecture init`** creates the diagrams. It drafts them from your code and configuration, then asks you about what
  the code cannot show, one question at a time, until you approve.
- **`/architecture update`** redraws what a change affected. The workflow runs it for you when a change touches the
  architecture, or `init` if there are no diagrams yet.
- **`/architecture check`** reports where diagrams and code differ. It changes nothing.

The diagrams live in `docs/architecture/`. Every element names its source in a comment: a file, a decision record or your
answer. What nobody has confirmed is marked `inferred — confirm`. You can edit the files; the skill keeps your changes
unless the code contradicts them, and then it asks.
