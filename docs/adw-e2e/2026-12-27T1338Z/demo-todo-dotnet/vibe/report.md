# E2E demo-todo-dotnet · vibe

Model: `mistral-large-4-0` · verifier `claude-sonnet-5-5` · review `claude-sonnet-5-5` · adw 0.49.0 (26be335) · trials: 3

Verifier calibration: `2026-10-13T1704Z` (verifier hash cf30252)

## Summary

| Signal | Value |
|---|---|
| reward rate | 1 |
| median tokens | 6,621,166 |
| median cost (USD) | — |
| median agent time (s) | 1,349 |
| review requirements (median) | 5 |
| review scope (median) | 4 |
| review tests (median) | 3 |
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
| playwright | 3/3 | 33 |
| context7 | 0/3 | 0 |

## Trials

### vibe-1

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 7,040,814 · cost — · agent 1,623 s · tool errors 5
superpowers active: yes
MCP: serena 0 · playwright 8 (browser_click 2, browser_evaluate 2, browser_take_screenshot 2, browser_navigate 1, browser_snapshot 1) · context7 0
built-in: file_system.bash 49, file_system.read_file 33, file_system.edit 25, skill.read 7, search_tool_functions 5, file_system.write_file 4, vibe.todo 4, process.start 2, process.stop 1, agents.list_configs 1, agents.spawn 1, self.wait 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

- review requirements 5: All seven acceptance criteria are covered by the spec and the diff, including the edge cases: patch tri-state, the due-date-equals-today boundary, and done todos never being overdue.
- review scope 4: The change stays on the ticket. The only extras are the .adw/project.json discardPlan flag and a committed design doc, which look like workflow byproducts.
- review tests 3: Store and API tests are solid and written test-first, and no existing tests were weakened. However, the page test only checks that the toggle markup exists and never clicks it to check filtering. PATCH with an invalid date also has no 400 test.
- review conventions 4: The change adds no new packages, gives the new elements data-testids, and follows the TDD and file layout conventions. Date validation goes through a JSON converter rather than a store ValidationException, which departs slightly from the stated convention but is justified.
- review architecture 4: IsOverdue lives on the model and is shared by the API and the page, and the page reads the store directly as AGENTS.md requires. The converters are placed oddly: the public IsoDateOnlyJsonConverter sits in Program.cs, and OptionalDateJsonConverter sits in TodoStore.cs.
- review codeQuality 4: The code is readable, uses strict ISO parsing and a clean tri-state patch design. Minor nits: the page recomputes IsOverdue and calls Store.List() on each render, and the converter's DateOnly deserialization relies on the globally registered converter.

### vibe-2

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 6,607,600 · cost — · agent 815 s · tool errors 4
superpowers active: yes
MCP: serena 0 · playwright 14 (browser_take_screenshot 4, browser_snapshot 3, browser_click 3, browser_navigate 2, browser_close 2) · context7 0
built-in: file_system.bash 54, file_system.edit 15, file_system.read_file 12, file_system.write_file 6, vibe.todo 6, skill.read 4, process.start 2, process.stop 2, search_tool_functions 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

- review requirements 5: All seven ACs are covered: set, change and clear via PATCH, 400 on invalid dates, the overdue filter with a UTC cutoff, the due date shown in the list, the "überfällig" marker, and the "nur überfällige" toggle.
- review scope 4: The change stays on the ticket, but it also adds a design doc under docs/ and a `.adw/project.json` edit (`discardPlan`). Neither is part of the feature. The red CSS highlight is a small extra.
- review tests 3: The API and store behaviour is well covered, including the tri-state PATCH, the invalid-date 400s and the filter. The toggle test only checks that the checkbox renders, not that it filters, and several tests use the hard-coded date 2026-12-31, which will fail once it is in the past. The one existing test that changed was updated for the new JSON shape and not weakened.
- review conventions 4: The change follows the layout, adds `data-testid`s, adds no new packages and used TDD. Invalid dates reach 400 through the JSON binder and the existing bad-request middleware, not through the `ValidationException` that AGENTS.md describes, but the result is the same.
- review architecture 5: Logic sits in the store, and the page reuses `Overdue` and the shared store directly. The filter is a single query parameter on the existing endpoint. The `Optional<T>` converter is a small, contained way to get the PATCH tri-state.
- review codeQuality 4: The code is clean and handles the edges correctly: due today is not overdue, and null versus omitted is distinguished. The `Overdue` computed property gives the same result for the API and the page. The remaining weaknesses are the date-dependent tests and the `Optional<T>` converter writing only the value.

### vibe-3

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 6,621,166 · cost — · agent 1,349 s · tool errors 2
superpowers active: yes
MCP: serena 0 · playwright 11 (browser_take_screenshot 3, browser_evaluate 3, browser_click 2, browser_navigate 1, browser_snapshot 1, browser_close 1) · context7 0
built-in: file_system.bash 62, file_system.read_file 16, file_system.edit 14, skill.read 6, file_system.write_file 5, vibe.todo 4, search_tool_functions 4, process.output 2, self.wait 2, process.start 1, process.stop 1, agents.spawn 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

- review requirements 5: All seven acceptance criteria are covered by the spec and the diff: optional date on create, change and remove via PATCH, 400 on invalid dates, overdue filter, date display, the "überfällig" marker and the "nur überfällige" toggle.
- review scope 3: The diff adds a design doc under docs/superpowers/specs and a `.adw/project.json` `discardPlan` change. Neither was requested and the project config change is unrelated to the ticket.
- review tests 4: Store and API tests cover create, change, remove, keep-when-absent, invalid formats, non-string values, overdue edge cases and the filter, and the existing tests were only adapted to the new signatures. The UI test only checks that the toggle, date and marker elements are present, so the "nur überfällige" filtering and the absence of the marker on non-overdue todos are untested.
- review conventions 5: The change follows AGENTS.md: validation goes through `ValidationException` thrown by the store, new UI elements carry `data-testid`s, no new packages, and tests were written for the new behaviour.
- review architecture 4: Overdue logic sits once on `Todo`, parsing is shared in the store, and the page and API both use it. The `JsonElement` DTO fields leak JSON types into the domain records, and the filtering is done in the API and page layers rather than the store.
- review codeQuality 4: The code is compact and strict, and handles null, undefined and non-string values. The overdue calculation is repeated for each todo, and `default(JsonElement)` as "not sent" is subtle.
