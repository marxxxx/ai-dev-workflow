import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readUpdateMode, pickHarnessVersion, newerFeatureVersions, refresh, majorHint } from './refresh.mjs';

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

const opts = (run, extra = {}) => ({ run, now: NOW, features: FEATURES, log: () => {}, ...extra });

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

test('refresh moves Features, base and harnesses and writes once', () => {
  const { root, file } = project(devcontainer());
  const { run, calls } = fakeRun();
  const result = refresh(root, opts(run));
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

test('refresh keeps every pin when every lookup fails', () => {
  const { root, file } = project(devcontainer());
  const before = fs.readFileSync(file, 'utf8');
  const result = refresh(root, opts(fakeRun({ fail: true }).run));
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.deepEqual(result.changes, []);
  assert.deepEqual(result.problems, [
    'devcontainer outdated: npx failed',
    'base image: docker failed',
    '@anthropic-ai/claude-code: npm failed',
  ]);
});

test('refresh does not lower a harness version', () => {
  const { root, file } = project(devcontainer('{ "version": "2.1.400" }'));
  const result = refresh(root, opts(fakeRun().run));
  assert.ok(fs.readFileSync(file, 'utf8').includes('"version": "2.1.400"'));
  assert.ok(!result.changes.some((c) => c.startsWith('claude-code')));
});

test('refresh in pinned mode looks nothing up', () => {
  const { root, file } = project(devcontainer(), { container: { updates: 'pinned' } });
  const before = fs.readFileSync(file, 'utf8');
  const run = () => assert.fail('run must not be called');
  assert.deepEqual(refresh(root, opts(run)), { mode: 'pinned', changes: [], problems: [], majors: [] });
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('refresh honours harnessMinAgeDays from .adw/project.json', () => {
  const { root } = project(devcontainer(), { container: { harnessMinAgeDays: 0 } });
  assert.ok(refresh(root, opts(fakeRun().run)).changes.includes('claude-code version 2.1.336 → 2.1.346'));
});

test('refresh --dry-run writes nothing', () => {
  const { root, file } = project(devcontainer());
  const before = fs.readFileSync(file, 'utf8');
  const result = refresh(root, opts(fakeRun().run, { dryRun: true }));
  assert.equal(result.changes.length, 3);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('refresh moves the base digest in every pin file and reports it once', () => {
  const dc = '{\n  "dockerComposeFile": "compose.yml",\n  "service": "dev",\n  "features": {},\n}\n';
  const compose = `services:\n  dev:\n    image: ${R}/base@sha256:${A}\n  other:\n    build:\n      args:\n        BASE_IMAGE: ${R}/base@sha256:${A}\n`;
  const { root, file } = project(dc);
  const composeFile = path.join(root, '.devcontainer', 'compose.yml');
  fs.writeFileSync(composeFile, compose);
  const base = [`base sha256:${A.slice(0, 12)}… → sha256:${B.slice(0, 12)}…`];
  const dry = refresh(root, opts(fakeRun().run, { dryRun: true }));
  assert.deepEqual(dry.changes, base);
  assert.equal(fs.readFileSync(composeFile, 'utf8'), compose);
  const result = refresh(root, opts(fakeRun().run));
  assert.deepEqual(result.changes, base);
  assert.equal(fs.readFileSync(composeFile, 'utf8'), compose.replaceAll(A, B));
  assert.equal(fs.readFileSync(file, 'utf8'), dc);
});

test('refresh skips the base lookup when no pin file carries an adw base image', () => {
  const { root } = project(devcontainer().replace(`${R}/base@sha256:${A}`, 'mcr.microsoft.com/devcontainers/base:ubuntu'));
  const { run, calls } = fakeRun({ fail: true });
  const result = refresh(root, opts(run));
  assert.ok(!calls.some(([cmd]) => cmd === 'docker'));
  assert.ok(!result.problems.some((p) => p.startsWith('base image')));
});

test('refresh fails when devcontainer.json is missing or unreadable', () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'adw-refresh-'));
  assert.throws(() => refresh(empty, opts(fakeRun().run)), /\.devcontainer\/devcontainer\.json not found/);
  const { root } = project('{ "features": ');
  assert.throws(() => refresh(root, opts(fakeRun().run)), /\.devcontainer\/devcontainer\.json/);
});
