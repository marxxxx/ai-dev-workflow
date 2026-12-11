import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bumpPins, bumpProjectPins, pinWarnings, pinFiles } from './pins.mjs';
import { PACKAGE_SPEC } from './constants.mjs';

const R = 'ghcr.io/marxxxx/ai-dev-workflow';
const B1 = `${R}/base@sha256:${'a'.repeat(64)}`;
const B2 = `${R}/base@sha256:${'b'.repeat(64)}`;
const F = (features, base = B2) => ({ registry: R, base, features });

function project(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adw-pins-'));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}

test('bumpPins leaves every other byte unchanged', () => {
  const text = '{\r\n  // mine\r\n  "features": {\r\n    "ghcr.io/marxxxx/ai-dev-workflow/codex:1.0.0": { "version": "0.175.0" },\r\n    "ghcr.io/devcontainers/features/node:1": {},\r\n  },\r\n}\r\n';
  const { text: out, changes } = bumpPins(text, F({ codex: '1.0.3' }));
  assert.equal(out, text.replace('codex:1.0.0', 'codex:1.0.3'));
  assert.deepEqual(changes, [{ from: 'codex:1.0.0', to: 'codex:1.0.3' }]);
});

test('bumpPins replaces the base digest in build args and compose image lines', () => {
  const text = `"args": { "BASE_IMAGE": "${B1}" }\n    image: ${B1}\nFROM ${B1}\n`;
  const { text: out, changes } = bumpPins(text, F({}));
  assert.equal(out, text.replaceAll(B1, B2));
  assert.equal(changes.length, 3);
});

test('bumpPins ignores ids it does not know and current pins', () => {
  const text = `"${R}/mystery:1.0.0", "${R}/codex:1.0.3", "${B2}"`;
  const { text: out, changes } = bumpPins(text, F({ codex: '1.0.3' }));
  assert.equal(out, text);
  assert.deepEqual(changes, []);
});

test('pinWarnings is empty for a current project and names the upgrade otherwise', () => {
  const cur = project({ '.devcontainer/devcontainer.json': `{ "image": "${B2}", "features": { "${R}/codex:1.0.3": {} } }` });
  assert.deepEqual(pinWarnings(cur, { features: F({ codex: '1.0.3' }) }), []);
  const old = project({ '.devcontainer/devcontainer.json': `{ "image": "${B1}" }` });
  const w = pinWarnings(old, { features: F({}) });
  assert.equal(w.length, 1);
  assert.match(w[0], /\.devcontainer\/devcontainer\.json pins older adw Features or base image/);
  assert.ok(w[0].includes(`npx ${PACKAGE_SPEC} upgrade`));
  assert.deepEqual(pinWarnings(project({}), { features: F({}) }), []);
});

test('bumpProjectPins rewrites the files, honours dryRun, and follows build.dockerfile', () => {
  const root = project({
    '.devcontainer/devcontainer.json': `{ // c\n "build": { "dockerfile": "../docker/Dev.Dockerfile" },\n "features": { "${R}/codex:1.0.0": {}, },\n}\n`,
    'docker/Dev.Dockerfile': `ARG BASE_IMAGE=${B1}\n`,
    '.devcontainer/compose.yml': `services:\n  a:\n    image: ${B1}\n`,
  });
  const dry = bumpProjectPins(root, { dryRun: true, features: F({ codex: '1.0.3' }) });
  assert.deepEqual(dry.map((d) => d.file).sort(), ['.devcontainer/compose.yml', '.devcontainer/devcontainer.json', 'docker/Dev.Dockerfile']);
  assert.match(fs.readFileSync(path.join(root, 'docker/Dev.Dockerfile'), 'utf8'), /aaaa/);
  const done = bumpProjectPins(root, { features: F({ codex: '1.0.3' }) });
  assert.equal(done.length, 3);
  assert.match(fs.readFileSync(path.join(root, 'docker/Dev.Dockerfile'), 'utf8'), /bbbb/);
  assert.match(fs.readFileSync(path.join(root, '.devcontainer/devcontainer.json'), 'utf8'), /codex:1\.0\.3": \{\}, \},\n\}\n$/);
  assert.deepEqual(bumpProjectPins(root, { features: F({ codex: '1.0.3' }) }), []);
});

test('pinFiles dedupes, ignores paths outside the root, and survives an unparseable devcontainer.json', () => {
  const same = project({ '.devcontainer/devcontainer.json': '{ "build": { "dockerfile": "Dockerfile" } }' });
  assert.equal(pinFiles(same).files.filter((f) => f === '.devcontainer/Dockerfile').length, 1);
  const out = project({ '.devcontainer/devcontainer.json': '{ "build": { "dockerfile": "../../evil" } }' });
  assert.ok(!pinFiles(out).files.some((f) => f.includes('evil') || f.startsWith('..')));
  const bad = project({ '.devcontainer/devcontainer.json': `{ "image": "${B1}" ` });
  assert.match(pinFiles(bad).problem, /devcontainer\.json/);
  assert.doesNotThrow(() => pinWarnings(bad, { features: F({}) }));
  assert.equal(bumpProjectPins(bad, { features: F({}) }).length, 1);
});
