#!/usr/bin/env bash
set -euo pipefail

FEATURE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ADW=/usr/local/share/adw
PLUGIN=/opt/superpowers
MARKETPLACE="$ADW/codex-marketplace"

command -v node >/dev/null 2>&1 || { echo 'adw superpowers: needs Node 24 or newer, found none' >&2; exit 1; }
if (( $(node -p 'process.versions.node.split(".")[0]') < 24 )); then
  echo "adw superpowers: needs Node 24 or newer, found $(node -v)" >&2
  exit 1
fi
command -v git >/dev/null 2>&1 || { echo 'adw superpowers: needs git' >&2; exit 1; }

if [[ ! -x "$ADW/bin/adw-configure" ]]; then
  echo 'adw superpowers: the toolstack Feature is not installed; the plugin will not be registered' >&2
fi

# shellcheck disable=SC1091
. "$FEATURE_DIR/pins.env"

# Pin and validate the complete plugin source. Each harness loads this local checkout.
rm -rf "$PLUGIN"
git init "$PLUGIN"
git -C "$PLUGIN" remote add origin https://github.com/obra/superpowers.git
git -C "$PLUGIN" fetch --depth 1 origin "$SUPERPOWERS_REVISION"
git -C "$PLUGIN" checkout --detach FETCH_HEAD
test "$(git -C "$PLUGIN" rev-parse HEAD)" = "$SUPERPOWERS_REVISION"
test -f "$PLUGIN/.codex-plugin/plugin.json"
test -f "$PLUGIN/skills/using-superpowers/SKILL.md"
rm -rf "$PLUGIN/.git"

install -d -m 0755 "$ADW" "$ADW/features.d" "$ADW/pins"
# The static Codex marketplace: adw-configure adds it by path and installs superpowers@agent-runtime.
rm -rf "$MARKETPLACE"
install -d -m 0755 "$MARKETPLACE/.claude-plugin" "$MARKETPLACE/plugins"
ln -sfn "$PLUGIN" "$MARKETPLACE/plugins/superpowers"
node -e '
const fs = require("node:fs");
const [marketplace, file, revision, plugin, markers] = process.argv.slice(1);
const catalog = {
  interface: { displayName: "Agent Runtime" },
  name: "agent-runtime",
  plugins: [{
    category: "Developer Tools",
    name: "superpowers",
    policy: { authentication: "ON_INSTALL", installation: "AVAILABLE", products: ["CODEX"] },
    source: { path: "./plugins/superpowers", source: "local" },
  }],
};
fs.writeFileSync(`${marketplace}/.claude-plugin/marketplace.json`, `${JSON.stringify(catalog, null, 2)}\n`);
const marker = { id: "superpowers", plugin: { name: "superpowers", path: plugin, revision, claudeMarketplace: "superpowers-dev", codexMarketplace: marketplace } };
fs.writeFileSync(file, `${JSON.stringify(marker)}\n`);
' "$MARKETPLACE" "$ADW/features.d/superpowers.json" "$SUPERPOWERS_REVISION" "$PLUGIN"
install -m 0644 "$FEATURE_DIR/pins.env" "$ADW/pins/superpowers.env"
chmod -R a+rX "$PLUGIN" "$MARKETPLACE" "$ADW/features.d" "$ADW/pins"
