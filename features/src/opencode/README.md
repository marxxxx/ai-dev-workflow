# opencode

Installs the OpenCode CLI (`opencode`) into `/opt/agent-tools/harness/opencode`, root-owned, linked into
`/opt/agent-tools/node_modules/.bin`. Writes `/usr/local/share/adw/harness/opencode.json` for `adw-configure`.
Installs after the `toolstack` Feature; without it the CLI works but MCP servers and Superpowers are not registered.

| Option | Default | Meaning |
| --- | --- | --- |
| `version` | `pinned` | `pinned` runs `npm ci` from the Feature's lockfile. Any other value installs that npm version and prints a warning that the pin is bypassed. |

Updater: `OPENCODE_DISABLE_AUTOUPDATE=1` in the container environment.
