import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertPublished, assertRepository, basePlan, basePublishPlan, defaultTag, DEVCONTAINER_CLI, main, pushedDigest, remoteLookup, sameImage, testImagePlan,
  VARIANTS } from '../build.mjs';
import { PUBLISHED_COMPOSITION } from '../devcontainer-fixture.mjs';

const dockerDir = fileURLToPath(new URL('..', import.meta.url));

test('testImagePlan tags the date tag and latest, without --no-cache', () => {
  const [cli, args] = testImagePlan({ tag: '2026.12.08', stack: 'node', workspace: '/w', cli: 'devcontainer' });
  assert.equal(cli, 'devcontainer');
  assert.deepEqual(args, ['build', '--workspace-folder', '/w', '--image-name', 'ai-dev-workflow-node:2026.12.08', '--image-name', 'ai-dev-workflow-node:latest']);
  assert.deepEqual(VARIANTS.map(v => v.stack), ['generic', 'node', 'dotnet', 'dind']);
  assert.equal(testImagePlan({ tag: 't', stack: 'dind', workspace: '/w' })[1][4], 'ai-dev-workflow-dind:t');
});

test('testImagePlan rejects bad tags and unknown stacks', () => {
  assert.throws(() => testImagePlan({ tag: 'bad tag', stack: 'node', workspace: '/w' }), /tag/);
  assert.throws(() => testImagePlan({ tag: 't', stack: 'go', workspace: '/w' }), /stack/);
});

test('main refuses to build when findDrift reports drift', () => {
  const calls = [];
  const status = main([], { findDrift: () => ['x'], spawn: (...call) => { calls.push(call); return { status: 0 }; } });
  assert.equal(status, 1);
  assert.deepEqual(calls, []);
});

test('main base refuses to build on drift and builds only the base otherwise', () => {
  const calls = [];
  const spawn = (command, args) => { calls.push([command, args]); return { status: 0 }; };
  assert.equal(main(['base', '--tag', 't'], { findDrift: () => ['x'], spawn }), 1);
  assert.deepEqual(calls, []);
  assert.equal(main(['base', '--tag', 't'], { findDrift: () => [], spawn }), 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'docker');
  assert.ok(calls[0][1].includes('ai-dev-workflow-base:t'));
});

test('main builds the base, then the test images and the dind scan image on it, and --no-cache only reaches the base', () => {
  const calls = [];
  const spawn = (command, args) => { calls.push([command, args]); return { status: 0 }; };
  assert.equal(main(['--tag', 't', '--no-cache'], { findDrift: () => [], spawn }), 0);
  assert.equal(calls.length, 5);
  assert.equal(calls[0][0], 'docker');
  assert.ok(calls[0][1].includes('--no-cache') && calls[0][1].includes('ai-dev-workflow-base:t'));
  assert.deepEqual(calls.slice(1).map(([, args]) => args[args.indexOf('--image-name') + 1]),
    ['ai-dev-workflow:t', 'ai-dev-workflow-node:t', 'ai-dev-workflow-dotnet:t', 'ai-dev-workflow-dind:t']);
  for (const [, args] of calls.slice(1)) assert.ok(!args.includes('--no-cache'));
});

test('main rejects an unknown command instead of building everything', () => {
  const calls = [];
  const spawn = (...call) => { calls.push(call); return { status: 0 }; };
  for (const args of [['push'], ['push', '--tag', 't'], ['--tag', 't', 'push'], ['base', 'extra']]) {
    assert.throws(() => main(args, { findDrift: () => [], spawn }), /unknown command/, args.join(' '));
  }
  assert.deepEqual(calls, []);
});

test('main rejects --cache-from outside the base command instead of ignoring it', () => {
  const calls = [];
  const spawn = (...call) => { calls.push(call); return { status: 0 }; };
  for (const args of [['--cache-from', 'ghcr.io/o/r/base'], ['published', '--cache-from', 'ghcr.io/o/r/base'],
    ['push-base', '--repository', 'ghcr.io/o/r/base', '--cache-from', 'ghcr.io/o/r/base']]) {
    assert.throws(() => main(args, { findDrift: () => [], spawn }), /--cache-from/, args.join(' '));
  }
  assert.deepEqual(calls, []);
});

