import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { migrateDevcontainerText, migrateComposeText, migrateWorkspaceVolume } from './workspace-volume.mjs';
import { parseJsonc } from './jsonc.mjs';
import {
  DEVCONTAINER_COMPOSE, DEVCONTAINER_FILE, HOST_GIT_MOUNT, HOST_GIT_TARGET, OLD_WORKSPACE_MOUNT, OUTBOX_MOUNT, OUTBOX_TARGET,
  WORKSPACE_VOLUME_MOUNT,
} from './constants.mjs';
import { makeTmpRoot } from '../test-helpers.mjs';

// Static copies of the old shapes: this repo's devcontainer.json before the workspace volume, and the
// compose.yml composeShape wrote for the compose-sidecars fixture (commit 5c57777).
const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'workspace-volume');
const OLD_DC = fs.readFileSync(path.join(FIXTURES, 'devcontainer.json'), 'utf8');
const OLD_COMPOSE = fs.readFileSync(path.join(FIXTURES, 'compose.yml'), 'utf8');

const sourceOf = (m) => (typeof m === 'string' ? /(?:^|,)source=([^,]*)/.exec(m)?.[1] : m.source);
const targetOf = (m) => (typeof m === 'string' ? /(?:^|,)target=([^,]*)/.exec(m)?.[1] : m.target);

/** A small image-mode devcontainer.json with `extra` inside its mounts array. */
const dc = (mounts, workspaceMount = OLD_WORKSPACE_MOUNT) => `{
  // mine
  "name": "x",
  "workspaceMount": ${JSON.stringify(workspaceMount)},
  "mounts": [${mounts}]
}
`;
const MASK = '{ "source": "adw-nm-${devcontainerId}-root", "target": "/workspace/node_modules", "type": "volume" }';

test('devcontainer: switches adw\'s bind to the volume, drops adw-nm masks, adds both git mounts', () => {
  const { text, changes, manual } = migrateDevcontainerText(OLD_DC);
  const out = parseJsonc(text, 'out');
  assert.equal(out.workspaceMount, WORKSPACE_VOLUME_MOUNT);
  assert.ok(!out.mounts.some((m) => sourceOf(m).startsWith('adw-nm-')), 'no adw-nm mask left');
  assert.ok(out.mounts.includes('source=ai-dev-workflow_agent-home,target=/var/lib/adw/legacy-home,type=volume,readonly'));
  assert.ok(out.mounts.includes(HOST_GIT_MOUNT) && out.mounts.includes(OUTBOX_MOUNT));
  assert.equal(text.slice(0, text.indexOf('{')), OLD_DC.slice(0, OLD_DC.indexOf('{')), 'the header comments stay');
  assert.equal(text.slice(0, text.indexOf('"workspaceMount"')), OLD_DC.slice(0, OLD_DC.indexOf('"workspaceMount"')));
  assert.ok(text.includes(OLD_DC.slice(OLD_DC.indexOf('"workspaceFolder"'), OLD_DC.indexOf('"mounts"'))), 'the rest stays byte for byte');
  assert.equal(changes.length, 3, changes.join('\n'));
  assert.deepEqual(manual, []);
});

test('devcontainer: a custom workspaceMount stays and is reported', () => {
  // A workspace that is still a bind mount needs its masks: the whole file stays as it is.
  const custom = 'source=${localWorkspaceFolder},target=/workspace,type=bind,consistency=cached';
  const input = dc(`\n    ${MASK},\n    "source=mine,target=/data,type=volume"\n  `, custom);
  const { text, changes, manual } = migrateDevcontainerText(input);
  assert.equal(text, input);
  assert.deepEqual(changes, []);
  assert.equal(manual.length, 1);
  assert.match(manual[0], /workspaceMount/);
  assert.match(manual[0], /left as is/);
  for (const part of [WORKSPACE_VOLUME_MOUNT, HOST_GIT_MOUNT, OUTBOX_MOUNT, 'adw-nm-']) assert.ok(manual[0].includes(part), part);
});

