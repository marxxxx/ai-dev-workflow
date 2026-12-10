#!/usr/bin/env node
// The generic test composition started the way a project starts it: `devcontainer up` on a fixture project whose
// path holds spaces, then checks through `devcontainer exec`. Needs network (Feature build, MCP health checks).
// Builds the Feature layers on ADW_BASE_IMAGE (default ai-dev-workflow-base:latest); after `node docker/build.mjs`
// they come from the build cache. Removes only what it started: the container and the named volumes it mounted.
//   node docker/tests/devcontainer-smoke.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEVCONTAINER_CLI } from '../build.mjs';
import { prepareFixture } from '../devcontainer-fixture.mjs';

const FEATURES_DIR = fileURLToPath(new URL('../../features', import.meta.url));
const baseImage = process.env.ADW_BASE_IMAGE || 'ai-dev-workflow-base:latest';
const SERVERS = ['serena', 'playwright', 'context7'];
const MASK = '/workspace/apps/web/node_modules';
// The files adw-configure writes; a start that registers nothing new must leave them as they are.
const CONFIG_FILES = '/var/lib/adw/state/managed.json "$HOME/.claude.json" "$HOME/.codex/config.toml" "$HOME"/.config/opencode/opencode.json*';

function spawn(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 1_800_000, maxBuffer: 64 * 1024 * 1024, ...options });
  if (result.error) throw result.error;
  return result;
}

function ok(result, label) {
  assert.equal(result.status, 0, `${label} failed (exit ${result.status}):\n${(result.stderr || '').slice(-4000)}\n${(result.stdout || '').slice(-4000)}`);
  return result.stdout;
}

