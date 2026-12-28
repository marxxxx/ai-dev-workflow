# E2E demo-todo · vibe

Model: `mistral-large-4-0` · verifier `claude-sonnet-5-5` · review `claude-sonnet-5-5` · adw 0.49.0 (26be335) · trials: 3

Verifier calibration: `2026-10-12T1659Z` (verifier hash cf30252)

## Summary

| Signal | Value |
|---|---|
| reward rate | 1 |
| median tokens | 6,039,081 |
| median cost (USD) | — |
| median agent time (s) | 789 |
| review requirements (median) | 5 |
| review scope (median) | 4 |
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
| serena | 0/3 | 0 |
| playwright | 3/3 | 51 |
| context7 | 0/3 | 0 |

## Trials

### vibe-1

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 6,288,883 · cost — · agent 1,484 s · tool errors 6
superpowers active: yes
MCP: serena 0 · playwright 27 (browser_evaluate 12, browser_click 5, browser_snapshot 3, browser_navigate 2, browser_take_screenshot 2, browser_console_messages 2, browser_close 1) · context7 0
built-in: file_system.bash 60, file_system.read_file 20, file_system.edit 10, skill.read 6, file_system.write_file 5, vibe.todo 5, search_tool_functions 5, process.start 5, process.stop 3, agents.spawn 2, self.wait 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

- review requirements 5: The spec and diff cover all seven acceptance criteria: optional dueDate, change and clear via PATCH, 400 on invalid dates, the overdue filter, due date display, the 'überfällig' marker and the 'nur überfällige' control.
- review scope 4: The feature code stays in scope, but the diff also includes an unrelated .adw/project.json change (agentDev.discardPlan) and a committed design doc under docs/superpowers.
- review tests 4: API tests cover validation, leap years, clearing the date, the overdue boundary, done todos, atomic patch rejection and the filter. The UI filter and rendering are only checked with HTML regexes in the unit tests, because they were exercised by hand in Playwright. Existing assertions were updated for the new fields, not weakened.
- review conventions 4: It uses ValidationError → 400, adds data-testid on the new elements, stays zero-dependency and follows TDD. One line in the tests is long.
- review architecture 4: Validation and overdue computation live in the store and the filter in the route handler, which matches the existing layering. The UI filter is client-side on data already loaded, as the spec says.
- review codeQuality 4: The code is clear, the Date.UTC round-trip handles impossible dates, and update validates the whole patch before applying it. Minor nits: the date check is duplicated in add and update (error message and check), and `typeof` for undefined or non-string types is handled implicitly.

### vibe-2

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 6,039,081 · cost — · agent 789 s · tool errors 1
superpowers active: yes
MCP: serena 0 · playwright 12 (browser_evaluate 3, browser_console_messages 2, browser_take_screenshot 2, browser_click 2, browser_navigate 1, browser_snapshot 1, browser_close 1) · context7 0
built-in: file_system.bash 62, file_system.edit 14, file_system.read_file 13, skill.read 6, file_system.write_file 4, vibe.todo 4, search_tool_functions 3, process.start 1, process.stop 1, agents.list_configs 1, agents.spawn 1, self.wait 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

- review requirements 5: The spec and diff cover all seven acceptance criteria: optional date, change and removal, 400 on invalid dates, the overdue filter, the due date on the list page, the "überfällig" marker and the "nur überfällige" control.
- review scope 3: The feature work stays in scope, but the diff also changes .adw/project.json (discardPlan) and commits a design doc under docs/superpowers/specs, which the ticket did not ask for.
- review tests 4: API tests cover calendar edge cases, the clear-with-null path, today and done not being overdue, the filter and atomic PATCH, and the one changed existing assertion only adds the new fields. The UI tests only regex-match the HTML source, so the rendering, marker and filter behaviour are never exercised.
- review conventions 4: It follows AGENTS.md: no dependencies, ValidationError maps to 400, new elements carry data-testid, and tests are written in the existing style. The committed spec doc is an extra artifact.
- review architecture 4: Validation and the overdue rule live in the store, a single toResponse is reused across the routes, and the page only renders the server-computed flag. The filter parsing in app.mjs and the store's list({overdue}) split is slightly redundant but fine.
- review codeQuality 4: The code is readable, the strict date round-trip check is correct, and PATCH validates the whole patch before applying it. Minor nits: isOverdue is exported without being used elsewhere, and the render() race on rapid filter toggles is not handled.

### vibe-3

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 2,588,788 · cost — · agent 488 s · tool errors 1
superpowers active: yes
MCP: serena 0 · playwright 12 (browser_evaluate 3, browser_take_screenshot 2, browser_console_messages 2, browser_click 2, browser_navigate 1, browser_snapshot 1, browser_close 1) · context7 0
built-in: file_system.bash 33, file_system.read_file 9, file_system.edit 7, vibe.todo 4, skill.read 3, file_system.write_file 3, search_tool_functions 2, process.list 2, process.start 1, process.stop 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

- review requirements 5: The spec and diff cover all seven acceptance criteria: create, change and clear a due date, 400 on invalid dates, the overdue filter, due date shown in the list, the überfällig marker, and the 'nur überfällige' toggle.
- review scope 4: There are no extra features, but the diff also adds a design-spec doc and an unrelated `.adw/project.json` agentDev setting, which are workflow artifacts outside the ticket.
- review tests 4: API tests cover the valid, invalid, overdue, done, today, null-clearing and filter cases, and the one existing assertion was extended rather than weakened. The UI has only string-match checks on the served HTML and no test of the toggle or marker behaviour.
- review conventions 4: The change uses `ValidationError` for 400s, adds `data-testid` attributes as AGENTS.md requires, and has no dependencies. Whether tests were written first can't be told from the diff.
- review architecture 4: Validation lives in the store and the computed `overdue` in a single `view()` helper in the app layer. `view()` is applied consistently to every todo response, and the filtering is client-side, in line with the spec.
- review codeQuality 4: The code is clear and the date check is correct, including the Date.UTC round trip. One edge case: a PATCH with `done` plus an invalid `dueDate` applies `done` before the 400 is thrown, so the update is partial.
