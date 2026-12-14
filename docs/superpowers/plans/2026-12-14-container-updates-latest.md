# Container updates: latest by default, pinned as opt-in — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `./adw.sh rebuild` moves a project's adw Feature pins, base digest and harness versions to the newest
allowed state and recreates the container only when something moved; `container.updates: "pinned"` keeps today's
behaviour, and `upgrade` only ever moves pins forward.

**Architecture:** `devcontainer.json` always holds exact values. A new generator command `refresh`
(`agent-src/lib/refresh.mjs`) resolves the newest state with standard tools (`devcontainer outdated`,
`docker buildx imagetools inspect`, `npm view`) and writes it textually through `pins.mjs`. The launcher's
`rebuild` calls `refresh` through `npx` and compares `configHash` before and after to decide whether to recreate.

**Tech Stack:** Node ≥ 24 builtins only (`node:test`, `node:child_process`), JSONC edited as text.

**Spec:** `docs/superpowers/specs/2026-12-14-container-updates-latest-design.md`

## Global Constraints

- Zero runtime dependencies; `launch.mjs` runs in consumer projects with Node builtins only (AGENTS.md).
- Every edit of `devcontainer.json` is textual: comments, formatting and the user's entries stay byte for byte.
- Only `ghcr.io/marxxxx/ai-dev-workflow/*` Features, the adw base image and the `version` option of the Features
  `claude-code`, `codex`, `opencode` are touched.
- Modes: `.adw/project.json` `container.updates` = `"latest"` (default, also when missing) | `"pinned"`;
  `container.harnessMinAgeDays` default `2`, `0` takes the newest at once, used in `latest` mode only.
- Harness version in `latest` mode: highest `X.Y.Z` (no prerelease) with the same major as the release's pin, not
  above the `latest` dist-tag, published at least `harnessMinAgeDays` days ago; a newer major is reported only.
- Feature version in `latest` mode: `latest` from `devcontainer outdated` when `latestMajor` equals the current
  major; otherwise keep the pin and report the major (`run upgrade`).
- No pin or option ever moves backwards — not by `refresh`, not by `upgrade`.
- `refresh` writes `devcontainer.json` once, after all lookups; a failed lookup names itself and leaves its pin.
- LF line endings; a new or renamed non-test `lib/*.mjs` goes into `package.json` `files` in the same commit.

## Review Focus

1. A `devcontainer.json` with comments, trailing commas and Feature options on several lines: `refresh` and
   `upgrade` must change only the version text and the `version` option value. → Task 2 test
   `setFeatureOption keeps comments and other options`.
2. A project ahead of the adw release (a `latest` rebuild or a bot moved pins higher): `upgrade` must not move
   anything back, and `pinWarnings` must not call it "older". → Task 2 test `bumpPins never moves a pin backwards`.
3. No network / registry unreachable during `./adw.sh rebuild`: nothing half-written, the user is told which
   lookup failed and that `rebuild --force` recreates with the current pins. → Task 3 test
   `refresh keeps every pin when every lookup fails`, Task 5 test `rebuild: a failed refresh does not recreate`.
4. A Feature key with an options object already holding `"version": "pinned"` or a user value: replaced, never
   duplicated; a user value newer than the candidate stays. → Task 2 test `setFeatureOption replaces an existing
   version`, Task 3 test `refresh does not lower a harness version`.
5. `container.updates` with a typo (`"lastest"`) or a negative `harnessMinAgeDays`: a clear error, not a silent
   default. → Task 3 test `readUpdateMode rejects unknown values`.

---

### Task 1: `features.json` carries the harness packages and pinned versions

**Files:**
- Modify: `docker/tools/inventory.mjs` (`renderFeaturesConfig`, ~line 262)
- Modify: `agent-src/config/features.json` (re-derived by `node docker/tools/inventory.mjs sync`)
- Test: `docker/tests/inventory.test.mjs`

**Interfaces:**
- Produces: `features.harnesses` = `{ "claude-code": { package, version }, codex: {…}, opencode: {…} }`, keys are
  Feature ids, values from `FEATURE_HARNESS` and `inventory.harnessNpmPackages` (exact version, `versionOf`).

