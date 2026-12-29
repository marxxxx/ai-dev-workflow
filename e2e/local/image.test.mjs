import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { overrideConfig } from './devcontainer.mjs';
import { IMAGE_DIR, ensureE2eImage, layerTag, projectImageTag } from './image.mjs';

const BASE_ID = 'sha256:1111';

// A project and a layer dir; `exec` answers each argv (first match wins), everything else succeeds empty.
function setup(t, answers = [], devcontainer = { image: 'b' }) {
  const dir = mkdtempSync(path.join(tmpdir(), 'adw-image-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'proj');
  mkdirSync(path.join(root, '.devcontainer'), { recursive: true });
  writeFileSync(path.join(root, '.devcontainer', 'devcontainer.json'), JSON.stringify(devcontainer));
  const imageDir = path.join(dir, 'image');
  mkdirSync(imageDir);
  writeFileSync(path.join(imageDir, 'Dockerfile'), 'FROM x\n');
  writeFileSync(path.join(imageDir, 'package-lock.json'), '{}\n');
  writeFileSync(path.join(imageDir, 'pr-cli.mjs'), 'FAKE\n');
  writeFileSync(path.join(imageDir, 'adw-e2e-entrypoint.sh'), 'ENTRY\n');
  const calls = []; const logs = [];
  const exec = (cmd, args, opts = {}) => {
    calls.push({ cmd, args, opts });
    const hit = [...answers, [is('image', 'inspect', '--format', '{{.Id}}', projectImageTag(root)), { status: 0, stdout: `${BASE_ID}\n` }]].find(([match]) => match(args));
    return hit ? hit[1] : { status: 0, stdout: '', stderr: '' };
  };
  const tag = layerTag(BASE_ID, 'FROM x\n', '{}\n', 'FAKE\n', 'ENTRY\n');
  const opts = { root, env: {}, exec, log: (s) => logs.push(s), imageDir };
  return { calls, logs, opts, tag, root };
}

const is = (...parts) => (args) => parts.every((p, i) => args[i] === p);
const layerMissing = [(a) => is('image', 'inspect')(a) && a.at(-1).startsWith('adw-e2e:'), { status: 1, stdout: '', stderr: 'No such image' }];
const isBuild = (c) => c.args[0] === 'build';

test('layerTag is stable and changes with the base image or any layer file', () => {
  const tag = layerTag('sha256:a', 'D', 'L');
  assert.match(tag, /^adw-e2e:[0-9a-f]{12}$/);
  assert.equal(layerTag('sha256:a', 'D', 'L'), tag);
  assert.notEqual(layerTag('sha256:b', 'D', 'L'), tag);
  assert.notEqual(layerTag('sha256:a', 'D', 'L2'), tag);
  // The fake gh/tea/az is part of the layer: a change to it must rebuild.
  assert.notEqual(layerTag('sha256:a', 'D', 'L', 'F'), layerTag('sha256:a', 'D', 'L', 'F2'));
});
test('layerTag changes when adw-e2e-entrypoint.sh changes', () => {
  assert.notEqual(layerTag('sha256:a', 'D', 'L', 'F', 'E'), layerTag('sha256:a', 'D', 'L', 'F', 'E2'));
});

test('projectImageTag is per project root', () => {
  assert.match(projectImageTag('/p'), /^adw-e2e-project:[0-9a-f]{12}$/);
  assert.equal(projectImageTag('/p'), projectImageTag('/p/'));
  assert.notEqual(projectImageTag('/p'), projectImageTag('/q'));
});

test('ensureE2eImage builds the project image with the devcontainer CLI, then the layer', (t) => {
  const { calls, logs, opts, root, tag } = setup(t, [layerMissing, [is('image', 'ls'), { status: 0, stdout: `${'adw-e2e:000000000000'}\n${'adw-e2e:ffffffffffff'}\n` }]]);
  const out = ensureE2eImage(opts);
  const cli = calls[0];
  assert.equal(cli.cmd, 'npx');
  assert.deepEqual(cli.args.slice(2, 7), ['build', '--workspace-folder', root, '--image-name', projectImageTag(root)]);
  assert.equal(cli.opts.stdio, 'inherit');
  const build = calls.find(isBuild);
  assert.deepEqual(build.args, ['build', '--build-arg', `BASE_IMAGE=${projectImageTag(root)}`, '--label', `adw.e2e.root=${root}`, '-t', tag, opts.imageDir]);
  assert.ok(calls.indexOf(cli) < calls.indexOf(build));
  assert.ok(!calls.flatMap((c) => c.args).includes('--build-context'));
  assert.ok(logs.some((l) => l.includes('building the e2e layer')));
  assert.deepEqual(calls.filter((c) => is('image', 'rm')(c.args)).map((c) => c.args), [['image', 'rm', 'adw-e2e:000000000000'], ['image', 'rm', 'adw-e2e:ffffffffffff']]);
  assert.deepEqual([out.image, out.imageId, out.tag, out.devcontainer.config, out.mountPoints], [projectImageTag(root), BASE_ID, tag, { image: 'b' }, []]);
});

test('ensureE2eImage skips the layer build and prune when the layer exists, and writes nothing in the root', (t) => {
  const { calls, opts, root } = setup(t);
  ensureE2eImage(opts);
  assert.ok(!calls.some((c) => isBuild(c) || is('image', 'ls')(c.args)));
  assert.deepEqual(readdirSync(root), ['.devcontainer']);
});

test('ensureE2eImage syncs AGENT_CA_DIR into .devcontainer/certs before the build when the Dockerfile copies certs/', (t) => {
  const { opts, root } = setup(t);
  const ca = mkdtempSync(path.join(tmpdir(), 'adw-ca-'));
  t.after(() => rmSync(ca, { recursive: true, force: true }));
  writeFileSync(path.join(ca, 'corp.crt'), 'PEM');
  writeFileSync(path.join(root, '.devcontainer', 'Dockerfile'), 'COPY certs/ /certs/\n');
  let seen;
  const exec = (cmd, args, o) => { if (cmd === 'npx') seen = readdirSync(path.join(root, '.devcontainer', 'certs')); return opts.exec(cmd, args, o); };
  ensureE2eImage({ ...opts, exec, env: { AGENT_CA_DIR: ca } });
  assert.deepEqual(seen.sort(), ['.gitkeep', 'corp.crt']);
});

test('ensureE2eImage passes .adw/.env to the build under the process env; proxies go to the layer build by name', (t) => {
  const { calls, opts, root } = setup(t, [layerMissing]);
  mkdirSync(path.join(root, '.adw'));
  writeFileSync(path.join(root, '.adw', '.env'), 'FROM_FILE=1\nHTTPS_PROXY=ignored\n');
  ensureE2eImage({ ...opts, env: { HTTPS_PROXY: 'http://user:secret@proxy:3128', no_proxy: 'localhost' } });
  assert.equal(calls[0].opts.env.FROM_FILE, '1');
  assert.equal(calls[0].opts.env.HTTPS_PROXY, 'http://user:secret@proxy:3128');
  const build = calls.find(isBuild);
  const pairs = build.args.flatMap((a, i) => (a === '--build-arg' ? [build.args[i + 1]] : []));
  assert.deepEqual(pairs.filter((p) => !p.startsWith('BASE_')), ['HTTPS_PROXY', 'no_proxy']);
  assert.ok(!build.args.some((a) => a.includes('secret')), 'proxy values never reach argv');
});

// In compose mode the CLI writes a compose file with the build args into its user data folder (by default a shared /tmp
// folder, never removed).
test('ensureE2eImage gives the devcontainer build a private user data folder and removes it, also when the build fails', (t) => {
  for (const fail of [false, true]) {
    let folder; let mode;
    const { opts } = setup(t, fail ? [[(a) => a[2] === 'build', { status: 1, stdout: null, stderr: null }]] : []);
    const exec = (cmd, args, o) => {
      if (cmd === 'npx') { folder = args[args.indexOf('--user-data-folder') + 1]; mode = statSync(folder).mode & 0o777; }
      return opts.exec(cmd, args, o);
    };
    if (fail) assert.throws(() => ensureE2eImage({ ...opts, exec }), /npx build failed/);
    else ensureE2eImage({ ...opts, exec });
    assert.ok(folder, '--user-data-folder is passed');
    if (process.platform !== 'win32') assert.equal(mode, 0o700); // no POSIX modes on Windows
    assert.equal(existsSync(folder), false, 'removed after the build');
  }
});

test('a failed devcontainer build or layer build throws', (t) => {
  assert.throws(() => ensureE2eImage(setup(t, [[(a) => a[2] === 'build', { status: 1, stdout: null, stderr: null }]]).opts), /npx build failed \(exit 1\)/);
  assert.throws(() => ensureE2eImage(setup(t, [layerMissing, [is('build'), { status: 1, stdout: null, stderr: null }]]).opts), /docker build failed \(exit 1\)/);
});

test('a project without .devcontainer/devcontainer.json is refused before any build', (t) => {
  const { calls, opts, root } = setup(t);
  rmSync(path.join(root, '.devcontainer'), { recursive: true });
  assert.throws(() => ensureE2eImage(opts), /run adw init/);
  assert.equal(calls.length, 0);
});

test('a compose project: the returned devcontainer carries the services, so the sidecars lose their ports', (t) => {
  const { calls, opts } = setup(t, [[(a) => a[0] === 'compose', { status: 0, stdout: JSON.stringify({ services: {
    dev: { volumes: [] }, mail: { ports: [{ target: 8025, published: '8025' }] } } }) }]], { dockerComposeFile: 'compose.yml', service: 'dev' });
  const out = ensureE2eImage(opts);
  assert.equal(calls.filter((c) => c.args[0] === 'compose').length, 1);
  const { compose } = overrideConfig(out.devcontainer, { tag: out.tag, checkout: '/w', composeFile: '/r/c.yml' });
  assert.match(compose, /  mail:\n    ports: !reset \[\]/);
});

test('the layer Dockerfile makes the entrypoint executable itself', () => {
  assert.match(readFileSync(path.join(IMAGE_DIR, 'Dockerfile'), 'utf8'), /COPY --chmod=0755 adw-e2e-entrypoint\.sh /);
});
