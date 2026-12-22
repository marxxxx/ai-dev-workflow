# JetBrains IDEs: a real `workspaceMount` (design)

## Intent

Rider (and every JetBrains IDE, which share the Dev Containers support) refuses the `devcontainer.json` adw writes
since v0.46:

```
Cannot construct instance of `com.intellij.docker.agent.settings.DockerMount`, problem: mount destination is not specified
(through reference chain: com.intellij.docker.agent.devcontainers.DevcontainerJsonModel["workspaceMount"])
```

adw writes `"workspaceMount": ""` on purpose: the Dev Container CLI (`./adw.sh`, VS Code) keeps a present key as is
and mounts nothing for an empty one, so the workspace volume can sit in `mounts`, the only place the CLI resolves
`${devcontainerId}`. JetBrains parses `workspaceMount` into a mount object that needs a target and fails before it
builds anything. Every adw project on v0.46+ is affected.

## Goals / non-goals

- Goal: a project's `devcontainer.json` opens in JetBrains IDEs and still works unchanged with the Dev Container CLI
  and VS Code.
- Goal: an existing project gets it with one `npx @strobl_dev/adw@<new> upgrade`.
- Non-goal: other JetBrains gaps. Verified by hand in Rider on a real project (Wire_Terminal) with the edited file: the
  container builds, `${devcontainerId}` in `mounts` resolves, the Features install and `adw-seed-workspace` clones
  `/workspace`. Nothing else is promised.
- Non-goal: compose mode. A compose `devcontainer.json` has no `workspaceMount`; nothing changes there.

## Approaches

1. **The host `.git` mount moves into `workspaceMount`** (chosen). `workspaceMount` gets
   `source=${localWorkspaceFolder}/.git,target=/var/lib/adw/host.git,type=bind,readonly` (`HOST_GIT_MOUNT`) and
   `mounts` loses it. Same mounts in the container as today, no extra one. Tested in Rider.
2. **The workspace volume moves back into `workspaceMount`.** Rejected: the CLI does not resolve `${devcontainerId}`
   there (why it moved to `mounts` before v0.46 was released).
3. **No `workspaceMount` key.** Rejected: the CLI then binds the project folder at `/workspace`, on top of the volume.
4. **A dummy mount** (e.g. a read-only bind of the project folder somewhere unused). Rejected: an extra mount for
   nothing, and it exposes the host project in the container.

## Design

The config `init` writes (`devcontainerConfig` in `agent-src/lib/container.mjs`):

```jsonc
"workspaceMount": "source=${localWorkspaceFolder}/.git,target=/var/lib/adw/host.git,type=bind,readonly",
"workspaceFolder": "/workspace",
"mounts": [
  "source=adw-workspace-${devcontainerId},target=/workspace,type=volume",
  "source=${localWorkspaceFolder}/.adw/outbox,target=/var/lib/adw/outbox.git,type=bind"
]
```

- `constants.mjs`: the comment above `WORKSPACE_TARGET` says why the host `.git` mount is the `workspaceMount`
  (JetBrains needs a real mount there, the CLI resolves `${devcontainerId}` only in `mounts`).
- `docker/devcontainer-fixture.mjs` (`fixtureConfig`): the same shape, so the test images and the devcontainer smoke
  use what projects get.

### Upgrade (`workspace-volume.mjs`, `migrateDevcontainerText`)

The target state is the one above. By the current `workspaceMount` value:

- `OLD_WORKSPACE_MOUNT` or `WORKSPACE_VOLUME_MOUNT` (pre-v0.46): straight to the target state.
- `""` (v0.46 to v0.48): `workspaceMount` gets the host `.git` mount. If `mounts` has a string element whose target is
  `HOST_GIT_TARGET`, that string moves as written (a user's edit to it is kept) and leaves `mounts`; otherwise
  `HOST_GIT_MOUNT`. The workspace volume and the outbox are added to `mounts` when missing, as today.
- A string whose target is `HOST_GIT_TARGET` (already moved, also a hand edit like Wire_Terminal's): only the
  missing `mounts` are added. Idempotent.
- Anything else, or `""` with the host `.git` mount in `mounts` in object form: left as is and reported in
  `manual`, with the text updated to the new shape.

The change line names it, e.g. `workspaceMount: "" → the host .git mount (JetBrains IDEs need a real mount there)`.
Moving the host `.git` mount alone does not print `COMMIT_NOTE`: the next `./adw.sh` recreates the container but
keeps the volume, nothing is re-seeded.

### Other code

- `agent-src/container/launch.mjs` `mountsHostGit` searches the file text for `HOST_GIT_TARGET`: still right, no
  change.
- `e2e/local/devcontainer.mjs` `overrideConfig` (image mode) already sets `workspaceMount: ''`, which drops the host
  `.git` mount for a trial; the image label carries only `mounts`, so no tmpfs mask is needed for it. Add a unit test
  pinning that a base config with the host `.git` mount in `workspaceMount` yields no mount on `HOST_GIT_TARGET`.

### Docs

- `features/src/toolstack/README.md` "Workspace volume": the snippet and the sentence on the empty `workspaceMount`
  (the host `.git` mount in `workspaceMount` keeps the project folder off `/workspace` and satisfies JetBrains IDEs).
  The Feature's content hash changes: `node docker/tools/inventory.mjs sync` bumps its patch.
- `docker/README.md`: the paragraph on `/workspace` (no longer "an empty `workspaceMount`").
- `README.md` "Updating": a note for the release, e.g. "Rider and other JetBrains IDEs can open the Dev Container.
  `upgrade` does it."

## Upgrade path and E2E

- Upgrade: above; `workspace-volume.test.mjs` covers each starting value, the moved user string, idempotence and the
  missing `COMMIT_NOTE`; `container.test.mjs` and `devcontainer-fixture.test.mjs` pin the new shape.
- E2E: `docker/tests/devcontainer-smoke.mjs` (run by `verify-runtime.sh`) starts the generator's own config with
  `devcontainer up` and its checks run in the workspace `adw-seed-workspace` cloned from the host `.git`. That shows
  the CLI still mounts the host `.git` through `workspaceMount`. JetBrains itself cannot run in CI or Harbor; it was
  verified by hand in Rider. The Harbor contract checks cover the `adw` skill, which this does not touch.

## Left to the builder

Test names and where the upgrade change line is worded; whether `ADW_MOUNTS` keeps three entries with a flag or the
host `.git` mount is handled apart from the two `mounts` entries.
