# JetBrains IDEs and one workspace for every tool: fixed volume names (design)

Replaces the first version of this design (the host `.git` mount as the `workspaceMount`, `${devcontainerId}` volume
names), which was implemented on this branch and never released.

## Intent

Two problems with the `devcontainer.json` adw writes since v0.46:

1. **Rider (and every JetBrains IDE, which share the Dev Containers support) refuses it.** `"workspaceMount": ""` has no
   mount target: `Cannot construct instance of DockerMount, problem: mount destination is not specified`.
2. **Every tool gets its own copy of everything.** The volumes are named by `${devcontainerId}`, and Rider computes
   another id (32 hex digits) than the Dev Container CLI behind `./adw.sh` (52 base-32 digits). So Rider has a second
   clone of the project, a second set of logins and second caches.

All tools should work on the same clone when they are inside the Dev Container, with the same logins and caches. Only the
host stays separate, because build output and installed dependencies differ between operating systems.

## Goals / non-goals

- Goal: `./adw.sh`, VS Code and JetBrains IDEs open the same `/workspace`, logins and caches of a project.
- Goal: `workspaceMount` holds what the field is meant for, the mount of the workspace.
- Goal: an existing project gets it with one `npx @strobl_dev/adw@<new> upgrade`.
- Non-goal: copying the old volumes. The project starts on new, empty ones (decided; see Approaches).
- Non-goal: compose mode. Its `workspace` volume already has a fixed name (`<compose project>_workspace`). The Features'
  volumes keep `${devcontainerId}` there, so logins stay per tool; nothing changes.
- Non-goal: git worktrees in the `adw` skill. See "Parallel sessions".
- Non-goal: other JetBrains gaps.

Verified by hand on a real project (Wire_Terminal, dotnet with docker-in-docker, Windows): Rider mounts the fixed names
for all four volumes, and `./adw.sh` then finds the same clone and login. The pinned CLI 0.93.0 lets a project mount
replace a Feature's mount on the same target.

## Approaches

**Volume names**

1. **Fixed names from the project name** (chosen). Works in `workspaceMount` in every tool, readable in
   `docker volume ls`, and survives moving the project folder. Two checkouts of one project share the volumes, as do two
   projects with the same name.
2. **`${devcontainerId}` in `mounts`, the host `.git` mount as `workspaceMount`** (the first version). Fixes only Rider's
   error: each tool keeps its own clone, and the `workspaceMount` is not the workspace.
3. **`${localWorkspaceFolderBasename}`.** Nothing can clean it for Docker, so a folder name with a space breaks it.
4. **A hash of the project path.** `devcontainer.json` is committed, so it would be wrong on every other machine.

**Existing volumes**

1. **Start fresh** (chosen). `/workspace` is cloned again from the committed host state, and each harness needs one new
   login. Simple; unpushed container work stays in the old volume.
2. **The launcher copies the old volumes once.** Loses nothing, but adds a Docker step to `launch.mjs` for a one-time
   event, and does not help who uses only Rider.

## Design

What `init` writes for a project named `Wire Terminal` with the dotnet stack and docker-in-docker:

```jsonc
"workspaceMount": "source=adw-workspace-wire-terminal,target=/workspace,type=volume",
"workspaceFolder": "/workspace",
"mounts": [
  "source=${localWorkspaceFolder}/.git,target=/var/lib/adw/host.git,type=bind,readonly",
  "source=${localWorkspaceFolder}/.adw/outbox,target=/var/lib/adw/outbox.git,type=bind",
  "source=adw-state-wire-terminal,target=/var/lib/adw/state,type=volume",
  "source=adw-dotnet-wire-terminal,target=/var/cache/adw/dotnet,type=volume",
  "source=adw-dind-wire-terminal,target=/var/lib/docker,type=volume"
]
```

- **Name:** `kebabCase(project.name)`, else of the folder name, else `project`. A name that loses non-ASCII letters or
  digits gets a short hash of itself, so that different projects do not end up with one name. It is written once and then belongs to the
  project: renaming the project later changes nothing, and editing the names by hand is how to get separate volumes.
- **Feature volumes:** `adw-state-*` always; `adw-dotnet-*` only with the `dotnet-stack` Feature and `adw-dind-*` only with
  `docker-in-docker`. The Features keep their `${devcontainerId}` mounts as the default for use without adw.
- `constants.mjs`: the mounts become functions of the name; its comment explains why the names are fixed.
- `docker/devcontainer-fixture.mjs` and `docker/tests/devcontainer-smoke.mjs`: the same shape, with a unique name per run.
  With a fixed one, a run would reuse the volumes an aborted run left behind, and parallel runs would share them.
- This repo's own `.devcontainer/devcontainer.json` gets the new shape.

### Upgrade (`workspace-volume.mjs`, `migrateDevcontainerText`)

The target is the shape above, edited textually as today. By the current `workspaceMount`:

- **adw's own old values** (the bind up to v0.45, `""` of v0.46 to v0.48): becomes the fixed workspace volume. In `mounts`,
  `adw-workspace-${devcontainerId}` goes. A named volume of the user's on `/workspace` there becomes the `workspaceMount`
  as written; comments above a removed mount stay.
