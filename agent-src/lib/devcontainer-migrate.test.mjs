import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { migrateComposeText, migrateDevcontainerText } from './workspace-volume.mjs';
import {
  classify, envMap, parseSize, DEV_SERVICE, translate, toLocalEnv, relativize, commentObsoleteEnv, composeDocs,
} from './devcontainer-migrate.mjs';
import { parseJsonc } from './jsonc.mjs';
import { makeTmpRoot } from '../test-helpers.mjs';
import {
  DEVCONTAINER_FILE, DEVCONTAINER_COMPOSE, DEVCONTAINER_DOCKERFILE, adwMounts, workspaceVolumeMount,
} from './constants.mjs';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const SIDECARS_ROOT = path.join(FIXTURES, 'compose-sidecars');

// Real `docker compose config --no-interpolate --format json` output (fixtures/regenerate.mjs),
// with the project directory recorded as /p; `root` puts it back where a test needs files.
function load(file, root = '/p') {
  const text = fs.readFileSync(path.join(FIXTURES, file), 'utf8');
  return JSON.parse(text.replace(/"\/p(?=[/"])/g, JSON.stringify(root).slice(0, -1)));
}
const template = (root) => load('compose-template.json', root);
const dev = (config) => config.services[DEV_SERVICE];
const ALL = { AGENT_DIND: '1', AGENT_CA_DIR: '/c' };

/** The untouched template with extra `KEY=VALUE` entries in the merged environment list. */
function withEnv(extra) {
  const config = template();
  dev(config).environment.push(...Object.entries(extra).map(([k, v]) => `${k}=${v}`));
  return config;
}

/** The untouched template without the dind overlay (what a project without AGENT_DIND gives). */
function withoutDind() {
  const config = template();
  delete config.services.docker;
  const d = dev(config);
  delete d.network_mode;
  delete d.depends_on;
  d.networks = { default: null };
  d.volumes = d.volumes.filter((v) => v.target !== '/run/dind');
  return config;
}

test('classify: the real config shape of an untouched template is all standard', () => {
  const c = classify(template(), { root: '/p', env: ALL });
  assert.deepEqual([c.shape, c.unknown, c.environment, c.masks], ['image', [], {}, []]);
  assert.deepEqual([c.name, c.stack, c.dind, c.certs, c.build], ['fixture-ai', 'generic', true, true, null]);
  assert.deepEqual([c.volumes, c.ports, c.extraHosts, c.shmSize, c.envFiles], [[], [], [], null, []]);
  assert.deepEqual([c.services, c.topVolumes], [{}, {}]);
  assert.equal(c.homeVolume, 'fixture-ai_agent-home');
});

test('classify: the untouched template without overlays is all standard too', () => {
  const config = withoutDind();
  dev(config).volumes = dev(config).volumes.filter((v) => v.target !== '/etc/agent-certs');
  const c = classify(config, { root: '/p', env: {} });
  assert.deepEqual([c.shape, c.unknown, c.dind, c.certs], ['image', [], false, false]);
});

test('classify: environment as a KEY=VALUE list reads like a map', () => {
  assert.deepEqual(envMap(['A=1', 'B=x=y', 'C', 'D=']), { A: '1', B: 'x=y', C: '${C}', D: '' });
  assert.deepEqual(envMap({ A: '1', C: null }), { A: '1', C: '${C}' });
  assert.deepEqual(envMap(undefined), {});
  const c = classify(withEnv({ TZ: 'Europe/Vienna', URL: 'http://a/?b=c' }), { root: '/p', env: ALL });
  assert.deepEqual(c.environment, { TZ: 'Europe/Vienna', URL: 'http://a/?b=c' });
});

