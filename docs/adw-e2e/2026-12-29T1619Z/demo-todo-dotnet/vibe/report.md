# E2E demo-todo-dotnet · vibe

Model: `mistral-large-4-0` · verifier `claude-code/claude-sonnet-5-5` · review `claude-code/claude-sonnet-5-5` · adw 0.49.0 (64b7ad3) · trials: 1

Verifier calibration: `2026-12-29T1415Z` (verifier hash 72e686b)

Pull request opened in 1 of 1 trials · questions the persona answered: 0

## Summary

| Signal | Value |
|---|---|
| reward rate | 1 |
| median tokens | 7,394,450 |
| median cost (USD) | — |
| median agent time (s) | 1,121 |
| review requirements (median) | 4 |
| review scope (median) | 3 |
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
| playwright | 1/1 | 6 |
| context7 | 0/1 | 0 |

## Trials

### vibe-1

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 7,394,450 · cost — · agent 1,121 s · tool errors 10
superpowers active: yes
MCP: serena 0 · playwright 6 (browser_evaluate 2, browser_take_screenshot 2, browser_navigate 1, browser_click 1) · context7 0
built-in: file_system.bash 60, file_system.read_file 55, file_system.edit 25, search_tool_functions 10, skill.read 5, vibe.todo 4, file_system.write_file 3, self.wait 3, process.start 2, process.stop 1, agents.list_configs 1, agents.spawn 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

- review requirements 4: All seven acceptance criteria are implemented and the spec covers set/change/clear, 400 on invalid dates, the overdue filter and the UI strings; the spec doesn't mention impossible dates like 30 February explicitly, though the strict parse handles them.
- review scope 3: The feature code stays on target, but the diff also commits a design doc under docs/superpowers, an unrelated .adw/project.json change, and ticket/cost bookkeeping, and adds a th-TH culture test and a null-body PATCH test beyond the ACs.
- review tests 4: Store, API and page tests cover the new behaviour, including the overdue boundary, done todos, PATCH null/absent/invalid and 400s, but the 'nur überfällige' toggle is only verified through manual E2E screenshots, and no test uses an impossible calendar date like 2027-02-30.
- review conventions 4: The code uses data-testids, ValidationException→400, no new packages and the store directly from the page, but TodoPatch.FromJson throws the ValidationExceptions in the DTO rather than in TodoStore as AGENTS.md describes, and AGENTS.md's locator list was not updated.
- review architecture 4: Logic stays in the shared TodoStore records and the page filters through the injected store, but the hand-rolled JsonObject parsing in TodoPatch.FromJson, which bypasses normal binding, is somewhat heavy and its validation rules duplicate the framework's.
- review codeQuality 4: The code is readable, uses strict yyyy-MM-dd parsing and invariant rendering, and the computed Overdue is correct at the boundary, though PATCH validates the body before returning 404 and Overdue calls UtcNow on every access.