- **A named volume on `/workspace`** (already upgraded, or edited by hand): kept. This makes the step idempotent.
- **Anything else**, or a bind or an object-form mount on `/workspace` in `mounts`: left as is and reported in `manual` with the new shape.

In the first two cases, a missing host `.git`, outbox or Feature volume mount is added to `mounts`. A target that already
has a mount there keeps it, so a volume the user chose for logins or caches stays. A Feature added by hand later gets its
fixed volume at the next `upgrade`.

What `upgrade` prints when the workspace volume changes:

- **Unpushed work.** The next start clones `/workspace` from the committed host state (`COMMIT_NOTE`) and asks for each
  login once. `upgrade` runs after the fact, so the note also says how to get back to work that was not pushed: put the
  previous `devcontainer.json` back, run `./adw.sh` (same folder, so the same old volume), `git push host <branch>`,
  `git fetch adw` on the host, then restore the new file. Nothing deletes the old volume.
- **What else stays behind.** Agent sessions and settings and, with docker-in-docker, images and databases are in the old
  volumes. The notes say so before they give the command that deletes them. With docker-in-docker, `upgrade` also warns
  against running two containers at once.
- **Cleanup.** The exact `docker volume rm` command for this project's old volumes, to run after the next start. The names
  come from the mounts of the project's existing container (label `devcontainer.local_folder`), read before anything is
  recreated. **Never a name filter** as in v0.46: `--filter name=adw-state-` also matches the logins of every other
  project. Without Docker or a container, the note only says how to recognize old volumes (they end in a long id). Volumes
  Rider created are not found this way, so the note mentions them.

`.adw/README.md` is project-owned: `upgrade` replaces the sentence "A moved project folder gets a fresh volume (and a fresh
clone)." when it is still there as written, and otherwise leaves the file alone.

### Other code

- `agent-src/container/launch.mjs` `mountsHostGit` searches the file text for `HOST_GIT_TARGET`: still right, no change.
- `e2e/local/devcontainer.mjs` `overrideConfig`: still right. Trials set `workspaceMount: ''` and bind their own checkout,
  and every named volume gets a per-container suffix, now also the logins and caches. Tests pin that a trial never mounts
  `adw-workspace-<name>` or `adw-state-<name>` itself. Its comments on the image label need an update (the label carries
  `mounts`, so no longer the workspace volume).

## Consequences to document

- **One container at a time with docker-in-docker.** Rider and `./adw.sh` each start a container of their own on the same
  volumes. Two Docker daemons on one `/var/lib/docker` can corrupt it; the fix is to delete that cache volume.
- **A second host checkout of the same project shares the volumes.** It sees the first one's `/workspace`, not its own
  branch, while pushes go to its own outbox. Use a worktree in the container instead, or change the names in the second
  checkout's `devcontainer.json`. The same goes for two projects with the same name.
- **Teammates get the switch with the commit**, without running `upgrade` or seeing its notes. The README note tells
  everyone to push container work before pulling it.

### Parallel sessions

The volumes hold one clone, so parallel sessions share one container and separate by git worktree, under `/workspace` so
that they are in the volume:

```sh
echo '.worktrees/' >> .git/info/exclude
git worktree add .worktrees/<ticket> -b <branch>
```

Ports, databases and the Docker daemon stay shared. The `adw` skill still works without worktrees; its rule comes from the
time when host and container shared one checkout (#103). Changing it is a ticket of its own (#194).

## Docs

- `README.md` "Updating", v0.49: Rider can open the Dev Container and shares clone, logins and caches with `./adw.sh`;
  push container work **before** `upgrade` (or before pulling a teammate's), log in once again.
- `agent-src/container/README.md`: shared volumes, one container at a time with docker-in-docker, a second checkout, and
  parallel sessions with worktrees.
- `docker/README.md`, `AGENTS.md` and the READMEs of the `toolstack`, `dotnet-stack` and `docker-in-docker` Features: the
  volume names. This changes the Features' content hashes: `node docker/tools/inventory.mjs sync` bumps their patch.

## Upgrade path and E2E

- Upgrade: above. `workspace-volume.test.mjs` covers each starting value, a user's own volume on `/workspace` and on a
  Feature target, the Feature-dependent mounts, name cleaning, idempotence, CRLF, and the cleanup note with and without a
  container. `container.test.mjs` and `devcontainer-fixture.test.mjs` pin the shape.
- E2E: `docker/tests/devcontainer-smoke.mjs` starts the generator's own config with `devcontainer up`. It also checks that
  the container mounts the fixed names on `/workspace` and `/var/lib/adw/state` and no volume with a `${devcontainerId}`,
  and that a recreated container finds the same clone. JetBrains cannot run in CI or Harbor; it was verified by hand. The
  Harbor contract checks cover the `adw` skill, which this does not touch.

## Left to the builder

Test names, the wording of change lines and notes, and how the mounts are represented in `constants.mjs`.