- [ ] **Step 1: Failing test** `renderFeaturesConfig lists each harness Feature's package and pinned version`:
  render with an inventory whose `harnessNpmPackages` is `{ '@anthropic-ai/claude-code': '2.1.336',
  '@openai/codex': '0.174.0', '@opencode/cli': '2.4.4' }` and assert
  `harnesses['claude-code']` deep-equals `{ package: '@anthropic-ai/claude-code', version: '2.1.336' }` and the keys
  are exactly `['claude-code', 'codex', 'opencode']`.
- [ ] **Step 2:** `node --test --test-name-pattern "harness Feature's package" docker/tests/inventory.test.mjs` → FAIL.
- [ ] **Step 3:** Add `harnesses` to the object `renderFeaturesConfig(inventory, versions)` returns (after
  `features`). Update its `$comment` only if it names the sources incompletely.
- [ ] **Step 4:** Test passes; `node docker/tools/inventory.mjs sync` rewrites `agent-src/config/features.json`;
  `node docker/tools/inventory.mjs check` and `node --test docker/tests/*.test.mjs` and `npm test` pass.
- [ ] **Step 5: Commit** `feat(features): features.json names the harness packages and their pinned versions (#143)`.

### Task 2: `pins.mjs` — forward-only pins, mode-aware base, harness options

**Files:**
- Modify: `agent-src/lib/pins.mjs`
- Test: `agent-src/lib/pins.test.mjs`

**Interfaces:**
- Consumes: `features.harnesses` (Task 1).
- Produces (all exported from `pins.mjs`):
  - `compareVersions(a: string, b: string): -1 | 0 | 1` — `X.Y.Z` numeric compare.
  - `findFeatureOption(text: string, featureKey: string, option: string): string | null` — the current string value
    of `option` in the options object of `"<featureKey>"`, or null.
  - `setFeatureOption(text: string, featureKey: string, option: string, value: string): string` — textual JSONC
    edit: `{}` (any whitespace) → `{ "<option>": "<value>" }`; an existing top-level `"<option>": "…"` gets its
    string replaced; otherwise `"<option>": "<value>", ` is inserted after `{`. Scans strings and comments
    correctly; throws when `featureKey` is not a key followed by an object.
  - `bumpPins(text, features, { mode = 'latest' } = {})` — as today, but a Feature pin moves only when the
    release's version is higher; the base digest moves only when `mode === 'pinned'`; for each harness Feature
    present (any version tag) an explicit `version` option lower than `features.harnesses[id].version` is raised to
    it (`"pinned"` or a non-semver value stays). `changes` entries keep `{ from, to }`
    (`claude-code version 2.1.300` → `2.1.336` for options).
  - `bumpProjectPins(projectRoot, { dryRun, features, mode = 'latest' })` and
    `pinWarnings(projectRoot, { features, mode = 'latest' })` pass `mode` to `bumpPins`. `pins.mjs` never reads
    `.adw/project.json`; Task 3 wires the project's mode in.

- [ ] **Step 1: Failing tests** in `pins.test.mjs`:
  - `bumpPins never moves a pin backwards`: text pins `toolstack:1.0.12`, release says `1.0.9` → text unchanged,
    `changes` empty; `toolstack:1.0.6` → `1.0.9`.
  - `bumpPins moves the base digest only in pinned mode`: same text, `mode: 'latest'` keeps the digest, `'pinned'`
    replaces it.
  - `bumpPins raises an older explicit harness version, never lowers one`: `claude-code:1.0.1": { "version":
    "2.1.300" }` → `2.1.336`; `"2.1.400"` stays; `"pinned"` stays; `{}` stays `{}` (no option added).
  - `setFeatureOption keeps comments and other options`: input
    ```jsonc
    "ghcr.io/marxxxx/ai-dev-workflow/codex:1.0.1": { // harness
      "foo": "bar",
    },
    ```
    with `version`=`0.175.0` → only `"version": "0.175.0", ` is added after `{`; comment and `"foo"` byte-equal.
  - `setFeatureOption replaces an existing version`: `{ "version": "pinned" }` → `{ "version": "0.175.0" }`, one
    `"version"` key in the result (`findFeatureOption` returns the new value).
  - `setFeatureOption on an empty object`: `{}` and `{ }` → `{ "version": "x" }`.
- [ ] **Step 2:** `node --test agent-src/lib/pins.test.mjs` → the new tests FAIL.
- [ ] **Step 3:** Implement the interfaces above in `pins.mjs`. `pinWarnings` wording stays.
- [ ] **Step 4:** `node --test agent-src/lib/pins.test.mjs` and `npm test` pass.
- [ ] **Step 5: Commit** `feat(pins): upgrade only moves pins forward; harness versions; base only in pinned mode (#143)`.

