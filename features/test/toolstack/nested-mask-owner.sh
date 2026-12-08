#!/usr/bin/env bash
# Wiring check: the volume over /workspace/node_modules starts owned by a foreign uid (copied from the image).
# No manual entrypoint call here; only the entrypoint of devcontainer-feature.json, run at container start, can
# have handed it to the remote user.
set -e
source dev-container-features-test-lib

check "mask is a mount" bash -c 'grep -q " /workspace/node_modules " /proc/self/mountinfo'
check "mask owned by the remote user at start" bash -c '[ "$(stat -c %U /workspace/node_modules)" = "$(cat /usr/local/share/adw/remote-user)" ]'
check "mask content owned by the remote user at start" bash -c '[ "$(stat -c %U /workspace/node_modules/pkg)" = "$(cat /usr/local/share/adw/remote-user)" ]'

reportResults
