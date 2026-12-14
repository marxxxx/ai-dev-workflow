# E2E demo-todo-dotnet · codex

Model: `openai/gpt-6.1-sol` · verifier `claude-sonnet-5-5` · review `claude-sonnet-5-5` · adw 0.44.1 (55cda11) · trials: 1

Verifier calibration: `2026-10-13T1704Z` (verifier hash cf30252)

## Summary

| Signal | Value |
|---|---|
| reward rate | 0 |
| median tokens | 6,353,290 |
| median cost (USD) | $1.16 |
| median agent time (s) | 1,166 |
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
| summary_comment | 0 |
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
| serena | 1/1 | 10 |
| playwright | 1/1 | 36 |
| context7 | 1/1 | 6 |

## Trials

### codex-1

reward 0 · contract 0.9474 · acceptance 1 · own tests 1 · tokens 6,353,290 · cost $1.16 · agent 1,166 s · tool errors 0
superpowers active: yes
MCP: serena 10 (find_symbol 4, replace_symbol_body 3, initial_instructions 2, get_symbols_overview 1) · playwright 36 (browser_evaluate 16, browser_click 8, browser_navigate 6, browser_take_screenshot 6) · context7 6 (query-docs 4, resolve-library-id 2)
built-in: CommandExecution 130, FileChange 17, Extension 2, ImageView 1, CollabAgentToolCall 1

Failed checks: summary_comment
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| gpt-6.1-sol | 97,502 | 36,517 | 6,002,304 | 0 | 6,136,323 | $1.16 |
| gpt-6.2-astra | 30,184 | 1,311 | 185,472 | 0 | 216,967 | $0.00 |

- review requirements 5: All seven acceptance criteria are covered by the spec and the diff, including PATCH presence/null semantics, the 400 validation cases, and the UTC overdue rule.
- review scope 3: The diff adds a design doc under docs/ and an unrelated `.adw/project.json` `agentDev.discardPlan` setting. It also adds an unrequested 400 for an invalid `overdueOnly` value, though that is part of the approved spec.
- review tests 4: Store, API and page tests cover boundaries, PATCH semantics, invalid inputs and the filter, and none were removed. The interactive checkbox toggle is only tested through Playwright, and some tests depend on the real UtcNow clock.
- review conventions 4: The change follows the data-testid, TDD and no-new-package rules and keeps the existing error shape. AGENTS.md was not updated with the new test IDs.
- review architecture 4: The overdue rule lives in one place on `Todo`, the store does the filtering, and the page keeps calling the shared store directly. The `HasDueDate` init-accessor trick is a bit awkward but contained.
- review codeQuality 4: The code is compact and handles the edge cases, using `DateOnly` and a `today` value computed once per list call. `IsOverdue` reads the clock on every access, and the PATCH presence tracking is somewhat clever.
