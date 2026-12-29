import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cliDataFolder, devcontainerCli, devcontainerId, dockerExecArgs, launchEnv, overrideConfig, projectContainerExists, projectExec, readDevcontainer, removeDevcontainer, syncProjectCerts, trialIdLabel, uidImageName, upDevcontainer, workspaceMounts, writeInContainer } from './devcontainer.mjs';
import { loadFeaturesConfig } from '../../agent-src/lib/container.mjs';
import { HOST_GIT_MOUNT, HOST_GIT_TARGET, LEGACY_HOME, OUTBOX_MOUNT, OUTBOX_TARGET, OLD_WORKSPACE_VOLUME_MOUNT, adwMounts, workspaceVolumeMount } from '../../agent-src/lib/constants.mjs';

function project(t, config) {
  const root = mkdtempSync(path.join(tmpdir(), 'adw-dc-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, '.devcontainer'));
  if (config) writeFileSync(path.join(root, '.devcontainer', 'devcontainer.json'), `// comment\n${JSON.stringify(config)}\n`);
  return root;
}

const composeDevcontainer = {
  config: { dockerComposeFile: ['compose.yml'], service: 'dev', workspaceFolder: '/workspace', features: { a: {} }, mounts: ['type=volume,target=/x'] },
  dir: '/p/.devcontainer', composeMode: true, services: ['dev', 'mail'],
};

test('devcontainerCli pins the CLI version of features.json', () => {
  const { command, prefix } = devcontainerCli();
  assert.equal(command, 'npx');
  assert.deepEqual(prefix, ['--yes', `@devcontainers/cli@${loadFeaturesConfig().devcontainerCli}`]);
});

test('readDevcontainer reads JSONC and tells the mode; a missing file names init and upgrade', (t) => {
  const root = project(t, { image: 'b' });
  const dc = readDevcontainer(root);
  assert.deepEqual([dc.config, dc.dir, dc.composeMode], [{ image: 'b' }, path.join(root, '.devcontainer'), false]);
  assert.equal(readDevcontainer(project(t, { dockerComposeFile: 'c.yml', service: 's' })).composeMode, true);
  assert.throws(() => readDevcontainer(project(t)), /no \.devcontainer\/devcontainer\.json: run adw init \(an old compose setup: adw upgrade\)/);
});

test('launchEnv puts .adw/.env under the process env', (t) => {
  const root = project(t, { image: 'b' });
  mkdirSync(path.join(root, '.adw'));
  writeFileSync(path.join(root, '.adw', '.env'), 'A=file\nB=file\n');
  assert.deepEqual(launchEnv(root, { A: 'proc' }), { A: 'proc', B: 'file' });
});

test('syncProjectCerts mirrors AGENT_CA_DIR when the Dockerfile copies certs/, else logs', (t) => {
  const root = project(t, { image: 'b' });
  const ca = mkdtempSync(path.join(tmpdir(), 'adw-ca-'));
  t.after(() => rmSync(ca, { recursive: true, force: true }));
  writeFileSync(path.join(ca, 'corp.crt'), 'PEM');
  const logs = [];
  syncProjectCerts({ root, env: {}, log: (s) => logs.push(s) });
  syncProjectCerts({ root, env: { AGENT_CA_DIR: ca }, log: (s) => logs.push(s) });
  assert.equal(logs.length, 1);
  assert.match(logs[0], /does not build from the certificates/);
  writeFileSync(path.join(root, '.devcontainer', 'Dockerfile'), 'COPY certs/ /certs/\n');
  syncProjectCerts({ root, env: { AGENT_CA_DIR: ca }, log: (s) => logs.push(s) });
  assert.deepEqual(readdirSync(path.join(root, '.devcontainer', 'certs')).sort(), ['.gitkeep', 'corp.crt']);
  syncProjectCerts({ root, env: { AGENT_CA_DIR: 'relative' }, log: (s) => logs.push(s) });
  assert.match(logs[1], /is not an existing absolute directory/);
});

test('overrideConfig strips published ports in both modes', () => {
  const { config } = overrideConfig({ config: { image: 'b', features: { a: {} }, runArgs: ['-p', '3000:3000', '--publish=4000:4000', '-p=5000:5000', '--publish', '6000:6000', '--init'], appPort: [3000], build: { dockerfile: 'D' } }, composeMode: false }, { tag: 't', checkout: '/w' });
  assert.deepEqual([config.image, config.features, config.appPort, config.build, config.runArgs], ['t', undefined, undefined, undefined, ['--init']]);
  const { compose } = overrideConfig(composeDevcontainer, { tag: 't', checkout: '/w', composeFile: '/r/c.yml' });
  assert.match(compose, /ports: !reset \[\]/);
  assert.match(compose, /  mail:\n    ports: !reset \[\]/);
  assert.throws(() => overrideConfig({ ...composeDevcontainer, services: undefined }, { tag: 't', checkout: '/w', composeFile: '/r/c.yml' }), /needs its services/);
});

test('overrideConfig: image mode adds the extra mounts to the project\'s', () => {
  const { config, compose } = overrideConfig({ config: { image: 'b', mounts: ['type=volume,target=/a'] }, composeMode: false }, { tag: 't', checkout: '/w', mounts: ['type=bind,source=/s,target=/b'] });
  assert.deepEqual(config.mounts, ['source=/w,target=/workspace,type=bind', 'type=volume,target=/a', 'type=bind,source=/s,target=/b']);
  assert.equal(compose, undefined);
});

test('overrideConfig: compose mode mounts the given checkout at the workspace target', () => {
  const { config, compose } = overrideConfig(composeDevcontainer, { tag: 't', checkout: '/runs/1/work', composeFile: '/r/c.yml' });
  assert.deepEqual(config.dockerComposeFile, [path.resolve('/p/.devcontainer/compose.yml'), '/r/c.yml']);
  assert.equal(config.features, undefined);
  assert.match(compose, /- \/runs\/1\/work:\/workspace/);
  assert.match(compose, /image: t\n    pull_policy: never\n    build: !reset null/);
});

test('overrideConfig: in compose mode the dev service tells the e2e entrypoint that devcontainer up runs it', () => {
  const { compose } = overrideConfig(composeDevcontainer, { tag: 't', checkout: '/w', composeFile: '/r/c.yml' });
  assert.match(compose, /  dev:\n(    .*\n)*    environment:\n      ADW_E2E_DEVCONTAINER_UP: '1'\n/);
  assert.doesNotMatch(compose.split('  mail:')[1], /ADW_E2E_DEVCONTAINER_UP/);
});

// Compose mode keeps the layer's ENTRYPOINT as the container's command, after the CLI ran the Feature entrypoints; its
// postStartCommand runs adw-configure, which a second run from the entrypoint would race.
test('the e2e entrypoint under devcontainer up only runs the command, as dev', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'adw-entry-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path.join(dir, 'gosu'), '#!/bin/sh\nshift\nexec "$@"\n', { mode: 0o755 });
  for (const tool of ['groupmod', 'usermod', 'adw-configure']) writeFileSync(path.join(dir, tool), `#!/bin/sh\necho ${tool} >&2\n`, { mode: 0o755 });
  const script = fileURLToPath(new URL('./image/adw-e2e-entrypoint.sh', import.meta.url));
  const r = spawnSync('sh', [script, 'echo', 'ran'], { encoding: 'utf8',
    env: { PATH: `${dir}${path.delimiter}${process.env.PATH}`, ADW_E2E_DEVCONTAINER_UP: '1', HOST_UID: '4242', HOST_GID: '4242' } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'ran\n');
  assert.equal(r.stderr, '');
});

// What `adw upgrade` (devcontainer-migrate.mjs) writes for an old compose setup: fixed-name project volumes, the old home read-only.
const migratedMounts = [
  { source: 'proj_deps-root', target: '/workspace/node_modules', type: 'volume' },
  { source: 'adw-nm-${devcontainerId}-web', target: '/workspace/web/node_modules', type: 'volume' },
  'source=proj_cache,target=/cache,type=volume,readonly',
  'type=volume,src=proj_data,dst=/data',
  'type=volume,target=/anon',
  { source: '${localWorkspaceFolder}/.env', target: '/workspace/.env', type: 'bind' },
  `source=proj_agent-home,target=${LEGACY_HOME},type=volume,readonly`,
  { source: 'old-home', target: `${LEGACY_HOME}/`, type: 'volume' },
];

test('overrideConfig: image mode masks the old home with an empty tmpfs, and gives every named volume the container\'s devcontainerId', () => {
  const { config } = overrideConfig({ config: { image: 'b', mounts: migratedMounts }, composeMode: false },
    { tag: 't', checkout: '/w', mounts: ['source=/o,target=/o,type=bind'] });
  assert.deepEqual(config.mounts, [
    'source=/w,target=/workspace,type=bind',
    // The user's dev container and the other trials keep theirs; teardown removes the volumes of this devcontainerId.
    { source: 'proj_deps-root-${devcontainerId}', target: '/workspace/node_modules', type: 'volume' },
    { source: 'adw-nm-${devcontainerId}-web', target: '/workspace/web/node_modules', type: 'volume' },
    'source=proj_cache-${devcontainerId},target=/cache,type=volume,readonly',
    'type=volume,src=proj_data-${devcontainerId},dst=/data',
    'type=volume,target=/anon',
    { source: '${localWorkspaceFolder}/.env', target: '/workspace/.env', type: 'bind' },
    // The image's devcontainer.metadata label still carries the project's old-home mounts, and `up` merges mounts by
    // target with this config last: one mask per target, as written, replaces each.
    `type=tmpfs,target=${LEGACY_HOME}`,
    `type=tmpfs,target=${LEGACY_HOME}/`,
    'source=/o,target=/o,type=bind',
  ]);
  // What the migration writes: the one entry on the old home's target is the mask.
  const migrated = overrideConfig({ config: { image: 'b', mounts: [migratedMounts[6]] }, composeMode: false }, { tag: 't', checkout: '/w' });
  assert.deepEqual(migrated.config.mounts, ['source=/w,target=/workspace,type=bind', `type=tmpfs,target=${LEGACY_HOME}`]);
  // A project without mounts gets only the checkout.
  assert.deepEqual(overrideConfig({ config: { image: 'b' }, composeMode: false }, { tag: 't', checkout: '/w' }).config.mounts, ['source=/w,target=/workspace,type=bind']);
});

test('overrideConfig: image mode binds the trial checkout at /workspace and drops the host git and outbox mounts', () => {
  const { config } = overrideConfig({ config: { image: 'b', workspaceMount: '', mounts: [OLD_WORKSPACE_VOLUME_MOUNT, HOST_GIT_MOUNT, OUTBOX_MOUNT, 'type=volume,target=/a'] }, composeMode: false },
    { tag: 't', checkout: '/runs/1/work' });
  // The image's label carries the workspace volume too: the bind on the same target in mounts replaces it.
  assert.equal(config.workspaceMount, '');
  assert.deepEqual(config.mounts.filter((m) => String(m).includes('target=/workspace,')), ['source=/runs/1/work,target=/workspace,type=bind']);
  assert.ok(!config.mounts.some((m) => String(m).includes('adw-workspace-')));
  // The image's label still carries both mounts: an empty tmpfs on each target replaces them, nothing else mounts there.
  assert.deepEqual(config.mounts.filter((m) => [HOST_GIT_TARGET, OUTBOX_TARGET].some((t) => String(m).includes(t))),
    [`type=tmpfs,target=${HOST_GIT_TARGET}`, `type=tmpfs,target=${OUTBOX_TARGET}`]);
  assert.ok(config.mounts.some((m) => String(m).includes('target=/a')));
});

test('overrideConfig: a trial gets none of the volumes the project shares', () => {
  const base = { image: 'b', workspaceMount: workspaceVolumeMount('shop'), mounts: [...adwMounts('shop', ['toolstack', 'dotnet-stack']),
    'source=adw-dind-shop,target=/var/lib/docker,type=volume'] }; // the Docker volume as v0.49 wrote it
  const { config } = overrideConfig({ config: base, composeMode: false }, { tag: 't', checkout: '/runs/1/work' });
  assert.equal(config.workspaceMount, '');
  assert.deepEqual(config.mounts, [
    'source=/runs/1/work,target=/workspace,type=bind',
    'source=adw-state-shop-${devcontainerId},target=/var/lib/adw/state,type=volume',
    'source=adw-dotnet-shop-${devcontainerId},target=/var/cache/adw/dotnet,type=volume',
    'source=adw-dind-shop-${devcontainerId},target=/var/lib/docker,type=volume',
    `type=tmpfs,target=${HOST_GIT_TARGET}`, `type=tmpfs,target=${OUTBOX_TARGET}`,
  ]);
});

test('overrideConfig: compose mode masks the host git and outbox targets with tmpfs', () => {
  const { config, compose } = overrideConfig({ ...composeDevcontainer, config: { ...composeDevcontainer.config, mounts: [HOST_GIT_MOUNT, OUTBOX_MOUNT] } },
    { tag: 't', checkout: '/runs/1/work', composeFile: '/r/c.yml' });
  assert.match(compose, new RegExp(`      - type: tmpfs\\n        target: ${HOST_GIT_TARGET}\\n`));
  assert.match(compose, new RegExp(`      - type: tmpfs\\n        target: ${OUTBOX_TARGET}\\n`));
  assert.deepEqual(config.mounts, []);
});

test('overrideConfig: compose mode masks the old home of the dev service with an empty tmpfs', () => {
  const { config, compose } = overrideConfig({ ...composeDevcontainer, config: { ...composeDevcontainer.config, mounts: migratedMounts } },
    { tag: 't', checkout: '/runs/1/work', composeFile: '/r/c.yml' });
  // Compose merges a service's volumes by target: this one replaces the project's `agent-home:<old home>:ro`.
  assert.match(compose, new RegExp(`    volumes:\\n      - /runs/1/work:/workspace\\n      - type: tmpfs\\n        target: ${LEGACY_HOME}\\n`));
  // The CLI's own compose file comes last: a devcontainer.json mount of the old home would win over the mask, so it goes.
  assert.ok(!config.mounts.some((m) => JSON.stringify(m).includes(LEGACY_HOME)));
  // Compose scopes the named volumes to the trial's compose project already.
  assert.deepEqual(config.mounts[0], migratedMounts[0]);
});

test('mountPoints: object and string mounts in image mode', () => {
  const dc = { dir: '/p/.devcontainer', composeMode: false, config: { mounts: [
    { source: 'nm', target: '/workspace/apps/web/node_modules', type: 'volume' },
    'type=bind,source=${localWorkspaceFolder}/.env.local,target=/workspace/.env.local',
    'type=volume,src=c,dst=/workspace/.cache/',
    'type=volume,source=home,target=/home/agent',
  ] } };
  const { mountPoints: out } = workspaceMounts({ devcontainer: dc, env: {}, exec: () => assert.fail('no docker in image mode'), isFile: (p) => p === '/p/.env.local' });
  assert.deepEqual(out, [{ path: 'apps/web/node_modules', file: false }, { path: '.env.local', file: true }, { path: '.cache', file: false }]);
});

test('workspaceMounts: the dev service volumes and the service names of one docker compose config in compose mode', () => {
  const calls = [];
  const volumes = [
    { type: 'bind', source: '/p', target: '/workspace' },
    { type: 'volume', source: 'nm', target: '/workspace/node_modules' },
    { type: 'bind', source: '/p/.adw/.env', target: '/workspace/.env' },
  ];
  const exec = (cmd, args, opts) => { calls.push({ cmd, args, opts }); return { status: 0, stdout: JSON.stringify({ services: { dev: { volumes }, db: { volumes: [{ type: 'volume', target: '/workspace/db' }] } } }) }; };
  const { mountPoints: out, services } = workspaceMounts({ devcontainer: composeDevcontainer, env: { E: '1' }, exec, isFile: (p) => p === '/p/.adw/.env' });
  assert.deepEqual(out, [{ path: 'node_modules', file: false }, { path: '.env', file: true }]);
  assert.deepEqual(services, ['dev', 'db']);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, ['compose', '-f', path.resolve('/p/.devcontainer/compose.yml'), 'config', '--format', 'json']);
  assert.deepEqual(calls[0].opts.env, { E: '1' });
  assert.throws(() => workspaceMounts({ devcontainer: { ...composeDevcontainer, config: { ...composeDevcontainer.config, service: 'nope' } }, env: {}, exec }), /nope: no such service/);
});

// Records every call; `results(cmd, args)` returns a spawnSync-like result or null (success, empty output).
function recorder(results = () => null) {
  const calls = [];
  const exec = (cmd, args, opts = {}) => { calls.push({ cmd, args, opts }); return results(cmd, args, opts) ?? { status: 0, stdout: '', stderr: '' }; };
  return { calls, exec };
}
const UP_OK = '{"outcome":"success","containerId":"c1","remoteUser":"dev","remoteWorkspaceFolder":"/workspace"}';
const tmpDir = (t) => { const d = mkdtempSync(path.join(tmpdir(), 'adw-up-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };

test('devcontainerId is the CLI\'s ${devcontainerId} of the id label', () => {
  // What @devcontainers/cli 0.92.0 named the volume `adwtest-${devcontainerId}` of `up --id-label adw.e2e.trial=adw-e2e-repo-t1`.
  assert.equal(devcontainerId('adw.e2e.trial=adw-e2e-repo-t1'), '1skjgsqjffr36htkrescts1310j2gm36e3d0b62947hv6uulened');
});

test('uidImageName is the CLI\'s uid image of a workspace folder', { skip: process.platform === 'win32' && 'the recorded name hashes a POSIX path' }, () => {
  // What @devcontainers/cli 0.92.0 tagged for `up --workspace-folder "/tmp/claude-1002/s/423775507775/scratchpad/My Work.Tree"`.
  assert.equal(uidImageName('/tmp/claude-1002/s/423775507775/scratchpad/My Work.Tree'),
    'vsc-mywork.tree-c04334c4cd734adfc4ac4170d8224a7c67b22007756a37889bbd0048690ba63f-uid');
});

test('upDevcontainer: image mode writes the override config and runs up on the checkout with the id label', (t) => {
  const dir = path.join(tmpDir(t), 'containers', 'p1');
  const r = recorder((cmd) => (cmd === 'npx' ? { status: 0, stdout: `log line\n${UP_OK}\n`, stderr: null } : null));
  const out = upDevcontainer({ dir, checkout: '/runs/work', devcontainer: { config: { image: 'b', mounts: ['type=volume,target=/a', HOST_GIT_MOUNT, OUTBOX_MOUNT] }, dir: '/p/.devcontainer', composeMode: false },
    tag: 'adw-e2e:abc', idLabel: 'adw.e2e.trial=p1', composeProject: 'p1', mounts: ['source=/o,target=/o,type=bind'], env: { E: '1' }, exec: r.exec });
  assert.deepEqual(out, { containerId: 'c1', remoteUser: 'dev', remoteWorkspaceFolder: '/workspace' });
  const file = path.join(dir, 'devcontainer.json');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { image: 'adw-e2e:abc', mounts: ['source=/runs/work,target=/workspace,type=bind', 'type=volume,target=/a', `type=tmpfs,target=${HOST_GIT_TARGET}`, `type=tmpfs,target=${OUTBOX_TARGET}`, 'source=/o,target=/o,type=bind'], workspaceMount: '' });
  assert.ok(!existsSync(path.join(dir, 'compose.adw-e2e.yml')));
  assert.equal(r.calls.length, 1);
  const { cmd, args, opts } = r.calls[0];
  const cli = devcontainerCli();
  assert.equal(cmd, cli.command);
  assert.deepEqual(args, [...cli.prefix, 'up', '--workspace-folder', '/runs/work', '--override-config', file, '--id-label', 'adw.e2e.trial=p1',
    '--user-data-folder', cliDataFolder(dir)]);
  assert.deepEqual(opts.env, { E: '1' });
  // The CLI logs on stderr: it streams to the user; stdout carries the result.
  assert.deepEqual(opts.stdio, ['ignore', 'pipe', 'inherit']);
});

test('upDevcontainer: the CLI keeps its files (compose mode: resolved containerEnv) in a private folder of the container', (t) => {
  const dir = path.join(tmpDir(t), 'containers', 'p1');
  const r = recorder((cmd) => (cmd === 'npx' ? { status: 0, stdout: UP_OK } : null));
  // Also a folder an earlier run left with a wider mode.
  mkdirSync(cliDataFolder(dir), { recursive: true, mode: 0o777 });
  chmodSync(cliDataFolder(dir), 0o777);
  upDevcontainer({ dir, checkout: '/runs/p1', devcontainer: composeDevcontainer, tag: 't', idLabel: 'adw.e2e.trial=p1', composeProject: 'p1', env: {}, exec: r.exec });
  const args = r.calls[0].args;
  assert.equal(args[args.indexOf('--user-data-folder') + 1], path.join(dir, 'cli-data'));
  if (process.platform !== 'win32') assert.equal(statSync(cliDataFolder(dir)).mode & 0o777, 0o700); // no POSIX modes on Windows
});

test('upDevcontainer: compose mode names a per-container compose project', (t) => {
  const base = tmpDir(t);
  const r = recorder((cmd) => (cmd === 'npx' ? { status: 0, stdout: UP_OK } : null));
  for (const p of ['adw-e2e-r-1', 'adw-e2e-r-1-judge-1']) {
    upDevcontainer({ dir: path.join(base, p), checkout: `/runs/${p}`, devcontainer: composeDevcontainer, tag: 'adw-e2e:abc',
      idLabel: `adw.e2e.trial=${p}`, composeProject: p, env: { E: '1' }, exec: r.exec });
  }
  const [agent, judge] = r.calls;
  assert.deepEqual(agent.opts.env, { E: '1', COMPOSE_PROJECT_NAME: 'adw-e2e-r-1' });
  assert.deepEqual(judge.opts.env, { E: '1', COMPOSE_PROJECT_NAME: 'adw-e2e-r-1-judge-1' });
  for (const p of ['adw-e2e-r-1', 'adw-e2e-r-1-judge-1']) {
    const composeFile = path.join(base, p, 'compose.adw-e2e.yml');
    const config = JSON.parse(readFileSync(path.join(base, p, 'devcontainer.json'), 'utf8'));
    assert.deepEqual(config.dockerComposeFile, [path.resolve('/p/.devcontainer/compose.yml'), composeFile]);
    assert.match(readFileSync(composeFile, 'utf8'), new RegExp(`- /runs/${p}:/workspace`));
  }
});

test('upDevcontainer: an outcome other than success throws its message', (t) => {
  const dir = tmpDir(t);
  const dc = { config: { image: 'b' }, dir: '/p/.devcontainer', composeMode: false };
  const up = (result) => upDevcontainer({ dir, checkout: '/w', devcontainer: dc, tag: 't', idLabel: 'l=1', composeProject: 'p', env: {}, exec: () => result });
  assert.throws(() => up({ status: 1, stdout: '{"outcome":"error","message":"Command failed: docker build","description":"An error occurred building the image."}\n' }),
    /devcontainer up: Command failed: docker build/);
  assert.throws(() => up({ status: 1, stdout: '', stderr: 'npx: not found' }), /devcontainer up failed \(exit 1\): npx: not found/);
  assert.throws(() => up({ status: 1, stdout: '', stderr: null }), /devcontainer up failed \(exit 1\): see the output above/);
  assert.throws(() => up({ status: null, error: new Error('spawn npx ENOENT') }), /spawn npx ENOENT/);
  assert.throws(() => up({ status: null, signal: 'SIGKILL', stdout: '' }), /devcontainer up failed \(signal SIGKILL\): see the output above/);
});

test('upDevcontainer: Ctrl-C or SIGTERM during up is an interrupt, not a failed up', (t) => {
  const dir = tmpDir(t);
  const dc = { config: { image: 'b' }, dir: '/p/.devcontainer', composeMode: false };
  const up = (result) => upDevcontainer({ dir, checkout: '/w', devcontainer: dc, tag: 't', idLabel: 'l=1', composeProject: 'p', env: {}, exec: () => result });
  for (const [r, signal] of [[{ status: 130, stdout: '' }, 'SIGINT'], [{ status: 143, stdout: '' }, 'SIGTERM'], [{ status: null, signal: 'SIGINT', stdout: '' }, 'SIGINT']]) {
    assert.throws(() => up(r), (e) => e.interrupted === true && e.signal === signal);
  }
});

test('trialIdLabel is the id label of a trial or judge container', () => {
  assert.equal(trialIdLabel('adw-e2e-repo-7-1'), 'adw.e2e.trial=adw-e2e-repo-7-1');
});

test("projectExec: up on the project's own config, then docker exec as its remote user; certificates synced first", (t) => {
  const root = project(t, { image: 'b' });
  mkdirSync(path.join(root, '.adw'));
  writeFileSync(path.join(root, '.adw', '.env'), 'FROM_FILE=1\nAGENT_CA_DIR=relative\n');
  const logs = [];
  const r = recorder((cmd) => (cmd === 'npx' ? { status: 0, stdout: `log\n${UP_OK}\n` } : { status: 0, stdout: 'out' }));
  const out = projectExec({ root, env: { P: '1' }, exec: r.exec, argv: ['gh', 'issue', 'view', '7'], log: (s) => logs.push(s) });
  assert.equal(out.stdout, 'out');
  const cli = devcontainerCli();
  const [up, exec] = r.calls;
  // No override config, no id label: the container ./adw.sh starts, found again by its workspace folder.
  assert.deepEqual([up.cmd, up.args], [cli.command, [...cli.prefix, 'up', '--workspace-folder', root]]);
  assert.deepEqual(up.opts.stdio, ['ignore', 'pipe', 'inherit']);
  assert.equal(up.opts.cwd, root);
  assert.deepEqual(up.opts.env, { P: '1', FROM_FILE: '1', AGENT_CA_DIR: 'relative' });
  assert.deepEqual([exec.cmd, exec.args], ['docker', ['exec', '-u', 'dev', '-w', '/workspace', 'c1', 'gh', 'issue', 'view', '7']]);
  assert.deepEqual(exec.opts.env, up.opts.env);
  assert.equal(exec.opts.stdio, 'pipe');
  assert.equal(r.calls.length, 2);
  // The launcher's certificate step ran (here: its message about the missing certificates Dockerfile).
  assert.match(logs.join('\n'), /does not build from the certificates/);
  projectExec({ root, env: {}, exec: r.exec, argv: ['claude', 'setup-token'], stdio: 'inherit', tty: true, log() {} });
  assert.deepEqual(r.calls[3].args, ['exec', '-i', '-t', '-u', 'dev', '-w', '/workspace', 'c1', 'claude', 'setup-token']);
  assert.equal(r.calls[3].opts.stdio, 'inherit');
});

test('projectExec: a failed up throws its message and execs nothing; an interrupted up is an interrupt', (t) => {
  const root = project(t, { image: 'b' });
  const run = (result) => {
    const r = recorder(() => result);
    try { return projectExec({ root, env: {}, exec: r.exec, argv: ['true'], log() {} }); } finally { assert.equal(r.calls.length, 1); }
  };
  assert.throws(() => run({ status: 1, stdout: '{"outcome":"error","message":"Command failed: docker build"}\n' }), /devcontainer up: Command failed: docker build/);
  assert.throws(() => run({ status: 1, stdout: '', stderr: 'npx: not found' }), /devcontainer up failed \(exit 1\): npx: not found/);
  assert.throws(() => run({ status: 130, stdout: '' }), (e) => e.interrupted === true && e.signal === 'SIGINT');
  assert.throws(() => run({ status: null, signal: 'SIGTERM', stdout: '' }), (e) => e.interrupted === true && e.signal === 'SIGTERM');
});

test("projectContainerExists: a container (also a stopped one) labelled with the project's folder, as up finds it", (t) => {
  const root = project(t, { image: 'b' });
  mkdirSync(path.join(root, '.adw'));
  writeFileSync(path.join(root, '.adw', '.env'), 'DOCKER_HOST=unix:///x.sock\n');
  const r = recorder(() => ({ status: 0, stdout: 'abc\n' }));
  assert.equal(projectContainerExists({ root: `${root}/./`, env: {}, exec: r.exec }), true);
  assert.deepEqual([r.calls[0].cmd, r.calls[0].args], ['docker', ['ps', '-aq', '--filter', `label=devcontainer.local_folder=${root.replace(/^[A-Z]:/, (drive) => drive.toLowerCase())}`]]);
  assert.equal(r.calls[0].opts.env.DOCKER_HOST, 'unix:///x.sock');
  assert.equal(projectContainerExists({ root, env: {}, exec: () => ({ status: 0, stdout: '\n' }) }), false);
  assert.equal(projectContainerExists({ root, env: {}, exec: () => ({ status: 1, stdout: '', stderr: 'no docker' }) }), false);
  assert.equal(projectContainerExists({ root, env: {}, exec: () => ({ status: null, error: new Error('spawn docker ENOENT') }) }), false);
});

test('dockerExecArgs: names without values, settings with values', () => {
  const args = dockerExecArgs({ containerId: 'c1', user: 'dev', workspace: '/workspace', envNames: ['CLAUDE_CODE_OAUTH_TOKEN', 'AZURE_X'] });
  assert.deepEqual(args(['acpx', 'prompt', 'hi']), ['exec', '-u', 'dev', '-w', '/workspace', '-e', 'CLAUDE_CODE_OAUTH_TOKEN', '-e', 'AZURE_X', 'c1', 'acpx', 'prompt', 'hi']);
  assert.deepEqual(args(['opencode', 'run'], { interactive: true, env: { ADW_OPENCODE_CONFIG: '{"a":1}' } }),
    ['exec', '-i', '-u', 'dev', '-w', '/workspace', '-e', 'CLAUDE_CODE_OAUTH_TOKEN', '-e', 'AZURE_X', '-e', 'ADW_OPENCODE_CONFIG={"a":1}', 'c1', 'opencode', 'run']);
  assert.deepEqual(dockerExecArgs({ containerId: 'c2', user: 'u', workspace: '/w' })(['true']), ['exec', '-u', 'u', '-w', '/w', 'c2', 'true']);
});

test('writeInContainer: the content goes by stdin into a 600 file of the user, never on argv', () => {
  const r = recorder();
  writeInContainer({ exec: r.exec, containerId: 'c1', user: 'dev', to: '/home/dev/.codex/auth.json', input: 'SECRET' });
  assert.deepEqual(r.calls[0].args, ['exec', '-i', '-u', 'dev', 'c1', 'sh', '-c', 'umask 077 && mkdir -p "$(dirname "$1")" && cat > "$1"', 'sh', '/home/dev/.codex/auth.json']);
  assert.equal(r.calls[0].opts.input, 'SECRET');
  assert.ok(!r.calls[0].args.join(' ').includes('SECRET'));
  assert.throws(() => writeInContainer({ exec: () => ({ status: 1, stderr: 'no space' }), containerId: 'c1', user: 'dev', to: '/x', input: 'y' }),
    /docker exec failed \(exit 1\): no space/);
});

const inspected = (id, { volumes = [], image = 'adw-e2e:abc' } = {}) => JSON.stringify([{ Id: id, Config: { Image: image },
  Mounts: [...volumes.map((Name) => ({ Type: 'volume', Name, Destination: `/v/${Name}` })), { Type: 'bind', Source: '/runs/work', Destination: '/workspace' }] }]);

test('removeDevcontainer removes a container a failed up left behind, found by its id label', () => {
  const idLabel = 'adw.e2e.trial=p1';
  const id = devcontainerId(idLabel);
  const r = recorder((cmd, args) => {
    if (args[0] === 'ps') return { status: 0, stdout: 'c9\n' };
    if (args[0] === 'inspect') return { status: 0, stdout: inspected('c9', { image: 'vsc-work-0a1b-uid',
      // A volume without this devcontainerId is not the container's own (overrideConfig names every one it mounts): it stays.
      volumes: [`adw-state-${id}`, `adw-nm-${id}-root`, 'proj_agent-home', `adw-state-${devcontainerId('adw.e2e.trial=other')}`] }) };
    return null;
  });
  const warnings = [];
  removeDevcontainer({ composeProject: 'p1', idLabel, checkout: '/runs/work', exec: r.exec, warn: (m) => warnings.push(m) });
  assert.deepEqual(r.calls.map((c) => [c.cmd, ...c.args]), [
    ['docker', 'ps', '-aq', '--no-trunc', '--filter', `label=${idLabel}`],
    ['docker', 'inspect', 'c9'],
    ['docker', 'rm', '-f', '-v', 'c9'],
    ['docker', 'compose', '-p', 'p1', 'down', '-v'],
    ['docker', 'volume', 'rm', `adw-state-${id}`],
    ['docker', 'volume', 'rm', `adw-nm-${id}-root`],
    ['docker', 'image', 'rm', 'vsc-work-0a1b-uid'],
    ['docker', 'image', 'rm', uidImageName('/runs/work')],
  ]);
  assert.deepEqual(warnings, []);
});

test('removeDevcontainer repeats a step that Ctrl-C cut off, but not for ever', () => {
  for (const cut of [{ status: null, signal: 'SIGINT' }, { status: 130 }]) {
    const calls = []; const warnings = [];
    let left = 1;
    const exec = (cmd, args) => { calls.push(args.join(' ')); return args[0] === 'rm' && left-- > 0 ? { stdout: '', stderr: '', ...cut } : { status: 0, stdout: '', stderr: '' }; };
    const remove = () => removeDevcontainer({ containerId: 'c1', exec, warn: (m) => warnings.push(m) });
    remove();
    assert.equal(calls.filter((c) => c === 'rm -f -v c1').length, 2);
    assert.deepEqual(warnings, []);
    left = Infinity; calls.length = 0;
    remove();
    assert.equal(calls.filter((c) => c === 'rm -f -v c1').length, 3);
    assert.equal(warnings.length, 1);
  }
});

test('removeDevcontainer repeats an inspect that Ctrl-C cut off: without it the volumes and the image would stay', () => {
  // As Docker 29.8 ends it then: neither 130 nor a signal.
  const cut = { status: 1, stdout: '[]\n', stderr: 'error during connect: Get "http://%2Fvar%2Frun%2Fdocker.sock/v1.56/containers/c1/json": context canceled' };
  const idLabel = 'adw.e2e.trial=p1';
  const volume = `adw-state-${devcontainerId(idLabel)}`;
  let n = 1;
  const r = recorder((cmd, args) => (args[0] !== 'inspect' ? null : n-- > 0 ? cut
    : { status: 0, stdout: JSON.stringify([{ Config: { Image: 'vsc-work-0a1b-uid' }, Mounts: [{ Type: 'volume', Name: volume }] }]) }));
  removeDevcontainer({ containerId: 'c1', idLabel, exec: r.exec, warn: () => assert.fail('no warning') });
  assert.deepEqual(r.calls.map((c) => c.args.join(' ')).slice(1), ['inspect c1', 'inspect c1', 'rm -f -v c1', `volume rm ${volume}`, 'image rm vsc-work-0a1b-uid']);
  // A container that is gone is no reason to ask again.
  const none = recorder((cmd, args) => (args[0] === 'inspect' ? { status: 1, stdout: '[]\n', stderr: 'Error: No such object: c1' } : null));
  removeDevcontainer({ containerId: 'c1', exec: none.exec, warn: () => assert.fail('no warning') });
  assert.equal(none.calls.filter((c) => c.args[0] === 'inspect').length, 1);
});

test('removeDevcontainer repeats a compose down that Ctrl-C cut off while Docker looked for its plugins', () => {
  // As Docker 29.8 ends it then; a real failure is warned about once.
  for (const cut of [{ status: 125, stderr: "unknown shorthand flag: 'p' in -p" }, { status: 255, stderr: '' }]) {
    for (const [left, downs, warned] of [[1, 2, 0], [Infinity, 3, 1]]) {
      const calls = []; const warnings = []; let n = left;
      const exec = (cmd, args) => { calls.push(args[0]); return args[0] === 'compose' && n-- > 0 ? { stdout: '', ...cut } : { status: 0, stdout: '', stderr: '' }; };
      removeDevcontainer({ composeProject: 'p1', exec, warn: (m) => warnings.push(m) });
      assert.deepEqual([calls.filter((c) => c === 'compose').length, warnings.length], [downs, warned]);
    }
  }
});

test('removeDevcontainer: the checkout\'s uid image goes when up failed before any container, once when inspect found it too', () => {
  const r = recorder((cmd, args) => (args[0] === 'image' ? { status: 1, stderr: `Error response from daemon: No such image: ${args[2]}:latest` } : null));
  removeDevcontainer({ composeProject: 'p1', idLabel: 'l=1', checkout: '/runs/work', exec: r.exec, warn: () => assert.fail('no warning') });
  assert.deepEqual(r.calls.map((c) => c.args.join(' ')), ['ps -aq --no-trunc --filter label=l=1', 'compose -p p1 down -v', `image rm ${uidImageName('/runs/work')}`]);
  const both = recorder((cmd, args) => (args[0] === 'inspect' ? { status: 0, stdout: inspected('c1', { image: uidImageName('/runs/work') }) } : null));
  removeDevcontainer({ containerId: 'c1', idLabel: 'l=1', checkout: '/runs/work', exec: both.exec, warn: () => assert.fail('no warning') });
  assert.deepEqual(both.calls.filter((c) => c.args[0] === 'image').map((c) => c.args[2]), [uidImageName('/runs/work')]);
});

test('removeDevcontainer removes the CLI\'s folder of the container, also when up never ran', (t) => {
  const dir = path.join(tmpDir(t), 'containers', 'p1');
  mkdirSync(path.join(cliDataFolder(dir), 'docker-compose'), { recursive: true });
  writeFileSync(path.join(cliDataFolder(dir), 'docker-compose', 'docker-compose.devcontainer.containerFeatures-1.yml'), 'CONTEXT7_API_KEY: secret');
  writeFileSync(path.join(dir, 'devcontainer.json'), '{}');
  const r = recorder();
  removeDevcontainer({ dir, composeProject: 'p1', idLabel: 'l=1', exec: r.exec, warn: () => assert.fail('no warning') });
  assert.equal(existsSync(cliDataFolder(dir)), false);
  // The override config stays with the run's results: it holds no resolved values.
  assert.equal(existsSync(path.join(dir, 'devcontainer.json')), true);
  removeDevcontainer({ dir: path.join(dir, 'never-up'), idLabel: 'l=1', exec: r.exec, warn: () => assert.fail('no warning') });
});

test('removeDevcontainer: the given container and the labelled ones once each; the layer image stays', () => {
  const r = recorder((cmd, args) => {
    if (args[0] === 'ps') return { status: 0, stdout: 'c1\nc2\n' };
    if (args[0] === 'inspect') return { status: 0, stdout: inspected(args[1]) };
    return null;
  });
  removeDevcontainer({ containerId: 'c1', idLabel: 'l=1', exec: r.exec, warn: () => assert.fail('no warning') });
  assert.deepEqual(r.calls.filter((c) => c.args[0] === 'rm').map((c) => c.args.at(-1)), ['c1', 'c2']);
  assert.ok(!r.calls.some((c) => c.args[0] === 'compose'), 'no compose project given');
  assert.ok(!r.calls.some((c) => c.args[0] === 'image'), 'only the CLI\'s uid image goes');
});

test('removeDevcontainer tolerates containers, volumes and images that are already gone', () => {
  const idLabel = 'adw.e2e.trial=p1';
  const id = devcontainerId(idLabel);
  const gone = { status: 1, stdout: '', stderr: '' };
  const r = recorder((cmd, args) => {
    if (args[0] === 'ps') return { status: 0, stdout: 'c1\n' };
    if (args[0] === 'inspect') return { status: 0, stdout: inspected('c1', { volumes: [`adw-state-${id}`], image: 'vsc-w-1-uid' }) };
    if (args[0] === 'rm') return { ...gone, stderr: 'Error response from daemon: No such container: c1' };
    if (args[0] === 'volume') return { ...gone, stderr: `Error response from daemon: get adw-state-${id}: no such volume` };
    if (args[0] === 'image') return { ...gone, stderr: 'Error response from daemon: No such image: vsc-w-1-uid:latest' };
    return null;
  });
  const warnings = [];
  removeDevcontainer({ containerId: 'c1', composeProject: 'p1', idLabel, exec: r.exec, warn: (m) => warnings.push(m) });
  assert.deepEqual(r.calls.map((c) => c.args[0]), ['ps', 'inspect', 'rm', 'compose', 'volume', 'image']);
  assert.deepEqual(warnings, []);

  // Nothing left at all: an inspect of a gone container finds no volumes, and nothing throws.
  const empty = recorder((cmd, args) => (args[0] === 'inspect' ? { status: 1, stdout: '[]', stderr: 'error: no such object: c1' } : null));
  removeDevcontainer({ containerId: 'c1', composeProject: 'p1', idLabel, exec: empty.exec, warn: (m) => warnings.push(m) });
  assert.deepEqual(empty.calls.map((c) => c.args[0]), ['ps', 'inspect', 'rm', 'compose']);
  assert.deepEqual(warnings, []);
});

test('removeDevcontainer warns on other failures and still runs every step', () => {
  const idLabel = 'adw.e2e.trial=p1';
  const id = devcontainerId(idLabel);
  const r = recorder((cmd, args) => {
    if (args[0] === 'ps') return { status: 1, stdout: '', stderr: 'Cannot connect to the Docker daemon' };
    if (args[0] === 'inspect') return { status: 0, stdout: inspected('c1', { volumes: [`adw-state-${id}`], image: 'vsc-w-1-uid' }) };
    if (args[0] === 'rm') throw new Error('spawn docker EAGAIN');
    if (args[0] === 'volume') return { status: 1, stderr: 'volume is in use' };
    return null;
  });
  const warnings = [];
  removeDevcontainer({ containerId: 'c1', composeProject: 'p1', idLabel, exec: r.exec, warn: (m) => warnings.push(m) });
  assert.deepEqual(r.calls.map((c) => c.args[0]), ['ps', 'inspect', 'rm', 'compose', 'volume', 'image']);
  assert.equal(warnings.length, 3);
  assert.match(warnings[0], /^! docker ps failed: Cannot connect to the Docker daemon/);
  assert.match(warnings[1], /^! docker rm failed: spawn docker EAGAIN/);
  assert.match(warnings[2], /^! docker volume failed: volume is in use/);
});