test('devcontainer: a file without workspaceMount stays and is reported', () => {
  const input = `{\n  "name": "x",\n  "mounts": [ ${MASK} ]\n}\n`;
  const { text, changes, manual } = migrateDevcontainerText(input);
  assert.deepEqual([text, changes, manual.length], [input, [], 1]);
  assert.match(manual[0], /no workspaceMount/);
});

test('devcontainer: a kept mount keeps its comments; a mask takes its same-line comment along', () => {
  const mine = '"source=mine,target=/data,type=volume"';
  const host = JSON.stringify(HOST_GIT_MOUNT);
  const outbox = JSON.stringify(OUTBOX_MOUNT);
  const cases = [
    [`\n    ${MASK},\n    ${mine} // KEEP ME\n  `, `\n    ${mine}, // KEEP ME\n    ${host},\n    ${outbox}\n  `],
    [`\n    ${mine}, // KEEP ME\n    ${MASK}, // the mask\n  `, `\n    ${mine}, // KEEP ME\n    ${host},\n    ${outbox}\n  `],
    [`\n    ${mine} /* KEEP */,\n    ${MASK}\n  `, `\n    ${mine}, /* KEEP */\n    ${host},\n    ${outbox}\n  `],
    [`\n    // mine\n    ${mine},\n    ${MASK}\n    // tail\n  `, `\n    // mine\n    ${mine},\n    ${host},\n    ${outbox}\n    // tail\n  `],
  ];
  for (const [mounts, expected] of cases) {
    const { text } = migrateDevcontainerText(dc(mounts));
    assert.equal(text, dc(expected, WORKSPACE_VOLUME_MOUNT));
    assert.equal(migrateDevcontainerText(text).text, text, 'idempotent');
  }
});

test('devcontainer: CRLF files stay CRLF; a new mounts array goes after a same-line comment', () => {
  const crlf = dc(`\n    ${MASK}\n  `).replace(/\n/g, '\r\n');
  const { text } = migrateDevcontainerText(crlf);
  assert.ok(!/[^\r]\n/.test(text), JSON.stringify(text));
  const input = `{\n  "workspaceMount": ${JSON.stringify(OLD_WORKSPACE_MOUNT)} // note\n}\n`;
  assert.equal(migrateDevcontainerText(input).text, `{\n  "workspaceMount": ${JSON.stringify(WORKSPACE_VOLUME_MOUNT)}, // note\n  "mounts": [\n`
    + `    ${JSON.stringify(HOST_GIT_MOUNT)},\n    ${JSON.stringify(OUTBOX_MOUNT)}\n  ]\n}\n`);
});

test('devcontainer: string-form masks are removed too', () => {
  const { text } = migrateDevcontainerText(dc('\n    "source=adw-nm-${devcontainerId}-apps-web,target=/workspace/apps/web/node_modules,type=volume"\n  '));
  const out = parseJsonc(text, 'out');
  assert.deepEqual(out.mounts, [HOST_GIT_MOUNT, OUTBOX_MOUNT]);
});

test('devcontainer: a user volume under /workspace with another name stays', () => {
  const mine = '{ "source": "my-cache", "target": "/workspace/.cache", "type": "volume" }';
  const { text } = migrateDevcontainerText(dc(`\n    // my cache\n    ${mine},\n    ${MASK}\n  `));
  assert.ok(text.includes(`    // my cache\n    ${mine},\n`), text);
  assert.deepEqual(parseJsonc(text, 'out').mounts.map(targetOf), ['/workspace/.cache', HOST_GIT_TARGET, OUTBOX_TARGET]);
});

test('devcontainer: idempotent', () => {
  for (const input of [OLD_DC, dc(`\n    ${MASK}\n  `), dc('')]) {
    const once = migrateDevcontainerText(input);
    const twice = migrateDevcontainerText(once.text);
    assert.equal(twice.text, once.text);
    assert.deepEqual([twice.changes, twice.manual], [[], []]);
  }
});

