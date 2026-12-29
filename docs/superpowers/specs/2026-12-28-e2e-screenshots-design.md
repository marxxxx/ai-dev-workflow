# Commit the end-to-end screenshots, grouped by ticket

Ticket: marxxxx/ai-dev-workflow#204

## Intent

When the `adw` skill tests a ticket end to end in a consuming project, its Playwright screenshots are lost with the
session. They are committed instead, so that anyone can look up later how the app worked when that ticket was finished.

## What gets built

1. **Skill (`agent-src/skills/adw/body.md`, "Implementation verified")**. If the agent tests end to end **and the change
   is visual**, it captures outside the repo while testing, then copies one screenshot per checked flow, showing its
   final working state, to `<folder>/<branch>/01-<flow>.png`, `02-…` and commits them on the branch. The end-to-end
   bullet of the implementation summary names the folder.
2. **Setting `agentDev.screenshots` in `.adw/project.json`**, read by the skill at run time like `agentDev.discardPlan`:

   | Value | Effect |
   |---|---|
   | missing | `docs/screenshots` |
   | `"some/folder"` | that folder, relative to the project root |
   | `false` | no screenshots are committed |

   `generate` and `check` fail on any other value (`true`, an empty, absolute or `..` path) and name the valid ones.
3. **Contract checks**: `no_screenshots_in_repo` is replaced by `screenshots_filed`.
   - Harbor self-test (its ticket changes the list page, so it is visual): at least one image in
     `docs/screenshots/<branch>/`, and no added image anywhere else.
   - `adw e2e` on real tickets: every added image is in `<folder>/<branch>/`, with the folder from the project's setting;
     none is fine. With `false`, any added image fails, as today.
4. **Docs**: `docs/workflow.md` (End-to-end testing), `docs/configuration.md` (setting, file table), a v0.50 note in
   `docs/updating.md`, the contract row in `docs/adw-e2e/README.md`.

## When there are no screenshots

- The change is not visual (an API, a job, a refactoring): the evidence is observations in the summary, as today.
- The user tests manually, the app does not start, or there is no browser tooling.
- The setting is `false`.

## Existing projects

`upgrade` renders the new skill text; nothing else is needed. The default is on, and the v0.50 note says how to turn it off.

## Approaches

1. Skill text only; a project that wants something else says so in `AGENTS.md`. Leanest, but the opt-out is not explicit.
2. **Skill text plus a setting (chosen by the user).** One key more to validate, test and document.
3. Point the Playwright MCP server's output into the repo. Commits every capture, works only in the dev container, and
   the server knows neither ticket nor branch.

Decided by the user: a curated set instead of every capture, and screenshots only for visual changes.

## Calls made while writing

- `docs/`, not `.adw/`: the screenshots are records for people, `.adw/` holds the tool's files.
- The branch name as the folder: it starts with the ticket number, is readable, and stays valid once the branch is gone.
- The agent judges whether a change is visual; it is not another interview question.
- A repeated test replaces the branch's screenshots; it does not add a second set.
- Screenshots show test data only: one with secrets or personal data is not committed.
- If the project's `.gitignore` covers the folder, the agent does not force the files in; the summary says so.
- No clean-up of old tickets' screenshots: git history keeps them anyway. A project can delete folders at any time.
- One key for folder and opt-out, not two. `init` does not ask about it.

## Not included

- Screenshots on the ticket or embedded in the pull request, videos, traces, visual regression tests.
- The Playwright Feature: its output folder stays `/tmp`.
- The verifier and judges of the self-test: they still write nothing into the repo.
