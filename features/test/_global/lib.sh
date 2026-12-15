# Shared checks of the composition scenarios. Sourced after dev-container-features-test-lib; each
# function returns non-zero (with the evidence on stdout) so it can run under `check`.
# `devcontainer features test` runs the toolstack's postStartCommand (adw-configure) before the scenario script.

# adw-configure is on PATH, exits 0, and reports no failure (it exits 0 even when a harness fails, so a broken
# user config never blocks the start; the failure shows in its output).
configure_clean() {
  local out status
  command -v adw-configure >/dev/null || { echo 'adw-configure is not on PATH'; return 1; }
  out="$(adw-configure 2>&1)" && status=0 || status=$?
  printf '%s\n' "$out"
  [ "$status" -eq 0 ] || { echo "adw-configure exited $status"; return 1; }
  ! grep -q 'adw-configure: failed:' <<<"$out"
}

# Shared with docker/tests/devcontainer-smoke.mjs; it sits next to the scenario scripts.
claude_trust="$(cd "$(dirname "$0")" && pwd)/claude-trust-cwd.cjs"

# `claude mcp list` names every given server and could start it: it checks each server's health, and a line reads
# "<name>: <command> - ✔ Connected" for a server that started (Claude Code's own wording). It checks only in a trusted
# folder, so the check trusts the current one first (claude-trust-cwd.cjs).
claude_lists() {
  local out name
  node "$claude_trust" || { echo 'could not mark the folder as trusted for claude'; return 1; }
  out="$(claude mcp list 2>&1)" || { printf '%s\n' "$out"; return 1; }
  for name in "$@"; do
    grep -q "^${name}: .* - ✔ Connected\$" <<<"$out" || { printf 'claude mcp list lacks a connected %s:\n%s\n' "$name" "$out"; return 1; }
  done
}

# `claude mcp list` names none of the given servers.
claude_lists_none_of() {
  local out name
  out="$(claude mcp list 2>&1)" || { printf '%s\n' "$out"; return 1; }
  for name in "$@"; do
    ! grep -q "^${name}: " <<<"$out" || { printf 'claude mcp list still has %s:\n%s\n' "$name" "$out"; return 1; }
  done
}

# The Context7 key is forwarded by reference: the placeholder is in ~/.claude.json, the value of the
# containerEnv fixture is in no harness config.
claude_key_by_reference() {
  grep -qF '${CONTEXT7_API_KEY:-}' "$HOME/.claude.json" || { echo "no \${CONTEXT7_API_KEY:-} in ~/.claude.json"; return 1; }
}
no_secret_in_configs() {
  [ "${CONTEXT7_API_KEY:-}" = fixture-secret ] || { echo 'the CONTEXT7_API_KEY fixture is not in the environment'; return 1; }
  local file
  for file in "$HOME/.claude.json" "$HOME/.codex/config.toml" "$HOME"/.config/opencode/opencode.json*; do
    [ -e "$file" ] || continue
    ! grep -qF fixture-secret "$file" || { echo "$file holds the secret value"; return 1; }
  done
}

claude_has_superpowers() {
  claude plugin list --json | node -e '
    const plugins = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    if (!plugins.some(plugin => plugin.id === "superpowers@superpowers-dev")) { console.error(plugins); process.exit(1); }'
}

# Prints the modification time (ns) of each path, following links.
mtimes() { stat -L -c '%n %y' "$@"; }
