# E2E demo-todo-dotnet · claude-code

Model: `claude-opus-5-5` · verifier `claude-sonnet-5-5` · review `claude-sonnet-5-5` · adw 0.49.0 (26be335) · trials: 3

Verifier calibration: `2026-10-13T1704Z` (verifier hash cf30252)

## Summary

| Signal | Value |
|---|---|
| reward rate | 1 |
| median tokens | 6,391,560 |
| median cost (USD) | $3.47 |
| median agent time (s) | 682 |
| review requirements (median) | 5 |
| review scope (median) | 4 |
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
| serena | 0/3 | 0 |
| playwright | 3/3 | 62 |
| context7 | 0/3 | 0 |

## Trials

### claude-code-1

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 6,391,560 · cost $3.39 · agent 682 s · tool errors 3
superpowers active: yes
MCP: serena 0 · playwright 22 (browser_wait_for 5, browser_take_screenshot 4, browser_evaluate 4, browser_navigate 3, browser_snapshot 3, browser_click 2, browser_close 1) · context7 0
built-in: Bash 46, Edit 12, Write 7, ToolSearch 5, Skill 5, Read 3, KillShell 2, Agent 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| claude-opus-5-5 | 188 | 51,822 | 6,186,353 | 153,197 | 6,391,560 | $3.39 |

- review requirements 5: All seven ACs are covered by the diff, and the approved spec's PATCH semantics, today-is-not-overdue rule and 400 for invalid filter values are implemented.
- review scope 4: The change is focused. The only extras are a design doc under docs/ and a small .adw/project.json discardPlan tweak, and neither affects behaviour.
- review tests 4: Store and API tests cover the rule, the midnight boundary, the filter, PATCH set/clear/keep, and the invalid-date and invalid-filter 400s. The checkbox's filtering behaviour isn't tested (only that it renders), and the 30 February case is represented only by 2026-13-45. The one changed existing assertion was updated for the new JSON shape rather than weakened.
- review conventions 4: It follows the TDD, data-testid, no-new-packages and shared-store conventions. The date validation goes through the existing BadHttpRequestException-to-400 path rather than the ValidationException the store throws, and the resulting error messages are generic.
- review architecture 4: The overdue rule and clock live once in TodoStore, using an injected TimeProvider that both the API and the page reuse. The Optional<T> converter adds a bit of machinery, but it is a reasonable way to tell a missing PATCH field from an explicit null.
- review codeQuality 4: The code is clear and thread-safe, and null due dates are handled correctly in the overdue comparison. Minor blemishes are the explicit-space workaround in Razor and the parameterless TodoStore constructor, which exists mainly for tests.

### claude-code-2

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 6,301,161 · cost $3.48 · agent 740 s · tool errors 4
superpowers active: yes
MCP: serena 0 · playwright 24 (browser_navigate 5, browser_wait_for 5, browser_evaluate 5, browser_click 4, browser_take_screenshot 3, browser_close 2) · context7 0
built-in: Bash 49, Edit 16, Read 7, ToolSearch 6, Write 6, Skill 5, KillShell 2, Agent 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| claude-opus-5-5 | 194 | 53,442 | 6,077,598 | 169,927 | 6,301,161 | $3.48 |

- review requirements 5: All seven acceptance criteria are covered by the spec and the diff, including the PATCH semantics for a missing field versus null, the UTC rule, and the 400 responses.
- review scope 4: The change stays on the feature, but it also edits `.adw/project.json` and commits a design doc under `docs/superpowers`, neither of which the ticket asked for.
- review tests 4: The tests are thorough on the store, the API, the Optional converter and the rendered page, and they use a frozen clock. Nothing tests that ticking the checkbox filters the list in the interactive circuit. The one existing exact-JSON assertion was updated to match the new fields, not weakened.
- review conventions 4: It adds no packages, gives new UI elements `data-testid`s, and keeps validation in the store and the existing 400 mapping. The inline `style` colour and the fully qualified Regex calls in the tests are slightly off-idiom.
- review architecture 4: The filter and overdue logic live in the store and are shared by the API and the page, and the clock is injected through `TimeProvider`. Carrying a computed `Overdue` on the stored record, with `WithOverdue` applied on every read, is somewhat awkward.
- review codeQuality 4: The code is compact and handles the edges: the date boundary, done todos, null versus absent, and invalid input. The Optional type and its reflection-based converter factory are a bit heavy but justified, and the `TimeProvider?` default on the `TodoStore` constructor is a small smell.

### claude-code-3

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 6,850,173 · cost $3.47 · agent 632 s · tool errors 3
superpowers active: yes
MCP: serena 0 · playwright 16 (browser_navigate 3, browser_wait_for 3, browser_take_screenshot 3, browser_snapshot 2, browser_click 2, browser_evaluate 2, browser_close 1) · context7 0
built-in: Bash 50, Edit 14, Write 8, Skill 6, ToolSearch 4, Read 3, Agent 1, KillShell 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| claude-opus-5-5 | 198 | 49,834 | 6,640,932 | 159,209 | 6,850,173 | $3.47 |

- review requirements 4: The spec and diff cover all seven ACs, but the 30 February case isn't tested explicitly, and the 400 message is generic, which the summary admits as deferred.
- review scope 3: The diff includes an unrelated `.adw/project.json` change (`discardPlan`) and a committed design doc under `docs/`; the feature itself stays within the spec.
- review tests 4: Store tests with a fixed clock (UTC boundary, done, filter, set/keep/clear) and API tests are good, and the existing assertion was only updated for the new fields; the checkbox filter has no automated test, and there is no PATCH 400 test or impossible-date test.
- review conventions 4: It adds no packages, uses data-testid on the new elements and follows TDD, but AGENTS.md isn't updated with the new testids and the error message is generic.
- review architecture 4: The overdue rule lives in one place in the store, the page uses the store directly, and the clock comes from DI via TimeProvider; the custom Optional<T> converter is somewhat heavy but self-contained.
- review codeQuality 4: The code is readable and handles edge cases correctly (today is not overdue, done is never overdue, null versus absent), though `HandleNull` with `Deserialize<T>()!` and the `time ?? TimeProvider.System` default are slightly clumsy.
