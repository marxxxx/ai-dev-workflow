#!/usr/bin/env bash
set -euo pipefail

FEATURE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ADW=/usr/local/share/adw
TOOLS=/opt/agent-tools
PREFIX="$TOOLS/playwright"
export PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright

# shellcheck disable=SC1091
. /etc/os-release
case " ${ID:-} ${ID_LIKE:-} " in
  *debian*|*ubuntu*) ;;
  *) echo 'adw playwright: needs a Debian or Ubuntu base image (playwright install-deps uses apt)' >&2; exit 1 ;;
esac
command -v node >/dev/null 2>&1 || { echo 'adw playwright: needs Node 24 or newer, found none' >&2; exit 1; }
if (( $(node -p 'process.versions.node.split(".")[0]') < 24 )); then
  echo "adw playwright: needs Node 24 or newer, found $(node -v)" >&2
  exit 1
fi

if [[ ! -x "$ADW/bin/adw-configure" ]]; then
  echo 'adw playwright: the toolstack Feature is not installed; the MCP server will not be registered' >&2
fi

install -d -m 0755 "$TOOLS" "$TOOLS/node_modules/.bin" "$PREFIX" "$ADW" "$ADW/features.d"
install -m 0644 "$FEATURE_DIR/package.json" "$FEATURE_DIR/package-lock.json" "$PREFIX/"
npm ci --prefix "$PREFIX" --omit=dev --no-audit --no-fund
npm cache clean --force >/dev/null 2>&1 || true
ln -sfn "$PREFIX/node_modules/.bin/playwright-mcp" "$TOOLS/node_modules/.bin/playwright-mcp"

# Chromium from the exact Playwright revision used by @playwright/mcp.
"$PREFIX/node_modules/.bin/playwright" install-deps chromium
"$PREFIX/node_modules/.bin/playwright" install chromium
chmod -R a+rX "$PLAYWRIGHT_BROWSERS_PATH"
rm -rf /var/lib/apt/lists/*

# Playwright MCP writes only below the workspace and its output dir: /tmp keeps screenshots out of the repo.
node -e '
const marker = { id: "playwright", mcp: {
  name: "playwright", command: "/opt/agent-tools/node_modules/.bin/playwright-mcp",
  args: ["--headless", "--browser", "chromium", "--isolated", "--output-dir", "/tmp"],
  env: { PLAYWRIGHT_BROWSERS_PATH: "/opt/ms-playwright" },
} };
require("node:fs").writeFileSync(process.argv[1], `${JSON.stringify(marker)}\n`);
' "$ADW/features.d/playwright.json"
chmod -R a+rX "$TOOLS" "$ADW/features.d"
