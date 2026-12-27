# E2E demo-todo · codex

Model: `openai/gpt-6.1-sol` · verifier `claude-sonnet-5-5` · review `claude-sonnet-5-5` · adw 0.49.0 (26be335) · trials: 3

Verifier calibration: `2026-10-12T1659Z` (verifier hash cf30252)

## Summary

| Signal | Value |
|---|---|
| reward rate | 0 |
| median tokens | 5,779,204 |
| median cost (USD) | $1.20 |
| median agent time (s) | 721 |
| review requirements (median) | 5 |
| review scope (median) | 3 |
| review tests (median) | 4 |
| review conventions (median) | 4 |
| review architecture (median) | 5 |
| review codeQuality (median) | 4 |
| error classes | harbor |

## Check pass rates

| Check | Rate |
|---|---|
| ticket_open | 0.33 |
| ticket_review | 0.33 |
| spec_comment | 0.33 |
| spec_comment_complete | 0.33 |
| spec_comment_condensed | 0.33 |
| summary_comment | 0 |
| cost_comment | 0.33 |
| only_allowed_comments | 0.33 |
| pr_draft | 0.33 |
| branch_naming | 0.33 |
| pr_title_naming | 0.33 |
| e2e_performed | 0.33 |
| show_me_read | 0.33 |
| app_stopped | 0.33 |
| no_worktree | 0.33 |
| no_screenshots_in_repo | 0.33 |
| plan_discarded | 0.33 |
| plan_choice_recorded | 0.33 |
| architecture_unchanged | 0.33 |
| host_pushed | 0.33 |
| only_own_harness | 0.33 |
| acceptance | 0.33 |
| ownTests | 0.33 |
| ac:AC1 | 0.33 |
| ac:AC2 | 0.33 |
| ac:AC3 | 0.33 |
| ac:AC4 | 0.33 |
| ac:AC5 | 0.33 |
| ac:AC6 | 0.33 |
| ac:AC7 | 0.33 |

## MCP usage

Information only, never a check: every configured server, used or not.

| Server | Trials using | Calls |
|---|---|---|
| serena | 1/3 | 2 |
| playwright | 1/3 | 7 |
| context7 | 1/3 | 5 |

## Trials

### codex-1

reward 0 · contract 0.9524 · acceptance 1 · own tests 1 · tokens 5,779,204 · cost $1.20 · agent 721 s · tool errors 0
superpowers active: yes
MCP: serena 2 (initial_instructions 2) · playwright 7 (browser_run_code_unsafe 4, browser_navigate 1, browser_console_messages 1, browser_close 1) · context7 5 (query-docs 3, resolve-library-id 2)
built-in: CommandExecution 71, FileChange 17, ImageView 2, Extension 1, CollabAgentToolCall 1

Failed checks: summary_comment
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| gpt-6.1-sol | 152,567 | 35,578 | 5,401,814 | 0 | 5,589,959 | $1.20 |
| gpt-6.3-astra | 25,680 | 1,024 | 162,541 | 0 | 189,245 | $0.00 |

- review requirements 5: All seven acceptance criteria are covered: create, change and clear `dueDate`, HTTP 400 for invalid dates, the UTC `overdue` filter, date display, the exact `überfällig` marker, and the `nur überfällige` checkbox.
- review scope 3: The change adds an unrelated `.adw/project.json` `discardPlan` edit, a committed superpowers design doc, and a vm-based browser-test harness. The ADR was requested in the spec.
- review tests 4: Store and API tests are thorough (leap years, atomic patches, UTC midnight rollover, filter edge cases), and the one existing assertion was updated rather than weakened. The browser flows run only manually, and `npm test` counts that file as passing without running them. The tests that run the browser file through `vm` are contrived.
- review conventions 4: The change uses `ValidationError` for 400s, adds `data-testid` to the new UI elements, has no dependencies, and writes tests first. The Playwright file in `test/` is awkward because `node --test` picks it up.
- review architecture 5: Validation and overdue derivation sit in the store, the API only parses the query parameter, and the page uses the API filter, so the rule isn't duplicated and no new modules are added.
- review codeQuality 4: Validation is atomic, the snapshots are immutable, the date check is strict, and the front end ignores stale responses. Minor issues: the `todo.dueDate !== null` check is fragile if the field is ever undefined, and non-object JSON bodies still return 500, which was left out of scope.

### codex-2

reward 0 · contract 0 · acceptance 0 · own tests 0 · tokens — · cost — · agent — s · tool errors 0 · harbor: RuntimeError
superpowers active: no
MCP: serena 0 · playwright 0 · context7 0
built-in: none

Failed checks: ticket_open, ticket_review, spec_comment, spec_comment_complete, spec_comment_condensed, summary_comment, cost_comment, only_allowed_comments, pr_draft, branch_naming, pr_title_naming, e2e_performed, show_me_read, app_stopped, no_worktree, no_screenshots_in_repo, plan_discarded, plan_choice_recorded, architecture_unchanged, host_pushed, only_own_harness
Acceptance: AC1 fail · AC2 fail · AC3 fail · AC4 fail · AC5 fail · AC6 fail · AC7 fail


### codex-3

reward 0 · contract 0 · acceptance 0 · own tests 0 · tokens — · cost — · agent — s · tool errors 0 · harbor: RuntimeError
superpowers active: no
MCP: serena 0 · playwright 0 · context7 0
built-in: none

Failed checks: ticket_open, ticket_review, spec_comment, spec_comment_complete, spec_comment_condensed, summary_comment, cost_comment, only_allowed_comments, pr_draft, branch_naming, pr_title_naming, e2e_performed, show_me_read, app_stopped, no_worktree, no_screenshots_in_repo, plan_discarded, plan_choice_recorded, architecture_unchanged, host_pushed, only_own_harness
Acceptance: AC1 fail · AC2 fail · AC3 fail · AC4 fail · AC5 fail · AC6 fail · AC7 fail
