import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readUpdateMode, pickHarnessVersion, pypiReleases, fetchJsonInNode, newerFeatureVersions, refresh, majorHint } from './refresh.mjs';

const R = 'ghcr.io/marxxxx/ai-dev-workflow';
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const FEATURES = {
  registry: R,
  base: `${R}/base@sha256:${'c'.repeat(64)}`,
  devcontainerCli: '0.92.0',
  features: { toolstack: '1.0.9', 'claude-code': '1.0.1' },
  harnesses: { 'claude-code': { package: '@anthropic-ai/claude-code', version: '2.1.336' } },
};
const NOW = Date.parse('2026-12-14T00:00Z');
const TIME = {
  created: '2020-01-01', modified: '2026-12-13',
  '2.1.330': '2026-12-01', '2.1.340': '2026-12-11', '2.1.346': '2026-12-13', '2.2.0-beta.1': '2026-12-01', '3.0.0': '2026-12-02',
};

const VERSIONS = Object.keys(TIME).filter((k) => /^\d/.test(k));

const devcontainer = (claude = '{}') => [
  '{',
  '  // mine',
  `  "image": "${R}/base@sha256:${A}",`,
  '  "features": {',
  `    "${R}/toolstack:1.0.9": {},`,
  `    "${R}/claude-code:1.0.1": ${claude}, // the harness`,
  '    "ghcr.io/devcontainers/features/node:1": {},',
  '  },',
  '}',
  '',
].join('\n');

function project(text, projectJson) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adw-refresh-'));
  fs.mkdirSync(path.join(root, '.devcontainer'));
  fs.writeFileSync(path.join(root, '.devcontainer', 'devcontainer.json'), text);
  if (projectJson) {
    fs.mkdirSync(path.join(root, '.adw'));
    fs.writeFileSync(path.join(root, '.adw', 'project.json'), JSON.stringify(projectJson));
  }
  return { root, file: path.join(root, '.devcontainer', 'devcontainer.json') };
}

/** A `run` that answers the three lookups with canned output and records every call. */
function fakeRun({ fail = false, latest = '3.0.0' } = {}) {
  const calls = [];
  const run = (cmd, args) => {
    calls.push([cmd, ...args]);
    if (fail) return { status: 1, stdout: '', stderr: `${cmd} failed` };
    if (cmd === 'npx' && args.includes('outdated')) {
      return {
        status: 0,
        stderr: '',
        stdout: JSON.stringify({
          features: {
            [`${R}/toolstack:1.0.9`]: { current: '1.0.9', wanted: '1.0.9', latest: '1.0.10', latestMajor: '1' },
            [`${R}/claude-code:1.0.1`]: { current: '1.0.1', wanted: '1.0.1', latest: '1.0.1', latestMajor: '1' },
            'ghcr.io/devcontainers/features/node:1': { current: '1.6.0', wanted: '1.6.0', latest: '1.7.0', latestMajor: '1' },
          },
        }),
      };
    }
    if (cmd === 'docker') return { status: 0, stderr: '', stdout: JSON.stringify({ mediaType: 'x', digest: `sha256:${B}`, size: 1 }) };
    if (cmd === 'npm') return { status: 0, stderr: '', stdout: JSON.stringify({ time: TIME, 'dist-tags': { latest }, versions: VERSIONS }) };
    return { status: 1, stdout: '', stderr: `unexpected ${cmd}` };
  };
  return { run, calls };
}

const noFetch = (url) => assert.fail(`unexpected fetch ${url}`);
const opts = (run, extra = {}) => ({ run, fetchJson: noFetch, now: NOW, features: FEATURES, log: () => {}, ...extra });

test('readUpdateMode defaults to latest and 2 days', () => {
  assert.deepEqual(readUpdateMode({}), { mode: 'latest', minAgeDays: 2 });
  assert.deepEqual(readUpdateMode(null), { mode: 'latest', minAgeDays: 2 });
  assert.deepEqual(readUpdateMode({ container: { updates: 'pinned' } }), { mode: 'pinned', minAgeDays: 2 });
  assert.deepEqual(readUpdateMode({ container: { harnessMinAgeDays: 0 } }), { mode: 'latest', minAgeDays: 0 });
});

test('readUpdateMode rejects unknown values', () => {
  assert.throws(() => readUpdateMode({ container: { updates: 'lastest' } }),
    { message: '.adw/project.json: container.updates must be "latest" or "pinned" (got "lastest")' });
  assert.throws(() => readUpdateMode({ container: { harnessMinAgeDays: -1 } }),
    { message: '.adw/project.json: container.harnessMinAgeDays must be a number ≥ 0' });
  assert.throws(() => readUpdateMode({ container: { harnessMinAgeDays: '2' } }), /harnessMinAgeDays must be a number/);
});

