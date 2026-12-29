import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  COMMIT_NOTE, LOGIN_NOTE, README_DOCKER, README_MOVED, UNPUSHED_NOTE, VOLUMES_NOTE, dockerVolumeNote, fixedDockerNote,
  migrateDevcontainerText, migrateComposeText, migrateReadmeText, migrateWorkspaceVolume,
} from './workspace-volume.mjs';
import { volumeSlug } from './identity.mjs';
import { cleanupNote } from './old-volumes.mjs';
import { parseJsonc } from './jsonc.mjs';
import {
  DEVCONTAINER_COMPOSE, DEVCONTAINER_FILE, README_FILE, HOST_GIT_MOUNT, HOST_GIT_TARGET, HOST_REMOTE, OLD_WORKSPACE_MOUNT, OUTBOX_TARGET,
  OLD_WORKSPACE_VOLUME_MOUNT, PROJECT_FILE, adwMounts, workspaceVolumeMount,
} from './constants.mjs';
import { makeTmpRoot } from '../test-helpers.mjs';

// Static copies of the old shapes: this repo's devcontainer.json and .adw/README.md before the workspace
// volume, and the compose.yml composeShape wrote for the compose-sidecars fixture (commit 5c57777).
const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'workspace-volume');
const OLD_DC = fs.readFileSync(path.join(FIXTURES, 'devcontainer.json'), 'utf8');
const OLD_COMPOSE = fs.readFileSync(path.join(FIXTURES, 'compose.yml'), 'utf8');
const OLD_README = fs.readFileSync(path.join(FIXTURES, 'README.md'), 'utf8');
const TEMPLATE_README = fs.readFileSync(path.join(FIXTURES, '..', '..', '..', 'container', 'README.md'), 'utf8');

/** A small image-mode devcontainer.json with `extra` inside its mounts array. */
const dc = (mounts, workspaceMount = OLD_WORKSPACE_MOUNT) => `{
  // mine
  "name": "x",
  "workspaceMount": ${JSON.stringify(workspaceMount)},
  "mounts": [${mounts}]
}
`;
const MASK = '{ "source": "adw-nm-${devcontainerId}-root", "target": "/workspace/node_modules", "type": "volume" }';

const FIXED = workspaceVolumeMount('x');
const [HOST, OUTBOX, STATE, DOTNET] = adwMounts('x', ['toolstack', 'dotnet-stack']).map((m) => JSON.stringify(m));
const OLD_WS = JSON.stringify(OLD_WORKSPACE_VOLUME_MOUNT);
const up = (text) => migrateDevcontainerText(text, { volumeName: 'x' });
// What v0.46 to v0.48 wrote (here with a comment on the host .git mount), and what it becomes.
const V48 = dc(`\n    ${OLD_WS},\n    ${HOST}, // ro\n    ${OUTBOX}\n  `, '');
const TARGET = dc(`\n    ${HOST}, // ro\n    ${OUTBOX},\n    ${STATE}\n  `, FIXED);
const withFeatures = (text, features) => text.replace('"mounts"', `"features": {${features}},\n  "mounts"`);

test('devcontainer: v0.46 to v0.48 moves to the fixed names', () => {
  const r = up(V48);
  assert.equal(r.text, TARGET);
  assert.deepEqual([r.manual, r.reseed, r.hadVolume, r.relogin], [[], true, true, true]);
});

test('devcontainer: the bind of v0.45 moves too; there was no container clone', () => {
  const r = up(dc(`\n    ${MASK}\n  `));
  assert.equal(r.text, dc(`\n    ${HOST},\n    ${OUTBOX},\n    ${STATE}\n  `, FIXED));
  assert.deepEqual([r.reseed, r.hadVolume, r.relogin], [true, false, true]);
});

