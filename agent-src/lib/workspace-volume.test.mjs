import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { migrateDevcontainerText, migrateComposeText, migrateReadmeText, migrateWorkspaceVolume } from './workspace-volume.mjs';
import { parseJsonc } from './jsonc.mjs';
import {
  DEVCONTAINER_COMPOSE, DEVCONTAINER_FILE, README_FILE, HOST_GIT_MOUNT, HOST_GIT_TARGET, HOST_REMOTE, OLD_WORKSPACE_MOUNT, OUTBOX_MOUNT, OUTBOX_TARGET,
  OLD_WORKSPACE_VOLUME_MOUNT,
} from './constants.mjs';
import { makeTmpRoot } from '../test-helpers.mjs';

// Static copies of the old shapes: this repo's devcontainer.json and .adw/README.md before the workspace
// volume, and the compose.yml composeShape wrote for the compose-sidecars fixture (commit 5c57777).
const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'workspace-volume');
const OLD_DC = fs.readFileSync(path.join(FIXTURES, 'devcontainer.json'), 'utf8');
const OLD_COMPOSE = fs.readFileSync(path.join(FIXTURES, 'compose.yml'), 'utf8');
const OLD_README = fs.readFileSync(path.join(FIXTURES, 'README.md'), 'utf8');
const TEMPLATE_README = fs.readFileSync(path.join(FIXTURES, '..', '..', '..', 'container', 'README.md'), 'utf8');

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

test('devcontainer: switches adw\'s bind to the volume, drops adw-nm masks, makes the host .git mount the workspaceMount, adds the outbox', () => {
  const { text, changes, manual } = migrateDevcontainerText(OLD_DC);
  const out = parseJsonc(text, 'out');
  assert.equal(out.workspaceMount, HOST_GIT_MOUNT);
  assert.equal(out.mounts[0], OLD_WORKSPACE_VOLUME_MOUNT);
  assert.ok(!out.mounts.some((m) => sourceOf(m).startsWith('adw-nm-')), 'no adw-nm mask left');
  assert.ok(out.mounts.includes('source=ai-dev-workflow_agent-home,target=/var/lib/adw/legacy-home,type=volume,readonly'));
  assert.ok(!out.mounts.includes(HOST_GIT_MOUNT) && out.mounts.includes(OUTBOX_MOUNT));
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
  for (const part of [OLD_WORKSPACE_VOLUME_MOUNT, HOST_GIT_MOUNT, OUTBOX_MOUNT, 'adw-nm-']) assert.ok(manual[0].includes(part), part);
});

test('devcontainer: a file without workspaceMount stays and is reported', () => {
  const input = `{\n  "name": "x",\n  "mounts": [ ${MASK} ]\n}\n`;
  const { text, changes, manual } = migrateDevcontainerText(input);
  assert.deepEqual([text, changes, manual.length], [input, [], 1]);
  assert.match(manual[0], /no workspaceMount/);
});

test('devcontainer: a kept mount keeps its comments; a mask takes its same-line comment along', () => {
  const mine = '"source=mine,target=/data,type=volume"';
  const ws = JSON.stringify(OLD_WORKSPACE_VOLUME_MOUNT);
  const outbox = JSON.stringify(OUTBOX_MOUNT);
  const cases = [
    [`\n    ${MASK},\n    ${mine} // KEEP ME\n  `, `\n    ${ws},\n    ${mine}, // KEEP ME\n    ${outbox}\n  `],
    [`\n    ${mine}, // KEEP ME\n    ${MASK}, // the mask\n  `, `\n    ${ws},\n    ${mine}, // KEEP ME\n    ${outbox}\n  `],
    [`\n    ${mine} /* KEEP */,\n    ${MASK}\n  `, `\n    ${ws},\n    ${mine}, /* KEEP */\n    ${outbox}\n  `],
    [`\n    // mine\n    ${mine},\n    ${MASK}\n    // tail\n  `, `\n    ${ws},\n    // mine\n    ${mine},\n    ${outbox}\n    // tail\n  `],
  ];
  for (const [mounts, expected] of cases) {
    const { text } = migrateDevcontainerText(dc(mounts));
    assert.equal(text, dc(expected, HOST_GIT_MOUNT));
    assert.equal(migrateDevcontainerText(text).text, text, 'idempotent');
  }
});

