#!/usr/bin/env bash
set -e
source dev-container-features-test-lib
export PATH="/opt/agent-tools/node_modules/.bin:$PATH"

check "playwright-mcp --help" playwright-mcp --help
check "Chromium launches" node "$(dirname "$0")/verify-browser.mjs"
check "PLAYWRIGHT_BROWSERS_PATH is a containerEnv" bash -c '[ "$PLAYWRIGHT_BROWSERS_PATH" = /opt/ms-playwright ] && [ -d /opt/ms-playwright ]'
check "marker matches the toolstack contract" node -e '
const m = JSON.parse(require("fs").readFileSync("/usr/local/share/adw/features.d/playwright.json", "utf8"));
const x = m.mcp;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
process.exit(m.id === "playwright" && x.name === "playwright" && x.command === "playwright-mcp"
  && same(x.args, ["--headless", "--browser", "chromium", "--isolated", "--output-dir", "/tmp"])
  && same(x.env, { PLAYWRIGHT_BROWSERS_PATH: "/opt/ms-playwright" }) ? 0 : 1)'
reportResults
