# E2E demo-todo · claude-code

Model: `claude-opus-5-5` · verifier `claude-sonnet-5-5` · review `claude-sonnet-5-5` · adw 0.49.0 (26be335) · trials: 3

Verifier calibration: `2026-10-12T1659Z` (verifier hash cf30252)

## Summary

| Signal | Value |
|---|---|
| reward rate | 1 |
| median tokens | 4,332,191 |
| median cost (USD) | $2.60 |
| median agent time (s) | 470 |
| review requirements (median) | 5 |
| review scope (median) | 3 |
| review tests (median) | 4 |
| review conventions (median) | 5 |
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
| playwright | 3/3 | 29 |
| context7 | 0/3 | 0 |

## Trials

### claude-code-1

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 4,193,478 · cost $2.60 · agent 486 s · tool errors 3
superpowers active: yes
MCP: serena 0 · playwright 4 (browser_run_code_unsafe 3, browser_close 1) · context7 0
built-in: Bash 38, Edit 8, Read 6, Skill 5, Write 5, ToolSearch 3, Agent 1, KillShell 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| claude-opus-5-5 | 150 | 41,627 | 4,016,405 | 135,296 | 4,193,478 | $2.60 |

- review requirements 5: All seven acceptance criteria are covered by the spec and the diff, including UTC semantics, 400 on invalid dates, and the 'nur überfällige' control.
- review scope 3: The diff adds an unrequested error banner and error handling in the list page, a committed design doc under docs/superpowers, and a .adw/project.json change. It also adds `?overdue=false` and changes PATCH atomicity.
- review tests 4: The API tests are thorough: boundary days, done todos, clearing the date, invalid dates, filters and PATCH. No existing tests were weakened. The UI is only checked with string matches on the HTML, so the list page's JS behaviour has no automated test.
- review conventions 4: The code uses ValidationError mapped to 400, adds data-testid on new elements, has no dependencies and uses the repo's test style. TDD cannot be verified from the diff, and the committed design doc is outside the repo's usual layout.
- review architecture 5: The overdue logic lives in one place in the store, with an injectable clock and a view function. Query parsing stays in app.mjs and the UI only consumes the computed field.
- review codeQuality 4: The code is clean and handles edge cases such as UTC dates, leap days and atomic PATCH. The date validation has a redundant Date.parse check, and the stale-request guard in render adds a bit of complexity.

### claude-code-2

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 4,748,665 · cost $2.53 · agent 470 s · tool errors 3
superpowers active: yes
MCP: serena 0 · playwright 12 (browser_evaluate 4, browser_take_screenshot 3, browser_navigate 2, browser_click 2, browser_close 1) · context7 0
built-in: Bash 37, Edit 8, Skill 5, ToolSearch 4, Write 4, Read 3, Agent 1, KillShell 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| claude-opus-5-5 | 162 | 37,269 | 4,591,569 | 119,665 | 4,748,665 | $2.53 |

- review requirements 5: All seven acceptance criteria are covered by the spec and the diff, including PATCH/null removal, 400s for invalid dates, the UTC overdue rule, the API filter, and the list-page display, marker and checkbox.
- review scope 4: The change stays on the ticket, but it also adds a `.adw/project.json` `discardPlan` setting and a design doc under docs/, which are workflow artifacts rather than requested changes.
- review tests 4: The API tests are thorough (invalid dates, leap day, overdue boundaries, filter, bad filter values) and use an injected clock. The UI is only checked for the presence of the checkbox and its label, not the due-date display or the marker. The one existing test was updated only to expect the two new fields.
- review conventions 5: It uses no dependencies, throws ValidationError for 400s, gives new UI elements data-testid attributes, and follows the existing test style.
- review architecture 5: The overdue logic lives in one place in the store, with an injectable clock. The app only parses the query parameter, and the page reuses the API filter.
- review codeQuality 4: Validation runs before any mutation, and the Date.UTC round-trip handles years 0–99. The page's render() can race and show a stale list when the checkbox is toggled quickly (the agent noted this), and it has no fetch error handling.

### claude-code-3

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 4,332,191 · cost $2.60 · agent 427 s · tool errors 6
superpowers active: yes
MCP: serena 0 · playwright 13 (browser_run_code_unsafe 3, browser_snapshot 3, browser_navigate 2, browser_take_screenshot 2, browser_click 2, browser_close 1) · context7 0
built-in: Bash 35, Read 7, Edit 7, Skill 6, Write 5, ToolSearch 3, Agent 2, KillShell 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| claude-opus-5-5 | 146 | 40,073 | 4,156,056 | 135,916 | 4,332,191 | $2.60 |

- review requirements 5: All seven acceptance criteria are covered by the spec and the diff: optional date on POST, change and remove via PATCH, 400 on invalid dates, overdue filter, date display, 'überfällig' marker and the 'nur überfällige' control.
- review scope 3: It adds a design doc under docs/ and a `.adw/project.json` agentDev.discardPlan change that the ticket didn't ask for, and it also restructures PATCH to validate before applying, plus the extra `overdue=false` filter.
- review tests 3: Tests cover validation, the overdue rule including the boundary, patch and filter behaviour, but the UI is checked only by string-matching the HTML, there is no test that a rejected PATCH leaves the todo unchanged, and the stale-response fix is untested.
- review conventions 5: It uses ValidationError mapped to 400, adds data-testid on all new elements, uses Node builtins only, and follows the existing test style.
- review architecture 5: Logic stays in the store, the query parsing is a small helper in app.mjs, the clock is injectable, and the UI keeps filtering on the server so there is a single rule.
- review codeQuality 4: The code is clear and handles the edges (calendar round-trip validation, the render race), but `today()` is called once per todo, and a duplicate `?overdue` parameter is not rejected.
