# docker-in-docker: one Docker volume per container (design)

Ticket: #209. Approved 2026-12-29. Changes one decision of `2026-12-22-jetbrains-workspacemount-design.md`: the Docker
volume is no longer named after the project.

## Intent

Since v0.49 every container of a project mounts `adw-dind-<project>` at `/var/lib/docker`, and the `docker-in-docker`
Feature starts `dockerd` with the container. A JetBrains IDE next to `./adw.sh`, or a second checkout, therefore puts two
daemons on one data directory, which can corrupt it. Containers of one project should be able to run at the same time,
each with a working Docker.

## Goals / non-goals

- Goal: each container has its own `/var/lib/docker`; workspace, logins and .NET caches stay shared.
- Goal: Docker data survives a restart and a rebuild.
- Goal: existing projects get it with one `upgrade`.
- Non-goal: a lock (`flock`) against a second daemon on one volume; copying Docker data; compose mode (the Features'
  volumes are per container there already).

## Approaches

1. **Leave the mount out of `devcontainer.json`** (chosen). The Feature's default `adw-dind-${devcontainerId}` applies.
   The id depends only on the path (CLI: hash of folder and config path; JetBrains, as seen with Rider: MD5 of the config
   path), so it is stable across rebuilds and differs per tool and checkout.
2. **Write `adw-dind-${devcontainerId}` into `mounts`.** The same result with more text to maintain.
3. **A lock in the Feature's entrypoint.** Only detects the clash; the second container has no Docker.

## Design

- `FEATURE_VOLUMES` (`constants.mjs`) loses `docker-in-docker`, so `init`, the compose migration and the test fixtures no
  longer write the mount. The comment there says why this volume is the exception.
- `upgrade` (`migrateDevcontainerText`) removes a mount that is a volume `adw-dind-<name>` on `/var/lib/docker`, where
  `<name>` is the suffix of the project's `adw-workspace-<name>` volume or the current project name. The first covers a
  renamed project and a second checkout whose volume names were changed by hand. Any other volume on that target stays.
  Image mode only. Comments and all other bytes stay; a second run changes nothing.
- When it removes the mount, `upgrade` prints one note: Docker starts with other data in the next container, images are
  pulled again and databases recreated; the old volume stays; `docker volume rm adw-dind-<name>` deletes it for good,
  once every tool has recreated its container, and another checkout that was not upgraded may still use it.
- `DIND_NOTE` and `sharesDocker` go.
- `old-volumes.mjs`: `adw-dind-<id>` is no longer an old volume. The cleanup note no longer mentions docker-in-docker
  data, and its hints on finding old volumes by name exclude `adw-dind-`.
- This repo's `.devcontainer/devcontainer.json` loses the mount.
- Docs: no more "one container at a time" warnings; `docs/dev-container.md`, `docs/updating.md` (v0.50 note, and the v0.49
  note), `agent-src/container/README.md`, `docker/README.md`, the Feature's README (patch bump through
  `inventory.mjs sync`), `AGENTS.md`.

## Tests

- Unit: `init` writes no mount; `upgrade` removes, keeps, is idempotent, and prints the note; old volume names and notes.
- `docker/tests/dind-two-containers.mjs`, run by `verify-runtime.sh`: two checkouts of one project up at the same time.
  `docker info` works in both, `/var/lib/docker` is another volume in each, workspace and state are the same, and an image
  survives `--remove-existing-container`.
- No Harbor change: its checks cover the `adw` skill, which this does not touch.
- By hand, by the maintainer: Rider next to `./adw.sh`, and next to IntelliJ IDEA if in use. Two JetBrains IDEs probably
  compute one id; if each starts a container of its own, the docs need a warning and the lock becomes a follow-up. The
  docs say until then: not two JetBrains IDEs at once.

## Agreed

- Release: v0.50 (not tagged yet). Branch from `204_e2e_screenshots`; PR to `main`.
- Architecture decision: none. Architecture diagrams: no change.
- End-to-end test in a browser: not applicable, no UI.
