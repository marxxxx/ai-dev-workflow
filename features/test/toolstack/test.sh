#!/usr/bin/env bash
set -e
source dev-container-features-test-lib

check "adw-configure on PATH" command -v adw-configure
check "adw-configure linked into /usr/local/bin" bash -c '[ "$(readlink /usr/local/bin/adw-configure)" = /usr/local/share/adw/bin/adw-configure ]'
check "adw-configure without harness or marker exits 0 and writes nothing" bash -c 'adw-configure && [ ! -e /var/lib/adw/state/managed.json ]'
check "state dirs owned by the remote user" bash -c '[ "$(stat -c %U /var/lib/adw/state/home/.claude)" = "$(cat /usr/local/share/adw/remote-user)" ]'
# install.sh creates the directories between a root and each link one by one: a root-owned one would block the user.
check "every directory between home or state and a home link is owned by the remote user" bash -c 'u=$(cat /usr/local/share/adw/remote-user); for rel in .claude .codex .config/opencode .local/share/opencode .vibe .azure .config/gh .config/tea; do for root in "$HOME" /var/lib/adw/state/home; do d=$(dirname "$root/$rel"); while [ "$d" != "$root" ]; do [ "$(stat -c %U "$d")" = "$u" ] || { echo "$d"; exit 1; }; d=$(dirname "$d"); done; done; [ "$(stat -c %U /var/lib/adw/state/home/$rel)" = "$u" ] || exit 1; done'
check ".claude is a symlink into state" bash -c '[ "$(readlink ~/.claude)" = /var/lib/adw/state/home/.claude ]'
check ".vibe is a symlink into state" bash -c '[ "$(readlink ~/.vibe)" = /var/lib/adw/state/home/.vibe ]'
check "adw-mcp-env is installed for Vibe's MCP servers" test -x /usr/local/share/adw/bin/adw-mcp-env
check ".claude.json is a symlink into state" bash -c '[ "$(readlink ~/.claude.json)" = /var/lib/adw/state/home/.claude.json ]'
check "a login shell keeps the Feature PATH" bash -lc 'command -v adw-configure && command -v ccusage'
check "ccusage runs" ccusage --version
check "features.d exists" test -d /usr/local/share/adw/features.d
check "owned-mounts is a readable list of absolute paths" bash -c '[ -r /usr/local/share/adw/owned-mounts ] && ! grep -qvE "^/" /usr/local/share/adw/owned-mounts'
check "state-dirs lists every home link of the toolstack, relative to the state root" bash -c 'for rel in .claude .codex .config/opencode .local/share/opencode .vibe .azure .config/gh .config/tea; do grep -qxF "home/$rel" /usr/local/share/adw/state-dirs || exit 1; done'
check "state is a volume" bash -c 'grep -q " /var/lib/adw/state " /proc/self/mountinfo'

reportResults
