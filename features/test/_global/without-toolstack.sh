#!/usr/bin/env bash
# The Features that link their binaries into /opt/agent-tools/node_modules/.bin, without the toolstack: each puts
# that directory on PATH itself.
set -e
source dev-container-features-test-lib

check "the toolstack is not installed" bash -c '! command -v adw-configure'
for bin in claude codex opencode vibe vibe-acp context7-mcp playwright-mcp mcp-server-azuredevops tsc pnpm; do
  check "$bin is on PATH" bash -c "[ \"\$(command -v $bin)\" = /opt/agent-tools/node_modules/.bin/$bin ]"
done

reportResults