### Task 3: `refresh.mjs` — resolve the newest allowed state

**Files:**
- Create: `agent-src/lib/refresh.mjs` (add to `package.json` `files`)
- Modify: `agent-src/generate.mjs` (`upgrade`, `generate`, `check` pass `readUpdateMode(project).mode` to
  `bumpProjectPins` / `pinWarnings`)
- Test: `agent-src/lib/refresh.test.mjs`

**Interfaces:**
- Consumes: `compareVersions`, `findFeatureOption`, `setFeatureOption` (Task 2); `loadFeaturesConfig`,
  `HARNESS_FEATURE` (`container.mjs`); `parseJsonc` (`jsonc.mjs`).
- Produces:
  - `readUpdateMode(project: object): { mode: 'latest' | 'pinned', minAgeDays: number }` — throws
    `` `.adw/project.json: container.updates must be "latest" or "pinned" (got "<v>")` `` and
    `` `… container.harnessMinAgeDays must be a number ≥ 0` ``.
  - `pickHarnessVersion({ time: object, distTags: object, major: number, minAgeDays: number, now: number }):
    { version: string | null, newerMajor: string | null }`.
  - `newerFeatureVersions(outdated: object, registry: string): { changes: { id, from, to }[], majors: { id,
    current, latest }[] }` — from `devcontainer outdated --output-format json` (`{ features: { "<ref>": { current,
    latest, latestMajor } } }`), adw registry refs with an `X.Y.Z` tag only, `to` only when higher.
  - `refresh(projectRoot: string, { dryRun = false, run, now = Date.now(), features = loadFeaturesConfig(),
    log = console.error } = {}): { mode, changes: string[], problems: string[], majors: string[] }` — in `pinned`
    mode returns without lookups; otherwise looks up Features, base (`<repo>:latest`, `repo` = `features.base`
    before `@`, digest from `JSON.parse(stdout).digest` of `docker buildx imagetools inspect <ref> --format
    '{{json .Manifest}}'`), and each harness Feature present (`npm view <package> time dist-tags --json`), then
    writes once. `run(cmd: string, args: string[]): { status, stdout, stderr }`; the default runs `npx` /
    `docker` / `npm` through `spawnSync` with `shell` on win32 and honours `ADW_NPX`, `ADW_DOCKER`, `ADW_NPM`
    (as `skills.mjs` does for `ADW_NPX`). `devcontainer outdated` runs as
    `npx --yes @devcontainers/cli@<features.devcontainerCli> outdated --workspace-folder <root> --output-format json`.
  - A harness option is set only when the picked version is higher than the current explicit value (an absent
    option counts as the release pin `features.harnesses[id].version`).

- [ ] **Step 1: Failing tests** (fake `run` returning canned stdout per command):
  - `readUpdateMode defaults to latest and 2 days`: `{}` → `{ mode: 'latest', minAgeDays: 2 }`;
    `{ container: { updates: 'pinned' } }` → pinned.
  - `readUpdateMode rejects unknown values`: `'lastest'` and `harnessMinAgeDays: -1` throw the messages above.
  - `pickHarnessVersion takes the newest old-enough release in the major`: `now` = `2026-12-14T00:00Z`, time
    `{ '2.1.330': '2026-12-01', '2.1.340': '2026-12-11', '2.1.346': '2026-12-13', '2.2.0-beta.1': '2026-12-01',
    '3.0.0': '2026-12-02' }`, distTags `{ latest: '3.0.0' }`, major 2, minAgeDays 2 → `{ version: '2.1.340',
    newerMajor: '3.0.0' }`; minAgeDays 0 → `2.1.346`.
  - `pickHarnessVersion never goes above the latest dist-tag`: latest `2.1.330` → `2.1.330`.
  - `newerFeatureVersions holds back a new major`: `toolstack` current `1.0.9` latest `2.0.0` latestMajor `2` →
    no change, one major entry; `codex` `1.0.1` → `1.0.3` → one change; a non-adw ref is ignored.
  - `refresh moves Features, base and harnesses and writes once` on a temp project (devcontainer.json with
    comments, `claude-code:1.0.1": {}`): resulting text has the new Feature tag, the new base digest and
    `{ "version": "2.1.340" }`; `changes` has three entries.
  - `refresh keeps every pin when every lookup fails`: every `run` returns status 1 → file byte-identical,
    `problems` names `devcontainer outdated`, `base image`, `@anthropic-ai/claude-code`.
  - `refresh does not lower a harness version`: option `"2.1.400"`, candidate `2.1.340` → unchanged.
  - `refresh in pinned mode looks nothing up`: `run` never called, `mode: 'pinned'`.
  - `refresh --dry-run writes nothing` but returns the changes.