test('devcontainer: a real file loses its masks and keeps every other byte', () => {
  const { text, changes, manual } = up(OLD_DC);
  const out = parseJsonc(text, 'out');
  assert.equal(out.workspaceMount, FIXED);
  assert.deepEqual(out.mounts, ['source=ai-dev-workflow_agent-home,target=/var/lib/adw/legacy-home,type=volume,readonly', ...adwMounts('x', ['toolstack'])]);
  assert.equal(text.slice(0, text.indexOf('"workspaceMount"')), OLD_DC.slice(0, OLD_DC.indexOf('"workspaceMount"')));
  assert.ok(text.includes(OLD_DC.slice(OLD_DC.indexOf('"workspaceFolder"'), OLD_DC.indexOf('"mounts"'))), 'the rest stays byte for byte');
  assert.equal(changes.length, 3, changes.join('\n'));
  assert.deepEqual(manual, []);
});

test('devcontainer: a file in the new shape stays, whatever its names are', () => {
  for (const text of [TARGET, TARGET.replaceAll('-x,', '-second-checkout,')]) {
    assert.deepEqual(up(text), { text, changes: [], manual: [], reseed: false, hadVolume: false, relogin: false, dockerVolume: null, fixedDocker: null });
  }
});

test('devcontainer: Feature volumes follow the installed Features', () => {
  const reg = 'ghcr.io/marxxxx/ai-dev-workflow';
  const mounts = (features) => parseJsonc(up(withFeatures(V48, features)).text, 'x').mounts.map((m) => JSON.stringify(m));
  assert.deepEqual(mounts(`"${reg}/dotnet-stack:1.0.4": {}, "${reg}/docker-in-docker:1.0.1": {}`), [HOST, OUTBOX, STATE, DOTNET]);
  assert.deepEqual(mounts(`"${reg}/dotnet-stack@sha256:${'a'.repeat(64)}": {}`), [HOST, OUTBOX, STATE, DOTNET]);
  assert.deepEqual(mounts(`\n // "${reg}/dotnet-stack:1.0.4": {}\n`), [HOST, OUTBOX, STATE]);
  // Added by hand after the upgrade: the next upgrade gives it the fixed volume, and asks for nothing else.
  const later = up(withFeatures(TARGET, `"${reg}/dotnet-stack:1.0.4": {}`));
  assert.ok(later.text.includes(DOTNET));
  assert.deepEqual([later.reseed, later.relogin], [false, false]);
});

const DIND_FEATURE = '"ghcr.io/marxxxx/ai-dev-workflow/docker-in-docker:1.0.2": {}';
const dindMount = (name) => `"source=adw-dind-${name},target=/var/lib/docker,type=volume"`;
// What v0.49 wrote with docker-in-docker (here with a comment on the Docker volume).
const v49 = (name = 'x', docker = dindMount(name)) => withFeatures(
  dc(`\n    ${HOST},\n    ${OUTBOX},\n    ${STATE.replace('-x,', `-${name},`)},\n    // docker\n    ${docker}\n  `, workspaceVolumeMount(name)), DIND_FEATURE);

test('devcontainer: the Docker volume of v0.49 goes, so each container has its own', () => {
  const r = up(v49());
  assert.deepEqual(parseJsonc(r.text, 'x').mounts, adwMounts('x', ['toolstack']));
  assert.ok(r.text.includes('// docker'), 'the comment stays');
  assert.deepEqual([r.dockerVolume, r.changes.length, r.reseed, r.relogin, r.manual], ['adw-dind-x', 1, false, false, []]);
  assert.deepEqual(up(r.text).changes, []);
  const crlf = up(v49().replace(/\n/g, '\r\n')).text;
  assert.ok(!/(^|[^\r])\n/.test(crlf) && !crlf.includes('adw-dind-'), crlf);
});

test('devcontainer: a renamed project or checkout loses its Docker volume too', () => {
  for (const name of ['old-name', 'x-2']) assert.equal(up(v49(name)).dockerVolume, `adw-dind-${name}`);
  // The workspace is a volume of the user's: the project name still tells.
  assert.equal(up(v49().replace('adw-workspace-x', 'mine')).dockerVolume, 'adw-dind-x');
  // Renamed as well: the name of the logins volume tells.
  assert.equal(up(v49('old-name').replace('adw-workspace-old-name', 'mine')).dockerVolume, 'adw-dind-old-name');
});

