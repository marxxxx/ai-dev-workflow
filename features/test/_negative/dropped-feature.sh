#!/usr/bin/env bash
# Review Focus 4: a Feature the project drops. The container starts with playwright, then comes up again
# without it (`devcontainer up --override-config`) on the same state volume: on that start adw-configure
# removes playwright from every harness and keeps serena.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

new_workspace dropped-feature
config() {
  local extra="$1"
  cat <<JSON
{
  "image": "$BASE_IMAGE",
  "remoteUser": "dev",
  "features": { "./toolstack": {}, "./claude-code": {}, "./codex": {}, "./opencode": {}, "./mistral-vibe": {}, "./serena": {}$extra }
}
JSON
}
config ', "./playwright": {}' > "$WS/.devcontainer/devcontainer.json"
config '' > "$WS/.devcontainer/without-playwright.json"

# Prints "<harness> <server>" for every MCP server each harness lists; runs in the container.
cat > "$WS/servers.sh" <<'PROBE'
claude mcp list 2>/dev/null | sed -n 's/^\([A-Za-z0-9_.-]*\): .*/claude \1/p'
codex mcp list --json | node -e 'for (const server of JSON.parse(require("fs").readFileSync(0, "utf8"))) console.log(`codex ${server.name}`)'
cd /tmp && opencode --standalone debug config | node -e '
const names = new Set();
for (const source of JSON.parse(require("fs").readFileSync(0, "utf8"))) for (const name of Object.keys(source.info?.mcp?.servers ?? {})) names.add(name);
for (const name of names) console.log(`opencode ${name}`);'
node --input-type=module -e '
const { readVibeServers } = await import("/usr/local/share/adw/lib/harness-config.mjs");
for (const name of Object.keys(readVibeServers(process.env.HOME))) console.log(`vibe ${name}`);'
PROBE

state_volume() {
  docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/adw/state"}}{{.Name}}{{end}}{{end}}' \
    "$(docker ps -q --filter "label=devcontainer.local_folder=$WS")"
}
expect() {
  local servers="$1" want="$2" harness entry
  for harness in claude codex opencode vibe; do
    for entry in $want; do
      case "$entry" in
        !*) ! grep -qx "$harness ${entry#!}" <<<"$servers" || fail "dropped-feature: $harness still lists ${entry#!}: $(tr '\n' ' ' <<<"$servers")" ;;
        *) grep -qx "$harness $entry" <<<"$servers" || fail "dropped-feature: $harness does not list $entry: $(tr '\n' ' ' <<<"$servers")" ;;
      esac
    done
  done
}

echo "dropped-feature: first start, with playwright ..."
devcontainer up --workspace-folder "$WS" >"$WS/up-1.log" 2>&1 || { tail -n 40 "$WS/up-1.log" >&2; fail "dropped-feature: first devcontainer up failed"; }
volume="$(state_volume)"
servers="$(devcontainer exec --workspace-folder "$WS" bash servers.sh 2>/dev/null)"
expect "$servers" "playwright serena"
pass "dropped-feature: with playwright, every harness lists playwright and serena (state volume $volume)"

echo "dropped-feature: second start, without playwright ..."
override=(--override-config "$WS/.devcontainer/without-playwright.json")
devcontainer up --workspace-folder "$WS" "${override[@]}" --remove-existing-container >"$WS/up-2.log" 2>&1 \
  || { tail -n 40 "$WS/up-2.log" >&2; fail "dropped-feature: second devcontainer up failed"; }
[[ "$(state_volume)" == "$volume" ]] || fail "dropped-feature: the second start uses state volume $(state_volume), not $volume"
devcontainer exec --workspace-folder "$WS" "${override[@]}" test ! -e /usr/local/share/adw/features.d/playwright.json \
  || fail "dropped-feature: the second container still has the playwright marker"
servers="$(devcontainer exec --workspace-folder "$WS" "${override[@]}" bash servers.sh 2>/dev/null)"
expect "$servers" "!playwright serena"
pass "dropped-feature: without playwright, no harness lists playwright and every harness still lists serena (same state volume)"
