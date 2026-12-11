# Agent dev container

Coding agents (Claude Code, Codex, OpenCode) with the ai-dev-workflow tool stack, running in a
Dev Container that sees only this project. Written by `adw` (`init`, or `upgrade` from the old compose
setup) and project-owned from then on: this file and `.devcontainer/` are yours to edit; `adw.sh`,
`adw.ps1` and `.adw/launch.mjs` are generated, do not edit them. Requires Docker (Docker Desktop on
Windows/macOS) and Node on the host.

## 1. Start

```sh
./adw.sh                 # shell in the container (starts it first when needed)
./adw.sh <command> ...   # run one command, e.g. ./adw.sh git status
./adw.sh rebuild         # rebuild the container after you changed .devcontainer/
```

Each call starts the container when it is not running (`devcontainer up`) and then runs the command in it.
The first start builds the container from `.devcontainer/devcontainer.json`, which can take a
few minutes; later starts reuse it. The launcher needs `npx` (Node) on the host and fetches the pinned
Dev Container CLI with it on first use. Logins and caches live in Docker volumes of this project and
survive restarts and rebuilds.

PowerShell: `.\adw.ps1` instead of `./adw.sh`. If scripts are blocked, run
`powershell -ExecutionPolicy Bypass -File .\adw.ps1` once, or
`Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`. PowerShell swallows a bare `--`
and empty arguments before the script sees them: write `'--'` (e.g. `.\adw.ps1 npm test '--' --watch`),
or open a shell with `.\adw.ps1` and type the command there. If `./adw.sh` reports
*permission denied* (for example after a commit from Windows), run `chmod +x adw.sh` or
`sh adw.sh`.

VS Code: install the Dev Containers extension, open this folder and run
**Dev Containers: Reopen in Container**.

## 2. Log in your coding agent

Once per agent you use:

```sh
./adw.sh claude                       # follow the login prompts, then /exit
./adw.sh codex login --device-auth    # opens a device code for your host browser
./adw.sh opencode auth login
```

Then work with:

```sh
./adw.sh claude --dangerously-skip-permissions
./adw.sh codex --yolo
./adw.sh opencode
```

and ask the agent to work on a ticket with `agent-dev`.

`adw e2e` replays `agent-dev` on one of your tickets in this container (see the ai-dev-workflow README, "E2E on your project").

## 3. Ticketing and Git

Log in to GitHub once; this also lets `git push` use the same credentials:

```sh
./adw.sh gh auth login
./adw.sh gh auth setup-git
```

Check that Git can reach the remote: `./adw.sh git ls-remote origin`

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
absolute directory) in `.adw/.env` or your shell: on every start the launcher copies the certificate
files from there into `.devcontainer/certs/` (and removes those that are gone); a value that is not an
existing absolute directory is reported and skipped. With certificates configured, `.devcontainer/Dockerfile` copies the files in `.devcontainer/certs/` (`*.crt`,
`*.pem`, `*.cer`, `*.cert`; PEM bundles are fine) into the image's trust store, and
`devcontainer.json` builds from it. The certificates in `.devcontainer/certs/` are git-ignored
(the folder keeps a `.gitkeep`); to share one public root certificate with your team, add it with
`git add -f`. Rebuild with `./adw.sh rebuild` after you change it.

## 5. Docker inside the container (opt-in)

The container has the Docker CLI but no daemon. With the docker-in-docker Feature in
`.devcontainer/devcontainer.json`, a privileged Docker daemon runs inside the container, so the
agent can build images and run `docker compose` workloads and Testcontainers.

**This is root-equivalent:** any agent in the container can become root on the host (Linux) or in
the Docker Desktop VM, which reaches your drives (Windows). Enable it only where that is acceptable.
It also turns off the capability hardening in `runArgs`.

## 6. Customize

`.devcontainer/devcontainer.json` is yours: add Features, `mounts`, `containerEnv` or
`forwardPorts`, then run `./adw.sh rebuild`. Keep the `/workspace` mount, the `dev` user and the
`ghcr.io/marxxxx/ai-dev-workflow/*` Features: the runtime depends on them. Each `node_modules`
directory has its own named volume in `mounts`, so host and container installs never overwrite
each other; add one for every new package directory. Run `npx @strobl_dev/adw@<version> upgrade` to
move the Feature and base image pins; nothing else in the file is touched.
Details: https://github.com/marxxxx/ai-dev-workflow/blob/main/docker/README.md