test('devcontainer: the Docker volume goes also when the workspace stays as the user made it', () => {
  const bind = 'source=${localWorkspaceFolder},target=/workspace,type=bind,consistency=cached';
  for (const text of [v49().replace(FIXED, bind), v49().replace(`  "workspaceMount": ${JSON.stringify(FIXED)},\n`, '')]) {
    const r = up(text);
    assert.deepEqual([r.dockerVolume, r.changes.length, r.manual.length], ['adw-dind-x', 1, 1], r.manual.join('\n'));
    assert.deepEqual(parseJsonc(r.text, 'x').mounts, adwMounts('x', ['toolstack']));
    assert.equal(parseJsonc(r.text, 'x').workspaceMount, parseJsonc(text, 'x').workspaceMount);
    assert.deepEqual(up(r.text).changes, []);
  }
});

test("devcontainer: the user's own Docker volume stays", () => {
  for (const own of [dindMount('shared'), '"source=images,target=/var/lib/docker,type=volume"',
    '{ "source": "images", "target": "/var/lib/docker", "type": "volume" }', '"source=adw-dind-x,target=/data,type=volume"']) {
    const text = v49('x', own);
    assert.deepEqual([up(text).text, up(text).dockerVolume], [text, null], own);
  }
  // Only one that several containers would share is worth a warning.
  assert.equal(up(v49('x', dindMount('shared'))).fixedDocker, 'adw-dind-shared');
  const perContainer = v49('x', dindMount('${devcontainerId}')).replaceAll('adw-state-x', 'adw-state-${devcontainerId}');
  assert.deepEqual([up(perContainer).text, up(perContainer).fixedDocker], [perContainer, null]);
});

test('migrateWorkspaceVolume: a Docker volume of the user that all containers share keeps its warning', () => withRepo((root) => {
  fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), v49('x', dindMount('shared')));
  fs.mkdirSync(path.join(root, '.adw'));
  const old = 'With the docker-in-docker Feature, run only one of the two containers at a time: two Docker daemons on one volume can corrupt it.';
  const readme = `# x\n\n## Your code in the container\n\n${old}\n`;
  fs.writeFileSync(path.join(root, README_FILE), readme);
  assert.deepEqual(upgradeVolumes(root).notes, [fixedDockerNote('adw-dind-shared')]);
  assert.equal(fs.readFileSync(path.join(root, README_FILE), 'utf8'), readme);
  fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), v49());
  upgradeVolumes(root);
  assert.ok(fs.readFileSync(path.join(root, README_FILE), 'utf8').includes(README_DOCKER));
}));

test('devcontainer: a volume of the user stays', () => {
  const ws = 'source=mine,target=/workspace,type=volume';
  const r = up(dc(`"${ws}", ${HOST}, ${OUTBOX}`, ''));
  assert.equal(parseJsonc(r.text, 'x').workspaceMount, ws);
  assert.equal(r.reseed, false);
  assert.equal(r.text.split(ws).length, 2, 'mounted once');
  // Without a type, Docker mounts a volume.
  assert.deepEqual(up(up(dc('"source=mine,target=/workspace"', '')).text).manual, []);
  // On an adw target, also with a trailing slash or as an object: no second mount there.
  for (const own of ['"source=logins,target=/var/lib/adw/state/,type=volume"', '{ "source": "logins", "target": "/var/lib/adw/state", "type": "volume" }']) {
    const kept = up(dc(`${OLD_WS}, ${HOST}, ${OUTBOX}, ${own}`, ''));
    assert.ok(kept.text.includes(own) && !kept.text.includes('adw-state-x'), kept.text);
    assert.equal(kept.relogin, false);
  }
  // Below /workspace: not the workspace.
  const nested = '{ "source": "my-cache", "target": "/workspace/.cache", "type": "volume" }';
  const { text } = up(dc(`\n    // my cache\n    ${nested},\n    ${MASK}\n  `));
  assert.ok(text.includes(`    // my cache\n    ${nested},\n`), text);
  assert.equal(parseJsonc(text, 'x').workspaceMount, FIXED);
});