test('readUpdateMode rejects a container that is not an object', () => {
  for (const container of ['pinned', ['latest'], null, 2]) {
    assert.throws(() => readUpdateMode({ container }), { message: '.adw/project.json: container must be an object' });
  }
});

test('pickHarnessVersion takes the newest old-enough release in the major', () => {
  const args = { time: TIME, versions: VERSIONS, distTags: { latest: '3.0.0' }, major: 2, now: NOW };
  assert.deepEqual(pickHarnessVersion({ ...args, minAgeDays: 2 }), { version: '2.1.340', newerMajor: '3.0.0' });
  assert.deepEqual(pickHarnessVersion({ ...args, minAgeDays: 0 }), { version: '2.1.346', newerMajor: '3.0.0' });
});

test('pickHarnessVersion never goes above the latest dist-tag', () => {
  assert.deepEqual(pickHarnessVersion({ time: TIME, versions: VERSIONS, distTags: { latest: '2.1.330' }, major: 2, minAgeDays: 0, now: NOW }),
    { version: '2.1.330', newerMajor: null });
  assert.equal(pickHarnessVersion({ time: TIME, versions: VERSIONS, distTags: {}, major: 2, minAgeDays: 0, now: NOW }).version, null);
});

test('pickHarnessVersion never picks an unpublished version (in time, not in versions)', () => {
  const versions = VERSIONS.filter((v) => v !== '2.1.346');
  assert.equal(pickHarnessVersion({ time: TIME, versions, distTags: { latest: '3.0.0' }, major: 2, minAgeDays: 0, now: NOW }).version, '2.1.340');
  assert.equal(pickHarnessVersion({ time: TIME, distTags: { latest: '3.0.0' }, major: 2, minAgeDays: 0, now: NOW }).version, null);
});

test('majorHint points at a later adw release, never at a version', () => {
  assert.equal(majorHint('toolstack 2.0.0 is out'), 'toolstack 2.0.0 is out; a later adw release adopts it (npx @strobl_dev/adw@latest upgrade)');
});

test('newerFeatureVersions holds back a new major', () => {
  const outdated = {
    features: {
      [`${R}/toolstack:1.0.9`]: { current: '1.0.9', latest: '2.0.0', latestMajor: '2' },
      [`${R}/codex:1.0.1`]: { current: '1.0.1', latest: '1.0.3', latestMajor: '1' },
      [`${R}/serena:1`]: { current: '1.0.2', latest: '1.0.4', latestMajor: '1' },
      [`${R}/opencode:1.0.1`]: { current: '1.0.1', latest: '1.0.1', latestMajor: '1' },
      'ghcr.io/devcontainers/features/node:1.0.0': { current: '1.0.0', latest: '1.7.0', latestMajor: '1' },
    },
  };
  assert.deepEqual(newerFeatureVersions(outdated, R), {
    changes: [{ id: 'codex', from: '1.0.1', to: '1.0.3' }],
    majors: [{ id: 'toolstack', current: '1.0.9', latest: '2.0.0' }],
  });
});

test('refresh moves Features, base and harnesses and writes once', async () => {
  const { root, file } = project(devcontainer());
  const { run, calls } = fakeRun();
  const result = await refresh(root, opts(run));
  assert.deepEqual(result, {
    mode: 'latest',
    changes: ['toolstack 1.0.9 → 1.0.10', `base sha256:${A.slice(0, 12)}… → sha256:${B.slice(0, 12)}…`, 'claude-code version 2.1.336 → 2.1.340'],
    problems: [],
    majors: ['claude-code 3.0.0 is out'],
  });
  const expected = devcontainer('{ "version": "2.1.340" }').replace('toolstack:1.0.9', 'toolstack:1.0.10').replace(A, B);
  assert.equal(fs.readFileSync(file, 'utf8'), expected);
  assert.deepEqual(calls, [
    ['npx', '--yes', '@devcontainers/cli@0.92.0', 'outdated', '--workspace-folder', root, '--output-format', 'json'],
    ['docker', 'buildx', 'imagetools', 'inspect', `${R}/base:latest`, '--format', '{{json .Manifest}}'],
    ['npm', 'view', '@anthropic-ai/claude-code', 'time', 'dist-tags', 'versions', '--json'],
  ]);
});

