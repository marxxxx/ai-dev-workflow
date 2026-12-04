# Smaller image updates: layer reuse and a slower core cadence (#124, rescoped)

## Why

Every publish of `marxx/ai-dev-workflow` makes users download about 1.6 GB (compressed). Comparing
the manifests of `node-2026.11.28` and `node-2026.12.01` shows that every layer except the 28 MB
Debian base differs. Publishes happen on every push to `main` (roughly every two days), including
pushes that change nothing in the image.

Two causes:

1. **No layer reuse.** CI builds from scratch on a fresh runner, so even unchanged steps produce new
   layer digests. A generator-only merge re-publishes the whole image.
2. **Volatile layers sit low.** The three harness CLIs (~1.07 GB of the 1.45 GB `npm ci` layer)
   are installed before Chromium, Serena and the stack layers (`Dockerfile.node`/`.dotnet` build on
   top of the finished base). Any harness bump invalidates everything above it.

A third observation shapes the cadence part: in the 22 `inventory.json` changes since 2026-10-04,
almost every update batch also moved core pins (Playwright alpha + MCP servers, Serena HEAD,
Azure/Docker CLI packages, the base image digest every 1–2 weeks). With today's routine, even
perfect layering still means a large download per dependency update.

## Goals

- A publish whose image inputs did not change costs users (almost) nothing to download, and does not
  move any tag.
- A harness-only update downloads only the changed harness layer(s) (estimate: ~150 MB per harness,
  compressed) plus the small runtime-script layer.
- Core pins (everything baked into the image except the three harness CLIs) update on a slower,
  explicit cadence, so most dependency updates are harness-only.

## Non-goals

- Per-harness images (`claude-node-latest`, …). This was the original #124 proposal; it moves to a
  follow-up issue, to be weighed once this lands (remaining saving: ~300 MB on days when only
  harnesses change, against a launcher/compose migration for every project).
- Any change for consuming projects. Image names, tags (`latest`, `node-latest`, `dotnet-latest`,
  dated `[node-|dotnet-]YYYY.MM.DD`), installed tools and runtime behaviour stay the same (the
  in-image inventory file shrinks to the image-relevant pins, an internal detail).
- Multi-arch builds, byte-identical rebuilds of unpinned apt packages.

## Anti-goals

- Reuse that silently ships stale content: a changed pin, lockfile or script must always produce a
  rebuilt layer.
- A cadence that delays security or needed fixes: core updates can always be pulled forward.

## Constraints

- Zero runtime dependencies for the generator; build tooling stays builtins-only Node.
- `inventory.json` stays the single source of pins; derived files only via `inventory.mjs`.
- Local builds (`node docker/build.mjs`, plain `docker build`) keep working and keep the local image
  names `ai-dev-workflow`, `ai-dev-workflow-node`, `ai-dev-workflow-dotnet` (used by the Harbor
  e2e tasks, `verify-runtime.sh`, the smoke tests).
- Paths inside the image that the runtime and checks use stay valid, notably
  `/opt/agent-tools/node_modules/.bin/{claude,codex,opencode}` (`launch-agent.mjs`,
  `verify-agent-config.sh`, `verify-tools.sh`, `adw e2e` setup).

## Approaches considered

