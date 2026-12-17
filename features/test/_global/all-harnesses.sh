#!/usr/bin/env bash
# Every harness (Claude Code, Codex, OpenCode, Vibe) with Superpowers and the three MCP Features; a second
# adw-configure writes nothing.
set -e
source dev-container-features-test-lib
source "$(dirname "$0")/lib.sh"

# OpenCode resolves its global config outside the project (--standalone: no background server left behind).
opencode_resolves() {
  local out
  out="$(cd /tmp && opencode --standalone debug config 2>&1)" || { printf '%s\n' "$out"; return 1; }
  node -e '
    const sources = JSON.parse(process.argv[1]);
    const layers = sources.map(source => source.info ?? {});
    const problems = [];
    if (!layers.some(layer => layer.mcp?.servers?.playwright)) problems.push("mcp.servers.playwright not resolved");
    if (!layers.some(layer => layer.plugins?.includes("/opt/superpowers"))) problems.push("plugins lacks /opt/superpowers");
    if (problems.length) { console.error(problems.join("; "), JSON.stringify(sources, null, 2)); process.exit(1); }' "$out"
}

# The probe is shared with docker/tests/devcontainer-smoke.mjs; it sits next to this script.
probe="$(cd "$(dirname "$0")" && pwd)/opencode-skills.cjs"
opencode_has_superpowers_skills() {
  (cd /tmp && node "$probe")
}

# The text of `codex mcp get` folds env and env_vars into one masked "env:" line; --json tells them apart.
codex_forwards_key() {
  local out
  out="$(codex mcp get context7 --json 2>&1)" || { printf '%s\n' "$out"; return 1; }
  node -e '
    const { transport } = JSON.parse(process.argv[1]);
    if (!transport.env_vars?.includes("CONTEXT7_API_KEY") || Object.hasOwn(transport.env ?? {}, "CONTEXT7_API_KEY")) {
      console.error(JSON.stringify(transport, null, 2)); process.exit(1);
    }' "$out"
}

# Harbor starts its ACP targets with their own CLAUDE_CONFIG_DIR / CODEX_HOME / VIBE_HOME: --register-only registers there too,
# and the keys already in that config.toml stay. Not below /tmp: there Codex warns about its helper binaries on stderr,
# which codex_forwards_key reads along with the JSON.
other_dirs="$(mktemp -d -p "$HOME")"
register_into_other_dirs() {
  mkdir -p "$other_dirs/codex"
  printf 'model = "harbor"\n' >"$other_dirs/codex/config.toml"
  CLAUDE_CONFIG_DIR="$other_dirs/claude" CODEX_HOME="$other_dirs/codex" VIBE_HOME="$other_dirs/vibe" adw-configure --register-only
}
other_dirs_registered() (
  export CLAUDE_CONFIG_DIR="$other_dirs/claude" CODEX_HOME="$other_dirs/codex" VIBE_HOME="$other_dirs/vibe"
  claude_lists serena playwright context7 && claude_has_superpowers && codex_forwards_key || return 1
  vibe_lists serena playwright context7 && vibe_has_superpowers_link && vibe_trusts_workspace || return 1
  grep -q '^model = "harbor"$' "$CODEX_HOME/config.toml" || { cat "$CODEX_HOME/config.toml"; return 1; }
  codex plugin list --json | node -e '
    const { installed } = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    if (!installed.some(plugin => plugin.pluginId === "superpowers@agent-runtime" && plugin.enabled)) { console.error(installed); process.exit(1); }'
)

configured_files() {
  printf '%s\n' /var/lib/adw/state/managed.json "$HOME/.claude.json" "$HOME/.codex/config.toml" "$HOME"/.config/opencode/opencode.json* \
    "$HOME/.vibe/config.toml" "$HOME/.vibe/trusted_folders.toml" "$HOME/.vibe/plugins"
}

# The checks above ran the harness CLIs, which may touch their own files; take the times only now.
second_start_writes_nothing() {
  local files before after
  mapfile -t files < <(configured_files)
  before="$(mtimes "${files[@]}")"
  configure_clean
  after="$(mtimes "${files[@]}")"
  [ "$before" = "$after" ] || { printf 'before:\n%s\nafter:\n%s\n' "$before" "$after"; return 1; }
}

check "adw-configure runs without a failure" configure_clean
check "claude mcp list shows serena, playwright and context7" claude_lists serena playwright context7
check "~/.claude.json references CONTEXT7_API_KEY by placeholder" claude_key_by_reference
check "claude has superpowers@superpowers-dev" claude_has_superpowers
check "codex mcp get context7 forwards CONTEXT7_API_KEY as env_vars" codex_forwards_key
check "opencode resolves mcp.servers.playwright and plugins /opt/superpowers" opencode_resolves
check "opencode loads the Superpowers skills (brainstorming)" opencode_has_superpowers_skills
check "~/.vibe/config.toml has serena, playwright and context7, started through adw-mcp-env" vibe_lists serena playwright context7
check "~/.vibe/plugins/superpowers links to /opt/superpowers" vibe_has_superpowers_link
check "vibe-acp trusts the workspace and offers superpowers:brainstorming" vibe_trusts_workspace
check "the CONTEXT7_API_KEY value is in no config" no_secret_in_configs
check "adw-configure --register-only registers into \$CLAUDE_CONFIG_DIR, \$CODEX_HOME and \$VIBE_HOME" register_into_other_dirs
check "claude, codex and vibe list the servers and Superpowers in those dirs; Harbor's config.toml keys stay" other_dirs_registered
check "a second adw-configure leaves managed.json and the harness configs untouched" second_start_writes_nothing

reportResults
