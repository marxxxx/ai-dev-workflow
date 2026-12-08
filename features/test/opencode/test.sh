#!/usr/bin/env bash
set -e
source dev-container-features-test-lib
# Without the toolstack Feature nothing puts the harness link directory on PATH.
export PATH="/opt/agent-tools/node_modules/.bin:$PATH"

check "opencode --version prints the pin" bash -c '. /usr/local/share/adw/pins/opencode.env && opencode --version | grep -F "$VERSION"'
check "opencode is linked without a wrapper" bash -c '[ "$(readlink /opt/agent-tools/node_modules/.bin/opencode)" = /opt/agent-tools/harness/opencode/node_modules/.bin/opencode ]'
check "info file names package, version and bin" bash -c 'set -a; . /usr/local/share/adw/pins/opencode.env; set +a; node -e "
const i = JSON.parse(require(\"fs\").readFileSync(\"/usr/local/share/adw/harness/opencode.json\", \"utf8\"));
process.exit(i.package === process.env.PACKAGE && i.version === process.env.VERSION && i.bin === \"opencode\" ? 0 : 1)"'
check "install is root-owned" bash -c '[ "$(stat -c %U /opt/agent-tools/harness/opencode)" = root ]'
check "updates disabled" bash -c '[ "$OPENCODE_DISABLE_AUTOUPDATE" = 1 ]'
reportResults
