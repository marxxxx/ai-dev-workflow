# Agent dev container

Coding agents (Claude Code, Codex, OpenCode, Mistral Vibe) with the ai-dev-workflow tool stack, running in a
Dev Container that sees only this project. Written by `adw` (`init`, or `upgrade` from the old compose
setup) and project-owned from then on: this file and `.devcontainer/` are yours to edit; `adw.sh`,
`adw.ps1` and `.adw/launch.mjs` are generated, do not edit them. Requires Docker (Docker Desktop on
Windows/macOS) and Node.js 24 or later on the host.

## 1. Start

```sh
./adw.sh                 # shell in the container (starts it first when needed)
./adw.sh <command> ...   # run one command, e.g. ./adw.sh git status
./adw.sh rebuild         # update to the newest versions, recreate if something moved
./adw.sh rebuild --force # recreate anyway
./adw.sh refresh         # only move the pins to the newest versions (--dry-run shows them)
```

Each call starts the container when it is not running (`devcontainer up`) and then runs the command in it.
The first start builds the container from `.devcontainer/devcontainer.json`, which can take a
few minutes; later starts reuse it. When a file under `.devcontainer/` changed since the last start
(your edit, new certificates, or pins that `upgrade` moved), the next call recreates the container.
The launcher needs Node.js 24 or later on the host and fetches the pinned Dev Container CLI with `npx`
on first use. Logins and caches live in Docker volumes of this project and survive restarts and rebuilds.

`rebuild` moves the adw Features, the base image and the harness CLIs to their newest versions and recreates the
container when something moved; commit `.devcontainer/devcontainer.json` and `devcontainer-lock.json` so your team
follows. To keep fixed versions, set `"container": { "updates": "pinned" }` in `.adw/project.json`; versions then
move only with `npx @strobl_dev/adw@<version> upgrade`, Dependabot (`devcontainers` ecosystem) or Renovate.

PowerShell: `.\adw.ps1` instead of `./adw.sh`. If scripts are blocked, run
`powershell -ExecutionPolicy Bypass -File .\adw.ps1` once, or
`Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`. PowerShell swallows a bare `--`
and empty arguments before the script sees them: write `'--'` (e.g. `.\adw.ps1 npm test '--' --watch`),
or open a shell with `.\adw.ps1` and type the command there. If `./adw.sh` reports
*permission denied* (for example after a commit from Windows), run `chmod +x adw.sh` or
`sh adw.sh`.

VS Code: install the Dev Containers extension, open this folder and run
**Dev Containers: Reopen in Container**.

The project lives in a Docker volume at `/workspace`, not in your host folder, so edit it through
**Reopen in Container** (or the agents); the host folder is only where the code is cloned from. The
project root needs a `.git` (run `git init` and commit first), and a host checkout that is itself a git
worktree is not supported.

## Your code in the container

The first time the container is created, `/workspace` is cloned from your host's **committed** state
(the branch checked out on the host). Uncommitted changes and git-ignored files (`.env`, local
settings) are not carried in; copy those by hand. In the container, `host` is the remote for the
host:

```sh
git pull host <branch>    # bring host commits into the container
git push host <branch>    # send container work to the host
```

A push lands in `.adw/outbox`. On the host, pick it up with:

```sh
git fetch adw
```

`init`, `upgrade` and the launcher add the `adw` remote. If you only use the IDE, add it once with
`git remote add adw <absolute path to .adw/outbox>`. Never run git inside `.adw/outbox` itself.

After `generate` or `upgrade` on the host, commit the result and run `git pull host <branch>` in the
container (or run them in the container). The files the agents write (specs, plans, `show-me` views,
`file`-backend tickets) live in the container as well: open them through **Reopen in Container**, or
push them.

Removing the volume loses work you have not pushed. A moved project folder keeps its volume.
`./adw.sh rebuild` keeps the volume too.

### Several tools, checkouts and sessions

The volumes are named after the project (`adw-workspace-<name>`, `adw-state-<name>`, ...) in
`.devcontainer/devcontainer.json`, so `./adw.sh`, VS Code and JetBrains IDEs share the code, the logins and the
caches. A JetBrains IDE starts a container of its own on them. With the docker-in-docker Feature, each
container has Docker data of its own (images, databases). Do not run two JetBrains IDEs on this project at once: they
may use the same Docker volume, which can corrupt it.

A second host checkout of this project, or another project with the same name, gets the same volumes, except the one
for Docker data. Give them other names in its `devcontainer.json` if it needs its own.

For parallel sessions, use one container with several terminals and a git worktree for each session:

```sh
cd /workspace
echo '.worktrees/' >> .git/info/exclude
git worktree add .worktrees/<name> -b <branch>
```

