#!/usr/bin/env bash
# A fresh volume masking /workspace/node_modules starts root-owned; the entrypoint hands it to the remote user.
set -e
source dev-container-features-test-lib

check "mask is a mount" bash -c 'grep -q " /workspace/node_modules " /proc/self/mountinfo'
/usr/local/share/adw/entrypoint.sh
check "nested mask owned by the remote user" bash -c '[ "$(stat -c %U /workspace/node_modules)" = "$(cat /usr/local/share/adw/remote-user)" ]'

reportResults