const docker = args => spawn('docker', args);
const shellQuote = value => `'${value.replaceAll("'", `'\\''`)}'`;

// The `up` result is the last JSON line on stdout.
function up(workspace, extra = []) {
  const result = spawn(DEVCONTAINER_CLI, ['up', '--workspace-folder', workspace, ...extra], { stdio: ['ignore', 'pipe', 'inherit'] });
  const line = result.stdout.trim().split('\n').reverse().find(entry => entry.startsWith('{'));
  const outcome = line ? JSON.parse(line) : {};
  assert.equal(outcome.outcome, 'success', `devcontainer up failed (exit ${result.status}): ${result.stdout.slice(-4000)}`);
  assert.ok(outcome.containerId, 'devcontainer up returned no container id');
  return outcome.containerId;
}

function exec(workspace, script) {
  return spawn(DEVCONTAINER_CLI, ['exec', '--workspace-folder', workspace, 'bash', '-c', script]);
}

function sh(workspace, script, label = script) {
  return ok(exec(workspace, script), label);
}

// The plugin registers its skills asynchronously, so a running server (on the global config adw-configure wrote)
// is asked until brainstorming shows up. Ported from the old docker/verify-agent-config.sh, as in
// features/test/_global/all-three.sh.
const OPENCODE_SKILLS = String.raw`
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
      if (exited !== null) throw new Error('OpenCode server exited (' + exited + '): ' + stderr.trim());
      const listed = spawnSync('opencode', ['--server', 'http://127.0.0.1:' + port, 'api', 'skill.list'], { cwd: '/tmp', env, encoding: 'utf8' });
      if (listed.status === 0) skills = JSON.parse(listed.stdout).data.map(skill => skill.id);
    }
    console.log(JSON.stringify(skills));
  } finally {
    server.kill();
  }
})().catch(error => { console.error(error); process.exit(1); });
`;

function writeFixture(workspace) {
  const configFile = path.join(workspace, '.devcontainer', 'devcontainer.json');
  const config = JSON.parse(readFileSync(configFile, 'utf8'));
  // A project-declared volume masks a host node_modules below the workspace.
  config.mounts = [{ source: 'adw-smoke-deps-${devcontainerId}', target: MASK, type: 'volume' }];
  writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);
  writeFileSync(path.join(workspace, '.mcp.json'), `${JSON.stringify({ mcpServers: { dxdocs: { type: 'http', url: 'https://example.invalid/mcp' } } }, null, 2)}\n`);
  mkdirSync(path.join(workspace, '.codex'));
  writeFileSync(path.join(workspace, '.codex', 'config.toml'), '[mcp_servers.dxdocs]\nurl = "https://example.invalid/mcp"\n');
  const nested = path.join(workspace, 'apps', 'web', 'node_modules');
  mkdirSync(nested, { recursive: true });
  writeFileSync(path.join(nested, 'host-marker'), 'host\n');
  return nested;
}

// The named volumes a container mounts and the image devcontainer built for it (vsc-<fixture>-<hash>-features,
// plus -uid when it adjusted the user's uid), all named after this fixture's unique folder.
function created(id) {
  const inspected = docker(['inspect', '--type', 'container', '--format', '{{json .}}', id]);
  if (inspected.status !== 0) return { volumes: [], images: [] };
  const { Mounts: mounts, Config: { Image: image } } = JSON.parse(inspected.stdout);
  const volumes = mounts.filter(mount => mount.Type === 'volume' && mount.Name).map(mount => mount.Name);
  const images = /^vsc-.*-features(-uid)?$/.test(image) ? [image, image.replace(/-uid$/, '')] : [];
  return { volumes, images };
}

function teardown(containers) {
  const volumes = new Set();
  const images = new Set();
  for (const id of containers) {
    const found = created(id);
    found.volumes.forEach(name => volumes.add(name));
    found.images.forEach(name => images.add(name));
    docker(['rm', '-f', id]);
  }
  for (const name of volumes) {
    const removed = docker(['volume', 'rm', name]);
    if (removed.status !== 0) console.error(`could not remove volume ${name}: ${removed.stderr.trim()}`);
  }
  // Untags only: the Feature layers stay in the build cache.
  for (const name of images) docker(['image', 'rm', name]);
}

const temporary = mkdtempSync(path.join(tmpdir(), 'adw smoke '));
const containers = new Set();
try {
  const workspace = prepareFixture({ stack: 'generic', baseImage, featuresDir: FEATURES_DIR, tmp: temporary });
  const nested = writeFixture(workspace);
  const preserved = ['.mcp.json', '.codex/config.toml'];
  const before = preserved.map(file => readFileSync(path.join(workspace, file), 'utf8'));
  let id = up(workspace);
  containers.add(id);

  // 1. Every harness has the MCP servers of the Features.
  const claudeServers = sh(workspace, 'cd /workspace && claude mcp list', 'claude mcp list');
  for (const name of SERVERS) {
    assert.match(claudeServers, new RegExp(`^${name}: .* - ✔ Connected$`, 'm'), `claude mcp list lacks a connected ${name}:\n${claudeServers}`);
  }
  const codexServers = sh(workspace, 'cd /workspace && codex mcp list', 'codex mcp list');
  for (const name of SERVERS) assert.match(codexServers, new RegExp(`^${name}\\s`, 'm'), `codex mcp list lacks ${name}:\n${codexServers}`);
  const sources = JSON.parse(sh(workspace, 'cd /tmp && opencode --standalone debug config', 'opencode debug config'));
  const resolved = Object.assign({}, ...sources.map(source => source.info?.mcp?.servers ?? {}));
  for (const name of SERVERS) assert.ok(resolved[name], `opencode does not resolve the MCP server ${name}: ${JSON.stringify(sources)}`);
  console.log(`ok: claude, codex and opencode have ${SERVERS.join(', ')}`);

  // 2. Superpowers is loaded in every harness.
  const claudePlugins = JSON.parse(sh(workspace, 'claude plugin list --json'));
  assert.ok(claudePlugins.some(plugin => plugin.id === 'superpowers@superpowers-dev'), `claude plugins: ${JSON.stringify(claudePlugins)}`);
  const codexPlugins = JSON.parse(sh(workspace, 'codex plugin list --json'));
  const codexSuperpowers = codexPlugins.installed?.find(plugin => plugin.pluginId === 'superpowers@agent-runtime');
  assert.ok(codexSuperpowers?.enabled, `codex does not report superpowers@agent-runtime enabled: ${JSON.stringify(codexPlugins)}`);
  const skills = JSON.parse(sh(workspace, `cd /tmp && node -e ${shellQuote(OPENCODE_SKILLS)}`, 'opencode skill.list').trim().split('\n').at(-1));
  assert.ok(skills.includes('brainstorming'), `OpenCode did not register the Superpowers skills: ${skills.join(', ')}`);
  console.log('ok: Superpowers loaded in claude, codex and opencode');

  // 5. The volume over apps/web/node_modules masks the host directory, belongs to dev and never reaches the host.
  sh(workspace, [
    `grep -q " ${MASK} " /proc/self/mountinfo`,
    `test "$(stat -c %U ${MASK})" = dev`,
    `test ! -e ${MASK}/host-marker`,
    `echo container > ${MASK}/container-marker`,
  ].join(' && '), 'node_modules mask');
  assert.deepEqual(readdirSync(nested), ['host-marker'], 'the container volume reached the host node_modules');
  assert.equal(readFileSync(path.join(nested, 'host-marker'), 'utf8'), 'host\n');
  console.log('ok: the node_modules volume masks the host directory and belongs to dev');

  // 3. Logins live in the state volume: a recreated container still has them.
  const login = randomUUID();
  sh(workspace, `printf '%s' ${login} > "$HOME/.codex/auth.json"`, 'write ~/.codex/auth.json');
  id = up(workspace, ['--remove-existing-container']);
  containers.add(id);
  assert.equal(sh(workspace, 'cat "$HOME/.codex/auth.json"', 'read ~/.codex/auth.json'), login, '~/.codex/auth.json did not survive the recreated container');
  console.log('ok: ~/.codex/auth.json survives a recreated container');

  // 4. A second start registers nothing: no config file is written. The checks above ran the harness CLIs, which
  // may touch their own files, so the times are taken only now.
  const mtimes = () => sh(workspace, `stat -L -c '%n %y' ${CONFIG_FILES}`, 'stat config files');
  const first = mtimes();
  ok(docker(['restart', id]), 'docker restart');
  const configured = exec(workspace, 'adw-configure 2>&1');
  ok(configured, 'adw-configure after restart');
  assert.doesNotMatch(configured.stdout, /adw-configure: failed:/, configured.stdout);
  assert.equal(mtimes(), first, 'the second start rewrote a config file');
  console.log('ok: a second start writes no config file');

  preserved.forEach((file, index) => assert.equal(readFileSync(path.join(workspace, file), 'utf8'), before[index], `the start modified ${file}`));
  console.log('devcontainer smoke passed: MCP servers, Superpowers, logins in the state volume, idempotent start, node_modules mask.');
} finally {
  teardown(containers);
  try {
    rmSync(temporary, { recursive: true, force: true });
  } catch (error) {
    console.error(`could not remove ${temporary}: ${error.message}`);
  }
}
