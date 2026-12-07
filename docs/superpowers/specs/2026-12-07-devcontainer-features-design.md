# The toolstack as Dev Container Features; the compose path retires (#143)

## Why

Today adw ships its toolstack in one way: `init` writes `.adw/compose.yml` plus the launchers
`adw.sh`/`adw.ps1`, and every launch runs `docker compose run` on one of three all-in-one Docker Hub
images (`marxx/ai-dev-workflow:{latest,node-latest,dotnet-latest}`, built from `docker/Dockerfile`).

- Users cannot choose. Every image carries all three harness CLIs (~1.07 GB uncompressed), Serena,
  Chromium, the Azure CLI and the rest, whether the project uses them or not.
- Harness updates are frequent, and #131 only made them cheaper, not optional (#124, #132).
- IDEs stay outside. The container is a terminal-only runner; the Claude Code VS Code extension and
  friends never see the MCP servers or Superpowers.
- The toolstack is welded to adw. Using it in a project without adw needs `AGENT_TOOLSTACK_ONLY` and
  the adw compose files.

Dev Container Features solve this at the root: a project declares in `.devcontainer/devcontainer.json`
which harnesses and tools it wants, and VS Code, Codespaces or the `devcontainer` CLI assemble the
container from pinned Features. The same container serves the IDE and the terminal.

## Goals

- A Feature collection on GHCR, one Feature per unit: the three harnesses, the MCP/plugin tools, the
  ticketing CLIs, Docker-in-Docker, and the node/dotnet stacks, plus a `toolstack` Feature that
  wires them together.
- Any subset works: no harness = plain toolstack, all three = full stack, mixed freely with the
  project's own Features.
- The toolstack runs standalone, without adw skills and without `.adw/project.json`. The generator
  stays optional and runs on top, exactly as on the host.
- MCP servers and Superpowers are registered natively in each installed harness, so IDE extensions
  see them too.
- Logins and harness settings survive "Rebuild Container".
- Every pin stays in `docker/tools/inventory.json`; Features, base image and generator config derive
  from it.
- Existing adw projects, including heavily customised ones, move over with one
  `npx @strobl_dev/adw@<new> upgrade`.

## Non-goals

- Keeping the compose path. `docker compose run` through adw launchers, `.adw/compose*.yml` and the
  Docker Hub images end with this change (hard cut). The last published images stay pullable but
  are no longer built.
- Multi-arch Features beyond what the pinned upstream binaries offer today (amd64; arm64 where the
  current Dockerfile already supports it).
- A Feature for the generator. It is not part of the container setup.

## Anti-goals

- Writing secrets into config files. Registered MCP servers reference environment variables by name
  or placeholder; values never land on disk.
- Touching configuration the user owns. The registration reconciles only the entries adw added and
  leaves every other entry alone; `devcontainer.json` is never regenerated.
- Silent loss during migration. Anything in an old compose setup that the migration cannot map is
  reported, and the old files then stay in place.
- An updater adw invents. `autoUpdate` uses a harness CLI's own updater or is not offered.

## Constraints

- Zero runtime dependencies for the generator (AGENTS.md). The devcontainer CLI is a pinned
  external tool the launchers run through `npx`, like `skills` today.
- `inventory.json` is the single source of pins; derived files only via `inventory.mjs`.
- Workspace path `/workspace`. Consumer projects have launch profiles, tests and docs that rely on
  it, so the generated `devcontainer.json` mounts the project there.
- Stable in-container paths: `/opt/agent-tools/harness/<name>`, `/opt/agent-tools/node_modules/.bin`,
  `/opt/superpowers`, `/opt/uv/bin/serena`, `/opt/ms-playwright` (Harbor agents, checks, `adw e2e`).
- Everything published is scanned (Trivy) and attested, and every workflow `uses:` is pinned to a
  commit SHA (zizmor).
- Corporate TLS inspection and proxies must work at build time too: unlike today's prebuilt images,
  Features download (apt, npm, curl, uv) on the user's machine.

