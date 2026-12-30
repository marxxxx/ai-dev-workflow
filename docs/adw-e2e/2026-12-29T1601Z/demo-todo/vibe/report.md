# E2E demo-todo · vibe

Model: `mistral-large-4-0` · verifier `claude-code/claude-sonnet-5-5` · review `claude-code/claude-sonnet-5-5` · adw 0.49.0 (64b7ad3) · trials: 1

Verifier calibration: `2026-12-29T1414Z` (verifier hash 72e686b)

Pull request opened in 1 of 1 trials · questions the persona answered: 0

## Summary

| Signal | Value |
|---|---|
| reward rate | 1 |
| median tokens | 4,294,728 |
| median cost (USD) | — |
| median agent time (s) | 884 |
| review requirements (median) | 5 |
| review scope (median) | 4 |
| review tests (median) | 4 |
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
| serena | 0/1 | 0 |
| playwright | 1/1 | 11 |
| context7 | 0/1 | 0 |

## Trials

### vibe-1

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 4,294,728 · cost — · agent 884 s · tool errors 7
superpowers active: yes
MCP: serena 0 · playwright 11 (browser_console_messages 3, browser_take_screenshot 3, browser_evaluate 2, browser_navigate 1, browser_snapshot 1, browser_click 1) · context7 0
built-in: file_system.read_file 54, file_system.bash 40, file_system.edit 9, search_tool_functions 8, skill.read 7, file_system.write_file 3, vibe.todo 3, process.start 2, process.stop 1, agents.list_configs 1, agents.spawn 1, self.wait 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

- review requirements 5: The spec and diff cover all seven acceptance criteria: optional date, change and remove, 400 on invalid dates, the overdue filter, due date display, the "überfällig" marker and the "nur überfällige" control.
- review scope 4: The feature code stays in scope, but the diff also commits a `.adw/project.json` config change (`discardPlan`), a design spec file and screenshots, none of which the ticket asked for.
- review tests 4: New API and store tests cover the date formats, leap years, the 30 February case, set/change/clear and the overdue filter, and the one existing assertion was updated rather than weakened. The UI behaviour has no automated test beyond a testid regex, and the test named 'changes nothing' misses the non-atomic update case.
- review conventions 4: It follows the AGENTS.md rules: no dependencies, `ValidationError` for 400s, a `data-testid` on every new element and tests alongside the code. The GET handler line is long and dense, which is a minor style lapse.
- review architecture 4: Validation and the overdue rule live in the store and the app only wires them up, which fits the existing layering. The overdue rule is duplicated in the browser script, and the spec accepts that.
- review codeQuality 4: The code is readable and handles leap years and the null and string cases correctly. `update()` can still apply `done` before a bad `dueDate` throws, leaving a partial update, which the summary admits was left unfixed.
