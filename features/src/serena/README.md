# serena

Installs [Serena](https://github.com/oraios/serena) at the pinned revision with the pinned `uv` (`/opt/uv`), the
TypeScript language server (`/opt/agent-tools/serena`) and, when `dotnet` is on `PATH` (install after `dotnet-stack`),
the Roslyn language server. Language servers are provisioned read-only under `/opt/serena-runtime/ls`; the startup hook
`startup.d/20-serena-home` copies the managed `serena_config.yml` into `SERENA_HOME` and links them on every start.
It writes the MCP marker `features.d/serena.json`; `adw-configure` registers the server per harness
(`--context claude-code | codex | ide-assistant`). Needs `git`, `curl` and Node 24 or newer.
