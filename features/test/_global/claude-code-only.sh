#!/usr/bin/env bash
# Claude Code as the only harness, with Superpowers and the three MCP Features.
set -e
source dev-container-features-test-lib
source "$(dirname "$0")/lib.sh"

check "adw-configure runs without a failure" configure_clean
check "claude mcp list shows serena, playwright and context7" claude_lists serena playwright context7
check "~/.claude.json references CONTEXT7_API_KEY by placeholder" claude_key_by_reference
check "the CONTEXT7_API_KEY value is in no config" no_secret_in_configs
check "claude has superpowers@superpowers-dev" claude_has_superpowers
check "codex, opencode and vibe are absent" bash -c '! command -v codex && ! command -v opencode && ! command -v vibe'

reportResults
