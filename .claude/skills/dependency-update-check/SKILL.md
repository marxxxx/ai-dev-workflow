---
name: dependency-update-check
description: Use when checking, updating, or bumping the docker/tools/inventory.json pinned dependency set (base image, npm packages, the ACP tooling adw e2e layers on a project image (e2eNpmPackages), system tools, serena/superpowers revisions, the agent skills adw installs) for ai-dev-workflow — classifies each available update as non-breaking, adjustable, or needs-a-decision and routes it to the correct PR or issue.
---

# Dependency Update Check

## Overview

Maintain the `docker/tools/inventory.json` pinned dependency set (base image, npm packages,
the ACP tooling in `e2eNpmPackages` that `adw e2e` layers on a project's dev image — an update there needs
only `sync` and `npm test`, no dev image rebuild — system tools, the serena / superpowers source revisions, and `agentSkills`: the `skills` CLI and
the commit of each third-party skill such as `show-me` that `adw init`/`upgrade` install into
consuming projects). The set also holds the pins of the Feature collection: `publishedBase` (the published base image digest;
refresh it with `update --only publishedBase` after a base publish), `buildNpmPackages` (`@devcontainers/cli`, the build tooling in
`docker/tools/build/`) and the Docker Debian packages of the `docker-in-docker` Feature (`dockerCeDebianPackage`, `containerdDebianPackage`,
`dockerCliDebianPackage`, `dockerBuildxDebianPackage`, `dockerComposeDebianPackage`).
Feature version bumps follow automatically: `sync` bumps the patch version of every Feature whose content changed, so a PR that
moves a Feature's pins carries the `features/versions.json` and `devcontainer-feature.json` changes. Check every pin against its
upstream source, classify the available updates, and take the correct action for each class in a
**single pass** — but split the result into **at most three PRs/issues**: one non-breaking PR,
one adjustable-breaking PR, one (or a few) needs-a-decision issue(s). **Never mix unrelated change
classes into one PR.**