test('refresh keeps every pin when every lookup fails', async () => {
  const { root, file } = project(devcontainer());
  const before = fs.readFileSync(file, 'utf8');
  const result = await refresh(root, opts(fakeRun({ fail: true }).run));
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.deepEqual(result.changes, []);
  assert.deepEqual(result.problems, [
    'devcontainer outdated: npx failed',
    'base image: docker failed',
    '@anthropic-ai/claude-code: npm failed',
  ]);
});

test('refresh does not lower a harness version', async () => {
  const { root, file } = project(devcontainer('{ "version": "2.1.400" }'));
  const result = await refresh(root, opts(fakeRun().run));
  assert.ok(fs.readFileSync(file, 'utf8').includes('"version": "2.1.400"'));
  assert.ok(!result.changes.some((c) => c.startsWith('claude-code')));
});

test('refresh in pinned mode looks nothing up', async () => {
  const { root, file } = project(devcontainer(), { container: { updates: 'pinned' } });
  const before = fs.readFileSync(file, 'utf8');
  const run = () => assert.fail('run must not be called');
  assert.deepEqual(await refresh(root, opts(run)), { mode: 'pinned', changes: [], problems: [], majors: [] });
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('refresh honours harnessMinAgeDays from .adw/project.json', async () => {
  const { root } = project(devcontainer(), { container: { harnessMinAgeDays: 0 } });
  assert.ok((await refresh(root, opts(fakeRun().run))).changes.includes('claude-code version 2.1.336 → 2.1.346'));
});

test('refresh --dry-run writes nothing', async () => {
  const { root, file } = project(devcontainer());
  const before = fs.readFileSync(file, 'utf8');
  const result = await refresh(root, opts(fakeRun().run, { dryRun: true }));
  assert.equal(result.changes.length, 3);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('refresh moves the base digest in every pin file and reports it once', async () => {
  const dc = '{\n  "dockerComposeFile": "compose.yml",\n  "service": "dev",\n  "features": {},\n}\n';
  const compose = `services:\n  dev:\n    image: ${R}/base@sha256:${A}\n  other:\n    build:\n      args:\n        BASE_IMAGE: ${R}/base@sha256:${A}\n`;
  const { root, file } = project(dc);
  const composeFile = path.join(root, '.devcontainer', 'compose.yml');
  fs.writeFileSync(composeFile, compose);
  const base = [`base sha256:${A.slice(0, 12)}… → sha256:${B.slice(0, 12)}…`];
  const dry = await refresh(root, opts(fakeRun().run, { dryRun: true }));
  assert.deepEqual(dry.changes, base);
  assert.equal(fs.readFileSync(composeFile, 'utf8'), compose);
  const result = await refresh(root, opts(fakeRun().run));
  assert.deepEqual(result.changes, base);
  assert.equal(fs.readFileSync(composeFile, 'utf8'), compose.replaceAll(A, B));
  assert.equal(fs.readFileSync(file, 'utf8'), dc);
});

test('refresh skips the base lookup when no pin file carries an adw base image', async () => {
  const { root } = project(devcontainer().replace(`${R}/base@sha256:${A}`, 'mcr.microsoft.com/devcontainers/base:ubuntu'));
  const { run, calls } = fakeRun({ fail: true });
  const result = await refresh(root, opts(run));
  assert.ok(!calls.some(([cmd]) => cmd === 'docker'));
  assert.ok(!result.problems.some((p) => p.startsWith('base image')));
});

test('refresh fails when devcontainer.json is missing or unreadable', async () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'adw-refresh-'));
  await assert.rejects(() => refresh(empty, opts(fakeRun().run)), /\.devcontainer\/devcontainer\.json not found/);
  const { root } = project('{ "features": ');
  await assert.rejects(() => refresh(root, opts(fakeRun().run)), /\.devcontainer\/devcontainer\.json/);
});

test('pypiReleases keeps the final X.Y.Z releases with a live file, timed by their first upload', () => {
  const t1 = '2026-11-01T10:00:00.000000Z';
  const t2 = '2026-12-01T10:00:00.000000Z';
  assert.deepEqual(pypiReleases({ releases: {
    '3.2.4': [{ upload_time_iso_8601: t1 }],
    '3.3.0rc1': [{ upload_time_iso_8601: t2 }],
    '3.2.5': [{ upload_time_iso_8601: t2, yanked: false }],
  } }), { time: { '3.2.4': t1, '3.2.5': t2 }, versions: ['3.2.4', '3.2.5'], distTags: { latest: '3.2.5' } });
  const r = pypiReleases({ releases: {
    '3.2.10': [{ upload_time_iso_8601: t2 }, { upload_time_iso_8601: t1 }],
    '3.2.9': [{ upload_time_iso_8601: t1 }],
    '3.2.11': [{ upload_time_iso_8601: t2, yanked: true }],
    '3.2.4.post1': [{ upload_time_iso_8601: t2 }],
    '3.3.0.dev2': [{ upload_time_iso_8601: t2 }],
    '3.3.0': [],
  } });
  assert.deepEqual(r, { time: { '3.2.10': t1, '3.2.9': t1 }, versions: ['3.2.9', '3.2.10'], distTags: { latest: '3.2.10' } });
  for (const json of [{}, null, { releases: null }, { releases: [] }, { releases: 'x' }]) {
    assert.throws(() => pypiReleases(json), { message: 'no releases in the PyPI answer' }, JSON.stringify(json));
  }
  assert.deepEqual(pypiReleases({ releases: {} }), { time: {}, versions: [], distTags: {} });
});

const VIBE_FEATURES = {
  ...FEATURES,
  features: { ...FEATURES.features, 'mistral-vibe': '1.0.0' },
  harnesses: { ...FEATURES.harnesses, 'mistral-vibe': { package: 'mistral-vibe', version: '3.2.4', registry: 'pypi' } },
};
const vibeDevcontainer = (vibe = '{}') => devcontainer().replace('"ghcr.io/devcontainers', `"${R}/mistral-vibe:1.0.0": ${vibe},\n    "ghcr.io/devcontainers`);
const PYPI = { releases: {
  '3.2.4': [{ upload_time_iso_8601: '2026-11-20T00:00:00Z' }],
  '3.2.5': [{ upload_time_iso_8601: '2026-12-10T00:00:00Z' }],
  '3.2.6': [{ upload_time_iso_8601: '2026-12-11T00:00:00Z', yanked: true }],
  '3.2.7': [{ upload_time_iso_8601: '2026-12-13T00:00:00Z' }],
  '3.2.7.post1': [{ upload_time_iso_8601: '2026-12-11T00:00:00Z' }],
  '3.3.0rc1': [{ upload_time_iso_8601: '2026-12-01T00:00:00Z' }],
  '4.0.0': [{ upload_time_iso_8601: '2026-12-01T00:00:00Z' }],
} };

test('refresh looks a PyPI harness up on PyPI and moves its version option within the major', async () => {
  const { root, file } = project(vibeDevcontainer());
  const { run, calls } = fakeRun();
  const fetched = [];
  const fetchJson = async (url) => { fetched.push(url); return PYPI; };
  const result = await refresh(root, opts(run, { features: VIBE_FEATURES, fetchJson }));
  assert.deepEqual(fetched, ['https://pypi.org/pypi/mistral-vibe/json']);
  assert.deepEqual(calls.filter(([cmd]) => cmd === 'npm'), [['npm', 'view', '@anthropic-ai/claude-code', 'time', 'dist-tags', 'versions', '--json']]);
  assert.ok(result.changes.includes('mistral-vibe version 3.2.4 → 3.2.5'), result.changes.join('\n'));
  assert.ok(result.majors.includes('mistral-vibe 4.0.0 is out'));
  assert.deepEqual(result.problems, []);
  assert.ok(fs.readFileSync(file, 'utf8').includes(`"${R}/mistral-vibe:1.0.0": { "version": "3.2.5" }`));
});

test('refresh reports a PyPI answer without releases and keeps the pin', async () => {
  const { root, file } = project(vibeDevcontainer('{ "version": "3.2.4" }'));
  const result = await refresh(root, opts(fakeRun().run, { features: VIBE_FEATURES, fetchJson: async () => ({}) }));
  assert.deepEqual(result.problems, ['mistral-vibe: no releases in the PyPI answer']);
  assert.deepEqual(result.changes.filter((c) => c.startsWith('mistral-vibe')), []);
  assert.equal(fs.readFileSync(file, 'utf8').includes(`"${R}/mistral-vibe:1.0.0": { "version": "3.2.4" }`), true);
});

test('refresh keeps a PyPI harness pin when the PyPI lookup fails', async () => {
  const { root, file } = project(vibeDevcontainer('{ "version": "3.2.4" }'));
  const fetchJson = async () => { throw new Error('HTTP 503'); };
  const result = await refresh(root, opts(fakeRun().run, { features: VIBE_FEATURES, fetchJson }));
  assert.deepEqual(result.problems, ['mistral-vibe: HTTP 503']);
  assert.ok(!result.changes.some((c) => c.startsWith('mistral-vibe')));
  assert.ok(fs.readFileSync(file, 'utf8').includes(`"${R}/mistral-vibe:1.0.0": { "version": "3.2.4" }`));
});

test('refresh reads PyPI at ADW_PYPI_URL through a child node; an error answer keeps the pin', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(req.url);
    if (req.url === '/pypi/mistral-vibe/json') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(PYPI)); return; }
    res.statusCode = 404;
    res.end('not found');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  // The child node honours the proxy variables: none may route the loopback server through a proxy.
  const PROXY_VARS = ['ADW_PYPI_URL', 'HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'NO_PROXY', 'no_proxy'];
  const saved = Object.fromEntries(PROXY_VARS.map((k) => [k, process.env[k]]));
  for (const k of PROXY_VARS.slice(1)) delete process.env[k];
  try {
    process.env.ADW_PYPI_URL = `http://127.0.0.1:${server.address().port}/pypi/`;
    const { root } = project(vibeDevcontainer());
    const { fetchJson, ...rest } = opts(fakeRun().run, { features: VIBE_FEATURES });
    const result = await refresh(root, rest);
    assert.deepEqual(seen, ['/pypi/mistral-vibe/json']);
    assert.ok(result.changes.includes('mistral-vibe version 3.2.4 → 3.2.5'));
    process.env.ADW_PYPI_URL = `http://127.0.0.1:${server.address().port}/missing`;
    const failed = await refresh(project(vibeDevcontainer()).root, rest);
    assert.deepEqual(failed.problems, [`mistral-vibe: HTTP 404 from ${process.env.ADW_PYPI_URL}/mistral-vibe/json`]);
    process.env.ADW_PYPI_URL = 'http://127.0.0.1:9/pypi';
    const unreachable = await refresh(project(vibeDevcontainer()).root, rest);
    assert.match(unreachable.problems.join('\n'), /^mistral-vibe: cannot reach http:\/\/127\.0\.0\.1:9\/pypi\/mistral-vibe\/json \(.+\)$/);
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    server.close();
  }
});

