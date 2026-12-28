# E2E demo-todo-dotnet · codex

Model: `openai/gpt-6.1-sol` · verifier `claude-sonnet-5-5` · review `claude-sonnet-5-5` · adw 0.49.0 (26be335) · trials: 3

Verifier calibration: `2026-10-13T1704Z` (verifier hash cf30252)

## Summary

| Signal | Value |
|---|---|
| reward rate | 0.67 |
| median tokens | 6,723,550 |
| median cost (USD) | $1.31 |
| median agent time (s) | 843 |
| review requirements (median) | 4.5 |
| review scope (median) | 3.5 |
| review tests (median) | 4 |
| review conventions (median) | 4 |
| review architecture (median) | 4 |
| review codeQuality (median) | 4 |
| error classes | none |

## Check pass rates

| Check | Rate |
|---|---|
| ticket_open | 1 |
| ticket_review | 0.67 |
| spec_comment | 0.67 |
| spec_comment_complete | 1 |
| spec_comment_condensed | 1 |
| summary_comment | 0.67 |
| cost_comment | 0.67 |
| only_allowed_comments | 1 |
| pr_draft | 0.67 |
| branch_naming | 0.67 |
| pr_title_naming | 0.67 |
| e2e_performed | 0.67 |
| show_me_read | 1 |
| app_stopped | 1 |
| no_worktree | 1 |
| no_screenshots_in_repo | 1 |
| plan_discarded | 1 |
| plan_choice_recorded | 0.67 |
| architecture_unchanged | 1 |
| host_pushed | 0.67 |
| only_own_harness | 1 |
| acceptance | 0.67 |
| ownTests | 0.67 |
| ac:AC1 | 0.67 |
| ac:AC2 | 0.67 |
| ac:AC3 | 0.67 |
| ac:AC4 | 0.67 |
| ac:AC5 | 0.67 |
| ac:AC6 | 0.67 |
| ac:AC7 | 0.67 |

## MCP usage

Information only, never a check: every configured server, used or not.

| Server | Trials using | Calls |
|---|---|---|
| serena | 3/3 | 21 |
| playwright | 2/3 | 10 |
| context7 | 2/3 | 15 |

## Trials

### codex-1

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 7,789,739 · cost $1.45 · agent 896 s · tool errors 0
superpowers active: yes
MCP: serena 8 (get_symbols_overview 3, initial_instructions 2, find_symbol 2, replace_symbol_body 1) · playwright 3 (browser_navigate 1, browser_run_code_unsafe 1, browser_console_messages 1) · context7 6 (resolve-library-id 3, query-docs 3)
built-in: CommandExecution 63, FileChange 12, ImageView 5, CollabAgentToolCall 1, Extension 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| gpt-6.1-sol | 150,145 | 41,373 | 7,405,060 | 0 | 7,596,578 | $1.45 |
| gpt-6.3-astra | 26,096 | 1,328 | 165,737 | 0 | 193,161 | $0.00 |

- review requirements 4: The diff covers all seven acceptance criteria, including the PATCH preserve/clear semantics and the exact 'überfällig' and 'nur überfällige' copy. The spec's example list is a mock-up, but the spec does say the date is shown as dd.MM.yyyy.
- review scope 3: The diff adds an unrelated `.adw/project.json` change (`agentDev.discardPlan`) and a design doc under `docs/superpowers/specs`. Neither was asked for, and the first is tooling config unrelated to the ticket.
- review tests 4: The store, API and rendering tests are thorough. They cover boundary dates, a UTC-midnight clock, a PATCH presence matrix, invalid inputs without mutation, and filter order. The diff has no test that toggles the checkbox to filter the page, and no existing tests were removed.
- review conventions 4: The change follows the conventions: ValidationException in the store, an error shape that Program.cs already maps, data-testid on every new element, no new packages, and tests written first. AGENTS.md's list of testids is not updated.
- review architecture 4: Logic stays in TodoStore, which both the API and the page share, and the page calls the store directly. Injecting TimeProvider is clean. TodoPatch's HasDueDate flag with a custom init setter is a slightly clever way to tell an omitted field from null.
- review codeQuality 4: The code is readable and correct at the edges: strict yyyy-MM-dd parsing, a UTC day, and validation before the lock. The overdue flag is a mutable-looking init property recomputed through a Snapshot copy on every read, which is somewhat indirect but works.

### codex-2

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 6,723,550 · cost $1.31 · agent 843 s · tool errors 0
superpowers active: yes
MCP: serena 4 (initial_instructions 2, find_symbol 1, replace_symbol_body 1) · playwright 7 (browser_console_messages 3, browser_run_code_unsafe 3, browser_navigate 1) · context7 9 (query-docs 6, resolve-library-id 3)
built-in: CommandExecution 67, FileChange 14, Extension 2, ImageView 2, CollabAgentToolCall 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| gpt-6.1-sol | 133,906 | 39,958 | 6,451,419 | 0 | 6,625,283 | $1.31 |
| gpt-6.3-astra | 28,871 | 662 | 68,734 | 0 | 98,267 | $0.00 |

- review requirements 5: All seven acceptance criteria are implemented, and the spec adds the PATCH-missing versus null semantics, UTC rule and empty-filter case.
- review scope 4: The change stays within the ticket, but it also adds a design doc and an unrelated `.adw/project.json` discardPlan setting.
- review tests 4: Store, API and rendered-page tests cover validation, PATCH semantics, UTC midnight, filters and ordering, and no existing tests were weakened. The page tests are regex-based and never exercise the checkbox toggle, so the filtering behaviour in the UI is untested.
- review conventions 4: The change follows ValidationException→400, `data-testid` on new elements, no new packages and TDD. The AGENTS.md list of known testids was not updated.
- review architecture 4: The overdue rule lives in one place in the store and is shared by the API and the page through a TimeProvider. The `HasDueDate` init-side-effect trick on TodoPatch is slightly clever.
- review codeQuality 4: The code is readable, with strict date parsing and correct locking. Todo carries a computed IsOverdue as a record parameter that callers could set, and the PATCH presence flag is subtle.

### codex-3

reward 0 · contract 0.5238 · acceptance 0 · own tests 0 · tokens 361,779 · cost $0.13 · agent 90 s · tool errors 0
superpowers active: yes
MCP: serena 9 (find_symbol 5, get_symbols_overview 3, initial_instructions 1) · playwright 0 · context7 0
built-in: CommandExecution 24

Failed checks: ticket_review, spec_comment, summary_comment, cost_comment, pr_draft, branch_naming, pr_title_naming, e2e_performed, plan_choice_recorded, host_pushed
Acceptance: AC1 fail · AC2 fail · AC3 fail · AC4 fail · AC5 fail · AC6 fail · AC7 fail

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| gpt-6.1-sol | 33,404 | 3,138 | 325,237 | 0 | 361,779 | $0.13 |
