# One core for `adw e2e` and the self-test

Ticket: marxxxx/ai-dev-workflow#208 · approved 2026-12-29

Supersedes the "Follow-up: migrate the Harbor self-test" section of
`2026-10-19-adw-e2e-local-design.md`, whose main decisions it keeps (file backend only, Harbor removed).

## Intent

There are two ways to run the `adw` skill end to end. The self-test (`e2e/run.mjs`) goes through Harbor, Python agents and a
throwaway Gitea; the customer feature `adw e2e` (`e2e/local/`) has its own Node code for containers, logins, session and
simulated user. Judges, metrics, report and compare are shared already. Two run paths mean double maintenance, and the
self-test never exercises what customers run.

After this change a self-test run **is** an `adw e2e` run on a demo project. Two audiences, one run:

- **Customers** care about the outcome: quality, tokens, cost, duration. adw's internal steps are not their concern.
- **We** also need the internals: was the spec posted, show-me read, the plan discarded, and so on.

## Goals

- One implementation of sandbox, container, logins, session, simulated user and judging.
- Every self-test covers `adw init`, `--ticket-file`, the run, the judges and the run record as a customer gets them.
- `adw e2e` reports outcomes only. The internals are evaluated by the self-test, from the run folder, after the run.
- Harbor, uv, Python and Gitea are gone from `e2e/`.

## Non-goals

- No coverage of `ticketing-gitea.md` or of a real PR host in E2E runs (decided: file backend only). Opening a PR stays
  covered through the fake `gh`/`tea`/`az`.
- The interactive first-run questions and the drafting of acceptance criteria stay covered by unit tests only.
- No command to re-evaluate the internals of old runs. The evaluation takes a trial folder, so one can be added later.
- No change to the `adw` skill itself.

**This has failed if** customers see internal checks or a reward that depends on them, or if the core contains a branch that
asks "is this the self-test?".

## Approaches

1. **Evaluate afterwards (picked).** The self-test calls the function behind `adw e2e`, then reads the internals from the run
   folder. The core knows no internals and none ship. Cost: the core must write down what can only be observed live.
2. Plug the checks into the core. One pass, but the core keeps an interface only the self-test uses.
3. Always check, hide from customers. Smallest change, but internals stay in the customer package and every new check
   touches customers.

## Design

```text
e2e/run.mjs (self-test)                         npx @strobl_dev/adw e2e (customer)
  build demo project: seed + adw init                      │
        └──────────────► runE2e(opts, deps) ◄──────────────┘      e2e/local + e2e/lib, shipped
                          sandbox → agent → own tests → judges
                          → <run folder>: run.json, report.md, per trial: work/, *.git, agent logs, facts.json
        ┌────────────────────────┘
  evaluate internals → contract, strict reward                    e2e/selftest, not shipped
  → docs/adw-e2e/<ts>/<task>/<harness>/, compare, summary
```

### Core (`e2e/local`, `e2e/lib`)

- `runE2e` returns `{ code, runDir }`; `main` turns that into the exit code.
- `run.json` has no `contract` and no `checks`. The reward is acceptance and own tests. `record.mjs`, `report.mjs`,
  `summary.mjs` and the terminal summary show contract lines only for a record that has them.
- **No branch delivered.** When the agent pushed no branch or several, acceptance is 0 as today, and report and terminal say
  so in plain words. Error class: `no-branch`.
- **`facts.json`** per trial: `appPort` and `appListening`, the only live observations. Everything else the internals need
  stays readable afterwards in `work/` (ticket file, `.git/adw-e2e/pr.jsonl`, worktrees, leftover plans), the bare remotes and
  the agent logs. `collectSandbox` keeps only what the judges need.
- **`host` remote.** A real dev container has one and the skill pushes to it, but the sandbox has none. `createSandbox` adds a
  second bare repository as `host`, mounted like `origin`. Branch detection keeps reading `origin` only.
- **A failed judge no longer aborts the run.** The trial stays unjudged, the remaining repetitions still run, and the run is
  not comparable, so it is no customer baseline. Today it aborts and wastes the repetitions left. Quota still aborts.
- **Judging becomes a module.** The judge containers and argument builders move out of `cli.mjs`, so that `verify` and
  `calibrate` judge in the same containers as a trial.
- `contract.mjs` is split: the helpers for the "End-to-end testing" section stay, the checks move to the self-test. So do
  `showMeRead` and `e2ePerformed` from `metrics.mjs`.

### Self-test (`e2e/run.mjs`, new `e2e/selftest/`)

Commands keep their names: `preflight`, `run`, `verify`, `calibrate`, `compare`, `report`. For each harness and task, `run`:

1. **Builds the demo project** in `e2e/jobs/<ts>/<harness>/<task>/`: the task's tracked seed files, `git init`, then
   `adw init --answers` with the file backend, the container enabled and the harnesses set. The Features in its
   `devcontainer.json` point to the copies in this checkout (`localizeFeatures`, `copyFeatures`) on the local base image, and
   harness versions are this checkout's pins, not the newest ones `init` looks up.
2. **Configures it like a customer** with the `e2e` block in `.adw/project.json` (models, roles, test command, language),
   filled from `e2e/config.json`. The project is committed.
3. **Adds `answers.json` and `acceptance.md`** to `.adw/e2e/1/` uncommitted, so the agent cannot find them in the history.
4. **Calls `runE2e`** with `HEAD 1 <harness> --ticket-file … --no-input --repetitions n`. Only existing `deps` are set:
   environment, home (staged login copies) and `askHuman`.
