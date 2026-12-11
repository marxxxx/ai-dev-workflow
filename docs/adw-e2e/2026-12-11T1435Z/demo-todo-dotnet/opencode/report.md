# E2E demo-todo-dotnet · opencode

Model: `mistral/mistral-large-4` · verifier `claude-sonnet-5-5` · review `claude-sonnet-5-5` · adw 0.44.1 (472b623) · trials: 1

Verifier calibration: `2026-10-13T1704Z` (verifier hash cf30252)

## Summary

| Signal | Value |
|---|---|
| reward rate | 0 |
| median tokens | 3,583,103 |
| median cost (USD) | $0.40 |
| median agent time (s) | 821 |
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

reward 0 · contract 0.8947 · acceptance 1 · own tests 1 · tokens 3,583,103 · cost $0.40 · agent 821 s · tool errors 0
superpowers active: no
MCP: serena 0 · playwright 0 · context7 0
built-in: none

Failed checks: e2e_performed, show_me_read
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| mistral-large-4 | 97,123 | 41,756 | 3,444,224 | 0 | 3,583,103 | $0.40 |

- review requirements 5: The spec and diff cover all seven acceptance criteria, including the PATCH semantics for unchanged, removed and invalid due dates.
- review scope 3: The feature code stays in scope, but the diff also adds the .serena/ project config, an .adw/project.json change and a design doc under docs/superpowers, none of which the ticket asked for.
- review tests 4: Store and API tests cover set, change, clear, invalid dates, UTC boundaries and the overdue filter. The page test is weak: "überfällig" is a substring of "nur überfällige", it never checks that non-overdue todos are unmarked, and it does not test the checkbox filter itself.
- review conventions 5: It follows AGENTS.md: ValidationException thrown by the store, raw-string records validated in the store, data-testid on new elements, tests written first, and no new packages.
- review architecture 5: Logic sits in TodoStore and is reused by both Program.cs and Home.razor, and the page calls the store directly instead of the HTTP API.
- review codeQuality 4: The code is clear and handles edge cases (strict yyyy-MM-dd parsing, null versus empty for PATCH). The Update parsing is slightly verbose, and IsOverdue reads UtcNow separately for each todo.