test('main published builds the published composition from features.json, and nothing else', () => {
  const base = `ghcr.io/x/base@sha256:${'c'.repeat(64)}`;
  const featuresConfig = { registry: 'ghcr.io/x', base, features: Object.fromEntries(PUBLISHED_COMPOSITION.map(id => [id, '1.2.3'])) };
  const calls = [];
  let config;
  let workspace;
  const spawn = (command, args) => {
    calls.push([command, args]);
    workspace = args[args.indexOf('--workspace-folder') + 1];
    config = JSON.parse(readFileSync(path.join(workspace, '.devcontainer/devcontainer.json'), 'utf8'));
    return { status: 0 };
  };
  assert.equal(main(['published'], { findDrift: () => { throw new Error('no drift check'); }, spawn, featuresConfig }), 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], DEVCONTAINER_CLI);
  assert.deepEqual(calls[0][1], ['build', '--workspace-folder', workspace, '--image-name', 'ai-dev-workflow-published:latest']);
  assert.equal(config.image, base);
  assert.deepEqual(Object.keys(config.features), PUBLISHED_COMPOSITION.map(id => `ghcr.io/x/${id}:1.2.3`));
  assert.ok(!existsSync(workspace), 'the throwaway workspace is removed');
  assert.throws(() => main(['published'], { spawn, featuresConfig: { ...featuresConfig, base: null } }), /base/);
});

test('main stops at the first failing build', () => {
  const calls = [];
  assert.equal(main([], { findDrift: () => [], spawn: (...call) => { calls.push(call); return { status: 3 }; } }), 3);
  assert.equal(calls.length, 1);
});

test('rejects tags Docker would not accept', () => {
  for (const tag of ['', 'bad tag', '-leading', 'x'.repeat(129)]) {
    assert.throws(() => basePlan({ tag, revision: 'r' }), /tag/);
  }
});

test('accepts a registry host with port as repository', () => {
  assert.ok(basePublishPlan({ tag: 't', revision: 'r', repository: 'localhost:5000/adw' }).includes('localhost:5000/adw:latest'));
  assert.throws(() => basePublishPlan({ tag: 't', revision: 'r', repository: 'Marxx/x' }), /repository/);
});

test('rejects invalid push repositories and tags', () => {
  for (const repository of ['', 'ai-dev-workflow', 'Marxx/ai-dev-workflow', 'marxx/ai dev']) {
    assert.throws(() => basePublishPlan({ tag: '2026.09.11', repository }), /repository/);
  }
  assert.throws(() => basePublishPlan({ tag: 'bad tag', repository: 'marxx/ai-dev-workflow' }), /tag/);
});

const local = (config = {}, layers = ['sha256:a', 'sha256:b']) => ({
  RootFS: { Layers: layers },
  Config: { Env: ['A=1'], Labels: { 'org.opencontainers.image.revision': 'new', x: '1' }, ...config },
});
const remote = (config = {}, diffIds = ['sha256:a', 'sha256:b']) => ({
  rootfs: { diff_ids: diffIds },
  config: { Env: ['A=1'], Labels: { 'org.opencontainers.image.revision': 'old', x: '1' }, ...config },
});

test('an unchanged image is not pushed', () => {
  assert.equal(sameImage(local(), remote()), true);
  assert.equal(sameImage(local({ Entrypoint: null, Volumes: {} }), remote({ Cmd: [], ExposedPorts: undefined })), true);
});

test('an image whose config changed but layers did not is pushed', () => {
  assert.equal(sameImage(local(), remote({ Entrypoint: ['/x'] })), false);
  assert.equal(sameImage(local(), remote({ Env: ['A=2'] })), false);
  assert.equal(sameImage(local(), remote({ User: 'root' })), false);
  assert.equal(sameImage(local(), remote({ Labels: { x: '2' } })), false);
});

test('a changed layer list is pushed', () => {
  assert.equal(sameImage(local(), remote({}, ['sha256:a', 'sha256:c'])), false);
  assert.equal(sameImage(local(), remote({}, ['sha256:a', 'sha256:b', 'sha256:c'])), false);
  assert.equal(sameImage(local(), null), false);
});

test('classifies a missing remote image as changed and other lookup errors as failures', () => {
  assert.deepEqual(remoteLookup({ status: 1, stdout: '', stderr: 'ERROR: marxx/x:latest: not found' }), { missing: true });
  assert.deepEqual(remoteLookup({ status: 1, stdout: '', stderr: 'manifest unknown' }), { missing: true });
  assert.throws(() => remoteLookup({ status: 1, stdout: '', stderr: 'unauthorized: authentication required' }), /unauthorized/);
  assert.deepEqual(remoteLookup({ status: 0, stdout: '{"rootfs":{"diff_ids":[]}}', stderr: '' }), { config: { rootfs: { diff_ids: [] } } });
});

test('reads the digest of a pushed image from its manifest descriptor', () => {
  const digest = `sha256:${'0b'.repeat(32)}`;
  const stdout = JSON.stringify({ mediaType: 'application/vnd.oci.image.manifest.v1+json', digest, size: 5255 });
  assert.equal(pushedDigest({ status: 0, stdout, stderr: '' }, 'marxx/x:t'), digest);
});

