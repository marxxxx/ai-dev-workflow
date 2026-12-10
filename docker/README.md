# Coding agents in an isolated project container

Build reusable tool images in this repository and run them from a consuming project.
The complete project is mounted once at `/workspace`, including `.git`, `.agents`,
`.codex`, `.claude` and `.opencode`. Startup uses those generated definitions without
rewriting them. Run the generator on the **host** before launching the container;
the image neither installs nor invokes it.

## Build images

From the ai-dev-workflow checkout (PowerShell and POSIX use the same commands):

```text
node docker/build.mjs                              # tags <image>:<YYYY.MM.DD> and <image>:latest
node docker/build.mjs --tag 2026.09.11.2 --no-cache
node docker/build.mjs --cache-from marxx/ai-dev-workflow   # reuse a published build
```

The script first checks every pin against `tools/inventory.json`, then builds the base
and the Node and .NET variants from the one `docker/Dockerfile`. Each image carries OCI
version/revision labels (`docker inspect`). A single variant builds with plain Docker and
produces `latest` only:

```text
docker build -f docker/Dockerfile --build-arg STACK=node -t ai-dev-workflow-node docker
```

`STACK` is `generic` (the base), `node` or `dotnet`. `--cache-from <repository>` reuses the
layers of the published images; it needs a `docker-container` buildx builder
(`docker buildx create --use`).

The layers run from stable to volatile: the base and the stack tools at the bottom, the
three harness CLIs and the runtime scripts on top. A harness update therefore downloads only
those top layers.

The build context is the standalone `docker/` directory. The base includes all
three agents, local Serena, Playwright MCP and its matching Chromium, Context7,
Azure DevOps MCP v2, Azure CLI with its `azure-devops` extension, the Gitea CLI
`tea`, the Docker CLI with `buildx` and `compose` (no daemon), Superpowers and ccusage. The Node variant adds native compilation tools, a headless Java runtime (for
Java-based tooling such as `openapi-generator-cli`), package managers and TypeScript semantic tooling; the .NET variant adds an exact SDK version, the matching `dotnet-ef` tool, Serena's C#
language server, and trusts the ASP.NET Core HTTPS development certificate for `localhost`. Project dependency
installation remains the consuming project's responsibility.

### Published images (Docker Hub)

