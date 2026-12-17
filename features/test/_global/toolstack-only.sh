#!/usr/bin/env bash
# The toolstack without any harness or MCP Feature.
set -e
source dev-container-features-test-lib
source "$(dirname "$0")/lib.sh"

check "adw-configure exits 0 without a harness and without a failure" configure_clean
check "no harness is installed" bash -c '! command -v claude && ! command -v codex && ! command -v opencode && ! command -v vibe'
check "ccusage --version" ccusage --version

reportResults
