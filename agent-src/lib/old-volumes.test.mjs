import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanupNote, localFolderLabel, oldVolumeNames } from './old-volumes.mjs';

const ID = '1tevq6nbcv56vrlqv5jtd5l26m5bpg2vseabpc1dbqpn8scohcoe'; // 52 digits, as the Dev Container CLI writes them
const inspected = (...names) => JSON.stringify([{ Mounts: [{ Type: 'bind', Source: '/p' }, ...names.map((Name) => ({ Type: 'volume', Name }))] }]);

test('oldVolumeNames: the per-container volumes of the containers of this folder, but not the Docker volume in use', () => {
  const calls = [];
  const run = (args) => {
    calls.push(args);
    return { status: 0, stdout: args[0] === 'ps' ? 'c1\nc2\n' : inspected(`adw-workspace-${ID}`, `adw-state-${ID}`, 'adw-state-shop', `adw-dind-${ID}`, `adw-nm-${ID}-root`, 'pgdata', `adw-state-${ID}`) };
  };
  assert.deepEqual(oldVolumeNames('/p', { run }), [`adw-state-${ID}`, `adw-workspace-${ID}`]);
  assert.deepEqual(calls, [['ps', '-aq', '--filter', `label=${localFolderLabel('/p')}`], ['inspect', '--type', 'container', 'c1', 'c2']]);
});

test('oldVolumeNames: no container, no Docker, a timeout or odd output give none', () => {
  assert.deepEqual(oldVolumeNames('/p', { run: () => ({ status: 0, stdout: '\n' }) }), []);
  assert.deepEqual(oldVolumeNames('/p', { run: () => ({ status: null, stdout: '' }) }), []);
  assert.deepEqual(oldVolumeNames('/p', { run: (a) => ({ status: 0, stdout: a[0] === 'ps' ? 'c1' : 'not json' }) }), []);
  assert.deepEqual(oldVolumeNames('/p', { run: () => { throw new Error('spawn'); } }), []);
});

test('oldVolumeNames: a docker that cannot start gives none (the default runner)', () => {
  const saved = process.env.ADW_DOCKER;
  process.env.ADW_DOCKER = '/no/such/docker';
  try {
    assert.deepEqual(oldVolumeNames('/p'), []);
  } finally {
    if (saved === undefined) delete process.env.ADW_DOCKER; else process.env.ADW_DOCKER = saved;
  }
});

test('cleanupNote: exact names, never a command that also hits other projects', () => {
  assert.match(cleanupNote(['a', 'b']), /docker volume rm a b(?![\w-])/);
  for (const note of [cleanupNote(['a']), cleanupNote([])]) {
    assert.doesNotMatch(note, /docker volume rm \$\(/);
    assert.match(note, /adw-dind-/, 'says that these are in use');
    assert.doesNotMatch(note, /images and databases/);
  }
  assert.doesNotMatch(cleanupNote([]), /docker volume rm/);
});
