#!/usr/bin/env bash
set -euo pipefail

FEATURE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ADW=/usr/local/share/adw
TOOLS=/opt/agent-tools
PREFIX="$TOOLS/context7"

command -v node >/dev/null 2>&1 || { echo 'adw context7: needs Node 24 or newer, found none' >&2; exit 1; }
if (( $(node -p 'process.versions.node.split(".")[0]') < 24 )); then
  echo "adw context7: needs Node 24 or newer, found $(node -v)" >&2
  exit 1
fi

if [[ ! -x "$ADW/bin/adw-configure" ]]; then
  echo 'adw context7: the toolstack Feature is not installed; the MCP server will not be registered' >&2
fi

install -d -m 0755 "$TOOLS" "$TOOLS/node_modules/.bin" "$PREFIX" "$ADW" "$ADW/features.d"
install -m 0644 "$FEATURE_DIR/package.json" "$FEATURE_DIR/package-lock.json" "$PREFIX/"
npm ci --prefix "$PREFIX" --omit=dev --no-audit --no-fund
npm cache clean --force >/dev/null 2>&1 || true
ln -sfn "$PREFIX/node_modules/.bin/context7-mcp" "$TOOLS/node_modules/.bin/context7-mcp"

node -e '
const marker = { id: "context7", mcp: { name: "context7", command: "/opt/agent-tools/node_modules/.bin/context7-mcp", args: [], envVars: ["CONTEXT7_API_KEY"] } };
require("node:fs").writeFileSync(process.argv[1], `${JSON.stringify(marker)}\n`);
' "$ADW/features.d/context7.json"
chmod -R a+rX "$TOOLS" "$ADW/features.d"