test('devcontainer: CRLF files stay CRLF; a new mounts array goes after a same-line comment', () => {
  const crlf = dc(`\n    ${MASK}\n  `).replace(/\n/g, '\r\n');
  const { text } = migrateDevcontainerText(crlf);
  assert.ok(!/[^\r]\n/.test(text), JSON.stringify(text));
  const input = `{\n  "workspaceMount": ${JSON.stringify(OLD_WORKSPACE_MOUNT)} // note\n}\n`;
  assert.equal(migrateDevcontainerText(input).text, `{\n  "workspaceMount": ${JSON.stringify(HOST_GIT_MOUNT)}, // note\n  "mounts": [\n`
    + `    ${JSON.stringify(OLD_WORKSPACE_VOLUME_MOUNT)},\n    ${JSON.stringify(OUTBOX_MOUNT)}\n  ]\n}\n`);
});

test('devcontainer: string-form masks are removed too', () => {
  const { text } = migrateDevcontainerText(dc('\n    "source=adw-nm-${devcontainerId}-apps-web,target=/workspace/apps/web/node_modules,type=volume"\n  '));
  const out = parseJsonc(text, 'out');
  assert.deepEqual(out.mounts, [OLD_WORKSPACE_VOLUME_MOUNT, OUTBOX_MOUNT]);
});

test('devcontainer: the volume in workspaceMount (0.46.0 before its release) moves to mounts: the CLI resolves ${devcontainerId} only there', () => {
  const input = dc(`\n    ${JSON.stringify(HOST_GIT_MOUNT)},\n    ${JSON.stringify(OUTBOX_MOUNT)}\n  `, OLD_WORKSPACE_VOLUME_MOUNT);
  const { text, changes, manual } = migrateDevcontainerText(input);
  assert.equal(text, dc(`\n    ${JSON.stringify(OLD_WORKSPACE_VOLUME_MOUNT)},\n    ${JSON.stringify(OUTBOX_MOUNT)}\n  `, HOST_GIT_MOUNT));
  assert.equal(changes.length, 2, changes.join('\n'));
  assert.deepEqual(manual, []);
  assert.deepEqual(migrateDevcontainerText(text).changes, []);
});

test('devcontainer: a user volume under /workspace with another name stays', () => {
  const mine = '{ "source": "my-cache", "target": "/workspace/.cache", "type": "volume" }';
  const { text } = migrateDevcontainerText(dc(`\n    // my cache\n    ${mine},\n    ${MASK}\n  `));
  assert.ok(text.includes(`    // my cache\n    ${mine},\n`), text);
  assert.deepEqual(parseJsonc(text, 'out').mounts.map(targetOf), ['/workspace', '/workspace/.cache', OUTBOX_TARGET]);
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
  assert.equal(text, `{\n  "name": "x",\n  "workspaceMount": ${JSON.stringify(HOST_GIT_MOUNT)},\n  "mounts": [\n`
    + `    ${JSON.stringify(OLD_WORKSPACE_VOLUME_MOUNT)},\n    ${JSON.stringify(OUTBOX_MOUNT)}\n  ]\n}\n`);
});

// What v0.46 to v0.48 wrote: an empty workspaceMount and the host .git mount in mounts (here with a comment on its line).
const WS = JSON.stringify(OLD_WORKSPACE_VOLUME_MOUNT);
const OUTBOX = JSON.stringify(OUTBOX_MOUNT);
const V48 = dc(`\n    ${WS},\n    ${JSON.stringify(HOST_GIT_MOUNT)}, // ro\n    ${OUTBOX}\n  `, '');
const EDITED_HOST = 'source=${localWorkspaceFolder}/.git,target=/var/lib/adw/host.git,type=bind';

test('devcontainer: the host .git mount moves out of mounts, byte for byte', () => {
  const { text, changes, manual, reseed } = migrateDevcontainerText(V48);
  assert.equal(text, dc(`\n    ${WS},\n    ${OUTBOX}\n  `, HOST_GIT_MOUNT));
  assert.equal(changes.length, 1, changes.join('\n'));
  assert.match(changes[0], /^workspaceMount: "" → the host \.git mount.*JetBrains/);
  assert.equal(reseed, false);
  assert.deepEqual(manual, []);
  assert.deepEqual(migrateDevcontainerText(text).changes, []);
});

