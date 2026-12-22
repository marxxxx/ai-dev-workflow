# Fixed volume names Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `./adw.sh`, VS Code and JetBrains IDEs share one `/workspace`, one set of logins and one set of caches per project, through volumes named after the project.

**Architecture:** `constants.mjs` gets the mounts as functions of a volume name, and `init`, the compose migration and the test fixtures all write them through `devcontainerConfig`. `upgrade` rewrites existing files textually in `workspace-volume.mjs`. A new leaf module asks Docker for the project's old volume names, so the cleanup command names only those.

**Tech Stack:** Node >= 24, builtins only, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-22-jetbrains-workspacemount-design.md`

## Global Constraints

- Zero runtime dependencies; LF line endings.
- A new non-test `agent-src/lib/*.mjs` is listed in `package.json` `files` in the same commit.
- `devcontainer.json` is project-owned: `upgrade` edits it textually, keeps comments and CRLF, and is idempotent.
- Volume names: `adw-workspace-<name>`, `adw-state-<name>` (always), `adw-dotnet-<name>` (only with `dotnet-stack`), `adw-dind-<name>` (only with `docker-in-docker`).
- `upgrade` never deletes a volume and never prints a cleanup command with a name filter for the workspace, state, dotnet or dind volumes.
- Compose mode does not change. The Features keep their `${devcontainerId}` mounts.
- User docs say only what the user needs: no state that existed only on this branch.
- Tests cover logic only, not prose.
- Baseline on this Windows machine: 33 tests fail on `main` too (symlink permission, path case). Compare against that list, do not fix them here.

## Review Focus

- A project name Docker cannot take as is (`Wire Terminal (v2)`, only non-Latin letters): a valid volume name, never an empty one (Task 1).
- A user's own `/workspace` volume named with `${devcontainerId}`: reported, not moved into `workspaceMount`, where the CLI would not resolve it (Task 2).
- A commented-out `dotnet-stack` Feature, or one pinned by digest: no dotnet volume for the first, one for the second (Task 2).
- A mount that already sits on an adw target with a trailing slash or in object form: kept, no second mount on that target (Task 2).
- Docker missing, stopped or hanging during `upgrade`: the upgrade still finishes, with the general cleanup note (Task 3).

---

### Task 1: Named mounts, written by `init`, the compose migration and the fixtures

**Files:**
- Modify: `agent-src/lib/identity.mjs`, `agent-src/lib/constants.mjs:46-59`, `agent-src/lib/container.mjs` (`devcontainerConfig`, `renderDevcontainerFiles`, `writeContainerFiles`), `agent-src/lib/devcontainer-migrate.mjs` (`translate`, `imageShape`, `migrateCompose`), `agent-src/lib/workspace-volume.mjs` (rename only), `docker/devcontainer-fixture.mjs`
- Test: `agent-src/lib/container.test.mjs`, `agent-src/lib/devcontainer-migrate.test.mjs`, `docker/tests/devcontainer-fixture.test.mjs`; rename only in `agent-src/lib/workspace-volume.test.mjs`, `agent-src/cli.test.mjs`, `e2e/local/devcontainer.test.mjs`

**Interfaces:**
- Produces, `identity.mjs`: `volumeSlug(...names: (string|undefined)[]): string`, the first name whose `kebabCase` is not empty, else `'project'`.
- Produces, `constants.mjs`:
  - `OLD_WORKSPACE_VOLUME_MOUNT`: today's `WORKSPACE_VOLUME_MOUNT`, renamed, same value.
  - `FEATURE_VOLUMES`: `[{ feature: 'toolstack', volume: 'adw-state', target: '/var/lib/adw/state' }, { feature: 'dotnet-stack', volume: 'adw-dotnet', target: '/var/cache/adw/dotnet' }, { feature: 'docker-in-docker', volume: 'adw-dind', target: '/var/lib/docker' }]`
  - `workspaceVolumeMount(volumeName: string): string`
  - `adwMounts(volumeName: string, featureIds: string[]): string[]`: `HOST_GIT_MOUNT`, `OUTBOX_MOUNT`, then the `FEATURE_VOLUMES` whose Feature is in `featureIds`.
- Produces: `devcontainerConfig`, `renderDevcontainerFiles` and `translate` take an optional `volumeName` (default `volumeSlug(name)`); `fixtureConfig` takes `volumeName` (default `'adw-fixture'`).

- [ ] **Step 1: Rename `WORKSPACE_VOLUME_MOUNT` to `OLD_WORKSPACE_VOLUME_MOUNT`** in every file `git grep -l WORKSPACE_VOLUME_MOUNT -- agent-src docker e2e` lists. Run `node --test agent-src/lib/workspace-volume.test.mjs agent-src/lib/container.test.mjs`; expected: same result as before.

- [ ] **Step 2: Write the failing tests**

In `container.test.mjs` (replaces "the host .git mount is the workspaceMount …"):

```js
test('volumeSlug: the first name Docker can use, never empty', () => {
  assert.equal(volumeSlug('Wire Terminal (v2)'), 'wire-terminal-v2');
  assert.equal(volumeSlug('Wire_Terminal'), 'wire-terminal');
  assert.equal(volumeSlug('项目', 'my shop'), 'my-shop');
  assert.equal(volumeSlug(undefined, ''), 'project');
});

test('devcontainerConfig: the workspace volume is the workspaceMount; mounts hold the git mounts and the Feature volumes', () => {
  const state = 'source=adw-state-demo,target=/var/lib/adw/state,type=volume';
  const dotnet = 'source=adw-dotnet-demo,target=/var/cache/adw/dotnet,type=volume';
  const dind = 'source=adw-dind-demo,target=/var/lib/docker,type=volume';
  for (const [opts, volumes] of [
    [{ stack: 'node' }, [state]],
    [{ stack: 'dotnet' }, [state, dotnet]],
    [{ stack: 'generic', dind: true }, [state, dind]],
  ]) {
    const c = devcontainerConfig({ ...args, ...opts });
    assert.equal(c.workspaceMount, 'source=adw-workspace-demo,target=/workspace,type=volume');
    assert.deepEqual(c.mounts, [HOST_GIT_MOUNT, OUTBOX_MOUNT, ...volumes]);
    assert.ok(!JSON.stringify(c).includes('devcontainerId'));
  }
});

test('FEATURE_VOLUMES sit on the targets the Features mount: the project mount replaces the Feature\'s', () => {
  for (const { feature, volume, target } of FEATURE_VOLUMES) {
    const file = new URL(`../../features/src/${feature}/devcontainer-feature.json`, import.meta.url);
    const { mounts } = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(mounts, [{ source: `${volume}-\${devcontainerId}`, target, type: 'volume' }], feature);
  }
});

test('writeContainerFiles: a project name without usable letters falls back to the folder name', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    writeContainerFiles(root, { ...args, name: '项目' });
    const c = parseJsonc(fs.readFileSync(path.join(root, DEVCONTAINER_FILE), 'utf8'), 'x');
    assert.equal(c.workspaceMount, workspaceVolumeMount(volumeSlug(path.basename(root))));
  } finally { cleanup(); }
});
```

In `devcontainer-migrate.test.mjs`, change the two image-shape tests to `volumeName: 'shop'` (passed through `extra`): `workspaceMount` is `workspaceVolumeMount('shop')` and `mounts` starts with `adwMounts('shop', ['toolstack'])`, followed by the project's own mounts as today (add the Feature the fixture's stack brings, if any). Add to the `migrateCompose` tests: with `project.name` `Shop App` in `.adw/project.json`, the written `workspaceMount` is `workspaceVolumeMount('shop-app')`, not the compose project's name.

In `devcontainer-fixture.test.mjs`: `fixtureConfig({ stack: 'dotnet', baseImage, volumeName: 'f1' })` has `workspaceMount` `workspaceVolumeMount('f1')` and `mounts` `adwMounts('f1', ['toolstack', 'dotnet-stack'])`; the `workspaceMount` of two `prepareFixture` calls differ.

- [ ] **Step 3: Run them to verify they fail**

Run: `node --test agent-src/lib/container.test.mjs agent-src/lib/devcontainer-migrate.test.mjs docker/tests/devcontainer-fixture.test.mjs`
Expected: FAIL, `volumeSlug` / `workspaceVolumeMount` is not exported.

- [ ] **Step 4: Implement the interfaces above.**
  - The comment above the mounts in `constants.mjs` says: the names are fixed because `${devcontainerId}` differs per tool, and the CLI does not resolve it in `workspaceMount`.
  - `writeContainerFiles` passes `volumeName: volumeSlug(opts.name, path.basename(projectRoot))`.
  - `migrateCompose` passes `volumeName: volumeSlug(proj.project?.name, path.basename(root))` to `translate`. `composeShape` ignores it.
  - `prepareFixture` and `publishedFixture` pass `volumeName: volumeSlug(path.basename(workspace))`; the folder comes from `mkdtemp`, so it is unique.

- [ ] **Step 5: Run the three files again**, plus `node --test agent-src/lib/onboard.test.mjs agent-src/cli.test.mjs`. Expected: only baseline failures. Until Task 2, `upgrade` still reports the new `workspaceMount` as customized; a test that fails only because of that warning is updated in Task 2, and the commit message says so.

- [ ] **Step 6: Commit** `feat(container): name the volumes after the project, so every tool shares them`

---

### Task 2: `upgrade` moves existing projects

**Files:**
- Modify: `agent-src/lib/workspace-volume.mjs`, `agent-src/container/README.md` ("Your code in the container"), `.devcontainer/devcontainer.json`
- Test: `agent-src/lib/workspace-volume.test.mjs`, `agent-src/cli.test.mjs:661-690`, `agent-src/lib/devcontainer-migrate.test.mjs`

**Interfaces:**
- Consumes: Task 1's `volumeSlug`, `workspaceVolumeMount`, `adwMounts`, `FEATURE_VOLUMES`, `OLD_WORKSPACE_VOLUME_MOUNT`.
- Produces: `migrateDevcontainerText(text: string, { volumeName: string }): { text, changes: string[], manual: string[], reseed: boolean, hadVolume: boolean, relogin: boolean }`.
  - `reseed`: the `workspaceMount` became adw's fixed volume.
  - `hadVolume`: `adw-workspace-${devcontainerId}` was mounted, so a container clone exists.
  - `relogin`: the state mount was added.
  - All three are `false` when nothing changed and in compose mode.
- Produces: exported strings `UNPUSHED_NOTE` and `LOGIN_NOTE`.

- [ ] **Step 1: Write the failing tests.** They replace the `devcontainer:` tests that expect the host `.git` mount as `workspaceMount`. Keep the tests on masks, comments, CRLF, compose mode and a missing `workspaceMount`, with the new expected shape.

```js
const FIXED = workspaceVolumeMount('x');
const [HOST, OUTBOX, STATE, DOTNET, DIND] = adwMounts('x', ['toolstack', 'dotnet-stack', 'docker-in-docker']).map((m) => JSON.stringify(m));
const OLD_WS = JSON.stringify(OLD_WORKSPACE_VOLUME_MOUNT);
const up = (text) => migrateDevcontainerText(text, { volumeName: 'x' });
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

test('devcontainer: a file in the new shape stays, whatever its names are', () => {
  for (const text of [TARGET, TARGET.replaceAll('-x,', '-second-checkout,')]) {
    assert.deepEqual(up(text), { text, changes: [], manual: [], reseed: false, hadVolume: false, relogin: false });
  }
});

test('devcontainer: Feature volumes follow the installed Features', () => {
  const reg = 'ghcr.io/marxxxx/ai-dev-workflow';
  const mounts = (features) => parseJsonc(up(withFeatures(V48, features)).text, 'x').mounts.map((m) => JSON.stringify(m));
  assert.deepEqual(mounts(`"${reg}/dotnet-stack:1.0.4": {}, "${reg}/docker-in-docker:1.0.1": {}`), [HOST, OUTBOX, STATE, DOTNET, DIND]);
  assert.deepEqual(mounts(`"${reg}/dotnet-stack@sha256:${'a'.repeat(64)}": {}`), [HOST, OUTBOX, STATE, DOTNET]);
  assert.deepEqual(mounts(`\n // "${reg}/dotnet-stack:1.0.4": {}\n`), [HOST, OUTBOX, STATE]);
  // Added by hand after the upgrade: the next upgrade gives it the fixed volume, and asks for nothing else.
  const later = up(withFeatures(TARGET, `"${reg}/dotnet-stack:1.0.4": {}`));
  assert.ok(later.text.includes(DOTNET));
  assert.deepEqual([later.reseed, later.relogin], [false, false]);
});

test('devcontainer: a user\'s own volume stays', () => {
  const ws = 'source=mine,target=/workspace,type=volume';
  const r = up(dc(`"${ws}", ${HOST}, ${OUTBOX}`, ''));
  assert.equal(parseJsonc(r.text, 'x').workspaceMount, ws);
  assert.equal(r.reseed, false);
  assert.equal(r.text.split(ws).length, 2, 'mounted once');
  // On an adw target, also with a trailing slash or as an object: no second mount there.
  for (const own of ['"source=logins,target=/var/lib/adw/state/,type=volume"', '{ "source": "logins", "target": "/var/lib/adw/state", "type": "volume" }']) {
    const kept = up(dc(`${OLD_WS}, ${HOST}, ${OUTBOX}, ${own}`, ''));
    assert.ok(kept.text.includes(own) && !kept.text.includes('adw-state-x'), kept.text);
    assert.equal(kept.relogin, false);
  }
});

test('devcontainer: what cannot move is reported with the new shape, and nothing changes', () => {
  for (const input of [
    dc(`"source=mine-\${devcontainerId},target=/workspace,type=volume", ${HOST}`, ''), // the CLI does not resolve it in workspaceMount
    dc(`{ "source": "mine", "target": "/workspace", "type": "volume" }, ${HOST}`, ''),
    dc('', 'source=${localWorkspaceFolder},target=/workspace,type=bind,consistency=cached'),
    dc('', 'source=mine-${devcontainerId},target=/workspace,type=volume'),
  ]) {
    const { text, changes, manual } = up(input);
    assert.deepEqual([text, changes, manual.length], [input, [], 1]);
    for (const part of [FIXED, JSON.parse(HOST), JSON.parse(OUTBOX), JSON.parse(STATE)]) assert.ok(manual[0].includes(part), part);
  }
});

test('readme: the sentence on moved folders is brought up to date, also when reflowed', () => {
  const current = TEMPLATE_README.replace(/@@[A-Z_]+@@/g, '');
  const old = current.replace(README_MOVED, 'A moved project folder gets a\nfresh volume (and a fresh clone).');
  assert.notEqual(old, current);
  const { text, changes } = migrateReadmeText(old);
  assert.equal(changes.length, 1);
  assert.ok(text.includes(README_MOVED) && !text.includes('fresh clone'));
});
```

`README_MOVED` is a new export of `workspace-volume.mjs`: `'A moved project folder keeps its volume.'`

For `migrateWorkspaceVolume`: with `.adw/project.json` `{"project":{"name":"My Shop"}}` the written file mounts `adw-workspace-my-shop`, without that file the folder's `volumeSlug`. `notes` contain `COMMIT_NOTE`, `UNPUSHED_NOTE` and `LOGIN_NOTE` for `V48`; `COMMIT_NOTE` and `LOGIN_NOTE` but not `UNPUSHED_NOTE` for `OLD_DC`; and are `[]` on the second run. In `cli.test.mjs` the upgraded file has `workspaceVolumeMount(volumeSlug(<the test project's name>))` and `mounts` include `HOST_GIT_MOUNT`.

- [ ] **Step 2: Run** `node --test agent-src/lib/workspace-volume.test.mjs`. Expected: FAIL.

- [ ] **Step 3: Implement `migrateDevcontainerText`.** Reuse `mountFields` (add `type`), `mountOf`, `replaceArray` and `withMounts`; delete `onHostGit`, `isHostGit` and the code that moves the host `.git` mount into `workspaceMount`. By the current `workspaceMount`:
  - `OLD_WORKSPACE_MOUNT`, `OLD_WORKSPACE_VOLUME_MOUNT` or `''` becomes `workspaceVolumeMount(volumeName)`, or the user's own string mount on `/workspace` as written.
  - A `type=volume` mount on `/workspace` whose source has no `${devcontainerId}` stays.
  - Everything else goes to `manual`, including a user mount on `/workspace` in `mounts` that is an object or uses `${devcontainerId}`.

  In both changing cases `adw-workspace-${devcontainerId}` leaves `mounts`, and each of `adwMounts(volumeName, ids)` whose target is free is appended in that order. Compare targets after `path.posix.normalize` without a trailing slash. `ids` is `toolstack` plus the Features in the parsed `features` keys that start with `<registry>/<id>` followed by `:` or `@` (registry from `loadFeaturesConfig()`).

- [ ] **Step 4: Implement the rest of `workspace-volume.mjs`.** `migrateWorkspaceVolume` reads the name with `readJson(PROJECT_FILE)`, as `devcontainer-migrate.mjs` does. Exact texts:
  - `UNPUSHED_NOTE`: ``Work in the container that you never pushed stays in the old volume. To get it: put the previous .devcontainer/devcontainer.json back, run ./adw.sh, run git push host <branch> in the container and git fetch adw on the host, then restore the new file.``
  - `LOGIN_NOTE`: ``Log in once more in the new container (coding agents and ticketing CLI). ./adw.sh, VS Code and JetBrains IDEs then share the logins.``

- [ ] **Step 5: Edit `agent-src/container/README.md`.** The last paragraph of "Your code in the container" becomes:

````markdown
Removing the volume loses work you have not pushed. A moved project folder keeps its volume.
`./adw.sh rebuild` keeps the volume too.

### Several tools, checkouts and sessions

The volumes are named after the project (`adw-workspace-<name>`, `adw-state-<name>`, …) in
`.devcontainer/devcontainer.json`, so `./adw.sh`, VS Code and JetBrains IDEs share the code, the logins and the
caches. A JetBrains IDE starts a container of its own on them. With the docker-in-docker Feature, run only one of
the two containers at a time: two Docker daemons on one volume can corrupt it.

A second host checkout of this project, or another project with the same name, gets the same volumes. Give it other
names in its `devcontainer.json` if it needs its own.

For parallel sessions, use one container with several terminals and a git worktree for each session:

```sh
cd /workspace
echo '.worktrees/' >> .git/info/exclude
git worktree add .worktrees/<name> -b <branch>
```

Keep worktrees below `/workspace`, or they are lost when the container is recreated. Ports, databases and the Docker
daemon stay shared between them.
````

- [ ] **Step 6: Edit this repo's `.devcontainer/devcontainer.json`** by hand (its current `workspaceMount` is this branch's first version, which `upgrade` reports): `workspaceMount` is `workspaceVolumeMount('ai-dev-workflow')`, and `mounts` are the host `.git`, the outbox, `adw-state-ai-dev-workflow` and the existing legacy-home mount. Leave the Feature pins alone. Check: `migrateDevcontainerText(<file>, { volumeName: 'ai-dev-workflow' }).changes` is `[]` and `manual` is `[]`.

- [ ] **Step 7: Run** `node --test agent-src/lib/workspace-volume.test.mjs agent-src/lib/devcontainer-migrate.test.mjs agent-src/lib/container.test.mjs agent-src/cli.test.mjs`. Expected: only baseline failures.

- [ ] **Step 8: Commit** `feat(upgrade): move existing projects to the fixed volume names`

---

### Task 3: The cleanup command names only this project's old volumes

**Files:**
- Create: `agent-src/lib/old-volumes.mjs`, `agent-src/lib/old-volumes.test.mjs`
- Modify: `agent-src/lib/workspace-volume.mjs` (`migrateWorkspaceVolume`), `e2e/local/devcontainer.mjs:217-222`, `package.json` (`files`)

**Interfaces:**
- Consumes: `reseed` and `relogin` of Task 2.
- Produces, `old-volumes.mjs`:
  - `localFolderLabel(root: string): string`, moved unchanged from `e2e/local/devcontainer.mjs`, which imports it from here.
  - `oldVolumeNames(root: string, { run }?): string[]`, sorted and without duplicates; `[]` on any failure.
  - `cleanupNote(names: string[]): string`
- `run(args: string[]): { status, stdout }` defaults to `spawnSync(process.env.ADW_DOCKER || 'docker', args, …)` with a 10 s timeout, and a shell only for a `.cmd` on Windows.
- `migrateWorkspaceVolume` takes an optional `dockerRun`, passed on as `run`.

- [ ] **Step 1: Write the failing tests**

```js
const ID = '1tevq6nbcv56vrlqv5jtd5l26m5bpg2vseabpc1dbqpn8scohcoe'; // 52 digits, as the Dev Container CLI writes them
const inspected = (...names) => JSON.stringify([{ Mounts: [{ Type: 'bind', Source: '/p' }, ...names.map((Name) => ({ Type: 'volume', Name }))] }]);

test('oldVolumeNames: the per-container volumes of this folder\'s containers', () => {
  const calls = [];
  const run = (args) => {
    calls.push(args);
    return { status: 0, stdout: args[0] === 'ps' ? 'c1\nc2\n' : inspected(`adw-workspace-${ID}`, `adw-state-${ID}`, 'adw-state-shop', `adw-nm-${ID}-root`, 'pgdata', `adw-state-${ID}`) };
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

test('cleanupNote: exact names, never a command that also hits other projects', () => {
  assert.match(cleanupNote(['a', 'b']), /docker volume rm a b(?![\w-])/);
  for (const note of [cleanupNote(['a']), cleanupNote([])]) assert.doesNotMatch(note, /docker volume rm \$\(/);
  assert.doesNotMatch(cleanupNote([]), /docker volume rm/);
});
```

In `workspace-volume.test.mjs`: for `V48` the last note is `cleanupNote(names)` with the names `dockerRun` yields, also with `dryRun`; `dockerRun` is not called when nothing changes or in compose mode. Every other `migrateWorkspaceVolume` test passes a `dockerRun` that returns `{ status: 1, stdout: '' }`.

- [ ] **Step 2: Run** `node --test agent-src/lib/old-volumes.test.mjs`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement.** A volume is old when it matches `/^adw-(workspace|state|dotnet|dind)-[0-9a-v]{52}$/`. `migrateWorkspaceVolume` appends the note when `reseed || relogin`. Exact texts:
  - With names: ``After the next ./adw.sh, and once you have pushed what you need, remove this project's old volumes: docker volume rm <names>. A JetBrains IDE had its own: docker volume ls --filter name=adw- shows them with 32 hex digits at the end.``
  - Without: ``This project's old volumes stay until you remove them. docker volume ls --filter name=adw- lists the volumes of all your projects; the old ones end in a long id instead of a project name. Remove only those you recognize.``

- [ ] **Step 4: Add `agent-src/lib/old-volumes.mjs` to `package.json` `files`**, after `workspace-volume.mjs`.

- [ ] **Step 5: Run** `node --test agent-src/lib/old-volumes.test.mjs agent-src/lib/workspace-volume.test.mjs agent-src/cli.test.mjs e2e/local/devcontainer.test.mjs e2e/local/package.test.mjs`, and `npm pack --dry-run 2>&1 | grep old-volumes`. Expected: only baseline failures; the pack lists `old-volumes.mjs` without its test.

- [ ] **Step 6: Commit** `feat(upgrade): name the project's old volumes in the cleanup note`

---

### Task 4: E2E: trials stay isolated, the smoke checks the names

**Files:**
- Modify: `e2e/local/devcontainer.mjs:60-97` (comments only), `docker/tests/devcontainer-smoke.mjs`
- Test: `e2e/local/devcontainer.test.mjs`

**Interfaces:**
- Consumes: `workspaceVolumeMount`, `adwMounts`, `volumeSlug`.

- [ ] **Step 1: Write the test.** It replaces "a host .git workspaceMount is dropped for a trial". It should pass at once, because it pins existing behavior against the new shape; if it fails, trials would write into the user's volumes, so fix `overrideConfig`.

```js
test('overrideConfig: a trial gets none of the project\'s shared volumes', () => {
  const base = { image: 'b', workspaceMount: workspaceVolumeMount('shop'), mounts: adwMounts('shop', ['toolstack', 'dotnet-stack', 'docker-in-docker']) };
  const { config } = overrideConfig({ config: base, composeMode: false }, { tag: 't', checkout: '/runs/1/work' });
  assert.equal(config.workspaceMount, '');
  assert.deepEqual(config.mounts, [
    'source=/runs/1/work,target=/workspace,type=bind',
    'source=adw-state-shop-${devcontainerId},target=/var/lib/adw/state,type=volume',
    'source=adw-dotnet-shop-${devcontainerId},target=/var/cache/adw/dotnet,type=volume',
    'source=adw-dind-shop-${devcontainerId},target=/var/lib/docker,type=volume',
    `type=tmpfs,target=${HOST_GIT_TARGET}`, `type=tmpfs,target=${OUTBOX_TARGET}`,
  ]);
});
```

- [ ] **Step 2: Run** `node --test e2e/local/devcontainer.test.mjs`. Expected: the new test passes, otherwise only baseline failures.

- [ ] **Step 3: Update the comments of `overrideConfig`.** The image's label carries the workspace volume only for projects from v0.46 to v0.48; newer ones have it in `workspaceMount`, which the label does not hold.

- [ ] **Step 4: Extend the smoke.** Its config is rendered with `` name: `smoke-${randomUUID()}` ``. Right after the first `up`:

```js
  const volumes = JSON.parse(ok(docker(['inspect', '--type', 'container', '--format', '{{json .Mounts}}', id]), 'docker inspect'))
    .filter(m => m.Type === 'volume').map(m => `${m.Name} ${m.Destination}`).sort();
  assert.deepEqual(volumes, [`adw-state-${name} /var/lib/adw/state`, `adw-workspace-${name} /workspace`], 'the container mounts other volumes than the fixed names');
```

  The existing checks after `--remove-existing-container` already show that a recreated container finds the same clone and logins. Add `fixed volume names` to the final `passed` line.

- [ ] **Step 5: Run the smoke locally.** `node docker/build.mjs`, then `node docker/tests/devcontainer-smoke.mjs`, in the background. Expected: `devcontainer smoke passed`. If it cannot run on this Windows host, record the error and leave the check to the CI `container` job; do not report it as passed.

- [ ] **Step 6: Commit** `test(e2e): trials keep their own volumes, the smoke checks the fixed names`

---

### Task 5: Docs, Feature versions, full verification

**Files:**
- Modify: `README.md:321`, `docker/README.md` (203-218, 243-248, 396, 462-463), `AGENTS.md` (`container.mjs` and `workspace-volume.mjs` entries, plus one for `old-volumes.mjs`), `features/src/{toolstack,dotnet-stack,docker-in-docker}/README.md`
- Derived by `sync`: `features/versions.json`, `features/src/*/devcontainer-feature.json`, `agent-src/config/features.json`

- [ ] **Step 1: `README.md`**, the v0.49 note:

```markdown
**Upgrading to v0.49.** Rider and other JetBrains IDEs can open the Dev Container, and `./adw.sh`, VS Code and the IDE now share one clone of the project, the logins and the caches. **Push your container work first** (`git push host <branch>` in the container, `git fetch adw` on the host), then run `upgrade`. The next `./adw.sh` starts on new volumes: it clones `/workspace` from your committed state, and you log in once more. Teammates should push their container work before they pull this change. `upgrade` prints how to remove the old volumes. A second checkout of the same project now shares its volumes; `.adw/README.md` explains how to separate them and how to run parallel sessions.
```

- [ ] **Step 2: `docker/README.md`, `AGENTS.md` and the three Feature READMEs.** Replace every `adw-{workspace,state,dotnet,dind}-<devcontainerId>` description. In the repo docs: the name comes from the project, every tool shares it, the workspace volume is the `workspaceMount`, and a moved folder keeps it. In the Feature READMEs: the Feature's own default stays `${devcontainerId}`, which differs per tool; mount a fixed name on the same target to share it, as adw does. The snippet in `toolstack/README.md` becomes the spec's shape with `my-project` as the name.

- [ ] **Step 3: Sync the Feature versions.** `node docker/tools/inventory.mjs sync`, then `node docker/tools/inventory.mjs check`. Expected: `Tool pins are in sync`. `git diff --stat` shows version changes for `toolstack`, `dotnet-stack` and `docker-in-docker` only, and no lockfile.

- [ ] **Step 4: Look for leftovers.** `git grep -nE 'WORKSPACE_VOLUME_MOUNT|adw-(workspace|state|dotnet|dind)-(<|\$\{)devcontainerId' -- . ':!docs/superpowers'`. Expected: only `OLD_WORKSPACE_VOLUME_MOUNT`, the `devcontainer-feature.json` files, the Feature READMEs' note on the default, tests and the code that recognizes the old names.

- [ ] **Step 5: Run everything in parallel parts** (agent-src, e2e/lib, e2e/local, docker + features) and compare the failing test names with `origin/main`. Expected: no failure that `main` does not have.

- [ ] **Step 6: Try the real upgrade** on a scratch git repo with the v0.48 `devcontainer.json` (`git show v0.48.0:.devcontainer/devcontainer.json`) and a `.adw/project.json` named `Wire Terminal`: `upgrade --dry-run`, `upgrade`, `upgrade`. Expected: the first writes nothing; the second writes `adw-workspace-wire-terminal` and prints the four notes; the third changes nothing.

- [ ] **Step 7: Commit** `docs: shared volumes for every tool; bump the Features`
