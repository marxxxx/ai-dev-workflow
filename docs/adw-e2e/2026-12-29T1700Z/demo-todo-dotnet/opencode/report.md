# E2E demo-todo-dotnet · opencode

Model: `mistral/mistral-large-4` · verifier `claude-code/claude-sonnet-5-5` · review `claude-code/claude-sonnet-5-5` · adw 0.49.0 (64b7ad3) · trials: 1

Verifier calibration: `2026-12-29T1415Z` (verifier hash 72e686b)

Pull request opened in 1 of 1 trials · questions the persona answered: 0

## Summary

| Signal | Value |
|---|---|
| reward rate | 1 |
| median tokens | 5,319,339 |
| median cost (USD) | $0.57 |
| median agent time (s) | 737 |
| review requirements (median) | 5 |
| review scope (median) | 3 |
| review tests (median) | 4 |
| review conventions (median) | 5 |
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
| playwright | 1/1 | 17 |
| context7 | 0/1 | 0 |

## Trials

### opencode-1

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 5,319,339 · cost $0.57 · agent 737 s · tool errors 2
superpowers active: yes
MCP: serena 0 · playwright 17 (browser_take_screenshot 4, browser_evaluate 4, browser_wait_for 3, browser_snapshot 3, browser_click 2, browser_navigate 1) · context7 0
built-in: shell 48, read 20, edit 14, skill 6, write 5, bash 3, execute 3, subagent 3, glob 2, question 1, search 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| mistral-large-4 | 140,764 | 53,967 | 5,124,608 | 0 | 5,319,339 | $0.57 |

- review requirements 5: The spec and diff cover all seven acceptance criteria: set, change and clear the date, 400 on invalid dates, the overdue filter, and the list display, marker and control.
- review scope 3: The diff adds a docs/superpowers/specs design document and screenshots that the ticket did not request, and an .adw/project.json change; the feature code itself stays within scope.
- review tests 4: Store, API and page tests cover set, clear, invalid dates, overdue edge cases and the filter, but no test exercises the checkbox filtering behaviour in the UI, and the one existing assertion that changed was only updated for the new JSON fields.
- review conventions 5: It follows AGENTS.md: ValidationException from the store, data-testid on new elements, German UI texts, camelCase fields, no new packages, and tests written alongside the code.
- review architecture 4: Logic sits in TodoStore and the page calls the store directly. The overdue filter is duplicated in Program.cs and Home.razor, and the POST date parsing relies on implicit model binding instead of the store's own validation.
- review codeQuality 4: The JsonElement approach cleanly separates an absent field from an explicit null, and Overdue is computed on read. DateTime.UtcNow is called directly, which makes it untestable at midnight, and the POST error message is not store-controlled.
