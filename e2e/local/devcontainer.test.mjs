import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { devcontainerCli, launchEnv, workspaceMounts, overrideConfig, readDevcontainer, syncProjectCerts } from './devcontainer.mjs';
import { loadFeaturesConfig } from '../../agent-src/lib/container.mjs';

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
  assert.deepEqual(config.mounts, ['type=volume,target=/a', 'type=bind,source=/s,target=/b']);
  assert.equal(compose, undefined);
});

test('overrideConfig: compose mode mounts the given checkout at the workspace target', () => {
  const { config, compose } = overrideConfig(composeDevcontainer, { tag: 't', checkout: '/runs/1/work', composeFile: '/r/c.yml' });
  assert.deepEqual(config.dockerComposeFile, ['/p/.devcontainer/compose.yml', '/r/c.yml']);
  assert.equal(config.features, undefined);
  assert.match(compose, /- \/runs\/1\/work:\/workspace/);
  assert.match(compose, /image: t\n    pull_policy: never\n    build: !reset null/);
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
  assert.deepEqual(calls[0].args, ['compose', '-f', '/p/.devcontainer/compose.yml', 'config', '--format', 'json']);
  assert.deepEqual(calls[0].opts.env, { E: '1' });
  assert.throws(() => workspaceMounts({ devcontainer: { ...composeDevcontainer, config: { ...composeDevcontainer.config, service: 'nope' } }, env: {}, exec }), /nope: no such service/);
});
