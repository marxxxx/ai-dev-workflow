# E2E demo-todo-dotnet · codex

Model: `openai/gpt-6.1-sol` · verifier `claude-sonnet-5-5` · review `claude-sonnet-5-5` · adw 0.49.0 (c046cf5) · trials: 3

Verifier calibration: `2026-10-13T1704Z` (verifier hash cf30252)

## Summary

| Signal | Value |
|---|---|
| reward rate | 1 |
| median tokens | 7,436,266 |
| median cost (USD) | $1.46 |
| median agent time (s) | 1,591 |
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
| host_pushed | 1 |
| only_own_harness | 1 |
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
| serena | 3/3 | 15 |
| playwright | 3/3 | 14 |
| context7 | 3/3 | 26 |

## Trials

### codex-1

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 7,562,859 · cost $1.41 · agent 1,047 s · tool errors 0
superpowers active: yes
MCP: serena 11 (find_symbol 6, get_symbols_overview 3, initial_instructions 2) · playwright 5 (browser_run_code_unsafe 3, browser_navigate 1, browser_snapshot 1) · context7 10 (query-docs 6, resolve-library-id 4)
built-in: CommandExecution 128, FileChange 13, ImageView 2, Extension 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| gpt-6.1-sol | 135,698 | 40,895 | 7,264,400 | 0 | 7,440,993 | $1.41 |
| gpt-6.3-astra | 27,422 | 728 | 93,716 | 0 | 121,866 | $0.00 |

- review requirements 5: All seven acceptance criteria are covered by the diff, and the spec adds the missing-versus-null PATCH semantics and the filter's default behaviour.
- review scope 3: The unrequested .adw/project.json `discardPlan` change and the committed design doc under docs/superpowers are outside the feature, and a 400 for an invalid overdueOnly value was added without being asked.
- review tests 4: Store, API and prerendered-page tests cover boundaries, validation with no mutation, and culture handling, and no existing test was weakened. The one existing assertion that changed was updated for the new fields. The checkbox filter toggle has no repository test and was only checked manually through Playwright.
- review conventions 5: It follows AGENTS.md: ValidationException thrown from the store, direct TodoStore use on the page, data-testid on new elements, no new packages, and tests written first.
- review architecture 4: The overdue rule lives once in the Todo model and is reused by the API, store and page, but the TodoPatch init-setter presence flag is somewhat hacky.
- review codeQuality 4: The code is compact and handles edge cases such as invariant-culture formatting and a single UTC 'today' per list call, but `Todo.IsOverdue` is a computed property that gets serialized, and `TodoPatch` has hidden mutable state.

### codex-2

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 7,338,747 · cost $1.46 · agent 2,501 s · tool errors 0
superpowers active: yes
MCP: serena 2 (initial_instructions 2) · playwright 3 (browser_run_code_unsafe 2, browser_navigate 1) · context7 8 (query-docs 5, resolve-library-id 3)
built-in: CommandExecution 70, FileChange 12, Extension 2, ImageView 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| gpt-6.1-sol | 145,196 | 47,134 | 7,014,861 | 0 | 7,207,191 | $1.46 |
| gpt-6.3-astra | 21,222 | 648 | 109,686 | 0 | 131,556 | $0.00 |

- review requirements 5: The spec and diff cover all seven acceptance criteria (optional date, PATCH set/clear, 400 on invalid input, overdueOnly filter, date and "überfällig" in the list, "nur überfällige" checkbox) and spell out edge cases such as null versus omitted and the UTC day boundary.
- review scope 3: The diff adds an unrequested `.adw/project.json` agentDev.discardPlan preference and a design doc under docs/, and the agent also made a PATCH-semantics change to a record; the feature code itself stays within scope.
- review tests 4: The store and API tests are thorough (UTC boundary with a controllable clock, invalid dates, null versus omitted, filter cases, page markup), but the interactive checkbox toggle has no automated test and only the initial render is checked; one existing exact-JSON assertion was loosened to a typed comparison.
- review conventions 4: It follows the AGENTS.md conventions: ValidationException from the store, data-testids on new elements, no new packages, tests written alongside the code. Minor blemishes are culture-dependent date formatting in a test and the added TimeProvider/TestTimeProvider plumbing.
- review architecture 4: The overdue logic and filter live once in TodoStore and are shared by the API and the page, and TimeProvider is injected; the HasDueDate flag on TodoPatch is slightly clunky but keeps the existing record style.
- review codeQuality 4: The code is readable and correct at the edges: strict yyyy-MM-dd parsing, validation before any mutation, and overdue status computed at read time. The init-setter flag on TodoPatch and the mutable IsOverdue init property are mildly awkward.

### codex-3

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 7,436,266 · cost $1.47 · agent 1,591 s · tool errors 0
superpowers active: yes
MCP: serena 2 (initial_instructions 2) · playwright 6 (browser_run_code_unsafe 2, browser_close 2, browser_navigate 1, browser_snapshot 1) · context7 8 (query-docs 5, resolve-library-id 3)
built-in: CommandExecution 66, FileChange 15, ImageView 5

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| gpt-6.1-sol | 140,738 | 48,447 | 7,051,762 | 0 | 7,240,947 | $1.47 |
| gpt-6.3-astra | 28,028 | 1,028 | 166,263 | 0 | 195,319 | $0.00 |

- review requirements 5: All seven acceptance criteria are covered by the spec and the diff, including PATCH-null removal, 400 on invalid dates, the UTC overdue rule, the date display, the "überfällig" marker and the "nur überfällige" filter.
- review scope 3: The diff adds an unrelated `.adw/project.json` change (`agentDev.discardPlan`) and a design doc under `docs/superpowers/specs`, and also rejects an invalid `overdueOnly` value, which nobody asked for.
- review tests 5: Store, API and page tests cover the UTC midnight boundary, null versus missing PATCH, 18 invalid-date cases with no state change, the filter, and the rendered HTML; the one existing assertion was only extended for the new fields, not weakened.
- review conventions 4: The change follows the data-testid, TDD, no-new-packages and ValidationException/BadHttpRequestException→400 conventions, but the added design doc and `@preservewhitespace` are extras beyond the repo's usual patterns.
- review architecture 4: The overdue rule lives in the shared store and is injected through a TimeProvider, so API and page reuse it; the HasDueDate tri-state hack on TodoPatch is somewhat awkward but works.
- review codeQuality 4: The code is readable and handles the edge cases, but the overdue state is a computed init property on a positional record that is recalculated by copying on every read, and the PATCH presence flag adds complexity.