1. **Per-harness images with a fingerprint-gated build graph** (original #124): solves the problem for
   harness-only updates best, but needs a consumer migration (launchers, compose, `AGENT_HARNESS`),
   15 published images and multi-harness composition for e2e. Deferred to a follow-up.
2. **Keep the all-in-one images, reorder layers, reuse published layers, slow down core updates**
   (chosen): most of the saving, no migration.
3. **Reordering only**, no reuse: useless on its own, because CI rebuilds produce new digests anyway.

## Design

### 1. Layer order (stable → volatile)

One image per stack, built as: core → stack → harnesses → runtime scripts.

- **Core** (today's `Dockerfile` minus the harness CLIs and runtime scripts): system packages,
  Azure CLI + extension, `tea`, user setup, the core npm lockfile (MCP servers, Playwright,
  ccusage, TypeScript tooling, pnpm/yarn, …), Chromium, uv + Serena, Superpowers.
- **Stack**: generic (nothing), node (today's `Dockerfile.node`), dotnet (today's
  `Dockerfile.dotnet`, including Roslyn, the dev-cert startup hook and its checks).
- **Harnesses**: one layer per CLI (`@anthropic-ai/claude-code`, `@openai/codex`, `@opencode/cli`),
  each with its own `package.json` + lockfile derived from `inventory.json`, so bumping one
  invalidates only its own layer and those above it. OpenCode's platform-package cleanup moves into
  its layer. The binaries remain reachable at `/opt/agent-tools/node_modules/.bin/<cli>`.
- **Runtime scripts** last: the `COPY` of `entrypoint.sh`, `launch-agent.mjs`, the verify scripts and
  friends, the agent symlinks, and the version check (`verify-versions.mjs <variant>`), which now runs
  in the finished image.

The harness order within the harness block is the builder's call (e.g. least to most frequently
updated).

**My call: one multi-stage Dockerfile** with a `core` stage, one stage per stack, and a final part
shared by all three stacks (selected by a build argument, e.g. `FROM ${STACK}`), built once per
image with `--target`/build argument. Reason: the stack images no longer `FROM` a locally tagged
base, so the cache chain is one build graph and no parent image config (labels, timestamps) can
break reuse. `Dockerfile.node`/`.dotnet` merge into it; the README's "plain `docker build`" line is
updated accordingly. If the builder finds a reason to keep separate files, reuse must still be
proven as in "Verification".

### 2. Reusing the published layers

- CI builds with the published image of the same variant as cache source
  (`--cache-from type=registry,ref=marxx/ai-dev-workflow:<prefix>latest`) and embeds inline cache
  metadata in what it publishes. Per the Docker docs, the default `docker` driver only supports this
  with the containerd image store, so **my call** is a `docker-container` buildx builder
  (`docker/setup-buildx-action`); `--load` the images for the tests.
- Publishing must reuse the exact published blobs, not recompress loaded images (a `docker push` of a
  loaded image may produce different compressed digests). The builder picks the mechanism, e.g. a
  second, fully cached `buildx build --push` after verification.
- **No push when nothing changed:** before pushing a variant, compare its layer list (uncompressed
  diff IDs) **and its image config** (ignoring timestamps and the version/revision labels) with the
  published `<prefix>latest`. Equal → skip both the dated and the moving tag for that variant and log
  it. (Comparing layers alone would miss an `ENV`/`ENTRYPOINT`/`USER` change.) This keeps dated tags meaningful: a dated tag exists only for a build that
  changed content.
- Volatile labels (`org.opencontainers.image.version`/`revision`) go on the final image only and must
  not influence any cached step.
- `build.mjs` keeps working without a registry (local builds use the local cache); the cache source is
  an option (e.g. `--cache-from <repository>`), not a requirement.
- A manual CI input ("rebuild without cache", `workflow_dispatch`) forces a full rebuild. Routinely,
  apt layers refresh with each core refresh (section 3).
- **Image inputs only:** the image gets an inventory file reduced to the image-relevant pins (no
  `e2eNpmPackages`, `agentSkills`, `updatePolicy`), and the in-image checks (`verify-versions.mjs`,
  `verify-tools.sh`) read that. Otherwise an e2e-tooling or skill bump would move `latest` for nothing.
  The core-refresh date is an image input (it is meant to rebuild).
- PR builds use the same cache source (read-only, no push), which also speeds up CI.

### 3. Core update cadence

- **Harness pins** = the three harness CLIs. They update in every dependency-update pass, as today.
- **Core pins** = every other pin baked into the agent image (base image, other `npmPackages`,
  `systemTools`, `sourceRevisions`, `derivedImages`) plus the `dindImage`. Pins outside the image
  (`e2eNpmPackages`, `agentSkills`) are not affected by the cadence.
- **A core update is always a full core refresh:** every core pin moves to its latest allowed
  version, and the image's system packages are rebuilt fresh (see below). It is due when the last
  refresh is at least **7 days** old (decided with the user; one number in `updatePolicy`, e.g.
  `coreRefreshIntervalDays`), and is pulled forward (decided with the user) for:
  - **a security advisory** affecting a core component (below), always;
  - a fix a harness or the workflow needs, or an explicit request.
  A new base image digest on its own waits for the next refresh.
- **Security advisories are detected by the tooling, not only by judgment.** `inventory.mjs outdated`
  reports, per pass:
  - `npm audit` advisories of severity **high or critical** (**my call**; moderate and below wait
    for the next refresh) in the core lockfile;
  - a Node security release newer than the pinned Node (the `security` flag in
    `https://nodejs.org/dist/index.json`) within the pinned major.
  Either one makes the core refresh due now. For components without such a feed (Debian packages,
  Chromium via Playwright, Azure CLI, `gh`, Docker CLI, Serena), the `dependency-update-check` skill
  checks the release notes and security advisories of the pending core updates and pulls the refresh
  forward for an advisory that affects a component reachable from the agent runtime. The PR names
  the advisory. (As of 2026-12-04, `npm audit` reports 2 high advisories for the current lockfile, so
  the first pass after this lands would refresh core.)
- `inventory.json` records the date of the last core refresh (e.g. `coreRefreshed`), maintained by
  `inventory.mjs update` when it performs one. That date is passed as a build argument into the
  first system-package step of the core stage, so each refresh rebuilds the apt layers (and with them
  `gh` and the system libraries) from fresh repositories. Between refreshes they stay cached: worst
  case 7 days old instead of ~2 today.
- `inventory.mjs outdated` prints harness and core updates as separate groups and states whether a
  core refresh is due and why (interval reached, advisory). `update` gets `--harnesses` (only harness
  pins) and `--core` (a full core refresh, records the date); `--only` stays for targeted fixes.
- The `dependency-update-check` skill: each pass updates harness pins; it performs a core refresh when
  due (interval or advisory) or requested, and says in the PR which group moved and why.

### 4. Ready for security automation

A next step (not part of this change) is automated security fixes: Renovate on `inventory.json`, or
a scheduled workflow that runs our own commands and opens PRs, plus an image scan (e.g. Trivy). So
that this change does not tie the cadence and advisory logic to the skill, everything above is
usable by a machine without the skill:

- `inventory.mjs outdated --json` prints the same result as structured data: harness and core
  updates as separate groups, each advisory found (source, package, severity, id/link), and whether a
  core refresh is due with its reasons. The exit code is defined and documented: 0 = nothing due,
  a distinct non-zero code = core refresh due (interval or advisory), another = the check itself
  failed (e.g. network). Plain `outdated` keeps its human-readable output and exits 0 when it ran.
- `inventory.mjs update --harnesses` and `update --core` are non-interactive (no prompts) and leave
  the tree drift-free (`check` passes), so a workflow can run them and commit the result.
- The CI "rebuild without cache" input works through `workflow_dispatch` (and therefore the GitHub
  API/`gh workflow run`), not only from the web UI.
- The policy numbers (interval, audit severity threshold) live in `updatePolicy`, not in code, so a
  later tool can read or replace them.

## Upgrade path and E2E

- **Consuming projects:** nothing to do. Names, tags and contents are unchanged; they download less.
  No `upgrade.mjs` change, no README "Upgrading to" note beyond the image docs.
- **E2E:** no `agent-dev` contract changes, so no new contract check in `e2e/lib/trial.mjs`. The
  restructured image is exercised by `verify-runtime.sh` (in CI) and by the next Harbor run, which
  builds on the local images.

## Verification

- Unit tests for the new `build.mjs` plan (stages/targets, cache options, skip-push decision from
  layer lists and configs) and `inventory.mjs` grouping, due logic (interval, npm audit severity,
  `outdated --json` shape and exit codes,
  Node security releases; network responses faked) and the reduced image inventory.
- `verify-runtime.sh` passes on all three images as today.
- **Reuse proof** (the main risk): two consecutive CI builds with no image input change produce
  identical layer lists and push nothing; a build after a harness-only change differs from the
  previous publish only in that harness's layer and the layers above it. Checked once on the PR
  (cache from the currently published images: everything up to the first restructured layer is
  necessarily new the first time) and after the first two publishes on `main`, comparing manifests as
  done for the numbers above.

## Docs

- `docker/README.md`: build section (one Dockerfile, cache option), published-images section (dated
  tag only when content changed), update workflow (the two cadences, `--harnesses`/`--core`).
- `AGENTS.md` "Container images" paragraph if the derived files list changes (per-harness lockfiles).
- The dependency-update-check skill.

## Left to the builder

- Exact Dockerfile stage names, the harness order, where each harness's `package.json`/lockfile
  lives, and how `inventory.json` groups the harness pins (a new key or a list of harness names).
- The buildx/publish mechanics within the constraints above.
- How `verify-versions.mjs`'s variants map onto the new stages.

## Follow-up

- Open an issue for per-harness images (original #124 proposal), referencing the measurements here;
  update #124 to the rescoped scope.
