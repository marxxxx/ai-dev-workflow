# Dev container

Coding agents are most useful when they can run commands without asking each time. The dev container makes that
reasonable: inside it the agents see your project, not your machine.

It is a standard [Dev Container](https://containers.dev), so your IDE can open it too. You need Docker and Node.js 24 or
later on the host, and the project must be a Git repository; a checkout that is itself a Git worktree is not supported.
`init` sets it up when you answer yes to *Set up the dev container?*

```mermaid
flowchart LR
  subgraph host["Your machine"]
    repo[("Your repository")]
    term["Terminal<br/>./adw.sh"]
    ide["Your IDE<br/>VS Code, IntelliJ IDEA, Rider, …"]
  end
  subgraph box["Dev container"]
    agents["Coding agents<br/>and pinned tools"]
    code[("Clone of the project")]
    agents --- code
  end
  term --> box
  ide --> box
  repo -- "committed code" --> code
  code -- "git push host" --> repo
```

## What is isolated

- **Files.** The container works on its own clone of the project. From the host it sees only the project's Git history
  (read-only) and one folder, `.adw/outbox`, through which its work comes back.
- **Logins, caches and settings** are kept in Docker volumes of this project and survive restarts and updates.
- **Processes** run as an unprivileged user, without access to the host's Docker.

**Not isolated:** the network is open, and an agent can do whatever the logins you give it allow. Adding a
[Docker daemon](#docker-inside-the-container) removes most of the protection.

## Start and log in

```bash
./adw.sh                                          # a shell in the container
./adw.sh claude --dangerously-skip-permissions    # or any other command
```

In PowerShell, use `.\adw.ps1`. The first start builds the container and takes a few minutes. It clones the committed
state of your current branch, so commit first; uncommitted and git-ignored files are not carried in.

Log in once for each coding agent you use:

| Agent | Log in | Work |
|---|---|---|
| Claude Code | `./adw.sh claude` | `./adw.sh claude --dangerously-skip-permissions` |
| Codex | `./adw.sh codex login --device-auth` | `./adw.sh codex --yolo` |
| OpenCode | `./adw.sh opencode auth login` | `./adw.sh opencode` |
| Mistral Vibe | `./adw.sh vibe --setup` | `./adw.sh vibe` |

The login for your ticketing backend is in your project's `.adw/README.md`.

## Use your IDE

Work in your favorite IDE and in the terminal on the same code, with the same logins and caches.

- **VS Code:** install the *Dev Containers* extension, open the project folder and run **Dev Containers: Reopen in
  Container**.
- **JetBrains IDEs** (IntelliJ IDEA, Rider and others): open the project's `.devcontainer/devcontainer.json` as a Dev
  Container. The IDE starts a container of its own, which can run next to the one of `./adw.sh`.
  If you publish ports with `appPort`, only one of the two can start, because a host port can be used once.

The project in the container is a clone, so edits in your host folder do not appear there. Edit through the IDE's container
window, and exchange commits as described below.

> With [Docker inside the container](#docker-inside-the-container), do not run two JetBrains IDEs on one project at the same
> time. They may use the same Docker volume, and two Docker daemons on one volume can corrupt it.

## Move code between host and container

In the container, the remote `host` is your machine:

```bash
git pull host <branch>    # get commits from the host
git push host <branch>    # send commits to the host
```

On the host, fetch what the container sent:

```bash
git fetch adw
```

Your usual remotes, such as `origin`, also work in the container once Git has credentials for them. Push before you
remove a volume: work that was not pushed is lost with it.

## Several sessions, checkouts and projects

- **Parallel sessions:** open several terminals in one container and give each session its own Git worktree below
  `/workspace`, for example `git worktree add .worktrees/<name> -b <branch>`. Run `echo '.worktrees/' >> .git/info/exclude`
  once, so Git does not list them as new files. Ports and databases are shared.
- **A second checkout** of the same project shares the code, logins and caches of the first, because their volumes are
  named after the project. To separate them, change the volume names in the `devcontainer.json` of one of them.

## Keep it up to date

```bash
./adw.sh rebuild            # move to the newest versions, recreate the container if something changed
./adw.sh rebuild --force    # recreate it in any case
./adw.sh refresh --dry-run  # only show which versions would move
```

A coding agent's new release is taken once it is two days old, and never across a major version. Commit
`.devcontainer/devcontainer.json` and `devcontainer-lock.json` afterwards: they are what gives your whole team the same
tools.

To move versions only when you decide, set `"container": { "updates": "pinned" }` in `.adw/project.json`. They then change
with [`upgrade`](updating.md), Dependabot or Renovate.

## Change what is inside

`.devcontainer/devcontainer.json` belongs to you. The container is composed of Dev Container Features, and `init` picks the
ones for your agents, stack and ticketing backend:

| Group | Features |
|---|---|
| Base, always needed | `toolstack` |
| Coding agents | `claude-code`, `codex`, `opencode`, `mistral-vibe` |
| Workflow and MCP servers | `superpowers`, `serena`, `playwright`, `context7` |
| Stack | `node-stack`, `dotnet-stack` |
| Ticketing | `github-cli`, `tea`, `azure-cli` |
| Docker | `docker-in-docker` |

A container with only Claude Code and superpowers, for example (`<v>` stands for the versions `init` writes):

```json
"features": {
  "ghcr.io/marxxxx/ai-dev-workflow/toolstack:<v>": {},
  "ghcr.io/marxxxx/ai-dev-workflow/claude-code:<v>": {},
  "ghcr.io/marxxxx/ai-dev-workflow/superpowers:<v>": {}
}
```

You can add any other Feature, mounts, environment variables, and ports to publish on the host (`appPort`). Keep the
`/workspace` volume, the two Git mounts and the `dev` user. The next `./adw.sh` recreates the container.

## Docker inside the container

By default there is no Docker daemon in the container. If the agents need to build images or run Docker Compose or
Testcontainers, `init` can add the `docker-in-docker` Feature.

Each container has its own images, containers and databases there: those of a JetBrains IDE are not the ones of `./adw.sh` and
VS Code. They survive a restart and a rebuild. After you move the project folder, Docker in the container starts empty.

**This is equivalent to root access:** an agent in the container can then become root on a Linux host, or in the Docker
Desktop virtual machine, which can reach your drives. Add it only where that is acceptable.

## Behind a corporate proxy

Set `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY` in your shell or in the git-ignored `.adw/.env`. Keep
`localhost,127.0.0.1,::1` in `NO_PROXY`.

Only `./adw.sh` reads `.adw/.env`. If you open the container from your IDE, set the variables in the environment the IDE
starts from.

If the proxy inspects TLS, the container also needs your company's root certificates. Answer yes to the certificate question
in `init` and give the folder that holds them. When the certificates change, run `./adw.sh` once before you open the container
in the IDE: it copies them into the build. To switch this on later, follow section 4 of your project's `.adw/README.md`.
