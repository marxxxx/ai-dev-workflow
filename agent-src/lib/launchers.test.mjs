// The runtime launcher template agent-src/container/launch.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { syncCerts } from '../container/launch.mjs';
import { makeTmpRoot } from '../test-helpers.mjs';

const setup = () => {
  const { root, cleanup } = makeTmpRoot();
  const ca = path.join(root, 'ca');
  const dest = path.join(root, 'dest');
  fs.mkdirSync(ca);
  return { ca, dest, cleanup };
};

test('syncCerts copies only certificate extensions (case-insensitive, top level)', () => {
  const { ca, dest, cleanup } = setup();
  try {
    for (const n of ['a.crt', 'b.PEM', 'c.cer', 'd.Cert', 'e.txt', 'f.key']) fs.writeFileSync(path.join(ca, n), n);
    fs.mkdirSync(path.join(ca, 'sub.crt'));
    fs.mkdirSync(path.join(ca, 'nested'));
    fs.writeFileSync(path.join(ca, 'nested', 'g.crt'), 'g');
    const { copied, removed } = syncCerts(ca, dest);
    assert.deepEqual(copied.sort(), ['a.crt', 'b.PEM', 'c.cer', 'd.Cert']);
    assert.deepEqual(removed, []);
    assert.deepEqual(fs.readdirSync(dest).sort(), ['.gitkeep', 'a.crt', 'b.PEM', 'c.cer', 'd.Cert']);
  } finally { cleanup(); }
});

test('syncCerts copies only changed files on a second run', () => {
  const { ca, dest, cleanup } = setup();
  try {
    fs.writeFileSync(path.join(ca, 'a.crt'), '1');
    fs.writeFileSync(path.join(ca, 'b.crt'), '1');
    syncCerts(ca, dest);
    assert.deepEqual(syncCerts(ca, dest), { copied: [], removed: [] });
    fs.writeFileSync(path.join(ca, 'b.crt'), '2');
    assert.deepEqual(syncCerts(ca, dest).copied, ['b.crt']);
    assert.equal(fs.readFileSync(path.join(dest, 'b.crt'), 'utf8'), '2');
  } finally { cleanup(); }
});

test('syncCerts removes certificates gone from the source and keeps .gitkeep and other files', () => {
  const { ca, dest, cleanup } = setup();
  try {
    fs.writeFileSync(path.join(ca, 'a.crt'), '1');
    syncCerts(ca, dest);
    fs.writeFileSync(path.join(dest, 'notes.txt'), 'mine');
    fs.rmSync(path.join(ca, 'a.crt'));
    assert.deepEqual(syncCerts(ca, dest), { copied: [], removed: ['a.crt'] });
    assert.deepEqual(fs.readdirSync(dest).sort(), ['.gitkeep', 'notes.txt']);
  } finally { cleanup(); }
});

test('syncCerts on an empty source leaves just .gitkeep', () => {
  const { ca, dest, cleanup } = setup();
  try {
    syncCerts(ca, dest);
    assert.deepEqual(fs.readdirSync(dest), ['.gitkeep']);
  } finally { cleanup(); }
});

test('syncCerts throws for a relative or missing caDir', () => {
  const { dest, cleanup } = setup();
  try {
    assert.throws(() => syncCerts('certs', dest), /AGENT_CA_DIR=certs is not an existing absolute directory/);
    assert.throws(() => syncCerts('/nonexistent-adw-dir', dest), /is not an existing absolute directory/);
  } finally { cleanup(); }
});
