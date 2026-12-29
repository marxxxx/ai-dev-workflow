# Coding agents in an isolated project container

Build reusable tool images in this repository and run them from a consuming project.
The complete project is mounted once at `/workspace`, including `.git`, `.agents`,
`.codex`, `.claude` and `.opencode`. Startup uses those generated definitions without
rewriting them. Run the generator on the **host** before launching the container;
the image neither installs nor invokes it.

## Build images

From the ai-dev-workflow checkout (PowerShell and POSIX use the same commands; needs Docker and
`npm ci --prefix docker/tools/build --ignore-scripts` once, which installs `@devcontainers/cli`):

```text
node docker/build.mjs                              # tags <image>:<YYYY.MM.DD> and <image>:latest
node docker/build.mjs --tag 2026.09.11.2 --no-cache
node docker/build.mjs published                    # ai-dev-workflow-published:latest, from the published GHCR refs
```

The script first checks every pin against `tools/inventory.json`. It builds the base image
`ai-dev-workflow-base:<tag>` from `docker/base/Dockerfile`, then the three test images
`ai-dev-workflow`, `ai-dev-workflow-node` and `ai-dev-workflow-dotnet` on top of it with
`devcontainer build`, installing the Features from `features/src/` (the toolstack, the harness CLIs,
the MCP servers and the stack tools), and `ai-dev-workflow-dind` (the generic set plus
`docker-in-docker`), which is only scanned: it needs a privileged container, and the Feature's own
test covers its runtime. `--no-cache` rebuilds only the base; the Feature layers rebuild
on it. `published` builds the widest composition from the base digest and Feature versions pinned in
`agent-src/config/features.json`, which is what a consumer gets from GHCR.

