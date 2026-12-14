# codex

Installs the Codex CLI (`codex`) into `/opt/agent-tools/harness/codex`, root-owned, linked into
`/opt/agent-tools/node_modules/.bin`. Writes `/usr/local/share/adw/harness/codex.json` for `adw-configure`.
Installs after the `toolstack` Feature; without it the CLI works but MCP servers and Superpowers are not registered.

| Option | Default | Meaning |
| --- | --- | --- |
| `version` | `pinned` | `pinned` runs `npm ci` from the Feature's lockfile. Any other value installs that npm version and prints a warning that the pin is bypassed. |

Updater: `codex` has no environment switch; `adw-configure` (toolstack) sets `check_for_update_on_startup = false` in its `config.toml`.
