#!/usr/bin/env bash
# The version option as a dist-tag: the info file records the version npm resolved it to.
set -e
source dev-container-features-test-lib

version="$(node -p 'JSON.parse(require("fs").readFileSync("/usr/local/share/adw/harness/claude.json", "utf8")).version')"
check "info file records a resolved version, not the tag ($version)" bash -c "[[ '$version' =~ ^[0-9]+\.[0-9]+\.[0-9]+ ]]"
check "claude --version prints the recorded version" bash -c "claude --version | grep -F '$version'"

reportResults
