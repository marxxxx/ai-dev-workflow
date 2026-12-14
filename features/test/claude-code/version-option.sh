#!/usr/bin/env bash
set -e
source dev-container-features-test-lib

check "claude --version prints the requested version" bash -c 'claude --version | grep -F "2.1.335"'
check "info file records the requested version" bash -c '[ "$(node -p "JSON.parse(require(\"fs\").readFileSync(\"/usr/local/share/adw/harness/claude.json\", \"utf8\")).version")" = "2.1.335" ]'

reportResults
