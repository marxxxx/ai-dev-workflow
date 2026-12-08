#!/usr/bin/env bash
set -e
source dev-container-features-test-lib

check "codex --version prints the requested version" bash -c 'codex --version | grep -F "0.173.0"'
check "info file records the requested version" bash -c '[ "$(node -p "JSON.parse(require(\"fs\").readFileSync(\"/usr/local/share/adw/harness/codex.json\", \"utf8\")).version")" = "0.173.0" ]'

reportResults
