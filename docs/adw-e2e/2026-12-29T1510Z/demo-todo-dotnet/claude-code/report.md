# E2E demo-todo-dotnet · claude-code

Model: `claude-opus-5-5` · verifier `claude-code/claude-sonnet-5-5` · review `claude-code/claude-sonnet-5-5` · adw 0.49.0 (3bba14c) · trials: 1

Verifier calibration: `2026-12-29T1415Z` (verifier hash 72e686b)

Pull request opened in 1 of 1 trials · questions the persona answered: 0

## Summary

| Signal | Value |
|---|---|
| reward rate | 1 |
| median tokens | 5,296,396 |
| median cost (USD) | $3.07 |
| median agent time (s) | 580 |
| review requirements (median) | 5 |
| review scope (median) | 4 |
| review tests (median) | 4 |
| review conventions (median) | 5 |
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
| serena | 0/1 | 0 |
| playwright | 1/1 | 19 |
| context7 | 0/1 | 0 |

## Trials

### claude-code-1

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 5,296,396 · cost $3.07 · agent 580 s · tool errors 3
superpowers active: yes
MCP: serena 0 · playwright 19 (browser_click 5, browser_take_screenshot 4, browser_navigate 3, browser_wait_for 3, browser_close 3, browser_snapshot 1) · context7 0
built-in: Bash 46, Skill 5, Write 3, ToolSearch 2, Read 2, Agent 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| claude-opus-5-5 | 170 | 50,324 | 5,098,992 | 146,910 | 5,296,396 | $3.07 |

- review requirements 5: Every acceptance criterion (AC1–AC7) is covered by both the spec and the diff, including PATCH absent/null/value semantics, the UTC rule, the 400 cases and the UI labels.
- review scope 4: The code stays within the ticket, but the diff adds a design doc under docs/superpowers and an .adw/project.json agentDev change that the ticket did not ask for.
- review tests 4: Store and API tests cover validation, PATCH semantics, the overdue boundary, the UTC date, the filter and the page markup, and nothing was deleted or weakened; the checkbox toggle itself is only verified by hand through Playwright.
- review conventions 5: Validation uses ValidationException in TodoStore, new UI elements carry data-testid, no new packages were added, and the work follows TDD with a test clock.
- review architecture 4: The change reuses the singleton store, shares List(bool?) between the API and the page, and injects TimeProvider; the extra parameterless TodoStore constructor and storing the computed Overdue in the record are slightly awkward.
- review codeQuality 4: The code is clear and handles the edges well (strict parsing, today not overdue, done todos never overdue), but ?overdue=TRUE is accepted despite the spec's "other values → 400", and the JsonElement and DueDateChange wrapper adds some complexity.
