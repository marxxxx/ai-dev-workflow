#!/usr/bin/env bash
set -e
source dev-container-features-test-lib

check "gcc" gcc --version
check "java" java -version
check "pnpm" pnpm --version
check "yarn" yarn --version
check "tsc" tsc --version
check "typescript-language-server" typescript-language-server --version
reportResults
