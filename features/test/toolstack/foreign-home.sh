#!/usr/bin/env bash
# A base image whose home is private and already holds harness and CLI config: the install keeps the modes and
# moves the config into the state volume instead of deleting it.
set -e
source dev-container-features-test-lib

check "the home directory keeps its mode" bash -c '[ "$(stat -c %a "$HOME")" = 700 ]'
check "~/.config keeps its mode" bash -c '[ "$(stat -c %a "$HOME/.config")" = 700 ]'
check "~/.claude links into the state volume" bash -c '[ "$(readlink ~/.claude)" = /var/lib/adw/state/home/.claude ]'
check "the image's ~/.claude/settings.json moved into the state volume" grep -q fromImage /var/lib/adw/state/home/.claude/settings.json
check "the image's ~/.claude.json moved into the state volume" grep -q fromImage /var/lib/adw/state/home/.claude.json
check "the image's gh config moved into the state volume" grep -q github.com /var/lib/adw/state/home/.config/gh/hosts.yml
check "the moved files belong to the remote user" bash -c '[ -z "$(find /var/lib/adw/state/home ! -user "$(id -un)")" ]'

reportResults