test('devcontainer: a hand-edited host .git mount moves as written', () => {
  const { text } = migrateDevcontainerText(dc(`\n    ${WS},\n    ${JSON.stringify(EDITED_HOST)},\n    ${OUTBOX}\n  `, ''));
  const out = parseJsonc(text, 'out');
  assert.equal(out.workspaceMount, EDITED_HOST);
  assert.ok(!out.mounts.some((m) => targetOf(m) === HOST_GIT_TARGET), text);
});

test('devcontainer: "" without a host .git mount gets adw\'s', () => {
  const { text } = migrateDevcontainerText(dc(`\n    ${WS},\n    ${OUTBOX}\n  `, ''));
  const out = parseJsonc(text, 'out');
  assert.equal(out.workspaceMount, HOST_GIT_MOUNT);
  assert.deepEqual(out.mounts, [OLD_WORKSPACE_VOLUME_MOUNT, OUTBOX_MOUNT]);
});

test('devcontainer: the target shape is left alone', () => {
  for (const host of [HOST_GIT_MOUNT, EDITED_HOST]) {
    const input = dc(`\n    ${WS},\n    ${OUTBOX}\n  `, host);
    assert.deepEqual(migrateDevcontainerText(input), { text: input, changes: [], manual: [], reseed: false });
  }
});

test('devcontainer: an object-form host .git mount is reported', () => {
  const input = dc(`\n    ${WS},\n    { "source": "\${localWorkspaceFolder}/.git", "target": "/var/lib/adw/host.git", "type": "bind" },\n    ${OUTBOX}\n  `, '');
  const { text, changes, manual } = migrateDevcontainerText(input);
  assert.equal(text, input);
  assert.deepEqual(changes, []);
  assert.equal(manual.length, 1);
  assert.match(manual[0], /host\.git/);
  assert.ok(manual[0].includes(HOST_GIT_MOUNT), manual[0]);
});

