# toolstack

Mandatory entry Feature of the ADW Dev Container Features: installing it alone gives a plain toolstack (no harness).
The harness and MCP Features install after it.

Installs:

- `/usr/local/share/adw/`: `entrypoint.sh`, `bin/adw-configure` (runs on every start), `lib/`, `features.d/`,
  `startup.d/` (hooks, run in name order by `adw-configure`), `harness/`, `pins/<id>.env`, `remote-user`, `owned-mounts`,
  `state-dirs`.
- `/opt/agent-tools/toolstack/`: `ccusage` and the parsers `adw-configure` needs, linked into
  `/opt/agent-tools/node_modules/.bin` (on `PATH`).

`adw-configure` registers the MCP servers and plugins into `$CLAUDE_CONFIG_DIR` and `$CODEX_HOME` when they are set,
else into `~/.claude.json`, `~/.claude/` and `~/.codex/`. For a harness started with another config dir,
`CLAUDE_CONFIG_DIR=<dir> adw-configure --register-only` (or `CODEX_HOME=<dir>`) registers there too, without the startup
hooks.

State volume `adw-state-${devcontainerId}` at `/var/lib/adw/state` keeps the harness logins and settings across
rebuilds. The home directory links into it (`~/.claude`, `~/.claude.json`, `~/.codex`, `~/.config/opencode`,
`~/.local/share/opencode`, `~/.azure`, `~/.config/gh`, `~/.config/tea`).

The root entrypoint creates every directory listed in `state-dirs` (relative to `/var/lib/adw/state`) that the state
volume lacks, so a Feature added to a project with an existing volume finds its directories. It keeps the state tree,
every path in `owned-mounts` and every volume nested in `/workspace` (override with `ADW_WORKSPACE`) owned by the
remote user, then runs its arguments.
It needs a Debian or Ubuntu base image with Node 24 or newer. On a base without Node, add
`ghcr.io/devcontainers/features/node` with `"version": "24"`: every Feature of the collection that needs Node
installs after it.
