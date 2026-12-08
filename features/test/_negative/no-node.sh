#!/usr/bin/env bash
# The toolstack on a Debian base without Node: the build fails and the log says why.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

new_workspace no-node
cat > "$WS/.devcontainer/devcontainer.json" <<'JSON'
{ "image": "debian:bookworm-slim", "features": { "./toolstack": {} } }
JSON
log="$WS/build.log"
if devcontainer build --workspace-folder "$WS" --image-name adw-negative-no-node >"$log" 2>&1; then
  docker rmi adw-negative-no-node >/dev/null 2>&1 || true
  fail "no-node: the toolstack built on a base without Node"
fi
grep -q 'needs Node' "$log" || { tail -n 40 "$log" >&2; fail "no-node: the build failed, but its log does not say 'needs Node'"; }
pass "no-node: the build fails with: $(grep -m1 'needs Node' "$log")"