5. **Evaluates the internals** of each trial, adds `checks` and `contract`, applies the strict reward (all checks, own tests,
   acceptance), and writes the result with evidence to `docs/adw-e2e/<ts>/<task>/<harness>/`.
6. **Compares** with the baseline, then removes the images it built. Containers and volumes are removed by the core.

**Unexpected questions.** `answers.json` covers the briefing of today's `instruction.md`, spec approval included. For anything
else `askHuman` calls the persona: one model call that knows `persona.md` and the briefing. The answer is stored in the
throwaway project only, so later repetitions of that run replay it, as for a customer. It never reaches the repository; the
result keeps it as evidence and reports the number of such questions.

**Harnesses.** The judges stay on Claude, and every role must run in the project's image. The demo project therefore selects
the agent's harness plus `claude-code`. The check `only_own_harness` becomes `only_selected_harnesses`: the seed commit holds
the adw skill for exactly the selected ones.

**Checks.** Names stay as in the Harbor results, so old and new runs can still be compared by hand. All of them are kept with
these exceptions: `ticket_open` goes (the file backend has only a status), `only_own_harness` is renamed as above.
`screenshots_filed` and `architecture_unchanged` stay strict, because they fit the demo ticket.

**Pull request checks.** The file backend's instructions let the agent leave the PR to the human when it sees no git host. A
trial without any PR therefore leaves `pr_draft` and `pr_title_naming` unchecked (`null`, fails nothing), and the report says in
how many trials a PR was opened. A PR that is no draft or is misnamed fails.

**Failures.** `quota` stops the whole self-test, as today. A trial whose judge failed stays unjudged and `verify` can judge it
later. Any other error aborts that task and harness, marks the result and moves on to the next.

**Baseline.** Results from Harbor (fingerprint has `harbor`) are never picked automatically and cannot be re-verified. An
explicit `compare` against them works. Aborted results are never a baseline. Results in which the persona answered are allowed:
a simulated user always improvises a little. Questions that keep coming up move into the tracked `answers.json` by hand.
The fingerprint drops `harbor` and records commit, dirty state, skill hashes, the
pinned ACP versions and the hash of the e2e code.

### Removed

`e2e/agents/`, `e2e/lib/harbor.mjs`, the Harbor and task-image parts of `preflight.mjs`, `postverify.mjs`, `tasks.mjs`,
`fingerprint.mjs` and `secrets.mjs`, the `_shared/` mirroring with its `.gitignore` entries, `task.toml`, the task Dockerfiles,
compose, Gitea and seed scripts, `tests/verify.mjs`, `instruction.md`, `bridge-prompt.md`. The checks in `tests/checks.mjs` and
`e2e/local/contract.mjs` merge into one module, which ends the duplicated code.

### Settings with no direct counterpart

- Claude's subagent model: `CLAUDE_CODE_SUBAGENT_MODEL` through `e2e.env`.
- Codex's `high` reasoning effort: the demo project's own Codex config, if Codex reads it in a trial; otherwise Codex's
  default, recorded in the result.
- Claude's 20-dollar budget: dropped. The turn timeout and the turn limit bound a trial.

## Upgrade and docs

- Nobody uses `adw e2e` yet (decided): no version note, no migration, no compatibility code for older `adw e2e` runs. The
  docs describe the current state only. `upgrade` has nothing to do.
- `docs/e2e-testing.md`: the "Process" row and the mentions of checks go.
- Internal docs: `AGENTS.md`, `docs/adw-e2e/README.md`, `e2e-run` skill, `docker/README.md`, code comments naming Harbor.
- `package.json` `files` follows the moved modules. A test makes sure nothing from `e2e/selftest/` ships.

## Tests and evidence

- Unit tests for the changed logic: both rewards, `no-branch`, `facts.json`, `host` remote, the check
  module on run-folder fixtures, building the demo project, persona, baseline selection.
- **Before Harbor is deleted:**
  1. `calibrate` for both tasks, because the judges now run in the project's dev container. The verifier hash includes that,
     so the old calibrations no longer count.
  2. One trial per harness and task, 8 in total, compared with the latest Harbor results. Every failed check or criterion is
     traced to its cause in the logs. Migration defects are fixed and that trial repeated; agent variance, and failures Harbor
     showed too, do not block. OpenCode has only a weak reference: one Harbor trial per task from 2026-12-11, both failing
     `e2e_performed` and `show_me_read`. Its failures are judged from the logs alone; no new Harbor runs.
- The new baseline (3 repetitions) is recorded after the merge.
- Related issues: #76 goes away with the simulated Claude user, #81 with the single set of ACP pins. #207 is checked in the
  Claude trials. Each is commented on or closed by the maintainer, not by this change.

## Agreed for the close-out

- Tested end to end by the agent: the calibration and the 8 trials above.
- Architecture decision: yes. An ADR records that the self-test runs on `adw e2e` and that Harbor and the Gitea coverage go.
- Architecture diagrams: created with the `architecture` skill (`docs/architecture/` does not exist yet).

## Left to the builder

Module boundaries inside `e2e/selftest/`, file names, the order of the work, and how the images are cleaned up, as long as a
finished run leaves no containers, volumes or images behind.

Work starts from the branch of #204 (PR #206), which changes the same files.
