#!/usr/bin/env bash
set -e
source dev-container-features-test-lib

check "opencode --version prints the requested version" bash -c 'opencode --version | grep -F "2.4.3"'
check "info file records the requested version" bash -c '[ "$(node -p "JSON.parse(require(\"fs\").readFileSync(\"/usr/local/share/adw/harness/opencode.json\", \"utf8\")).version")" = "2.4.3" ]'

reportResults
