# Workspace volume Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put the Dev Container's `/workspace` in a per-project named volume seeded by `git clone` from the host's read-only `.git`. The container pushes to a bare outbox repo (`.adw/outbox`) that the host fetches from, and every `node_modules` masking volume goes away.

**Architecture:** devcontainer.json carries only mounts: a volume `workspaceMount`, the host `.git` read-only, and `.adw/outbox` read-write. The toolstack Feature's new `onCreateCommand` (`adw-seed-workspace`) clones and wires the remotes. On the generator side, `container.mjs` writes the new layout for `init`, and `devcontainer-migrate.mjs` writes it for old compose setups. A new `workspace-volume.mjs` rewrites existing devcontainer.json/compose.yml in `upgrade`. The launcher and `init`/`upgrade` add the host's `adw` remote.

**Tech Stack:** Node ≥24 builtins only (generator, launcher, toolstack lib), bash (entrypoint), git, Dev Containers CLI.

**Spec:** `docs/superpowers/specs/2026-12-15-workspace-volume-design.md`

## Global Constraints

- Zero runtime dependencies; `agent-src/container/launch.mjs` runs in consumer projects: Node builtins only.
- LF line endings everywhere.
- Every non-test `agent-src/lib/*.mjs` added must be listed in `package.json` `files` (verify with `npm pack --dry-run`).
- Volume source: `adw-workspace-${devcontainerId}`; mount targets `/workspace`, `/var/lib/adw/host.git` (readonly), `/var/lib/adw/outbox.git`.
- Host-side paths: `.adw/outbox` (bare repo dir, git-ignored except `.adw/outbox/.gitkeep`); host remote name `adw`; container remote name `host` (fetch URL host.git, push URL outbox.git).
- Seed and launcher/`init`/`upgrade` git helpers are **never fatal**: they warn and the container/command continues.
- Never hand-edit generated files or derived pins; `node docker/tools/inventory.mjs sync` moves the toolstack version (move `docker/tools/node_modules` aside first).
- Keep `features/src/toolstack/lib/workspace-mounts.mjs` and the entrypoint's nested-volume ownership loop (spec: projects that haven't upgraded yet still have masks). The `nested-mask-*` Feature scenarios stay.
- User docs state only the user-visible change and what to do.
- Tests only for logic; no tests for prose changes.

## Review Focus

1. **The host checkout has a branch other than main checked out, plus local-only commits.** The seed must check out that same branch at the same commit, with its upstream set to `origin/<branch>` when the host had that upstream. Pinned in Task 1 (`seed: clones the host's current branch and its upstream`).
2. **devcontainer.json the user edited** (comments, a custom `workspaceMount`, a mask they wrote themselves with another name). `upgrade` keeps comments, leaves a custom `workspaceMount` alone and reports it, and removes only the `adw-nm-${devcontainerId}-*` masks. Pinned in Task 4.
3. **A second `upgrade` run, or a run on an already migrated project.** It changes nothing and reports nothing. Pinned in Task 4 (`idempotent`).
4. **The project root has no `.git`.** `./adw.sh` stops with one clear line instead of Docker's mount error. Pinned in Task 3 (`main: refuses without .git`).
5. **The outbox mount is missing (a hand-written config) or the outbox dir already holds a repo (a second volume, a moved folder).** The seed warns, or reuses the repo without re-initialising it. Pinned in Task 1 (`seed: reuses an existing outbox repo`, `seed: warns without an outbox`).

---

### Task 1: `adw-seed-workspace` in the toolstack Feature

**Files:**
- Create: `features/src/toolstack/lib/seed-workspace.mjs`, `features/src/toolstack/lib/seed-workspace.test.mjs`, `features/src/toolstack/bin/adw-seed-workspace`
- Modify: `features/src/toolstack/devcontainer-feature.json`, `features/src/toolstack/install.sh`, `features/src/toolstack/entrypoint.sh`, `features/src/toolstack/README.md`

**Interfaces:**
- Produces: `seedWorkspace({ workspace, hostGit, outbox, run, log, warn }) → { status: 'seeded' | 'present' | 'skipped', reason?: string }`.
  - `run(argv, { cwd }) → { status, stdout, stderr }` (spawnSync wrapper).
  - `log`/`warn(message: string)`.
  - Env defaults in the bin: `ADW_WORKSPACE || '/workspace'`, `ADW_HOST_GIT || '/var/lib/adw/host.git'`, `ADW_OUTBOX || '/var/lib/adw/outbox.git'`.
