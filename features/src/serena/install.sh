#!/usr/bin/env bash
set -euo pipefail

FEATURE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ADW=/usr/local/share/adw
TOOLS=/opt/agent-tools
PREFIX="$TOOLS/serena"
RUNTIME=/opt/serena-runtime
SERENA_SITE=/opt/uv/tools/serena-agent/lib/python3.12/site-packages
SERENA_PYTHON=/opt/uv/tools/serena-agent/bin/python

command -v node >/dev/null 2>&1 || { echo 'adw serena: needs Node 24 or newer, found none' >&2; exit 1; }
if (( $(node -p 'process.versions.node.split(".")[0]') < 24 )); then
  echo "adw serena: needs Node 24 or newer, found $(node -v)" >&2
  exit 1
fi
for tool in git curl; do
  command -v "$tool" >/dev/null 2>&1 || { echo "adw serena: needs $tool" >&2; exit 1; }
done

if [[ ! -x "$ADW/bin/adw-configure" ]]; then
  echo 'adw serena: the toolstack Feature is not installed; the MCP server will not be registered' >&2
fi

# shellcheck disable=SC1091
. "$FEATURE_DIR/pins.env"

# Pin uv and install Serena as a real offline-usable tool, including its Python runtime.
export UV_INSTALL_DIR=/usr/local/bin UV_NO_MODIFY_PATH=1
export UV_TOOL_DIR=/opt/uv/tools UV_TOOL_BIN_DIR=/opt/uv/bin UV_PYTHON_INSTALL_DIR=/opt/uv/python
# uv needs the system trust store for a corporate CA or proxy, at install time as at runtime (containerEnv).
export UV_NATIVE_TLS=1
# Downloads and builds only: the installed tool keeps its own links or copies of the files, so the cache goes.
export UV_CACHE_DIR=/tmp/adw-serena-uv-cache
curl -LsSf "https://astral.sh/uv/${UV_VERSION}/install.sh" -o /tmp/install-uv.sh
sh /tmp/install-uv.sh
rm /tmp/install-uv.sh
uv_version="$(uv --version | cut -d" " -f2)"
[[ "$uv_version" == "$UV_VERSION" ]] || { echo "adw serena: expected uv $UV_VERSION, got $uv_version" >&2; exit 1; }
install -d -m 0755 /opt/uv/bin /opt/uv/tools /opt/uv/python
# uv retries its HTTP downloads but not the git fetch, where one dropped connection would fail the whole image build.
for attempt in 1 2 3; do
  uv tool install --python 3.12 "git+https://github.com/oraios/serena.git@${SERENA_REVISION}" && break
  (( attempt < 3 )) || { echo 'adw serena: installing Serena failed 3 times' >&2; exit 1; }
  echo "adw serena: installing Serena failed (attempt $attempt of 3), retrying" >&2
  sleep $(( attempt * 5 ))
done
/opt/uv/bin/serena --help >/dev/null
rm -rf "$UV_CACHE_DIR"

# The TypeScript language server and the TypeScript Serena pins its tsserver to.
install -d -m 0755 "$TOOLS" "$PREFIX" "$ADW" "$ADW/features.d" "$ADW/startup.d" "$ADW/pins"
install -m 0644 "$FEATURE_DIR/package.json" "$FEATURE_DIR/package-lock.json" "$PREFIX/"
npm ci --prefix "$PREFIX" --omit=dev --no-audit --no-fund
npm cache clean --force >/dev/null 2>&1 || true

install -d -m 0755 "$RUNTIME"
install -m 0644 "$FEATURE_DIR"/lib/prepare-home.mjs "$RUNTIME/prepare-home.mjs"
node "$FEATURE_DIR/lib/prepare-serena-config.mjs" "$SERENA_SITE/serena/resources/serena_config.template.yml" "$RUNTIME/serena_config.yml"
node "$FEATURE_DIR/lib/serena-typescript.mjs" "$SERENA_SITE/solidlsp/language_servers/typescript_language_server.py" \
  "$PREFIX/node_modules/typescript-serena" "$RUNTIME/ls"
DOTNET=false
if command -v dotnet >/dev/null 2>&1; then
  # Serena's C# support downloads the Roslyn language server on first use. Provision the exact package the
  # installed Serena expects, read-only; the startup hook links it into SERENA_HOME on every start.
  DOTNET=true
  node "$FEATURE_DIR/lib/serena-roslyn.mjs" "$SERENA_SITE/solidlsp/language_servers/csharp_language_server.py" "$RUNTIME/ls" "$SERENA_PYTHON"
else
  echo 'adw serena: no dotnet on PATH; C# support is not provisioned (install dotnet-stack before serena for it)' >&2
fi
chmod -R a+rX,go-w "$RUNTIME" /opt/uv "$PREFIX"

cat > "$ADW/startup.d/20-serena-home" <<'HOOK'
#!/usr/bin/env bash
exec node /opt/serena-runtime/prepare-home.mjs
HOOK
chmod 0755 "$ADW/startup.d/20-serena-home"

# The first call waits until the language server has loaded the project (78s measured on a 60-project C# solution);
# Codex and Vibe cut tool calls off after 60s by default, so both get 300s, above Serena's own tool_timeout (240s).
node -e '
const dotnet = process.argv[2] === "true";
const marker = { id: "serena", mcp: {
  name: "serena", command: "/opt/uv/bin/serena",
  args: ["start-mcp-server", "--project", "${workspace}", "--enable-web-dashboard", "false"],
  harnessArgs: {
    claude: ["--context", "claude-code"], codex: ["--context", "codex"], opencode: ["--context", "ide-assistant"], vibe: ["--context", "ide"],
  },
  env: { SERENA_HOME: "${home}/.cache/ai-dev-workflow/serena" },
  envVars: dotnet ? ["ArtifactsPath", "NUGET_PACKAGES", "DOTNET_ROOT", "DOTNET_CLI_TELEMETRY_OPTOUT"] : [],
  codex: { tool_timeout_sec: 300 },
  vibe: { tool_timeout_sec: 300 },
} };
require("node:fs").writeFileSync(process.argv[1], `${JSON.stringify(marker)}\n`);
' "$ADW/features.d/serena.json" "$DOTNET"
install -m 0644 "$FEATURE_DIR/pins.env" "$ADW/pins/serena.env"
chmod -R a+rX "$ADW/features.d" "$ADW/startup.d" "$ADW/pins"