Keep worktrees below `/workspace`, or they are lost when the container is recreated. Ports, databases and the Docker
daemon stay shared between them.

## 2. Log in your coding agent

Once per agent you use:

```sh
./adw.sh claude                       # follow the login prompts, then /exit
./adw.sh codex login --device-auth    # opens a device code for your host browser
./adw.sh opencode auth login
./adw.sh vibe --setup                 # Mistral Vibe: an API key or a browser sign-in
```

Then work with:

```sh
./adw.sh claude --dangerously-skip-permissions
./adw.sh codex --yolo
./adw.sh opencode
./adw.sh vibe
```

and ask the agent to work on a ticket with the `adw` skill.

`adw e2e` replays the `adw` skill on one of your tickets in this container and
scores the result: https://github.com/marxxxx/ai-dev-workflow/blob/main/docs/e2e-testing.md

## 3. Ticketing and Git

@@TICKETING@@

## 4. Behind a corporate proxy?

Set the proxy variables in your shell before you start the container; `devcontainer.json` passes
them through (`${localEnv:HTTPS_PROXY}` and the like) and never stores a value:

```sh
export HTTPS_PROXY=http://proxy.example:8080
export HTTP_PROXY=http://proxy.example:8080
export NO_PROXY=localhost,127.0.0.1,::1
```

Keep `localhost,127.0.0.1,::1` in `NO_PROXY`. `CONTEXT7_API_KEY` and `AZURE_TENANT_ID` reach the
container the same way.

A TLS-inspecting proxy needs its root certificates before the tools install. Set `AGENT_CA_DIR` (an
absolute directory) in `.adw/.env` or your shell. When `devcontainer.json` builds from the
certificates Dockerfile (`.devcontainer/Dockerfile`, written when certificates were configured), the
launcher copies the certificate files from there into `.devcontainer/certs/` on every start (and
removes those that are gone), and the Dockerfile adds them (`*.crt`, `*.pem`, `*.cer`, `*.cert`; PEM
bundles are fine) to the image's trust store. A value that is not an existing absolute directory is
reported and skipped; without the certificates Dockerfile the launcher warns and copies nothing. The
certificates in `.devcontainer/certs/` are git-ignored (the folder keeps a `.gitkeep`); to share one
public root certificate with your team, add it with `git add -f`. A changed certificate recreates the
container on the next start.

To switch certificates on later:

1. Save this as `.devcontainer/Dockerfile`:

   ```dockerfile
@@CERTS_DOCKERFILE@@
   ```

2. In `.devcontainer/devcontainer.json`, replace the `"image"` line with a `build` block that keeps the
   same image as `BASE_IMAGE` (`upgrade` moves that pin too):

   ```json
   "build": {
     "dockerfile": "Dockerfile",
     "args": {
       "BASE_IMAGE": "<the value of \"image\">",
       "HTTP_PROXY": "${localEnv:HTTP_PROXY}",
       "HTTPS_PROXY": "${localEnv:HTTPS_PROXY}",
       "NO_PROXY": "${localEnv:NO_PROXY}",
       "http_proxy": "${localEnv:http_proxy}",
       "https_proxy": "${localEnv:https_proxy}",
       "no_proxy": "${localEnv:no_proxy}"
     }
   },
   ```

3. Create an empty `.devcontainer/certs/.gitkeep` (the Dockerfile copies that folder) and commit it
   with the two files above.
4. Set `AGENT_CA_DIR` and run `./adw.sh`: it copies the certificates and recreates the container.

## 5. Docker inside the container (opt-in)

The container has the Docker CLI but no daemon. With the docker-in-docker Feature in
`.devcontainer/devcontainer.json`, a privileged Docker daemon runs inside the container, so the
agent can build images and run `docker compose` workloads and Testcontainers.

**This is root-equivalent:** any agent in the container can become root on the host (Linux) or in
the Docker Desktop VM, which reaches your drives (Windows). Enable it only where that is acceptable.
It also turns off the capability hardening in `runArgs`.

## 6. Customize

`.devcontainer/devcontainer.json` is yours: add Features, `mounts`, `containerEnv` or `appPort`
(the ports `./adw.sh` publishes on the host; `forwardPorts` only reaches VS Code); the next
`./adw.sh` recreates the container. Keep the `/workspace` volume, the two git mounts, the `dev` user and the
`ghcr.io/marxxxx/ai-dev-workflow/*` Features: the runtime depends on them. Run `npx @strobl_dev/adw@<version> upgrade` to
move the Feature and base image pins; nothing else in the file is touched.
Details: https://github.com/marxxxx/ai-dev-workflow/blob/main/docs/dev-container.md
