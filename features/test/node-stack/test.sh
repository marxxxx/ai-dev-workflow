#!/usr/bin/env bash
set -e
source dev-container-features-test-lib
export PATH="/opt/agent-tools/node_modules/.bin:$PATH"

check "gcc" gcc --version
check "java" java -version
check "pnpm" pnpm --version
check "yarn" yarn --version
check "tsc" tsc --version
check "typescript-language-server" typescript-language-server --version
check "IMAGE_VARIANT is node" bash -c '[ "$IMAGE_VARIANT" = node ]'
reportResults
