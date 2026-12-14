# Container updates: latest by default, pinned as opt-in (#143, v0.45)

## Why

v0.45 moves adw projects to a Dev Container whose `.devcontainer/devcontainer.json` pins every adw Feature
version and the base image digest. Updates reach a project only when someone runs
`npx @strobl_dev/adw@<new> upgrade` after an adw release, or runs a bot of their own. The harness CLIs
(Claude Code, Codex, OpenCode) release several times a week, and the Feature pins of an adw release lag behind
them. The maintainer wants projects to stay current without running `upgrade` and without a bot: by default a
project follows the newest published state, and a deliberate `./adw.sh rebuild` brings it there. Fixed versions
maintained by Dependabot/Renovate stay possible, as an explicit choice of the project.

This ships with v0.45, before the release merges, so no project lands on a pinned-only state that a later
release would have to convert.

## Goals

- Default mode **`latest`**: `./adw.sh rebuild` moves the project to the newest published adw Feature versions
  (within the current major), the newest base image, and the newest npm version of each installed harness that is
  at least two days old (within the harness major the adw release pins), and recreates the container only when
  one of those changed.
- The team follows the last rebuild: the resolved state is committed (in `devcontainer.json` and the CLI's
  `devcontainer-lock.json`), and every other launcher recreates its container on the next start after a pull
  (the existing `.devcontainer/` hash check).
- VS Code (*Reopen in Container*) and any other Dev Container client build exactly the committed state.
- Opt-in mode **`pinned`**: nothing moves on rebuild; `upgrade` and the project's own bot move the pins.
- Existing projects get the default with one `npx @strobl_dev/adw@0.45.0 upgrade`.

## Non-goals

- Updating on every start. Only `./adw.sh rebuild` looks upstream (no network check per start, no notice).
- Third-party Features and images in the project's `devcontainer.json`. Only `ghcr.io/marxxxx/ai-dev-workflow/*`
  Features, the adw base image and the three harness Features' `version` options are touched.
- Crossing a Feature major version. A new major (e.g. `toolstack` 2.x) is reported by `rebuild` and adopted only
  through `upgrade` of an adw release that knows it.
- Changing the Features' own `version` option default (`pinned`). It is what non-adw users and the CI Feature
  tests rely on; adw projects in `latest` mode set the option explicitly (see Decisions).
- Auto-committing. `rebuild` changes files; the user commits them.

## Anti-goals

- Floating references in `devcontainer.json` (`:1`, `:latest`, `"version": "latest"`). They are frozen by the
  CLI's lockfile and by Docker's layer cache, and VS Code would build a different state than the launcher.
  `devcontainer.json` always holds exact values; only who moves them differs by mode.
- Losing user edits in `devcontainer.json`: every change is textual (as `pins.mjs` does today), comments,
  formatting and the user's own entries stay byte for byte.
- `upgrade` moving a pin backwards. A bot or a `latest` rebuild may be ahead of the adw release's
  `features.json`; `upgrade` only moves pins forward.
- A failed lookup leaving a half-written `devcontainer.json`, or failing the rebuild without telling which lookup
  failed.

## Approaches

| | A: floating references + lockfiles | B: exact pins that `rebuild` moves (**picked**) |
|---|---|---|
| `devcontainer.json` | `toolstack:1`, `base:latest`, harness `"version": "latest"` | exact Feature versions, base digest, harness `"version": "2.1.346"` |
| Team follows | CLI lockfile + an adw lockfile for harness versions, both watched by the launcher | the existing `.devcontainer/` hash: a committed pin change recreates the container |
| VS Code | builds whatever the CLI lockfile says; harness versions unknown to it | builds the committed state exactly |
| Docker cache | must be busted for the harness layer (`latest` is an unchanged option) | a new version is a new option, hence a new layer |
| Cost | own lockfile, a way to feed it into the Feature build, cache busting | one resolver plus a textual writer, reusing `pins.mjs` |

B was picked: it keeps `devcontainer.json` a plain standard file, reproducible for every client, and needs no
mechanism the Dev Container tooling does not already have.

## Design

### Mode

`.adw/project.json` gets `container.updates`: `"latest"` (default, also when the key is missing) or
`"pinned"`, and `container.harnessMinAgeDays` (default `2`, used in `latest` mode only). `init` writes `"latest"` when it sets up the container (no extra question); the README documents
`"pinned"` with a Dependabot (`devcontainers` ecosystem, GitHub) and a Renovate (any host) hint. This repo sets
`"pinned"`: `docker/tools/inventory.mjs` owns its pins (AGENTS.md).

### Resolving "latest" (`refresh`)

A new generator command, `npx @strobl_dev/adw@<v> refresh [--root <dir>] [--dry-run]`, in `agent-src/lib/`
(testable, zero dependencies, reusing `pins.mjs` and `jsonc.mjs`). The launcher calls it; it is not a launcher
feature of its own, so `launch.mjs` stays thin. It uses standard tools, which handle proxy, CA and registry
auth themselves:

- **adw Features**: `devcontainer outdated --workspace-folder <root> --output-format json` (the pinned CLI
  `launch.mjs` already runs). For each `ghcr.io/marxxxx/ai-dev-workflow/<id>:<x.y.z>`, take `latest` when
  `latestMajor` equals the current major; otherwise keep the pin and report the new major (`run upgrade`).
- **Base image**: the digest of `ghcr.io/marxxxx/ai-dev-workflow/base:latest`
  (`docker buildx imagetools inspect … --format '{{json .Manifest}}'`, as `docker/build.mjs` does).
  Only a `…/base@sha256:<digest>` reference is moved.
