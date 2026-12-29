---
name: e2e-run
description: Use when asked to run the ai-dev-workflow E2E self-test (e2e/run.mjs) for one or more harnesses — claude-code, codex, opencode, vibe — and report how the result compares with the previous run.
---

# E2E run

## Overview

Runs `node e2e/run.mjs run` for the given harnesses, then presents one short overview against
the previous run that links to the detailed documents. Details stay in the documents; the
overview says only what changed and what needs a look. Reference: `docs/adw-e2e/README.md`.

## Before the run

- Live runs use the user's subscription quota (Claude for the simulated user, verifier and
  review; ChatGPT for codex). The skill being invoked is the go-ahead for the named harnesses
  only. A full run of one harness (both tasks, 3 trials each) takes about 1–3 h.
- One harness per 5-hour limit window. For several harnesses, run the first and ask before the
  next one.
- One trial at a time: `run` works through its harnesses and tasks one after the other. Never start a second `run`,
  `verify` or `calibrate` while one is running.
- The base image must exist: `node docker/build.mjs base`, again after a change in `docker/base/`. The run builds everything
  else from this checkout, changed Features included.
- `git status` clean: the run records the commit, and only results whose commit is on `main` are
  baselines.

## Commands

From the repo root, one harness at a time:

```bash
node e2e/run.mjs preflight --harness <h>                 # foreground; stop if it fails
node e2e/run.mjs run --harness <h>                       # background, wait for the exit notification
node e2e/run.mjs run --harness <h> --task demo-todo --repetitions 1   # only when the user asks for a quick run
```

If the permission classifier blocks `run`, give the user the line to type: `! node e2e/run.mjs run --harness <h>`.

The run prints `results: docs/adw-e2e/<ts>` and writes `compare.md` per task when a baseline
exists. No `compare.md`: find the newest earlier non-aborted `docs/adw-e2e/*/<task>/<h>/` and run
`node e2e/run.mjs compare <thatDir> <newDir>`; label that baseline "not on main".
Exit code 1 means that something was aborted, unjudged or not stored; the messages say what. An unjudged trial (a judge
failed) needs no new run: `node e2e/run.mjs verify <newDir>`.

## After the run

Read `summary.md`, then per task `compare.md` and `report.md`. For every failed check or failed
criterion, open the trial's evidence, and for a short or failed trial also the trial folder
`e2e/jobs/<ts>/<harness>/<task>/.adw/e2e/1/runs/<time>/<harness>/<trial>/`: `answerer.jsonl` and `agent/` (the
session logs) show whether the simulated user or the agent went wrong, `verifier.jsonl` and `review.jsonl` how a
verdict came about. A defect of the simulated user is not an agent failure. `pr_draft` and `pr_title_naming` are unscored
in a trial without a pull request; that is no failure. A baseline is not comparable when it is `aborted`, uncalibrated,
or has an unjudged trial.

## Overview report

Present exactly these parts, in this order, and nothing else:

1. **Heading:** `E2E <ts> · <harnesses> vs <baseline ts>`
2. **Table**, one row per task × harness:
   `| Task | Harness | Reward (base → now) | Verdict | Changed signals | MCP calls | Errors |`
   Verdict from `compare.md`; changed signals are at most three from its Signals table, as
   `name base → now`; MCP calls from the new `report.md` (`serena 0 · playwright 44 · context7 0`),
   `—` when the report has no MCP usage section.
3. **Bottom line:** one sentence: better, worse or unchanged, and what drove the verdict.
4. **Worth a look:** at most three bullets, each with the trial id and a link to its evidence:
   failed checks or criteria, defects of the simulated user, aborted or uncalibrated runs, a non-comparable
   baseline. Write `none` when nothing needs a look.
5. **Details:** `[summary](docs/adw-e2e/<ts>/summary.md)` and per row
   `[report](…/report.md) · [compare](…/compare.md)`, as full repo-relative links.

Then ask whether to commit `docs/adw-e2e/<ts>/` and whether to run the next harness.

## Common mistakes

| Mistake | Fix |
|---|---|
| Treating `worse` as a regression of the workflow | Read which signals drove it; 3 trials are noisy, compare rates and medians |
| Shortened paths (`.../report.md`) | Full repo-relative links, so they open |
| Deleting an `aborted` result silently | Say so in "Worth a look"; rerun after the limit resets |
