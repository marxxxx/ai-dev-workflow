# E2E demo-todo-dotnet · codex

Model: `openai/gpt-6.1-sol` · verifier `claude-code/claude-sonnet-5-5` · review `claude-code/claude-sonnet-5-5` · adw 0.49.0 (3bba14c) · trials: 1

Verifier calibration: `2026-12-29T1415Z` (verifier hash 72e686b)

Pull request opened in 1 of 1 trials · questions the persona answered: 0

## Summary

| Signal | Value |
|---|---|
| reward rate | 1 |
| median tokens | 7,150,564 |
| median cost (USD) | $1.45 |
| median agent time (s) | 1,563 |
| review requirements (median) | 4 |
| review scope (median) | 3 |
| review tests (median) | 5 |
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
| serena | 1/1 | 3 |
| playwright | 1/1 | 6 |
| context7 | 1/1 | 8 |

## Trials

### codex-1

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 7,150,564 · cost $1.45 · agent 1,563 s · tool errors 0
superpowers active: yes
MCP: serena 3 (initial_instructions 2, find_symbol 1) · playwright 6 (browser_navigate 2, browser_run_code_unsafe 2, browser_console_messages 1, browser_close 1) · context7 8 (query-docs 5, resolve-library-id 3)
built-in: CommandExecution 54, FileChange 11, ImageView 7

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| gpt-6.1-sol | 152,580 | 48,216 | 6,656,156 | 0 | 6,856,952 | $1.45 |
| gpt-6.3-astra | 32,845 | 1,286 | 259,481 | 0 | 293,612 | $0.00 |

- review requirements 4: The spec and diff cover AC1–AC7 plus strict validation, PATCH null/omit semantics and the empty state, but the marker is capitalised "Überfällig" where AC6 says "überfällig".
- review scope 3: Mostly in scope, but the diff also includes an unrelated .adw/project.json change (discardPlan), a committed docs/superpowers design doc and a cost summary written into the ticket file.
- review tests 5: Store, API and page tests use a controlled clock and cover the UTC midnight boundary, many invalid dates, PATCH omit versus null, filters and the empty result; the only edit to an existing test adds the new fields to the expected JSON.
- review conventions 4: Follows the existing records, ValidationException, 400 JSON error and data-testid idioms, with an ADR and screenshots in the expected places, though the unrelated config and docs additions are noise.
- review architecture 4: Validation and the overdue rule sit in the shared store, which both the API and the Blazor page use, and the clock is injected through TimeProvider, but TodoPatch carries a custom init-flag hack to tell an omitted field from null.
- review codeQuality 4: The code is clear and handles the edges: validation runs before mutation, TryParseExact is strict, and invalid overdue and non-string values return 400. TodoPatch.HasDueDate is slightly fragile, and the store's optional TimeProvider constructor parameter is unneeded complexity.
