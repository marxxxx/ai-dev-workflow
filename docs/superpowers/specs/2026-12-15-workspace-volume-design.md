# /workspace in a named volume; host .git read-only, pushes via an outbox repo

## Context

On Windows (and to a lesser degree macOS) the Dev Container's `/workspace` is a bind mount of the
host folder served over 9p/virtiofs. Every file operation of the agents, `npm install`, `dotnet build`,
language servers, `git status` crosses that boundary and is very slow. The bind mount also forces
workarounds: one `adw-nm-${devcontainerId}-<slug>` volume per `package.json` directory (12 in this
repo's own `.devcontainer/devcontainer.json`), a runtime advisory that hunts for unmasked host
artifacts, and nested-volume ownership repair in the toolstack entrypoint.

Outcome: `/workspace` lives in a per-project Docker named volume on **every platform**. The host
checkout's `.git` is mounted **read-only** at a side path, and the first container start clones from it.
The container's pushes go to a separate bare repo, `.adw/outbox`, which the host fetches from. Code moves
between host and container only through git, and nothing in the container ever writes the host's `.git`.
All masking volumes and the host-artifact advisory go away. The layout is only mounts plus a Feature
lifecycle hook, so it behaves the same under `./adw.sh` and every IDE "open in devcontainer" tool, none of
which run the launcher.

Decisions taken with the user:
- Host ↔ volume: **host repo as git remote** (rejected: clone from origin only; one-time copy;
  two-way sync).
- Git bridge: **read-only host `.git` plus a writable outbox repo** (rejected: a writable host `.git`, which exposes
  hooks and config and lets git's automatic cleanup after a push prune host worktree records whose `D:\…` paths
  don't exist in the container; a bare mirror synced by the launcher or `initializeCommand`, which depends on
  per-IDE support and lags until the next start).
- Scope: **everywhere** (rejected: Windows/macOS only via launcher override; opt-in project key).
- Seeding: **toolstack Feature `onCreateCommand`** (rejected: launcher after `up`, which leaves VS Code
  "Reopen in Container" with an empty workspace; root entrypoint, whose output is invisible).

Goals: fast file I/O in the container; one layout for the whole team; existing projects switch with a
single `npx @strobl_dev/adw@<new> upgrade`; no masking volumes anywhere.
Non-goals: syncing uncommitted host files; two-way sync; changing the dotnet-stack Feature's
`ArtifactsPath`/`NUGET_PACKAGES` redirect (harmless with a volume; removing it would change build
output paths for existing projects; that's a separate decision).
Anti-goals: unpushed agent work silently lost; the container gaining read access to host-only files
(`.adw/.env` and other git-ignored secrets), or write access to the host's `.git` (hooks, config, cleanup).
Mounting only `.git`, read-only, rules out both.

## Design

### Layout (devcontainer.json, image/build mode)
```jsonc
"workspaceMount": "source=adw-workspace-${devcontainerId},target=/workspace,type=volume",
"workspaceFolder": "/workspace",
"mounts": [
  "source=${localWorkspaceFolder}/.git,target=/var/lib/adw/host.git,type=bind,readonly",
  "source=${localWorkspaceFolder}/.adw/outbox,target=/var/lib/adw/outbox.git,type=bind"
  // + the project's own mounts; no adw-nm-* masks
]
```
**The outbox, `.adw/outbox`.** A bare repo on the host, git-ignored except for a committed `.gitkeep` (the same
pattern as `.devcontainer/certs`). The `.gitkeep` makes the directory exist in every clone, which matters because
`docker run --mount` fails on a missing bind source and an IDE won't create it. The seed runs `git init --bare` in
it when it holds no repo. In the container's clone, the remote **`host`** has its fetch URL on `/var/lib/adw/host.git`
and its push URL on `/var/lib/adw/outbox.git`. So `git fetch host` reads your host's commits, `git push host <branch>`
lands in the outbox, and the push can never be refused because a branch is checked out there.
On the host, the remote **`adw`** points at the outbox (an absolute path), so `git fetch adw` shows the container's
branches at once. `init`, `upgrade` and the launcher (on every start, when missing) add it with
`git remote add adw <abs path>`. IDE-only teammates get the one-line command from the README and the seed note.
Why the host side is safe: a fetch from the outbox runs `upload-pack` there, which runs no hooks, and git ignores a
repo-level `uploadpack.packObjectsHook`. The README says to fetch from the outbox, never to run git inside it.
`${devcontainerId}` is supported in `workspaceMount` and `mounts` (spec, devcontainerjson-reference).
`./adw.sh` and VS Code compute the same id, so they share container and volume. `rebuild` / `rebuild --force`
(`--remove-existing-container`) keep the volume. A moved project folder gets a new id and a freshly
seeded volume; the old one is orphaned (documented).

Compose mode (`.devcontainer/compose.yml`, dev service volumes): `- workspace:/workspace`,
`- ../.git:/var/lib/adw/host.git:ro` and `- ../.adw/outbox:/var/lib/adw/outbox.git`, with `workspace: {}` under
top-level `volumes:`. No `deps-*` masks.

### Seeding: `adw-seed-workspace` (toolstack Feature, `onCreateCommand`)
New `features/src/toolstack/lib/seed-workspace.mjs` (+ test) and `bin/adw-seed-workspace`.
`devcontainer-feature.json` gets `"onCreateCommand": "adw-seed-workspace"`. It runs as the remote user,
before `postStartCommand: adw-configure`, and VS Code waits for it. `WORKSPACE = ADW_WORKSPACE || /workspace`,
`HOST_GIT = ADW_HOST_GIT || /var/lib/adw/host.git`, `OUTBOX = ADW_OUTBOX || /var/lib/adw/outbox.git`. Steps:
1. `WORKSPACE/.git` exists → no-op. This covers every later create on the same volume, plus bind-mount users
   of the Feature outside adw.
2. `WORKSPACE` not empty without `.git` → warn, no-op.
3. `HOST_GIT` missing → warn ("no host repository mounted; clone into /workspace yourself"), no-op.
   If `HOST_GIT` is a gitfile (the host checkout is itself a worktree or submodule) → warn with the same
   advice, no-op.
4. `git config --global --add safe.directory` for HOST_GIT and OUTBOX (only if not listed). Then
   `git clone --no-hardlinks --origin host HOST_GIT WORKSPACE` (read-only source; checks out the host's current branch).
   If OUTBOX is mounted: `git init --bare` it when it holds no repo, and set
   `git remote set-url --push host OUTBOX`. Without an outbox mount, warn that pushes to `host` will fail.
5. Copy the host's other remotes by name and URL (`origin`, …; skip a remote named `host`). Bring their
   tracking refs without credentials: `git fetch host 'refs/remotes/<r>/*:refs/remotes/<r>/*'`.
   Copy the current branch's `branch.<b>.remote/merge` from the host config, so `git status`, `git push origin`
   and `gh pr create` work as before.
6. `.gitmodules` present → `git submodule update --init --recursive`, best-effort (warn on failure).
7. Print one note: cloned from the host checkout (branch, short sha); uncommitted host changes are not
   included; `git push host <branch>` puts the container's work in `.adw/outbox`, and on the host `git fetch adw`
   picks it up (with the `git remote add adw …` line for when the remote is missing); copy git-ignored files the
   project needs (an app `.env`, say) in by hand.
It is never fatal: every failure warns and exits 0, so the container still starts.

### toolstack runtime cleanup
- Delete `lib/check-host-artifacts.mjs` and its test. Remove the `findHostArtifacts` call from `configure.mjs`
  `advisories()` (keep `gitDirOutside` and safe.directory).
- *My call:* keep `lib/workspace-mounts.mjs` and the entrypoint's nested-volume ownership loop. A project that
  hasn't upgraded yet picks up the new toolstack through `./adw.sh rebuild` (latest mode moves Features within
  their major), and it still has `adw-nm-*` masks; non-adw users may have their own. The loop is cheap, and with no
  nested mounts it does nothing. This keeps the patch-bump versioning of `inventory.mjs sync`, with no toolstack 2.0.
- `entrypoint.sh`: add "chown `$WORKSPACE` to the remote user only while it is empty". A fresh volume is
  root-owned when the CLI changed the uid; a bind mount of host files must never be chowned recursively. `install.sh`: create `/workspace` owned by the remote user, so Docker copies that
  ownership into a new volume.
- README: rewrite "Without adw" for the volume pattern; drop the nested-volume ownership paragraph.

### Generator (`agent-src/`)
- `lib/container.mjs`: `devcontainerConfig` writes the volume `workspaceMount` plus the two git mounts; remove
  `masks`, `nodeModulesTargets`, `maskSlug`, `maskSource`; `renderDevcontainerFiles` loses `projectDir` masking.
  `writeContainerFiles` creates `.adw/outbox/.gitkeep`. `DEVCONTAINER_IGNORES` gains `.adw/outbox/*` and
  `!.adw/outbox/.gitkeep`. A new helper, `ensureHostRemote(projectRoot)`, adds the `adw` remote on the host when
  missing (spawn `git`; never fatal). It is shared by init, upgrade and `launch.mjs`, so it lives in
  `container/launch.mjs`, which must stay builtins-only. Constants (`HOST_GIT_TARGET`, `OUTBOX_TARGET`, `OUTBOX_DIR`,
  the volume source) go in `lib/constants.mjs`.
- `lib/devcontainer-migrate.mjs` (old compose → Dev Container): emit the new layout directly. Drop
  `missingMasks`/`newMasks`; drop the old compose's `node_modules` masks (c.masks) with a note; `composeShape` writes
  the workspace volume and the two git mounts.
- **New `lib/workspace-volume.mjs`** (+ test; add to `package.json` `files`): the `upgrade` step for projects
  already on a Dev Container. It edits the project-owned files textually, keeping comments, like `pins.mjs`
  (export and reuse its `skipTrivia`/`stringEnd`/scanner helpers):
  - devcontainer.json: replace `workspaceMount` only if it is exactly adw's old bind string; otherwise report
    "customized; switch by hand: …" and leave it. Remove the `mounts` entries (object or string form) whose
    source starts with `adw-nm-${devcontainerId}-`. Add the two git mounts if absent. Idempotent.
  - compose.yml (compose mode): replace the `- ..:/workspace:cached` line; drop the `- deps-*:/workspace/…` lines
    and their top-level `deps-*:` declarations; add `workspace: {}` and the two git lines. An unrecognized shape
    gets the manual steps reported.
  - Also create `.adw/outbox/.gitkeep`, add the `.gitignore` lines, and call `ensureHostRemote`.
  - Supports `--dry-run`. Returns `{ changed, notes, manual }`. The upgrade output tells the user to commit host
    work before the next `./adw.sh` (the container is recreated because the config hash changed, and the volume is
    seeded from the host's committed state), and how to remove the orphaned volumes
    (`docker volume ls -q --filter name=adw-nm-`).
- `generate.mjs` `upgrade`: call it after the layout and compose migrations, before the pin bump.
- `container/README.md` (rendered to `.adw/README.md`):
  - Start: the project lives in a volume, so edit through VS Code "Reopen in Container".
  - New section "Your code in the container":
    - In the container: `git pull host <branch>` brings in your host commits; `git push host <branch>` sends work to
      `.adw/outbox`.
    - On the host: `git fetch adw` picks the branches up (with the `git remote add adw …` line for IDE-only setups).
      Fetch from `.adw/outbox`, but never run git inside it.
    - Git-ignored files need copying in by hand.
    - Deleting the volume (`docker volume rm adw-workspace-…`) loses work you haven't pushed, and a moved folder gets
      a fresh volume.
    - A host checkout that is itself a git worktree isn't supported.
  - Customize: drop the per-`node_modules`-volume paragraph; keep `/workspace` as the volume.
- `launch.mjs`: before `up`:
  - If devcontainer.json mounts the host `.git` and the project root has no `.git` at all, exit 1 with "adw needs a
    git repository here (git init and commit first)". A missing bind source would otherwise make `docker run --mount`
    fail with an obscure error.
  - Create `.adw/outbox/.gitkeep` if missing, and call `ensureHostRemote`. *My call:* adw already presumes git (ticketing,
  branches). A host checkout whose `.git` is a file (a git worktree or submodule) starts, and the seed warns that
  it can't clone from there (unsupported; documented in the README). `init` warns when the root has no `.git` directory.
- `skills/agent-dev/body.md` lines 41-43: keep "no worktree", but replace the reason. "When integration is
  offered, first push the branch to the `host` remote if the checkout has one, so the user can fetch and review
  it on their host (`git fetch adw`) before choosing."
  *My call:* this adds no new stop. The existing "integration offered" choice is already where the user decides,
  and the push only makes the branch visible on the host by then. Two lines, lean.

### adw e2e (`e2e/local/`)
Trials write `.acpxrc.json` into the host checkout (`session.mjs:157`) and use throwaway clones, so they keep
a bind mount: `overrideConfig` sets `workspaceMount` to `source=<checkout>,target=/workspace,type=bind` and drops
the two git mounts. Update `workspaceMounts()`/tests for the removed masks. Trials on Windows stay as slow as
today; acceptable for an occasional local run.

### Docs / meta
- Root `README.md`: "Updating to vX" note, as user-visible change plus "`upgrade` does it; commit your host work
  first; then remove the old volumes". `docker/README.md`, `features/src/toolstack/README.md`, `AGENTS.md`
  architecture bullets (container.mjs, launchers, e2e/local) updated.
- This repo's own `.devcontainer/devcontainer.json` is migrated by running the new `upgrade`, which also proves
  the path.
- Write the design to `docs/superpowers/specs/2026-12-15-workspace-volume-design.md` (step 1 of execution).

## Upgrade path (AGENTS.md convention)
One `npx @strobl_dev/adw@<new> upgrade`: `workspace-volume.mjs` rewrites devcontainer.json (and compose.yml),
creates `.adw/outbox/.gitkeep`, updates `.gitignore` and adds the host `adw` remote. The pin bump moves toolstack to
the version with the seed. Teammates get the outbox directory from the commit; their launcher adds the remote. The next `./adw.sh` sees the changed config hash,
recreates the container, and the seed clones from the host `.git`. Customized `workspaceMount`s are reported,
not touched.

## E2E coverage (AGENTS.md convention)
- `docker/tests/devcontainer-smoke.mjs` (a real `devcontainer up` on the generator's config) replaces its
  node_modules-mask step 5. It now checks: `/workspace` is a volume cloned from the fixture's `.git` (the host's
  branch checked out, `host` + `origin` remotes, owned by dev); a file written in the container does not appear on
  the host; writing into `/var/lib/adw/host.git` fails (read-only); `git push host <branch>` lands in `.adw/outbox`, and a
  host-side `git fetch adw` sees the branch; a second `up`/recreate keeps the volume's commits. `docker/devcontainer-fixture.mjs` gets the new layout and a
  `git init` + commit.
- features tests: remove the `nested-mask-*` toolstack scenarios; add a `seed-workspace` scenario (no host repo →
  warns, container starts). Adjust `dotnet-stack/scenarios.json` and the `*/test.sh` that assume masks.
- Harbor e2e (`e2e/tasks/_shared`, `e2e/lib/trial.mjs`): give the task repo a `host` remote whose push URL is a bare
  repo in the environment (the same shape the seed sets up). Add a contract check that the feature branch is in that
  bare repo by the time review is requested. That covers agent-dev's new hook; run it with the `e2e-run` skill.

## Critical files
- `features/src/toolstack/{devcontainer-feature.json,entrypoint.sh,install.sh,README.md,lib/configure.mjs}`,
  new `lib/seed-workspace.mjs` and `bin/adw-seed-workspace`; delete `lib/check-host-artifacts.mjs` (+ test).
- `agent-src/lib/{container,devcontainer-migrate,constants,pins}.mjs`, new `agent-src/lib/workspace-volume.mjs`,
  `agent-src/generate.mjs`, `agent-src/container/README.md`, `agent-src/skills/agent-dev/body.md`.
- `e2e/local/devcontainer.mjs`, `docker/devcontainer-fixture.mjs`, `docker/tests/devcontainer-smoke.mjs`,
  `features/test/toolstack/*`.
- `package.json` (`files`, version), `README.md`, `AGENTS.md`, `docker/README.md`, `.devcontainer/devcontainer.json`.
- Derived pins: `node docker/tools/inventory.mjs sync` (the toolstack version follows its content hash;
  `agent-src/config/features.json` follows). Move `docker/tools/node_modules` aside first (known lockfile issue).

## Execution order
1. Write the spec file; commit on a branch `feat/workspace-volume`.
2. TDD `seed-workspace.mjs` (unit tests over a temp "host" repo: no-op cases, clone, remotes and tracking refs,
   upstream config, outbox init and push URL, missing outbox, gitfile warning, submodule best-effort). Wire `bin/`, `install.sh`, the Feature json.
3. toolstack cleanup (entrypoint, configure, deletions, tests).
4. TDD `container.mjs` changes and `workspace-volume.mjs` (devcontainer.json: default, customized, string and object
   masks, comments kept, idempotent; compose.yml: generated shape, unknown shape). Wire into `upgrade`;
   `package.json` `files`.
5. `devcontainer-migrate.mjs` + fixtures/tests.
6. `e2e/local` override + tests; devcontainer fixture + smoke test; features tests.
7. agent-dev body, READMEs, AGENTS.md; Harbor `host` remote + contract check.
8. `inventory.mjs sync`; run `upgrade` on this repo; version bump.

## Verification
- `npm test` (all generator, e2e/lib, toolstack lib tests); `npm pack --dry-run` shows `workspace-volume.mjs` and no
  deleted module.
- `node features/run-tests.mjs` for toolstack (+ dotnet-stack) scenarios.
- `node docker/build.mjs` then `docker/tests/devcontainer-smoke.mjs` (real devcontainer up: volume seeded, push to host).
- `node agent-src/generate.mjs upgrade --root . --dry-run`, then for real on this repo. Then `./adw.ps1` on Windows:
  container recreated, `/workspace` cloned, then time `npm test` inside it against the old bind mount
  (expect a large speedup).
- VS Code "Reopen in Container" on this repo opens the seeded `/workspace`.
- `node agent-src/generate.mjs check --root <a consumer>` clean; Harbor e2e run via the `e2e-run` skill with the new
  `host`-push check passing in all three harnesses.
