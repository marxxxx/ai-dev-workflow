#!/usr/bin/env bash
set -e
source dev-container-features-test-lib

check "using-superpowers skill is present" test -f /opt/superpowers/skills/using-superpowers/SKILL.md
check "Codex plugin manifest is present" test -f /opt/superpowers/.codex-plugin/plugin.json
check "the checkout has no .git" bash -c '[ ! -e /opt/superpowers/.git ]'
check "marketplace links the plugin" bash -c '[ "$(readlink /usr/local/share/adw/codex-marketplace/plugins/superpowers)" = /opt/superpowers ]'
check "marketplace file lists the plugin" node -e '
const m = JSON.parse(require("fs").readFileSync("/usr/local/share/adw/codex-marketplace/.claude-plugin/marketplace.json", "utf8"));
const p = m.plugins.find(entry => entry.name === "superpowers");
process.exit(m.name === "agent-runtime" && p && p.source.path === "./plugins/superpowers" && p.source.source === "local" ? 0 : 1)'
check "plugin marker carries the pinned revision" bash -c 'set -a; . /usr/local/share/adw/pins/superpowers.env; set +a; node -e "
const m = JSON.parse(require(\"fs\").readFileSync(\"/usr/local/share/adw/features.d/superpowers.json\", \"utf8\"));
const p = m.plugin;
process.exit(m.id === \"superpowers\" && p.name === \"superpowers\" && p.path === \"/opt/superpowers\" && p.revision === process.env.SUPERPOWERS_REVISION
  && p.claudeMarketplace === \"superpowers-dev\" && p.codexMarketplace === \"/usr/local/share/adw/codex-marketplace\" ? 0 : 1)"'
reportResults