- [ ] **Step 2:** `node --test agent-src/lib/refresh.test.mjs` → FAIL (module missing).
- [ ] **Step 3:** Implement `refresh.mjs`; add `"agent-src/lib/refresh.mjs"` to `package.json` `files`; wire the
  mode into `generate.mjs` (an invalid `container` value fails `generate`/`check`/`upgrade` with the
  `readUpdateMode` message).
- [ ] **Step 4:** Tests pass; `npm pack --dry-run` lists `agent-src/lib/refresh.mjs`; `npm test` passes.
- [ ] **Step 5: Commit** `feat(refresh): resolve the newest Features, base and harness versions (#143)`.

### Task 4: `adw refresh` command

**Files:**
- Modify: `agent-src/generate.mjs` (dispatch, header comment, unknown-command list)
- Test: `agent-src/cli.test.mjs`

**Interfaces:**
- Consumes: `refresh` (Task 3).
- Produces: `npx @strobl_dev/adw@<v> refresh [--root <dir>] [--dry-run]` — prints one line per change
  (`toolstack 1.0.9 → 1.0.10`, `claude-code version 2.1.336 → 2.1.340`, `base sha256:abc… → sha256:def…`), one per
  problem and per held-back major (`toolstack 2.0.0 is out; run npx @strobl_dev/adw@<new> upgrade`), or
  `Up to date.`, or in pinned mode `container.updates is "pinned": versions move with upgrade or your own bot.`;
  exit 0 when it ran, 1 when `devcontainer.json` is missing/unreadable or `.adw/project.json` is invalid.

- [ ] **Step 1: Failing tests** `refresh in pinned mode prints the pinned note and exits 0` and `refresh without a
  devcontainer.json exits 1` via `runCli(['refresh', '--root', root])` (no network: pinned mode, missing file).
- [ ] **Step 2:** `node --test --test-name-pattern "^refresh" agent-src/cli.test.mjs` → FAIL.
- [ ] **Step 3:** Add the `refresh` command to `main()`, after `assertCurrentLayout` (an old layout is refused as for
  `generate`), and to the header comment and the unknown-command message.
- [ ] **Step 4:** Tests and `npm test` pass.
- [ ] **Step 5: Commit** `feat(cli): adw refresh (#143)`.

### Task 5: the launcher's `rebuild`

**Files:**
- Modify: `agent-src/container/launch.mjs` (`main`, header comment, new `refreshArgs`)
- Modify: `adw.sh`, `adw.ps1`, `.adw/launch.mjs` of this repo (regenerated)
- Test: `agent-src/lib/launchers.test.mjs`

**Interfaces:**
- Consumes: the `refresh` command (Task 4) through `ADW` (`@@PACKAGE_SPEC@@`).
- Produces: `refreshArgs(root) = ['--yes', ADW, 'refresh', '--root', root]`; `updateMode(root): 'latest' |
  'pinned'` (reads `.adw/project.json`, missing file/key → `latest`; launch.mjs cannot import the generator, so it
  repeats only this one lookup); `rebuild` flow:
  - `rebuild --force` (either mode) and `rebuild` in `pinned` mode → `up --remove-existing-container`, as today.
  - `rebuild` in `latest` mode → `h0 = configHash(root)`; run `refreshArgs` (stdio inherit); non-zero → log
    `Could not look up newer versions; nothing was rebuilt. ./adw.sh rebuild --force recreates the container with
    the current pins.` and return its status; `configHash(root) === h0` → log `Up to date; the container was not
    recreated (./adw.sh rebuild --force recreates it anyway).` and return 0; otherwise recreate and, on success,
    log `Updated .devcontainer/devcontainer.json; commit it with devcontainer-lock.json so the others follow.`

