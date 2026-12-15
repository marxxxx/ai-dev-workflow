#!/usr/bin/env bash
# No host repository mounted: the container still starts (this test runs at all), onCreateCommand's seed
# exits 0, says so, and leaves /workspace without a repository.
set -e
source dev-container-features-test-lib

check "/workspace holds no .git" bash -c '[ ! -e /workspace/.git ]'
check "the seed exits 0 and reports no host repository" bash -c 'adw-seed-workspace 2>&1 | grep -q "no host repository"'
check "the seed exit status is 0" adw-seed-workspace

reportResults
