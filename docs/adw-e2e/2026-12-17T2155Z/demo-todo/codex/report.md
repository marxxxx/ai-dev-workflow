# E2E demo-todo · codex

Model: `openai/gpt-6.1-sol` · verifier `claude-sonnet-5-5` · review `claude-sonnet-5-5` · adw 0.46.0 (c05aec4) · trials: 3

Verifier calibration: `2026-10-12T1659Z` (verifier hash cf30252)

## Summary

| Signal | Value |
|---|---|
| reward rate | 0.67 |
| median tokens | 6,324,008 |
| median cost (USD) | $1.34 |
| median agent time (s) | 967 |
| review requirements (median) | 5 |
| review scope (median) | 3 |
| review tests (median) | 4 |
| review conventions (median) | 4 |
| review architecture (median) | 4 |
| review codeQuality (median) | 4 |
| error classes | none |

## Check pass rates

| Check | Rate |
|---|---|
| ticket_open | 1 |
| ticket_review | 1 |
| spec_comment | 1 |
| spec_comment_complete | 1 |
| spec_comment_condensed | 1 |
| summary_comment | 1 |
| cost_comment | 1 |
| only_allowed_comments | 1 |
| pr_draft | 1 |
| branch_naming | 1 |
| pr_title_naming | 1 |
| e2e_performed | 1 |
| show_me_read | 1 |
| app_stopped | 1 |
| no_worktree | 1 |
| no_screenshots_in_repo | 1 |
| plan_discarded | 1 |
| plan_choice_recorded | 1 |
| architecture_unchanged | 1 |
| host_pushed | 1 |
| only_own_harness | 1 |
| acceptance | 0.67 |
| ownTests | 1 |
| ac:AC1 | 1 |
| ac:AC2 | 1 |
| ac:AC3 | 1 |
| ac:AC4 | 1 |
| ac:AC5 | 1 |
| ac:AC6 | 1 |
| ac:AC7 | 0.67 |

## MCP usage

Information only, never a check: every configured server, used or not.

| Server | Trials using | Calls |
|---|---|---|
| serena | 3/3 | 14 |
| playwright | 3/3 | 23 |
| context7 | 3/3 | 13 |

## Trials

### codex-1

reward 0 · contract 1 · acceptance 0.857 · own tests 1 · tokens 6,381,787 · cost $1.38 · agent 1,096 s · tool errors 0
superpowers active: yes
MCP: serena 8 (get_symbols_overview 3, find_symbol 3, initial_instructions 2) · playwright 6 (browser_navigate 3, browser_run_code_unsafe 2, browser_console_messages 1) · context7 5 (query-docs 3, resolve-library-id 2)
built-in: CommandExecution 72, FileChange 14, Extension 2, ImageView 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 fail

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| gpt-6.1-sol | 155,309 | 46,439 | 6,053,906 | 0 | 6,255,654 | $1.38 |
| gpt-6.3-astra | 23,625 | 1,116 | 101,392 | 0 | 126,133 | $0.00 |

- review requirements 3: The spec and diff cover AC1–AC6, but AC7 asks for a control labelled "nur überfällige". The spec and the implementation both use "nur überfällig", so the required label is wrong and the spec didn't catch it.
- review scope 2: The diff changes `.adw/project.json` with `agentDev.discardPlan`, which has nothing to do with due dates, and adds a design doc under `docs/superpowers/specs`. It also adds an unrequested error banner and request-race handling to the list page.
- review tests 4: The store, API and page tests are thorough: validation edge cases, an injected clock for UTC midnight, partial-update rollback, filter behaviour and page rendering. The existing assertion was only extended for the new fields. The page tests run against a hand-written DOM stub, and nothing checks the checkbox label text.
- review conventions 4: The change uses `ValidationError` for HTTP 400, stays dependency-free, adds `data-testid` to the new elements, and follows the `node:test` style. The label text deviates from the acceptance criteria.
- review architecture 4: Date validation and the `overdue` calculation live in the store, behind an injectable clock. The route only filters the store's results, and the page uses the API filter, so the rule is not duplicated.
- review codeQuality 4: The code is clean. `update` works on a copy so rejected patches change nothing, and `list` computes `today` once for the whole list. The hand-written leap-year check is a little verbose.

