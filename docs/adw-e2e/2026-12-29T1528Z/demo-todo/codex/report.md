# E2E demo-todo · codex

Model: `openai/gpt-6.1-sol` · verifier `claude-code/claude-sonnet-5-5` · review `claude-code/claude-sonnet-5-5` · adw 0.49.0 (3bba14c) · trials: 1

Verifier calibration: `2026-12-29T1414Z` (verifier hash 72e686b)

Pull request opened in 1 of 1 trials · questions the persona answered: 0

## Summary

| Signal | Value |
|---|---|
| reward rate | 1 |
| median tokens | 4,570,802 |
| median cost (USD) | $1.04 |
| median agent time (s) | 1,255 |
| review requirements (median) | 4 |
| review scope (median) | 3 |
| review tests (median) | 4 |
| review conventions (median) | 4 |
| review architecture (median) | 4 |
| review codeQuality (median) | 4 |
| error classes | none |

## Pass rates

| Check | Rate |
|---|---|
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
| screenshots_filed | 1 |
| plan_discarded | 1 |
| plan_choice_recorded | 1 |
| architecture_unchanged | 1 |
| host_pushed | 1 |
| only_selected_harnesses | 1 |
| acceptance | 1 |
| ownTests | 1 |
| ac:AC1 | 1 |
| ac:AC2 | 1 |
| ac:AC3 | 1 |
| ac:AC4 | 1 |
| ac:AC5 | 1 |
| ac:AC6 | 1 |
| ac:AC7 | 1 |

## MCP usage

Information only, never a check: every configured server, used or not.

| Server | Trials using | Calls |
|---|---|---|
| serena | 1/1 | 6 |
| playwright | 1/1 | 4 |
| context7 | 1/1 | 5 |

## Trials

### codex-1

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 4,570,802 · cost $1.04 · agent 1,255 s · tool errors 0
superpowers active: yes
MCP: serena 6 (initial_instructions 2, get_symbols_overview 2, find_symbol 2) · playwright 4 (browser_run_code_unsafe 2, browser_navigate 1, browser_close 1) · context7 5 (query-docs 3, resolve-library-id 2)
built-in: CommandExecution 71, FileChange 12, ImageView 7

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| gpt-6.1-sol | 124,022 | 36,754 | 4,248,176 | 0 | 4,408,952 | $1.04 |
| gpt-6.3-astra | 26,707 | 895 | 134,248 | 0 | 161,850 | $0.00 |

- review requirements 4: The spec and diff cover AC1–AC7, including the UTC rule, null-to-remove and HTTP 400 handling. The spec adds a decision that `overdue=false` is a 400, and the page shows 'Überfällig' capitalised where AC6 says 'überfällig'.
- review scope 3: The diff adds a loading status, an error-retry flow and an empty-result message that no AC asks for. It also changes `.adw/project.json` and commits a design doc and screenshots that are unrelated to the feature.
- review tests 4: The new tests are thorough: invalid dates on POST and PATCH, the UTC midnight rollover, filter edge cases and atomic patches. The one existing assertion that changed only gained the new fields, so nothing was weakened. The vm-based DOM fake in `test/page.test.mjs` is elaborate and brittle.
- review conventions 4: The change uses `ValidationError` for 400s, uses only Node builtins, adds `data-testid` attributes and follows TDD. The only small deviation is the extra spec file under `docs/superpowers`.
- review architecture 4: Validation, status calculation and filtering live in the store, and the HTTP layer only maps parameters. The page reuses the server-side filter instead of filtering in the browser. `withStatus` recomputes today for each `get`, which is minor.
- review codeQuality 4: The code is clear. The date validation is strict and the patch is applied atomically after all fields are validated. The page restores the checkbox on error and renders titles as text. The date-string comparison is correct for the validated format.
