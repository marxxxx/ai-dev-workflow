#!/usr/bin/env bash
set -e
source dev-container-features-test-lib
export PATH="/opt/agent-tools/node_modules/.bin:$PATH"

check "context7-mcp --help" context7-mcp --help
check "marker forwards CONTEXT7_API_KEY by name" node -e '
const m = JSON.parse(require("fs").readFileSync("/usr/local/share/adw/features.d/context7.json", "utf8"));
const x = m.mcp;
process.exit(m.id === "context7" && x.name === "context7" && x.command === "context7-mcp"
  && JSON.stringify(x.args) === "[]" && JSON.stringify(x.envVars) === JSON.stringify(["CONTEXT7_API_KEY"]) ? 0 : 1)'
reportResults