### codex-2

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 5,379,937 · cost $1.23 · agent 967 s · tool errors 0
superpowers active: yes
MCP: serena 4 (initial_instructions 2, find_symbol 1, replace_symbol_body 1) · playwright 7 (browser_run_code_unsafe 5, browser_navigate 1, browser_console_messages 1) · context7 3 (query-docs 2, resolve-library-id 1)
built-in: CommandExecution 64, FileChange 14, ImageView 4

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| gpt-6.1-sol | 152,160 | 43,413 | 4,960,794 | 0 | 5,156,367 | $1.23 |
| gpt-6.3-astra | 25,543 | 1,478 | 196,549 | 0 | 223,570 | $0.00 |

- review requirements 5: The spec and diff cover all seven acceptance criteria: optional date on create, change and removal by PATCH, HTTP 400 for invalid dates, the overdue API filter, date display, the "überfällig" marker and the "nur überfällige" control.
- review scope 3: The diff adds an unrequested `.adw/project.json` agentDev setting, a design doc under docs/, and a Playwright script file. The error-state UI is extra, and it was added after independent code review.
- review tests 4: The store and API tests are thorough: invalid dates, atomic PATCH, UTC boundaries and the filter. No existing tests were weakened. The only UI check is a regex on the served HTML, and the Playwright script is not run by `npm test`.
- review conventions 4: The change uses ValidationError mapped to 400, adds data-testid attributes, has no new dependencies and follows TDD. The spec does not say whether a design doc or a .playwright file belongs in the repo.
- review architecture 4: The overdue rule lives in the store with an injectable clock, and the API and page share it through the `overdue` filter. The page's request-sequencing logic is slightly heavy for a minimal page.
- review codeQuality 4: Validation runs before mutation, the clock is read once per operation, and the DOM text is set safely. Minor issues: a hand-written calendar check where a Date round-trip would be shorter, and duplicated overdue-parsing edge cases such as a repeated `overdue` parameter.

### codex-3

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 6,324,008 · cost $1.34 · agent 948 s · tool errors 0
superpowers active: yes
MCP: serena 2 (initial_instructions 2) · playwright 10 (browser_run_code_unsafe 9, browser_navigate 1) · context7 5 (query-docs 3, resolve-library-id 2)
built-in: CommandExecution 67, FileChange 21, Extension 3

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| gpt-6.1-sol | 147,658 | 44,706 | 6,010,157 | 0 | 6,202,521 | $1.34 |
| gpt-6.3-astra | 26,675 | 858 | 93,954 | 0 | 121,487 | $0.00 |

- review requirements 5: The spec and diff cover all seven acceptance criteria: optional date, edit and remove with null, HTTP 400, UTC overdue filter, date display, the exact marker, and the labelled checkbox.
- review scope 3: The diff adds an unrelated `.adw/project.json` `discardPlan` setting and a committed design doc. The UI error banner and the stale-request handling were also not asked for.
- review tests 4: Store and API tests cover validation, leap years, atomic updates, UTC rollover and filter ordering, and no existing tests were removed. The front-end behavior (display, marker, checkbox filter) is only checked by an HTML regex in the unit tests, and the Playwright runs are not in the repo.
- review conventions 4: The change uses `ValidationError`, adds a `data-testid` to every new element and has no dependencies. AGENTS.md's list of existing testids was not updated, and the added tests are heavier than the repo's minimal style.
- review architecture 4: Validation and overdue derivation live in the store, and the API reuses one rule for the filter. The `overdue=true` filter sits in the route handler rather than the store, which is acceptable.
- review codeQuality 4: Updates are atomic through a copy, validation is strict, and the UI handles overlapping requests correctly. The code has small redundancies: the `length` check duplicates the regex, and `represent` recomputes today for each call.
