#!/usr/bin/env bash
set -e
source dev-container-features-test-lib
# Without the toolstack Feature nothing puts the harness link directory on PATH.
export PATH="/opt/agent-tools/node_modules/.bin:$PATH"

check "claude --version prints the pin" bash -c '. /usr/local/share/adw/pins/claude-code.env && claude --version | grep -F "$VERSION"'
check "claude is linked without a wrapper" bash -c '[ "$(readlink /opt/agent-tools/node_modules/.bin/claude)" = /opt/agent-tools/harness/claude/node_modules/.bin/claude ]'
check "info file names package, version and bin" bash -c 'set -a; . /usr/local/share/adw/pins/claude-code.env; set +a; node -e "
const i = JSON.parse(require(\"fs\").readFileSync(\"/usr/local/share/adw/harness/claude.json\", \"utf8\"));
process.exit(i.package === process.env.PACKAGE && i.version === process.env.VERSION && i.bin === \"claude\" ? 0 : 1)"'
check "install is root-owned" bash -c '[ "$(stat -c %U /opt/agent-tools/harness/claude)" = root ]'
check "updates disabled" bash -c 'claude doctor 2>&1 | grep -F "DISABLE_UPDATES"'
reportResults
