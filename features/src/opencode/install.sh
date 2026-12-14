#!/usr/bin/env bash
set -euo pipefail

FEATURE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ADW=/usr/local/share/adw
TOOLS=/opt/agent-tools
PREFIX="$TOOLS/harness/opencode"
BIN=opencode
VERSION_OPTION="${VERSION:-pinned}"

command -v node >/dev/null 2>&1 || { echo 'adw opencode: needs Node 24 or newer, found none' >&2; exit 1; }
if (( $(node -p 'process.versions.node.split(".")[0]') < 24 )); then
  echo "adw opencode: needs Node 24 or newer, found $(node -v)" >&2
  exit 1
fi

if [[ ! "$VERSION_OPTION" =~ ^[A-Za-z0-9._+~:/@-]+$ ]]; then
  echo "adw opencode: invalid version option '$VERSION_OPTION'; use pinned, a version, a dist-tag or an npm spec" >&2
  exit 1
fi

if [[ ! -x "$ADW/bin/adw-configure" ]]; then
  echo 'adw opencode: the toolstack Feature is not installed; MCP servers and Superpowers will not be registered' >&2
fi

# shellcheck disable=SC1091
. "$FEATURE_DIR/pins.env"

install -d -m 0755 "$TOOLS" "$TOOLS/node_modules/.bin" "$PREFIX" "$ADW" "$ADW/harness" "$ADW/pins"
if [[ "$VERSION_OPTION" == pinned ]]; then
  install -m 0644 "$FEATURE_DIR/package.json" "$FEATURE_DIR/package-lock.json" "$PREFIX/"
  npm ci --prefix "$PREFIX" --omit=dev --no-audit --no-fund
else
  echo "adw opencode: installing $PACKAGE@$VERSION_OPTION instead of the pinned $VERSION; the pin is bypassed" >&2
  npm install --prefix "$PREFIX" --omit=dev --no-audit --no-fund --no-save "$PACKAGE@$VERSION_OPTION"
fi
# OpenCode's postinstall links the binary it selected into @opencode/cli/bin; its platform
# packages (all four linux-x64 variants, about 1 GB) are unused after that.
rm -rf "$PREFIX/node_modules/@opencode/cli-linux-"*
# The version npm installed: a dist-tag or range resolves to one.
INSTALLED="$(node -p 'require(process.argv[1]).version' "$PREFIX/node_modules/$PACKAGE/package.json")"
npm cache clean --force >/dev/null 2>&1 || true
ln -sfn "$PREFIX/node_modules/.bin/$BIN" "$TOOLS/node_modules/.bin/$BIN"
node -e 'process.stdout.write(JSON.stringify({ package: process.argv[1], version: process.argv[2], bin: process.argv[3] }) + "\n")' "$PACKAGE" "$INSTALLED" "$BIN" > "$ADW/harness/opencode.json"
install -m 0644 "$FEATURE_DIR/pins.env" "$ADW/pins/opencode.env"
chmod -R a+rX "$TOOLS" "$ADW"