- [ ] **Step 1: Failing tests** with the existing `runMain` fake spawn (`calls[i].a` are npx args):
  - `rebuild in latest mode runs refresh, then recreates when the config changed` (fake spawn edits
    `.devcontainer/devcontainer.json` on the refresh call) → calls `refresh`, then `up … --remove-existing-container`.
  - `rebuild: nothing to update does not recreate` → only the refresh call, status 0, the "Up to date" log.
  - `rebuild: a failed refresh does not recreate` → refresh status 1 → no `up`, status 1, the log above.
  - `rebuild --force recreates without refresh` and `rebuild in pinned mode recreates without refresh`.
  - Adjust the existing `main: rebuild removes the existing container…` and `main: rebuild stores the hash too`
    tests to use `--force` or pinned mode.
- [ ] **Step 2:** `node --test agent-src/lib/launchers.test.mjs` → FAIL.
- [ ] **Step 3:** Implement in `launch.mjs`; update its header comment (`./adw.sh rebuild [--force]`).
- [ ] **Step 4:** Tests pass; `node agent-src/generate.mjs generate --root .` then `check --root .` is clean;
  `npm test` passes.
- [ ] **Step 5: Commit** `feat(launcher): rebuild follows the newest versions; --force recreates (#143)`.

### Task 6: `init` starts in `latest` mode on the newest state

**Files:**
- Modify: `agent-src/lib/onboard.mjs` (`cmdInit`, `setUpContainer`)
- Test: `agent-src/lib/onboard.test.mjs`

**Interfaces:**
- Consumes: `refresh` (Task 3).
- Produces: a new `.adw/project.json` written with a container set up gets `"container": { "updates": "latest" }`;
  after `writeContainerFiles`, `setUpContainer` runs `refresh(projectRoot, { run })` (injectable through
  `cmdInit(projectRoot, { prompter, runSkill, runRefresh })`) and prints its changes; problems print as
  `Warning: … — the release's pins stay; ./adw.sh rebuild retries.` and never fail `init`. An existing
  `devcontainer.json` (skipped) is not refreshed.

- [ ] **Step 1: Failing tests:** `init with a container writes container.updates latest and refreshes the new
  devcontainer.json` (fake run moves `claude-code` to `2.1.340`, assert the option in the file) and `init: a failed
  refresh is a warning, init exits 0`.
- [ ] **Step 2:** `node --test agent-src/lib/onboard.test.mjs` → FAIL.
- [ ] **Step 3:** Implement. Existing init CLI tests run with `ADW_NPX`/`ADW_DOCKER` fakes; give them `ADW_NPM`
  too in `test-helpers.mjs` if a lookup would otherwise reach the network.
- [ ] **Step 4:** `npm test` passes.
- [ ] **Step 5: Commit** `feat(init): new containers follow the newest versions (#143)`.

### Task 7: Docs and this repo's mode

**Files:**
- Modify: `README.md` (file table row for `devcontainer-lock.json`; *Run in a container*; *Updating* → **Upgrading to v0.45**)
- Modify: `docker/README.md` (*Set up a consuming project*: `rebuild` / `rebuild --force`, the two modes)
- Modify: `agent-src/container/README.md` (the generated `.adw/README.md`: how to update, how to pin)
- Modify: `.adw/project.json` of this repo: `"container": { "updates": "pinned" }`
- Modify: `docs/superpowers/plans/2026-12-08-devcontainer-features-followups.md` (manual check: `./adw.sh rebuild`
  on a migrated project moves pins and recreates; a second clone recreates after pulling the commit)

- [ ] **Step 1:** README file table: `.devcontainer/devcontainer-lock.json` — "written by the Dev Container CLI;
  `./adw.sh rebuild` updates it with `devcontainer.json`" (committed: yes). *Run in a container*: one paragraph —
  `./adw.sh rebuild` moves the adw Features, the base image and the harness CLIs to their newest versions (harness
  releases at least two days old, within the major adw pins) and recreates the container when something moved;
  commit the two files so the team follows; `rebuild --force` recreates anyway; `"container": { "updates":
  "pinned" }` keeps fixed versions for `upgrade` or your own Dependabot (`devcontainers` ecosystem) / Renovate,
  `harnessMinAgeDays` sets the wait. **Upgrading to v0.45**: add one sentence with the same content in short.
- [ ] **Step 2:** `docker/README.md` and `agent-src/container/README.md` likewise, only what a user needs.
- [ ] **Step 3:** `.adw/project.json` pinned; `node agent-src/generate.mjs check --root .` clean; `npm test` passes.
- [ ] **Step 4: Commit** `docs: container updates follow the newest versions; pinned is opt-in (#143)`.
