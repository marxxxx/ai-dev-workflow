#!/usr/bin/env bash
set -e
source dev-container-features-test-lib

check "vibe --version prints the pin" bash -c '. /usr/local/share/adw/pins/mistral-vibe.env && vibe --version | grep -F "$VERSION"'
check "vibe and vibe-acp are linked into the uv tool bin dir" bash -c 'for b in vibe vibe-acp; do [ "$(readlink /opt/agent-tools/node_modules/.bin/$b)" = /opt/agent-tools/harness/vibe/bin/$b ] || exit 1; done'
check "vibe-app-server is not linked" bash -c '[ ! -e /opt/agent-tools/node_modules/.bin/vibe-app-server ]'
check "info file names package, version and bin" bash -c 'set -a; . /usr/local/share/adw/pins/mistral-vibe.env; set +a; node -e "
const i = JSON.parse(require(\"fs\").readFileSync(\"/usr/local/share/adw/harness/vibe.json\", \"utf8\"));
process.exit(i.package === process.env.PACKAGE && i.version === process.env.VERSION && i.bin === \"vibe\" ? 0 : 1)"'
check "install is root-owned" bash -c '[ "$(stat -c %U /opt/agent-tools/harness/vibe)" = root ] && [ -z "$(find /opt/agent-tools/harness/vibe -perm /022 ! -type l)" ]'
check "vibe is compiled to bytecode at install" bash -c 'find /opt/agent-tools/harness/vibe/tools -path "*/site-packages/vibe/__pycache__/*.pyc" -print -quit | grep -q .'
check "vibe-acp --help exits 0" bash -c 'vibe-acp --help >/dev/null'
check "update checks and telemetry off, tokens in files" bash -c '[ "$VIBE_ENABLE_UPDATE_CHECKS" = false ] && [ "$VIBE_ENABLE_TELEMETRY" = false ] && [ "$VIBE_TOKEN_STORE" = file ]'
check "no uv cache left behind" bash -c '[ ! -e /tmp/adw-mistral-vibe-uv-cache ]'
reportResults