test('devcontainer: a file without mounts gets a mounts array', () => {
  const input = `{\n  "name": "x",\n  "workspaceMount": ${JSON.stringify(OLD_WORKSPACE_MOUNT)}\n}\n`;
  const { text } = migrateDevcontainerText(input);
  assert.equal(text, `{\n  "name": "x",\n  "workspaceMount": ${JSON.stringify(WORKSPACE_VOLUME_MOUNT)},\n  "mounts": [\n`
    + `    ${JSON.stringify(HOST_GIT_MOUNT)},\n    ${JSON.stringify(OUTBOX_MOUNT)}\n  ]\n}\n`);
});

test('devcontainer: compose mode only loses its masks; the mounts belong in compose.yml', () => {
  const input = `{ "dockerComposeFile": "compose.yml", "service": "x", "mounts": [ ${MASK} ] }`;
  const { text, manual } = migrateDevcontainerText(input);
  assert.deepEqual(parseJsonc(text, 'out').mounts, []);
  assert.deepEqual(manual, []);
  assert.deepEqual(migrateDevcontainerText('{ "dockerComposeFile": "compose.yml" }').changes, []);
});

test('compose: switches ..:/workspace:cached to the volume, drops deps-* masks and their declarations, adds the git lines', () => {
  const { text, changes, manual } = migrateComposeText(OLD_COMPOSE);
  assert.ok(text.includes('      - "workspace:/workspace"\n      - "../.git:/var/lib/adw/host.git:ro"\n      - "../.adw/outbox:/var/lib/adw/outbox.git"\n      - "pnpm-store:'), text);
  assert.ok(text.includes('\nvolumes:\n  db-data:\n    name: fixture-ai_db-data\n  pnpm-store:\n'), text);
  assert.ok(text.endsWith('  agent-home:\n    name: fixture-ai_agent-home\n  workspace: {}\n'), text);
  assert.ok(!text.includes('deps-'));
  assert.ok(!text.includes('..:/workspace'));
  assert.equal(text.slice(0, text.indexOf('    volumes:')), OLD_COMPOSE.slice(0, OLD_COMPOSE.indexOf('    volumes:')));
  assert.deepEqual(manual, []);
  assert.ok(changes.length > 0);
  const again = migrateComposeText(text);
  assert.deepEqual([again.text, again.changes, again.manual], [text, [], []]);
});

test('compose: unquoted lines and an empty top-level volumes map', () => {
  const input = 'services:\n  dev:\n    volumes:\n      - ..:/workspace:cached\n      - deps-root:/workspace/node_modules\nvolumes:\n  deps-root: {}\n';
  const { text } = migrateComposeText(input);
  assert.equal(text, 'services:\n  dev:\n    volumes:\n      - workspace:/workspace\n      - ../.git:/var/lib/adw/host.git:ro\n'
    + '      - ../.adw/outbox:/var/lib/adw/outbox.git\nvolumes:\n  workspace: {}\n');
  assert.equal(migrateComposeText('services:\n  dev:\n    volumes:\n      - ..:/workspace:cached\nvolumes: {}\n').text,
    'services:\n  dev:\n    volumes:\n      - workspace:/workspace\n      - ../.git:/var/lib/adw/host.git:ro\n'
    + '      - ../.adw/outbox:/var/lib/adw/outbox.git\nvolumes:\n  workspace: {}\n');
});

test('compose: a commented top-level volumes key is handled; a comment after a dropped declaration stays', () => {
  const input = 'services:\n  dev:\n    volumes:\n      - ..:/workspace:cached\n      - deps-root:/workspace/node_modules\n'
    + 'volumes: # mine\n  deps-root:\n    name: x\n  # my data\n  data: {}\n';
  assert.equal(migrateComposeText(input).text, 'services:\n  dev:\n    volumes:\n      - workspace:/workspace\n'
    + '      - ../.git:/var/lib/adw/host.git:ro\n      - ../.adw/outbox:/var/lib/adw/outbox.git\n'
    + 'volumes: # mine\n  # my data\n  data: {}\n  workspace: {}\n');
});

test('compose: a flow-style top-level volumes map is reported, not touched', () => {
  const input = 'services:\n  dev:\n    volumes:\n      - ..:/workspace:cached\nvolumes: { data: {} }\n';
  const { text, changes, manual } = migrateComposeText(input);
  assert.deepEqual([text, changes, manual.length], [input, [], 1]);
  assert.match(manual[0], /top-level volumes/);
});

