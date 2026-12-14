import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const entrypoint = join(here, 'src', 'docker-in-docker', 'entrypoint.sh');

// Fakes on PATH: root (`id -u` = 0), a docker CLI that never reaches a daemon, and no dockerd process. That is a
// container without privileges, where dockerd exits at once. As root the script would touch the host's
// /var/run/docker.pid, so the test runs only as an ordinary user.
test('dind entrypoint stops waiting as soon as dockerd is gone', { skip: process.getuid?.() === 0 && 'runs as root' }, t => {
  const bin = mkdtempSync(join(tmpdir(), 'adw-dind-'));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  const fake = (name, body) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  fake('id', 'echo 0');
  fake('docker', 'exit 1');
  fake('dockerd', 'exit 1');
  fake('pgrep', 'exit 1');
  const started = Date.now();
  const r = spawnSync('bash', [entrypoint, 'echo', 'ok'], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8', timeout: 60_000,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'ok\n');
  assert.match(r.stderr, /adw dind: dockerd exited/);
  assert.ok(Date.now() - started < 10_000, `waited ${Date.now() - started} ms`);
});
