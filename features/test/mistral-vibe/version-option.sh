#!/usr/bin/env bash
set -e
source dev-container-features-test-lib

check "vibe --version prints the requested version" bash -c 'vibe --version | grep -F "3.1.5"'
check "info file records the requested version" bash -c '[ "$(node -p "JSON.parse(require(\"fs\").readFileSync(\"/usr/local/share/adw/harness/vibe.json\", \"utf8\")).version")" = "3.1.5" ]'

reportResults
