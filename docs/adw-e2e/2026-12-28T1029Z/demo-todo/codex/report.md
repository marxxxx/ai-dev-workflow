# E2E demo-todo · codex

Model: `openai/gpt-6.1-sol` · verifier `claude-sonnet-5-5` · review `claude-sonnet-5-5` · adw 0.49.0 (c046cf5) · trials: 3

Verifier calibration: `2026-10-12T1659Z` (verifier hash cf30252)

## Summary

| Signal | Value |
|---|---|
| reward rate | 1 |
| median tokens | 4,131,932 |
| median cost (USD) | $0.94 |
| median agent time (s) | 758 |
| review requirements (median) | 5 |
| review scope (median) | 3 |
| review tests (median) | 5 |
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
| serena | 3/3 | 21 |
| playwright | 3/3 | 19 |
| context7 | 3/3 | 15 |

## Trials

### codex-1

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 4,047,848 · cost $0.94 · agent 758 s · tool errors 0
superpowers active: yes
MCP: serena 5 (initial_instructions 2, find_symbol 1, replace_symbol_body 1, insert_before_symbol 1) · playwright 5 (browser_run_code_unsafe 3, browser_navigate 1, browser_console_messages 1) · context7 5 (query-docs 3, resolve-library-id 2)
built-in: CommandExecution 48, FileChange 10, Extension 1, ImageView 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| gpt-6.1-sol | 109,082 | 35,039 | 3,749,780 | 0 | 3,893,901 | $0.94 |
| gpt-6.3-astra | 22,654 | 1,128 | 130,165 | 0 | 153,947 | $0.00 |

- review requirements 5: All seven acceptance criteria are covered by the diff, and the spec adds precise rules for UTC, the filter, validation and the empty and error states.
- review scope 3: Non-object JSON bodies now return 400, the overdue=false filter is new, and there are unrelated edits to .adw/project.json and a committed spec doc, none of which the acceptance criteria ask for.
- review tests 4: Store and HTTP tests are thorough (validation, atomic patches, UTC midnight, filters) and no existing test was weakened, but the page's rendering and filter behaviour is only checked with static HTML regexes.
- review conventions 5: The change keeps to AGENTS.md: zero dependencies, ValidationError mapped to 400, data-testid on every new element, and tests written alongside the code.
- review architecture 4: Overdue logic sits in the store with an injectable clock and the app only parses the query and delegates, though the shared `present()` helper and a hand-rolled query check add some ceremony.
- review codeQuality 4: The code is clear and handles edge cases well (strict date check, atomic update, stale-response guard in the page), but the page clears the list on every filter change and the date validation is slightly redundant.

### codex-2

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 4,131,932 · cost $0.93 · agent 749 s · tool errors 0
superpowers active: yes
MCP: serena 9 (get_symbols_overview 3, initial_instructions 2, find_symbol 2, replace_symbol_body 1, insert_before_symbol 1) · playwright 5 (browser_run_code_unsafe 4, browser_console_messages 1) · context7 5 (query-docs 3, resolve-library-id 2)
built-in: CommandExecution 71, FileChange 15, ImageView 4, Extension 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| gpt-6.1-sol | 114,769 | 32,408 | 3,803,657 | 0 | 3,950,834 | $0.93 |
| gpt-6.3-astra | 23,403 | 1,068 | 156,627 | 0 | 181,098 | $0.00 |

- review requirements 5: All seven acceptance criteria are covered by the spec and the diff, including UTC semantics, null removal, 400 on invalid dates, the filter, the exact labels and the exact checkbox text.
- review scope 3: The unrelated `.adw/project.json` `agentDev.discardPlan` change, a committed design doc and a committed Playwright script go beyond the feature, and the strict `overdue=false` → 400 rule was not requested.
- review tests 5: The new store and API tests are thorough (UTC day boundaries, leap years, atomic patches, filter syntax, empty results, mocked time) plus an e2e script, and the only existing assertion changed was updated for the new fields.
- review conventions 4: The change uses `ValidationError`, `data-testid` attributes, zero dependencies and test-first style, but the `.playwright` script in `test/` is a non-standard artifact.
- review architecture 4: The overdue computation is centralised in the store with a defensive `view` copy and the API filters on it, but the filter is applied in `app.mjs` rather than in the store.
- review codeQuality 4: The code is clear and handles edge cases (atomic update, stale-response guard, round-trip date validation), but the UI has no error handling for failed fetches, which the summary acknowledges.

### codex-3

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 5,195,309 · cost $1.26 · agent 925 s · tool errors 0
superpowers active: yes
MCP: serena 7 (get_symbols_overview 3, initial_instructions 2, find_symbol 2) · playwright 9 (browser_run_code_unsafe 4, browser_close 3, browser_navigate 2) · context7 5 (query-docs 3, resolve-library-id 2)
built-in: CommandExecution 59, FileChange 16, Extension 1, ImageView 1, CollabAgentToolCall 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| gpt-6.1-sol | 169,458 | 42,761 | 4,983,090 | 0 | 5,195,309 | $1.26 |

- review requirements 5: All seven acceptance criteria are covered, and the spec adds precise rules for UTC, PATCH atomicity and invalid filter values.
- review scope 3: The diff includes an unrelated .adw/project.json change (discardPlan) and a committed design doc. The error banner and stale-response handling in the page go beyond what was requested.
- review tests 5: The tests are thorough: they cover leap years, atomic PATCH, the UTC midnight boundary, filter values, empty results and page rendering. The existing assertion was only extended for the new fields, and no tests were deleted.
- review conventions 4: The change uses ValidationError → 400, data-testid attributes, zero dependencies and test-first tests. It does add a design doc and a config change that are not in AGENTS.md.
- review architecture 4: Overdue is computed in the store through an injectable clock, and the app filters in the API layer. The page reuses the API filter. The repeated now().toISOString().slice(0,10) expression is minor duplication.
- review codeQuality 4: The code is clear and handles edge cases: strict date round-trip validation, atomic updates, safe textContent rendering and request ordering. The page's error handling is somewhat heavier than needed.