test('fetchJsonInNode GETs in a child node with the env proxy and the system CA store, without a shell', async () => {
  const calls = [];
  const run = async (cmd, args, options) => { calls.push({ cmd, args, options }); return { status: 0, stdout: '{"ok":true}', stderr: '' }; };
  assert.deepEqual(await fetchJsonInNode('https://pypi.org/pypi/mistral-vibe/json', { run }), { ok: true });
  const [{ cmd, args, options }] = calls;
  assert.equal(cmd, process.execPath);
  assert.equal(args[0], '--use-system-ca');
  assert.equal(args[1], '-e');
  assert.match(args[2], /fetch\(url, \{ headers: \{ Accept: 'application\/json' \}, signal: AbortSignal\.timeout\(Number\(ms\)\) \}\)/);
  assert.deepEqual(args.slice(3), ['--', 'https://pypi.org/pypi/mistral-vibe/json', '30000']);
  assert.equal(options.env.NODE_USE_ENV_PROXY, '1');
  assert.equal(options.env.PATH, process.env.PATH, 'the rest of the environment (proxies, NODE_EXTRA_CA_CERTS) passes on');
  assert.equal(options.shell, undefined);
  assert.ok(options.timeout > 30_000);
});

test('fetchJsonInNode throws the child\'s reason, or names an answer that is not JSON', async () => {
  const failed = async () => ({ status: 2, stdout: '', stderr: 'cannot reach https://pypi.org/pypi/x/json (ENOTFOUND)\n' });
  await assert.rejects(fetchJsonInNode('https://pypi.org/pypi/x/json', { run: failed }), { message: 'cannot reach https://pypi.org/pypi/x/json (ENOTFOUND)' });
  const html = async () => ({ status: 0, stdout: '<html>', stderr: '' });
  await assert.rejects(fetchJsonInNode('https://pypi.org/pypi/x/json', { run: html }), { message: 'unexpected answer from https://pypi.org/pypi/x/json (not JSON)' });
});

test('the child script of fetchJsonInNode is valid JavaScript', async () => {
  const calls = [];
  await fetchJsonInNode('http://x/json', { run: async (cmd, args) => { calls.push(args[2]); return { status: 0, stdout: '{}', stderr: '' }; } });
  assert.doesNotThrow(() => new Function(calls[0]));
});

test('the child of fetchJsonInNode reads a URL that looks like a node option as the URL', async () => {
  // Real child, no network: the script receives '--version' as the URL and fails with one line, exit 2.
  await assert.rejects(fetchJsonInNode('--version'), (err) => /^cannot reach --version \(.+\)$/.test(err.message));
});
