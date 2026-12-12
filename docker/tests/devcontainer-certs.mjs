#!/usr/bin/env node
// The normalising RUN of the certificates Dockerfile (agent-src/container/Dockerfile) is shell code no unit test
// reaches. Builds the rendered Dockerfile on ADW_BASE_IMAGE (default ai-dev-workflow-base:latest) with
//  1. a certs/ holding a two-certificate PEM bundle (bundle.pem) and a DER certificate (one.cer): a leaf signed by
//     each of the three throwaway CAs must verify against the system store, and NODE_EXTRA_CA_CERTS names the bundle;
//  2. a certs/ holding only .gitkeep (a machine without company certificates): the build must still work.
// Removes the images it built. The TLS-inspecting-proxy path stays the manual release check.
//   node docker/tests/devcontainer-certs.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { renderDevcontainerFiles } from '../../agent-src/lib/container.mjs';
import { DEVCONTAINER_DOCKERFILE } from '../../agent-src/lib/constants.mjs';

const baseImage = process.env.ADW_BASE_IMAGE || 'ai-dev-workflow-base:latest';

function run(command, args, options = {}) {
  const r = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
  if (r.error) throw r.error;
  return r;
}
function must(r, label) {
  assert.equal(r.status, 0, `${label} failed (${r.status}):\n${r.stdout}\n${r.stderr}`);
  return r;
}

const work = mkdtempSync(path.join(tmpdir(), 'adw-certs-'));
const tag = `adw-certs-test-${randomUUID().slice(0, 8)}`;
const images = [];

function build(context, suffix) {
  const image = `${tag}-${suffix}`;
  images.push(image);
  must(run('docker', ['build', '--build-arg', `BASE_IMAGE=${baseImage}`, '-t', image, context]), `docker build (${suffix})`);
  return image;
}

try {
  // Three CAs and one leaf per CA, made inside the base image (openssl is there).
  const gen = path.join(work, 'gen');
  mkdirSync(gen);
  const script = [
    'set -eu', 'cd /out',
    'for n in 1 2 3; do',
    '  openssl req -x509 -newkey rsa:2048 -nodes -keyout ca$n.key -out ca$n.pem -days 2 -subj "/CN=adw-test-ca-$n" \\',
    '    -addext basicConstraints=critical,CA:TRUE -addext keyUsage=critical,keyCertSign,cRLSign 2>/dev/null',
    '  openssl req -newkey rsa:2048 -nodes -keyout leaf$n.key -out leaf$n.csr -subj "/CN=leaf$n.example" 2>/dev/null',
    '  openssl x509 -req -in leaf$n.csr -CA ca$n.pem -CAkey ca$n.key -CAcreateserial -out leaf$n.pem -days 2 2>/dev/null',
    'done',
    'chmod -R a+rwX /out',
  ].join('\n');
  must(run('docker', ['run', '--rm', '--user', 'root', '-v', `${gen}:/out`, '--entrypoint', 'bash', baseImage, '-c', script]), 'create CAs');

  const dockerfile = renderDevcontainerFiles({
    name: 'certs-test', stack: 'generic', backend: 'file', certs: true,
  }).find((f) => f.path === DEVCONTAINER_DOCKERFILE).content;

  // 1. A PEM bundle (CA 1 + 2) and a DER certificate (CA 3).
  const ctx = path.join(work, 'ctx');
  mkdirSync(path.join(ctx, 'certs'), { recursive: true });
  writeFileSync(path.join(ctx, 'Dockerfile'), dockerfile);
  writeFileSync(path.join(ctx, 'certs', 'bundle.pem'), readFileSync(path.join(gen, 'ca1.pem'), 'utf8') + readFileSync(path.join(gen, 'ca2.pem'), 'utf8'));
  const der = run('docker', ['run', '--rm', '-v', `${gen}:/out:ro`, '--entrypoint', 'openssl', baseImage,
    'x509', '-in', '/out/ca3.pem', '-outform', 'DER'], { encoding: 'buffer' });
  assert.equal(der.status, 0, 'convert to DER');
  writeFileSync(path.join(ctx, 'certs', 'one.cer'), der.stdout);
  const image = build(ctx, 'full');

  for (const n of [1, 2, 3]) {
    must(run('docker', ['run', '--rm', '--entrypoint', 'sh', '-v', `${gen}:/out:ro`, image, '-c',
      `openssl verify -CAfile /etc/ssl/certs/ca-certificates.crt /out/leaf${n}.pem`]), `openssl verify leaf${n}`);
  }
  const env = must(run('docker', ['run', '--rm', '--entrypoint', 'sh', image, '-c', 'printf %s "$NODE_EXTRA_CA_CERTS"']), 'read env');
  assert.equal(env.stdout, '/etc/ssl/certs/ca-certificates.crt');

  // 2. No certificates: only .gitkeep.
  const empty = path.join(work, 'empty');
  mkdirSync(path.join(empty, 'certs'), { recursive: true });
  writeFileSync(path.join(empty, 'Dockerfile'), dockerfile);
  writeFileSync(path.join(empty, 'certs', '.gitkeep'), '');
  const bare = build(empty, 'empty');
  // The cert dir exists and is empty, and the build context copy is gone; any other state fails.
  const dir = '/usr/local/share/ca-certificates/adw';
  must(run('docker', ['run', '--rm', '--entrypoint', 'sh', bare, '-c',
    `test ! -e /tmp/adw-certs && test -d ${dir} && test -z "$(ls -A ${dir})"`]), 'empty build state (no /tmp/adw-certs, an empty adw cert dir)');
  console.log('devcontainer-certs: OK (PEM bundle + DER verified against the system store; empty certs/ builds)');
} finally {
  for (const image of images) run('docker', ['rmi', '-f', image]);
  rmSync(work, { recursive: true, force: true });
}
