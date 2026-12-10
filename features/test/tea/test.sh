#!/usr/bin/env bash
set -e
source dev-container-features-test-lib

check "tea reports the pinned version" bash -c '. /usr/local/share/adw/pins/tea.env && tea --version | grep -F "$TEA_VERSION"'
reportResults