- Produces: the Feature's `"onCreateCommand": "adw-seed-workspace"`.

- [ ] **Step 1: Write the failing tests** in `seed-workspace.test.mjs`. They use real `git` in a temp dir: a "host" repo with commits on `main` and on `feature/x` (checked out), a remote `origin` with tracking refs (`git update-ref refs/remotes/origin/main …`), and `branch.feature/x.remote=origin`, `branch.feature/x.merge=refs/heads/feature/x`. `workspace` and `outbox` are empty temp dirs; `outbox` holds a `.gitkeep`.
  - `seed: clones the host's current branch and its upstream`. In the workspace: HEAD is `feature/x` at the host's sha; `git remote get-url host` is hostGit; `git remote get-url --push host` is outbox; `git remote get-url origin` is the host's origin URL; `refs/remotes/origin/main` exists; `git config branch.feature/x.remote` is `origin`. Returns `{ status: 'seeded' }`.
  - `seed: initialises the outbox and a push lands there`. `git -C outbox rev-parse --is-bare-repository` is `true`. Commit in the workspace, then `git push host feature/x`, then `git -C outbox rev-parse feature/x` equals the workspace HEAD.
  - `seed: reuses an existing outbox repo`. Pre-init the outbox bare with a branch `old`; after the seed, `old` still exists.
  - `seed: warns without an outbox`. With `outbox` pointing at a missing path: seeded, the push URL is not set, and one warning matches `/outbox/`.
  - `seed: no-op when the workspace already holds a repo` → `{ status: 'present' }`, and no git command is run (spy `run`).
  - `seed: skips a non-empty workspace without .git` → `skipped`, warning matches `/not empty/`.
  - `seed: skips without a host repository` (hostGit missing) and `seed: skips a gitfile host` (hostGit is a file containing `gitdir: …`) → `skipped`, each with one warning.
  - `seed: a failing clone warns and never throws`. `run` returns status 128 for `clone` → `skipped`, one warning.
  - `seed: submodule failure only warns`. The host has a `.gitmodules` with an unreachable URL → `seeded`, one warning.
  - `seed: the note names branch, short sha and git fetch adw`. One `log` call matches `/feature\/x/`, `/[0-9a-f]{7}/` and `/git fetch adw/`.

- [ ] **Step 2: Run, expect FAIL** (`Cannot find module`): `node --test features/src/toolstack/lib/seed-workspace.test.mjs`

- [ ] **Step 3: Implement `seedWorkspace` in `seed-workspace.mjs`.** Order, as the spec gives it:
  1. no-op checks;
  2. `safe.directory` for hostGit and outbox via `git config --global --get-all` / `--add`;
  3. `git clone --no-hardlinks --origin host <hostGit> <workspace>`;
  4. outbox: `git init --bare` only when `git -C outbox rev-parse --git-dir` fails, then `git remote set-url --push host <outbox>`;
  5. remotes: `git --git-dir <hostGit> config --get-regexp '^remote\..*\.url$'`, skipping `host`; for each, `remote add`, then `git fetch host 'refs/remotes/<r>/*:refs/remotes/<r>/*'`; copy `branch.<b>.remote`/`branch.<b>.merge` from the host config;
  6. `git submodule update --init --recursive` when `.gitmodules` exists;
  7. log the note.

  Every git failure goes through `warn`. Add a `main` guard (as in `workspace-mounts.mjs`) that is not needed by the bin.

- [ ] **Step 4: Run, expect PASS.**