test('devcontainer: what cannot move is reported with the new shape, and nothing changes', () => {
  for (const input of [
    dc(`"source=mine-\${devcontainerId},target=/workspace,type=volume", ${HOST}`, ''), // the CLI does not resolve it in workspaceMount
    dc(`{ "source": "mine", "target": "/workspace", "type": "volume" }, ${HOST}`, ''),
    dc(`"${OLD_WORKSPACE_MOUNT}", ${HOST}`, ''), // as the workspaceMount it would look like the one adw wrote, and go at the next upgrade
    dc(MASK, 'source=${localWorkspaceFolder},target=/workspace,type=bind,consistency=cached'), // still a bind: it needs its masks
    dc('', 'source=mine-${devcontainerId},target=/workspace,type=volume'),
    `{\n  "name": "x",\n  "mounts": [ ${MASK} ]\n}\n`,
  ]) {
    const { text, changes, manual } = up(input);
    assert.deepEqual([text, changes, manual.length], [input, [], 1]);
    for (const part of [FIXED, JSON.parse(HOST), JSON.parse(OUTBOX), JSON.parse(STATE)]) assert.ok(manual[0].includes(part), part);
  }
});

test('devcontainer: a kept mount keeps its comments; a mask takes its same-line comment along', () => {
  const mine = '"source=mine,target=/data,type=volume"';
  const added = `    ${HOST},\n    ${OUTBOX},\n    ${STATE}\n`;
  const cases = [
    [`\n    ${MASK},\n    ${mine} // KEEP ME\n  `, `\n    ${mine}, // KEEP ME\n${added}  `],
    [`\n    ${mine}, // KEEP ME\n    ${MASK}, // the mask\n  `, `\n    ${mine}, // KEEP ME\n${added}  `],
    [`\n    ${mine} /* KEEP */,\n    ${MASK}\n  `, `\n    ${mine}, /* KEEP */\n${added}  `],
    [`\n    // mine\n    ${mine},\n    ${MASK}\n    // tail\n  `, `\n    // mine\n    ${mine},\n${added}    // tail\n  `],
  ];
  for (const [mounts, expected] of cases) {
    const { text } = up(dc(mounts));
    assert.equal(text, dc(expected, FIXED));
    assert.equal(up(text).text, text, 'idempotent');
  }
});

test('devcontainer: comments above a removed mount stay, for the next one or the end of the list', () => {
  const mine = '    // my AWS creds, enable when needed:\n    // "source=${localEnv:HOME}/.aws,target=/home/dev/.aws,type=bind",\n';
  const first = up(dc(`\n${mine}    ${OLD_WS},\n    ${HOST},\n    ${OUTBOX}\n  `, ''));
  assert.equal(first.text, dc(`\n${mine}    ${HOST},\n    ${OUTBOX},\n    ${STATE}\n  `, FIXED));
  // The removed one is the last, and nothing is added behind it.
  const last = up(dc(`\n    ${HOST},\n    ${OUTBOX},\n    ${STATE},\n${mine}    ${OLD_WS}\n    // tail\n  `, ''));
  assert.equal(last.text, dc(`\n    ${HOST},\n    ${OUTBOX},\n    ${STATE}\n${mine}    // tail\n  `, FIXED));
  for (const { text } of [first, last]) assert.equal(up(text).text, text, 'idempotent');
});

test('devcontainer: CRLF files stay CRLF; a new mounts array goes after a same-line comment', () => {
  assert.equal(up(V48.replace(/\n/g, '\r\n')).text, TARGET.replace(/\n/g, '\r\n'));
  const input = `{\n  "workspaceMount": ${JSON.stringify(OLD_WORKSPACE_MOUNT)} // note\n}\n`;
  assert.equal(up(input).text, `{\n  "workspaceMount": ${JSON.stringify(FIXED)}, // note\n  "mounts": [\n    ${HOST},\n    ${OUTBOX},\n    ${STATE}\n  ]\n}\n`);
});

