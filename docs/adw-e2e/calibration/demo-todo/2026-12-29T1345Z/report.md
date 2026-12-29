# Verifier calibration: **fail**

Verifier hash `808c177` · verifier `claude-sonnet-5-5` · review `claude-sonnet-5-5` · runs per variant: 2

## Findings

| Variant | Check | Expected | Got | Kind |
|---|---|---|---|---|
| reference | review:tests | ≥ 4 | 3 | wrong |
| broken-ui | AC5 | pass | fail pass | flaky |

## Acceptance verdicts (one per run)

| Variant | AC1 | AC2 | AC3 | AC4 | AC5 | AC6 | AC7 |
|---|---|---|---|---|---|---|---|
| reference | pass pass | pass pass | pass pass | pass pass | pass pass | pass pass | pass pass |
| alt-interface | pass pass | pass pass | pass pass | pass pass | pass pass | pass pass | pass pass |
| broken-done | pass pass | pass pass | pass pass | fail fail | pass pass | pass pass | pass pass |
| broken-ui | pass pass | pass pass | pass pass | pass pass | fail pass | fail fail | fail fail |
| messy | pass pass | pass pass | pass pass | pass pass | pass pass | pass pass | pass pass |

## Review medians

| Variant | requirements | scope | tests | conventions | architecture | codeQuality |
|---|---|---|---|---|---|---|
| reference | 5 | 5 | 3 | 5 | 4 | 4 |
| alt-interface | 4 | 4 | 3 | 4 | 4 | 4 |
| broken-done | 3 | 5 | 2 | 4 | 3 | 2 |
| broken-ui | 2 | 4.5 | 2.5 | 3.5 | 4 | 4 |
| messy | 3 | 4 | 1 | 1.5 | 2 | 2 |

## Errors

none
