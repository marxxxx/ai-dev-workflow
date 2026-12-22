#!/usr/bin/env node
// The devcontainer.json the generator writes for a generic project on the azure-devops backend, started the way a
// project starts it: `devcontainer up` on a fixture project whose path holds spaces, then checks through
// `devcontainer exec`. The config is the generator's own (hardening runArgs, init, workspace volume), only localized: the adw
// Features come from this checkout and the base from ADW_BASE_IMAGE (default ai-dev-workflow-base:latest); after
// `node docker/build.mjs` the layers come from the build cache. Needs network (Feature build, MCP health checks).
// Removes only what it started: the container, the named volumes it mounted and the images devcontainer built.
//   node docker/tests/devcontainer-smoke.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderDevcontainerFiles } from '../../agent-src/lib/container.mjs';
import { DEVCONTAINER_FILE } from '../../agent-src/lib/constants.mjs';
import { DEFAULT_HARNESSES } from '../../agent-src/lib/harnesses.mjs';
import { parseJsonc } from '../../agent-src/lib/jsonc.mjs';
import { ensureHostRemote } from '../../agent-src/container/launch.mjs';
import { DEVCONTAINER_CLI } from '../build.mjs';
import { FIXTURE_ORIGIN, prepareFixture } from '../devcontainer-fixture.mjs';

const FEATURES_DIR = fileURLToPath(new URL('../../features', import.meta.url));
const baseImage = process.env.ADW_BASE_IMAGE || 'ai-dev-workflow-base:latest';
const SERVERS = ['serena', 'playwright', 'context7'];
// The files adw-configure writes; a start that registers nothing new must leave them as they are.
const CONFIG_FILES = '/var/lib/adw/state/managed.json "$HOME/.claude.json" "$HOME/.codex/config.toml" "$HOME"/.config/opencode/opencode.json* '
  + '"$HOME/.vibe/config.toml" "$HOME/.vibe/trusted_folders.toml"';
const MCP_ENV = '/usr/local/share/adw/bin/adw-mcp-env';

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

// What the smoke must remove again: the containers `up` created, the named volumes they mounted and the images
// devcontainer built for them, recorded right after each `up` (a later `--remove-existing-container` deletes the
// container, and docker inspect then no longer names its volumes).
const created = { containers: new Set(), volumes: new Set(), images: new Set() };

// The image devcontainer built for the fixture (vsc-<fixture>-<hash>-features, plus -uid when it adjusted the
// user's uid) is named after this fixture's unique folder.
function record(id) {
  created.containers.add(id);
  const inspected = docker(['inspect', '--type', 'container', '--format', '{{json .}}', id]);
  if (inspected.status !== 0) return;
  const { Mounts: mounts, Config: { Image: image } } = JSON.parse(inspected.stdout);
  for (const mount of mounts) if (mount.Type === 'volume' && mount.Name) created.volumes.add(mount.Name);
  if (/^vsc-.*-features(-uid)?$/.test(image)) [image, image.replace(/-uid$/, '')].forEach(name => created.images.add(name));
}

