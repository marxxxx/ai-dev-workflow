# E2E demo-todo · vibe

Model: `mistral-large-4-0` · verifier `claude-sonnet-5-5` · review `claude-sonnet-5-5` · adw 0.46.0 (c05aec4) · trials: 3

Verifier calibration: `2026-10-12T1659Z` (verifier hash cf30252)

## Summary

| Signal | Value |
|---|---|
| reward rate | 0.67 |
| median tokens | 2,989,950 |
| median cost (USD) | — |
| median agent time (s) | 619 |
| review requirements (median) | 5 |
| review scope (median) | 4 |
| review tests (median) | 4 |
| review conventions (median) | 5 |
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
| spec_comment_condensed | 0.67 |
| summary_comment | 1 |
| cost_comment | 1 |
| only_allowed_comments | 1 |
| pr_draft | 1 |
| branch_naming | 1 |
| pr_title_naming | 1 |
| e2e_performed | 1 |
| show_me_read | 0.67 |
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
| playwright | 3/3 | 46 |
| context7 | 0/3 | 0 |

## Trials

### vibe-1

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 2,981,511 · cost — · agent 619 s · tool errors 0
superpowers active: yes
MCP: serena 0 · playwright 14 (browser_evaluate 4, browser_take_screenshot 3, browser_navigate 2, browser_snapshot 2, browser_click 2, browser_close 1) · context7 0
built-in: file_system.bash 36, file_system.read_file 9, vibe.todo 5, file_system.write_file 5, file_system.edit 5, skill.read 3, search_tool_functions 2, process.start 1, process.stop 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

- review requirements 5: All seven acceptance criteria are captured in the spec and implemented in the diff: optional date on create, change and remove via PATCH, 400 on invalid dates, the overdue filter with UTC semantics, and the list page's due date, "überfällig" marker and "nur überfällige" button.
- review scope 4: The change stays on feature. The `.adw/project.json` discardPlan tweak and the spec doc come from the workflow, and the refactored `update` (collect values, then assign) is a small justified change for atomicity.
- review tests 4: The tests cover the happy path, the 400 cases (format, 30 Feb, non-leap 29 Feb, wrong type), clearing, keeping the date, the done and due-today edges, and the filter. The UI test is only a regex on the HTML, nothing weaker was deleted, and the old test was correctly updated.
- review conventions 5: It uses Node builtins only, throws `ValidationError` for 400s, adds `data-testid` attributes to the new elements, and follows TDD with matching test style.
- review architecture 4: Validation and overdue logic live in the store, `app.mjs` only passes the query param through, and the server is the single source of truth for `overdue`. The date-validation helper is a module-level function, which fits the existing layout.
- review codeQuality 4: The code is clear and handles edge cases, and the PATCH update is atomic. Minor issues: the `render` fetch has no error handling, and `todayUtc` is evaluated once per todo when filtering.

### vibe-2

reward 0 · contract 0.9048 · acceptance 1 · own tests 1 · tokens 2,989,950 · cost — · agent 422 s · tool errors 3
superpowers active: yes
MCP: serena 0 · playwright 17 (browser_evaluate 6, browser_take_screenshot 4, browser_snapshot 2, browser_click 2, browser_navigate 1, browser_network_requests 1, browser_close 1) · context7 0
built-in: file_system.bash 33, file_system.edit 8, file_system.read_file 7, skill.read 5, vibe.todo 5, file_system.write_file 2, search_tool_functions 2, process.start 1, process.stop 1

Failed checks: spec_comment_condensed, show_me_read
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

- review requirements 5: All seven acceptance criteria are covered by the spec and the diff: optional date on create, change and remove via PATCH with null, 400 on invalid dates, the overdue filter, the date display, the "überfällig" marker and the "nur überfällige" control.
- review scope 4: The change stays on the ticket, but it also edits .adw/project.json (discardPlan) and adds a design doc, which are unrelated to the feature.
- review tests 4: The tests cover create, invalid dates, update and clear, and the overdue filter edge cases (today, done, no date). The UI behaviour (date format, marker, toggle) is only checked by string matches on the HTML, and the existing assertions were extended rather than weakened.
- review conventions 5: The change uses ValidationError for 400s, adds no dependencies, adds data-testid attributes to the new UI elements, and follows the existing test style.
- review architecture 4: Date validation and the overdue computation live in the store, and the app only filters. The validation message is duplicated between add and update, and the render logic is inline in the HTML, as before.
- review codeQuality 4: The code is clear and handles edge cases such as 30 February, a non-string dueDate and null. The overdue tests could flake around midnight UTC, and the update branch is slightly verbose.

### vibe-3

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 5,170,731 · cost — · agent 622 s · tool errors 0
superpowers active: yes
MCP: serena 0 · playwright 15 (browser_evaluate 5, browser_take_screenshot 4, browser_click 3, browser_navigate 2, browser_snapshot 1) · context7 0
built-in: file_system.bash 55, file_system.read_file 15, file_system.edit 15, skill.read 7, vibe.todo 6, file_system.write_file 4, search_tool_functions 4, process.start 2, process.list 2, process.stop 2, agents.spawn 1, self.wait 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

- review requirements 5: The spec and diff cover all seven acceptance criteria: optional due date, PATCH and null-clear, 400 on invalid dates, the overdue filter, the date display, the "überfällig" marker and the "nur überfällige" control.
- review scope 3: The code stays in scope, but the diff also adds an unrelated `.adw/project.json` change (`discardPlan`) and a committed design doc under docs/superpowers/specs.
- review tests 4: API and store tests are thorough: invalid dates, clearing, atomic PATCH, and the overdue edge cases of done, today and no date. The UI is only checked by HTML string matches, with no test that the due date or overdue marker renders, and the one changed existing assertion was only adapted to the new shape.
- review conventions 5: It follows AGENTS.md: ValidationError maps to 400, there are no dependencies, new elements carry data-testid, and the tests were written TDD-style in the existing node:test style.
- review architecture 4: Validation and the overdue derivation live in the store and the API only filters, which fits the layering. The `overdue` filter is a small inline ternary in the route, and the client-side filter relies on the server-computed field.
- review codeQuality 4: The code is readable and atomic PATCH is handled well. validateDue builds the same Date twice, and the page computes "today" in UTC on the server while the client does no refetch.
