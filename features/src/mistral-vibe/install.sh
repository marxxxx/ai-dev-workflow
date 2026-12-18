#!/usr/bin/env bash
set -euo pipefail

FEATURE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ADW=/usr/local/share/adw
TOOLS=/opt/agent-tools
PREFIX="$TOOLS/harness/vibe"
BINS=(vibe vibe-acp)
VERSION_OPTION="${VERSION:-pinned}"

if [[ ! "$VERSION_OPTION" =~ ^[A-Za-z0-9._+~-]+$ ]]; then
  echo "adw mistral-vibe: invalid version option '$VERSION_OPTION'; use pinned or a PyPI version" >&2
  exit 1
fi

if [[ ! -x "$ADW/bin/adw-configure" ]]; then
  echo 'adw mistral-vibe: the toolstack Feature is not installed; MCP servers and Superpowers will not be registered' >&2
fi

# shellcheck disable=SC1091
. "$FEATURE_DIR/pins.env"

# uv as the Serena Feature installs it; kept when it is already there at the pinned version.
export UV_INSTALL_DIR=/usr/local/bin UV_NO_MODIFY_PATH=1 UV_PYTHON_INSTALL_DIR=/opt/uv/python
# uv needs the system trust store for a corporate CA or proxy.
export UV_NATIVE_TLS=1
# Downloads and builds only: the installed tool keeps its own copies of the files, so the cache goes.
export UV_CACHE_DIR=/tmp/adw-mistral-vibe-uv-cache
export UV_TOOL_DIR="$PREFIX/tools" UV_TOOL_BIN_DIR="$PREFIX/bin"
if [[ "$(uv --version 2>/dev/null | cut -d' ' -f2)" != "$UV_VERSION" ]]; then
  command -v curl >/dev/null 2>&1 || { echo 'adw mistral-vibe: needs curl to install uv' >&2; exit 1; }
  curl -LsSf "https://astral.sh/uv/${UV_VERSION}/install.sh" -o /tmp/install-uv.sh
  sh /tmp/install-uv.sh
  rm /tmp/install-uv.sh
  uv_version="$(uv --version | cut -d' ' -f2)"
  [[ "$uv_version" == "$UV_VERSION" ]] || { echo "adw mistral-vibe: expected uv $UV_VERSION, got $uv_version" >&2; exit 1; }
fi

install -d -m 0755 "$TOOLS" "$TOOLS/node_modules/.bin" "$PREFIX" "$UV_TOOL_DIR" "$UV_TOOL_BIN_DIR" /opt/uv/python \
  "$ADW" "$ADW/harness" "$ADW/pins"
if [[ "$VERSION_OPTION" == pinned ]]; then
  REQUESTED="$VERSION"
else
  echo "adw mistral-vibe: installing $PACKAGE==$VERSION_OPTION instead of the pinned $VERSION; the pin is bypassed" >&2
  REQUESTED="$VERSION_OPTION"
fi
# Compiled now: the tool dir is read-only for the container user, so Python could never cache bytecode at runtime.
uv tool install --compile-bytecode --python 3.12 "$PACKAGE==$REQUESTED"
# The version uv installed, as `uv tool list` reports it ("mistral-vibe v3.2.4").
INSTALLED="$(uv tool list | awk -v p="$PACKAGE" '$1 == p { sub(/^v/, "", $2); print $2 }')"
[[ "$INSTALLED" =~ ^[A-Za-z0-9._+!-]+$ ]] || { echo "adw mistral-vibe: cannot read the installed version of $PACKAGE" >&2; exit 1; }
# Last uv call above: uv creates its cache dir on every run.
rm -rf "$UV_CACHE_DIR"

for bin in "${BINS[@]}"; do
  ln -sfn "$UV_TOOL_BIN_DIR/$bin" "$TOOLS/node_modules/.bin/$bin"
done
printf '{"package":"%s","version":"%s","bin":"%s"}\n' "$PACKAGE" "$INSTALLED" "${BINS[0]}" > "$ADW/harness/vibe.json"
install -m 0644 "$FEATURE_DIR/pins.env" "$ADW/pins/mistral-vibe.env"
chmod -R a+rX,go-w "$PREFIX" /opt/uv/python
chmod -R a+rX "$TOOLS" "$ADW"
