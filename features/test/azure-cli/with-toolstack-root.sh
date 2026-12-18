#!/usr/bin/env bash
set -e
source dev-container-features-test-lib

# Installing the azure-devops extension as root keeps the toolstack's ~/.azure link and writes nothing into the
# state volume's seed. Checked before any az call, which would write its config there.
check "~/.azure is still the toolstack's link into the state volume" bash -c '[ "$(readlink /root/.azure)" = /var/lib/adw/state/home/.azure ]'
check "the install wrote nothing into the state volume's .azure" bash -c '[ -z "$(ls -A /var/lib/adw/state/home/.azure)" ]'
check "az devops --help" az devops --help
check "useHttpPath for dev.azure.com in the system git config" bash -c '[ "$(git config --system --get credential.https://dev.azure.com.usehttppath)" = true ]'
check "the toolstack's safe.directory entries are kept" bash -c 'git config --system --get-all safe.directory | grep -qxF /var/lib/adw/host.git'
reportResults