`devcontainer build` builds FROM the base image the script just loaded, which exists only in the
local image store. That needs the buildx `docker` driver (Docker's default builder); on a
`docker-container` builder the build tries to pull `ai-dev-workflow-base` from Docker Hub and fails.
Switch with `docker buildx use default`.

The test images are what `verify-runtime.sh` and the scan run; nothing is pushed from them. The E2E
self-test needs only the base image. Project dependency installation remains the consuming project's responsibility.

### Published artifacts (GHCR)

`.github/workflows/features.yml` publishes the base image and the Features, see
[Publishing](#publishing). The `container` job of `ci.yml` only builds, verifies and scans the test
images for every pull request and push to `main`; it does not log in to a registry. Docker Hub is no
longer published to.

### Vulnerability scanning and image verification

The base image and the Features run on developers' machines, so nothing is published without a scan.
Maintainers: duties, handling findings and incidents are in [the supply-chain runbook](../docs/supply-chain-security.md).

- **Gate.** After `verify-runtime.sh`, CI scans the base, the three test images and the dind scan image with Trivy
  (`docker/scan.mjs`). It fails on CRITICAL and HIGH vulnerabilities that already have a fixed version,
  in Debian packages, npm, Python, Go binaries and .NET alike. `features.yml` scans the base image and
  `features/src` again before it publishes. Results, unfixed ones included, show up under
  *Security → Code scanning*. Run the same gate locally after a build: `node docker/scan.mjs`
  (`--published` scans the pinned base digest and `ai-dev-workflow-published:latest`; `--image <ref>`
  one image).
- **Accepting a finding.** If a finding can't be fixed yet and doesn't affect the images, add it to
  `docker/.trivyignore.yaml` with a `statement` and an `expired_at` at most 90 days ahead. Once it
  expires, the gate fails again.
- **Nightly rescan.** `.github/workflows/image-scan.yml` builds the published composition
  (`build.mjs published`) and scans it every night, and checks `inventory.mjs outdated` for new
  npm/Node advisories. When either finds something, it opens one pull request with a core refresh
  (`update --core`). The rebuild also applies pending Debian security updates, and the PR goes through
  the same gate. If the refresh changes nothing, it opens or updates the issue *Unresolved image
  vulnerabilities* instead. It needs a GitHub App installed on the repository with *contents*,
  *pull requests* and *issues* write access: variable `SECURITY_APP_CLIENT_ID`, secret
  `SECURITY_APP_PRIVATE_KEY`.
- **Pinned pipeline.** Every action in `.github/workflows` is pinned to a commit SHA (enforced by
  the zizmor *Workflow lint* job). Dependabot proposes new pins after a 7-day cooldown, for Actions
  only. Everything else stays with `tools/inventory.json`.

Every Feature gets a signed SLSA build provenance attestation, the base image also a CycloneDX SBOM
attestation, made with GitHub artifact attestations (Sigstore) by `features.yml`. To verify one before you use it:

```text
gh attestation verify oci://ghcr.io/marxxxx/ai-dev-workflow/base:<tag> -R marxxxx/ai-dev-workflow
```

The check passes only for an artifact this repository's CI built from a commit.

## Features and base image

The tools are also packaged as Dev Container Features, built from this repository and published to
GHCR next to a base image. A consuming project's Dev Container is built from them (see below).

- `features/src/<id>/` holds the 15 Features (`toolstack`, `node-stack`, `dotnet-stack`,
  `claude-code`, `codex`, `opencode`, `mistral-vibe`, `superpowers`, `serena`, `playwright`, `context7`,
  `azure-cli`, `github-cli`, `tea`, `docker-in-docker`), published as
  `ghcr.io/marxxxx/ai-dev-workflow/<id>`. The base image (`docker/base/Dockerfile`) is published as
  `ghcr.io/marxxxx/ai-dev-workflow/base`.
- `features/test/<id>/` has the scenarios of one Feature, `features/test/_global/` those that
  compose several, `features/test/_negative/` the standalone failure checks.

### Derived files

Pins live only in `tools/inventory.json`. `node docker/tools/inventory.mjs sync` derives from it
`features/src/*/{pins.env,package.json,package-lock.json}`, `docker/base/` pins,
`docker/tools/build/` (the `@devcontainers/cli` install, from `buildNpmPackages`),
`features/versions.json` and `agent-src/config/features.json`. Do not edit them by hand;
`check` fails on drift.

### Feature versions

Each Feature has a content hash over its files below `features/src/<id>/` (the `version` field
excluded). `sync` bumps the patch version of every Feature whose hash changed and writes it to
`features/versions.json` and the Feature's `devcontainer-feature.json`. `check` fails when a hash
changed without a bump. For a deliberate minor or major bump: run `sync`, edit the version of that
Feature in `features/versions.json`, run `sync` again.

### Test a Feature locally

Build the base image once, then run the wrapper (needs Docker and the `docker/tools/build` install:
`npm ci --prefix docker/tools/build --ignore-scripts`):

```text
node docker/build.mjs base --tag test        # ai-dev-workflow-base:test
node features/run-tests.mjs -f toolstack -f claude-code -i ai-dev-workflow-base:test -u dev
node features/run-tests.mjs --global-scenarios-only -i ai-dev-workflow-base:test -u dev
bash features/test/_negative/no-node.sh      # standalone; proxy-env.sh takes about 25 minutes
```

Always go through `features/run-tests.mjs`: it tests a temporary copy in which `installsAfter` ids
on GHCR point to the local Features, which are not published yet. Repeat `-f` for the Feature under
test plus the Features its scenarios install (see the matrix in `.github/workflows/features.yml`).
Never run a plain `devcontainer features test` without `-f` or `--global-scenarios-only`. Run Feature
tests one at a time per Docker host; they share containers and state volumes.

### Publishing

`.github/workflows/features.yml` tests every pull request. On a push to `main` it scans the base image and
`features/src`, then publishes the base image (only when it changed: it builds with the published base as cache) and every
Feature version that is not on GHCR yet. It then attests each pinned
Feature version and the base image that has no attestation yet, so a failed attest job is made up on the
next push.

GHCR creates new packages private. After the first publish make each package
`ai-dev-workflow/<id>` and `ai-dev-workflow/base` public (GitHub, Packages, Package settings, Change
visibility), then pin the published base:

```text
node docker/tools/inventory.mjs update --only publishedBase
node docker/tools/inventory.mjs check
```

`release.yml` runs `node docker/tools/ghcr.mjs check-published` before it publishes to npm: the pinned
base and every Feature version in `features/versions.json` must exist on GHCR.

## Set up a consuming project

Run `init` in the project and answer **yes** to *Set up the dev container?*. It detects the
stack (`node`, `dotnet` or `generic`) and writes, each only when missing:

| File | Purpose |
|---|---|
| `.devcontainer/devcontainer.json` | The base image (pinned by digest), the Features for your harnesses, stack and ticketing backend (pinned versions), the `/workspace` volume, the two git mounts, hardening `runArgs` |
| `.devcontainer/Dockerfile` | Only with company certificates: trusts `.devcontainer/certs/` before the Features install |
| `adw.sh`, `adw.ps1`, `.adw/launch.mjs` | The launchers (generated; they carry a `DO NOT EDIT` banner) |
| `.adw/README.md` | Start, agent logins, the login for the project's ticketing backend, proxy setup |

It also git-ignores `.adw/.env`, `.adw/outbox` (except its `.gitkeep`) and the certificates in `.devcontainer/certs/`, and pins `adw.sh` to LF in
`.gitattributes`, then prints the exact next steps. Two opt-in questions (both default to no): the
Docker daemon adds the `docker-in-docker` Feature after printing its isolation warning, and company
certificates set `AGENT_CA_DIR` in `.adw/.env` to the directory you name (or leave it empty, with a
hint, when you answer blank). `devcontainer.json`, the Dockerfile and `.adw/README.md` belong to the project
from then on; `generate` never touches them, and adw only ever moves its own version pins in them (`upgrade`, and
`./adw.sh rebuild` in latest mode): the `ghcr.io/marxxxx/ai-dev-workflow/*` Features, the base image digest and the
harness versions. A project that already has
`.adw/project.json` gets the files by running `init` again and declining the overwrite. Non-interactively:
`init --answers <file>` with
`"container": { "enabled": "y", "stack": "node", "dind": "y", "certs": "y", "caDir": "/abs/certs" }`
(`dind`, `certs` and `caDir` optional).

Run the project's host-side generation first, then from the project root:

```text
./adw.sh                                         # bash in the container
./adw.sh codex login --device-auth               # one-time logins ...
./adw.sh claude --dangerously-skip-permissions   # ... then work
./adw.sh rebuild                                 # move to the newest versions, recreate if something moved
./adw.sh rebuild --force                         # recreate anyway
./adw.sh refresh [--dry-run]                     # only move the pins, no recreate
```

`rebuild` moves the adw Features, the base image and the harness CLIs (releases at least `container.harnessMinAgeDays`
days old, default 2, within the major adw pins) in `devcontainer.json`, recreates the container only when something
moved, and reminds you to commit `devcontainer.json` and `devcontainer-lock.json`. With
`"container": { "updates": "pinned" }` in `.adw/project.json`, `rebuild` only recreates and versions move with
`upgrade`, Dependabot (`devcontainers` ecosystem) or Renovate.

PowerShell uses `.\adw.ps1` with the same arguments. The launcher starts the container with the pinned
`@devcontainers/cli` (`up --workspace-folder <project root>`, its output on stderr) and then runs the command
in it (`exec`), so it needs Node.js 24 or later on the host. When a file under `.devcontainer/` changed since
the last successful start (an edit, new certificates, pins that `upgrade` moved), it recreates the container
(`up --remove-existing-container`); volumes are kept. The hash it compares lives in the git-ignored
`.adw/.devcontainer.sha256`. It loads the optional git-ignored `.adw/.env` (per-machine settings such as
`AGENT_CA_DIR` and proxy variables; never overriding the environment). Arguments pass through
unchanged; in PowerShell quote a bare `--` as `'--'`, which PowerShell otherwise consumes. VS Code opens the same
container with **Dev Containers: Reopen in Container**.

A project that still has `.adw/compose.yml` is refused by the launchers, `generate`, `check` and `init`:
`npx @strobl_dev/adw@<version> upgrade` moves it to a Dev Container.

`/workspace` is a Docker named volume `adw-workspace-<project>` (the `workspaceMount`), not a bind of the project.
`init` and `upgrade` take `<project>` from the project name and write it into `devcontainer.json`, so `./adw.sh`,
VS Code and JetBrains IDEs share the volume; `${devcontainerId}` would give a JetBrains IDE one of its own. A second
checkout of the project, or another project of the same name, shares it too, unless its `devcontainer.json` names
others. The host's `.git`
is mounted read-only at `/var/lib/adw/host.git` and `.adw/outbox` at `/var/lib/adw/outbox.git`. The toolstack
Feature's `onCreateCommand` (`adw-seed-workspace`) clones `/workspace` from the host's committed state (its current
branch), sets the container remote `host` (fetch: host `.git`, push: the outbox) and copies the host's other remotes.
Uncommitted changes and git-ignored files are not carried in. `git push host <branch>` in the container fills the
outbox; `git fetch adw` on the host (remote `adw` = absolute path of `.adw/outbox`, added by `init`, `upgrade` and
the launchers) picks it up. The launchers refuse a project root without `.git`; a host checkout that is itself a
git worktree is unsupported. `rebuild` keeps the volume, and so does moving the project folder; deleting
it loses unpushed work. The Dev Container CLI maps the container user's UID/GID to the host's on Linux. Paths with
spaces work. No unrelated host path is mounted automatically.

Without the launchers, any Dev Container client works on the project: `devcontainer up --workspace-folder .`
(then `devcontainer exec`), or VS Code. The state volume `adw-state-<project>` keeps the logins;
another project gets another one. A JetBrains IDE runs a container of its own on the same volumes. Only the
Docker data of docker-in-docker is per container (see below).

## Working on this repo in a container

This repository is the **generator**, not a consuming project. It dogfoods its own container: the
project-owned `.devcontainer/devcontainer.json` composes the tool stack Features (the Claude Code / Codex /
OpenCode harnesses, the managed Serena, Playwright and Context7 MCP servers, Superpowers and the GitHub CLI) with
a workspace volume, and `adw.sh` / `adw.ps1` start it. It has no ticketing backend and no
generated `adw` skill.

From the repository root (PowerShell: `.\adw.ps1` with the same arguments):

```bash
./adw.sh gh auth login   # one-time
./adw.sh claude --dangerously-skip-permissions
./adw.sh codex --yolo
./adw.sh opencode
./adw.sh                 # bash
```

The state volume keeps the one-time `gh auth login` and each agent's own `login` across restarts and
rebuilds. `npm test` (`node --test`) runs inside `bash` just as it does on the host.

## Authentication and persistence

The `toolstack` Feature keeps the harness logins and settings in the named volume
`adw-state-<project>` at `/var/lib/adw/state`; the home directory links into it
(`~/.claude`, `~/.claude.json`, `~/.codex`, `~/.config/opencode`, `~/.local/share/opencode`, `~/.vibe`, `~/.azure`,
`~/.config/gh`, `~/.config/tea`). It persists across restarts, rebuilds and image updates, and every
project gets its own. `docker volume rm adw-state-<project>` deletes
it and therefore the saved credentials and sessions.

Codex uses file-based credential storage under `/home/dev/.codex`. Complete its
one-time ChatGPT device login in a host browser. The account must permit device
authentication. Project definitions contain agent instructions, not user credentials.
Claude authentication/config lives in `.claude` and `.claude.json`; use its interactive
login inside the runtime. OpenCode uses `.config/opencode` for configuration and
`.local/share/opencode` for data; use `opencode auth login`. OpenCode 2 keeps logins in
`opencode.db`. Mistral Vibe keeps its login and settings in `.vibe`; run `vibe --setup` (API key or browser sign-in).
The Feature sets Vibe's telemetry and update checks off; the Mistral connectors of your account stay at Vibe's default.
The state volume also persists Azure CLI state (`.azure`). Project Serena metadata remains under
`/workspace/.serena`.

### Azure DevOps

For `ticketing.backend: azure-devops`, `adw-configure` reads
`ticketing.azureDevOps.organization` from `.adw/project.json`. It registers the installed
v2 MCP binary with:

```text
mcp-server-azuredevops <organization> -d core work work-items --authentication azcli
```

ADO's browser-based interactive MCP login does not support this headless runtime.
Instead, authenticate Azure CLI interactively with device code. From either host
shell (`.\adw.ps1` in PowerShell; append `--tenant <tenant-id>` when needed):

```text
./adw.sh az login --use-device-code --allow-no-subscriptions --output none
./adw.sh az account show --query tenantId --output tsv
```

`AZURE_TENANT_ID` is an optional runtime input for tenant selection. No PAT or
manually copied bearer token is the default. Azure CLI refreshes its own saved
credentials; re-run device login when policy, expiry or revoked access requires it.
The MCP does not create a separate persistent interactive OAuth session in this
mode. The `azure-cli` Feature (added for ADO projects) installs it.

The same Azure CLI login serves the pinned `azure-devops` CLI extension (`az devops`,
`az boards`, `az repos`, `az pipelines`). It is installed under
`AZURE_EXTENSION_DIR` (`/opt/azure-cli/extensions`), not in the state volume, so rebuilds
replace it. Set a default organization with
`az devops configure --defaults organization=https://dev.azure.com/<org>`.
Azure CLI telemetry is off in every image (`AZURE_CORE_COLLECT_TELEMETRY=false`).

ADO API login and Git remote authentication are separate. For GitHub, `gh auth login`
followed by `gh auth setup-git` stores credentials in this project's state volume.
For other remotes configure a project-scoped Git credential helper or a dedicated
SSH key inside that home, according to the remote's instructions. Verify the actual
remote with `git ls-remote origin` before a full development cycle; do not mount a
host-wide credential store. Azure CLI authentication alone does not configure Git.

### Gitea

For `ticketing.backend: gitea`, the `adw` skill uses the pinned `tea` CLI. Log in once with
the login name from `.adw/project.json` (`ticketing.gitea.login`) and an access token:

```text
./adw.sh tea login add --name <login> --url https://<gitea-host> --token <token>
```

The login lives in the state volume (`~/.config/tea`) and survives restarts and rebuilds.
Add `--git-credentials` to also register `tea` as the Git credential helper for that host.

## Configuration and diagnostics

Run `codex`, `claude`, `opencode` and `vibe` as installed. On every start `adw-configure` (the `toolstack`
Feature) registers the managed MCP servers and plugins into each harness's own configuration in the
state volume (Vibe: `~/.vibe/config.toml`, started through `adw-mcp-env` so no secret lands in it; superpowers as `~/.vibe/plugins/superpowers`; `/workspace` trusted); Claude Code loads the project's `.mcp.json` natively, with its usual approval prompt.
Host-side generated `npx` definitions stay portable and unchanged. Custom servers such as `dxdocs` remain available.

```text
./adw.sh codex mcp list
./adw.sh opencode debug config
```

Configuration parse errors abort startup with a diagnostic. Shell and login commands
remain usable before authentication. Playwright runs headless with an isolated
Chromium profile. Local MCP process startup and browser launch are checked without
network; authenticated API operations and project dependency downloads need network.

Superpowers is pinned in `/opt/superpowers` and registered with the supported
mechanism for each harness. Generated project agents and skills coexist with its
skills. Live model use, subagent MCP inheritance and account logins require the
separate acceptance session described below.

## Filesystem and process boundary

The only host filesystem binds are the project's `.git` (read-only) and `.adw/outbox` (writable by the agents).
Logins, caches and project-defined data volumes are additional container
state. The default `runArgs` use an init process, 1 GiB browser shared memory, dropped capabilities
and `no-new-privileges`, and no host Docker socket, privileged mode or host networking.
The opt-in [Docker daemon](#docker-inside-the-container-opt-in) keeps the host socket out
but runs a privileged daemon in the container, which does lift this boundary (and the capability
hardening). Outbound network access remains available. Credentials define remote API access;
filesystem isolation does not make Azure DevOps read-only.

The container starts as root only for the `toolstack` entrypoint, which creates missing state directories and
gives the state volume and every volume nested in `/workspace` to the runtime user `dev`; the agents and
every command run as `dev`. It does not recursively chown the project. The capability reductions retain only
what that needs (`CHOWN`, `DAC_OVERRIDE`, `FOWNER`, `SETUID`, `SETGID`), plus `KILL` so the init process
can forward signals to `dev`'s processes. Exit codes and signals propagate through the Dev Container CLI.

## Corporate TLS inspection

Behind a TLS-inspecting proxy every outbound call (the Feature downloads, harness logins, `npx`, `gh`, `az`,
`git`, package restores) fails until the container trusts the company root certificates. `init` sets this up when
you give it a certificate directory; by hand:

1. Put the company root certificates in one host directory. Accepted files (top level
   only) are `*.crt`, `*.pem`, `*.cer` and `*.cert`, as PEM or DER; a PEM bundle with
   several certificates is fine.
2. Make `.devcontainer/devcontainer.json` build from `.devcontainer/Dockerfile` (`init` writes both when you
   configure certificates; its `build.args.BASE_IMAGE` is the pinned base; to switch certificates on later,
   follow the project's `.adw/README.md` section 4).
3. Set `AGENT_CA_DIR` to that directory's absolute path in the project's `.adw/.env`. On every start
   `adw.sh`/`adw.ps1` copy the files into `.devcontainer/certs/` (removing those that are gone from the
   directory), but only while `.devcontainer/Dockerfile` copies `certs/`; otherwise they warn and copy nothing.
   A value that is not an existing absolute directory is reported and skipped. The Dockerfile splits each
   certificate into its own file, converts DER, runs `update-ca-certificates` and sets `NODE_EXTRA_CA_CERTS`,
   `SSL_CERT_FILE` and `REQUESTS_CA_BUNDLE` to the system bundle, all before the Features install.
4. Set the proxy variables in your shell or `.adw/.env` (`HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY`; both upper- and
   lowercase are passed through because Go, Node, curl/git and Python read different ones). They reach the
   build and the container by `${localEnv:...}` reference. Keep `localhost,127.0.0.1,::1` in `NO_PROXY`, or the
   agent's own E2E traffic to the app under test is routed through the corporate proxy.
5. A changed certificate changes `.devcontainer/`, so the next start recreates the container; the trust is
   part of the image.

The certificates in `.devcontainer/certs/` are git-ignored (the folder keeps a `.gitkeep`); to share one
public root certificate with your team, add it with `git add -f`.

| Variable | Value | Consumers |
| --- | --- | --- |
| `NODE_EXTRA_CA_CERTS` | `/etc/ssl/certs/ca-certificates.crt` (system bundle) | Node and Bun: Claude Code, OpenCode, `npx`-started MCP servers such as `ado` |
| `SSL_CERT_FILE` | `/etc/ssl/certs/ca-certificates.crt` | OpenSSL-based clients, `gh` (Go), `uv` |
| `REQUESTS_CA_BUNDLE` | `/etc/ssl/certs/ca-certificates.crt` | Python `requests`, e.g. Azure CLI |

curl, git and .NET (`SSL_CERT_DIR`) read the system store directly. Playwright's Chromium uses its own NSS
database and does not see the company roots yet.

## Separating host and container dependencies

Everything below `$HOME` is already isolated: the npm cache, uv and Azure CLI state live in the state volume,
the Playwright browsers in the image. The project itself lives in the `/workspace` volume, so `node_modules`,
`bin` and `obj` in the container never touch the host tree and need no masking volumes. The container's
checkout is a clone: files reach the host only through `git push host` and `git fetch adw`.

**.NET needs no configuration.** The `dotnet-stack` Feature sets `ArtifactsPath=/var/cache/adw/dotnet/artifacts`
and `NUGET_PACKAGES=/var/cache/adw/dotnet/nuget/packages`, both in the named volume `adw-dotnet-<project>`;
MSBuild takes them as global properties, so every build in the container writes there and the project tree stays
untouched: no `bin`, no `obj`, and the host's `obj/project.assets.json` is never read. That includes Serena's C#
language server, which inherits both variables. Output is namespaced per project:
`artifacts/bin/<project>/<configuration>/` for build output, `artifacts/obj/<project>/` (no configuration
segment: restore output such as `project.assets.json` lands directly under the project) for intermediate
output. Three caveats: a `Directory.Build.props` that sets `ArtifactsPath` or `BaseOutputPath` itself wins over
the environment; scripts with hardcoded paths such as `bin/Debug/net10.0/App.dll` break in the container; and
non-SDK projects are not covered.

**Serena's C# support works offline, but only on a restored project.** The `dotnet-stack` Feature ships the
Roslyn language server Serena expects (the version follows the pinned Serena revision), so the first C# call
neither downloads anything nor needs a proxy. Serena does not restore your project: run `dotnet restore`
inside the container (once per volume, again when dependencies change) with your package sources reachable,
after which C# semantics also work offline. A host-side restore does not count; its `obj` assets are ignored
(see above). The first Serena call of a session waits until Roslyn has loaded the solution, which takes over a
minute for a large one; later calls are fast.

**Node needs nothing.** The first start needs an `npm ci` (or your project's equivalent) inside the container, as
the clone carries no installed dependencies. Projects not yet upgraded keep their `adw-nm-*` masks working: the
runtime discovers any volume nested below `/workspace` through `/proc/self/mountinfo` and gives it to the runtime
user, without a recursive chown of the project.

`.devcontainer/devcontainer.json` is yours to edit: add Features, publish ports on the host (`appPort`, which
the devcontainer CLI behind `./adw.sh` publishes; `forwardPorts` only reaches VS Code), pass
credentials through `containerEnv` (`${localEnv:NAME}`, never the value). Keep the `/workspace` volume, the git mounts, the
`dev` user and the adw Features: the runtime depends on them. The `runArgs` capability and `security-opt`
settings are what let the entrypoint drop privileges, so extend the file rather than trimming it (docker-in-docker
is the exception, see below).

## Consuming-project E2E integration

Backing services, healthchecks, seeded datasets, application environment, ports and
Linux dependency volumes belong to the consuming project. The project owns the service
lifecycle (its own Compose file on the host, or the docker-in-docker Feature); the agent starts its backend/frontend processes, waits for
readiness and drives them through Playwright at container-local URLs. Document those
commands in that project's `AGENTS.md`. Host browser access requires explicit port
publication (`appPort` in `devcontainer.json`; `forwardPorts` works only in VS Code) and suitable listen addresses.

### HTTPS on localhost (.NET)

On every start the `dotnet-stack` Feature runs a startup hook as `dev` that executes
`dotnet dev-certs https --trust` unless the development certificate is already
trusted. Kestrel then serves `https://localhost` with that certificate, and
Playwright's Chromium (NSS database `~/.pki/nssdb`) as well as OpenSSL clients such
as curl and `HttpClient` (via `SSL_CERT_DIR`) accept it without certificate errors.
Certificate, private key and trust live in the state volume, one per project folder, and are
never part of the published image. The first start in a new volume takes a few seconds longer. Node.js clients use their bundled CA list and do
not see this trust; browsers on the host do not trust the container's certificate.
Company root certificates are a separate mechanism and *are* visible to Node through
`NODE_EXTRA_CA_CERTS` — see [Corporate TLS inspection](#corporate-tls-inspection).

The default topology has no Docker daemon. For image builds, Compose-based workloads
and Testcontainers, add the opt-in daemon described next.

## Docker inside the container (opt-in)

The container has the Docker CLI with the `buildx` and `compose` plugins, but no daemon. The
[`docker-in-docker` Feature](../features/src/docker-in-docker/README.md) adds one: a pinned `dockerd` that runs
in the container itself. `init` adds the Feature when you enable the Docker daemon; add it by hand to the
`features` of `.devcontainer/devcontainer.json` (`ghcr.io/marxxxx/ai-dev-workflow/docker-in-docker:<version>`) and
remove the hardening from `runArgs` (`--cap-drop=ALL`, the `--cap-add=…` entries and
`--security-opt=no-new-privileges`), which a Docker daemon cannot run with, as `init` does; the next `./adw.sh`
recreates the container. Remove it to turn the daemon off again.

The daemon starts with the container (its entrypoint runs `dockerd` and waits up to 30 s until it answers).
Its images, build cache and nested volumes persist in a volume of this container, `adw-dind-<id>`, and survive
rebuilds. The id depends on the tool and the path of the checkout, so two containers of one project never run two daemons on
one volume. Two JetBrains IDEs on one checkout are the exception: they probably compute the same id. `docker inspect <container>`
shows the name; `docker volume rm <name>` deletes the data. The Feature works with Docker Desktop on Windows and with
Docker Engine on Linux.

**Security: this is root-equivalent.** The daemon runs in a *privileged* container, which also turns off the
capability hardening in `runArgs` (`init` omits it with the Feature). Every agent in the container can use the
daemon's socket, and so it can become root on the host (Linux) or in the Docker Desktop VM, which reaches the host
drives (Windows), for example with `docker run --privileged`. That is why it is opt-in. Use it only where that
is acceptable. Rootless dind would avoid this, but Ubuntu 23.10 and later block it by default
(`kernel.apparmor_restrict_unprivileged_userns=1`).

What works as on a host:

- **Image builds**: `docker build`, `docker buildx` and Compose `build:`.
- **Compose workloads with project binds**: the daemon runs in the same container, so `./nginx/...` in a
  Compose file inside the project, or `-v /workspace/...`, resolves to the project files. Absolute paths
  outside `/workspace`, such as `/var/wt/data`, are created *inside the container*, never on the host.
- **Published ports on `localhost`**: `docker run -p 5000:80`, Compose `ports:` and Playwright all use
  `http://localhost:5000`. To reach a port from the host, publish it with `appPort` in `devcontainer.json`.
- **Testcontainers**: the Feature sets `TESTCONTAINERS_HOST_OVERRIDE=localhost`; the daemon uses the default
  `/var/run/docker.sock`, so no other project configuration is needed.

Limits:

- Files that nested containers write into the project are owned by the uid those containers run as, often
  root. The agent can still delete them from directories it owns.
- Proxy: on every start the Feature writes the container's `HTTP(S)_PROXY`/`NO_PROXY` variables to
  `proxies.default` in `~/.docker/config.json`, which the Docker CLI injects into builds and containers.
  Service names that nested containers call over HTTP must then be in `NO_PROXY`.
- Behind TLS inspection the daemon uses the container's trust store (the certificates Dockerfile above).
  Trust inside the `RUN` steps of the project's own Dockerfiles stays the project's responsibility.

## Tool inventory, updates and verification

`tools/inventory.json` is the single source for every pin: base image digest and its
Node version, all Node CLIs and MCP servers (they live in the Features), the PyPI harness `mistral-vibe` (`harnessPyPackages`; only Vibe's version is pinned here, Vibe pins its Python dependencies exactly itself), uv, `tea`, Azure CLI and its `azure-devops`
extension, the Docker CLI packages, Serena/Superpowers
revisions, the .NET SDK and `dotnet-ef`, and — outside the image — the `skills` CLI version and the
commit of each third-party skill (`agentSkills`, today `show-me`) that `adw init`/`upgrade` install
into consuming projects. The Feature pins and manifests (see [Derived files](#derived-files)), the
`ARG` pins of `docker/base/Dockerfile` and
`agent-src/config/skills.json` are derived from it; do not edit them by hand. `verify-tools.sh` checks
the installed versions in each test image against it. OS packages still use apt repositories, so
this is a versioned tool runtime, not a claim of byte-identical rebuilds.

```text
node docker/tools/inventory.mjs outdated     # newer upstream versions, advisories, refresh status (read-only)
node docker/tools/inventory.mjs outdated --json
node docker/tools/inventory.mjs update --harnesses   # harness Features (PyPI looked up for Vibe), their e2e pins and the pins outside the image
node docker/tools/inventory.mjs update --core        # full core refresh: the other Features, plus a build
node docker/tools/inventory.mjs update               # both
node docker/tools/inventory.mjs update --only @anthropic-ai/claude-code,@openai/codex
node docker/tools/inventory.mjs sync         # re-derive after editing inventory.json by hand
node docker/tools/inventory.mjs check        # drift gate (CI and build.mjs)
```

`updatePolicy` in the inventory bounds automatic updates:

- `npmMajorHolds`: `@azure-devops/mcp` stays on v2 (launcher arguments and
  `ADO_MCP_TOOLS` target v2). `typescript-serena` stays on TypeScript 5 because
  Serena's language server needs `lib/tsserver.js`, which native TypeScript 7 no
  longer ships. It must also be the version Serena pins tsserver to for untrusted
  projects (`DEFAULT_TYPESCRIPT_VERSION` in Serena's source):
  `features/src/serena/lib/serena-typescript.mjs` links it into Serena's home and fails the build on a
  mismatch.
- `npmFollowDependency`: `playwright` always equals the exact version `@playwright/mcp`
  depends on, so the installed Chromium matches the MCP.
- `dotnetChannel`: the SDK and `dotnet-ef` follow the latest patch of this channel.

Serena, Superpowers and the `agentSkills` repositories follow their default-branch HEAD (the
`skills` CLI follows npm `latest`); the base image keeps
its tag and refreshes the digest. Raise a hold or channel deliberately by editing the policy.

Harness CLI pins (and the pins outside the image) update with every pass. The core pins,
everything else in the image, are refreshed together every 7 days
(`updatePolicy.coreRefreshIntervalDays`), earlier for a security advisory or when needed.
`outdated` flags npm advisories of severity high or above in the lockfiles of the non-harness Features and Node
security releases, and prints `Core refresh: due` or `not due`. With `--json` it exits 0 when
nothing is due, 3 when a core refresh is due, 1 when a check failed and 2 on a usage error.
`update --core` also records the refresh date, which rebuilds the system packages, and
records advisories that are still open afterwards; those need a decision issue. `update --only`
changes just the named pins and records no date.

Update workflow:

1. `node docker/tools/inventory.mjs update --harnesses`, or plain `update` (both groups) when a core refresh is due, then read the upstream release notes for
   the printed changes. Watch for changed agent CLI flags and config formats
   (the harness Features' `install.sh` and `docker/tests/devcontainer-smoke.mjs`) and compare the ADO MCP tool list
   with `ADO_MCP_TOOLS` and the ticketing include.
2. `npm ci --prefix docker/tools/build --ignore-scripts`, then `node docker/build.mjs`. The refresh date
   rebuilds the system packages, including unpinned ones such as `gh`; add `--no-cache` to force a
   full rebuild of the base.
3. `npm test`, `bash docker/verify-runtime.sh`, `node docker/scan.mjs` (needs Trivy; CI runs it anyway), then the live acceptance below.
4. Commit `tools/inventory.json` together with the derived files.

The local images are test images for this repository only; a consuming project builds its container from the
published base image and Features on GHCR. Do not add these dependencies to the zero-dependency generator or run the
generator in the image.

Linux CI builds the test images and performs credential-free checks (`verify-runtime.sh`): the
docker unit tests, the Feature tests (`npm run test:features`), `verify-tools.sh` in each test image
(local executables, pinned versions, MCP and browser startup, with the network disabled), a
`devcontainer up`/`exec` smoke on a fixture project (`docker/tests/devcontainer-smoke.mjs`: MCP server
lists, Superpowers, logins kept in the state volume, a second start that changes no configuration,
the seeded workspace volume, the read-only host `.git` and the outbox push), two containers of one project side by side,
each with its own Docker (`docker/tests/dind-two-containers.mjs`), and the Serena C# check. In the .NET image curl and Chromium must load
`https://localhost` with the trusted development certificate, and Serena must resolve cross-project
C# references on an offline-restored fixture (`docker/tests/semantic-csharp.mjs`) in a fresh and then a reused
home volume. The suites use disposable fixture projects and remove only their own volumes.

Live acceptance is recorded separately: complete Codex and Azure CLI device logins,
recreate the container and verify retained authentication; start a real Codex
`--yolo` session, discover the `adw` skill and the superpowers skills, dispatch a subagent
on a harmless read-only fixture task, use Serena and Playwright, and perform an ADO
read from the primary agent and a subagent. Check Git
remote access separately. Record actual results; an unperformed or blocked login,
model call or application E2E run is not a passing automated check. `verify-runtime.sh`
needs network access. The Docker-in-Docker Feature has its own tests under `features/test/docker-in-docker/`.
