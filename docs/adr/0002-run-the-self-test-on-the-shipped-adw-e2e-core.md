# ADR-0002: Run the self-test on the shipped `adw e2e` core

Accepted · 2026-12-29 · #208

## Decision
A run of this repo's E2E self-test (`node e2e/run.mjs`) is an `adw e2e` run on a demo project set up with `adw init`. The shipped core (`e2e/local/`, `e2e/lib/`) scores outcomes only; checks of the `adw` skill's internal steps live in `e2e/selftest/`, which reads them from the run folder afterwards and is never shipped. Harbor, its Python agents and the Gitea sidecar are removed.

## Why
- Two run paths, Harbor for us and our own Node code for customers, meant double maintenance of containers, logins, session and simulated user.
- The self-test did not exercise what customers run, so it could not find defects there.
- Customers care about quality, tokens, cost and time, not about the steps `adw` takes; we need both.
- Harbor brought Python and uv into a repo that otherwise needs only Node and Docker.

## Options
- **Evaluate internals after the run (chosen):** the core knows no internal checks. It must write down what can only be observed live (`facts.json`).
- Plug the checks into the core: one pass, rejected because the core would keep an interface that only the self-test uses.
- Always check and hide the result from customers: the smallest change, rejected because the internals would ship and every new check would touch customers.

## Consequences
- The core has no branch for "is this the self-test?" and imports nothing from `e2e/selftest/`; `package.json` `files` lists nothing from there.
- A defect in the core now shows up in the self-test and is fixed for both.
- Runs use the `file` ticketing backend only: the Gitea instructions and a real pull request host have no E2E coverage. Opening a pull request is covered through fake `gh`, `tea` and `az`.
- Results from Harbor runs are never picked as a baseline automatically; an explicit `compare` against them works.
- The first interactive setup and the drafting of acceptance criteria are covered by unit tests only.

## Evidence
- `e2e/selftest/`, `e2e/local/cli.mjs` (`runE2e`), `e2e/local/package.test.mjs` (what ships).
- `docs/adw-e2e/README.md`: how to run the self-test; `docs/e2e-testing.md`: the customer command.
- Ticket #208.