test('devcontainer: no host .git mount is left in mounts next to the workspaceMount (Docker refuses two on one target)', () => {
  const host = JSON.stringify(HOST_GIT_MOUNT);
  const slash = JSON.stringify(EDITED_HOST.replace('host.git,', 'host.git/,'));
  for (const [input, workspaceMount] of [
    [dc(`\n    ${WS},\n    ${host},\n    ${host},\n    ${OUTBOX}\n  `, ''), HOST_GIT_MOUNT], // listed twice
    [dc(`\n    ${WS},\n    ${slash},\n    ${OUTBOX}\n  `, ''), JSON.parse(slash)], // a trailing slash on the target
    [dc(`\n    ${WS},\n    ${host},\n    ${OUTBOX}\n  `, HOST_GIT_MOUNT), HOST_GIT_MOUNT], // a hand edit that kept it in mounts
  ]) {
    const { text, changes, reseed } = migrateDevcontainerText(input);
    assert.equal(text, dc(`\n    ${WS},\n    ${OUTBOX}\n  `, workspaceMount));
    assert.ok(changes.length >= 1, input);
    assert.equal(reseed, false);
  }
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

// The template's text from the paragraph before "## Your code in the container" up to the next heading.
const SECTION_START = TEMPLATE_README.indexOf('The project lives in a Docker volume');
const SECTION = TEMPLATE_README.slice(SECTION_START, TEMPLATE_README.indexOf('\n## 2. Log in your coding agent', SECTION_START) + 1);

test('readme: inserts "Your code in the container" before section 2 and drops the node_modules volume sentence', () => {
  assert.ok(SECTION.includes('## Your code in the container') && SECTION.includes('git fetch adw'), SECTION);
  const { text, changes, manual } = migrateReadmeText(OLD_README);
  assert.deepEqual(manual, []);
  assert.equal(changes.length, 2, changes.join('\n'));
  assert.ok(text.includes(`**Dev Containers: Reopen in Container**.\n\n${SECTION}## 2. Log in your coding agent\n`), text);
  assert.doesNotMatch(text, /node_modules/);
  assert.match(text, /Keep the `\/workspace` volume, the two git mounts, the `dev` user and the\n`ghcr\.io\/marxxxx\/ai-dev-workflow\/\*` Features: the runtime depends on them\. Run `npx @strobl_dev\/adw@<version> upgrade` to\n/);
});

test('readme: idempotent', () => {
  const once = migrateReadmeText(OLD_README).text;
  assert.deepEqual(migrateReadmeText(once), { text: once, changes: [], manual: [] });
  const current = TEMPLATE_README.replace(/@@[A-Z_]+@@/g, '');
  assert.deepEqual(migrateReadmeText(current), { text: current, changes: [], manual: [] });
});

test('readme: CRLF stays CRLF; a reflowed node_modules sentence is still removed', () => {
  const reflowed = OLD_README.replace('Each `node_modules`\ndirectory has', 'Each\n`node_modules` directory has').replace(/\n/g, '\r\n');
  const { text, changes } = migrateReadmeText(reflowed);
  assert.equal(changes.length, 2);
  assert.ok(!/(^|[^\r])\n/.test(text), 'only CRLF line ends');
  assert.ok(text.includes(SECTION.replace(/\n/g, '\r\n')));
  assert.doesNotMatch(text, /node_modules/);
});

test('readme: without the section 2 heading or the known sentence, the user is told what to do by hand', () => {
  const custom = OLD_README.replace('## 2. Log in your coding agent', '## Logins')
    .replace('Each `node_modules`\ndirectory has its own named volume', 'Every `node_modules`\nfolder has its own named volume');
  const { text, changes, manual } = migrateReadmeText(custom);
  assert.ok(!text.includes('## Your code in the container'));
  assert.equal(changes.length, 0);
  assert.equal(manual.length, 2, manual.join('\n'));
  assert.match(manual[0], /\.adw\/README\.md.*Your code in the container/);
  assert.match(manual[1], /\.adw\/README\.md.*node_modules/);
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
  const upgraded = parseJsonc(fs.readFileSync(path.join(root, DEVCONTAINER_FILE), 'utf8'), 'x');
  assert.equal(upgraded.workspaceMount, HOST_GIT_MOUNT);
  assert.equal(upgraded.mounts[0], OLD_WORKSPACE_VOLUME_MOUNT);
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

test('migrateWorkspaceVolume: the host .git move alone prints no commit note', () => withRepo((root) => {
  // The next ./adw.sh recreates the container but keeps the workspace volume: nothing is cloned again.
  fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), V48);
  const { files, notes } = migrateWorkspaceVolume(root);
  assert.ok(files.some((f) => f.file === DEVCONTAINER_FILE), JSON.stringify(files));
  assert.deepEqual(notes, []);
  // A mount below /workspace was already in the clone: no note about it either.
  fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), V48.replace(`${WS},`, `${WS},\n    "source=c,target=/workspace/.cache,type=volume",`));
  assert.deepEqual(migrateWorkspaceVolume(root).notes, []);
}));

test('migrateWorkspaceVolume: updates an existing .adw/README.md, also when devcontainer.json is done; dryRun writes nothing', () => withRepo((root) => {
  fs.mkdirSync(path.join(root, '.adw'));
  fs.writeFileSync(path.join(root, README_FILE), OLD_README);
  const dry = migrateWorkspaceVolume(root, { dryRun: true });
  assert.ok(dry.files.some((f) => f.file === README_FILE && f.changes.length === 2));
  assert.equal(fs.readFileSync(path.join(root, README_FILE), 'utf8'), OLD_README);

  migrateWorkspaceVolume(root);
  assert.equal(fs.readFileSync(path.join(root, README_FILE), 'utf8'), migrateReadmeText(OLD_README).text);
  fs.writeFileSync(path.join(root, README_FILE), OLD_README);
  const second = migrateWorkspaceVolume(root);
  assert.deepEqual(second.files.map((f) => f.file), [README_FILE]);
  assert.deepEqual(second.notes, []);
  assert.deepEqual(migrateWorkspaceVolume(root), { files: [], manual: [], notes: [] });
}));

