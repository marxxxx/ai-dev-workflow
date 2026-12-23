# ai-dev-workflow

**Agents do the work. You make the decisions.**

Humans stay in the driver's seat: agents run autonomously within guardrails you define, while condensed specs, decision
records and architecture diagrams show you where your judgment is needed.

![Overview: a ticket goes through the workflow to a draft pull request, with you shaping and approving the spec and reviewing and accepting the result. It runs in an isolated dev container, and E2E testing measures how setup changes influence quality and cost.](docs/images/overview.svg)

It works in any repository, with the coding agents you already use: **Claude Code**, **Codex**, **OpenCode** and, opt-in,
**Mistral Vibe**. Start with the workflow, and add the dev container and E2E testing when you need them.

## 1. Workflow: from ticket to pull request

One command, `/adw 42`, takes a ticket to a draft pull request. It builds on
[superpowers](https://github.com/obra/superpowers) and connects it to your tickets and your architecture.

```mermaid
flowchart LR
  T[Ticket] --> I{{Interview: you shape<br/>what and how}} --> S{{You approve<br/>the spec}} --> B[Plan, build,<br/>test, review] --> E[Optional: end-to-end<br/>test in the browser] --> A[Decision records,<br/>C4 diagrams] --> P[Draft pull request,<br/>cost summary] --> H{{You review<br/>and accept}}
  classDef human fill:#fde68a,stroke:#b45309,color:#1f2937
  class I,S,H human
```

- **Shape it before code exists.** In the interview you refine the requirements and bring in your technical ideas:
  approaches, constraints, technologies. The agent asks, compares options and writes the spec with you. A condensed version
  goes on the ticket.
- **Set guardrails once.** Agents read your architecture decision records and tell you when an approach contradicts one.
- **Stay in touch with the system.** Decisions and C4 diagrams are updated with the change and reviewed like code.
- **The same quality gates as hand-written code.** Test-driven development, code review and your approval.
- **Tested the way a user would.** In addition to the automated test suites, the agent can start your app and go through the
  changed flows in a real browser with Playwright. You choose per ticket: the agent does it, or you test by hand.
- **Know what it cost.** Each run ends with a summary of tokens and estimated cost (not yet for Mistral Vibe).
- **No lock-in.** Four coding agents, and tickets in GitHub, Gitea, Azure DevOps or plain files (where opening
  the pull request may be left to you).

[How the workflow works](docs/workflow.md) · [Decisions and diagrams](docs/architecture-docs.md) ·
[Ticketing](docs/ticketing.md)

## 2. Dev Container: autonomy without risking your machine

Agents work best when they do not have to ask before every command. In the dev container they can: they work on a clone of
your project and do not see the rest of your files.

- **Isolated.** The agents get this project and the logins you give them, not your home folder.
- **Integrated with your favorite IDE.** Open it in VS Code, IntelliJ IDEA, Rider or another JetBrains IDE, or stay in the
  terminal. All share the same code, logins and caches.
- **Ready to use.** Coding agents, MCP servers, browser and command line tools are installed.
- **The same for the whole team.** Versions are pinned in files you commit, and one command updates them.

```bash
./adw.sh claude --dangerously-skip-permissions
```

[Using the dev container](docs/dev-container.md)

## 3. E2E testing: measure your agent setup

**How do changes to your agentic setup influence the quality and cost of the outcome?**

A new skill, another MCP server, a cheaper model, a longer `AGENTS.md`: find out instead of guessing. An agent builds one of
your real tickets in a throwaway clone, and you compare the result with the one before your change.

```mermaid
flowchart LR
  C[Change your setup:<br/>skills, MCP servers,<br/>model, AGENTS.md] --> R[Replay the<br/>same ticket] --> Q[Compare quality,<br/>tokens and cost] --> D{{You keep it<br/>or drop it}} --> C
  classDef human fill:#fde68a,stroke:#b45309,color:#1f2937
  class D human
```

- **Quality:** acceptance criteria checked in the running app, and a scored code review.
- **Cost:** tokens, money and time (no money value for Mistral Vibe).
- **Safe:** nothing is written to your tracker or your remote.

```bash
npx @strobl_dev/adw@latest e2e . 42 claude-code
```

[Measuring your setup](docs/e2e-testing.md)

## Try it

You need Node.js 24 or later, and Docker for the dev container and E2E testing. The workflow requires
[superpowers](https://github.com/obra/superpowers) in your coding agent; the dev container includes it. In the root of your
repository:

```bash
npx @strobl_dev/adw@latest init        # asks a few questions, offers the dev container
npx @strobl_dev/adw@latest generate    # writes the files for your coding agents
```

Commit the result, start your coding agent and run `/adw 42` (Codex: `$adw 42`) with one of your tickets.
[Getting started](docs/getting-started.md) goes through each step, including ticketing and the tools you need without the dev container.

## Documentation

| | |
|---|---|
| [Getting started](docs/getting-started.md) | Set up a project and run the first ticket |
| [Workflow](docs/workflow.md) | What happens in a run and what you decide |
| [Decisions and diagrams](docs/architecture-docs.md) | Decision records and C4 diagrams |
| [Ticketing](docs/ticketing.md) | GitHub, Gitea, Azure DevOps, files |
| [Dev container](docs/dev-container.md) | Start, IDEs, updates, proxy |
| [E2E testing](docs/e2e-testing.md) | Compare agent setups |
| [Configuration](docs/configuration.md) | Commands, files, settings |
| [Updating](docs/updating.md) | Move to a new version |

To work on ai-dev-workflow itself, start with [AGENTS.md](AGENTS.md).

## License

Apache-2.0