## Decisions (agreed with the owner)

1. **Native MCP registration.** `claude|codex|opencode mcp add` (user/global scope), run as an
   idempotent reconcile on container start. The PATH wrapper (`agent-wrapper.sh` + `launch-agent.mjs`
   launch plans) goes away; IDE extensions would bypass it anyway.
2. **Own base image** `ghcr.io/marxxxx/ai-dev-workflow/base`, digest-pinned and recommended.
   Features also run on other Debian/Ubuntu images with Node ≥ 24 and fail clearly otherwise.
3. **`adw init` writes `.devcontainer/devcontainer.json`**; the file is project-owned afterwards.
   `upgrade` only bumps the adw pins inside it.
4. **The compose path retires, hard cut.** Projects with sidecars (databases) use a Dev Container in
   compose mode (`dockerComposeFile`), which is Dev Container standard, not an adw path.
5. **`adw.sh`/`adw.ps1` stay as thin launchers** over the pinned devcontainer CLI: `devcontainer up`
   when needed, then `devcontainer exec "$@"`. Same container as VS Code.
6. **Docker inside the container** via an own, pinned `docker-in-docker` Feature. The container then
   runs privileged; the docs warn as `DIND_WARNING` does today.
7. **Harness self-update** via option `autoUpdate` (default `false`: pinned, updater off). With
   `true` the CLI lives in the persistent state volume and its own updater keeps it current across
   rebuilds.

## Approaches considered

- **Build the Docker Hub images from the Features** (`devcontainer build`) and keep the compose path:
  one install source, but two runtime paths to maintain, and the devcontainer CLI as image builder
  with unproven layer reuse. Dropped once the compose path retires.
- **Dockerfile calling the Features' `install.sh`**: one install source, keeps the #131 layer reuse.
  Only useful while published images exist; obsolete with the hard cut.
