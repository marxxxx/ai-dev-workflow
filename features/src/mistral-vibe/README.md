# mistral-vibe

Installs the Mistral Vibe CLI (`vibe`, and the ACP server `vibe-acp`) with uv into `/opt/agent-tools/harness/vibe`,
root-owned, linked into `/opt/agent-tools/node_modules/.bin`. Writes `/usr/local/share/adw/harness/vibe.json` for
`adw-configure`. Installs uv at the pinned version when it is missing. Installs after the `toolstack` Feature; without
it the CLI works but MCP servers and Superpowers are not registered.

| Option | Default | Meaning |
| --- | --- | --- |
| `version` | `pinned` | `pinned` installs the version from the Feature's pins. Any other value installs that PyPI version and prints a warning that the pin is bypassed. |

Container environment: `VIBE_ENABLE_UPDATE_CHECKS=false` (no update checks), `VIBE_ENABLE_TELEMETRY=false` (no
telemetry), `VIBE_TOKEN_STORE=file` (sign-in tokens as files in `~/.vibe`, as the container has no keyring).