- **Harnesses**: for each of `claude-code`, `codex`, `opencode` present in `features`, `npm view <package>
  time dist-tags --json` (packages `@anthropic-ai/claude-code`, `@openai/codex`, `@opencode/cli`). The chosen
  version is the highest one that
  - has the same major as the version the adw release pins for that harness (the Feature's `pins.env`
    `VERSION`, derived from `inventory.json`),
  - is no prerelease and not above the `latest` dist-tag,
  - was published at least `container.harnessMinAgeDays` days ago (default **2**; `0` takes the newest at once).
  A version under a newer major is reported (`run upgrade`), never taken. Why the bounds: a value other than
  `pinned` makes the Feature run `npm install <package>@<version>`, which bypasses its lockfile and installs an
  unscanned release; the age keeps out the typical compromised release (pulled within hours), the major keeps out
  CLI changes that break `adw-configure`'s registration. Package names and the release's harness versions live in
  the generator config, derived from `inventory.json`, not hard-coded twice.
  The result is written as the Feature's `"version"` option: `{}` becomes `{ "version": "<v>" }`, an existing
  `"version"` value is replaced, other options stay. The current value never moves backwards.

It writes `devcontainer.json` once, after all lookups, and prints one line per changed pin. A failed lookup is
reported by name and leaves that pin as it is; the others still move. Exit status: 0 when it ran (changed or not),
non-zero only when `devcontainer.json` is missing or unreadable. `--dry-run` prints without writing. In
`pinned` mode it prints that the project pins its versions and changes nothing.

### `./adw.sh rebuild`

- `latest` mode: run `refresh`. If it changed a pin, recreate the container (`up --remove-existing-container`,
  as today); the CLI then rewrites `devcontainer-lock.json`. Print that `.devcontainer/devcontainer.json` and
  `devcontainer-lock.json` changed and should be committed. If nothing changed, say "up to date" and do not
  recreate.
- `./adw.sh rebuild --force` recreates in either mode regardless (today's `rebuild`, e.g. for a broken
  container).
- `pinned` mode: `rebuild` recreates as today.
- Every other start is unchanged: a changed `.devcontainer/` (e.g. pulled from a teammate's rebuild) recreates
  the container; no network lookup.

### `init`

When the container is set up in `latest` mode, `init` runs the same resolution after writing
`devcontainer.json`, so a new project starts on the newest state including harness versions. A failed lookup
is a warning; the pins of the adw release (`features.json`) stay.

### `upgrade`

- `pins.mjs` moves a Feature pin only forward (semver compare); the base digest moves only in `pinned` mode
  or when the project has no newer digest of its own — the builder settles how (see Left to the builder).
- In both modes, `upgrade` raises an explicit harness `"version"` option that is older than the version the
  release pins for that harness to that version; it never lowers one and never adds or removes the option. (Bots
  move Feature references, not Feature options, so without this a `pinned` project would keep the harness
  version of its last `latest` rebuild for good.)
- `upgrade` does not add `container.updates`; a missing key means `latest`.
- Projects migrated from compose in v0.45 get `latest` behaviour on their first `./adw.sh rebuild`.

### Docs

README: the file table (`devcontainer-lock.json` is committed and moved by `rebuild`), *Run in a container*
(the two modes, `rebuild` / `rebuild --force`), *Updating* → **Upgrading to v0.45** (one sentence: projects
follow the newest Features and harness versions on `./adw.sh rebuild`; set `container.updates` to `pinned` to
keep fixed versions). `docker/README.md` *Set up a consuming project*, the generated `.adw/README.md` template.

## Upgrade path and E2E (AGENTS.md)

- **Upgrade path**: one `upgrade` regenerates the launchers (`rebuild` behaviour) and makes `pins.mjs`
  forward-only; the missing key means `latest`, so no project file has to change.
- **E2E**: `e2e/` exercises `agent-dev`, not the container's update path; Harbor runs on locally built images
  and `adw e2e` builds from the project's `devcontainer.json` as committed. No contract check applies. Coverage is
  unit tests: `refresh` with faked `devcontainer outdated`, `docker buildx imagetools` and `npm view` output
  (changed, unchanged, failed lookup, new major, JSONC with comments, harness option `{}` vs existing
  `version`), `pins.mjs` forward-only, and the launcher's `rebuild` / `--force` / `pinned` paths with a fake
  spawn. One manual release check: `./adw.sh rebuild` on a migrated project moves pins, recreates, and a second
  clone recreates after pulling the commit.

## Decisions taken without the maintainer (veto any)

1. `refresh` is a generator command that the launcher calls through `npx`, not logic inside `launch.mjs`.
2. `rebuild` with nothing to update does not recreate; `rebuild --force` does.
3. `init` resolves the newest state right away in `latest` mode.
4. The Features keep `pinned` as their own option default (non-adw users, CI tests).
5. A new Feature major is only reported, never adopted by `refresh`.
6. Only adw's own Features, base and harness options are refreshed.
7. No release age for the adw Features and the base image: they are published from `main`, scanned and attested.

Decided by the maintainer: harness versions in `latest` mode stay within the release's major and are at least
two days old (configurable, `0` opts out); `upgrade` raises explicit harness versions only upwards, in both modes.

## Left to the builder

- The exact name/shape of the `refresh` output, and where the harness package names and versions live in the
  generator config (`features.json` or a sibling derived from `inventory.json`).
- What `rebuild` does when `refresh` itself cannot run (e.g. no network for `npx`): report it and recreate with the
  current pins, or stop.
- How `pins.mjs` decides about the base digest in `latest` mode (digests have no order: e.g. move it only when it
  equals a digest an earlier adw release pinned, or leave it to `refresh` in `latest` mode).
- The textual JSONC edit for the harness `version` option.
