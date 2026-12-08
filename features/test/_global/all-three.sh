#!/usr/bin/env bash
# All three harnesses with Superpowers and the three MCP Features; a second adw-configure writes nothing.
set -e
source dev-container-features-test-lib
source "$(dirname "$0")/lib.sh"

# OpenCode resolves its global config outside the project (--standalone: no background server left behind).
opencode_resolves() {
  local out
  out="$(cd /tmp && opencode --standalone debug config 2>&1)" || { printf '%s\n' "$out"; return 1; }
  node -e '
    const sources = JSON.parse(process.argv[1]);
    const layers = sources.map(source => source.info ?? {});
    const problems = [];
    if (!layers.some(layer => layer.mcp?.servers?.playwright)) problems.push("mcp.servers.playwright not resolved");
    if (!layers.some(layer => layer.plugins?.includes("/opt/superpowers"))) problems.push("plugins lacks /opt/superpowers");
    if (problems.length) { console.error(problems.join("; "), JSON.stringify(sources, null, 2)); process.exit(1); }' "$out"
}

# Ported from docker/verify-agent-config.sh: the plugin registers its skills asynchronously, so a running
# server (on the global config adw-configure wrote) is asked until brainstorming shows up. A free port each
# run; a server that exits fails at once.
opencode_has_superpowers_skills() {
  (cd /tmp && node - <<'NODE'
const { spawn, spawnSync } = require('node:child_process');
(async () => {
  const port = await new Promise((resolve, reject) => {
    const probe = require('node:net').createServer().once('error', reject);
    probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
  });
  const env = { ...process.env, OPENCODE_PASSWORD: require('node:crypto').randomUUID() };
  const server = spawn('opencode', ['serve', '--hostname', '127.0.0.1', '--port', String(port)],
    { cwd: '/tmp', env, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  let exited = null;
  server.stderr.on('data', chunk => { stderr += chunk; });
  server.on('exit', (code, signal) => { exited = signal ?? code; });
  try {
    let skills = [];
    for (let attempt = 0; attempt < 30 && !skills.includes('brainstorming'); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 2000));
      if (exited !== null) throw new Error(`OpenCode server exited (${exited}): ${stderr.trim()}`);
      const listed = spawnSync('opencode', ['--server', `http://127.0.0.1:${port}`, 'api', 'skill.list'], { cwd: '/tmp', env, encoding: 'utf8' });
      if (listed.status === 0) skills = JSON.parse(listed.stdout).data.map(skill => skill.id);
    }
    if (!skills.includes('brainstorming')) throw new Error(`OpenCode did not register Superpowers skills: ${skills.join(', ')}`);
  } finally {
    server.kill();
  }
})().catch(error => { console.error(error); process.exit(1); });
NODE
  )
}

# The text of `codex mcp get` folds env and env_vars into one masked "env:" line; --json tells them apart.
codex_forwards_key() {
  local out
  out="$(codex mcp get context7 --json 2>&1)" || { printf '%s\n' "$out"; return 1; }
  node -e '
    const { transport } = JSON.parse(process.argv[1]);
    if (!transport.env_vars?.includes("CONTEXT7_API_KEY") || Object.hasOwn(transport.env ?? {}, "CONTEXT7_API_KEY")) {
      console.error(JSON.stringify(transport, null, 2)); process.exit(1);
    }' "$out"
}

configured_files() {
  printf '%s\n' /var/lib/adw/state/managed.json "$HOME/.claude.json" "$HOME/.codex/config.toml" "$HOME"/.config/opencode/opencode.json*
}

# The checks above ran the harness CLIs, which may touch their own files; take the times only now.
second_start_writes_nothing() {
  local files before after
  mapfile -t files < <(configured_files)
  before="$(mtimes "${files[@]}")"
  configure_clean
  after="$(mtimes "${files[@]}")"
  [ "$before" = "$after" ] || { printf 'before:\n%s\nafter:\n%s\n' "$before" "$after"; return 1; }
}

check "adw-configure runs without a failure" configure_clean
check "claude mcp list shows serena, playwright and context7" claude_lists serena playwright context7
check "~/.claude.json references CONTEXT7_API_KEY by placeholder" claude_key_by_reference
check "claude has superpowers@superpowers-dev" claude_has_superpowers
check "codex mcp get context7 forwards CONTEXT7_API_KEY as env_vars" codex_forwards_key
check "opencode resolves mcp.servers.playwright and plugins /opt/superpowers" opencode_resolves
check "opencode loads the Superpowers skills (brainstorming)" opencode_has_superpowers_skills
check "the CONTEXT7_API_KEY value is in no config" no_secret_in_configs
check "a second adw-configure leaves managed.json and the harness configs untouched" second_start_writes_nothing

reportResults
