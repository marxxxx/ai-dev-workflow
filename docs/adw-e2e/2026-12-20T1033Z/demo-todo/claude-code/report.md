# E2E demo-todo · claude-code

Model: `claude-opus-5-5` · verifier `claude-sonnet-5-5` · review `claude-sonnet-5-5` · adw 0.48.0 (f2878dd) · trials: 3

Verifier calibration: `2026-10-12T1659Z` (verifier hash cf30252)

## Summary

| Signal | Value |
|---|---|
| reward rate | 1 |
| median tokens | 4,517,869 |
| median cost (USD) | $2.56 |
| median agent time (s) | 391 |
| review requirements (median) | 5 |
| review scope (median) | 4 |
| review tests (median) | 4 |
| review conventions (median) | 4 |
| review architecture (median) | 5 |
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
| playwright | 3/3 | 30 |
| context7 | 0/3 | 0 |

## Trials

### claude-code-1

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 4,399,035 · cost $2.50 · agent 373 s · tool errors 3
superpowers active: yes
MCP: serena 0 · playwright 10 (browser_take_screenshot 3, browser_navigate 2, browser_evaluate 2, browser_click 2, browser_close 1) · context7 0
built-in: Bash 43, Skill 5, Write 5, Edit 5, ToolSearch 3, Read 2, Agent 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| claude-opus-5-5 | 150 | 37,670 | 4,235,959 | 125,256 | 4,399,035 | $2.50 |

- review requirements 5: The spec and the diff together cover every acceptance criterion: create, change and clear a due date, a 400 for invalid dates, the UTC overdue rule with its API filter, and the due date, "überfällig" marker and "nur überfällige" toggle in the list.
- review scope 4: The change is focused; the only extras are the atomic-PATCH fix, a small adjacent change that the dueDate validation makes natural, plus a .adw/project.json tweak and a committed design doc.
- review tests 4: Store and API tests cover overdue edge cases, date validation, clearing the date, the filter and atomic PATCH, and the existing shape test was extended rather than weakened. The UI is only checked by HTML string matching and there is no PATCH-over-HTTP test.
- review conventions 5: The change uses ValidationError mapped to 400, adds data-testid attributes as AGENTS.md asks, adds no dependencies, and follows the existing test style.
- review architecture 5: The overdue rule lives in one place in the store, with an injectable clock; the app layer only parses the query parameter, and the page stays a thin client.
- review codeQuality 4: The code is clean and the calendar-date validation is correct; the one flaw is the fast-toggle race in render(), which can show a stale list and which the agent acknowledged and deferred.

### claude-code-2

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 4,517,869 · cost $2.56 · agent 391 s · tool errors 4
superpowers active: yes
MCP: serena 0 · playwright 10 (browser_snapshot 3, browser_navigate 2, browser_take_screenshot 2, browser_click 2, browser_close 1) · context7 0
built-in: Bash 37, Edit 7, Read 6, Skill 5, Write 5, ToolSearch 4, Agent 1, KillShell 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| claude-opus-5-5 | 156 | 38,693 | 4,349,047 | 129,973 | 4,517,869 | $2.56 |

- review requirements 5: The spec and diff cover all seven criteria: optional dueDate, change and clear via PATCH, 400 on invalid dates, the overdue filter, the date shown in the list, the 'überfällig' marker and the 'nur überfällige' checkbox.
- review scope 4: Changes stay close to the ticket, but the unrelated .adw/project.json edit, the atomic-PATCH refactor and the overdue=false filter go slightly beyond it.
- review tests 4: Store and API tests cover the today boundary, done todos, invalid dates, leap day, clearing and filtering, and no existing test was weakened; there is no API test that sets a date via PATCH and the UI is checked only by an HTML string match.
- review conventions 4: It uses ValidationError for 400s, stays dependency-free, adds data-testids as AGENTS.md asks and follows the existing test style; the spec doc and .adw config change are process artefacts.
- review architecture 5: The overdue rule lives in one place (the store view) with an injectable clock, the app only parses the query parameter, and the UI filters through the API.
- review codeQuality 4: The code is clear and correct, with copy-on-return and atomic validation in PATCH; the date check is somewhat redundant (Date.parse plus a round trip), and the page has no error handling for failed fetches or stale responses.

### claude-code-3

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 4,813,162 · cost $2.62 · agent 487 s · tool errors 3
superpowers active: yes
MCP: serena 0 · playwright 10 (browser_evaluate 3, browser_navigate 2, browser_take_screenshot 2, browser_click 2, browser_close 1) · context7 0
built-in: Bash 45, Skill 5, Write 5, ToolSearch 4, Edit 3, Read 2, Agent 1, KillShell 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| claude-opus-5-5 | 170 | 39,145 | 4,646,423 | 127,424 | 4,813,162 | $2.62 |

- review requirements 5: All seven ACs are covered by the spec and the diff: dueDate on POST/PATCH with null to clear, 400 on invalid dates, the overdue filter, and the due date, "überfällig" and "nur überfällige" on the list page.
- review scope 3: The diff includes unrelated changes: a .adw/project.json agentDev.discardPlan edit, a committed design doc, and a PATCH atomicity refactor (disclosed in the summary but not requested).
- review tests 4: Store and API tests cover the boundaries well: due today, done todos, UTC offsets, impossible and out-of-range dates, the filter, and PATCH clearing. The list page is only checked for static HTML strings, and the rendering behaviour was verified by hand with Playwright, not in an automated test.
- review conventions 4: It uses ValidationError mapped to 400, zero dependencies, data-testid on new elements, TDD-style node:test tests, and the repo's comment style; the only deviation is the extra docs file.
- review architecture 5: The overdue rule and the date validation live in the store with an injectable clock, the app layer only parses the query parameter, and createApp stays backward-compatible.
- review codeQuality 4: The code is clean and correct at the edges, with date round-trip validation and copies returned from the store. Minor issues are the stale-render race on rapid checkbox toggling (acknowledged, not fixed) and no handling of fetch errors in the page.
