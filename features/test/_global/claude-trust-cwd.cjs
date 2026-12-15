// Marks the current directory as trusted in the Claude config that `claude` reads ($CLAUDE_CONFIG_DIR or ~), as
// accepting the folder trust prompt does: Claude Code 2.1.347 health-checks MCP servers in `claude mcp list` only in
// a trusted folder ("Not checked (folder not trusted; run `claude` here)"). Writes through the ~/.claude.json link
// into the state volume. Shared by lib.sh (run from the scenario folder in the container) and
// docker/tests/devcontainer-smoke.mjs (passed to `node -e` through devcontainer exec).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const file = path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json');
const config = JSON.parse(fs.readFileSync(file, 'utf8'));
((config.projects ??= {})[process.cwd()] ??= {}).hasTrustDialogAccepted = true;
fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