- **Registration by writing harness config files** (the issue's original `postStartCommand` idea):
  needs adw to know three config formats and merge into user files. The CLIs' own `mcp add` does
  both.
- **Keep the PATH wrapper** (today's runtime): proven, writes nothing, but invisible to IDE
  extensions, which is the main reason to adopt Dev Containers.

## Design

### Feature collection

Published by `devcontainers/action` to `ghcr.io/marxxxx/ai-dev-workflow/<id>` from `features/src/<id>/`
(`devcontainer-feature.json`, `install.sh`, `README.md`, derived `pins.env` and, for npm Features,
`package.json` + lockfile). Tests in `features/test/<id>/` and `features/test/_global/`. No Feature
may be named `base`.

| Feature | Contents (from today's Dockerfile / runtime) |
|---|---|
| `toolstack` | reconcile script `adw-configure` (from `launch-agent.mjs`) as `postStartCommand`; root `entrypoint` (CA install, nested-mount ownership, `startup.d`, `check-host-artifacts`); smol-toml, jsonc-parser, ccusage; state volume `adw-state-${devcontainerId}` → `/var/lib/adw/state` |
| `claude-code`, `codex`, `opencode` | pinned CLI from its lockfile; options `version`, `autoUpdate` |
| `superpowers` | clone at the pinned revision into `/opt/superpowers`, with today's checks |
| `serena` | uv + Serena + TypeScript language server; Roslyn when `dotnet` is present (`installsAfter: dotnet-stack`) |
| `playwright` | `@playwright/mcp` + Chromium in `/opt/ms-playwright` |
| `context7` | `@upstash/context7-mcp` |
| `github-cli`, `tea` | gh; tea binary with sha256 check |
| `azure-cli` | az + `azure-devops` extension + `@azure-devops/mcp` |
| `docker-in-docker` | pinned docker-ce, containerd, CLI, buildx, compose plugin; `privileged`; data volume; Testcontainers env |
| `node-stack`, `dotnet-stack` | today's `stack-node` / `stack-dotnet` (pinned dotnet-install, dotnet-ef, dev-cert startup hook) |

Rules:

- Each npm Feature installs into its own prefix `/opt/agent-tools/<feature>/` (one shared prefix
  would be wiped by every `npm ci`) and links its binaries into `/opt/agent-tools/node_modules/.bin`.
  Harness binaries there point at the real CLI.
- Harness and MCP Features use `installsAfter`, never `dependsOn`, on `toolstack`, so install order
  stays free. Installed without `toolstack`, they warn. The docs show `toolstack` as the mandatory
  entry ("no harness = plain toolstack").
- `install.sh`: `set -euo pipefail`; checks the Debian family and Node ≥ 24 where needed; uses
  `_REMOTE_USER` / `_REMOTE_USER_HOME`; honours proxy and CA environment.

### Registration at container start (`adw-configure`)

- Every MCP or plugin Feature drops a marker `/usr/local/share/adw/features.d/<id>.json`: the server
  definition (command, args, the *names* of environment variables it needs) or the plugin path.
- `adw-configure` reads the markers, detects installed harnesses with `command -v`, and reconciles
  each pair: `<harness> mcp add` when missing, remove + add when the definition changed, remove when
  the Feature is gone. It records what it manages in `/var/lib/adw/state/managed.json` and never
  touches other entries. It writes only on a difference.
- Secrets travel as placeholders or passthrough: `${VAR}` for Claude, `{env:VAR}` for OpenCode,
  `env_vars` for Codex (or a targeted TOML edit with smol-toml if `codex mcp add` cannot express it).
- Superpowers is a plugin: Claude via a local marketplace + `plugin install`, Codex as today
  (`plugin marketplace add` + `plugin add`), OpenCode via its plugin registration.
- It also takes over the rest of today's `configureRuntime()`: Codex workspace trust,
  `cli_auth_credentials_store`, the Serena config and language-server links.
- Workspace: `ADW_WORKSPACE`, else `git rev-parse --show-toplevel`, else the working directory.
- No `.adw/project.json` is read. The `ado` server comes only from the project configs the generator
  already merges (`.mcp.json`, `.codex/config.toml`). `AGENT_TOOLSTACK_ONLY` disappears.
- Behaviour change against today: no more `--strict-mcp-config`. Claude loads user and project
  servers natively, the project `.mcp.json` with its usual approval prompt.

### Persistence

- `toolstack` mounts `adw-state-${devcontainerId}` at `/var/lib/adw/state`. Harness and CLI homes
  (`.claude`, `.codex`, `.config/opencode`, `.local/share/opencode`, `.azure`, `.config/gh`,
  `.config/tea`) point there through symlinks from `_REMOTE_USER_HOME` or environment redirects
  (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `GH_CONFIG_DIR`, `AZURE_CONFIG_DIR`), whichever the spike proves
  robust (Claude may replace `~/.claude.json` by rename, which breaks a symlink).
- `node_modules` masks stay necessary: the project is a bind mount of the host checkout, and a host
  `npm install` (Windows, macOS) leaves platform binaries the container cannot run; bind I/O is slow
  there too. A fresh named volume is root-owned, so the `toolstack` entrypoint (root) chowns nested
  volume mounts under the workspace to the remote user, as `workspace-mounts.mjs` does today.

### `autoUpdate`

- `false` (default): root-owned install, the CLI's updater switched off via `containerEnv` or config.
- `true`: the pinned CLI is installed as a seed in `/opt/agent-tools/seed/<name>`. `adw-configure`
  copies it once to `/var/lib/adw/state/harness/<name>` (owned by the remote user);
  `containerEnv` prepends `/var/lib/adw/state/bin` to `PATH`. The CLI's own updater runs there. The
  version is then decoupled from the Feature pin; the Feature README says so.
- A harness CLI without a built-in updater gets no `autoUpdate` option.

### Base image

`docker/base/Dockerfile`: `node:24-bookworm-slim@sha256`, system packages (ca-certificates, curl,
git, gnupg, gosu, libsecret, openssl, python3, ripgrep, xz-utils), user `dev` (1000), the
`CORE_REFRESH` cache-buster. Published to GHCR with dated and moving tags, scanned and attested; the
generator pins it by digest.

### Pins and versioning

`inventory.mjs` derives, with `sync`/`check` as today:

- per Feature `package.json` + lockfile (the harness lockfiles move from `docker/tools/harness/<name>/`;
  the core packages split across Features) and `pins.env` (replacing the Dockerfile `ARG`s);
- `features/versions.json`: content hash and semver per Feature. A changed hash makes `sync` bump the
  patch version; `check` fails on a changed hash without a bump;
- the base Dockerfile pins and the published base digest;
- `agent-src/config/features.json` for the generator: Feature refs with exact versions, the base
  digest and the devcontainer CLI pin (listed in `package.json` `files`);
- a pin for `@devcontainers/cli` (new group, lockfile under `docker/tools/build/`).

Harness and core update cadences stay as in #131. `dindImage` and the `compose.dind.yml` rendering go.

### Test images, scanning, CI

- `docker/build.mjs` builds local test images from the Features (`devcontainer build`) for
  generic/node/dotnet, under the existing local names `ai-dev-workflow[-node|-dotnet]:latest`, so the
  Harbor tasks stay unchanged. No push.
- `verify-runtime.sh`: unit tests, `verify-tools.sh` per test image, and a new
  `docker/tests/devcontainer-smoke.mjs` replacing `runtime-smoke`. It renders the init
  `devcontainer.json` for a fixture, runs `devcontainer up` and `exec`, then checks `<harness> mcp list`,
  Superpowers loaded, logins in the state volume, and a second start that changes no config.
  `dind-smoke` moves to the `docker-in-docker` Feature.
- `docker/scan.mjs` scans the base image and the full-composition test images; the gate rules stay.
- New workflow `features.yml`: `devcontainer features test` per Feature plus scenarios "claude-code
  only", "all three", "toolstack only", "autoUpdate", "foreign base"
  (`mcr.microsoft.com/devcontainers/base:bookworm` + Node). On `main`: publish the base image (scan,
  attest) and the Features (`devcontainers/action`, skips published versions).
- `ci.yml` builds, verifies and scans only; Docker Hub login, push and attestation go.
  `image-scan.yml` rescans base and full composition nightly; the core-refresh PR flow stays.

### `adw e2e`

The project image comes from `devcontainer build` of the project's `devcontainer.json`, with the thin
acpx layer on top as today (`adw-e2e:<sha12>`). Sessions start with `devcontainer up
--override-config` (image = the layer tag; Feature metadata in the image label still applies) and run
through `devcontainer exec` instead of `docker compose run`. The Harbor subscription agents follow
the native registration.

### Generator, launchers

- Templates in `agent-src/container/`: `devcontainer.json` (`@@KEY@@`), an optional `Dockerfile` for
  certificates and proxy at build time, `adw.sh`/`adw.ps1`, a README. The compose templates go.
  - Contents: base digest; `toolstack`, the chosen harnesses, the stack Feature (`detectStack`), the
    backend CLI (github → `github-cli`, gitea → `tea`, azure-devops → `azure-cli`), `superpowers`,
    `serena`, `playwright`, `context7`, plus `docker-in-docker` on request.
  - `remoteUser: dev`, workspace mount at `/workspace`, `containerEnv` via `${localEnv:…}`
    (`CONTEXT7_API_KEY`, proxies), hardening `runArgs` (`--cap-drop=ALL`, the needed `capAdd`,
    `no-new-privileges`; not with dind), a `node_modules` mask for Node projects.
- `init` asks: Dev Container? → stack → harnesses (default all three) → dind (warning) →
  certificates. It writes `devcontainer.json` only when missing.
- **The launchers become generated files** (DO NOT EDIT banner, written by `generate`, checked by
  `check`), so every `upgrade` moves the devcontainer CLI pin; the problem behind #113 goes away for
  good. They read `.adw/.env`, run `npx --yes @devcontainers/cli@<pin> up --workspace-folder <root>`
  when the container is not running or its config changed, then `exec`. `adw.sh rebuild` rebuilds.
- `generate`/`check`/`init` refuse a project that still has the compose layout, as they refuse the
  old root layout today; `upgrade` migrates it.

### Migration of compose projects (`agent-src/lib/devcontainer-migrate.mjs`)

Two real consumer projects shaped the requirements. One builds its own image from an `.adw/Dockerfile`
(`ARG BASE_IMAGE`, extra pinned tools), runs two database sidecars with health checks and
`depends_on`, masks thirteen `node_modules` directories, publishes three ports, adds `extra_hosts`
and `shm_size`, sets project environment (including a key from the host environment), and moved its
ports into a customised dind overlay. The other uses an older template on the dotnet image with an
extra `TZ`, proxies, the certificates overlay, dind, and an `AGENT_IMAGE` override; its launch
profiles assume `/workspace`.

Hence:

- **Semantic, not textual.** The source is `docker compose … config --no-interpolate --format json`
  over every overlay the old launcher would stack. `--no-interpolate` keeps values such as host keys
  out of the new files. Every element is classified:
  - *adw standard*, translated or dropped: `agent-home`, the project bind, `HOST_UID/GID`, the
    capability and security set, `init`, `tty`, `stdin_open`, `working_dir`, `command: bash`, the
    standard environment, the certificates bind, the dind sidecar with its `!reset` tricks;
  - *project-specific*, carried over: extra environment, volumes, ports, `extra_hosts`, `shm_size`,
    `build:`, extra services, `depends_on`;
  - *unknown*: reported. The old files then stay, and `upgrade` ends with a task list.
- **Two target shapes.** Without extra services: `devcontainer.json` in image or build mode
  (environment → `containerEnv` with `${localEnv:VAR}` for interpolated values, volumes → `mounts`,
  ports → `forwardPorts`, `shm_size`/`extra_hosts` → `runArgs`). With sidecars: compose mode, a
  migrated `.devcontainer/compose.yml` (project services + the dev service minus adw standard parts)
  and `dockerComposeFile`/`service`/`runServices`/`features` in `devcontainer.json`. The compose
  project `name:` keeps the old one, so database and `node_modules` volumes survive. Per-machine
  values come in through `env_file: ../.adw/.env`.
- **Own project Dockerfile** stays untouched; `build.args.BASE_IMAGE` points at the base digest and
  the Features layer on top. If the Dockerfile does not build on `BASE_IMAGE`, the migration reports
  it.
- **dind:** `AGENT_DIND=1` adds the `docker-in-docker` Feature; overlay port workarounds are reported
  as resolved, because ports sit on the dev container again.
- **Certificates and proxy:** with `AGENT_CA_DIR` set, the CA enters the image before the Features
  install, and proxy values pass as build args.
- **Missing `node_modules` masks** (part 2 of #113): the host-side scan of `check-host-artifacts`
  adds them directly; existing masks keep their old volume names.
- **Obsolete `.adw/.env` keys** (`AGENT_IMAGE`, `AGENT_DIND`, `PROJECT_ROOT`, `HOST_UID`, `HOST_GID`)
  are commented out with a note.
- **Project docs** that mention `compose.ai-dev.yml`, `.adw/compose` or `docker compose … ai-dev-workflow`
  are listed, never edited.
- **Logins:** a one-time copy from the old `<slug>-ai_agent-home` volume into the state volume;
  fallback is a note to log in once more.
- **Order:** `upgrade --dry-run` shows the planned files and the classification. `upgrade` writes the
  new files, deletes `.adw/compose*.yml` only when nothing was unknown, then copies logins.
- An existing `devcontainer.json` only gets its `ghcr.io/marxxxx/ai-dev-workflow/*` versions and the
  base digest bumped, textually and JSONC-preserving; `upgrade` reports it, `generate`/`check` warn.

## Spike (before PR 1; results go into this spec)

With a pinned devcontainer CLI, establish:

- native registration per harness: `claude mcp add-json --scope user` with `${VAR}` placeholders;
  `codex mcp add` and `env_vars` passthrough; `opencode mcp add --global --env K={env:VAR}` and
  placeholder expansion; Superpowers registration per harness; reconcile under 5 s;
- each harness CLI's updater: where it writes, how to switch it off (candidates:
  `DISABLE_AUTOUPDATER`, Codex `check_for_update_on_startup`, OpenCode `autoupdate`);
- Feature `entrypoint` (root) and Feature `postStartCommand` together with `updateRemoteUserUID`;
  Feature `mounts` with `${devcontainerId}` volumes taking owner and content from the image; the
  `~/.claude.json` rename question;
- certificates and proxy at build time (a `build.dockerfile` FROM the base that adds the CA before
  the Features; npm, uv, curl honouring it);
- hardening `runArgs` against what the CLI and the root entrypoint need;
- the login copy from the old volume;
- compose mode: Features on a service with its own `build:`, sidecars with health checks, `name:`
  keeping old volumes, `env_file`, `docker-in-docker` in compose mode.

## Delivery

One spec, three PRs:

1. **Features + base:** spike, `features/`, `adw-configure`, inventory derivation, Feature CI and
   GHCR publish. Nothing changes for consumers yet.
2. **Internal switch:** test images for Harbor and `verify-runtime` built from Features; `adw e2e`
   on the devcontainer CLI.
3. **Consumer cut-over:** `init`, `upgrade`, launchers, migration; removal of the compose templates,
   the Dockerfile stacks and the Docker Hub publish; docs. Released as a minor version.

## Upgrade path (AGENTS.md convention)

`npx @strobl_dev/adw@<new> upgrade` migrates a compose project to a Dev Container completely, without
reading release notes; `./adw.sh claude` keeps working, now through the Dev Container. Projects that
already have a `devcontainer.json` get their adw pins bumped by every later `upgrade`. The README
"Updating" note states the switch and that `upgrade` does it.

## Test coverage

- Unit (`npm test` and the docker tests): `adw-configure` as a pure plan (markers × harnesses →
  commands), idempotence, removal of dropped Features, no clear-text secret, workspace resolution,
  the `autoUpdate` seed; inventory derivation and hash/version drift; `container.test.mjs`,
  `onboard.test.mjs`; `devcontainer-migrate.test.mjs` with synthetic fixtures modelled on the two
  projects above (own Dockerfile + sidecars + many masks + ports; old dotnet template + `TZ` +
  certificates + dind), deletion only without unknowns, pin bump without other changes, idempotence.
  Fixtures carry no customer or project names.
- Feature scenarios in CI (see above) and `devcontainer-smoke` in `verify-runtime.sh`.
- E2E: the Harbor run (`e2e-run` skill) on the Feature-built test images as the regression proof of
  PR 2; `adw e2e` on a migrated fixture project. Contract checks in `e2e/lib/trial.mjs` stay on
  `agent-dev` behaviour; a new one only if the switch exposes a gap.
- Manual, before release: migrate copies of both real projects (`--dry-run` first), then confirm
  logins, database and `node_modules` volumes, sidecar reachability, ports, the dotnet build and its
  `/workspace` launch profile, and the company CA at build and run time. In VS Code: the Claude
  extension sees the MCP servers; a login survives "Rebuild Container"; an `autoUpdate` update does
  too.

## Left to the builder

- Exact marker schema and the `managed.json` format.
- Symlinks versus environment redirects per CLI, from the spike.
- Feature README wording and the three composition examples in the main README.
- Whether `adw.sh` detects "config changed" itself or always calls `devcontainer up` (which is a
  no-op on a running, unchanged container).
