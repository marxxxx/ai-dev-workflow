#!/usr/bin/env bash
set -e
source dev-container-features-test-lib
# Without the toolstack Feature nothing puts the harness link directory on PATH.
export PATH="/opt/agent-tools/node_modules/.bin:$PATH"

check "codex --version prints the pin" bash -c '. /usr/local/share/adw/pins/codex.env && codex --version | grep -F "$VERSION"'
check "codex is linked without a wrapper" bash -c '[ "$(readlink /opt/agent-tools/node_modules/.bin/codex)" = /opt/agent-tools/harness/codex/node_modules/.bin/codex ]'
check "info file names package, version and bin" bash -c 'set -a; . /usr/local/share/adw/pins/codex.env; set +a; node -e "
const i = JSON.parse(require(\"fs\").readFileSync(\"/usr/local/share/adw/harness/codex.json\", \"utf8\"));
process.exit(i.package === process.env.PACKAGE && i.version === process.env.VERSION && i.bin === \"codex\" ? 0 : 1)"'
check "install is root-owned" bash -c '[ "$(stat -c %U /opt/agent-tools/harness/codex)" = root ]'
reportResults