test('migrateWorkspaceVolume: a mount kept below /workspace gets a note, in both files', () => withRepo((root) => {
  const mine = '{ "source": "my-cache", "target": "/workspace/.cache", "type": "volume" }';
  fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), dc(`${mine}, ${MASK}`));
  const { notes } = migrateWorkspaceVolume(root);
  assert.equal(notes.filter((n) => /^\/workspace\/\.cache stays mounted below \/workspace/.test(n)).length, 1, notes.join('\n'));
  assert.deepEqual(migrateWorkspaceVolume(root).notes, []);

  fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), '{ "dockerComposeFile": "compose.yml", "service": "ai-dev-workflow" }\n');
  fs.writeFileSync(path.join(root, DEVCONTAINER_COMPOSE), OLD_COMPOSE.replace('- "..:/workspace:cached"', '- "..:/workspace:cached"\n      - "data:/workspace/data"'));
  const compose = migrateWorkspaceVolume(root).notes;
  assert.equal(compose.filter((n) => /^\/workspace\/data stays mounted below/.test(n)).length, 1, compose.join('\n'));

  // Only volumes count, in short and long syntax; a list item elsewhere that merely contains ":/workspace/" does not.
  fs.writeFileSync(path.join(root, DEVCONTAINER_COMPOSE), OLD_COMPOSE
    .replace('- "..:/workspace:cached"', '- "..:/workspace:cached"\n      - type: volume\n        source: cache\n        target: /workspace/.cache')
    .replace('    env_file:', '    command:\n      - "PATH=/usr/bin:/workspace/bin"\n    env_file:'));
  const long = migrateWorkspaceVolume(root).notes.filter((n) => /stays mounted below/.test(n));
  assert.deepEqual(long.map((n) => n.split(' ')[0]), ['/workspace/.cache']);
}));

test('migrateWorkspaceVolume: an adw remote left on a moved folder\'s outbox is re-pointed and reported', () => withRepo((root) => {
  assert.equal(spawnSync('git', ['-C', root, 'remote', 'add', 'adw', '/old/place/.adw/outbox']).status, 0);
  const { files } = migrateWorkspaceVolume(root);
  assert.deepEqual(files.find((f) => f.file === '.git/config')?.changes, ["pointed the remote adw at this folder's .adw/outbox (the project moved)"]);
  assert.ok(hasRemote(root).stdout.trim().endsWith(`${path.basename(root)}/.adw/outbox`));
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

test('the toolstack seed uses the mount targets and skips the host remote named in constants.mjs', () => {
  const toolstack = path.join(FIXTURES, '..', '..', '..', '..', 'features', 'src', 'toolstack');
  const seed = fs.readFileSync(path.join(toolstack, 'lib', 'seed-workspace.mjs'), 'utf8');
  const bin = fs.readFileSync(path.join(toolstack, 'bin', 'adw-seed-workspace'), 'utf8');
  for (const text of [seed, bin]) {
    assert.ok(text.includes(`process.env.ADW_HOST_GIT || '${HOST_GIT_TARGET}'`));
    assert.ok(text.includes(`process.env.ADW_OUTBOX || '${OUTBOX_TARGET}'`));
    assert.deepEqual([...new Set(text.match(/\/var\/lib\/adw\/[\w.-]+/g))].sort(), [HOST_GIT_TARGET, OUTBOX_TARGET].sort());
  }
  assert.ok(seed.includes(`const HOST_REMOTE = '${HOST_REMOTE}';`));
  assert.match(seed, /match\[1\] === CONTAINER_REMOTE \|\| match\[1\] === HOST_REMOTE\) continue;/);
});

test('the toolstack trusts both mount targets in the system git config, which an IDE does not replace', () => {
  const install = fs.readFileSync(path.join(FIXTURES, '..', '..', '..', '..', 'features', 'src', 'toolstack', 'install.sh'), 'utf8');
  // VS Code replaces ~/.gitconfig with the host's when it connects, which drops the seed's --global entries.
  assert.ok(install.includes(`for trusted in ${HOST_GIT_TARGET} ${OUTBOX_TARGET}; do`), 'install.sh trusts both mount targets');
  assert.ok(install.includes("printf '[safe]\\n\\tdirectory = %s\\n' \"$trusted\" >> /etc/gitconfig"), 'in the system git config');
});
