# README and docs rework: design

Ticket: #195. Status: approved 2026-12-23, with the IDE and E2E additions below.

## Intent

Developers and architects on software projects land on the README. Within a minute they should understand what the
tool is about and what each of its three areas is worth to them. Today's README (643 lines) explains the repo from the
inside: file ownership tables, config internals, and about a quarter upgrade notes.

The tool and https://strobl.dev/en/agentic-engineering/ should deliver the same core principles: speed and quality
without giving up control; the same quality gates as hand-written code; traceable decisions and reviewable code; no
vendor lock-in.

## Goals

- A README of about 120 lines (hard limit 160): landing page, three areas, one way to try it.
- Every how-to detail lives on a linked page under `docs/`, each answering one question.
- Diagrams that show the value at a glance.
- Only public commands: `npx @strobl_dev/adw …` and the generated launcher `./adw.sh`.

## Non-goals

- Changing behavior. The only code edits are text that points to README sections that move, and the `description` in
  `package.json`.
- Removing the customization code (#196).
- Rewriting maintainer docs (`docker/README.md`, `docs/adw-e2e/README.md`, `docs/supply-chain-security.md`,
  `agent-src/README.md`): only stale links and references are fixed.
- Past specs, plans, debriefs and e2e results: untouched.

## Anti-goals

- Sales language or claims without evidence (no speed or cost promises, no invented result numbers).
- Losing a fact users need, such as a warning, by shortening. A dropped detail is dropped on purpose.
- Restating the superpowers workflow step by step; superpowers owns it and changes it.

## Approaches

- **A: landing page plus one page per topic. Chosen by the user.** Scannable, each page linkable; eight pages to keep consistent.
- B: landing page plus one long guide per area. Fewer files, but setup, commands and updating belong to no area.
- C: one restructured README with collapsible details. Least work, stays long, misses "details on linked pages".

## README

Opening, wording decided by the user:

> # ai-dev-workflow
> **Agents do the work. You make the decisions.**
>
> Humans stay in the driver's seat: agents run autonomously within guardrails you define, while condensed specs,
> decision records and architecture diagrams show you where your judgment is needed.

Then, in this order:

1. **Overview diagram** (SVG): your project and ticket → the three areas → what you get back. Shows the points where a human decides.
2. **Workflow.** From ticket to draft pull request, built on superpowers. Value: requirements interview before code;
   the condensed approved spec on the ticket; TDD and code review; ADRs and C4 diagrams kept current; a cost summary;
   the run ends with a draft PR that a human accepts (the file backend has no PR tooling: there the agent may only push
   the branch). Works with Claude Code, Codex, OpenCode and (opt-in) Mistral Vibe, and with
   GitHub, Gitea, Azure DevOps or plain files as ticketing backend. A Mermaid flow marks the human decision points.
3. **Dev Container.** Agents run autonomously but see only this project. Value: isolation, the same
   tools for the whole team once the container files are committed, works with your favorite IDE (VS Code, IntelliJ IDEA, Rider and other JetBrains IDEs) or just the
   terminal, all on the same code, logins and caches. The IDE integration is a headline benefit, not a footnote. States that docker-in-docker is opt-in and root-equivalent.
4. **E2E testing of your agent setup.** Leads with the question it answers, decided by the user: *how do changes to your
   agentic setup influence the quality and cost of the outcome?* The overview diagram and `docs/e2e-testing.md` carry the
   same question, and the flow shows it: change the setup, replay the same ticket, compare quality and cost. Replay a real ticket in a throwaway clone and score the result, to measure
   what a change to skills, MCP servers, models or `AGENTS.md` does to code quality, tokens and cost (no cost for Vibe). Nothing reaches the
   tracker or remote. A small Mermaid flow.
5. **Try it.** Prerequisites (Node.js 24+; Docker for areas 2 and 3; superpowers, which the Dev Container already includes), then `init`, `generate`, `/adw 42`.
6. **Documentation.** Links to the pages below; one Contributing link to `AGENTS.md`; license.

## Pages

| Page | Answers | Main source today |
|---|---|---|
| `docs/getting-started.md` | How do I set up a project and run the first ticket? Includes tooling and the `AGENTS.md` step | Quick start, Tooling, Node project |
| `docs/workflow.md` | What happens in a run, what do I decide, what lands on the ticket? Includes resume, show-me, agent end-to-end testing, cost summary | The `adw` workflow and subsections |
| `docs/architecture-docs.md` | How are decisions and diagrams recorded? `/adr`, `/architecture` | ADRs, Architecture diagrams |
| `docs/ticketing.md` | How do I connect GitHub, Gitea, Azure DevOps or files? | Tooling, ticketing includes; links to `gitea-backend-setup.md` |
| `docs/dev-container.md` | How do I start, log in, move code in and out, update, add Features, use a proxy? | Run in a container, `agent-src/container/README.md` |
| `docs/e2e-testing.md` | How do I measure my setup with `adw e2e`? | E2E on your project |
| `docs/configuration.md` | What are the commands, files and `.adw/project.json` keys? Includes choosing harnesses and Vibe | What lands in your repo, Commands, Vibe |
| `docs/updating.md` | How do I move to a new version? | Updating, only the v0.49 note |

Rules:

- Customization (`.adw/custom/`) is not documented on any page or in the README; #196 removes it. `agent-src/README.md`
  keeps describing it until then, without its link into the README.
- Upgrade notes older than v0.49 are deleted. Future notes go to `docs/updating.md`, newest first.
- `docs/architecture-docs.md` is so named because `docs/architecture/` is where the `architecture` skill writes diagrams.
- `docs/dev-container.md` is the full public guide. A project's `.adw/README.md` stays its local quick reference, and
  `docker/README.md` the maintainer view.
- `docs/configuration.md` lists every public command, including `refresh`, which today's README omits.
- Facts are checked against the code, not copied from the old README.

## References to change

- `agent-src/lib/onboard.mjs`: the `AGENTS.md` hint names the end-to-end section of `docs/workflow.md`, as a full URL.
- `agent-src/container/README.md` (the template for a project's `.adw/README.md`) and this repo's `.adw/README.md`:
  the `adw e2e` pointer and the final "Details" link go to the new pages, as full URLs.
- `docs/adw-e2e/README.md`, `agent-src/README.md`, `docker/README.md`: links to moved README sections. The compose hint in
  `docker/README.md` stands on `upgrade` alone, because its note is deleted.
- `package.json` `description`: the new positioning, naming all four harnesses.
- `AGENTS.md`: the convention, release and "Updating" passages name `docs/updating.md` instead of the README.

## Constraints

- npmjs.com does not render Mermaid, so the overview is a committed SVG (`docs/images/overview.svg`), readable on light
  and dark backgrounds, with alt text. All other diagrams are Mermaid,
  so the two small README flows show as source on npmjs.com.
- README links stay relative; npm resolves them through `repository` in `package.json`. The docs pages are not added to the npm package.
- LF line endings, zero dependencies.

## Decided by me, open to correction

- **No version numbers in the README.** Setup commands use `@latest`; the pages explain pinning with `@<version>` for CI. The
  release step "update version references in `README.md`" goes away.
- **No upgrade step needed.** Existing projects get nothing they must change; their `.adw/README.md` is project-owned
  and its old pointer still leads to the README, which links the page.
- **No e2e run, ADR or architecture diagram change.** Only documentation and message text change; the generated skills do not.

## Verification

- Every relative link and anchor in the README, the new pages and the edited docs resolves (checked by a throwaway script).
- Every command and flag shown exists in the CLI; no `node …` command in the README or the eight pages.
- No "overlay" or `.adw/custom` in the README or the eight pages; no upgrade note older than v0.49.
- Mermaid blocks render; the SVG is viewed on light and dark backgrounds.
- `npm test` passes.

## Left to the builder

Exact wording, diagram layout and headings within each page.
