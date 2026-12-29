# The workflow

`/adw 42` (Codex: `$adw 42`) takes a ticket to a draft pull request (with file-based tickets, the agent may
only [push the branch](ticketing.md#files)). The development itself follows
[superpowers](https://github.com/obra/superpowers), unmodified. adw connects it to your tickets, your architecture
documentation and your pull requests, and keeps you at the points where a decision is yours.

```mermaid
flowchart TD
  T[Ticket] --> I{{Interview:<br/>you shape what and how}}
  I --> S{{You approve<br/>what gets built}}
  S -->|condensed spec| C1[(Ticket comment)]
  S --> P[Plan]
  P --> R{{You review<br/>the plan}}
  R --> B[Implementation<br/>with TDD and code review]
  B --> E[End-to-end check<br/>if you asked for it]
  E --> A[Decision record and<br/>architecture diagrams<br/>if the architecture changed]
  A --> D[Draft pull request]
  D -->|implementation and cost summary| C2[(Ticket comment)]
  D --> H{{You review, test<br/>and accept}}
  classDef human fill:#fde68a,stroke:#b45309,color:#1f2937
  class I,S,R,H human
```

Superpowers sizes the work: a small change is agreed in the chat and may need no written spec or plan.

## What you decide

- **What gets built.** The agent interviews you, even if the ticket is detailed. A ticket is context, not a spec.
- **How it is built.** You choose between the approaches it compares. It reads your decision records first and tells
  you if an approach contradicts one.
- **Who tests it.** For a change users can see, the agent asks whether it should test the running app or you will.
- **Whether it changes the architecture.** The agent proposes yes or no with a reason, and you confirm.
- **Whether it is accepted.** The agent never merges, never publishes the draft pull request and never closes the ticket.

## What lands on the ticket

| When | What |
|---|---|
| Start | The ticket moves to `in-progress` |
| You approved the scope | **Approved Spec**: a few sentences on what gets built and what does not, with diagrams where they help |
| The draft pull request is open | **Implementation Summary**: approach, consequences, possible side effects, what to watch when testing, decisions |
| | **Cost Summary**: tokens and estimated cost |
| End | The ticket moves to `review` |

Anyone can follow the work on the ticket without reading the full spec. If the ticket already says everything, there is
no spec comment. Without a ticket, the summaries are printed instead.

Branch and pull request are named after the ticket: `42_user_login_form` and `42: User login form`.

## Reviewing specs and plans

Specs and plans are thorough, and therefore long. When one is ready for your review, the agent first shows a compact view
of it, made with the [show-me](https://github.com/humanlayer/skills) skill: pseudocode, file trees, diffs or diagrams. The file
stays the record. You can also call `/show-me` yourself at any time.

`init` and `upgrade` install the skill. To opt out, set `"skills": { "show-me": false }` in `.adw/project.json`.

The spec stays in `docs/superpowers/specs/`. Before the pull request, the agent asks whether to discard the plan; your
yes is remembered in `.adw/project.json`.

## Continue an interrupted run

Run `/adw 42` again. If the ticket is already `in-progress`, the agent looks at the ticket, the branch and the plan, and
continues where the earlier run stopped. When a run stops early, it offers a partial cost summary, so failed attempts
are counted too.

## End-to-end testing

Passing tests do not show that the app works. If you ask the agent to test a change end to end, it starts your app, goes
through the changed flows in a browser, collects evidence and shuts the app down before it opens the pull request. The
implementation summary always says whether that happened. If the app does not start, the pull request is opened anyway
and the summary says so.

For a change users can see, the agent commits one screenshot per checked flow to `docs/screenshots/<branch>/`, for
example `docs/screenshots/42_user_login_form/01-login-form.png`. You can look up later how the app worked when a ticket was
finished. Another folder, or none: set [`agentDev.screenshots`](configuration.md#settings).

The agent needs to know how to run your app. Add a section **End-to-end testing** to your `AGENTS.md` that covers:

- the services to start first (database, cache, broker) and any migration or seed step;
- how to start the app, and how to tell that it is ready;
- the base URL and ports;
- the attribute to select elements by, for example `data-testid`.

Prose is enough: the agent turns it into commands for the system it runs on.

## Cost summary

Each run ends with one total: tokens and estimated cost in USD, measured with [ccusage](https://ccusage.com). It includes
subagents and every coding agent used during the run.

- The numbers cover all sessions on the machine during the run. If you worked on something else at the same time, that is
  counted too; the comment lists every session it counted. In the dev container only this project's sessions count.
- Mistral Vibe sessions are not counted, because ccusage cannot read them. The comment says so.
- A model without a known price is named, not counted as free.