- [ ] **Step 5: Wire it up.**
  - `bin/adw-seed-workspace`: a node script modelled on `bin/adw-configure`, with the same root refusal via `rootRefusal` from `configure.mjs`. It always exits 0 and prefixes messages with `adw-seed-workspace:`.
  - `install.sh`: install the bin next to `adw-configure`, with the `/usr/local/bin` symlink. Add `install -d -o "$REMOTE_USER" -g "$REMOTE_GROUP" -m 0755 /workspace` when `/workspace` is missing; chown it otherwise.
  - `devcontainer-feature.json`: add `"onCreateCommand": "adw-seed-workspace"`.
  - `entrypoint.sh` `repair_all`: chown `$WORKSPACE` itself (not recursively) to the owner only when `find "$WORKSPACE" -mindepth 1 -maxdepth 1 | read` finds nothing, i.e. it is empty.
  - README: replace "Without adw" with the volume pattern (the three mounts from the spec, and the seed's behaviour). Drop nothing about the nested ownership loop; it stays.

- [ ] **Step 6: Run** `node --test features/src/toolstack/lib/*.test.mjs` → PASS. Then commit:
```bash
git add features/src/toolstack
git commit -m "feat(toolstack): seed /workspace from the read-only host .git, push to the outbox"
```

### Task 2: Remove the host-artifact advisory

**Files:**
- Delete: `features/src/toolstack/lib/check-host-artifacts.mjs`, `features/src/toolstack/lib/check-host-artifacts.test.mjs`
- Modify: `features/src/toolstack/lib/configure.mjs:321-327` (drop the `findHostArtifacts` try-block and its import), `features/src/toolstack/lib/configure.test.mjs` (drop the cases asserting host-artifact warnings)

- [ ] **Step 1:** Delete the two files and the advisory block; keep `gitDirOutside` and safe.directory.
- [ ] **Step 2: Run** `node --test features/src/toolstack/lib/*.test.mjs` → PASS. `grep -rn "check-host-artifacts\|findHostArtifacts" features agent-src docker e2e` finds only `agent-src/lib/container.*` (Task 3 removes those).
- [ ] **Step 3: Commit** `refactor(toolstack): drop the host-artifact advisory; the workspace is no longer shared with the host`.

### Task 3: Generator layout, outbox and the host `adw` remote (init and launcher)

**Files:**
- Modify: `agent-src/lib/constants.mjs`, `agent-src/lib/container.mjs`, `agent-src/container/launch.mjs`, `agent-src/lib/onboard.mjs` (`setUpContainer`)
- Test: `agent-src/lib/container.test.mjs`, `agent-src/lib/launchers.test.mjs`, `agent-src/lib/onboard.test.mjs`

**Interfaces:**
- Produces (constants.mjs):
  - `WORKSPACE_VOLUME_MOUNT = 'source=adw-workspace-${devcontainerId},target=/workspace,type=volume'`
  - `OLD_WORKSPACE_MOUNT = 'source=${localWorkspaceFolder},target=/workspace,type=bind'`
  - `HOST_GIT_TARGET = '/var/lib/adw/host.git'`, `OUTBOX_TARGET = '/var/lib/adw/outbox.git'`, `OUTBOX_DIR = '.adw/outbox'`, `HOST_REMOTE = 'adw'`
  - `HOST_GIT_MOUNT = 'source=${localWorkspaceFolder}/.git,target=/var/lib/adw/host.git,type=bind,readonly'`
  - `OUTBOX_MOUNT = 'source=${localWorkspaceFolder}/.adw/outbox,target=/var/lib/adw/outbox.git,type=bind'`
- Produces (launch.mjs, exported):
  - `ensureOutbox(root) → boolean`: creates `.adw/outbox/.gitkeep` when missing; returns whether it wrote it.
  - `ensureHostRemote(root, { spawn = spawnSync } = {}) → 'added' | 'present' | 'skipped'`. The URL is `path.resolve(root, '.adw/outbox')` with forward slashes. It never throws, and returns `skipped` when `root/.git` is missing or git fails.
  - `mountsHostGit(root) → boolean`: whether `.devcontainer/devcontainer.json` or `.devcontainer/compose.yml` contains `/var/lib/adw/host.git`.
  - launch.mjs cannot import `constants.mjs` (it is copied into projects), so it repeats the three literals it needs. A test pins them equal to the constants.
- Produces (container.mjs): `devcontainerConfig({...})` without `masks`; `DEVCONTAINER_IGNORES` gains `'.adw/outbox/*'`, `'!.adw/outbox/.gitkeep'`. Removed: `nodeModulesTargets`, `maskSlug`.

- [ ] **Step 1: Write the failing tests.**
  - container.test: `devcontainerConfig: the workspace is a volume, the host .git read-only, the outbox writable`. Asserts `c.workspaceMount === WORKSPACE_VOLUME_MOUNT`, `c.mounts` deep-equals `[HOST_GIT_MOUNT, OUTBOX_MOUNT]` for generic and for node.
  - container.test: `writeContainerFiles: writes .adw/outbox/.gitkeep and git-ignores the outbox`.
  - Replace the `nodeModulesTargets`/masks tests (lines ~170-250) with these.
  - launchers.test: `ensureHostRemote: adds adw pointing at the outbox, once` uses a real `git init` temp root: first call `added`, second `present`, and `git remote get-url adw` ends with `/.adw/outbox`. Also `ensureHostRemote: skipped without .git`.
  - launchers.test: `main: refuses without .git when the config mounts the host .git`. A fake spawn is never called, the return is 1, and the log matches `/git repository/`.
  - launchers.test: `main: creates the outbox and the remote before up`, with the fake spawn recording `up`.
  - launchers.test: `launch literals equal the constants`.
  - onboard.test: change line ~181 to assert that the node stack has no `/workspace/node_modules` mount and has the outbox mount. Add `cmdInit adds the adw remote in a git repository`.

- [ ] **Step 2: Run, expect FAIL:** `node --test agent-src/lib/container.test.mjs agent-src/lib/launchers.test.mjs agent-src/lib/onboard.test.mjs`

- [ ] **Step 3: Implement.**
  - `container.mjs`: the new `workspaceMount`/`mounts`; drop masks; `writeContainerFiles` calls `ensureOutbox` and `ensureHostRemote` (both imported from `../container/launch.mjs`). It reports `.adw/outbox/.gitkeep` in `written`.
  - `launch.mjs` `main`: after the compose-setup check, `if (mountsHostGit(root) && !fs.existsSync(path.join(root, '.git')))` → log `adw needs a git repository here: run git init and commit, then start again.`, return 1. Then `ensureOutbox(root)` and `ensureHostRemote(root, { spawn })` before `up`, skipped for `refresh`.
  - `onboard.mjs` `setUpContainer`: warn when the root has no `.git` directory (`git init` before `./adw.sh`).

- [ ] **Step 4: Run, expect PASS**, then `npm test` → PASS. Fix the other tests that pinned the old mount (grep `type=bind` in `agent-src/**/*.test.mjs`).

- [ ] **Step 5: Commit** `feat: Dev Container workspace in a named volume with a read-only host .git and an outbox`.

### Task 4: `upgrade` moves existing projects (`workspace-volume.mjs`)

**Files:**
- Modify: `agent-src/lib/jsonc.mjs` (export the scanners), `agent-src/lib/pins.mjs` (import them instead of its private copies), `agent-src/generate.mjs` (`upgrade`), `package.json` (`files`)
- Create: `agent-src/lib/workspace-volume.mjs`, `agent-src/lib/workspace-volume.test.mjs`

**Interfaces:**
- Consumes: the Task 3 constants; `ensureOutbox`, `ensureHostRemote` from `agent-src/container/launch.mjs`; `ensureLine` and `DEVCONTAINER_IGNORES` from `container.mjs`.
- Produces (jsonc.mjs):
  - `skipTrivia(text, i)` and `stringEnd(text, i)`, moved from pins.mjs unchanged.
  - `topLevelValue(text, key) → { start, end } | null`: the span of the value of a top-level key.
  - `arrayElements(text, open) → [{ start, end }]`: the element spans of the array whose `[` is at `open`, excluding separators. Element-leading comments belong to the element.
- Produces (workspace-volume.mjs):
  - `migrateDevcontainerText(text) → { text, changes: string[], manual: string[] }`
  - `migrateComposeText(text) → { text, changes, manual }`
  - `migrateWorkspaceVolume(projectRoot, { dryRun = false, spawn } = {}) → { files: [{ file, changes }], manual: string[], notes: string[] }`

- [ ] **Step 1: Write the failing tests.** Inputs are the real shapes: use `.devcontainer/devcontainer.json` of this repo (read at test time) and the compose.yml that `devcontainer-migrate.test.mjs`'s `compose-sidecars` fixture produces.
  - `devcontainer: switches adw's bind to the volume, drops adw-nm masks, adds both git mounts`. On this repo's file: `parseJsonc(out).workspaceMount === WORKSPACE_VOLUME_MOUNT`; there is no mount source starting with `adw-nm-`; the legacy-home string mount stays; the header comments stay byte-identical (the text up to `{`).
  - `devcontainer: a custom workspaceMount stays and is reported`: the text is unchanged except the masks, and `manual[0]` matches `/workspaceMount/`.
  - `devcontainer: string-form masks are removed too`, and `devcontainer: a user volume under /workspace with another name stays`.
  - `devcontainer: idempotent`: a second run returns the same text and `changes: []`.
  - `devcontainer: a file without mounts gets a mounts array`.
  - `compose: switches ..:/workspace:cached to the volume, drops deps-* masks and their declarations, adds the git lines`. The parsed YAML-ish check uses string asserts: contains `- workspace:/workspace`, `- ../.git:/var/lib/adw/host.git:ro`, `- ../.adw/outbox:/var/lib/adw/outbox.git`, and `workspace: {}`; no `deps-`.
  - `compose: unknown shape is reported, not touched` (no `..:/workspace` line).
  - `migrateWorkspaceVolume: writes the files, .gitkeep, .gitignore lines and the adw remote; dryRun writes nothing`, on a temp git repo.
  - Keep the existing `pins.test.mjs` passing after the helper move.

- [ ] **Step 2: Run, expect FAIL:** `node --test agent-src/lib/workspace-volume.test.mjs`

- [ ] **Step 3: Implement.**
  - Edits are textual. Replace the `workspaceMount` value span only when its JSON value equals `OLD_WORKSPACE_MOUNT`.
  - Rebuild the `mounts` array from the kept element texts plus the missing git mounts. Use the indentation of the first element, or two spaces past the key's indentation when the array is empty.
  - compose.yml is edited line-based on the shapes `composeShape` writes.
  - `migrateWorkspaceVolume` reads `DEVCONTAINER_FILE` and, when present, `DEVCONTAINER_COMPOSE`, then writes the changed files. Unless `dryRun`, it also runs `ensureOutbox`, `ensureLine` for the two ignore lines and `ensureHostRemote`.
  - It returns `notes`, which explain what to do before the next start:
    - when something changed: `Commit your host work before the next ./adw.sh: the container is recreated and /workspace is cloned from your committed state.`
    - when the old file had `adw-nm-` masks: `The old node_modules volumes are no longer used: docker volume rm $(docker volume ls -q --filter name=adw-nm-)`.

- [ ] **Step 4: Run, expect PASS.**

- [ ] **Step 5: Wire it into `upgrade`** in `generate.mjs`, right before `bumpProjectPins`: print `Would update`/`Updated <file>: <changes>`; print each `manual` line with `console.warn`; print `notes` after the pin lines. Add `"agent-src/lib/workspace-volume.mjs"` to `package.json` `files`. Add a `generate.test.mjs` case: `upgrade moves a Dev Container project to the workspace volume`, on a temp project with the old devcontainer.json; it asserts the new `workspaceMount` and the printed note.

- [ ] **Step 6: Run** `npm test` and `npm pack --dry-run | grep workspace-volume` → both OK. Commit `feat(upgrade): move existing Dev Container projects to the workspace volume`.

### Task 5: Compose migration writes the new layout

**Files:**
- Modify: `agent-src/lib/devcontainer-migrate.mjs` (`missingMasks`, `translate`, `imageShape`, `composeShape`), `agent-src/lib/devcontainer-migrate.test.mjs`, fixtures under `agent-src/lib/fixtures/` only if a test reads expected output from them

- [ ] **Step 1: Update the failing tests.**
  - `translate: image shape has the volume workspace and both git mounts, no node_modules masks`: the old compose's `c.masks` don't appear, and `notes` has one line matching `/node_modules volumes are no longer needed/`.
  - `translate: compose shape mounts workspace, ../.git read-only and the outbox`: `- workspace:/workspace`, `- ../.git:/var/lib/adw/host.git:ro`, `- ../.adw/outbox:/var/lib/adw/outbox.git` and top-level `workspace: {}`; no `deps-`.
  - Remove `translate adds masks for node_modules directories that had none` and the `existingMasks` cases.
  - Make sure no `workspace-volume.mjs` change is needed afterwards: `migrateDevcontainerText(translate(...).files[0].content).changes` deep-equals `[]`.
- [ ] **Step 2: Run, expect FAIL:** `node --test agent-src/lib/devcontainer-migrate.test.mjs`
- [ ] **Step 3: Implement.** Delete `missingMasks`, `newMasks` and the `existingMasks` option (and its caller in `migrateCompose`, if any). `imageShape` uses `base.mounts`, which comes from `devcontainerConfig`. `composeShape` replaces the `volumes` head with the three entries and adds `topVolumes.workspace = {}`, picking `workspace-2` etc. via `taken` on a clash. Leave `maskSlug` users removed.
- [ ] **Step 4: Run** `npm test` → PASS. Commit `feat(migrate): old compose setups land on the workspace volume`.

### Task 6: `adw e2e` trials keep a bind mount

**Files:**
- Modify: `e2e/local/devcontainer.mjs` (`overrideConfig`), `e2e/local/devcontainer.test.mjs`

- [ ] **Step 1: Failing tests.**
  - `overrideConfig: image mode binds the trial checkout at /workspace and drops the host git and outbox mounts`. With a base config that has `WORKSPACE_VOLUME_MOUNT`, `HOST_GIT_MOUNT` and `OUTBOX_MOUNT`: `config.workspaceMount === 'source=<checkout>,target=/workspace,type=bind'`, and no mount targets `/var/lib/adw/host.git` or `/var/lib/adw/outbox.git`.
  - `overrideConfig: compose mode masks the host git and outbox targets with tmpfs`. The compose override text contains `target: /var/lib/adw/host.git` and `target: /var/lib/adw/outbox.git` as tmpfs entries. Compose merges a service's volumes by target, the same mechanism already used for `LEGACY_HOME`. Its existing `${checkout}:${target}` entry replaces the project's `workspace:/workspace`.
- [ ] **Step 2: Run, expect FAIL:** `node --test e2e/local/devcontainer.test.mjs`
- [ ] **Step 3: Implement** in `overrideConfig`:
  - image mode: filter out mounts whose target is `HOST_GIT_TARGET`/`OUTBOX_TARGET` (imported from constants.mjs) and set `config.workspaceMount`;
  - compose mode: append the two tmpfs entries next to the `LEGACY_HOME` one.
- [ ] **Step 4: Run** `npm test` → PASS. Commit `fix(e2e): trials keep binding their throwaway checkout`.

### Task 7: Real Dev Container smoke test

**Files:**
- Modify: `docker/devcontainer-fixture.mjs` (`fixtureConfig`: the new workspace layout; `prepareFixture`: `git init -b main`, commit, create `.adw/outbox/.gitkeep`), `docker/tests/devcontainer-smoke.mjs`

- [ ] **Step 1: Rewrite smoke step 5** (`MASK`, the `nested` host marker and `writeFixture`'s mask go). New asserts:
  - `git -C /workspace rev-parse HEAD` equals the fixture's host HEAD;
  - `stat -c %U /workspace` is `dev`;
  - `git -C /workspace remote get-url --push host` is `/var/lib/adw/outbox.git`;
  - `touch /var/lib/adw/host.git/x` fails;
  - a file created in `/workspace` does not exist in the fixture folder;
  - a commit on branch `smoke`, then `git push host smoke`, then the host-side `git -C <fixture> fetch adw smoke` succeeds, after `ensureHostRemote(fixture)` from launch.mjs;
  - after `up --remove-existing-container`, the `smoke` commit is still in `/workspace`.

  `record()` already collects the workspace volume for teardown.
- [ ] **Step 2: Feature scenario** `seed-without-host` in `features/test/toolstack/scenarios.json` (`remoteUser: dev`, toolstack only, no extra mounts), with `seed-without-host.sh`. It asserts the container started (the test runs at all), that `/workspace` holds no `.git`, and that `adw-seed-workspace` exits 0 and prints `no host repository`.
- [ ] **Step 3: Run** `node docker/build.mjs` then `node docker/tests/devcontainer-smoke.mjs` → `devcontainer smoke passed`. On Windows Git Bash follow the memory note on `MSYS_NO_PATHCONV` and stale fixtures. Also run `node features/run-tests.mjs toolstack` → PASS, with the `nested-mask-*` scenarios still green.
- [ ] **Step 4: Commit** `test(docker): smoke the workspace volume, read-only host .git and outbox push`.

### Task 8: agent-dev hook and its Harbor contract check

**Files:**
- Modify: `agent-src/skills/agent-dev/body.md:41-43`, `e2e/tasks/_shared/environment/seed/seed.sh`, `e2e/tasks/_shared/tests/checks.mjs`, `e2e/tasks/_shared/tests/checks.test.mjs`, `e2e/tasks/_shared/tests/verify.mjs`, `e2e/lib/trial.mjs` (`CONTRACT_CHECKS`)

**Interfaces:**
- Produces: `evaluateContract({ ..., hostBranches = [] })` returns a new key `host_pushed: ok(pr && hostBranches.includes(pr.head.ref))`; `'host_pushed'` is appended to `CONTRACT_CHECKS`.

- [ ] **Step 1: Body text** (lines 41-43), exactly:
```
**Worktree preference, declared by the user: no worktree.** Work on a branch in the current checkout,
never in a git worktree. When integration is offered, first push the branch to the `host` remote if the
checkout has one, so the user can fetch and review it on their host (`git fetch adw`) before choosing.
```
- [ ] **Step 2: Failing test** in checks.test.mjs: `host_pushed fails when the PR branch is not in the host outbox`. Use the existing `good` fixture plus `hostBranches: ['1_due_dates']` → 1; `hostBranches: []` → 0. Run `node --test e2e/tasks/_shared/tests/checks.test.mjs` → FAIL.
- [ ] **Step 3: Implement.**
  - `checks.mjs`: the new key.
  - `trial.mjs`: the new name in `CONTRACT_CHECKS`.
  - `seed.sh`: after `git push -q -u origin main`, run `git init -q --bare /tmp/adw-outbox.git`, then `git remote add host /tmp/adw-outbox.git`. It is writable by dev and readable by the verifier in the same container. That gives the seed's shape: fetch and push both on the bare repo, which is fine without a host `.git`.
  - `verify.mjs`: `hostBranches` from `git -c safe.directory=* --git-dir /tmp/adw-outbox.git for-each-ref --format=%(refname:short) refs/heads` (an empty list when it fails), written to `host-branches.txt`, passed into `evaluateContract`.
- [ ] **Step 4: Run** `npm test` → PASS. Commit `feat(agent-dev): push the branch to the host remote when integration is offered`.

### Task 9: Docs, pins, dogfood, release prep

**Files:**
- Modify: `agent-src/container/README.md`, `README.md` (Updating notes + version refs), `AGENTS.md` (architecture bullets: container.mjs no masks, launchers' new pre-start steps, `workspace-volume.mjs`, e2e/local bind), `docker/README.md`, `features/src/toolstack/README.md` (if Task 1 left anything), `package.json` (`version` → `0.46.0`), `.devcontainer/devcontainer.json` + `.gitignore` (via upgrade), derived pin files (via inventory sync)

- [ ] **Step 1: Container README** (`.adw/README.md` template), as the spec lists:
  - §1: the project lives in a volume; edit through "Reopen in Container".
  - New §"Your code in the container": `git pull host <branch>`, `git push host <branch>`, `git fetch adw` plus the `git remote add adw <abs path to .adw/outbox>` line; don't run git inside `.adw/outbox`; git-ignored files go in by hand; removing the volume loses unpushed work; a moved folder gets a fresh volume; a host checkout that is a worktree is unsupported.
  - §6: drop the per-`node_modules`-volume sentence.
- [ ] **Step 2: Root README** `**Upgrading to v0.46.**` note, user-visible only: the project now lives in a Docker volume in the container (much faster on Windows/macOS); `upgrade` switches it; commit your host work first; your work reaches the host with `git push host <branch>` in the container and `git fetch adw` on the host; remove the old `adw-nm-*` volumes. Bump every `@0.45.1` reference to `@0.46.0` and `package.json` `version`.
- [ ] **Step 3: Pins.** Move `docker/tools/node_modules` aside, then run `node docker/tools/inventory.mjs sync` and `node docker/tools/inventory.mjs check` → OK. The toolstack patch version moves, and `agent-src/config/features.json` follows.
- [ ] **Step 4: Dogfood.** Run `node agent-src/generate.mjs upgrade --root . --dry-run`; it lists the devcontainer.json change. Then run it for real and confirm `git diff .devcontainer/devcontainer.json` shows the volume, the two git mounts and no `adw-nm-` entry. Then `node agent-src/generate.mjs check --root .` → exit 0.
- [ ] **Step 5: Run** `npm test` and `npm pack --dry-run` → OK, with `check-host-artifacts` absent and `workspace-volume.mjs` present. Commit `docs+chore: workspace volume docs, pins, v0.46.0`.
- [ ] **Step 6: Manual check on Windows** (report the numbers):
  1. `.\adw.ps1`: the container is recreated and `/workspace` is cloned.
  2. Time `npm test` inside the container against the time before the change.
  3. VS Code "Reopen in Container" opens the seeded `/workspace`.
  4. A container push followed by `git fetch adw` on the host shows the branch.
- [ ] **Step 7: Harbor E2E.** Use the `e2e-run` skill for all three harnesses; `host_pushed` passes and the other checks don't regress.