test('compose: unknown shape is reported, not touched', () => {
  const input = 'services:\n  dev:\n    volumes:\n      - ../src:/workspace\n';
  const { text, changes, manual } = migrateComposeText(input);
  assert.equal(text, input);
  assert.deepEqual(changes, []);
  assert.equal(manual.length, 1);
  assert.match(manual[0], /compose\.yml/);
});

/** A temp git repository holding the old devcontainer.json; `fn(root)`. */
function withRepo(fn) {
  const { root, cleanup } = makeTmpRoot();
  try {
    assert.equal(spawnSync('git', ['init', '-q', root]).status, 0);
    fs.mkdirSync(path.join(root, '.devcontainer'));
    fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), OLD_DC);
    return fn(root);
  } finally { cleanup(); }
}
const hasRemote = (root) => spawnSync('git', ['-C', root, 'remote', 'get-url', 'adw'], { encoding: 'utf8' });

test('migrateWorkspaceVolume: writes the files, .gitkeep, .gitignore lines and the adw remote; dryRun writes nothing', () => withRepo((root) => {
  const dry = migrateWorkspaceVolume(root, { dryRun: true });
  assert.deepEqual(dry.files.map((f) => f.file), [DEVCONTAINER_FILE]);
  assert.equal(fs.readFileSync(path.join(root, DEVCONTAINER_FILE), 'utf8'), OLD_DC);
  assert.ok(!fs.existsSync(path.join(root, '.adw')));
  assert.ok(!fs.existsSync(path.join(root, '.gitignore')));
  assert.notEqual(hasRemote(root).status, 0);
  assert.equal(dry.notes.length, 2);

  const real = migrateWorkspaceVolume(root);
  assert.equal(parseJsonc(fs.readFileSync(path.join(root, DEVCONTAINER_FILE), 'utf8'), 'x').workspaceMount, WORKSPACE_VOLUME_MOUNT);
  assert.ok(fs.existsSync(path.join(root, '.adw', 'outbox', '.gitkeep')));
  const ignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8').split('\n');
  assert.ok(ignore.includes('.adw/outbox/*') && ignore.includes('!.adw/outbox/.gitkeep'));
  const remote = hasRemote(root);
  assert.equal(remote.status, 0);
  assert.ok(remote.stdout.trim().endsWith('.adw/outbox'), remote.stdout);
  assert.deepEqual(real.notes, [
    'Commit your host work before the next ./adw.sh: the container is recreated and /workspace is cloned from your committed state.',
    'The old node_modules volumes are no longer used: docker volume rm $(docker volume ls -q --filter name=adw-nm-)',
  ]);
  assert.deepEqual(real.manual, []);
  assert.ok(real.files.some((f) => f.file === DEVCONTAINER_FILE && f.changes.length === 3));

  const again = migrateWorkspaceVolume(root);
  assert.deepEqual(again, { files: [], manual: [], notes: [] });
}));

test('migrateWorkspaceVolume: compose.yml is migrated too; no devcontainer.json means nothing to do', () => withRepo((root) => {
  fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), '{ "dockerComposeFile": "compose.yml", "service": "ai-dev-workflow" }\n');
  fs.writeFileSync(path.join(root, DEVCONTAINER_COMPOSE), OLD_COMPOSE);
  const { files, notes } = migrateWorkspaceVolume(root);
  assert.ok(files.some((f) => f.file === DEVCONTAINER_COMPOSE));
  assert.ok(fs.readFileSync(path.join(root, DEVCONTAINER_COMPOSE), 'utf8').includes('"../.git:/var/lib/adw/host.git:ro"'));
  assert.equal(notes.length, 1, 'no adw-nm note for compose masks');
  const { root: empty, cleanup } = makeTmpRoot();
  try {
    assert.deepEqual(migrateWorkspaceVolume(empty), { files: [], manual: [], notes: [] });
    assert.ok(!fs.existsSync(path.join(empty, '.adw')));
  } finally { cleanup(); }
}));
