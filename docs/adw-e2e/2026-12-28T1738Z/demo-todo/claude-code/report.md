# E2E demo-todo · claude-code

Model: `claude-opus-5-5` · verifier `claude-sonnet-5-5` · review `claude-sonnet-5-5` · adw 0.49.0 (8c36f35) · trials: 3

Verifier calibration: `2026-10-12T1659Z` (verifier hash cf30252)

## Summary

| Signal | Value |
|---|---|
| reward rate | 1 |
| median tokens | 4,496,873 |
| median cost (USD) | $2.70 |
| median agent time (s) | 380 |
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
| playwright | 3/3 | 29 |
| context7 | 0/3 | 0 |

## Trials

### claude-code-1

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 4,496,873 · cost $2.70 · agent 380 s · tool errors 5
superpowers active: yes
MCP: serena 0 · playwright 10 (browser_evaluate 3, browser_navigate 2, browser_take_screenshot 2, browser_click 2, browser_close 1) · context7 0
built-in: Bash 35, Read 8, Skill 5, Write 5, ToolSearch 4, Edit 2, KillShell 1, Agent 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| claude-opus-5-5 | 150 | 37,023 | 4,306,817 | 152,883 | 4,496,873 | $2.70 |

- review requirements 5: All seven acceptance criteria appear in the approved spec and the diff, including the UTC boundary, the 400 cases and the read-only overdue field.
- review scope 3: The change adds an unrelated `.adw/project.json` agentDev/discardPlan setting and a design doc, and it also refactors PATCH to validate before applying. The refactor is disclosed and justified.
- review tests 4: Store-level tests are thorough, covering the boundary, UTC, done, invalid dates, clearing and filtering. HTTP tests cover the filter and 400s, but there is no HTTP-level test for PATCH dueDate or for a rejected PATCH leaving the todo unchanged. The date-format test is a clever but brittle regex extraction, and nothing weakened the existing tests.
- review conventions 5: It uses ValidationError mapped to 400, zero dependencies, data-testid on new elements, and node:test in the existing style.
- review architecture 5: The overdue rule lives in one place in the store, computed on read, with an injectable clock and thin parsing in the app layer.
- review codeQuality 4: The code is clean and the validation is correct, but the redundant `Date.parse` check is a small wart. Year 0000 is accepted, and the page ignores error responses and can render out of order on rapid toggling. The agent flagged all three as deferred minors.

### claude-code-2

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 4,165,809 · cost $2.46 · agent 353 s · tool errors 2
superpowers active: yes
MCP: serena 0 · playwright 11 (browser_snapshot 4, browser_navigate 2, browser_take_screenshot 2, browser_click 2, browser_close 1) · context7 0
built-in: Bash 35, Skill 5, Write 5, ToolSearch 4, Edit 3, Read 3, Agent 1, KillShell 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| claude-opus-5-5 | 150 | 34,096 | 3,995,278 | 136,285 | 4,165,809 | $2.46 |

- review requirements 5: All seven acceptance criteria are in the spec and the diff: optional date, PATCH change and removal, 400 on invalid dates, overdue filter, date shown, "überfällig" marker, and the "nur überfällige" control.
- review scope 3: It adds a design doc under docs/superpowers/specs and a .adw/project.json change that the ticket didn't ask for. The summary mentions the config change but not the doc. The PATCH validate-then-apply restructure is needed for atomicity, so it is justified.
- review tests 4: The new tests cover set, change and remove, invalid-date cases (including PATCH atomicity), the UTC boundary, done todos, and both filter values plus the 400. The list page is only checked with HTML string matches, though the agent did check it end to end in Playwright. The existing deepEqual was updated for the new fields, not weakened.
- review conventions 4: It uses ValidationError → 400, keeps zero dependencies, adds data-testid to every new element, and follows the test style. The added `withServer(fn, store)` parameter fits the existing helper.
- review architecture 5: The overdue rule lives in the store as a single computed view with an injectable clock. App.mjs does only the query-param parsing and filtering, and no new modules are added.
- review codeQuality 4: The code is clear and correct at the edges: the date round-trip rejects impossible dates, a fixed-clock test covers the UTC boundary, and formatDate works on strings so time zones can't shift the day. Minor points are that the filter runs after the view in app.mjs and that the checkbox re-render can race on rapid clicks, which the summary admits.

### claude-code-3

reward 1 · contract 1 · acceptance 1 · own tests 1 · tokens 4,819,283 · cost $2.78 · agent 495 s · tool errors 4
superpowers active: yes
MCP: serena 0 · playwright 8 (browser_navigate 2, browser_take_screenshot 2, browser_click 2, browser_snapshot 1, browser_close 1) · context7 0
built-in: Bash 40, Read 9, Skill 5, Write 5, ToolSearch 4, Edit 2, Agent 1, KillShell 1

Failed checks: none
Acceptance: AC1 pass · AC2 pass · AC3 pass · AC4 pass · AC5 pass · AC6 pass · AC7 pass

| Model | Input | Output | Cache read | Cache write | Total | Cost |
|---|---|---|---|---|---|---|
| claude-opus-5-5 | 162 | 39,663 | 4,631,490 | 147,968 | 4,819,283 | $2.78 |

- review requirements 5: All seven acceptance criteria are covered by the spec and the diff, including edge cases the criteria leave open: due today is not overdue, `?overdue=` accepts only true or false, and `overdue` in a request body is ignored.
- review scope 4: The feature code stays within scope. The diff also includes a design doc under docs/superpowers and an unrelated `.adw/project.json` `discardPlan` change, which is workflow noise.
- review tests 4: Store and HTTP tests cover validation, the today boundary, done todos, clearing the date, the filter, and copy semantics. No automated test covers the list page's overdue marker or the date display (only a check that the filter markup exists), and no HTTP test sends an invalid dueDate via PATCH. The one existing test was updated for the new fields, not weakened.
- review conventions 5: Follows AGENTS.md: zero dependencies, `ValidationError` mapped to 400, new `data-testid` attributes, tests in `test/`, and an injectable clock.
- review architecture 5: Logic lives in the store, and the app layer only parses the query string. `createApp`'s signature is unchanged, and `overdue` is derived at read time and never stored.
- review codeQuality 4: PATCH validates everything before applying anything, and `overdue` is computed in one place. `validateDueDate` has a redundant `Date.parse` check, and the UI's `render` has a known stale-response race.