test('a pushed image without a readable digest fails instead of being attested blindly', () => {
  assert.throws(() => pushedDigest({ status: 1, stdout: '', stderr: 'unauthorized' }, 'marxx/x:t'), /marxx\/x:t.*unauthorized/);
  assert.throws(() => pushedDigest({ status: 0, stdout: '{"digest":"sha256:abc"}', stderr: '' }, 'marxx/x:t'), /digest/);
  assert.throws(() => pushedDigest({ status: 0, stdout: 'not json', stderr: '' }, 'marxx/x:t'), /marxx\/x:t/);
});

test('defaults the tag to the local build date', () => {
  assert.equal(defaultTag(new Date(2026, 8, 1, 23, 30)), '2026.09.01');
});

test('assertPublished fails when the pushed layers differ from the tested image', () => {
  const local = { RootFS: { Layers: ['sha256:a', 'sha256:b'] } };
  assert.doesNotThrow(() => assertPublished(local, { rootfs: { diff_ids: ['sha256:a', 'sha256:b'] } }, 'r:latest'));
  assert.throws(() => assertPublished(local, { rootfs: { diff_ids: ['sha256:a', 'sha256:c'] } }, 'r:latest'), /r:latest.*differ/);
  assert.throws(() => assertPublished(local, { rootfs: { diff_ids: ['sha256:a'] } }, 'r:latest'), /differ/);
  assert.throws(() => assertPublished(local, null, 'r:latest'), /differ/);
});

test('basePlan builds docker/base/Dockerfile with the date tag and latest', () => {
  const args = basePlan({ tag: '2026.12.08', revision: 'abc' });
  assert.deepEqual(args.slice(0, 4), ['buildx', 'build', '-f', path.join(dockerDir, 'base', 'Dockerfile')]);
  assert.ok(args.includes('ai-dev-workflow-base:2026.12.08') && args.includes('ai-dev-workflow-base:latest'));
  assert.ok(args.includes('--load'));
});

test('basePublishPlan pushes to the GHCR repository', () => {
  const args = basePublishPlan({ tag: '2026.12.08', revision: 'abc', repository: 'ghcr.io/marxxxx/ai-dev-workflow/base' });
  assert.ok(args.includes('--push') && args.includes('ghcr.io/marxxxx/ai-dev-workflow/base:2026.12.08'));
});

// Without the published layers as cache, every CI build of the base gives new layers (apt-get upgrade, useradd),
// sameImage never matches and each push to main republishes the base under a new digest.
test('the base build and its push take the published base as cache', () => {
  const repository = 'ghcr.io/marxxxx/ai-dev-workflow/base';
  const cacheFlags = args => [args[args.indexOf('--cache-from') + 1], args[args.indexOf('--cache-to') + 1]];
  assert.deepEqual(cacheFlags(basePlan({ tag: 't', revision: 'r', cacheFrom: repository })), [`type=registry,ref=${repository}:latest`, 'type=inline']);
  assert.deepEqual(cacheFlags(basePublishPlan({ tag: 't', revision: 'r', repository })), [`type=registry,ref=${repository}:latest`, 'type=inline']);
  assert.ok(!basePlan({ tag: 't', revision: 'r' }).includes('--cache-from'));
  assert.throws(() => basePlan({ tag: 't', revision: 'r', cacheFrom: 'Bad/Repo' }), /repository/);
});

// GHCR answers denied/unauthorized for a package that does not exist yet, as for one the token may not read.
test('remoteLookup can treat a denied lookup as missing, for the first push of a GHCR package', () => {
  for (const stderr of ['ERROR: denied: denied', 'unauthorized: authentication required']) {
    assert.deepEqual(remoteLookup({ status: 1, stdout: '', stderr }, { deniedIsMissing: true }), { missing: true });
    assert.throws(() => remoteLookup({ status: 1, stdout: '', stderr }), /could not inspect/);
  }
  assert.throws(() => remoteLookup({ status: 1, stdout: '', stderr: 'dial tcp: i/o timeout' }, { deniedIsMissing: true }), /i\/o timeout/);
});

test('assertRepository accepts a GHCR path with three components', () => {
  assert.doesNotThrow(() => assertRepository('ghcr.io/marxxxx/ai-dev-workflow/base'));
});

test('the base Dockerfile uses no instruction the OCI config comparison in sameImage cannot see', () => {
  const text = readFileSync(path.join(dockerDir, 'base', 'Dockerfile'), 'utf8');
  assert.doesNotMatch(text, /^\s*(HEALTHCHECK|SHELL|ONBUILD|ENTRYPOINT|CMD)\b/im);
});
