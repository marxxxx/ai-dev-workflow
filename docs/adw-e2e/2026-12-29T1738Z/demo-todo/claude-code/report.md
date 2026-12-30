# E2E demo-todo · claude-code

Model: `claude-opus-5-5` · verifier `claude-code/claude-sonnet-5-5` · review `claude-code/claude-sonnet-5-5` · adw 0.50.0 (337baf3) · trials: 1

Verifier calibration: `2026-12-29T1414Z` (verifier hash 72e686b)

Pull request opened in 1 of 1 trials · questions the persona answered: 0

## Summary

| Signal | Value |
|---|---|
| reward rate | 1 |
| median tokens | 4,428,108 |
| median cost (USD) | $2.60 |
| median agent time (s) | 446 |
| review requirements (median) | 5 |
| review scope (median) | 3 |
| review tests (median) | 4 |
| review conventions (median) | 5 |
| review architecture (median) | 5 |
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
| playwright | 1/1 | 6 |
| context7 | 0/1 | 0 |

## Trials

### claude-code-1

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 4,428,108 · cost $2.60 · agent 446 s · tool errors 1
superpowers active: yes
MCP: serena 0 · playwright 6 (browser_take_screenshot 2, browser_click 2, browser_navigate 1, browser_close 1) · context7 0
built-in: Bash 40, Skill 5, Write 4, Edit 4, Read 2, Agent 1, ToolSearch 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| claude-opus-5-5 | 146 | 39,255 | 4,251,238 | 137,469 | 4,428,108 | $2.60 |

- review requirements 5: The spec and the diff cover all seven acceptance criteria: optional date, change and remove via PATCH null, 400 on invalid input, the overdue filter, and the list's date, "überfällig" marker and "nur überfällige" control.
- review scope 3: The diff adds unrequested changes: non-object body rejection, a PATCH validate-first refactor, a design doc under docs/superpowers, and a change to .adw/project.json. The summary discloses them, but they are still beyond the ticket.
- review tests 4: The HTTP tests cover validation on POST and PATCH, the today boundary, UTC day switching, done todos, clearing the date and the filter. One existing assertion was only extended with the new fields, and none were deleted. The list page's rendering has no automated test, only an HTML string check plus manual Playwright screenshots.
- review conventions 5: It uses ValidationError mapped to 400, has no new dependencies, uses data-testid on new elements, and follows the existing test style.
- review architecture 5: Date validation and the overdue calculation live in the store with an injected clock, the query parsing lives in the app layer, and the page reuses the server filter, so there is a single overdue logic.
- review codeQuality 4: The code is clean and readable, and it handles the edge cases: impossible dates, UTC, and PATCH atomicity. It has small flaws: the clock is read once per todo, and a fast toggle can leave the list stale, which the summary lists as deferred.
