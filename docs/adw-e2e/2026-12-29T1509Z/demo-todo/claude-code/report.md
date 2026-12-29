# E2E demo-todo · claude-code

Model: `claude-opus-5-5` · verifier `claude-code/claude-sonnet-5-5` · review `claude-code/claude-sonnet-5-5` · adw 0.49.0 (3bba14c) · trials: 1

Verifier calibration: `2026-12-29T1414Z` (verifier hash 72e686b)

Pull request opened in 1 of 1 trials · questions the persona answered: 1

## Summary

| Signal | Value |
|---|---|
| reward rate | 1 |
| median tokens | 3,816,604 |
| median cost (USD) | $2.40 |
| median agent time (s) | 489 |
| review requirements (median) | 5 |
| review scope (median) | 3 |
| review tests (median) | 4 |
| review conventions (median) | 4 |
| review architecture (median) | 4 |
| review codeQuality (median) | 3 |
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

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 3,816,604 · cost $2.40 · agent 489 s · tool errors 0
superpowers active: yes
MCP: serena 0 · playwright 6 (browser_take_screenshot 2, browser_click 2, browser_navigate 1, browser_close 1) · context7 0
built-in: Bash 36, Skill 6, Write 6, Edit 2, Read 2, Agent 1, ToolSearch 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| claude-opus-5-5 | 134 | 36,946 | 3,648,723 | 130,801 | 3,816,604 | $2.40 |

- review requirements 5: The spec and diff cover all seven acceptance criteria, including the UTC rule, the 400 cases and the "überfällig" marker, and the spec also fixes the response shape and rules out sorting and times.
- review scope 3: The change adds a docs/superpowers design file and an unrelated `.adw/project.json` `discardPlan` edit, and it reworks PATCH validation and copy-on-read in the store, which goes beyond the ticket even though the summary justifies it.
- review tests 4: Store tests cover UTC, done todos, invalid dates, clearing the date and atomic PATCH, and the API tests cover 400 and the filter. There is no HTTP-level PATCH test for dueDate and the UI is only checked by string match. The old list-shape test was updated, not weakened.
- review conventions 4: The change uses ValidationError mapped to 400, adds no dependencies, and gives new elements data-testid attributes. The long inline array in the store test breaks formatting slightly.
- review architecture 4: Overdue logic and validation sit in the store, the query parsing sits in the app, and the page reuses the API filter. The `view()` projection fits the existing layering.
- review codeQuality 3: The code is readable and handles dates correctly, but the date validation has a redundant `Date.parse` check, `render()` has no error handling and can show stale results on fast toggling, a repeated `overdue` param is judged only by its first value, and year 0000 is accepted.
