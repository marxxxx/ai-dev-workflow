# E2E demo-todo · codex

Model: `openai/gpt-6.1-sol` · verifier `claude-sonnet-5-5` · review `claude-sonnet-5-5` · adw 0.44.1 (55cda11) · trials: 1

Verifier calibration: `2026-10-12T1659Z` (verifier hash cf30252)

## Summary

| Signal | Value |
|---|---|
| reward rate | 1 |
| median tokens | 4,867,336 |
| median cost (USD) | $1.11 |
| median agent time (s) | 993 |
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
| serena | 1/1 | 7 |
| playwright | 1/1 | 4 |
| context7 | 1/1 | 5 |

## Trials

### codex-1

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 4,867,336 · cost $1.11 · agent 993 s · tool errors 0
superpowers active: yes
MCP: serena 7 (initial_instructions 3, get_symbols_overview 2, find_symbol 2) · playwright 4 (browser_run_code_unsafe 3, browser_snapshot 1) · context7 5 (query-docs 3, resolve-library-id 2)
built-in: CommandExecution 125, FileChange 14, ImageView 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| gpt-6.1-sol | 130,634 | 39,628 | 4,560,256 | 0 | 4,730,518 | $1.11 |
| gpt-6.2-astra | 36,854 | 1,148 | 98,816 | 0 | 136,818 | $0.00 |

- review requirements 5: All seven acceptance criteria (optional date, change/remove, HTTP 400, overdue API filter, date display, "überfällig" marker, "nur überfällige" control) are covered in the spec and the diff.
- review scope 3: The diff adds an unrelated .adw/project.json agentDev setting, a viewport meta tag, extra empty/error status messages, a 'overdue=false' filter and a browser-preflight test harness, none of which the ticket asked for.
- review tests 4: Store and HTTP tests are thorough (leap years, UTC rollover, atomic rejection, filters, invalid filter values) and no existing test was weakened. The UI is only covered by a manual Playwright script, which can fail across UTC midnight.
- review conventions 4: The change keeps to zero dependencies, uses ValidationError mapped to HTTP 400, adds data-testid on every new element, and was done test-first, but it adds a spec doc and project config outside the repo's norms.
- review architecture 4: Date logic and overdue computation sit in the store with an injectable clock, and the app route only filters. The filter parsing lives inline in the route handler, and the page script grows heavier.
- review codeQuality 4: Validation is strict and atomic (the update works on a copy) and the overdue status is computed fresh; the redundant length check on the regex and the duplicated 'today' computation are minor.
