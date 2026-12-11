# E2E demo-todo · opencode

Model: `mistral/mistral-large-4` · verifier `claude-sonnet-5-5` · review `claude-sonnet-5-5` · adw 0.44.1 (472b623) · trials: 1

Verifier calibration: `2026-10-12T1659Z` (verifier hash cf30252)

## Summary

| Signal | Value |
|---|---|
| reward rate | 0 |
| median tokens | 4,800,879 |
| median cost (USD) | $0.52 |
| median agent time (s) | 647 |
| review requirements (median) | 5 |
| review scope (median) | 4 |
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
| e2e_performed | 0 |
| show_me_read | 0 |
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
| playwright | 0/1 | 0 |
| context7 | 0/1 | 0 |

## Trials

### opencode-1

reward 0 · contract 0.8947 · acceptance 1 · own tests 1 · tokens 4,800,879 · cost $0.52 · agent 647 s · tool errors 0
superpowers active: no
MCP: serena 0 · playwright 0 · context7 0
built-in: none

Failed checks: e2e_performed, show_me_read
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| mistral-large-4 | 134,814 | 47,825 | 4,618,240 | 0 | 4,800,879 | $0.52 |

- review requirements 5: The spec and diff cover all seven ACs: optional date-only dueDate, change and clear via null, 400 on invalid dates, the overdue filter, due-date display, the 'überfällig' marker, and the 'nur überfällige' control.
- review scope 4: The change stays on the ticket, but it also restructures PATCH to validate before applying, adds a .adw/project.json setting and a .gitignore entry, and commits a spec document, none of which was requested.
- review tests 4: New API tests cover create, update, clear, invalid dates, a rejected patch, done todos and the filter, and the existing assertion was extended rather than weakened; the UI is only checked by regex on the HTML, and there is no test for a due date of today.
- review conventions 5: It uses ValidationError mapped to 400, adds no dependencies, gives the new UI elements data-testid attributes, and matches the existing naming and test style.
- review architecture 5: Date validation, the overdue derivation and the filter all live in the store, app.mjs only parses the query param, and overdue is derived on read instead of being stored.
- review codeQuality 4: The code is clear and handles edge cases such as 2026-02-30, null, non-string values and UTC comparison; minor nits are that the filter button's state lives in an aria-pressed attribute and that fetch errors in the page are not handled.
