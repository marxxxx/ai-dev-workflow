#!/usr/bin/env bash
# A foreign Debian base (devcontainers/base, remote user vscode) whose Node comes from the official node
# Feature: the toolstack installs after it, and the registration works for vscode.
set -e
source dev-container-features-test-lib
source "$(dirname "$0")/lib.sh"

check "runs as vscode" bash -c '[ "$(id -un)" = vscode ]'
check "remote-user names vscode" bash -c '[ "$(cat /usr/local/share/adw/remote-user)" = vscode ]'
check "node is 24 or newer" bash -c '(( $(node -p "process.versions.node.split(\".\")[0]") >= 24 ))'
check "state tree owned by vscode" bash -c '[ "$(stat -c %U /var/lib/adw/state/home/.claude)" = vscode ]'
check "~/.claude.json links into the state volume" bash -c '[ "$(readlink ~/.claude.json)" = /var/lib/adw/state/home/.claude.json ]'
check "adw-configure runs without a failure" configure_clean
check "claude mcp list shows playwright" claude_lists playwright
check "the registration lives in vscode's ~/.claude.json" bash -c 'grep -q "\"playwright\"" ~/.claude.json'

reportResults
