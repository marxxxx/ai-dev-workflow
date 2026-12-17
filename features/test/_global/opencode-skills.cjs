// Exits 0 once OpenCode lists the Superpowers skill brainstorming, 1 otherwise. Ported from the old
// docker/verify-agent-config.sh: the plugin registers its skills asynchronously, so a running server (on the
// global config adw-configure wrote) is asked until brainstorming shows up. A free port each run; a server that
// exits fails at once. Shared by all-harnesses.sh (run from the scenario folder in the container) and
// docker/tests/devcontainer-smoke.mjs (passed to `node -e` through devcontainer exec).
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
