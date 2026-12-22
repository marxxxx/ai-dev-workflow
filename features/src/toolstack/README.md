# toolstack

Mandatory entry Feature of the ADW Dev Container Features: installing it alone gives a plain toolstack (no harness).
The harness and MCP Features install after it.

Installs:

- `/usr/local/share/adw/`: `entrypoint.sh`, `bin/adw-configure` (runs on every start), `bin/adw-mcp-env`, `lib/`, `features.d/`,
  `startup.d/` (hooks, run in name order by `adw-configure`), `harness/`, `pins/<id>.env`, `remote-user`, `owned-mounts`,
  `state-dirs`.
- `/opt/agent-tools/toolstack/`: `ccusage` and the parsers `adw-configure` needs, linked into
  `/opt/agent-tools/node_modules/.bin` (on `PATH`).

`adw-configure` registers the MCP servers and plugins into `$CLAUDE_CONFIG_DIR`, `$CODEX_HOME` and `$VIBE_HOME` when they
are set, else into `~/.claude.json`, `~/.claude/`, `~/.codex/` and `~/.vibe/`. For a harness started with another config
dir, `CLAUDE_CONFIG_DIR=<dir> adw-configure --register-only` (or `CODEX_HOME=<dir>`, `VIBE_HOME=<dir>`) registers there
too, without the startup hooks.
Vibe does not pass its environment to an MCP server, so adw registers Vibe's servers through `adw-mcp-env`, which
hands them the variables named in `ADW_MCP_ENV_VARS` (API keys, proxy, CA bundle) from Vibe's environment as it was
started; a variable exported later inside Vibe does not reach them.
For Vibe, adw also trusts the workspace in `trusted_folders.toml` (so Vibe loads the project's skills and `AGENTS.md`)
and links Superpowers as `plugins/superpowers`; a directory or link of your own at that path stays, with a warning.
When adw adds the workspace to `trusted_folders.toml`, it rewrites the file without its comments and layout, as Vibe does.
adw owns the MCP server names it registers while their Feature is installed: a change to what adw set in such an entry
is replaced on the next start, and removing the Feature removes the entry. A server you added yourself under the same
name stays yours (adw warns and leaves it), unless it equals adw's own, which adw then takes over. When adw changes
Codex's `config.toml`, it rewrites the file without its comments.

`adw-configure` runs as the remote user. Started as root for another remote user (a plain `docker exec` into a container
whose user is root), it refuses: files it wrote as root would lock that user out. Use `docker exec -u <user>` or
`devcontainer exec`.

State volume `adw-state-${devcontainerId}` at `/var/lib/adw/state` keeps the harness logins and settings across
rebuilds. The id differs between JetBrains IDEs and the Dev Container CLI: to share the logins between tools, mount a
fixed name on the same target, as below. The home directory links into it (`~/.claude`, `~/.claude.json`, `~/.codex`, `~/.config/opencode`,
`~/.local/share/opencode`, `~/.vibe`, `~/.azure`, `~/.config/gh`, `~/.config/tea`).

The root entrypoint creates every directory listed in `state-dirs` (relative to `/var/lib/adw/state`) that the state
volume lacks, so a Feature added to a project with an existing volume finds its directories. It keeps the state tree,
every path in `owned-mounts` and every volume nested in `/workspace` (override with `ADW_WORKSPACE`) owned by the
remote user, then runs its arguments.
It needs a Debian or Ubuntu base image with Node 24 or newer. On a base without Node, add
`ghcr.io/devcontainers/features/node` with `"version": "24"`: every Feature of the collection that needs Node
installs after it.

## Workspace volume

The workspace is `ADW_WORKSPACE`, else the git toplevel, else the working directory. adw keeps `/workspace` in a
named volume and mounts the host's `.git` read-only next to a writable bare repository, the outbox. Without adw, set
the same in `devcontainer.json`. The volume is the `workspaceMount`: without the key the project folder is bound at
`/workspace` (with its writable `.git`), and JetBrains IDEs refuse an empty one. Give the volumes fixed names, so every
tool that opens the container uses the same ones; the Dev Container CLI does not resolve `${devcontainerId}` in
`workspaceMount`:

```json
"workspaceMount": "source=adw-workspace-my-project,target=/workspace,type=volume",
"workspaceFolder": "/workspace",
"mounts": [
  "source=${localWorkspaceFolder}/.git,target=/var/lib/adw/host.git,type=bind,readonly",
  "source=${localWorkspaceFolder}/.adw/outbox,target=/var/lib/adw/outbox.git,type=bind",
  "source=adw-state-my-project,target=/var/lib/adw/state,type=volume"
]
```

`.adw/outbox` must exist on the host before the container starts (commit an empty `.adw/outbox/.gitkeep` and
git-ignore the rest of the folder). On the host, `git remote add adw "$(git rev-parse --show-toplevel)/.adw/outbox"`
adds the remote the pushes arrive in.

The Feature's `onCreateCommand` (`adw-seed-workspace`) fills the empty volume once: it clones the host repository
(same branch, same commit), names that remote `host` (fetch from `host.git`, push to the outbox), and carries over the
host's own remotes, their tracking refs and the branch upstreams, except the host's `adw` remote and remotes on host
paths the container cannot reach. It initialises the outbox when it holds no repository and runs
`git submodule update --init --recursive` when there is a `.gitmodules`. Folders of mounts below `/workspace` do not
stop it. A workspace that already holds a repository is left alone, one with other content but no `.git` is skipped,
and a failure only warns. On the host, `git fetch adw` brings the pushed branches in. Both mounts belong to the host user, so the
Feature trusts them (`safe.directory`) in the system git config: an IDE may replace `~/.gitconfig` with the host's when it
connects (VS Code does). `ADW_HOST_GIT` and `ADW_OUTBOX`
override the two paths.

To keep the project folder itself instead, mount it at `/workspace` as a bind (`"workspaceMount": "source=${localWorkspaceFolder},target=/workspace,type=bind"`,
`"workspaceFolder": "/workspace"`; nothing is seeded then), or tell the Feature where it is:

```json
"containerEnv": { "ADW_WORKSPACE": "${containerWorkspaceFolder}" }
```

With that, a volume mounted below the workspace (for example `${containerWorkspaceFolder}/node_modules`) is owned by the
remote user as well.