test('devcontainer: string-form masks are removed too', () => {
  const { text } = up(dc('\n    "source=adw-nm-${devcontainerId}-apps-web,target=/workspace/apps/web/node_modules,type=volume"\n  '));
  assert.deepEqual(parseJsonc(text, 'out').mounts, adwMounts('x', ['toolstack']));
});

test('devcontainer: idempotent', () => {
  for (const input of [OLD_DC, V48, dc(`\n    ${MASK}\n  `), dc(''), dc(`${HOST}`, OLD_WORKSPACE_VOLUME_MOUNT)]) {
    const once = up(input);
    const twice = up(once.text);
    assert.equal(twice.text, once.text);
    assert.deepEqual([once.manual, twice.changes, twice.manual], [[], [], []]);
  }
});

test('devcontainer: compose mode only loses its masks; the mounts belong in compose.yml', () => {
  const input = `{ "dockerComposeFile": "compose.yml", "service": "x", "mounts": [ ${MASK} ] }`;
  const { text, manual, reseed, hadVolume, relogin } = up(input);
  assert.deepEqual(parseJsonc(text, 'out').mounts, []);
  assert.deepEqual([manual, reseed, hadVolume, relogin], [[], false, false, false]);
  assert.deepEqual(up('{ "dockerComposeFile": "compose.yml" }').changes, []);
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

test('readme: the sentence on moved folders is brought up to date, also when reflowed', () => {
  const current = TEMPLATE_README.replace(/@@[A-Z_]+@@/g, '');
  const old = current.replace(README_MOVED, 'A moved project folder gets a\nfresh volume (and a fresh clone).');
  assert.notEqual(old, current);
  const { text, changes } = migrateReadmeText(old);
  assert.equal(changes.length, 1);
  assert.ok(text.includes(README_MOVED) && !text.includes('fresh clone'));
});

test('readme: the warning about two containers with docker-in-docker goes, also when reflowed', () => {
  assert.ok(TEMPLATE_README.replace(/\s+/g, ' ').includes(README_DOCKER), 'the template has the sentence');
  const old = 'With the docker-in-docker Feature, run only one of\nthe two containers at a time: two Docker daemons on one volume can corrupt it.';
  const { text, changes, manual } = migrateReadmeText(`# x\n\n## Your code in the container\n\n${old}\n`);
  assert.deepEqual([changes.length, manual], [1, []]);
  assert.ok(text.includes(README_DOCKER) && !text.includes('only one of'));
  assert.deepEqual(migrateReadmeText(text).changes, []);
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
/** migrateWorkspaceVolume with a docker that knows no container. */
const upgradeVolumes = (root, opts = {}) => migrateWorkspaceVolume(root, { dockerRun: () => ({ status: 1, stdout: '' }), ...opts });
const hasRemote = (root) => spawnSync('git', ['-C', root, 'remote', 'get-url', 'adw'], { encoding: 'utf8' });

test('migrateWorkspaceVolume: writes the files, .gitkeep, .gitignore lines and the adw remote; dryRun writes nothing', () => withRepo((root) => {
  const dry = upgradeVolumes(root, { dryRun: true });
  assert.deepEqual(dry.files.map((f) => f.file), [DEVCONTAINER_FILE]);
  assert.equal(fs.readFileSync(path.join(root, DEVCONTAINER_FILE), 'utf8'), OLD_DC);
  assert.ok(!fs.existsSync(path.join(root, '.adw')));
  assert.ok(!fs.existsSync(path.join(root, '.gitignore')));
  assert.notEqual(hasRemote(root).status, 0);

  const real = upgradeVolumes(root);
  const upgraded = parseJsonc(fs.readFileSync(path.join(root, DEVCONTAINER_FILE), 'utf8'), 'x');
  assert.equal(upgraded.workspaceMount, workspaceVolumeMount(volumeSlug(path.basename(root))), 'no .adw/project.json: the folder name');
  assert.ok(upgraded.mounts.includes(HOST_GIT_MOUNT));
  assert.ok(fs.existsSync(path.join(root, '.adw', 'outbox', '.gitkeep')));
  const ignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8').split('\n');
  assert.ok(ignore.includes('.adw/outbox/*') && ignore.includes('!.adw/outbox/.gitkeep'));
  const remote = hasRemote(root);
  assert.equal(remote.status, 0);
  assert.ok(remote.stdout.trim().endsWith('.adw/outbox'), remote.stdout);
  // The bind of v0.45: no container clone, so nothing unpushed can be left in an old volume.
  assert.deepEqual(real.notes, [COMMIT_NOTE, LOGIN_NOTE, VOLUMES_NOTE, cleanupNote([])]);
  assert.deepEqual(dry.notes, real.notes);
  assert.deepEqual(real.manual, []);
  assert.ok(real.files.some((f) => f.file === DEVCONTAINER_FILE && f.changes.length === 3));

  const again = upgradeVolumes(root);
  assert.deepEqual(again, { files: [], manual: [], notes: [] });
}));

test('migrateWorkspaceVolume: names the volumes after the project and says what stays in the old ones', () => withRepo((root) => {
  fs.mkdirSync(path.join(root, '.adw'));
  fs.writeFileSync(path.join(root, PROJECT_FILE), '{ "project": { "name": "My Shop" } }');
  fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), V48);
  const { notes } = upgradeVolumes(root);
  const written = parseJsonc(fs.readFileSync(path.join(root, DEVCONTAINER_FILE), 'utf8'), 'x');
  assert.equal(written.workspaceMount, workspaceVolumeMount('my-shop'));
  assert.deepEqual(written.mounts, adwMounts('my-shop', ['toolstack']));
  assert.deepEqual(notes, [COMMIT_NOTE, UNPUSHED_NOTE, LOGIN_NOTE, cleanupNote([])]);
  assert.deepEqual(upgradeVolumes(root), { files: [], manual: [], notes: [] });
}));

test('migrateWorkspaceVolume: the cleanup note names the old volumes of this project; docker runs only when they are left behind', () => withRepo((root) => {
  const old = `adw-state-${'a'.repeat(52)}`;
  const dockerRun = (args) => ({ status: 0, stdout: args[0] === 'ps' ? 'c1\n' : JSON.stringify([{ Mounts: [{ Type: 'volume', Name: old }] }]) });
  fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), V48);
  assert.equal(upgradeVolumes(root, { dockerRun, dryRun: true }).notes.at(-1), cleanupNote([old]));
  assert.equal(upgradeVolumes(root, { dockerRun }).notes.at(-1), cleanupNote([old]));
  const never = () => assert.fail('docker must not run');
  upgradeVolumes(root, { dockerRun: never }); // done already
  fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), '{ "dockerComposeFile": "compose.yml", "service": "ai-dev-workflow" }\n');
  fs.writeFileSync(path.join(root, DEVCONTAINER_COMPOSE), OLD_COMPOSE);
  assert.ok(upgradeVolumes(root, { dockerRun: never }).files.length);
}));