CI builds all images for every pull request and push to `main`. On `main` (push or
manual *Run workflow*) it pushes them, after `verify-runtime.sh` and the
[vulnerability scan](#vulnerability-scanning-and-image-verification) pass, into one
repository, `marxx/ai-dev-workflow` by default:

| Image | Versioned tag | Moving tag |
|---|---|---|
| base | `2026.09.11` | `latest` |
| Node | `node-2026.09.11` | `node-latest` |
| .NET | `dotnet-2026.09.11` | `dotnet-latest` |

The version is the UTC build date. A dated tag exists only for a build whose content changed;
a build identical to the current `latest` is not pushed. CI's *Run workflow* has the input
*Rebuild the images without cache* to force a fresh build.
Configure under *Settings → Secrets and variables → Actions*:

- secret `DOCKERHUB_TOKEN`: Docker Hub personal access token with *Read & Write* scope
- optional variables `DOCKERHUB_USERNAME` (default `marxx`) and `DOCKERHUB_REPOSITORY`
  (default `marxx/ai-dev-workflow`)

To publish a local build instead: `docker login`, then
`node docker/build.mjs push --tag 2026.09.11 --repository marxx/ai-dev-workflow`.
Consuming projects can use `AGENT_IMAGE=marxx/ai-dev-workflow:node-latest` without a
local build, or pin `marxx/ai-dev-workflow:node-2026.09.11`.

### Vulnerability scanning and image verification

The images run on developers' machines, so nothing is published without a scan. Maintainers: duties,
handling findings and incidents are in [the supply-chain runbook](../docs/supply-chain-security.md).

- **Gate.** After `verify-runtime.sh`, CI scans all three images with Trivy (`docker/scan.mjs`).
  It fails on CRITICAL and HIGH vulnerabilities that already have a fixed version, in Debian
  packages, npm, Python, Go binaries and .NET alike. On `main` the scan runs again before the push,
  so a vulnerable build never reaches Docker Hub. Results, unfixed ones included, show up under
  *Security → Code scanning*. Run the same gate locally after a build:
  `node docker/scan.mjs` (or `--repository marxx/ai-dev-workflow` for the published images).
- **Accepting a finding.** If a finding can't be fixed yet and doesn't affect the images, add it to
  `docker/.trivyignore.yaml` with a `statement` and an `expired_at` at most 90 days ahead. Once it
  expires, the gate fails again.
- **Nightly rescan.** `.github/workflows/image-scan.yml` rescans the published `*latest` images
  every night and checks `inventory.mjs outdated` for new npm/Node advisories. When either finds
  something, it opens one pull request with a core refresh (`update --core`). The rebuild also
  applies pending Debian security updates, and the PR goes through the same gate. If the refresh
  changes nothing, it opens or updates the issue *Unresolved image vulnerabilities* instead. It needs
  a GitHub App installed on the repository with *contents*, *pull requests* and *issues* write access:
  variable `SECURITY_APP_CLIENT_ID`, secret `SECURITY_APP_PRIVATE_KEY`.
- **Pinned pipeline.** Every action in `.github/workflows` is pinned to a commit SHA (enforced by
  the zizmor *Workflow lint* job). Dependabot proposes new pins after a 7-day cooldown, for Actions
  only. Everything else stays with `tools/inventory.json`.

Every pushed image gets a signed SLSA build provenance and a CycloneDX SBOM attestation, made with
GitHub artifact attestations (Sigstore). To verify an image before you use it:

```text
gh attestation verify oci://docker.io/marxx/ai-dev-workflow:node-latest -R marxxxx/ai-dev-workflow
```

The check passes only for an image this repository's CI built from a commit. To stay on an image
you verified, pin its dated tag with `AGENT_IMAGE`.

## Features and base image

The tools are also packaged as Dev Container Features, built from this repository and published to
GHCR next to a base image. Consuming projects and the existing images are unaffected; the Dockerfile
and compose files described elsewhere on this page stay as they are.

- `features/src/<id>/` holds the 14 Features (`toolstack`, `node-stack`, `dotnet-stack`,
  `claude-code`, `codex`, `opencode`, `superpowers`, `serena`, `playwright`, `context7`,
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

`.github/workflows/features.yml` tests every pull request. On a push to `main` (for now also the
integration branch `feat/143-devcontainer-features`) it scans the base image and `features/src`, then
publishes the base image (only when it changed: it builds with the published base as cache) and every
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
| `.adw/compose.yml` | The service, preset with the matching published image and a stable Compose project name (`name: <project>-ai`) |
| `.adw/compose.certs.yml` | Company root-certificate overlay, added automatically when `AGENT_CA_DIR` is set |
| `adw.sh`, `adw.ps1` | The single launch command for POSIX shells and PowerShell |
| `.adw/README.md` | Start, agent logins, the login for the project's ticketing backend, proxy setup |

It also git-ignores `.adw/.env` and pins `adw.sh` to LF in `.gitattributes`, then prints the
exact next steps. Two opt-in questions (both default to no) write settings into `.adw/.env`,
never overriding a key already set there: the Docker overlay sets `AGENT_DIND=1` after printing
its isolation warning, and company certificates set `AGENT_CA_DIR` to the directory you name — or
leave it empty, with a hint, when you answer blank. The files belong to the project from then on;
`generate` never touches them. A project that already has `.adw/project.json` gets them by running
`init` again and declining the overwrite. Non-interactively: `init --answers <file>` with
`"container": { "enabled": "y", "stack": "node", "dind": "y", "certs": "y", "caDir": "/abs/certs" }`
(`dind`, `certs` and `caDir` optional).

Run the project's host-side generation first, then from the project root:

```text
./adw.sh                                         # bash in the container
./adw.sh codex login --device-auth               # one-time logins …
./adw.sh claude --dangerously-skip-permissions   # … then work
```

PowerShell uses `.\adw.ps1` with the same arguments. The launchers resolve the project root
from their own location, export it as `PROJECT_ROOT`, set `HOST_UID`/`HOST_GID` from `id` on
POSIX hosts, load the optional git-ignored `.adw/.env` (per-machine settings such as
`AGENT_IMAGE`, `AGENT_CA_DIR`, proxy variables; never overriding the environment) and run
`docker compose … run --rm ai-dev-workflow <args>`. Arguments pass through unchanged and no
flags are added; in PowerShell quote a bare `--` as `'--'`, which PowerShell otherwise consumes.

No host `HOME` variable or home bind is needed. Docker Desktop uses the default
container IDs `1000:1000`; it mediates ownership for Windows bind mounts. Paths
with spaces work. External linked-worktree Git directories are unsupported: use a
standalone clone or a layout whose Git directory is entirely inside the mounted
project. No unrelated host path is mounted automatically.

Without the launchers, run Compose with `--project-directory <project root>` (so relative paths in the file resolve at the root, as they do with the launchers) and an absolute, existing `PROJECT_ROOT` (relative
workspace paths are rejected at startup); the `name:` in the file keeps the Compose
project, and with it the `agent-home` volume, stable.

## Working on this repo in a container

This repository is the **generator**, not a consuming project — it has no `.adw/project.json`
and no generated `.claude/.codex/.opencode` definitions. To work on it inside the agent image,
use the repo-root `compose.ai-dev.yml`, which sets `AGENT_TOOLSTACK_ONLY=1`. That mode wires
**only the tool stack** — the Claude Code / Codex / OpenCode harnesses, the managed Serena,
Playwright and Context7 MCP servers, Superpowers, and the GitHub CLI — and skips all
project-specific state (no `.adw/project.json` read, no `ado` server, no generated `agent-dev`
skill).

The default image is the published base `marxx/ai-dev-workflow:latest`; no local build is
needed. Override `AGENT_IMAGE` to use a locally built or pinned tag.

POSIX, from the repository root:

```bash
export PROJECT_ROOT="$(pwd)" HOST_UID="$(id -u)" HOST_GID="$(id -g)"
docker compose -f compose.ai-dev.yml run --rm ai-dev-workflow gh auth login   # one-time
docker compose -f compose.ai-dev.yml run --rm ai-dev-workflow claude --dangerously-skip-permissions
docker compose -f compose.ai-dev.yml run --rm ai-dev-workflow codex --yolo
docker compose -f compose.ai-dev.yml run --rm ai-dev-workflow opencode
docker compose -f compose.ai-dev.yml run --rm ai-dev-workflow bash
```

PowerShell:

```powershell
$env:PROJECT_ROOT = (Get-Location).Path
docker compose -f compose.ai-dev.yml run --rm ai-dev-workflow gh auth login   # one-time
docker compose -f compose.ai-dev.yml run --rm ai-dev-workflow claude --dangerously-skip-permissions
```

The `agent-home` volume persists `/home/dev`, so the one-time `gh auth login` and each agent's
own `login` survive across `run --rm` invocations. `npm test` (`node --test`) runs inside `bash`
just as it does on the host.

## Authentication and persistence

The Compose project owns an `agent-home` named volume at `/home/dev`. It persists
across `run --rm` and image updates; another Compose project name gets another home.
The generated `name:` keeps it stable; `docker volume rm <project>-ai_agent-home` deletes it and
therefore deletes saved credentials and sessions.

Codex uses file-based credential storage under `/home/dev/.codex`. Complete its
one-time ChatGPT device login in a host browser. The account must permit device
authentication. Project definitions contain agent instructions, not user credentials.
Claude authentication/config lives in `.claude` and `.claude.json`; use its interactive
login inside the runtime. OpenCode uses `.config/opencode` for configuration and
`.local/share/opencode` for data; use `opencode auth login`. OpenCode 2 keeps logins in
`opencode.db`.
The volume also persists Azure CLI state (`.azure`), caches and global Serena state.
Project Serena metadata remains under `/workspace/.serena`.

### Azure DevOps

For `ticketing.backend: azure-devops`, the launcher reads
`ticketing.azureDevOps.organization` from `.adw/project.json`. It starts the installed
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
mode. ADO is installed in every image and activated only for ADO projects.

The same Azure CLI login serves the pinned `azure-devops` CLI extension (`az devops`,
`az boards`, `az repos`, `az pipelines`). It is installed in the image under
`AZURE_EXTENSION_DIR` (`/opt/azure-cli/extensions`), not in the home volume, so image
updates replace it. Set a default organization with
`az devops configure --defaults organization=https://dev.azure.com/<org>`.
Azure CLI telemetry is off in every image (`AZURE_CORE_COLLECT_TELEMETRY=false`).

ADO API login and Git remote authentication are separate. For GitHub, `gh auth login`
followed by `gh auth setup-git` stores credentials in this project's runtime home.
For other remotes configure a project-scoped Git credential helper or a dedicated
SSH key inside that home, according to the remote's instructions. Verify the actual
remote with `git ls-remote origin` before a full development cycle; do not mount a
host-wide credential store. Azure CLI authentication alone does not configure Git.

### Gitea

For `ticketing.backend: gitea`, `agent-dev` uses the pinned `tea` CLI. Log in once with
the login name from `.adw/project.json` (`ticketing.gitea.login`) and an access token:

```text
./adw.sh tea login add --name <login> --url https://<gitea-host> --token <token>
```

The login lives in the `agent-home` volume (`~/.config/tea`) and survives `run --rm`.
Add `--git-credentials` to also register `tea` as the Git credential helper for that host.

## Configuration and diagnostics

Use the launcher commands `codex`, `claude` and `opencode` on PATH. They forward
argument vectors directly to the installed binaries and apply container-specific
MCP execution settings. Codex receives CLI overrides above project configuration;
Claude receives an effective MCP file including custom project servers; OpenCode
receives inline runtime overrides in OpenCode 2's native shape (`mcp.servers`, `plugins`;
`opencode debug config` lists them as one of its config sources). Host-side generated `npx` definitions remain
portable and unchanged. Custom servers such as `dxdocs` remain available.

```text
./adw.sh verify-agent-config.sh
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

The only host filesystem bind is the selected project, writable by the agents.
Runtime home, caches and project-defined data volumes are additional container
state. The default uses a private Compose bridge network, an init process, 1 GiB
browser shared memory and no host Docker socket, privileged mode or host networking.
The opt-in [Docker daemon](#docker-inside-the-container-opt-in) keeps the host socket out,
binds only the project and adds a privileged sidecar, which does lift this boundary.
Outbound network access remains available. Credentials define remote API access;
filesystem isolation does not make Azure DevOps read-only.

Startup briefly runs as root to map nonzero numeric `HOST_UID`/`HOST_GID` and initialize
the home volume, then executes configuration and the chosen command as `dev`.
Reusing a home with different IDs repairs its ownership. It does not recursively
chown the project. Capability reductions retain only the setup capabilities needed
for remapping and privilege drop, plus `KILL` so the root init process can forward signals to
`dev`'s processes; commands run non-root. Exit codes and signals
propagate through the entrypoint and Compose init process.

## Corporate TLS inspection

Behind a TLS-inspecting proxy every outbound call (harness logins, `npx`, `gh`, `az`,
`git`, package restores) fails until the container trusts the company root certificates.
No per-company image build is needed: the published images install certificates from a
read-only mount at startup.

1. Put the company root certificates in one host directory. Accepted files (top level
   only) are `*.crt`, `*.pem`, `*.cer` and `*.cert`, as PEM or DER; a PEM bundle with
   several certificates is fine. Other files are skipped with a warning.
2. Set `AGENT_CA_DIR` to that directory's absolute path in the project's `.adw/.env`.
3. Set the proxy variables there too (`HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY`; both upper- and
   lowercase are passed through because Go, Node, curl/git and Python read different ones).
   Keep `localhost,127.0.0.1,::1` in `NO_PROXY`, or the agent's own E2E traffic to the app
   under test is routed through the corporate proxy.
4. Start as usual. `adw.sh`/`adw.ps1` add `compose.certs.yml` as a second `-f`
   whenever `AGENT_CA_DIR` is set.

Without the launchers, pass the overlay yourself:

```text
docker compose --project-directory . -f .adw/compose.yml -f .adw/compose.certs.yml run --rm ai-dev-workflow claude
```

The overlay ([`agent-src/container/compose.certs.yml`](../agent-src/container/compose.certs.yml))
applies unchanged to the repo-root self-dev `compose.ai-dev.yml`. With `AGENT_DIND=1` the launchers
also add the Docker daemon's [certs companion](#docker-inside-the-container-opt-in).

On every start the entrypoint, still as root, splits each certificate into its own file
under `/usr/local/share/ca-certificates/agent-extra/` (DER is converted), runs
`update-ca-certificates` and prints `agent runtime: trusted N company root certificate(s)`.
The commands then run with:

| Variable | Value | Consumers |
| --- | --- | --- |
| `NODE_EXTRA_CA_CERTS` | `/etc/ssl/agent-extra-ca.pem` (company roots only) | Node and Bun: Claude Code, OpenCode, `npx`-started MCP servers such as `ado` |
| `SSL_CERT_FILE` | `/etc/ssl/certs/ca-certificates.crt` (full system bundle) | OpenSSL-based clients, `gh` (Go), `uv` |
| `REQUESTS_CA_BUNDLE` | `/etc/ssl/certs/ca-certificates.crt` | Python `requests`, e.g. Azure CLI |

curl, git and .NET (`SSL_CERT_DIR`) read the system store directly. Certificates are
re-installed from the mount on every start and never baked into an image; removing a
file from the directory removes its trust on the next start. The mount target is
read-only and outside `/workspace` and `/home/dev`, so an agent cannot plant a root CA
for the next start to install. Without the overlay none of this runs and none of the
variables is set. `docker exec` into a running container does not pass through the
entrypoint, so such shells lack these variables; the system OpenSSL store is still
correct there.

Playwright's Chromium uses its own NSS database and does not see the company roots yet.

## Separating host and container dependencies

Everything below `$HOME` is already isolated: the NuGet package cache, the npm cache, uv
and Azure CLI state live in the `agent-home` volume, the Playwright browsers in the image.
What the bind mount shares are the artifacts that sit *inside* the project tree, and it
shares them both ways: a `node_modules` full of `win32` binaries breaks builds in the
container, and the container overwrites `bin`/`obj` with Linux paths and RIDs, which then
breaks the build on the host.

**.NET needs no configuration.** The .NET image sets `ArtifactsPath=/home/dev/artifacts`
and `NUGET_PACKAGES=/home/dev/.nuget/packages`; MSBuild takes both as global properties, so
every build in the container writes below the home volume and the project tree stays
untouched — no `bin`, no `obj`, and the host's `obj/project.assets.json` is never read.
That includes Serena's C# language server: agents start MCP servers with a reduced
environment, so the launcher passes both variables to Serena explicitly.
Output is namespaced per project: `artifacts/bin/<project>/<configuration>/` for build output,
`artifacts/obj/<project>/` (no configuration segment — restore output such as
`project.assets.json` lands directly under the project) for intermediate output. Three
caveats: a `Directory.Build.props` that sets `ArtifactsPath` or `BaseOutputPath` itself wins
over the environment; scripts with hardcoded paths such as `bin/Debug/net10.0/App.dll` break
in the container; and non-SDK projects are not covered.

**Serena's C# support works offline, but only on a restored project.** The .NET image ships
the Roslyn language server Serena expects (the version follows the pinned Serena revision)
and links it into Serena's home on every start, so the first C# call neither downloads
anything nor needs a proxy, also in a fresh `agent-home` volume. Serena does not restore
your project: run `dotnet restore` inside the container (once per volume, again when
dependencies change) with your package sources reachable, after which C# semantics also work
offline. A host-side restore does not count; its `obj` assets are ignored (see above).
The first Serena call of a session waits until Roslyn has loaded the solution, which takes
over a minute for a large one; later calls are fast. The launcher raises Codex's per-call
limit for Serena to 300 s (its default of 60 s would cut that first call off).

**Node needs one volume per dependency tree.** npm has no equivalent redirect, so declare a
named volume for each `node_modules` of your project. Mounted below the bind, it masks the
host directory: the host install stays intact and usable, the container gets its own Linux
tree, and on Docker Desktop it is markedly faster than going through the bind mount.
For the `node` stack, `init` already declares one for the root `node_modules`
(`deps-node-modules`); add one per nested tree.

```yaml
services:
  ai-dev-workflow:
    volumes:
      # … the existing bind on /workspace and the agent-home volume …
      - type: volume
        source: deps-apps-web
        target: /workspace/apps/web/node_modules

volumes:
  agent-home:
  deps-apps-web:
```

Use **named** volumes, not anonymous ones: anonymous volumes disappear with `run --rm`,
named ones persist per Compose project name (`-p`) like `agent-home`. Two consequences: the
volume starts out empty, so the first container start needs an `npm ci` (or your project's
equivalent) inside the container; and where the mount point does not exist on the host,
Docker creates it as an empty directory — harmless, and usually gitignored.

The runtime does the rest on its own. It discovers these mounts through
`/proc/self/mountinfo` rather than configuration — so this applies to any mount nested below
`/workspace`, not only project-declared dependency volumes, including a nested bind mount such
as a seeded dataset — and gives each one to the runtime user, so installing into a fresh volume
works without a recursive chown of the project. On every
start it also checks the project for artifacts that *no* volume masks — an unmasked
`node_modules` holding host-platform packages, or in-tree `bin`/`obj` without a redirect —
and prints what to add: the missing volume entry for the first case, the missing
`ArtifactsPath` redirect for the second. That check is advisory and never fails the start.

The generated `.adw/compose.yml` is yours to edit: add the database or other services your
development setup needs, publish ports, pass credentials through `environment`. The
`PROJECT_ROOT` bind on `/workspace` and the `agent-home` volume are what the workflow
itself depends on; the capability, `security_opt` and `HOST_UID`/`HOST_GID` settings the
template ships are what let the runtime drop privileges, so extend the file rather than
trimming it.

## Consuming-project E2E integration

Backing services, healthchecks, seeded datasets, application environment, ports and
Linux dependency volumes belong to the consuming project. Compose on the host owns
service lifecycle; the agent starts its backend/frontend processes, waits for
readiness and drives them through Playwright at container-local URLs. Document those
commands in that project's `AGENTS.md`. Host browser access requires explicit port
publication and suitable listen addresses (`run --service-ports` when applicable).

### HTTPS on localhost (.NET image)

On every start the .NET image runs a startup hook as `dev` that executes
`dotnet dev-certs https --trust` unless the development certificate is already
trusted. Kestrel then serves `https://localhost` with that certificate, and
Playwright's Chromium (NSS database `~/.pki/nssdb`) as well as OpenSSL clients such
as curl and `HttpClient` (via `SSL_CERT_DIR`) accept it without certificate errors.
Certificate, private key and trust live in the `agent-home` volume, one per Compose
project, and are never part of the published image. The first start in a new
volume takes a few seconds longer. Node.js clients use their bundled CA list and do
not see this trust; browsers on the host do not trust the container's certificate.
Company root certificates are a separate mechanism and *are* visible to Node through
`NODE_EXTRA_CA_CERTS` — see [Corporate TLS inspection](#corporate-tls-inspection).

The default topology has no Docker daemon. For image builds, Compose-based workloads
and Testcontainers, add the opt-in daemon described next.

## Docker inside the container (opt-in)

The images ship the Docker CLI with the `buildx` and `compose` plugins, but no daemon.
`init` writes [`compose.dind.yml`](../agent-src/container/compose.dind.yml) next
to `.adw/compose.yml`. It adds one: a `docker` sidecar running the pinned
`docker:<version>-dind`. Set `AGENT_DIND=1` in `.adw/.env` and `adw.sh`/`adw.ps1`
pass it as an extra `-f`. Without the launchers:

```text
docker compose --project-directory . -f .adw/compose.yml -f .adw/compose.dind.yml run --rm ai-dev-workflow claude
docker compose -p <name>-ai down   # stops the daemon (the name: in .adw/compose.yml)
```

`run` starts the daemon and waits until it is healthy. `run --rm` leaves it running, so stop
it with `down`. Its images, build cache and nested volumes persist per Compose project in the
`<name>-ai_docker-data` volume; `docker volume rm` deletes them (`down --volumes` would also
delete `agent-home`). The overlay works with Docker Desktop on Windows and with Docker Engine on
Linux, and also applies to the repo-root self-dev `compose.ai-dev.yml`.

Projects set up with an earlier `init` get the two dind files by running `init` again
(keep `.adw/project.json`, accept the container step). Existing files are left untouched, so the
older launchers do not read `AGENT_DIND`: pass the `-f` yourself or take the new launchers from
[`agent-src/container/`](../agent-src/container/).

**Security: this is root-equivalent.** The daemon runs in a *privileged, rootful* container.
Every agent in the container can use its socket, and so it can become root on the host
(Linux) or in the Docker Desktop VM, which reaches the host drives (Windows), for example
with `docker run --privileged`. That is why the overlay is opt-in. Use it only where that
is acceptable. Rootless dind would avoid this, but Ubuntu 23.10 and later block it by
default (`kernel.apparmor_restrict_unprivileged_userns=1`). The agent container itself keeps
its dropped capabilities and non-root user. It reaches the daemon only through a Unix socket
on a shared volume (`/run/dind/docker.sock`, owned by the runtime group), and there is no TCP
listener.

What works as on a host:

- **Image builds**: `docker build`, `docker buildx` and Compose `build:`. The build context is
  sent from the agent container.
- **Compose workloads with project binds**: the sidecar mounts the same project at
  `/workspace`, so `./nginx/...` in a Compose file inside the project, or `-v /workspace/...`,
  resolves to the project files. Absolute paths outside `/workspace`, such as `/var/wt/data`,
  are created *inside the sidecar*, never on the host. Windows-only paths such as
  `D:/db/...` need a project-specific override file.
- **Published ports on `localhost`**: the agent shares the sidecar's network namespace, so
  `docker run -p 5000:80`, Compose `ports:` and Playwright all use `http://localhost:5000`.
  This includes ports below 1024. To reach a port from the host, publish it on the
  `docker` service. `ports:` on `ai-dev-workflow` conflicts with the shared namespace.
- **Testcontainers**: the overlay sets `DOCKER_HOST`, `TESTCONTAINERS_HOST_OVERRIDE=localhost`
  and `TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE` (for Ryuk). No project configuration is needed.

Limits:

- Named volumes that mask project subdirectories in the agent container, such as a
  container-only `node_modules`, are not visible to the sidecar. A nested container
  bind-mounting such a path sees the host directory.
- On Linux, files that nested containers write into the project are owned by the uid those
  containers run as, often root. The agent can still delete them from directories it owns.
- Proxy: the sidecar receives the same `HTTP(S)_PROXY`/`NO_PROXY` variables for its image
  pulls. On every start the agent writes them to `proxies.default` in `~/.docker/config.json`,
  which the Docker CLI injects into builds and containers. Service names that nested
  containers call over HTTP must then be in `NO_PROXY`.
- Behind TLS inspection, the launchers also add
  [`compose.dind-certs.yml`](../agent-src/container/compose.dind-certs.yml)
  when `AGENT_CA_DIR` is set, so that the daemon trusts it. It accepts PEM files only. Trust inside the `RUN` steps of the project's own Dockerfiles stays the
  project's responsibility.

## Tool inventory, updates and verification

`tools/inventory.json` is the single source for every pin: base image digest and its
Node version, all Node CLIs and MCP servers, uv, `tea`, Azure CLI and its `azure-devops`
extension, the Docker CLI packages and the dind image of the opt-in overlay, Serena/Superpowers
revisions, the .NET SDK and `dotnet-ef`, and — outside the image — the `skills` CLI version and the
commit of each third-party skill (`agentSkills`, today `show-me`) that `adw init`/`upgrade` install
into consuming projects. `tools/package.json`, `tools/package-lock.json`, `tools/harness/*/package.json`
with their lockfiles, `tools/image-inventory.json`, the `FROM`/`ARG` pins of `Dockerfile`, the `image:` line of `agent-src/container/compose.dind.yml` and
`agent-src/config/skills.json` are derived from it; do not edit them by hand. The inventory is copied
to `/opt/agent-tools/inventory.json` and every build verifies the installed versions
against it (`tools/verify-versions.mjs`). OS packages still use apt repositories, so
this is a versioned tool runtime, not a claim of byte-identical rebuilds.

```text
node docker/tools/inventory.mjs outdated     # newer upstream versions, advisories, refresh status (read-only)
node docker/tools/inventory.mjs outdated --json
node docker/tools/inventory.mjs update --harnesses   # harness CLIs and the pins outside the image
node docker/tools/inventory.mjs update --core        # full core refresh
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
  `tools/serena-typescript.mjs` links it into Serena's home and fails the build on a
  mismatch.
- `npmFollowDependency`: `playwright` always equals the exact version `@playwright/mcp`
  depends on, so the installed Chromium matches the MCP.
- `dotnetChannel`: the SDK and `dotnet-ef` follow the latest patch of this channel.

Serena, Superpowers and the `agentSkills` repositories follow their default-branch HEAD (the
`skills` CLI follows npm `latest`); the base and dind images keep
their tags (`docker:29-dind` follows the latest 29.x) and refresh the digest. Raise a hold or channel deliberately by editing the policy.

Harness CLI pins (and the pins outside the image) update with every pass. The core pins,
everything else in the image, are refreshed together every 7 days
(`updatePolicy.coreRefreshIntervalDays`), earlier for a security advisory or when needed.
`outdated` flags npm advisories of severity high or above in the core lockfile and Node
security releases, and prints `Core refresh: due` or `not due`. With `--json` it exits 0 when
nothing is due, 3 when a core refresh is due, 1 when a check failed and 2 on a usage error.
`update --core` also records the refresh date, which rebuilds the system packages, and
records advisories that are still open afterwards; those need a decision issue. `update --only`
changes just the named pins and records no date.

Update workflow:

1. `node docker/tools/inventory.mjs update --harnesses`, or plain `update` (both groups) when a core refresh is due, then read the upstream release notes for
   the printed changes. Watch for changed agent CLI flags and config formats
   (`launch-agent.mjs`, `verify-agent-config.sh`) and compare the ADO MCP tool list
   with `ADO_MCP_TOOLS` and the ticketing include.
2. `npm ci --prefix docker/tools --ignore-scripts`, then `node docker/build.mjs`. The refresh date
   rebuilds the system packages, including unpinned ones such as `gh`; add `--no-cache` to force a
   full rebuild.
3. `npm test`, `bash docker/verify-runtime.sh`, `node docker/scan.mjs` (needs Trivy; CI runs it anyway), then the live acceptance below.
4. Commit `tools/inventory.json` together with the derived files.

Consuming projects pick up `:latest` on their next `docker compose run`; logins
survive in the `agent-home` volume. To stay on a known build, or to roll back, set
`AGENT_IMAGE` to a dated tag such as `ai-dev-workflow-node:2026.09.11` (published:
`marxx/ai-dev-workflow:node-2026.09.11`). Old tags remain
until removed with `docker image rm`. Do not add these dependencies to the
zero-dependency generator or run the generator in the image.

Linux CI builds all images and performs credential-free checks: local executables,
MCP/browser startup, configuration precedence, preserved project files, mount
boundaries, runtime ownership, persistence and startup failures. In the .NET image
curl and Chromium must load `https://localhost` with the trusted development
certificate, and Serena must resolve cross-project C# references on an offline-restored
fixture with the network disabled, in a fresh and then a reused home volume. The runtime smoke suite runs against the base and the .NET image, uses
disposable fixture projects and removes only its own Compose volumes.

Live acceptance is recorded separately: complete Codex and Azure CLI device logins,
recreate the container and verify retained authentication; start a real Codex
`--yolo` session, discover `agent-dev` and the superpowers skills, dispatch a subagent
on a harmless read-only fixture task, use Serena and Playwright, and perform an ADO
read from the primary agent and a subagent. Check Git
remote access separately. Record actual results; an unperformed or blocked login,
model call or application E2E run is not a passing automated check. `verify-runtime.sh`
covers the dind overlay (`tests/dind-smoke.mjs`: build, Compose with project binds and
`localhost` ports, Testcontainers, host boundary) on Linux. It needs network access.
