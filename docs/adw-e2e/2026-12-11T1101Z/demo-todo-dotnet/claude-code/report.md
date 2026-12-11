# E2E demo-todo-dotnet · claude-code

Model: `claude-opus-5-5` · verifier `claude-sonnet-5-5` · review `claude-sonnet-5-5` · adw 0.44.1 (2706aea) · trials: 1

Verifier calibration: `2026-10-13T1704Z` (verifier hash cf30252)

## Summary

| Signal | Value |
|---|---|
| reward rate | 1 |
| median tokens | 6,473,232 |
| median cost (USD) | $3.46 |
| median agent time (s) | 663 |
| review requirements (median) | 5 |
| review scope (median) | 3 |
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
| playwright | 1/1 | 27 |
| context7 | 0/1 | 0 |

## Trials

### claude-code-1

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 6,473,232 · cost $3.46 · agent 663 s · tool errors 2
superpowers active: yes
MCP: serena 0 · playwright 27 (browser_snapshot 8, browser_click 7, browser_take_screenshot 4, browser_navigate 3, browser_wait_for 3, browser_close 2) · context7 0
built-in: Bash 58, Edit 10, ToolSearch 5, Write 5, Skill 4, Read 3, KillShell 2, Agent 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| claude-opus-5-5 | 206 | 55,146 | 6,262,555 | 155,325 | 6,473,232 | $3.46 |

- review requirements 5: All seven acceptance criteria are covered, and the spec settles the open details: "" clears the date, the due day itself is not overdue, and an invalid filter value returns 400.
- review scope 3: The change adds an unrelated `.adw/project.json` `agentDev.discardPlan` edit and a committed design doc under docs/superpowers, neither of which the ticket asked for.
- review tests 4: Store and API tests are thorough and TDD-style, with a fake clock, edge dates and the filter. The one changed existing assertion was only updated for the new JSON fields. The checkbox filter and the empty-state message are not covered by any automated test.
- review conventions 4: Follows the AGENTS.md conventions: ValidationException thrown in the store, no new packages, and data-testid on new elements. AGENTS.md's list of data-testids was not updated.
- review architecture 4: The overdue rule lives once in the store, behind an injected TimeProvider, and is reused by the API and the page. The extra parameterless TodoStore constructor and the TryAddSingleton registration are slightly redundant.
- review codeQuality 4: The code is clear and handles edges correctly (UTC today, strict date parsing, validation before the lock). Minor wrinkles are the parse-then-recheck null logic in Update and the explicit @(" ") whitespace workaround in Home.razor.