test('migrateWorkspaceVolume: says once that Docker starts with other data, and names the old volume', () => withRepo((root) => {
  fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), v49());
  assert.deepEqual(upgradeVolumes(root, { dryRun: true }).notes, [dockerVolumeNote('adw-dind-x')]);
  assert.deepEqual(upgradeVolumes(root).notes, [dockerVolumeNote('adw-dind-x')]);
  assert.deepEqual(upgradeVolumes(root).notes, []);
  assert.match(dockerVolumeNote('adw-dind-x'), /docker volume rm adw-dind-x(?![\w-])/);
  // From v0.48 the Docker data stays where it is: nothing to say.
  fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), withFeatures(V48, DIND_FEATURE));
  const { notes } = upgradeVolumes(root);
  assert.ok(!notes.some((n) => n.includes('starts with other data')), notes.join('\n'));
}));

test('migrateWorkspaceVolume: updates an existing .adw/README.md, also when devcontainer.json is done; dryRun writes nothing', () => withRepo((root) => {
  fs.mkdirSync(path.join(root, '.adw'));
  fs.writeFileSync(path.join(root, README_FILE), OLD_README);
  const dry = upgradeVolumes(root, { dryRun: true });
  assert.ok(dry.files.some((f) => f.file === README_FILE && f.changes.length === 2));
  assert.equal(fs.readFileSync(path.join(root, README_FILE), 'utf8'), OLD_README);

  upgradeVolumes(root);
  assert.equal(fs.readFileSync(path.join(root, README_FILE), 'utf8'), migrateReadmeText(OLD_README).text);
  fs.writeFileSync(path.join(root, README_FILE), OLD_README);
  const second = upgradeVolumes(root);
  assert.deepEqual(second.files.map((f) => f.file), [README_FILE]);
  assert.deepEqual(second.notes, []);
  assert.deepEqual(upgradeVolumes(root), { files: [], manual: [], notes: [] });
}));

