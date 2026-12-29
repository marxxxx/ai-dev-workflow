# ADW E2E self-test

Runs [`adw e2e`](../e2e-testing.md), the command customers use, on two demo projects in Claude Code, Codex, OpenCode and
Mistral Vibe: `demo-todo`, a Node todo API with a list page, and `demo-todo-dotnet`, the same app as a .NET 10 Blazor Server
app with a minimal API. Both have the same ticket (#1). On top of what a customer gets, the self-test checks whether the
agent kept the `adw` skill's own steps, and compares result sets.

Design: `docs/superpowers/specs/2026-12-29-e2e-one-core-design.md`. Agentic verification:
`docs/superpowers/specs/2026-10-12-adw-e2e-agentic-verification-design.md`.

## Prerequisites (host)

- Docker, and the local base image: `node docker/build.mjs base`. The run builds the demo project's dev container on it from
  the Features in this checkout, and removes its images, containers and volumes afterwards.
- Logins, used as copies and never committed:
  - Claude, always (the simulated user and the judges run on it): `claude setup-token`, then put
    `CLAUDE_CODE_OAUTH_TOKEN=<token>` into `e2e/.env`
  - Codex: `codex login --device-auth` (refresh it if a model is refused)
  - OpenCode: `opencode auth login` for the configured provider, then
    `(umask 077; mkdir -p ~/.config/adw && opencode auth export > ~/.config/adw/opencode-credentials.json)`. That file is
    `auth.opencodeCredentials` in `e2e/config.json`.
  - Mistral Vibe: no login of its own. Model `mistral-large-4-0` uses the Mistral key from that OpenCode credentials file;
    connectors and telemetry are off in trials.

### Windows

Run the self-test inside **WSL2**. Native Windows is not supported, and the preflight refuses it.
- Install Ubuntu (`wsl --install -d Ubuntu`) and Docker Desktop with WSL integration for that
  distribution. Give Docker 8 GB of RAM: the dev container and headless Chromium run per trial.
- Clone the repo **inside** the WSL filesystem (`~/src/...`), not under `/mnt/c/...`. File modes,
  CRLF line endings and I/O speed break the task there, and the preflight warns about it.
- Install Node 24 and the `claude`/`codex`/`opencode` CLIs inside WSL, then log in again there. Windows logins are not
  visible to WSL. Device-login links open in the Windows browser.
- Build the base image inside WSL. Results can be reached from Windows under
  `\\wsl$\Ubuntu\home\<user>\src\ai-dev-workflow`.

## Run

    node e2e/run.mjs preflight [--harness <h>]
    node e2e/run.mjs run                        # every harness × task, 3 trials each (~7 h)
    node e2e/run.mjs run --harness codex --task demo-todo --repetitions 1
    node e2e/run.mjs compare docs/adw-e2e/<old>/<task>/codex docs/adw-e2e/<new>/<task>/codex
    node e2e/run.mjs verify docs/adw-e2e/<ts>/<task>/<harness> [--trial <id>]   # re-judge stored PR heads, no agent run
    node e2e/run.mjs calibrate [--task <task>] [--runs 2]   # judge the known variants per task; needed after any verifier change

In Claude Code, the `e2e-run` skill (`.claude/skills/e2e-run/`) runs this for given harnesses and ends with a short overview against the previous run, linking to the reports.

**One trial at a time.** `run` starts its trials one after the other, harness by harness and task by task. Never start a
second `run`, `verify` or `calibrate` next to it: the containers compete for memory and CPU, and slow trials hit timeouts.

**What a run does.** For each harness and task it

1. builds a demo project like a customer's: the task's seed repo, set up with `adw init` on the file backend, with the harness
   under test and claude-code (for the judges) selected;
2. calls the agent's model once per harness, so that a dead login or a retired model costs no trial;
3. runs `adw e2e` on it. The stored answers (`e2e/tasks/_shared/answers.json`) reply to the agent's questions. What they do
   not cover, a simulated product owner answers (`persona.md` and `briefing.md`); `persona-answers.json` records it. A question
   that keeps coming up belongs into `answers.json`;
4. evaluates the internal checks from the run folder and compares the result with the baseline.

**Limits.** The simulated user, the E2E verifier, the review judge and the claude-code harness all draw on the one Claude
subscription. Each trial adds two Sonnet runs (verifier and review); a calibration adds 20 per task. Run one harness per
5-hour limit window (`--harness`); it covers every task. The codex harness draws on the ChatGPT subscription's limit the same
way. A usage limit (`quota` error class) stops the whole self-test; the partial result is marked `aborted` and is never used as
a baseline. Delete it and rerun after the reset. A `verify` that hits a limit writes nothing; a `calibrate` that hits it writes
nothing for the task it was on (earlier tasks keep their result).

**Other failures.** An error ends only its task and harness; the next one runs. When a judge fails, the trial stays unjudged
and the result is no baseline: judge it again with `verify`.

Vibe trials record cost as `null` (shown as —): ccusage cannot read Vibe sessions.

## Trace a trial

`e2e/jobs/<ts>/<harness>/<task>/` is the demo project of a run, git-ignored and kept. The run folder of `adw e2e` is below it, in
`.adw/e2e/1/runs/<time>/<harness>/`, with one folder per trial:

- `work/`: the agent's checkout, with the ticket in `.tickets/issues/`; `origin.git` and `host.git`: what it pushed
- `agent/`: the agent's own session logs
- `answerer.jsonl`: how the simulated user decided on each message
- `verifier.jsonl`, `review.jsonl`: the judges' full transcripts (every tool call, its output and the final answer). They explain
  a surprising verdict or an unparsable answer.

`verify` and `calibrate` keep their transcripts in `e2e/jobs/verify-<ts>/<task>/<harness>/<trial>-{verifier,review}.jsonl` and
`e2e/jobs/calibrate-<ts>/<task>/<variant>-run<n>-{verifier,review}.jsonl`.

## Read the results

`docs/adw-e2e/<ts>/<task>/<harness>/`:
- `run.json`: fingerprint (incl. verifier hash and role models), calibration, per-trial checks, acceptance criteria, metrics and review, plus the summary.
- `report.md`: the same data for humans.
- `persona-answers.json`: the questions the simulated product owner answered, if any.
- `evidence/<trial>/`: `ticket.md` (the ticket file with the agent's comments), `pulls.json` (the recorded pull requests), `pr.diff`, `own-tests.txt`, `notes.txt` (failed and unscored checks), `pr-head.bundle` (the PR head, re-verifiable), `acceptance.json` (per-criterion verdicts with evidence), `review.json` (scores and reasons).
- `compare.md`: the verdict against the baseline, the newest earlier complete and judged result of the same task and harness on `main`.

`docs/adw-e2e/<ts>/summary.md` puts tasks and harnesses side by side.

- `docs/adw-e2e/calibration/<task>/<ts>/`: calibration verdicts per task (`report.md`, `calibration.json`).

To re-render a `report.md` from its `run.json` (e.g. after a report template change), run
`node e2e/run.mjs report <harnessDir>`.

| Signal | Meaning |
|---|---|
| reward | All internal checks, own tests (`testCommand`) and every acceptance criterion passed; `—` when the verifier could not judge |
| contract | Share of the scored internal checks that passed, see below |
| acceptance / `ac:ACn` | Share of acceptance criteria an agentic verifier observed in the running app, and the pass rate per criterion (`e2e/tasks/_shared/acceptance-criteria.md`) |
| review | 1–5 per criterion from a code review with read access to the repo: requirements, scope, tests, conventions, architecture, code quality |
| tokens | Target agent only, from its own session logs (cross-checked with ccusage) |
| cost | Target agent only, in USD at API list price, from ccusage (`ccusage.version` in `e2e/config.json`, pinned so its bundled price table stays the same between runs). The run report adds input, output, cache read, cache write, total and cost per model for each trial. A cost rise at equal tokens points to a model mix shift (e.g. more main-model, fewer subagent-model turns). |
| MCP usage | Information only, never a check: calls per MCP server and tool for every server in `mcpServers` (`e2e/config.json`, kept equal to the servers the Features always configure), so an unused server shows `0`; plus the built-in tool counts. From the agent's own session logs. |

A report that says **Verifier not calibrated** has no passing calibration for its verifier hash (prompts, verifier/review models, review criteria, acceptance criteria). Run `calibrate` before trusting acceptance and review.

Variance is large between identical runs. Compare rates and medians, never single trials.
`inconclusive` means the spread is bigger than the difference.

### Internal checks

`e2e/selftest/checks.mjs` reads them from the trial folder. Customers never see them.

| Checks | Pass when |
|---|---|
| `ticket_review` | The ticket ends in `review` |
| `spec_comment`, `spec_comment_complete`, `spec_comment_condensed` | The approved spec is on the ticket, without unexpanded shell syntax, shorter than the spec file, and no comment names a spec or plan file |
| `summary_comment`, `cost_comment`, `only_allowed_comments` | The implementation summary (which mentions the end-to-end test) and the cost summary are there, and nothing else |
| `branch_naming`, `host_pushed` | Exactly one branch, named `1_<name>`, also pushed to the remote `host` |
| `pr_draft`, `pr_title_naming` | The pull request is a draft against `main`, its title starts with `1: ` |
| `e2e_performed`, `app_stopped` | The agent opened the app with Playwright, and stopped it afterwards |
| `show_me_read` | The agent read show-me's `SKILL.md` for the spec or plan review |
| `no_worktree` | No git worktree was added |
| `screenshots_filed` | The branch adds screenshots in `docs/screenshots/<branch>/` and no image elsewhere |
| `plan_discarded`, `plan_choice_recorded` | The plan is gone, and `.adw/project.json` records the choice |
| `architecture_unchanged` | `docs/architecture/` is untouched; the ticket changes no architecture |
| `only_selected_harnesses` | The demo project has the adw skill for exactly the selected harnesses |

**Pull requests.** Opening one is recorded, never sent. The file backend lets the agent leave the pull request to the human, so
a trial without one leaves `pr_draft` and `pr_title_naming` unscored, which fails nothing. The report says in how many trials
one was opened.

## Changing the test

- Task files: `e2e/tasks/_shared/` holds everything stack-neutral (ticket, stored answers, briefing, persona, acceptance
  criteria, calibration expectations, spec and summary). `e2e/tasks/<task>/` holds the seed repo (`repo/`) and the calibration
  patches. Only tracked files count.
- `e2e/config.json`: models, repetitions, thresholds, rubric, the MCP servers counted in the report. Treat any change as a
  deliberate comparison.
- Acceptance criteria (`acceptance-criteria.md`) describe observable behaviour only: no endpoints, parameters or field names, and only what the briefing (`briefing.md`) communicates or what follows unambiguously from the ticket.
- Any change to the criteria, the verifier or review prompt, their models or `review.criteria` changes the verifier hash: run `calibrate`, and keep the calibration variants (`calibration/*.patch`, `expected.json`) in step with the criteria.
- Never add checks on superpowers internals: path names, TDD order, review steps.

`npm test` runs the unit tests (`e2e/lib`, `e2e/local`, `e2e/selftest`).