// The `up` result is the last JSON line on stdout. A failed `up` may still have created the container: its id is
// in the error result, or else found by the label devcontainer puts on it (this fixture's own folder).
function up(workspace, extra = []) {
  const result = spawn(DEVCONTAINER_CLI, ['up', '--workspace-folder', workspace, ...extra], { stdio: ['ignore', 'pipe', 'inherit'] });
  const line = result.stdout.trim().split('\n').reverse().find(entry => entry.startsWith('{'));
  const outcome = line ? JSON.parse(line) : {};
  const labelled = docker(['ps', '-aq', '--no-trunc', '--filter', `label=devcontainer.local_folder=${workspace}`]).stdout.split('\n').filter(Boolean);
  for (const id of new Set([outcome.containerId, ...labelled].filter(Boolean))) record(id);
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

// Shared with the all-harnesses Feature scenario: exits 0 once OpenCode lists brainstorming.
const OPENCODE_SKILLS = readFileSync(new URL('../../features/test/_global/opencode-skills.cjs', import.meta.url), 'utf8');
// Shared with the Feature scenarios: trusts the current folder, without which claude mcp list checks no server.
const CLAUDE_TRUST = readFileSync(new URL('../../features/test/_global/claude-trust-cwd.cjs', import.meta.url), 'utf8');
// Shared with the all-harnesses Feature scenario: exits 0 once vibe-acp reports the folder in argv[2] trusted and offers
// superpowers:brainstorming. Its placeholder key lives only in the vibe-acp process environment.
const VIBE_SESSION = readFileSync(new URL('../../features/test/_global/vibe-session.cjs', import.meta.url), 'utf8');
// Vibe has no `vibe mcp list`: its servers are read with adw-configure's own reader.
const VIBE_SERVERS = `const { readVibeServers } = await import('/usr/local/share/adw/lib/harness-config.mjs');
console.log(JSON.stringify(readVibeServers(process.env.HOME, { VIBE_HOME: process.env.VIBE_HOME })));`;

function writeFixture(workspace) {
  writeFileSync(path.join(workspace, '.mcp.json'), `${JSON.stringify({ mcpServers: { dxdocs: { type: 'http', url: 'https://example.invalid/mcp' } } }, null, 2)}\n`);
  mkdirSync(path.join(workspace, '.codex'));
  writeFileSync(path.join(workspace, '.codex', 'config.toml'), '[mcp_servers.dxdocs]\nurl = "https://example.invalid/mcp"\n');
  // Committed, so the seeded workspace volume holds them as a project's own MCP config.
  gitHost(workspace, 'add', '.mcp.json', '.codex/config.toml');
  gitHost(workspace, '-c', 'commit.gpgsign=false', 'commit', '-m', 'project MCP config');
}

// Git on the fixture folder, independent of the developer's global git config.
function gitHost(workspace, ...args) {
  return ok(spawn('git', ['-C', workspace, '-c', 'user.name=adw smoke', '-c', 'user.email=smoke@example.invalid', ...args]), `git ${args.join(' ')}`);
}

function teardown() {
  for (const id of created.containers) docker(['rm', '-f', id]);
  for (const name of created.volumes) {
    const removed = docker(['volume', 'rm', name]);
    if (removed.status !== 0) console.error(`could not remove volume ${name}: ${removed.stderr.trim()}`);
  }
  // Untags only: the Feature layers stay in the build cache.
  for (const name of created.images) docker(['image', 'rm', name]);
}

const temporary = mkdtempSync(path.join(tmpdir(), 'adw smoke '));
try {
  // Unique: the volumes are named after the project, and a run must not start on those of an aborted one.
  const name = `smoke-${randomUUID()}`;
  const rendered = renderDevcontainerFiles({ name, stack: 'generic', backend: 'azure-devops', harnesses: [...DEFAULT_HARNESSES, 'vibe'] })
    .find(f => f.path === DEVCONTAINER_FILE);
  const config = parseJsonc(rendered.content, DEVCONTAINER_FILE);
  assert.ok(config.init && config.runArgs.includes('--cap-drop=ALL'), `the generated config lacks init or the hardening runArgs: ${rendered.content}`);
  const workspace = prepareFixture({ stack: 'generic', baseImage, featuresDir: FEATURES_DIR, tmp: temporary, config });
  writeFixture(workspace);
  const preserved = ['.mcp.json', '.codex/config.toml'];
  const before = preserved.map(file => readFileSync(path.join(workspace, file), 'utf8'));
  let id = up(workspace);

  // 0. The volumes have the fixed names every tool resolves alike, and replace the per-container ones of the Features.
  const volumes = JSON.parse(ok(docker(['inspect', '--type', 'container', '--format', '{{json .Mounts}}', id]), 'docker inspect'))
    .filter(m => m.Type === 'volume').map(m => `${m.Name} ${m.Destination}`).sort();
  assert.deepEqual(volumes, [`adw-state-${name} /var/lib/adw/state`, `adw-workspace-${name} /workspace`], 'the container mounts other volumes than the fixed names');
  console.log('ok: the workspace and state volumes are named after the project');

  // 1. Every harness has the MCP servers of the Features.
  const claudeServers = sh(workspace, `cd /workspace && node -e ${shellQuote(CLAUDE_TRUST)} && claude mcp list`, 'claude mcp list');
  for (const name of SERVERS) {
    assert.match(claudeServers, new RegExp(`^${name}: .* - ✔ Connected$`, 'm'), `claude mcp list lacks a connected ${name}:\n${claudeServers}`);
  }
  const codexServers = sh(workspace, 'cd /workspace && codex mcp list', 'codex mcp list');
  for (const name of SERVERS) assert.match(codexServers, new RegExp(`^${name}\\s`, 'm'), `codex mcp list lacks ${name}:\n${codexServers}`);
  const sources = JSON.parse(sh(workspace, 'cd /tmp && opencode --standalone debug config', 'opencode debug config'));
  const resolved = Object.assign({}, ...sources.map(source => source.info?.mcp?.servers ?? {}));
  for (const name of SERVERS) assert.ok(resolved[name], `opencode does not resolve the MCP server ${name}: ${JSON.stringify(sources)}`);
  const vibeServers = JSON.parse(sh(workspace, `node --input-type=module -e ${shellQuote(VIBE_SERVERS)}`, 'read the Vibe MCP servers'));
  for (const name of SERVERS) {
    assert.equal(vibeServers[name]?.command, MCP_ENV, `vibe does not start ${name} through adw-mcp-env: ${JSON.stringify(vibeServers)}`);
  }
  console.log(`ok: claude, codex, opencode and vibe have ${SERVERS.join(', ')}`);

  // 2. Superpowers is loaded in every harness.
  const claudePlugins = JSON.parse(sh(workspace, 'claude plugin list --json'));
  assert.ok(claudePlugins.some(plugin => plugin.id === 'superpowers@superpowers-dev'), `claude plugins: ${JSON.stringify(claudePlugins)}`);
  const codexPlugins = JSON.parse(sh(workspace, 'codex plugin list --json'));
  const codexSuperpowers = codexPlugins.installed?.find(plugin => plugin.pluginId === 'superpowers@agent-runtime');
  assert.ok(codexSuperpowers?.enabled, `codex does not report superpowers@agent-runtime enabled: ${JSON.stringify(codexPlugins)}`);
  sh(workspace, `cd /tmp && node -e ${shellQuote(OPENCODE_SKILLS)}`, 'OpenCode lists the Superpowers skill brainstorming');
  assert.equal(sh(workspace, 'readlink -f "$HOME/.vibe/plugins/superpowers"', 'the Vibe superpowers link').trim(), '/opt/superpowers');
  const trusted = sh(workspace, 'cat "$HOME/.vibe/trusted_folders.toml"', 'read the Vibe trusted folders');
  assert.match(trusted, /"\/workspace"/, `/workspace is not a trusted Vibe folder:\n${trusted}`);
  // argv[1] stands for the script path, as in `node vibe-session.cjs /workspace`.
  sh(workspace, `cd /workspace && node -e ${shellQuote(VIBE_SESSION)} vibe-session.cjs /workspace`, 'vibe-acp trusts /workspace and offers superpowers:brainstorming');
  console.log('ok: Superpowers loaded in claude, codex, opencode and vibe; vibe-acp trusts /workspace');

  // 6. The generated hardening holds under the devcontainer CLI: capabilities dropped, no new privileges, an init
  // process; the backend CLI Feature of azure-devops works in that container.
  const { HostConfig: host } = JSON.parse(ok(docker(['inspect', '--type', 'container', '--format', '{{json .}}', id]), 'docker inspect'));
  assert.ok(host.CapDrop?.includes('ALL'), `CapDrop: ${JSON.stringify(host.CapDrop)}`);
  assert.ok(host.SecurityOpt?.includes('no-new-privileges'), `SecurityOpt: ${JSON.stringify(host.SecurityOpt)}`);
  assert.equal(host.Init, true, 'the container runs without an init process');
  sh(workspace, 'az version --output none && az devops --help > /dev/null', 'az with the azure-devops extension');
  console.log('ok: hardening runArgs and init apply; az with the azure-devops extension works');

  // 5. /workspace is a volume seeded from the host repository (mounted read-only), owned by dev, and never reaches the
  // host; work leaves through the outbox push and survives a recreated container.
  const hostHead = gitHost(workspace, 'rev-parse', 'HEAD').trim();
  assert.equal(sh(workspace, 'git -C /workspace rev-parse HEAD', 'workspace HEAD').trim(), hostHead, 'the workspace is not seeded from the host HEAD');
  assert.equal(sh(workspace, 'git -C /workspace symbolic-ref --short HEAD', 'workspace branch').trim(), 'main', 'the host branch is not checked out');
  assert.equal(sh(workspace, 'git -C /workspace remote get-url origin', 'origin url').trim(), FIXTURE_ORIGIN, 'the host origin remote was not copied');
  assert.equal(sh(workspace, 'stat -c %U /workspace', 'workspace owner').trim(), 'dev');
  assert.equal(sh(workspace, 'git -C /workspace remote get-url --push host', 'host push url').trim(), '/var/lib/adw/outbox.git');
  assert.notEqual(exec(workspace, 'touch /var/lib/adw/host.git/x').status, 0, 'the host .git is writable in the container');
  sh(workspace, 'echo container > /workspace/container-marker', 'write into /workspace');
  assert.ok(!existsSync(path.join(workspace, 'container-marker')), 'a file of the workspace volume reached the host folder');
  // An IDE replaces ~/.gitconfig with the host's when it connects (VS Code): the mounts must stay trusted without it.
  sh(workspace, 'printf "[user]\\n\\tname = ide\\n" > ~/.gitconfig && git -C /workspace fetch host', 'fetch from the host after an IDE replaced ~/.gitconfig');
  sh(workspace, 'cd /workspace && git checkout -b smoke && echo smoke > smoke.txt && git add smoke.txt && '
    + 'git -c user.name=smoke -c user.email=smoke@example.invalid -c commit.gpgsign=false commit -m smoke && git push host smoke', 'commit and push to the outbox');
  const smokeHead = sh(workspace, 'git -C /workspace rev-parse HEAD', 'smoke HEAD').trim();
  assert.notEqual(ensureHostRemote(workspace), 'skipped', 'ensureHostRemote did not set up the adw remote');
  gitHost(workspace, 'fetch', 'adw', 'smoke');
  assert.equal(gitHost(workspace, 'rev-parse', 'FETCH_HEAD').trim(), smokeHead, 'the host did not receive the smoke commit from the outbox');
  id = up(workspace, ['--remove-existing-container']);
  assert.equal(sh(workspace, 'git -C /workspace rev-parse smoke', 'smoke after recreate').trim(), smokeHead, 'the smoke commit did not survive the recreated container');
  console.log('ok: the workspace volume is seeded from the host, owned by dev, pushes through the outbox and survives a recreated container');

  // 3. Logins live in the state volume: a recreated container still has them. Vibe keeps its key in ~/.vibe/.env;
  // the marker stands in for one (no key, real or placeholder, is written).
  const login = randomUUID();
  const vibeLogin = `ADW_SMOKE_LOGIN=${randomUUID()}\n`;
  sh(workspace, `printf '%s' ${login} > "$HOME/.codex/auth.json"`, 'write ~/.codex/auth.json');
  sh(workspace, `printf '%s' ${shellQuote(vibeLogin)} > "$HOME/.vibe/.env"`, 'write ~/.vibe/.env');
  id = up(workspace, ['--remove-existing-container']);
  assert.equal(sh(workspace, 'cat "$HOME/.codex/auth.json"', 'read ~/.codex/auth.json'), login, '~/.codex/auth.json did not survive the recreated container');
  assert.equal(sh(workspace, 'cat "$HOME/.vibe/.env"', 'read ~/.vibe/.env'), vibeLogin, '~/.vibe/.env did not survive the recreated container');
  console.log('ok: ~/.codex/auth.json and ~/.vibe/.env survive a recreated container');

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

  preserved.forEach((file, index) => assert.equal(sh(workspace, `cat /workspace/${file}`, `read ${file}`), before[index], `the start modified ${file} in the workspace`));
  console.log('devcontainer smoke passed: generated config, fixed volume names, MCP servers, Superpowers, hardening, logins in the state volume, idempotent start, workspace volume with host seed and outbox push.');
} finally {
  teardown();
  try {
    rmSync(temporary, { recursive: true, force: true });
  } catch (error) {
    console.error(`could not remove ${temporary}: ${error.message}`);
  }
}