test('classify: a bind whose source holds a host variable is unknown', () => {
  const config = template();
  dev(config).volumes.push(
    { type: 'bind', source: '/p/${DATA_DIR}/x', target: '/data', bind: { create_host_path: true } },
    // the short syntax `${CACHE}:/cache` comes back as a "volume" without --no-interpolate's prefix
    { type: 'volume', source: '${CACHE}', target: '/cache', volume: {} },
  );
  const c = classify(config, { root: '/p', env: ALL });
  assert.deepEqual(c.volumes, []);
  assert.equal(c.unknown.length, 2);
  assert.match(c.unknown[0], /^services\.ai-dev-workflow\.volumes: .*\$\{DATA_DIR\}\/x.*\/data.* depends on a host variable/);
  assert.doesNotMatch(c.unknown[0], /\/p\//);
  assert.match(c.unknown[1], /\$\{CACHE\}.* depends on a host variable/);
});

test('classify: shm_size 1gb, 1g and 1073741824 are standard; 2gb is carried', () => {
  for (const v of ['1gb', '1g', '1GB', '1024m', '1048576k', 1073741824, '1073741824']) {
    assert.equal(parseSize(v), 1024 ** 3, String(v));
    const config = template();
    dev(config).shm_size = v;
    assert.equal(classify(config, { root: '/p', env: ALL }).shmSize, null, String(v));
  }
  const config = template();
  dev(config).shm_size = '2gb';
  const c = classify(config, { root: '/p', env: ALL });
  assert.deepEqual([c.shmSize, c.unknown], ['2gb', []]);
  assert.ok(Number.isNaN(parseSize('lots')));
});

test('classify: a standard key keeps its project value; template values are dropped', () => {
  const c = classify(withEnv({ NO_PROXY: 'localhost,db', AZURE_TENANT_ID: '${AZURE_TENANT_ID}', HOST_UID: '1001' }), { root: '/p', env: ALL });
  assert.deepEqual([c.environment, c.unknown], [{ NO_PROXY: 'localhost,db' }, []]);
  const remote = withoutDind();
  dev(remote).environment.push('DOCKER_HOST=tcp://build-host:2375');
  assert.deepEqual(classify(remote, { root: '/p', env: {} }).environment, { DOCKER_HOST: 'tcp://build-host:2375' });
});

test('classify: AGENT_TOOLSTACK_ONLY is dropped', () => {
  const c = classify(withEnv({ AGENT_TOOLSTACK_ONLY: '1' }), { root: '/p', env: ALL });
  assert.deepEqual([c.environment, c.unknown], [{}, []]);
  assert.match(c.resolved.join('\n'), /AGENT_TOOLSTACK_ONLY/);
});

test('classify: sidecars, many masks, ports, extra_hosts, shm_size and own Dockerfile → compose shape', () => {
  const c = classify(load('compose-sidecars.json', SIDECARS_ROOT), { root: SIDECARS_ROOT, env: {} });
  assert.equal(c.shape, 'compose');
  assert.deepEqual(Object.keys(c.services).sort(), ['db', 'db-test']);
  assert.equal(c.masks.length, 13);
  assert.deepEqual(c.unknown, []);
  assert.deepEqual(c.masks[1], {
    target: '/workspace/apps/web/node_modules', volume: 'deps-apps-web', name: 'fixture-ai_deps-apps-web',
  });
  assert.deepEqual([c.stack, c.dind, c.certs, c.shmSize], ['node', true, false, '2gb']);
  assert.deepEqual(c.build, {
    context: SIDECARS_ROOT, dockerfile: '.adw/Dockerfile', args: { PLAYWRIGHT_VERSION: '1.50.0' },
  });
  assert.deepEqual(c.extraHosts, ['host.docker.internal:host-gateway']);
  assert.deepEqual(c.environment, {
    DATABASE_URL: 'postgres://app:app@db:5432/app',
    MAPS_API_KEY: '${MAPS_API_KEY:-}',
    NODE_ENV: 'development',
    TEST_DATABASE_URL: 'postgres://app:app@db-test:5432/app_test',
  });
  assert.deepEqual(c.volumes, [
    { type: 'volume', source: 'pnpm-store', target: '/home/dev/.local/share/pnpm/store', readOnly: false },
  ]);
  assert.deepEqual(Object.keys(c.dependsOn).sort(), ['db', 'db-test']);
  assert.ok(c.topVolumes['db-data'] && c.topVolumes['deps-apps-web'] && c.topVolumes['pnpm-store']);
  for (const v of ['agent-home', 'docker-data', 'docker-socket']) assert.equal(c.topVolumes[v], undefined, v);
});

test('classify: old dotnet template + TZ + certificates + dind → image shape, dind, certs', () => {
  const c = classify(load('compose-dotnet-dind.json'), { root: '/p', env: { AGENT_DIND: '1', AGENT_CA_DIR: '/c', AGENT_IMAGE: 'x' } });
  assert.deepEqual([c.shape, c.stack, c.dind, c.certs], ['image', 'dotnet', true, true]);
  assert.deepEqual(c.environment, { TZ: 'Europe/Vienna' });
  assert.match(c.notes.join('\n'), /AGENT_IMAGE/);
  assert.deepEqual(c.unknown, []);
  assert.equal(c.homeVolume, 'fixture-ai_agent-home');
});

test('classify keeps interpolations as references; no host value is read', () => {
  const c = classify(withEnv({ API_KEY: '${API_KEY}' }), { root: '/p', env: { API_KEY: 'host-secret', AGENT_IMAGE: 'host-image' } });
  assert.equal(c.environment.API_KEY, '${API_KEY}');
  assert.ok(!JSON.stringify(c).includes('host-secret'));
  assert.ok(!JSON.stringify(c).includes('host-image'));
});

test('classify: an unknown dev-service key is reported', () => {
  const config = template();
  dev(config).privileged = true;
  dev(config).cap_add.push('NET_ADMIN');
  const c = classify(config, { root: '/p', env: ALL });
  assert.equal(c.unknown.length, 2);
  assert.match(c.unknown.join('\n'), /services\.ai-dev-workflow\.privileged/);
  assert.match(c.unknown.join('\n'), /services\.ai-dev-workflow\.cap_add.*NET_ADMIN/);
});

test('classify: an unknown top-level key is reported, x- extension fields are a note', () => {
  const config = template();
  config.secrets = { token: { file: './token' } };
  config['x-common'] = { a: 1 };
  const c = classify(config, { root: '/p', env: ALL });
  assert.deepEqual(c.unknown.length, 1);
  assert.match(c.unknown[0], /^secrets/);
  assert.match(c.notes.join('\n'), /x-common/);
});

test('classify: dind ports and extra hosts are resolved, not unknown', () => {
  // the dind overlay `!reset`s them on the dev service and sets them on docker (network_mode conflict)
  const config = load('compose-sidecars.json', SIDECARS_ROOT);
  assert.equal(dev(config).ports, undefined);
  assert.equal(dev(config).extra_hosts, undefined);
  const c = classify(config, { root: SIDECARS_ROOT, env: {} });
  assert.deepEqual(c.ports, ['${WEB_PORT:-3000}:3000', '5173:5173', '127.0.0.1:9229:9229']);
  assert.deepEqual(c.extraHosts, ['host.docker.internal:host-gateway']);
  assert.match(c.resolved.join('\n'), /services\.docker\.ports.*ports move back to the dev container/);
  assert.match(c.resolved.join('\n'), /services\.docker\.extra_hosts.*move back to the dev container/);
  assert.deepEqual(c.unknown, []);
});

test('classify: a port with an interpolation comes as a string and is kept verbatim', () => {
  const config = withoutDind();
  dev(config).ports = ['${PORT:-3000}:3000', '8080:80'];
  const c = classify(config, { root: '/p', env: {} });
  assert.deepEqual([c.ports, c.unknown], [['${PORT:-3000}:3000', '8080:80'], []]);
});

test('classify: a sidecar that leans on a dropped adw part is unknown', () => {
  const config = template();
  config.services.builder = {
    image: 'docker:29-cli',
    network_mode: 'service:docker',
    depends_on: { docker: { condition: 'service_healthy', required: true } },
    volumes: [{ type: 'volume', source: 'docker-socket', target: '/run/dind' }],
  };
  const c = classify(config, { root: '/p', env: ALL });
  assert.equal(c.shape, 'compose');
  const text = c.unknown.join('\n');
  assert.equal(c.unknown.length, 3, text);
  assert.match(text, /services\.builder\.network_mode: service:docker/);
  assert.match(text, /services\.builder\.depends_on: docker/);
  assert.match(text, /services\.builder\.volumes: .*docker-socket/);
});

test('classify: a non-default spec on a standard top-level volume is unknown', () => {
  const config = template();
  config.volumes['docker-data'] = { name: 'fixture-ai_docker-data', driver: 'local', driver_opts: { type: 'none' } };
  config.volumes['agent-home'] = { name: 'shared-home', external: true };
  const c = classify(config, { root: '/p', env: ALL });
  assert.equal(c.unknown.length, 1, c.unknown.join('\n'));
  assert.match(c.unknown[0], /^volumes\.docker-data: driver, driver_opts/);
  assert.equal(c.homeVolume, 'shared-home');
});

test('classify: a dev service without the hardening gets a note', () => {
  const config = withoutDind();
  delete dev(config).cap_drop;
  delete dev(config).security_opt;
  const c = classify(config, { root: '/p', env: {} });
  assert.deepEqual(c.unknown, []);
  assert.match(c.notes.join('\n'), /hardening/);
  assert.doesNotMatch(classify(withoutDind(), { root: '/p', env: {} }).notes.join('\n'), /hardening/);
  const dind = template();
  delete dev(dind).cap_drop;
  assert.doesNotMatch(classify(dind, { root: '/p', env: ALL }).notes.join('\n'), /hardening/);
});

test('classify: a dind overlay that differs from the template beyond ports is unknown', () => {
  const config = template();
  config.services.docker.restart = 'always';
  config.services.docker.environment.push('DOCKER_TLS_CERTDIR=/certs');
  const c = classify(config, { root: '/p', env: ALL });
  assert.equal(c.unknown.length, 2);
  assert.match(c.unknown.join('\n'), /services\.docker\.restart/);
  assert.match(c.unknown.join('\n'), /services\.docker\.environment.*DOCKER_TLS_CERTDIR/);
});

test('classify: a build without ARG BASE_IMAGE is unknown', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adw-classify-'));
  try {
    fs.mkdirSync(path.join(root, '.adw'));
    fs.writeFileSync(path.join(root, '.adw', 'Dockerfile'), 'FROM node:22\nRUN true\n');
    const config = template(root);
    delete dev(config).image;
    dev(config).build = { context: root, dockerfile: '.adw/Dockerfile' };
    const c = classify(config, { root, env: ALL });
    assert.equal(c.unknown.length, 1);
    assert.match(c.unknown[0], /services\.ai-dev-workflow\.build.*ARG BASE_IMAGE/);

    const missing = classify({ ...config, services: { [DEV_SERVICE]: { ...dev(config), build: { context: root, dockerfile: 'nope' } } } }, { root, env: ALL });
    assert.match(missing.unknown.join('\n'), /services\.ai-dev-workflow\.build: nope cannot be read \(ENOENT\)/);

    fs.writeFileSync(path.join(root, '.adw', 'Dockerfile'), 'ARG BASE_IMAGE=marxx/ai-dev-workflow:dotnet-latest\nFROM --platform=linux/amd64 $BASE_IMAGE AS dev\n');
    const ok = classify(config, { root, env: ALL });
    assert.deepEqual([ok.unknown, ok.stack, ok.build.args], [[], 'dotnet', {}]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('classify: a non-adw image without a build is unknown', () => {
  const config = template();
  dev(config).image = 'node:22';
  const c = classify(config, { root: '/p', env: ALL });
  assert.match(c.unknown.join('\n'), /services\.ai-dev-workflow\.image.*node:22/);
});

test('classify: a mask takes the full name of its top-level volume', () => {
  const config = withoutDind();
  dev(config).volumes.push({ type: 'volume', source: 'deps', target: '/workspace/node_modules', volume: {} });
  config.volumes.deps = { name: 'shared-deps' };
  const c = classify(config, { root: '/p', env: {} });
  assert.deepEqual(c.masks, [{ target: '/workspace/node_modules', volume: 'deps', name: 'shared-deps' }]);
  assert.deepEqual(c.topVolumes, { deps: { name: 'shared-deps' } });
});

test('classify: an anonymous volume and a mount option without a mapping are unknown', () => {
  const config = withoutDind();
  dev(config).volumes.push(
    { type: 'volume', target: '/workspace/node_modules', volume: {} },
    { type: 'bind', source: '/p/data', target: '/data', bind: { propagation: 'rshared' } },
  );
  const c = classify(config, { root: '/p', env: {} });
  assert.equal(c.unknown.length, 2);
  assert.match(c.unknown[0], /volume at \/workspace\/node_modules is anonymous/);
  assert.match(c.unknown[1], /\/data.*propagation/);
});

test('classify: a non-default network is unknown in image shape and carried in compose shape', () => {
  const config = withoutDind();
  dev(config).networks = { default: null, corp: null };
  config.networks.corp = { name: 'corp', external: true };
  const image = classify(config, { root: '/p', env: {} });
  assert.equal(image.shape, 'image');
  assert.match(image.unknown.join('\n'), /services\.ai-dev-workflow\.networks.*corp/);
  assert.match(image.unknown.join('\n'), /^networks.*corp/m);

  config.services.cache = { image: 'redis:7', networks: { default: null } };
  const compose = classify(config, { root: '/p', env: {} });
  assert.deepEqual([compose.shape, compose.unknown], ['compose', []]);
  assert.deepEqual(compose.networks, { corp: null });
  assert.deepEqual(compose.topNetworks, { corp: { name: 'corp', external: true } });
});

test('classify: ports, extra_hosts as a map and env_file of the dev service are carried', () => {
  const config = withoutDind();
  Object.assign(dev(config), {
    ports: [
      { mode: 'ingress', protocol: 'tcp', published: '8080', target: 80 },
      { mode: 'ingress', protocol: 'udp', published: '5353', target: 53 },
      { mode: 'ingress', protocol: 'tcp', target: 9000 },
    ],
    extra_hosts: { 'api.local': '10.0.0.1' },
    env_file: [{ path: '/p/.env.dev', required: true }],
  });
  const c = classify(config, { root: '/p', env: {} });
  assert.deepEqual([c.ports, c.extraHosts, c.envFiles, c.unknown], [
    ['8080:80', '5353:53/udp', '9000'], ['api.local:10.0.0.1'], [{ path: '/p/.env.dev', required: true }], [],
  ]);
});

test('classify: a sidecar bind whose source holds a host variable is unknown', () => {
  const config = withoutDind();
  config.services.db = {
    image: 'postgres:17',
    volumes: [{ type: 'bind', source: '/p/${DB_DIR}', target: '/var/lib/postgresql/data' }],
  };
  const c = classify(config, { root: '/p', env: {} });
  assert.equal(c.shape, 'compose');
  assert.match(c.unknown.join('\n'), /services\.db\.volumes: .*\$\{DB_DIR\}.* depends on a host variable/);
});

// ---- translate -------------------------------------------------------------------------------

const features = {
  registry: 'ghcr.io/marxxxx/ai-dev-workflow',
  base: `ghcr.io/marxxxx/ai-dev-workflow/base@sha256:${'a'.repeat(64)}`,
  devcontainerCli: '0.92.0',
  features: Object.fromEntries(['toolstack', 'claude-code', 'codex', 'opencode', 'superpowers', 'serena', 'playwright', 'context7',
    'github-cli', 'tea', 'azure-cli', 'docker-in-docker', 'node-stack', 'dotnet-stack'].map((id) => [id, '1.0.0'])),
};
const fileOf = (files, p) => files.find((f) => f.path === p);
const dcOf = (files) => parseJsonc(fileOf(files, DEVCONTAINER_FILE).content, DEVCONTAINER_FILE);
const ymlOf = (files) => fileOf(files, DEVCONTAINER_COMPOSE).content;

/** Run `fn(root)` with a throwaway project root holding `entries` (relative paths → content). */
function withRoot(entries, fn) {
  const { root, cleanup } = makeTmpRoot();
  try {
    for (const [rel, content] of Object.entries(entries)) {
      fs.mkdirSync(path.join(root, path.dirname(rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), content);
    }
    return fn(root);
  } finally { cleanup(); }
}
const migrate = (config, root, env = {}, extra = {}) => {
  const c = classify(config, { root, env });
  return { c, ...translate(c, { root, features, backend: 'github', ...extra }) };
};
const sidecars = () => migrate(load('compose-sidecars.json', SIDECARS_ROOT), SIDECARS_ROOT);
/** The sidecars fixture without its sidecars: an image-shape project with its own Dockerfile. */
function ownBuild(root) {
  const config = load('compose-sidecars.json', root);
  delete config.services.db;
  delete config.services['db-test'];
  delete dev(config).depends_on.db;
  delete dev(config).depends_on['db-test'];
  return config;
}

test('translate image shape: TZ, certificates Dockerfile, dind Feature, legacy home mount', () => withRoot({}, (root) => {
  const { files, unknown } = migrate(load('compose-dotnet-dind.json', root), root, { AGENT_DIND: '1', AGENT_CA_DIR: '/c' });
  assert.deepEqual(unknown, []);
  assert.deepEqual(files.map((f) => f.path), [DEVCONTAINER_FILE, DEVCONTAINER_DOCKERFILE]);
  const dc = dcOf(files);
  assert.equal(dc.containerEnv.TZ, 'Europe/Vienna');
  assert.equal(dc.build.args.BASE_IMAGE, features.base);
  assert.equal(dc.build.dockerfile, 'Dockerfile');
  assert.equal(dc.image, undefined);
  assert.ok(Object.keys(dc.features).some((k) => k.includes('/docker-in-docker:')));
  assert.ok(Object.keys(dc.features).some((k) => k.includes('/dotnet-stack:')));
  assert.ok(dc.mounts.includes('source=fixture-ai_agent-home,target=/var/lib/adw/legacy-home,type=volume,readonly'));
  assert.deepEqual(dc.runArgs, ['--shm-size=1g']); // dind: no hardening
  assert.match(fileOf(files, DEVCONTAINER_DOCKERFILE).content, /^ARG BASE_IMAGE$/m);
  assert.match(fileOf(files, DEVCONTAINER_FILE).content, /^\/\/ Written by `adw upgrade` from the old compose setup; this file is yours to edit\./m);
}));

test('translate compose shape keeps the compose name, sidecars and depends_on', () => {
  const { files, unknown, notes } = sidecars();
  assert.deepEqual(unknown, []);
  assert.deepEqual(files.map((f) => f.path), [DEVCONTAINER_FILE, DEVCONTAINER_COMPOSE]);
  const yml = ymlOf(files);
  assert.match(yml, /^name: fixture-ai$/m);
  assert.doesNotMatch(yml, /deps-/);
  assert.match(yml, /path: \.\.\/\.adw\/\.env/);
  assert.match(yml, /^ {6}- path: \.\.\/\.adw\/\.env\n {8}required: false$/m);
  assert.match(yml, /^ {4}command: sleep infinity$/m);
  assert.match(yml, /^ {6}context: \.\.$/m);
  assert.match(yml, /^ {6}dockerfile: \.adw\/Dockerfile$/m);
  assert.match(yml, new RegExp(`^ {8}BASE_IMAGE: "${features.base}"$`, 'm'));
  assert.match(yml, /^ {8}PLAYWRIGHT_VERSION: "1\.50\.0"$/m);
  assert.match(yml, /"agent-home:\/var\/lib\/adw\/legacy-home:ro"/);
  assert.match(yml, /^ {2}agent-home:\n {4}name: fixture-ai_agent-home$/m);
  assert.match(yml, /^ {2}db:\n/m);
  assert.match(yml, /^ {2}db-test:\n/m);
  assert.match(yml, /source: \.\.\/db-init$/m);
  assert.match(yml, /^ {4}shm_size: "2gb"$/m);
  assert.ok(!yml.includes(SIDECARS_ROOT)); // no absolute path
  assert.doesNotMatch(yml, /cap_drop/); // dind: no hardening
  const dc = dcOf(files);
  assert.equal(dc.name, 'fixture-ai');
  assert.equal(dc.dockerComposeFile, 'compose.yml');
  assert.equal(dc.service, 'ai-dev-workflow');
  // Only the dev service, as `compose run` did: compose up starts its depends_on, never an unrelated or profiled service.
  assert.deepEqual(dc.runServices, ['ai-dev-workflow']);
  assert.equal(dc.workspaceFolder, '/workspace');
  assert.equal(dc.remoteUser, 'dev');
  assert.equal(dc.containerEnv.CONTEXT7_API_KEY, '${localEnv:CONTEXT7_API_KEY}');
  assert.ok(Object.keys(dc.features).some((k) => k.includes('/node-stack:')));
  assert.equal(dc.runArgs, undefined);
  assert.equal(dc.mounts, undefined);
  assert.equal(dc.image, undefined);
  assert.equal(dc.workspaceMount, undefined);
  assert.deepEqual(notes.filter((n) => !/node_modules volumes are no longer needed/.test(n)), []);
});

test('translate compose shape: the written compose.yml reads back the same in docker compose', (t) => {
  if (spawnSync('docker', ['compose', 'version'], { stdio: 'ignore' }).status !== 0) {
    t.skip('docker compose is not available');
    return;
  }
  withRoot({}, (root) => {
    const { files } = sidecars();
    fs.mkdirSync(path.join(root, '.devcontainer'));
    const file = path.join(root, DEVCONTAINER_COMPOSE);
    fs.writeFileSync(file, ymlOf(files));
    const out = JSON.parse(execFileSync('docker', ['compose', '-f', file, 'config', '--no-interpolate', '--format', 'json'], { encoding: 'utf8' }));
    const real = fs.realpathSync(root);
    const d = out.services[DEV_SERVICE];
    assert.equal(out.name, 'fixture-ai');
    assert.deepEqual(Object.keys(out.services).sort(), ['ai-dev-workflow', 'db', 'db-test']);
    assert.deepEqual(d.build.args, { BASE_IMAGE: features.base, PLAYWRIGHT_VERSION: '1.50.0' });
    assert.equal(fs.realpathSync(d.build.context), real);
    assert.equal(d.build.dockerfile, '.adw/Dockerfile');
    assert.equal(d.command, 'sleep infinity');
    assert.equal(d.shm_size, '2gb');
    assert.deepEqual(d.extra_hosts, ['host.docker.internal:host-gateway']);
    assert.deepEqual(d.ports, ['${WEB_PORT:-3000}:3000', '5173:5173', '127.0.0.1:9229:9229']);
    assert.deepEqual(d.depends_on, {
      db: { condition: 'service_healthy', required: true }, 'db-test': { condition: 'service_healthy', required: true },
    });
    const env = envMap(d.environment);
    assert.equal(env.MAPS_API_KEY, '${MAPS_API_KEY:-}');
    assert.equal(env.DATABASE_URL, 'postgres://app:app@db:5432/app');
    assert.deepEqual(d.env_file.map((e) => [path.resolve(e.path), e.required]), [[path.join(root, '.adw', '.env'), false]]);
    const ws = d.volumes.find((v) => v.target === '/workspace');
    assert.deepEqual([ws.type, ws.source], ['volume', 'workspace']);
    const git = d.volumes.find((v) => v.target === '/var/lib/adw/host.git');
    assert.deepEqual([path.basename(git.source), fs.realpathSync(path.dirname(git.source)), git.read_only], ['.git', real, true]);
    const vol = (target) => d.volumes.find((v) => v.target === target);
    assert.equal(vol('/var/lib/adw/legacy-home').read_only, true);
    assert.equal(vol('/workspace/apps/web/node_modules'), undefined);
    assert.equal(out.volumes['deps-apps-web'], undefined);
    assert.equal(out.volumes['agent-home'].name, 'fixture-ai_agent-home');
    assert.equal(out.volumes['db-data'].name, 'fixture-ai_db-data');
    assert.deepEqual(out.services.db.healthcheck.test, ['CMD-SHELL', 'pg_isready -U app -d app']);
    assert.deepEqual(out.services['db-test'].tmpfs, ['/var/lib/postgresql/data']);
    assert.equal(path.basename(out.services.db.volumes[1].source), 'db-init');
    assert.equal(out.services.db.volumes[1].read_only, true);
  });
});

test('translate: a bind outside the project root is unknown', () => withRoot({ 'data/a': '' }, (root) => {
  const config = withoutDind();
  dev(config).volumes.push(
    { type: 'bind', source: '/srv/data', target: '/data', bind: { create_host_path: true } },
    { type: 'bind', source: 'C:\\Users\\me\\data', target: '/win' },
    { type: 'bind', source: `${root}2/x`, target: '/sibling' },
    { type: 'bind', source: path.join(root, 'data'), target: '/in', read_only: true },
  );
  const { files, unknown } = migrate(config, root);
  assert.equal(unknown.length, 3, unknown.join('\n'));
  assert.match(unknown[0], /bind \/srv\/data is outside the project/);
  assert.match(unknown[1], /bind C:\\Users\\me\\data is outside the project/);
  assert.match(unknown[2], /is outside the project/);
  const text = files.map((f) => f.content).join('\n');
  assert.doesNotMatch(text, /\/srv\/data|Users|sibling/);
  assert.ok(dcOf(files).mounts.includes('source=${localWorkspaceFolder}/data,target=/in,type=bind,readonly'));

  // compose shape: a project service's bind outside the root
  const compose = load('compose-sidecars.json', SIDECARS_ROOT);
  compose.services.db.volumes.push({ type: 'bind', source: '/srv/pg', target: '/backup' });
  const out = migrate(compose, SIDECARS_ROOT);
  assert.equal(out.unknown.length, 1, out.unknown.join('\n'));
  assert.match(out.unknown[0], /^services\.db\.volumes: bind \/srv\/pg is outside the project/);
  assert.doesNotMatch(ymlOf(out.files), /\/srv\/pg/);
}));

test('translate: host-environment references become ${localEnv:…}', () => withRoot({}, (root) => {
  const config = withEnv({
    API_KEY: '${API_KEY}', SHORT: '$SHORT', EMPTY: '${EMPTY:-}', DEF: '${DEF:-dev}', UNSET: '${UNSET-x}',
    PRICE: '$$5', URL: 'http://${HOST}:${PORT:-80}/', PLAIN: 'Europe/Vienna',
  });
  const env = { AGENT_DIND: '1', AGENT_CA_DIR: '/c', API_KEY: 'host-secret', HOST: 'host-name' };
  const { files, unknown, notes } = migrate(config, root, env);
  assert.deepEqual(unknown, []);
  const ce = dcOf(files).containerEnv;
  assert.deepEqual(
    [ce.API_KEY, ce.SHORT, ce.EMPTY, ce.DEF, ce.UNSET, ce.PRICE, ce.URL, ce.PLAIN],
    ['${localEnv:API_KEY}', '${localEnv:SHORT}', '${localEnv:EMPTY}', '${localEnv:DEF:dev}', '${localEnv:UNSET:x}',
      '$5', 'http://${localEnv:HOST}:${localEnv:PORT:80}/', 'Europe/Vienna'],
  );
  assert.match(notes.join('\n'), /DEF.*empty/);
  assert.match(notes.join('\n'), /PORT.*empty/);
  assert.doesNotMatch(notes.join('\n'), /UNSET|EMPTY/);
  const text = files.map((f) => f.content).join('\n');
  assert.ok(!text.includes('host-secret') && !text.includes('host-name'));

  // compose shape keeps every value verbatim; Compose interpolates it
  const compose = load('compose-sidecars.json', SIDECARS_ROOT);
  dev(compose).environment.push('API_KEY=${API_KEY}', 'GUARD=${GUARD:?set GUARD}');
  const out = migrate(compose, SIDECARS_ROOT, { API_KEY: 'host-secret' });
  assert.deepEqual(out.unknown, []);
  assert.match(ymlOf(out.files), /^ {6}API_KEY: "\$\{API_KEY\}"$/m);
  assert.match(ymlOf(out.files), /^ {6}GUARD: "\$\{GUARD:\?set GUARD\}"$/m);
  assert.ok(!JSON.stringify(out.files).includes('host-secret'));
}));

test('toLocalEnv: ${VAR:?msg} has no localEnv form and is unknown in image shape', () => {
  assert.deepEqual(toLocalEnv('plain'), { value: 'plain' });
  assert.deepEqual(toLocalEnv('${A}'), { value: '${localEnv:A}' });
  assert.deepEqual(toLocalEnv('$A_1-x'), { value: '${localEnv:A_1}-x' });
  assert.deepEqual(toLocalEnv('a$$b$'), { value: 'a$b$' });
  assert.equal(toLocalEnv('${A-x}').value, '${localEnv:A:x}');
  assert.ok(toLocalEnv('${A:-x}').note);
  for (const form of ['${VAR:?msg}', '${VAR?msg}', '${VAR:+x}', '${VAR+x}', '${VAR:-${OTHER}}', '${VAR:-a:b}', '${VAR', '${1BAD}']) {
    const r = toLocalEnv(`pre ${form}`, 'environment KEY');
    assert.equal(r.value, undefined, form);
    assert.equal(r.unknown, `environment KEY uses ${form}, which devcontainer.json cannot express`, form);
  }
  withRoot({}, (root) => {
    const { files, unknown } = migrate(withEnv({ GUARD: '${GUARD:?set GUARD}' }), root, ALL);
    assert.deepEqual(unknown, ['services.ai-dev-workflow.environment: environment GUARD uses ${GUARD:?set GUARD}, which devcontainer.json cannot express']);
    assert.equal(dcOf(files).containerEnv.GUARD, undefined);
  });
});

test('relativize: inside the root relative to a directory, outside null', () => {
  assert.equal(relativize('/p/a/b', '/p', '/p/.devcontainer'), '../a/b');
  assert.equal(relativize('/p', '/p', '/p/.devcontainer'), '..');
  assert.equal(relativize('/p/a', '/p', '/p'), 'a');
  assert.equal(relativize('/p', '/p', '/p'), '.');
  assert.equal(relativize('/p2/a', '/p', '/p'), null);
  assert.equal(relativize('/srv', '/p', '/p'), null);
  assert.equal(relativize('relative/x', '/p', '/p'), null);
  assert.equal(relativize('C:\\work\\app\\data', 'C:\\work\\app', 'C:\\work\\app\\.devcontainer'), '../data');
  assert.equal(relativize('c:\\Work\\App\\data', 'C:\\work\\app', 'C:\\work\\app'), 'data');
  assert.equal(relativize('D:\\data', 'C:\\work\\app', 'C:\\work\\app'), null);
  assert.equal(relativize('C:\\data', '/p', '/p'), null);
});

test('translate: other volumes and the legacy home use the full volume names from the config', () => withRoot({}, (root) => {
  const config = withoutDind();
  dev(config).volumes.push(
    { type: 'volume', source: 'deps', target: '/workspace/node_modules', volume: {} },
    { type: 'volume', source: 'cache', target: '/home/dev/.cache', volume: {} },
    { type: 'volume', source: 'seed', target: '/seed', read_only: true, volume: {} },
  );
  Object.assign(config.volumes, {
    deps: { name: 'shared-deps' }, cache: { name: 'fixture-ai_cache' }, seed: { name: 'seed-data', external: true },
    'agent-home': { name: 'shared-home', external: true },
  });
  const { files, unknown } = migrate(config, root, {}, { volumeName: 'shop' });
  assert.deepEqual(unknown, []);
  const { mounts } = dcOf(files);
  assert.deepEqual(mounts, [
    ...adwMounts('shop', ['toolstack']),
    { source: 'fixture-ai_cache', target: '/home/dev/.cache', type: 'volume' },
    'source=seed-data,target=/seed,type=volume,readonly',
    'source=shared-home,target=/var/lib/adw/legacy-home,type=volume,readonly',
  ]);
  // a volume option devcontainer.json cannot carry is reported in image shape
  config.volumes.cache = { name: 'fixture-ai_cache', driver: 'local', driver_opts: { type: 'tmpfs' } };
  assert.match(migrate(config, root).unknown.join('\n'), /^volumes\.cache: driver, driver_opts/);
}));

test('translate: image shape has the shared volumes and both git mounts, no node_modules masks', () => {
  const plain = migrate(withoutDind(), '/p');
  assert.deepEqual(plain.notes.filter((n) => /node_modules volumes are no longer needed/.test(n)), []);
  const config = withoutDind();
  dev(config).volumes.push({ type: 'volume', source: 'deps', target: '/workspace/node_modules', volume: {} });
  config.volumes.deps = {};
  const out = migrate(config, '/p', {}, { volumeName: 'shop' });
  const dc = dcOf(out.files);
  assert.equal(dc.workspaceMount, workspaceVolumeMount('shop'));
  assert.deepEqual(dc.mounts.slice(0, 3), adwMounts('shop', ['toolstack']));
  assert.ok(!dc.mounts.some((m) => m.target?.endsWith('/node_modules')));
  assert.equal(out.notes.filter((n) => /node_modules volumes are no longer needed/.test(n)).length, 1);
  // upgrade has nothing left to do on what the migration wrote
  const again = migrateDevcontainerText(fileOf(out.files, DEVCONTAINER_FILE).content, { volumeName: 'shop' });
  assert.deepEqual([again.changes, again.manual], [[], []]);
});

test('translate: a named volume under /workspace that is no node_modules mask is carried over, in both shapes', () => {
  const config = withoutDind();
  dev(config).volumes.push(
    { type: 'volume', source: 'data', target: '/workspace/data', volume: {} },
    { type: 'volume', source: 'deps', target: '/workspace/node_modules', volume: {} },
  );
  Object.assign(config.volumes, { data: { name: 'fixture-ai_data' }, deps: {} });
  const image = migrate(config, '/p');
  assert.deepEqual(image.c.masks.map((m) => m.target), ['/workspace/node_modules']);
  const mounts = dcOf(image.files).mounts;
  assert.ok(mounts.some((m) => m.source === 'fixture-ai_data' && m.target === '/workspace/data' && m.type === 'volume'));
  assert.ok(!mounts.some((m) => m.target?.endsWith('/node_modules')));
  const note = image.notes.filter((n) => /node_modules volumes are no longer needed/.test(n)).join('\n');
  assert.match(note, /node_modules/);
  assert.doesNotMatch(note, /data/);
  assert.equal(image.notes.filter((n) => /\/workspace\/data stays mounted below \/workspace/.test(n)).length, 1, image.notes.join('\n'));
  assert.deepEqual(migrate(withoutDind(), '/p').notes.filter((n) => /stays mounted below/.test(n)), []);

  config.services.cache = { image: 'redis:7', networks: { default: null } };
  const yml = ymlOf(migrate(config, '/p').files);
  assert.match(yml, /^ {6}- "data:\/workspace\/data"$/m);
  assert.match(yml, /^ {2}data:\n {4}name: fixture-ai_data$/m);
  assert.doesNotMatch(yml, /deps/);
});

test('translate: compose shape mounts workspace, ../.git read-only and the outbox', () => {
  const { files } = sidecars();
  const yml = ymlOf(files);
  assert.match(yml, /^ {6}- "workspace:\/workspace"$/m);
  assert.match(yml, /^ {6}- "\.\.\/\.git:\/var\/lib\/adw\/host\.git:ro"$/m);
  assert.match(yml, /^ {6}- "\.\.\/\.adw\/outbox:\/var\/lib\/adw\/outbox\.git"$/m);
  assert.match(yml, /^ {2}workspace: \{\}$/m);
  assert.doesNotMatch(yml, /deps-/);
  assert.doesNotMatch(yml, /\.\.:\/workspace/);
  const moved = migrateComposeText(yml);
  assert.deepEqual([moved.changes, moved.manual, moved.text === yml], [[], [], true]);
  assert.deepEqual(migrateDevcontainerText(fileOf(files, DEVCONTAINER_FILE).content, { volumeName: 'x' }).changes, []);

  // a volume of the project already called workspace: the new one gets the next free name
  const config = load('compose-sidecars.json', SIDECARS_ROOT);
  config.volumes.workspace = { name: 'fixture-ai_workspace' };
  dev(config).volumes.push({ type: 'volume', source: 'workspace', target: '/data', volume: {} });
  const clash = ymlOf(migrate(config, SIDECARS_ROOT).files);
  assert.match(clash, /^ {6}- "workspace-2:\/workspace"$/m);
  assert.match(clash, /^ {2}workspace-2: \{\}$/m);
  assert.match(clash, /"workspace:\/data"/);
});

test('translate compose shape: no networks: default entries in compose.yml', () => {
  const { files } = sidecars();
  assert.doesNotMatch(ymlOf(files), /networks|default/);

  // a service on another network as well keeps default (listing networks replaces the default one)
  const config = withoutDind();
  dev(config).networks = { default: null, corp: null };
  config.networks.corp = { name: 'corp', external: true };
  config.services.cache = { image: 'redis:7', networks: { default: null, corp: { aliases: ['c'] } } };
  const out = migrate(config, SIDECARS_ROOT);
  const yml = ymlOf(out.files);
  assert.match(yml, /^ {4}networks:\n {6}default: null\n {6}corp: null$/m);
  assert.match(yml, /^ {4}networks:\n {6}default: null\n {6}corp:\n {8}aliases:\n {10}- c$/m);
  assert.match(yml, /^networks:\n {2}corp:\n {4}name: corp\n {4}external: true$/m);
  // without dind the dev service gets the adw hardening
  assert.match(yml, /^ {4}cap_drop:\n {6}- ALL$/m);
  assert.match(yml, /^ {4}security_opt:\n {6}- "no-new-privileges:true"$/m);
  assert.match(yml, /^ {4}image: "ghcr/m);
});

test('translate image shape: ports, extra hosts, shm_size, env_file and the project Dockerfile', () => {
  const root = SIDECARS_ROOT;
  const config = ownBuild(root);
  dev(config).env_file = [{ path: `${root}/.env.dev`, required: true }];
  const { files, unknown, notes } = migrate(config, root);
  assert.equal(unknown.length, 1, unknown.join('\n'));
  assert.match(unknown[0], /^services\.ai-dev-workflow\.env_file: \.env\.dev /);
  assert.deepEqual(files.map((f) => f.path), [DEVCONTAINER_FILE]);
  const dc = dcOf(files);
  // appPort goes to `docker run -p` as written: host IP, defaults (as ${localEnv:…}) and the mapping stay
  assert.deepEqual(dc.appPort, ['${localEnv:WEB_PORT:3000}:3000', '5173:5173', '127.0.0.1:9229:9229']);
  assert.equal(dc.forwardPorts, undefined);
  assert.deepEqual(dc.runArgs, ['--shm-size=2gb', '--add-host=host.docker.internal:host-gateway']);
  assert.deepEqual(dc.build, {
    dockerfile: '../.adw/Dockerfile', context: '..', args: { BASE_IMAGE: features.base, PLAYWRIGHT_VERSION: '1.50.0' },
  });
  assert.equal(dc.image, undefined);
  assert.match(notes.join('\n'), /WEB_PORT.*empty/); // ${WEB_PORT:-3000} loses "empty means unset"
  assert.doesNotMatch(notes.join('\n'), /forwardPorts|appPort/);
});

test('translate image shape: UDP ports and ranges pass to appPort; a port the CLI cannot express is unknown', () => withRoot({}, (root) => {
  const config = withoutDind();
  dev(config).ports = ['5353:5353/udp', '3000-3005:3000-3005', '9000', '${GUARD:?set GUARD}:80'];
  const { files, unknown } = migrate(config, root);
  assert.deepEqual(dcOf(files).appPort, ['5353:5353/udp', '3000-3005:3000-3005', '9000']);
  assert.deepEqual(unknown, ['services.ai-dev-workflow.ports: port ${GUARD:?set GUARD}:80 uses ${GUARD:?set GUARD}, which devcontainer.json cannot express']);
}));

test('translate: an env_file with required: false stays optional in compose shape', () => {
  const config = load('compose-sidecars.json', SIDECARS_ROOT);
  dev(config).env_file = [
    { path: `${SIDECARS_ROOT}/.env.local`, required: false },
    { path: `${SIDECARS_ROOT}/.env.dev`, required: true },
  ];
  const c = classify(config, { root: SIDECARS_ROOT, env: {} });
  assert.deepEqual(c.envFiles, [
    { path: `${SIDECARS_ROOT}/.env.local`, required: false }, { path: `${SIDECARS_ROOT}/.env.dev`, required: true },
  ]);
  const { files, unknown } = translate(c, { root: SIDECARS_ROOT, features, backend: 'github' });
  assert.deepEqual(unknown, []);
  assert.match(ymlOf(files), /^ {4}env_file:\n {6}- path: \.\.\/\.adw\/\.env\n {8}required: false\n {6}- path: \.\.\/\.env\.local\n {8}required: false\n {6}- \.\.\/\.env\.dev$/m);
});

test('translate compose shape: a sidecar build outside the project is left out, no host path written', () => {
  const config = load('compose-sidecars.json', SIDECARS_ROOT);
  config.services.api = { build: { context: '/srv/api', dockerfile: 'Dockerfile' }, networks: { default: null } };
  config.services.web = {
    build: { context: `${SIDECARS_ROOT}/web`, dockerfile: 'Dockerfile', additional_contexts: { shared: '/opt/shared' } },
    networks: { default: null },
  };
  config.services.ok = { build: { context: `${SIDECARS_ROOT}/ok`, dockerfile: 'Dockerfile' }, networks: { default: null } };
  const { files, unknown } = migrate(config, SIDECARS_ROOT);
  assert.equal(unknown.length, 2, unknown.join('\n'));
  assert.match(unknown[0], /^services\.api\.build: the build context \/srv\/api is outside the project, so the build is left out/);
  assert.match(unknown[1], /^services\.web\.build: the build context shared \/opt\/shared is outside the project/);
  const yml = ymlOf(files);
  assert.doesNotMatch(yml, /\/srv\/api|\/opt\/shared/);
  assert.ok(!yml.includes(SIDECARS_ROOT));
  assert.match(yml, /^ {2}ok:\n {4}build:\n {6}context: \.\.\/ok$/m);
});

test('composeDocs: the walk skips build output and survives an unreadable directory', () => withRoot({
  'README.md': 'compose.ai-dev.yml\n',
  'bin/a.md': 'compose.ai-dev.yml\n', 'obj/a.md': 'compose.ai-dev.yml\n', 'target/a.md': 'compose.ai-dev.yml\n',
  '.venv/a.md': 'compose.ai-dev.yml\n', 'dist/a.md': 'compose.ai-dev.yml\n', 'locked/a.md': 'compose.ai-dev.yml\n',
}, (root) => {
  fs.chmodSync(path.join(root, 'locked'), 0o000);
  try {
    const docs = composeDocs(root);
    // root ignores the permission bits, so locked/a.md may show up there
    assert.deepEqual(docs.filter((d) => d !== 'locked/a.md'), ['README.md']);
  } finally { fs.chmodSync(path.join(root, 'locked'), 0o755); }
}));

test('translate: certificates with a project Dockerfile leave it untouched and say which lines to add', () => {
  const root = SIDECARS_ROOT;
  const { files, notes } = migrate(ownBuild(root), root, { AGENT_CA_DIR: '/c' });
  assert.deepEqual(files.map((f) => f.path), [DEVCONTAINER_FILE]);
  const dc = dcOf(files);
  assert.equal(dc.build.dockerfile, '../.adw/Dockerfile');
  assert.equal(dc.build.args.HTTP_PROXY, '${localEnv:HTTP_PROXY}');
  const text = notes.join('\n');
  assert.match(text, /\.adw\/Dockerfile/);
  assert.match(text, /COPY \.devcontainer\/certs\/ \/usr\/local\/share\/ca-certificates\/adw\//);
  assert.match(text, /RUN update-ca-certificates/);
});

test('translate is deterministic', () => {
  assert.deepEqual(sidecars(), sidecars());
  withRoot({}, (root) => {
    const a = migrate(load('compose-dotnet-dind.json', root), root, ALL);
    assert.deepEqual(a, migrate(load('compose-dotnet-dind.json', root), root, ALL));
  });
});

test('commentObsoleteEnv comments exactly the obsolete keys and keeps CRLF', () => {
  const input = [
    'AGENT_IMAGE=marxx/ai-dev-workflow:node', 'AGENT_IMAGE_X=keep', 'export HOST_UID=1000', '# HOST_GID=1000',
    'AGENT_DIND=1', 'CONTEXT7_API_KEY=k', 'PROJECT_ROOT=/p', ' HOST_GID = 1000', '',
  ].join('\r\n');
  const { text, keys } = commentObsoleteEnv(input);
  assert.deepEqual(keys, ['AGENT_IMAGE', 'HOST_UID', 'AGENT_DIND', 'PROJECT_ROOT', 'HOST_GID']);
  const lines = text.split('\r\n');
  assert.equal(lines.length, 9);
  assert.match(lines[0], /^# AGENT_IMAGE=marxx\/ai-dev-workflow:node {2}# obsolete: the dev container is defined in \.devcontainer\/ \(adw \d+\.\d+\.\d+[^)]*\)$/);
  assert.equal(lines[1], 'AGENT_IMAGE_X=keep');
  assert.match(lines[2], /^# export HOST_UID=1000 {2}# obsolete/);
  assert.equal(lines[3], '# HOST_GID=1000');
  assert.equal(lines[5], 'CONTEXT7_API_KEY=k');
  assert.match(lines[7], /^#  HOST_GID = 1000 {2}# obsolete/);
  assert.ok(!text.replace(/\r\n/g, '').includes('\n'));
  assert.deepEqual(commentObsoleteEnv(text), { text, keys: [] });
  assert.equal(commentObsoleteEnv('A=1\nHOST_UID=2\n').text.split('\n')[1].startsWith('# HOST_UID=2'), true);
});

test('composeDocs lists docs naming the compose setup', () => withRoot({
  'README.md': 'Run docker compose -f .adw/compose.yml up\n',
  'docs/dev.md': 'Use `docker compose run ai-dev-workflow bash`.\n',
  'docs/old.md': 'See compose.ai-dev.yml.\n',
  'docs/other.md': 'docker compose up\nai-dev-workflow is separate\n',
  'node_modules/pkg/README.md': 'compose.ai-dev.yml\n',
  'notes.txt': 'compose.ai-dev.yml\n',
}, (root) => {
  assert.deepEqual(composeDocs(root), ['README.md', 'docs/dev.md', 'docs/old.md']);
  if (spawnSync('git', ['--version'], { stdio: 'ignore' }).status !== 0) return;
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', 'README.md', 'docs/old.md'], { cwd: root });
  assert.deepEqual(composeDocs(root), ['README.md', 'docs/old.md']); // tracked files only
}));

// ---- the runner -------------------------------------------------------------------------------

import { composeFilesFor, readComposeConfig, migrateCompose } from './devcontainer-migrate.mjs';

const OLD_LAUNCHER_SH = "#!/bin/sh\n# Project-owned; written once by adw init. Runs a command in this project's agent\nset -eu\n";

test('composeFilesFor: the stack the old launcher used; the host environment wins over .adw/.env', () => withRoot({
  '.adw/compose.certs.yml': 'x', '.adw/compose.dind.yml': 'x', '.adw/compose.dind-certs.yml': 'x',
}, (root) => {
  const f = (name) => path.join(root, '.adw', name);
  assert.deepEqual(composeFilesFor(root, {}), [f('compose.yml')]);
  assert.deepEqual(composeFilesFor(root, { AGENT_CA_DIR: '/c' }), [f('compose.yml'), f('compose.certs.yml')]);
  assert.deepEqual(composeFilesFor(root, { AGENT_DIND: '1' }), [f('compose.yml'), f('compose.dind.yml')]);
  assert.deepEqual(composeFilesFor(root, { AGENT_DIND: '1', AGENT_CA_DIR: '/c' }),
    [f('compose.yml'), f('compose.certs.yml'), f('compose.dind.yml'), f('compose.dind-certs.yml')]);
  fs.mkdirSync(path.join(root, '.adw'), { recursive: true });
  fs.writeFileSync(path.join(root, '.adw', '.env'), 'AGENT_DIND=1\r\nAGENT_CA_DIR="/c"\r\n');
  assert.deepEqual(composeFilesFor(root, {}).length, 4);
  assert.deepEqual(composeFilesFor(root, { AGENT_DIND: '0', AGENT_CA_DIR: '' }), [f('compose.yml')]);
  fs.rmSync(f('compose.dind-certs.yml'));
  assert.deepEqual(composeFilesFor(root, {}), [f('compose.yml'), f('compose.certs.yml'), f('compose.dind.yml')], 'a missing overlay is left out');
}));

test('readComposeConfig runs docker compose config without interpolation and parses its JSON', () => withRoot({ '.adw/compose.dind.yml': 'x' }, (root) => {
  const calls = [];
  const run = (cmd, args) => { calls.push([cmd, ...args]); return { status: 0, stdout: '{"name":"x-ai"}', stderr: '' }; };
  assert.deepEqual(readComposeConfig(root, { AGENT_DIND: '1', ADW_DOCKER: '/bin/fake-docker' }, { run }), { name: 'x-ai' });
  assert.deepEqual(calls, [['/bin/fake-docker', 'compose', '--project-directory', root, '-f', path.join(root, '.adw', 'compose.yml'),
    '-f', path.join(root, '.adw', 'compose.dind.yml'), 'config', '--no-interpolate', '--format', 'json']]);
  assert.equal(readComposeConfig(root, {}, { run: (cmd) => { calls.push(cmd); return { status: 0, stdout: '{}' }; } }) && calls.at(-1), 'docker');
}));

test('readComposeConfig names the stderr tail when docker compose fails', () => withRoot({}, (root) => {
  const stderr = `${Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n')}\nyaml: line 3: did not find expected key\n`;
  assert.throws(() => readComposeConfig(root, {}, { run: () => ({ status: 15, stdout: '', stderr }) }),
    (err) => /^docker compose could not read the old setup: .*yaml: line 3: did not find expected key$/s.test(err.message) && !err.message.includes('line 0\n'));
  assert.throws(() => readComposeConfig(root, {}, { run: () => ({ status: null, error: new Error('spawn docker ENOENT') }) }),
    { message: 'docker compose could not read the old setup: spawn docker ENOENT' });
  assert.throws(() => readComposeConfig(root, {}, { run: () => ({ status: 0, stdout: 'not json' }) }),
    /^Error: docker compose could not read the old setup: /);
}));

test('migrateCompose: none without .adw/compose.yml, and never runs docker then', () => withRoot({}, (root) => {
  const run = () => { throw new Error('docker must not run'); };
  assert.equal(migrateCompose(root, { run, env: {}, features }).status, 'none');
}));

test('migrateCompose: a dry run classifies, plans and writes nothing', () => withRoot({
  '.adw/compose.yml': 'x', '.adw/.env': 'AGENT_DIND=1\n', 'adw.sh': OLD_LAUNCHER_SH,
}, (root) => {
  const run = () => ({ status: 0, stdout: fs.readFileSync(path.join(FIXTURES, 'compose-template.json'), 'utf8').replace(/"\/p(?=[/"])/g, JSON.stringify(root).slice(0, -1)) });
  const r = migrateCompose(root, { dryRun: true, run, env: {}, features });
  assert.equal(r.status, 'migrated');
  assert.deepEqual(r.written, [DEVCONTAINER_FILE, DEVCONTAINER_DOCKERFILE, '.devcontainer/certs/.gitkeep', '.adw/README.md']);
  assert.deepEqual(r.ignored, ['.devcontainer/certs/*', '!.devcontainer/certs/.gitkeep', '.adw/.devcontainer.sha256', '.adw/outbox/*', '!.adw/outbox/.gitkeep']);
  assert.deepEqual(r.deleted, ['.adw/compose.yml', 'adw.sh']);
  assert.deepEqual(r.envKeys, ['AGENT_DIND']);
  assert.deepEqual(r.unknown, []);
  assert.deepEqual(r.carried, []);
  assert.ok(r.standard.length > 0);
  assert.equal(fs.existsSync(path.join(root, '.devcontainer')), false);
  assert.equal(fs.readFileSync(path.join(root, '.adw/.env'), 'utf8'), 'AGENT_DIND=1\n');
}));

test('migrateCompose copies the certificates of AGENT_CA_DIR', () => withRoot({ '.adw/compose.yml': 'x', 'ca/corp.crt': 'PEM' }, (root) => {
  const run = () => ({ status: 0, stdout: fs.readFileSync(path.join(FIXTURES, 'compose-template.json'), 'utf8').replace(/"\/p(?=[/"])/g, JSON.stringify(root).slice(0, -1)) });
  const r = migrateCompose(root, { run, env: { AGENT_CA_DIR: path.join(root, 'ca') }, features });
  assert.equal(r.status, 'migrated');
  assert.deepEqual(r.certs, { copied: ['corp.crt'], removed: [] });
  assert.equal(fs.readFileSync(path.join(root, '.devcontainer/certs/corp.crt'), 'utf8'), 'PEM');
}));

test('migrateCompose: the volumes are named after the project, not after the compose project', () => withRoot({
  '.adw/compose.yml': 'x', '.adw/project.json': '{ "project": { "name": "Shop App" } }',
}, (root) => {
  const r = migrateCompose(root, { run: templateRun(root), env: {}, features });
  assert.equal(r.status, 'migrated');
  const written = parseJsonc(fs.readFileSync(path.join(root, DEVCONTAINER_FILE), 'utf8'), 'x');
  assert.equal(written.workspaceMount, workspaceVolumeMount('shop-app'));
}));

test('migrateCompose: the carried classification names the project-specific parts', () => {
  const run = () => ({ status: 0, stdout: fs.readFileSync(path.join(FIXTURES, 'compose-sidecars.json'), 'utf8').replace(/"\/p(?=[/"])/g, JSON.stringify(SIDECARS_ROOT).slice(0, -1)) });
  // A dry run on the fixture project itself: nothing is written there.
  const r = migrateCompose(SIDECARS_ROOT, { dryRun: true, run, env: {}, features });
  assert.equal(r.status, 'migrated');
  for (const part of ['service db', 'service db-test', 'build .adw/Dockerfile', 'shm_size 2gb']) {
    assert.ok(r.carried.includes(part), `${part} in ${JSON.stringify(r.carried)}`);
  }
  assert.ok(!r.carried.some((p) => /node_modules/.test(p)), JSON.stringify(r.carried)); // the dropped masks are not carried
});

test('migrateCompose: a file the migration would write that exists already stops it; nothing is written', () => withRoot({
  '.adw/compose.yml': 'x', '.adw/.env': 'AGENT_DIND=1\n', '.devcontainer/Dockerfile': 'mine\n',
}, (root) => {
  const run = () => ({ status: 0, stdout: fs.readFileSync(path.join(FIXTURES, 'compose-template.json'), 'utf8').replace(/"\/p(?=[/"])/g, JSON.stringify(root).slice(0, -1)) });
  const r = migrateCompose(root, { run, env: {}, features });
  assert.deepEqual([r.status, r.taken, r.written], ['conflict', [DEVCONTAINER_DOCKERFILE], []]);
  assert.equal(fs.existsSync(path.join(root, DEVCONTAINER_FILE)), false);
  assert.equal(fs.readFileSync(path.join(root, '.adw/.env'), 'utf8'), 'AGENT_DIND=1\n');
}));

test('migrateCompose: conflict next to a devcontainer.json writes nothing and repeats the unknown items', () => withRoot({
  '.adw/compose.yml': 'x', '.devcontainer/devcontainer.json': '{}\n',
}, (root) => {
  const config = template(root);
  dev(config).privileged = true;
  const r = migrateCompose(root, { run: () => ({ status: 0, stdout: JSON.stringify(config) }), env: {}, features });
  assert.equal(r.status, 'conflict');
  assert.match(r.unknown.join('\n'), /services\.ai-dev-workflow\.privileged/);
  assert.equal(fs.readFileSync(path.join(root, DEVCONTAINER_FILE), 'utf8'), '{}\n');
  const broken = migrateCompose(root, { run: () => ({ status: 1, stderr: 'boom' }), env: {}, features });
  assert.deepEqual([broken.status, broken.unknown, broken.notes], ['conflict', [], ['docker compose could not read the old setup: boom']]);
}));

const templateRun = (root, config = template(root)) => () => ({ status: 0, stdout: JSON.stringify(config) });

test('migrateCompose: a migration deletes nothing itself; it lists the old files for the caller', () => withRoot({
  '.adw/compose.yml': 'x', '.adw/compose.dind.yml': 'x', 'adw.sh': OLD_LAUNCHER_SH, 'adw.ps1': '# mine\n',
}, (root) => {
  const r = migrateCompose(root, { run: templateRun(root), env: { AGENT_DIND: '1' }, features });
  assert.equal(r.status, 'migrated');
  assert.deepEqual(r.deleted, ['.adw/compose.yml', '.adw/compose.dind.yml', 'adw.sh']);
  for (const rel of r.deleted) assert.ok(fs.existsSync(path.join(root, rel)), rel);
}));

test('migrateCompose: partial leaves .adw/.env and the old README as they are', () => withRoot({
  '.adw/compose.yml': 'x', '.adw/.env': 'AGENT_DIND=1\n', '.adw/README.md': 'see .adw/compose.yml\n',
}, (root) => {
  const config = template(root);
  dev(config).privileged = true;
  const r = migrateCompose(root, { run: templateRun(root, config), env: {}, features });
  assert.deepEqual([r.status, r.envKeys, r.replaced, r.deleted], ['partial', [], [], []]);
  assert.equal(fs.readFileSync(path.join(root, '.adw/.env'), 'utf8'), 'AGENT_DIND=1\n');
  assert.equal(fs.readFileSync(path.join(root, '.adw/README.md'), 'utf8'), 'see .adw/compose.yml\n');
  assert.deepEqual(r.docs, [], 'the old README is replaced once the migration is finished, not by hand');
}));

test('migrateCompose: none next to a devcontainer.json retires the leftovers once', () => withRoot({
  '.devcontainer/devcontainer.json': '{}\n', '.adw/.env': 'AGENT_DIND=1\nX=1\n', '.adw/README.md': 'see .adw/compose.yml\n',
}, (root) => {
  const run = () => { throw new Error('docker must not run'); };
  const dry = migrateCompose(root, { dryRun: true, run, env: {}, features });
  assert.deepEqual([dry.status, dry.envKeys, dry.replaced], ['none', ['AGENT_DIND'], ['.adw/README.md']]);
  assert.equal(fs.readFileSync(path.join(root, '.adw/.env'), 'utf8'), 'AGENT_DIND=1\nX=1\n');
  const r = migrateCompose(root, { run, env: {}, features });
  assert.deepEqual([r.status, r.envKeys, r.replaced], ['none', ['AGENT_DIND'], ['.adw/README.md']]);
  assert.match(fs.readFileSync(path.join(root, '.adw/.env'), 'utf8'), /^# AGENT_DIND=1 {2}# obsolete.*\nX=1\n$/);
  assert.match(fs.readFileSync(path.join(root, '.adw/README.md'), 'utf8'), /Reopen in Container/);
  const again = migrateCompose(root, { run, env: {}, features });
  assert.deepEqual([again.envKeys, again.replaced, again.written], [[], [], []]);
  fs.rmSync(path.join(root, '.adw/README.md'));
  assert.deepEqual(migrateCompose(root, { run, env: {}, features }).written, [], 'a deleted README stays deleted');
}));

test('migrateCompose: an overlay that exists but was not active gets a note', () => withRoot({
  '.adw/compose.yml': 'x', '.adw/compose.certs.yml': 'x', '.adw/compose.dind.yml': 'x', '.adw/compose.dind-certs.yml': 'x',
}, (root) => {
  const config = withoutDind();
  dev(config).volumes = dev(config).volumes.filter((v) => v.target !== '/etc/agent-certs');
  const text = JSON.stringify(config).replace(/"\/p(?=[/"])/g, JSON.stringify(root).slice(0, -1));
  const r = migrateCompose(root, { run: () => ({ status: 0, stdout: text }), env: {}, features });
  assert.equal(r.status, 'migrated');
  const notes = r.notes.join('\n');
  assert.match(notes, /\.adw\/compose\.dind\.yml was not active for you \(AGENT_DIND is not 1\), so the Dev Container has no docker-in-docker Feature; .*docker-in-docker:1\.0\.0/);
  assert.match(notes, /docker-in-docker:1\.0\.0": \{\} to "features" in \.devcontainer\/devcontainer\.json and remove the hardening from "runArgs" \(--cap-drop=ALL, the --cap-add=… entries and --security-opt=no-new-privileges\)/);
  assert.deepEqual(r.ignored, ['.devcontainer/certs/*', '!.devcontainer/certs/.gitkeep', '.adw/.devcontainer.sha256', '.adw/outbox/*', '!.adw/outbox/.gitkeep'], 'certificates are ignored even without them');
  assert.equal(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), '.devcontainer/certs/*\n!.devcontainer/certs/.gitkeep\n.adw/.devcontainer.sha256\n.adw/outbox/*\n!.adw/outbox/.gitkeep\n');
  assert.match(notes, /\.adw\/compose\.certs\.yml was not active for you \(AGENT_CA_DIR unset\), .*set AGENT_CA_DIR and see \.adw\/README\.md section 4/);
  const active = migrateCompose(root, { dryRun: true, run: templateRun(root), env: { AGENT_DIND: '1', AGENT_CA_DIR: '/nonexistent' }, features });
  assert.doesNotMatch(active.notes.join('\n'), /was not active/);
}));
