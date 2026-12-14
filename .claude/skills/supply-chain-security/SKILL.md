---
name: supply-chain-security
description: Use when the ai-dev-workflow image scan (Trivy) fails in CI or on a security/core-refresh PR, the issue "Unresolved image vulnerabilities" appears, entries in docker/.trivyignore.yaml are about to expire, a Dependabot GitHub Actions PR arrives, a published ai-dev-workflow base image or Feature on GHCR is vulnerable, hijacked or compromised, or the maintainer asks about their supply-chain or security duties.
---

# Supply-chain security

## Overview

Guide the maintainer through one situation at a time. `docs/supply-chain-security.md` is the
reference: read its section for the situation before you act. This skill says how to run that
section with the maintainer: collect the facts yourself, decide together, change through the
normal paths, let CI prove it.

## Situations

| Trigger | Runbook section | Start with |
|---|---|---|
| Scan step fails on a PR, or a `security/core-refresh` PR | Handling a finding | `gh pr checks <n>`, then the failed log (below) and `node docker/tools/inventory.mjs outdated` |
| Issue *Unresolved image vulnerabilities* | Handling a finding | the scan run linked in the issue |
| Accept entries expire soon | Your duties → Before an accept-list expiry | `grep expired_at docker/.trivyignore.yaml \| sort \| uniq -c` |
| Dependabot Actions PR | Your duties | `gh pr diff <n>`: only SHA and version-comment changes of actions we already use |
| Bad image published (hijacked dependency, exploited CVE) | Incident | confirm the advisory with the maintainer, then freeze before anything else, including CI runs on `main` that haven't pushed yet |
| "What do I have to do?" | Your duties | summarize it with the next expiry date from the accept list |

## How to run it

1. **Collect.** Run the start commands. Read findings from the failed step:
   `gh run view <run-id> --log-failed | grep -E 'Total:|CVE-|GHSA-|│ .*│ +[1-9][0-9]* +│$'`.
   Long targets wrap: a line ending in `-` continues on the next row; join them for the exact path.
2. **Classify every finding** with the runbook's order: pin update → held major (decision issue) →
   vendor-bundled (accept) → accept. Check `outdated` before calling anything vendor-bundled.
3. **One decision round.** Show the maintainer a short table (finding, target, proposed action, why)
   and ask for go or changes. Don't edit before that.
4. **Change** on the PR's branch, or a new branch from `main`: pins only via `inventory.mjs`, accept
   entries only in `docker/.trivyignore.yaml`. Push, and let CI's scan be the check. Run
   `node docker/scan.mjs` locally only when `trivy` is on the PATH.
5. **Done** when the PR's `Container runtime (Linux)` check is green, it's merged, and the next
   nightly *Image scan* run opens neither a PR nor an issue.

**Expiry re-check without local Trivy:** on a branch, run a core refresh and delete every expiring
entry; push. CI's failing scan lists exactly what's still needed. Re-add only those, each with a
current statement and a new expiry. It takes no longer than bumping dates.

## Accept entries

One entry per CVE and target: `id`, `paths` (the exact reported file), `statement` (where the
vulnerable code comes from, why it can't be fixed now, whether the agents reach it),
`expired_at` at most 90 days after the merge date.

## What the maintainer does themselves

This account can't do these, so prepare the exact command and hand it over: GHCR package-visibility changes, retags and
package-version deletions, rotating secrets, repository settings and rulesets, the developer notice (draft it).

## Never

- Bump expiry dates in bulk, or add an entry without `expired_at`. A deferral is still an unchecked exception.
- Lower `GATE_SEVERITY` in `docker/scan.mjs`, or bypass the required checks.
- Edit derived files (Feature `pins.env`/`package*.json`, `docker/base/Dockerfile` `ARG`/`FROM` lines): use `inventory.mjs`.
- Roll back a pin with `inventory.mjs update`: it resolves npm's `latest`. Edit `inventory.json` by hand, then `sync`.
- Merge into `main` during an incident before the fix: every push to `main` runs `features.yml`, which publishes the base image when it changed and every Feature version not yet on GHCR.
