#!/usr/bin/env bash
set -e
source dev-container-features-test-lib

check "serena --help" /opt/uv/bin/serena --help
check "uv is the pinned version" bash -c '. /usr/local/share/adw/pins/serena.env && uv --version | grep -F "$UV_VERSION"'
check "TypeScript language server is linked for Serena" ls /opt/serena-runtime/ls/TypeScriptLanguageServer
check "typescript-language-server is installed" test -x /opt/agent-tools/serena/node_modules/.bin/typescript-language-server
check "serena_config.yml points at the Feature's typescript-language-server" grep -F 'ls_path: /opt/agent-tools/serena/node_modules/.bin/typescript-language-server' /opt/serena-runtime/serena_config.yml
check "startup hook is executable" test -x /usr/local/share/adw/startup.d/20-serena-home
check "the install left no uv cache" bash -c '[ ! -e /tmp/adw-serena-uv-cache ] && [ ! -e "$HOME/.cache/uv" ]'
check "UV_NATIVE_TLS is set" bash -c '[ "$UV_NATIVE_TLS" = 1 ]'
check "marker matches the toolstack contract" node -e '
const m = JSON.parse(require("fs").readFileSync("/usr/local/share/adw/features.d/serena.json", "utf8"));
const x = m.mcp;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const ok = m.id === "serena" && x.name === "serena" && x.command === "/opt/uv/bin/serena"
  && same(x.args, ["start-mcp-server", "--project", "${workspace}", "--enable-web-dashboard", "false"])
  && same(x.harnessArgs, { claude: ["--context", "claude-code"], codex: ["--context", "codex"], opencode: ["--context", "ide-assistant"], vibe: ["--context", "ide"] })
  && same(x.env, { SERENA_HOME: "${home}/.cache/ai-dev-workflow/serena" })
  && same(x.envVars, require("child_process").spawnSync("sh", ["-c", "command -v dotnet"]).status === 0 ? ["ArtifactsPath", "NUGET_PACKAGES", "DOTNET_ROOT", "DOTNET_CLI_TELEMETRY_OPTOUT"] : []) && same(x.codex, { tool_timeout_sec: 300 }) && same(x.vibe, { tool_timeout_sec: 300 });
process.exit(ok ? 0 : 1)'
check "startup hook prepares SERENA_HOME" bash -c 'export HOME=$(mktemp -d) && /usr/local/share/adw/startup.d/20-serena-home \
  && grep -q "agent_interface: tools" "$HOME/.cache/ai-dev-workflow/serena/serena_config.yml" \
  && [ -L "$HOME/.cache/ai-dev-workflow/serena/language_servers/static/TypeScriptLanguageServer/ts-lsp" ]'
reportResults
