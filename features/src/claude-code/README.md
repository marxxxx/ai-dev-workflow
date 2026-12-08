# claude-code

Installs the Claude Code CLI (`claude`) into `/opt/agent-tools/harness/claude`, root-owned, linked into
`/opt/agent-tools/node_modules/.bin`. Writes `/usr/local/share/adw/harness/claude.json` for `adw-configure`.
Installs after the `toolstack` Feature; without it the CLI works but MCP servers and Superpowers are not registered.

| Option | Default | Meaning |
| --- | --- | --- |
| `version` | `pinned` | `pinned` runs `npm ci` from the Feature's lockfile. Any other value installs that npm version and prints a warning that the pin is bypassed. |

Updater: `DISABLE_UPDATES=1` in the container environment (also blocks `claude update`).
