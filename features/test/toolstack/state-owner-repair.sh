#!/usr/bin/env bash
# A fresh state volume after "Rebuild Container" on a host with uid != 1000: the entrypoint, run as
# root, gives the state tree back to the user named in remote-user (recorded as root for this
# scenario's remoteUser, so the test sets it to dev first).
set -e
source dev-container-features-test-lib

echo dev > /usr/local/share/adw/remote-user
user=dev
chown -R 12345:12345 /var/lib/adw/state
/usr/local/share/adw/entrypoint.sh
check "state root owned by the remote user" bash -c "[ \"\$(stat -c %U /var/lib/adw/state)\" = '$user' ]"
check "state dirs owned by the remote user" bash -c "[ \"\$(stat -c %U /var/lib/adw/state/home/.claude)\" = '$user' ]"
check "nothing left with the foreign owner" bash -c '[ -z "$(find /var/lib/adw/state -xdev -uid 12345)" ]'
check "entrypoint runs the given command" bash -c '[ "$(/usr/local/share/adw/entrypoint.sh echo ok)" = ok ]'

reportResults
