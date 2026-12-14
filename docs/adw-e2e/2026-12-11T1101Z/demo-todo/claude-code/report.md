# E2E demo-todo · claude-code

Model: `claude-opus-5-5` · verifier `claude-sonnet-5-5` · review `claude-sonnet-5-5` · adw 0.44.1 (2706aea) · trials: 1

Verifier calibration: `2026-10-12T1659Z` (verifier hash cf30252)

## Summary

| Signal | Value |
|---|---|
| reward rate | 1 |
| median tokens | 4,004,463 |
| median cost (USD) | $2.39 |
| median agent time (s) | 445 |
| review requirements (median) | 5 |
| review scope (median) | 3 |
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

### claude-code-1

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 4,004,463 · cost $2.39 · agent 445 s · tool errors 3
superpowers active: yes
MCP: serena 0 · playwright 11 (browser_snapshot 4, browser_navigate 2, browser_take_screenshot 2, browser_click 2, browser_close 1) · context7 0
built-in: Bash 42, Edit 7, ToolSearch 4, Skill 4, Write 4, Read 2, Agent 1, KillShell 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| claude-opus-5-5 | 148 | 38,743 | 3,847,446 | 118,126 | 4,004,463 | $2.39 |

- review requirements 5: The spec and diff cover AC1–AC7: optional date on POST, change and remove via PATCH, 400 on invalid dates, the overdue rule and filter, and the list page's date, "überfällig" marker and "nur überfällige" checkbox.
- review scope 3: The diff adds an unrequested non-object JSON body check, changes PATCH to be atomic, edits .adw/project.json, and commits a design doc. The summary discloses the first two, but none were asked for.
- review tests 4: New tests cover validation (including leap years), set/change/clear, the 'today' boundary, done todos, the filter and bad filter values. No existing tests were removed, and the existing list test was only updated for the new fields. There is no test that PATCH leaves fields unchanged on a 400, and the UI is only checked by static HTML assertions.
- review conventions 4: The change uses ValidationError→400, data-testid attributes, zero dependencies, node:test, and the existing store/app split. I did not read AGENTS.md itself, and the long test lines are slightly dense.
- review architecture 5: The overdue rule lives in one place (store toView) with an injectable clock, the API filter is reused by the page, and nothing is stored or duplicated client-side.
- review codeQuality 4: The code is clear and the date parsing is strict. Minor issues: the checkbox render has a known race and no fetch error handling, and `undefined` and `null` are both accepted for dueDate.