**The iron rule:** never hand-edit derived files (`e2e/local/image/package.json` and its lockfile, the `docker/base/Dockerfile` `ARG`/`FROM` lines,
`agent-src/config/skills.json`, `features/src/*/{pins.env,package.json,package-lock.json}`, `features/versions.json`,
`agent-src/config/features.json`, `docker/tools/build/`). Always go through `inventory.json` +
`node docker/tools/inventory.mjs sync` (or `update`; both generate lockfiles with the base image's npm, so they need Docker), per `docker/README.md` and `AGENTS.md`.

## Workflow

### 1. Discover available updates

From the repo root:

```bash
node docker/tools/inventory.mjs outdated
```

This resolves the latest upstream version for every npm package, the `node:24-bookworm-slim` base
image, the published base digest (`publishedBase`), the Azure CLI Debian package + azure-devops extension, the Docker
Debian packages, `uv`, `tea`, the .NET SDK and `dotnet-ef` of the pinned channel, and the
serena / superpowers / `agentSkills` HEAD revisions and the `skills` CLI — honoring `updatePolicy` in `inventory.json` (major-version
holds, `npmFollowDependency` coupling such as `playwright` following `@playwright/mcp`). Treat its
output as the authoritative "current pin → latest available" diff for this pass. It groups the
result as Harness (the four harness CLIs; Vibe is looked up on PyPI, `harnessPyPackages`), Core (everything else in the image) and Outside the
image, then lists Advisories (npm audit of high or above on the lockfiles of the non-harness Features, Node security
releases) and the core refresh status (`due` or `not due`; `--json` exits 3 when due).

Harness and outside-the-image pins move on every pass (`update --harnesses`). Core pins move in a
full refresh (`update --core`) every 7 days, i.e. when `outdated` says due, or when asked. `outdated`
has no feed for some core components: for the pending core updates also check release notes and
advisories of Debian packages, Chromium via Playwright, Azure CLI, `gh`, the Docker CLI and Serena.
For an advisory that affects a component reachable from the agent runtime, pull the refresh forward.
It only sees new versions under the pinned package name: a pinned tool that moved to a new
npm package name never shows up, so also skim the harnesses'
release notes for a rename or a new major line.

For each changed dependency, fetch its changelog / release notes from upstream (npm `CHANGELOG.md`
or GitHub releases; Azure CLI / azure-devops extension release notes; .NET SDK release notes; the
serena / superpowers commit range between the pinned revision and new HEAD; for an `agentSkills`
entry only the commits under its `path`, e.g. `git log <old>..<new> -- plugins/show-me/`) to classify
the change. An `agentSkills` update ships with the npm package, not the image: it reaches projects
through `adw upgrade`, so it needs no image build. Judge it by what changes in the skill text:
a renamed skill, a moved `SKILL.md`, or a dropped `disable-model-invocation` breaks or changes
the `adw` skill's show-me hook, so it is adjustable or needs a decision, never non-breaking.

For a serena / superpowers revision, read the whole range: take the commit count from
`gh api repos/<owner>/<repo>/compare/<old>...<new>` (`total_commits`) and diff the `CHANGELOG.md`
between both revisions. Also diff the config templates the image builds on (serena's
`serena_config.template.yml`, read by `features/src/serena/lib/prepare-serena-config.mjs`): a changed default
there changes the image even when no changelog entry calls it breaking.

### 2. Classify each update

| Class | Definition |
|-------|------------|
| **Non-breaking** | Patch/minor (or a major explicitly allowed by `updatePolicy` — `npmMajorHolds` not hit) with no documented breaking API/CLI/config change for the surfaces this repo touches: the `docker/base/Dockerfile` build args, the Features in `features/src/` (`install.sh`, `lib/*.mjs`, `adw-configure`), `docker/tools/*.mjs`, `docker/*.sh`, MCP server configs. |
| **Adjustable** | Breaking, but the fix is mechanical and low-risk — a renamed CLI flag, moved config path, changed npm export, base `Dockerfile` `ARG` rename — locatable precisely in the changelog and patchable here with a scoped, verifiable change. |
| **Needs a decision** | Safe adaptation is unclear; affects security posture, authentication flows, or removes a relied-on feature; or `updatePolicy.npmMajorHolds` currently blocks the package at an old major and upstream has moved further ahead. |

### 3. Act per class

**Non-breaking → direct PR**

1. `node docker/tools/inventory.mjs update --harnesses` (every pass), `update --core` (when due, requested or pulled forward), or `update --only <names>` for a non-breaking npm subset (or edit
   `inventory.json` directly for non-npm pins, then `node docker/tools/inventory.mjs sync`).
   To combine group updates with class separation, use `update --harnesses` / `update --core` when that group has no needs-a-decision pin;
   otherwise run the group update, revert the held pin in `inventory.json`, run `node docker/tools/inventory.mjs sync`, and open the
   decision issue (only `--core` or plain `update` records the refresh date, so a due refresh must still run).
2. `node docker/tools/inventory.mjs check` must pass (no drift).
3. `npm ci --prefix docker/tools/build --ignore-scripts` (once; installs the devcontainer CLI), then
   `node docker/build.mjs` — confirm the base and every test image still build.
4. Run `bash docker/verify-runtime.sh`, the same verification CI's container job runs (unit tests,
   Feature unit tests, in-image tool and MCP probes, devcontainer smoke, Serena C#), **if a container
   runtime is available**; note in the PR if it could not run. It does not run the Feature scenario tests;
   for a Feature whose `install.sh` or `lib/` changed, also run them as `docker/README.md` ("Test a Feature locally")
   describes: `node features/run-tests.mjs -f <id> -i ai-dev-workflow-base -u dev` on the base image from step 3, plus a `-f`
   for each Feature its scenarios install (the matrix in `.github/workflows/features.yml`).
5. Open a PR titled `chore(docker): update <deps> (non-breaking)` summarizing each bump with a link
   to its changelog / release notes, naming which group moved (harness, core, outside the image) and why
   (7-day interval, advisory id, or request), and stating what was verified (check, build, tests).

**Adjustable breaking → PR with fixes**

1. Apply the same `update` / `sync` steps for this subset.
2. Make the **minimal** corresponding changes in the Features (`features/src/<id>/`), `docker/base/Dockerfile`,
   `docker/*.sh`, `docker/tools/*.mjs`, or MCP/config wiring so the stack keeps working — do not over-refactor
   beyond what the breaking change requires.
3. Verify with `inventory.mjs check`, `node docker/build.mjs`, `docker/verify-runtime.sh` and the scenario tests of
   every changed Feature (step 4 above).
4. Open a PR titled `fix(docker): adapt to <dep> breaking change` that: quotes the specific
   breaking change from the changelog, explains the adjustment, and lists verification steps. Flag
   anything you could not verify locally (e.g. requires the published Features on GHCR or a live
   Azure DevOps org).

**Needs a decision → issue, no code change**

1. **Do not** modify `inventory.json` or any derived file for this subset.
2. Open one GitHub issue titled `Dependency update needs a decision: <dep> <old> → <new>` (one per
   dependency, or one grouping closely related ones — e.g. a coordinated `playwright` +
   `@playwright/mcp` bump) containing:
   - current pin, target version, link to changelog / release notes;
   - the specific breaking change(s) found and why they need a human call;
   - any `updatePolicy` entry in force (e.g. `npmMajorHolds`);
   - a recommendation if you have one, **clearly marked as a suggestion**.
3. An advisory that `outdated` still lists as open after a refresh (recorded in `coreRefresh.openAdvisories`)
   also gets such an issue.
4. `@`-mention the repository owner for direction; do **not** open a PR for these in this pass.

## Constraints

- **Never hand-edit** the Feature pins and manifests, `e2e/local/image/package.json`, the `docker/base/Dockerfile`
  `ARG`/`FROM` lines or `agent-src/config/skills.json` — always route through `inventory.json` + `inventory.mjs sync`/`update`.
- Keep the three outcome classes in **separate** PRs/issues; never combine a non-breaking bump and
  a breaking adjustment in one PR.
- If `inventory.mjs check` reports drift you did not intend, **stop and fix it** before opening any
  PR — a merged PR must leave the repo drift-free.
- Do not touch unrelated pins outside this pass's diff.

## Common Mistakes

- Editing the `docker/base/Dockerfile` `FROM`/`ARG` lines, a Feature's `pins.env` or a `package-lock.json` by hand instead of via `inventory.json`.
- Bundling a mechanical breaking-change fix into the non-breaking PR "since it's small."
- Bumping a pin that `npmMajorHolds` is deliberately holding without opening a decision issue.
- Claiming build/tests passed without a container runtime — say so instead of implying full
  verification.
