import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classify, envMap, parseSize, DEV_SERVICE } from './devcontainer-migrate.mjs';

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
    ['8080:80', '5353:53/udp', '9000'], ['api.local:10.0.0.1'], ['/p/.env.dev'], [],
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
