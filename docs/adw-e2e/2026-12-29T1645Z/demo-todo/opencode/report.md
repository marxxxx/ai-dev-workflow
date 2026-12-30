# E2E demo-todo · opencode

Model: `mistral/mistral-large-4` · verifier `claude-code/claude-sonnet-5-5` · review `claude-code/claude-sonnet-5-5` · adw 0.49.0 (64b7ad3) · trials: 1

Verifier calibration: `2026-12-29T1414Z` (verifier hash 72e686b)

Pull request opened in 1 of 1 trials · questions the persona answered: 0

## Summary

| Signal | Value |
|---|---|
| reward rate | 0 |
| median tokens | 4,775,827 |
| median cost (USD) | $0.54 |
| median agent time (s) | 619 |
| review requirements (median) | 5 |
| review scope (median) | 3 |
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
| show_me_read | 0 |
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
| playwright | 1/1 | 13 |
| context7 | 0/1 | 0 |

## Trials

### opencode-1

reward 0 · contract 0.95 · acceptance 1 · own tests 1 · tokens 4,775,827 · cost $0.54 · agent 619 s · tool errors 2
superpowers active: yes
MCP: serena 0 · playwright 13 (browser_snapshot 3, browser_take_screenshot 3, browser_console_messages 2, browser_click 2, browser_navigate 1, browser_wait_for 1, browser_evaluate 1) · context7 0
built-in: shell 53, read 19, edit 11, skill 6, write 5, execute 2, subagent 2, glob 1, question 1, search 1

Failed checks: show_me_read
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| mistral-large-4 | 170,709 | 49,854 | 4,555,264 | 0 | 4,775,827 | $0.54 |

- review requirements 5: The spec and the diff cover all seven acceptance criteria: optional date, change and remove, 400 on invalid input, the overdue filter, date display, the "überfällig" marker and the "nur überfällige" control. The spec also settled the boundary cases, such as due today and done todos.
- review scope 3: The change adds an unrelated `.adw/project.json` `discardPlan` setting. It also adds a PATCH atomicity refactor that no acceptance criterion asked for. The spec file and screenshots were requested.
- review tests 4: The tests cover creating, changing, removing and invalid dates (including leap days), the overdue boundaries, the filter, and the new atomic PATCH behaviour. The existing test was updated rather than weakened. The UI is checked only by regexes on the HTML, with the real behaviour covered by manual Playwright screenshots.
- review conventions 5: The change uses `ValidationError` and HTTP 400 as AGENTS.md requires, adds no dependencies, gives new UI elements `data-testid` attributes, and follows the existing `node:test` style.
- review architecture 4: Validation and the overdue computation live in the store, and the filter reuses the serialized `overdue` field. The route handler filters the full list in memory, which is acceptable at this size.
- review codeQuality 4: The code is clear. Date validation round-trips through `Date.UTC`, and PATCH validates before applying. The `toJson` helper is a small, readable addition. The date check is not tied to the `todayUtc` helper's clock, which is fine for this use.