test('migrateWorkspaceVolume: a mount kept below /workspace gets a note, in both files', () => withRepo((root) => {
  const mine = '{ "source": "my-cache", "target": "/workspace/.cache", "type": "volume" }';
  fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), dc(`${mine}, ${MASK}`));
  const { notes } = upgradeVolumes(root);
  assert.equal(notes.filter((n) => /^\/workspace\/\.cache stays mounted below \/workspace/.test(n)).length, 1, notes.join('\n'));
  assert.deepEqual(upgradeVolumes(root).notes, []);

  fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), '{ "dockerComposeFile": "compose.yml", "service": "ai-dev-workflow" }\n');
  fs.writeFileSync(path.join(root, DEVCONTAINER_COMPOSE), OLD_COMPOSE.replace('- "..:/workspace:cached"', '- "..:/workspace:cached"\n      - "data:/workspace/data"'));
  const compose = upgradeVolumes(root).notes;
  assert.equal(compose.filter((n) => /^\/workspace\/data stays mounted below/.test(n)).length, 1, compose.join('\n'));

  // Only volumes count, in short and long syntax; a list item elsewhere that merely contains ":/workspace/" does not.
  fs.writeFileSync(path.join(root, DEVCONTAINER_COMPOSE), OLD_COMPOSE
    .replace('- "..:/workspace:cached"', '- "..:/workspace:cached"\n      - type: volume\n        source: cache\n        target: /workspace/.cache')
    .replace('    env_file:', '    command:\n      - "PATH=/usr/bin:/workspace/bin"\n    env_file:'));
  const long = upgradeVolumes(root).notes.filter((n) => /stays mounted below/.test(n));
  assert.deepEqual(long.map((n) => n.split(' ')[0]), ['/workspace/.cache']);
}));

test('migrateWorkspaceVolume: an adw remote left on a moved folder\'s outbox is re-pointed and reported', () => withRepo((root) => {
  assert.equal(spawnSync('git', ['-C', root, 'remote', 'add', 'adw', '/old/place/.adw/outbox']).status, 0);
  const { files } = upgradeVolumes(root);
  assert.deepEqual(files.find((f) => f.file === '.git/config')?.changes, ["pointed the remote adw at this folder's .adw/outbox (the project moved)"]);
  assert.ok(hasRemote(root).stdout.trim().endsWith(`${path.basename(root)}/.adw/outbox`));
}));

test('migrateWorkspaceVolume: compose.yml is migrated too; no devcontainer.json means nothing to do', () => withRepo((root) => {
  fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), '{ "dockerComposeFile": "compose.yml", "service": "ai-dev-workflow" }\n');
  fs.writeFileSync(path.join(root, DEVCONTAINER_COMPOSE), OLD_COMPOSE);
  const { files, notes } = upgradeVolumes(root);
  assert.ok(files.some((f) => f.file === DEVCONTAINER_COMPOSE));
  assert.ok(fs.readFileSync(path.join(root, DEVCONTAINER_COMPOSE), 'utf8').includes('"../.git:/var/lib/adw/host.git:ro"'));
  assert.equal(notes.length, 1, 'no adw-nm note for compose masks');
  const { root: empty, cleanup } = makeTmpRoot();
  try {
    assert.deepEqual(upgradeVolumes(empty), { files: [], manual: [], notes: [] });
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
