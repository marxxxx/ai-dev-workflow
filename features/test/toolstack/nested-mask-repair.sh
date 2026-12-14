#!/usr/bin/env bash
# Runs as root so it can plant a foreign owner on the mask; the entrypoint reads the user from remote-user.
set -e
source dev-container-features-test-lib

echo dev > /usr/local/share/adw/remote-user
mkdir -p /workspace/node_modules/pkg
chown -R 12345:12345 /workspace/node_modules
/usr/local/share/adw/entrypoint.sh
check "mask root owned by dev" bash -c '[ "$(stat -c %U /workspace/node_modules)" = dev ]'
check "mask content owned by dev" bash -c '[ "$(stat -c %U /workspace/node_modules/pkg)" = dev ]'
check "workspace itself untouched" bash -c '[ "$(stat -c %u /workspace)" != 12345 ]'

reportResults
