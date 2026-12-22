# JetBrains IDEs: a real `workspaceMount` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The `devcontainer.json` adw writes (and `upgrade` produces) carries the read-only host `.git` mount as its
`workspaceMount` instead of `""`, so JetBrains IDEs open it and the Dev Container CLI behaves as before.

**Architecture:** `devcontainerConfig` (new projects, also the compose→Dev Container migration that builds on it) and
the test-image fixture get the new shape. `migrateDevcontainerText` in `workspace-volume.mjs` (the `upgrade` step)
moves every earlier shape to it textually. Docs follow.

**Tech Stack:** Node ≥ 24, builtins only, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-22-jetbrains-workspacemount-design.md`

## Global Constraints

- Target shape: `"workspaceMount": HOST_GIT_MOUNT` (`source=${localWorkspaceFolder}/.git,target=/var/lib/adw/host.git,type=bind,readonly`), `"mounts": [WORKSPACE_VOLUME_MOUNT, OUTBOX_MOUNT, …]`. No host `.git` mount in `mounts`.
- Compose mode is untouched.
- Zero runtime dependencies, LF line endings, no new `lib/*.mjs` (the `package.json` `files` list stays as is).
- `upgrade` edits stay textual: comments, formatting and every byte outside the edited spans are kept; idempotent.
- User docs say only what the user needs (AGENTS.md "Conventions").

## Review Focus

1. A v0.46–v0.48 project whose host `.git` mount string was edited by hand (e.g. without `readonly`): the string moves as written, it is not replaced by adw's. → Task 2, test `devcontainer: a hand-edited host .git mount moves as written`.
2. A project already in the target shape (Wire_Terminal's hand edit, or `upgrade` run twice): `upgrade` changes nothing and prints no notes. → Task 2, tests `devcontainer: the target shape is left alone` and `migrateWorkspaceVolume: the host .git move alone prints no commit note`.
3. `""` with the host `.git` mount in object form in `mounts`: the file stays as is and the user is told what to change (JetBrains would still fail). → Task 2, test `devcontainer: an object-form host .git mount is reported`.
4. A comment on the same line as the moved host `.git` element: it goes with the element; the neighbours' comments stay. → Task 2, test `devcontainer: the host .git mount moves out of mounts, byte for byte`.
5. A trial container of `adw e2e` built from a project in the target shape: it gets no host `.git` mount at all (the label carries only `mounts`). → Task 1, test `overrideConfig: a host .git workspaceMount is dropped for a trial`.

---

### Task 1: The target shape for new projects and the test images

**Files:**
- Modify: `agent-src/lib/constants.mjs:46-50` (the comment above `WORKSPACE_TARGET`)
- Modify: `agent-src/lib/container.mjs:86,95` (`devcontainerConfig`)
- Modify: `docker/devcontainer-fixture.mjs:30-32` (`fixtureConfig`)
- Test: `agent-src/lib/container.test.mjs:216-222`, `agent-src/lib/devcontainer-migrate.test.mjs:589-596,611-612`, `docker/tests/devcontainer-fixture.test.mjs:19-21`, `e2e/local/devcontainer.test.mjs` (new test after line 152)

**Interfaces:**
- Consumes: `HOST_GIT_MOUNT`, `WORKSPACE_VOLUME_MOUNT`, `OUTBOX_MOUNT`, `HOST_GIT_TARGET` from `constants.mjs` (unchanged).
- Produces: `devcontainerConfig(...)` returns `workspaceMount: HOST_GIT_MOUNT`, `mounts: [WORKSPACE_VOLUME_MOUNT, OUTBOX_MOUNT]`; `fixtureConfig(...)` the same. `devcontainer-migrate.mjs` inherits it (it builds on `devcontainerConfig`), so its migrated files have `mounts` starting `[WORKSPACE_VOLUME_MOUNT, OUTBOX_MOUNT, …]`.

- [ ] **Step 1: Change the tests to the target shape**

`container.test.mjs` — rename the test to `devcontainerConfig: the host .git mount is the workspaceMount (JetBrains needs a real one), the workspace volume and the outbox are in mounts` and assert, for each stack:
```js
assert.equal(c.workspaceMount, HOST_GIT_MOUNT, stack);
assert.deepEqual(c.mounts, [WORKSPACE_VOLUME_MOUNT, OUTBOX_MOUNT], stack);
```
`devcontainer-migrate.test.mjs` — drop `HOST_GIT_MOUNT` from the expected `mounts` at 589-596; at 611-612:
```js
assert.equal(dc.workspaceMount, HOST_GIT_MOUNT);
assert.deepEqual(dc.mounts.slice(0, 2), [WORKSPACE_VOLUME_MOUNT, OUTBOX_MOUNT]);
```
`devcontainer-fixture.test.mjs` — `assert.equal(config.workspaceMount, 'source=${localWorkspaceFolder}/.git,target=/var/lib/adw/host.git,type=bind,readonly')` and `assert.ok(!config.mounts.some(mount => mount.includes('target=/var/lib/adw/host.git')))` instead of the host.git `mounts` assertion.

`e2e/local/devcontainer.test.mjs` — new test `overrideConfig: a host .git workspaceMount is dropped for a trial`:
```js
const { config } = overrideConfig({ config: { image: 'b', workspaceMount: HOST_GIT_MOUNT, mounts: [WORKSPACE_VOLUME_MOUNT, OUTBOX_MOUNT] }, composeMode: false },
  { tag: 't', checkout: '/runs/1/work' });
assert.equal(config.workspaceMount, '');
assert.ok(!config.mounts.some((m) => String(m).includes(HOST_GIT_TARGET)));
assert.ok(config.mounts.includes(`type=tmpfs,target=${OUTBOX_TARGET}`));
```
This one pins current behaviour (the spec: no code change in `overrideConfig`); it passes from the start.

- [ ] **Step 2: Run them; the first three fail**

Run: `node --test agent-src/lib/container.test.mjs agent-src/lib/devcontainer-migrate.test.mjs docker/tests/devcontainer-fixture.test.mjs e2e/local/devcontainer.test.mjs`
Expected: FAIL in the three changed tests (`workspaceMount` is `''`); the new `overrideConfig` test passes.

- [ ] **Step 3: Implement**

`devcontainerConfig`: `workspaceMount: HOST_GIT_MOUNT` with the comment `// a real mount (JetBrains IDEs need one); the volume is in mounts, where the CLI resolves ${devcontainerId}`, `mounts: [WORKSPACE_VOLUME_MOUNT, OUTBOX_MOUNT]`. `fixtureConfig`: the same. The `constants.mjs` comment: the volume goes in `mounts` (the CLI resolves `${devcontainerId}` only there) and the host `.git` mount is the `workspaceMount`, because JetBrains IDEs refuse an empty one.

- [ ] **Step 4: Run the whole suite**

Run: `npm test`
Expected: the four files pass. Failures left only in `workspace-volume.test.mjs` and `cli.test.mjs` (`upgrade` still writes `""`), which Task 2 fixes. Any other failure is this task's.

- [ ] **Step 5: Commit**

```bash
git add agent-src/lib/constants.mjs agent-src/lib/container.mjs agent-src/lib/container.test.mjs agent-src/lib/devcontainer-migrate.test.mjs docker/devcontainer-fixture.mjs docker/tests/devcontainer-fixture.test.mjs e2e/local/devcontainer.test.mjs
git commit -m "feat(container): the host .git mount is the workspaceMount, so JetBrains IDEs open the Dev Container"
```

### Task 2: `upgrade` moves every earlier shape to the target

**Files:**
- Modify: `agent-src/lib/workspace-volume.mjs` (`ADW_MOUNTS`, `migrateDevcontainerText`, `migrateWorkspaceVolume`)
- Test: `agent-src/lib/workspace-volume.test.mjs`, `agent-src/cli.test.mjs:669-686`

**Interfaces:**
- Consumes: Task 1's target shape (same constants).
- Produces: `migrateDevcontainerText(text) -> { text, changes: string[], manual: string[], reseed: boolean }`. `reseed` is true when `/workspace` itself changes: `workspaceMount` was `OLD_WORKSPACE_MOUNT` or `WORKSPACE_VOLUME_MOUNT`, or the workspace volume was added to `mounts`. `migrateWorkspaceVolume` pushes `COMMIT_NOTE` only when the devcontainer result has `reseed` or `compose.yml` changed.

Behaviour by the current `workspaceMount` value (image mode only; compose mode as today):
- `OLD_WORKSPACE_MOUNT` / `WORKSPACE_VOLUME_MOUNT` / `""` / a string whose target is `HOST_GIT_TARGET` → go on; anything else, or no key → as today, left as is with a `manual` line, which now says: set `"workspaceMount"` to `HOST_GIT_MOUNT` and add the mounts `WORKSPACE_VOLUME_MOUNT` and `OUTBOX_MOUNT`, then the `adw-nm-${devcontainerId}-*` volumes can go.
- Not yet a host `.git` string: the new value is the string element of `mounts` whose target is `HOST_GIT_TARGET` (as written; it leaves `mounts` with its same-line comments, like a mask) or else `HOST_GIT_MOUNT`. An object-form element on that target → the whole file is left as is, with a `manual` line naming `/var/lib/adw/host.git` and the string to use.
- `ADW_MOUNTS` keeps only the two `mounts` entries (workspace volume, outbox); missing ones are added as today (workspace first).
- One change line for the `workspaceMount` edit: from `""` it matches `/^workspaceMount: "" → the host \.git mount/` and names JetBrains IDEs; from the old bind or the old volume it says `/workspace` becomes the volume `adw-workspace-${devcontainerId}` (in `"mounts"`) and `workspaceMount` the host `.git` mount. Moving the host string out of `mounts` adds no separate change line.

- [ ] **Step 1: Update the existing tests to the target shape**

Every expectation of `workspaceMount: ''` becomes `HOST_GIT_MOUNT`, and every expected `mounts` drops `HOST_GIT_MOUNT` (the expected strings in `a kept mount keeps its comments…`, `CRLF files…`, `string-form masks…`, `the volume in workspaceMount (0.46.0…)`, `a file without mounts…`, `a user volume under /workspace…` → targets `['/workspace', '/workspace/.cache', OUTBOX_TARGET]`, `switches adw's bind…`, `migrateWorkspaceVolume: writes the files…`). `the volume in workspaceMount (0.46.0…)`: its input has the host string in `mounts`; the output is `dc(\`\n    ${ws},\n    ${outbox}\n  \`, HOST_GIT_MOUNT)` with `changes.length === 2`. `a custom workspaceMount stays…` keeps asserting all four parts in `manual[0]`. `cli.test.mjs` `upgrade moves a Dev Container project to the workspace volume`: `assert.equal(upgraded.workspaceMount, HOST_GIT_MOUNT)` (import it).

- [ ] **Step 2: Add the new tests**

```js
const ws = JSON.stringify(WORKSPACE_VOLUME_MOUNT), host = JSON.stringify(HOST_GIT_MOUNT), outbox = JSON.stringify(OUTBOX_MOUNT);
const V48 = dc(`\n    ${ws},\n    ${host}, // ro\n    ${outbox}\n  `, ''); // what v0.46–v0.48 wrote, with a comment on the host line
```
- `devcontainer: the host .git mount moves out of mounts, byte for byte` — `migrateDevcontainerText(V48)` → `text === dc(\`\n    ${ws},\n    ${outbox}\n  \`, HOST_GIT_MOUNT)`, `changes.length === 1`, `changes[0]` matches `/^workspaceMount: "" → the host \.git mount.*JetBrains/`, `reseed === false`, `manual` empty; a second run gives `changes: []`.
- `devcontainer: a hand-edited host .git mount moves as written` — host element `"source=${localWorkspaceFolder}/.git,target=/var/lib/adw/host.git,type=bind"` with `workspaceMount: ""` → `parseJsonc(text).workspaceMount` is exactly that string; no `mounts` element targets `HOST_GIT_TARGET`.
- `devcontainer: "" without a host .git mount gets adw's` — `dc(\`\n    ${ws},\n    ${outbox}\n  \`, '')` → `workspaceMount === HOST_GIT_MOUNT`, `mounts` deep-equals `[WORKSPACE_VOLUME_MOUNT, OUTBOX_MOUNT]`.
- `devcontainer: the target shape is left alone` — `dc(\`\n    ${ws},\n    ${outbox}\n  \`, HOST_GIT_MOUNT)` and the same with the hand-edited string → `text` unchanged, `changes` and `manual` empty.
- `devcontainer: an object-form host .git mount is reported` — `workspaceMount: ""`, `mounts` with `{ "source": "${localWorkspaceFolder}/.git", "target": "/var/lib/adw/host.git", "type": "bind" }` → `text` unchanged, `changes: []`, `manual.length === 1`, `manual[0]` matches `/host\.git/` and includes `HOST_GIT_MOUNT`.
- `migrateWorkspaceVolume: the host .git move alone prints no commit note` — `withRepo`, write `V48` into the devcontainer.json → `files` has `DEVCONTAINER_FILE`, `notes` deep-equals `[]`; the old-bind case in `writes the files…` still has both notes.

- [ ] **Step 3: Run them to see them fail**

Run: `node --test agent-src/lib/workspace-volume.test.mjs agent-src/cli.test.mjs`
Expected: FAIL, the upgrade still writes `""` and keeps the host string in `mounts`.

- [ ] **Step 4: Implement `migrateDevcontainerText` and `migrateWorkspaceVolume` as described above**

The host element is found among the parsed `elements` with `mountOf` (as the masks are) and removed in the same `kept` filter; the `mounts` array is rewritten when masks were removed, a mount is missing, or the host element moved. Update the file's top comment and the JSDoc of both functions to the target shape.

- [ ] **Step 5: Run the whole suite**

Run: `npm test`
Expected: PASS, 0 failures.

- [ ] **Step 6: Commit**

```bash
git add agent-src/lib/workspace-volume.mjs agent-src/lib/workspace-volume.test.mjs agent-src/cli.test.mjs
git commit -m "feat(upgrade): move the host .git mount into workspaceMount for JetBrains IDEs"
```

### Task 3: Docs, the toolstack Feature bump and this repo's own Dev Container

**Files:**
- Modify: `features/src/toolstack/README.md:45-59` ("Workspace volume")
- Modify (derived, by `sync`): the toolstack Feature version files (`features/versions.json`, `features/src/toolstack/devcontainer-feature.json`, `agent-src/config/features.json`, whatever else `sync` rewrites)
- Modify: `docker/README.md:203-205`
- Modify: `README.md` ("Updating", above "Upgrading to v0.48")
- Modify: `.devcontainer/devcontainer.json` (this repo's, by `upgrade`)

- [ ] **Step 1: toolstack README** — the snippet in the target shape; the sentence before it says the host `.git` mount is the `workspaceMount`: it keeps the project folder off `/workspace` (which a missing key would bind there, with its writable `.git`), and JetBrains IDEs need a real mount there. The volume stays in `mounts`, because the Dev Container CLI resolves `${devcontainerId}` only there. The "keep the project folder itself" paragraph stays.

- [ ] **Step 2: Bump the Feature**

Run: `node docker/tools/inventory.mjs check`
Expected: FAIL naming the toolstack Feature's content hash. Then move `docker/tools/node_modules` aside if it exists (it corrupts the lockfile), run `node docker/tools/inventory.mjs sync`, then `check` again.
Expected: `check` passes; `git diff --stat` shows only the toolstack version bump and its derived pins, no lockfile churn.

- [ ] **Step 3: `docker/README.md`** — "(in `mounts`; the host `.git` mount is the `workspaceMount`, as JetBrains IDEs need a real one there, and the Dev Container CLI resolves `${devcontainerId}` only in `mounts`)" in place of "(in `mounts`, with an empty `workspaceMount`: …)".

- [ ] **Step 4: README note** — above "Upgrading to v0.48":
`**Upgrading to v0.49.** Rider and other JetBrains IDEs can open the Dev Container. \`upgrade\` does it; the next \`./adw.sh\` recreates the container and keeps \`/workspace\`.`

- [ ] **Step 5: Upgrade this repo's own Dev Container**

Run: `node agent-src/generate.mjs upgrade --root . --dry-run`
Expected: `Would update .devcontainer/devcontainer.json: workspaceMount: "" → the host .git mount …`, no commit note.
Run it without `--dry-run`, then `git diff .devcontainer/devcontainer.json`.
Expected: `workspaceMount` and the host `.git` line in `mounts` changed. `upgrade` also moves Feature pins up to
`config/features.json`, including the toolstack version Step 2 bumped, which is not on GHCR yet: stage only the
`workspaceMount`/`mounts` hunk (`git add -p`) and `git checkout` the rest of the file, so `./adw.sh` still starts.
Revert anything else `upgrade` touched in tracked files (generated units are git-ignored).

- [ ] **Step 6: Run the suite** — `npm test`, expected PASS.

- [ ] **Step 7: Commit**

```bash
git add features docker/README.md README.md agent-src/config/features.json   # .devcontainer/devcontainer.json is already staged (Step 5)
git commit -m "docs: JetBrains IDEs open the Dev Container; bump the toolstack Feature"
```

### Task 4: Verify against the Dev Container CLI

- [ ] **Step 1:** Push the branch and open the PR (with the user's go-ahead). CI's `container` job runs `docker/verify-runtime.sh`, whose `devcontainer-smoke.mjs` starts the generator's config with `devcontainer up` and checks the workspace `adw-seed-workspace` cloned from the host `.git`.
Expected: the `container` job passes. (Locally on this Windows host the smoke cannot spawn the CLI: leave it to CI.)

- [ ] **Step 2:** Locally, `./adw.sh` on this repo after Task 3 Step 5.
Expected: the container is recreated, `/workspace` keeps its content, `git -C /workspace remote -v` shows `host`.
