# E2E demo-todo-dotnet · claude-code

Model: `claude-opus-5-5` · verifier `claude-sonnet-5-5` · review `claude-sonnet-5-5` · adw 0.49.0 (8c36f35) · trials: 3

Verifier calibration: `2026-10-13T1704Z` (verifier hash cf30252)

## Summary

| Signal | Value |
|---|---|
| reward rate | 1 |
| median tokens | 7,131,687 |
| median cost (USD) | $3.76 |
| median agent time (s) | 653 |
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
| screenshots_filed | 1 |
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
| playwright | 3/3 | 55 |
| context7 | 0/3 | 0 |

## Trials

### claude-code-1

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 7,131,687 · cost $3.72 · agent 589 s · tool errors 6
superpowers active: yes
MCP: serena 0 · playwright 20 (browser_wait_for 5, browser_evaluate 4, browser_navigate 3, browser_take_screenshot 3, browser_snapshot 2, browser_click 2, browser_close 1) · context7 0
built-in: Bash 50, Edit 9, Read 6, Write 6, ToolSearch 5, Skill 5, Agent 1, KillShell 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| claude-opus-5-5 | 190 | 51,730 | 6,899,573 | 180,194 | 7,131,687 | $3.72 |

- review requirements 5: All seven acceptance criteria are covered, and the spec adds clear edge rules for PATCH (absent keeps, null clears), the today boundary and invalid filter values.
- review scope 3: The diff includes unrelated changes: a `.adw/project.json` `discardPlan` edit and a committed superpowers design doc under `docs/`.
- review tests 4: Store and API tests cover validation, PATCH semantics, the overdue boundary, the filter and the page markup, and existing assertions were only updated for the new JSON shape; the checkbox filtering is checked only by the agent's manual E2E run, not by an automated test.
- review conventions 4: It follows the ValidationException to 400 mapping, adds a `data-testid` to every new element, and adds no packages; AGENTS.md was not updated with the new testids in its Locators list.
- review architecture 4: The overdue rule lives in one place (`Todo.IsOverdue`), the page calls the store directly, and `TimeProvider` is injected; the custom PATCH record with a `DueDateSet` flag is somewhat heavy but fits the model binding.
- review codeQuality 4: The code is readable and handles edge cases (null dueDate, done todos, strict format parsing, non-string values); the explicit `@(" ")` whitespace workaround and the duplicated `Today` computation in Home.razor and Program.cs are minor blemishes.

### claude-code-2

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 7,569,458 · cost $4.17 · agent 653 s · tool errors 4
superpowers active: yes
MCP: serena 0 · playwright 20 (browser_wait_for 5, browser_click 5, browser_navigate 4, browser_snapshot 3, browser_take_screenshot 2, browser_close 1) · context7 0
built-in: Bash 56, Edit 8, Skill 6, ToolSearch 5, Write 5, Read 4, Agent 1, KillShell 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| claude-opus-5-5 | 208 | 57,825 | 7,301,776 | 209,649 | 7,569,458 | $4.17 |

- review requirements 5: All seven acceptance criteria are covered by the spec and the diff, including PATCH clear/keep semantics, the UTC rule, the 400 cases, the 'überfällig' mark and the 'nur überfällige' checkbox.
- review scope 3: Adds an unrelated `.adw/project.json` agentDev change, and commits a design spec file under docs/superpowers/specs, which is questionable given the repo discards plans.
- review tests 4: Good store and API coverage (boundary 'today', done todos, invalid dates, patch keep/clear, filter); the existing assertion was only updated for the new fields, but the checkbox filter's interactive behaviour is not tested and the page test only checks the control is present.
- review conventions 4: Follows AGENTS.md: ValidationException is thrown in TodoStore and mapped to 400, the new elements have data-testid attributes, and no new packages were added; `bool.TryParse` leniently accepts 'True' and padded values.
- review architecture 4: Logic stays in TodoStore and is shared by the API and the page via the same List(overdue) call, with TimeProvider injected for testability; leaking raw JsonElement into the store records is a mild layering compromise.
- review codeQuality 4: Compact and correct on the edges (null DueDate compares false, UTC date, undefined vs null handled); the JsonElement-in-record design and the lenient bool parsing add slight complexity.

### claude-code-3

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 6,185,026 · cost $3.76 · agent 656 s · tool errors 2
superpowers active: yes
MCP: serena 0 · playwright 15 (browser_wait_for 3, browser_snapshot 3, browser_click 3, browser_navigate 2, browser_close 2, browser_take_screenshot 2) · context7 0
built-in: Bash 50, Edit 13, Write 7, ToolSearch 5, Skill 5, Read 3, Agent 1, KillShell 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| claude-opus-5-5 | 182 | 58,101 | 5,934,171 | 192,572 | 6,185,026 | $3.76 |

- review requirements 5: The spec and diff cover all seven acceptance criteria, including a strict date format, the null versus missing distinction for PATCH, the UTC overdue rule, and the filter.
- review scope 4: The change stays on the ticket. It adds a design doc, screenshots and an `.adw/project.json` `discardPlan` flag, which are workflow artifacts and not product code. It also adds an unrequested 400 for an invalid `overdue` value, but the spec lists that.
- review tests 4: The new store, API and page tests cover boundaries (today, done, no date), PATCH semantics, 400 cases and rendering. The only existing test that changed is the exact-JSON one, and it was updated for the new fields. The checkbox toggle in the Blazor circuit has no automated test.
- review conventions 4: The change follows the conventions: `ValidationException` from `TodoStore`, `data-testid` on new elements, no new packages, and tests alongside the code. `AGENTS.md` was not updated with the new test ids, though that list is only a hint for end-to-end testing.
- review architecture 4: Overdue logic lives in one place in `TodoStore`, and both the API and the page use it. The injected `TimeProvider` makes it testable. The `Optional<T>` converter adds some machinery but is justified by the PATCH null-versus-missing requirement.
- review codeQuality 4: The code is clean and handles the edges: strict parsing, a snapshot taken under the lock, and a nullable comparison that evaluates to false. Minor nits: `Optional.Read` uses `!` on a possibly null value, and `Add` and `Update` call `Today()` outside the lock.
