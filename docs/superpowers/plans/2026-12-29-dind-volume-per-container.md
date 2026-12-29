# One Docker Volume per Container Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Containers of one project can run at the same time, each with a working Docker daemon on a volume of its own.

**Architecture:** adw stops writing the `adw-dind-<project>` mount, so the `docker-in-docker` Feature's default (`adw-dind-${devcontainerId}`) applies. `upgrade` removes the mount adw wrote earlier, textually, and says what happens to the old data. A runtime test starts two checkouts side by side.

**Tech Stack:** Node >= 24 builtins, `node --test`, Docker, `@devcontainers/cli` (pinned in `docker/tools/build`).

**Spec:** `docs/superpowers/specs/2026-12-29-dind-volume-per-container-design.md` (ticket #209)

## Global Constraints

- Zero runtime dependencies; LF line endings.
- Never edit generated files or derived pins by hand; `node docker/tools/inventory.mjs sync` derives them.
- Workspace, login (`adw-state`) and .NET (`adw-dotnet`) volumes keep their project names.
- Never delete a user's volume; `upgrade` only prints commands. No name filter in a delete command.
- Compose mode stays as it is. No version bump: this goes into v0.50.0.
- User docs state only what the user sees and does.
- `.serena/project.yml` has a local change of the user: never stage it.
- Run independent test files in parallel, one tool call.

## Review Focus

1. A project renamed after v0.49: the mount still has the old name, and must go too (Task 1).
2. A second checkout whose volumes were renamed by hand (`…-shop-2`): the mount goes, and the note names that volume (Task 1).
3. A user's own volume on `/var/lib/docker`, as a string or an object: stays (Task 1).
4. An upgrade from v0.48 with docker-in-docker: the per-container Docker volume is in use again and must not be offered for deletion (Task 1).
5. A comment above the removed mount, and CRLF files: both survive (Task 1).

---

### Task 1: The generator and `upgrade`

**Files:**
- Modify: `agent-src/lib/constants.mjs:49-73`, `agent-src/lib/workspace-volume.mjs`, `agent-src/lib/old-volumes.mjs`
- Modify: `.devcontainer/devcontainer.json` (by running the new `upgrade` code, Step 7)
- Test: `agent-src/lib/container.test.mjs`, `agent-src/lib/workspace-volume.test.mjs`, `agent-src/lib/old-volumes.test.mjs`

**Interfaces:**
- Produces: `FEATURE_VOLUMES` without `docker-in-docker`; `dockerVolumeNote(name: string): string` exported from `workspace-volume.mjs`; `migrateDevcontainerText` returns `dockerVolume: string | null` (the removed volume's name) in place of `sharesDocker`. `DIND_NOTE` and `DIND_TARGET` are gone.

- [ ] **Step 1: Change the tests**

`container.test.mjs`, in "devcontainerConfig: the workspace volume is the workspaceMount…": drop the `dind` constant; the dind row becomes

```js
    [{ stack: 'generic', dind: true }, [state]], // the Feature's own volume, one per container
```

`workspace-volume.test.mjs`: import `dockerVolumeNote` instead of `DIND_NOTE`; `DIND` leaves the destructured `adwMounts`; the expected mounts in "Feature volumes follow the installed Features" lose `DIND`; `sharesDocker: false` becomes `dockerVolume: null`. Replace the test "warns about two Docker daemons…" and add:

```js
const DIND_FEATURE = '"ghcr.io/marxxxx/ai-dev-workflow/docker-in-docker:1.0.2": {}';
const dindMount = (name) => `"source=adw-dind-${name},target=/var/lib/docker,type=volume"`;
// What v0.49 wrote with docker-in-docker.
const v49 = (name = 'x', docker = dindMount(name)) => withFeatures(dc(`\n    ${HOST},\n    ${OUTBOX},\n    ${STATE},\n    // docker\n    ${docker}\n  `, workspaceVolumeMount(name)), DIND_FEATURE);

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
});

test("devcontainer: the user's own Docker volume stays", () => {
  for (const own of [dindMount('shared'), '"source=images,target=/var/lib/docker,type=volume"', '{ "source": "images", "target": "/var/lib/docker", "type": "volume" }', '"source=adw-dind-x,target=/data,type=volume"']) {
    const text = v49('x', own);
    assert.deepEqual([up(text).text, up(text).dockerVolume], [text, null], own);
  }
});

test('migrateWorkspaceVolume: says once that Docker starts with other data, and names the old volume', () => withRepo((root) => {
  fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), v49());
  assert.deepEqual(upgradeVolumes(root, { dryRun: true }).notes, [dockerVolumeNote('adw-dind-x')]);
  assert.deepEqual(upgradeVolumes(root).notes, [dockerVolumeNote('adw-dind-x')]);
  assert.deepEqual(upgradeVolumes(root).notes, []);
  assert.match(dockerVolumeNote('adw-dind-x'), /docker volume rm adw-dind-x(?![\w-])/);
  // From v0.48 the Docker data stays where it is: nothing to say.
  fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), withFeatures(V48, DIND_FEATURE));
  const { notes } = upgradeVolumes(root);
  assert.ok(!notes.some((n) => n.includes('Docker starts')), notes.join('\n'));
}));
```

`old-volumes.test.mjs`: add `adw-dind-${ID}` to the inspected names in the first test (the expected result stays: it is in use), and in the `cleanupNote` test:

```js
  for (const note of [cleanupNote(['a']), cleanupNote([])]) {
    assert.match(note, /adw-dind-/, 'says that these are in use');
    assert.doesNotMatch(note, /images and databases/);
  }
```

- [ ] **Step 2: Run them; they fail**

Run: `node --test agent-src/lib/container.test.mjs agent-src/lib/workspace-volume.test.mjs agent-src/lib/old-volumes.test.mjs`
Expected: FAIL, first with "does not provide an export named 'dockerVolumeNote'".

- [ ] **Step 3: `constants.mjs`**

Remove the `docker-in-docker` row of `FEATURE_VOLUMES`. Its comment says: the volumes several containers can share; the Docker volume of docker-in-docker is left out on purpose, because two daemons on one `/var/lib/docker` corrupt it, so the Feature's own `adw-dind-${devcontainerId}` applies.

- [ ] **Step 4: `workspace-volume.mjs`**

In `migrateDevcontainerText`, in image mode, a mount is the shared Docker volume when its target is `/var/lib/docker`, its type is `volume` or missing, and its source is `adw-dind-<name>`, `<name>` being `volumeName` or the suffix of an `adw-workspace-<name>` source of the resulting `workspaceMount` (`next ?? value`). `mountOf` must also return `type` for the object form. Such a mount does not stay (`stays`), and adds this change line:

`removed the Docker volume <source>: each container has its own now`

The early returns for a customized `workspaceMount` stay as they are. `dockerVolumeNote(name)` returns exactly:

```js
`Docker in the container starts with other data after the next start: images are pulled again, and databases in it must be set up again. The old data stays in the volume ${name}. `
  + `To delete it for good, once every tool and every other checkout of this project uses the new devcontainer.json: docker volume rm ${name}`
```

`migrateWorkspaceVolume` pushes it where it pushed `DIND_NOTE`. Update the JSDoc and the file's header comment.

- [ ] **Step 5: `old-volumes.mjs`**

`OLD_VOLUME` loses `dind`. `cleanupNote(names)` with names: they "still hold container work you did not push, and the sessions and settings of your coding agents"; the JetBrains sentence ends "…with 32 hex digits at the end. Keep the adw-dind-… volumes: Docker in the container uses them." Without names: the same last sentence, and "They hold unpushed container work and agent sessions and settings, so remove only those you recognize."

- [ ] **Step 6: Run the tests of Step 2 again**

Expected: PASS. Then, in parallel, `node --test agent-src/*.test.mjs`, `node --test agent-src/lib/*.test.mjs`, `node --test e2e/lib/*.test.mjs e2e/local/*.test.mjs e2e/tasks/_shared/tests/checks.test.mjs`, `node --test docker/tests/*.test.mjs`. Expected: 0 failures.

- [ ] **Step 7: This repo's own file**

Run: `node -e "import('./agent-src/lib/workspace-volume.mjs').then(m=>{const fs=require('fs'),f='.devcontainer/devcontainer.json';const r=m.migrateDevcontainerText(fs.readFileSync(f,'utf8'),{volumeName:'ai-dev-workflow'});fs.writeFileSync(f,r.text);console.log(r.changes)})"`
Expected: one change line; `git diff` shows only the mount (and the comma before it) gone.

- [ ] **Step 8: Commit**

```bash
git add agent-src/lib .devcontainer/devcontainer.json
git commit -m "fix(container): one Docker volume per container, so two daemons never share one (#209)"
```

### Task 2: Two containers side by side

**Files:**
- Create: `docker/tests/dind-two-containers.mjs`
- Modify: `docker/verify-runtime.sh` (run it after `devcontainer-smoke.mjs`), `docker/README.md:563-572` (name it in the list of CI checks)

**Interfaces:**
- Consumes: `renderDevcontainerFiles({ name, stack, backend, harnesses, dind: true })`, `prepareFixture({ stack, baseImage, featuresDir, tmp, config })`, `DEVCONTAINER_CLI`, as `devcontainer-smoke.mjs` uses them.

- [ ] **Step 1: Write the script**

It takes the generator's config for one project name (`dind-<uuid>`), keeps only the `toolstack` and `docker-in-docker` Features (nothing else matters here, and the build stays short), and writes it into two fixture folders. It starts both with `devcontainer up`, A and then B, so that B builds from A's cache. Assertions:

```js
  // both daemons answer while both containers run
  for (const checkout of [a, b]) sh(checkout, 'docker info --format "{{.ID}}"');
  assert.notEqual(volume(idA, '/var/lib/docker'), volume(idB, '/var/lib/docker'));
  for (const target of ['/workspace', '/var/lib/adw/state']) assert.equal(volume(idA, target), volume(idB, target), target);
  // Docker data is per container and survives a recreated one; made offline
  sh(a, 'tar -c --files-from /dev/null | docker import - adw-marker:1');
  assert.notEqual(exec(b, 'docker image inspect adw-marker:1').status, 0);
  idA = up(a, ['--remove-existing-container']);
  sh(a, 'docker image inspect adw-marker:1');
  sh(b, 'docker info');
```

Teardown in `finally`, as in the smoke: remove only the recorded containers, volumes and images. Print one `ok:` line per block.

- [ ] **Step 2: See it fail on the old behavior**

Give both fixtures `source=adw-dind-<name>,target=/var/lib/docker,type=volume` in `mounts` for one run (local edit, not committed).
Run: `node docker/tests/dind-two-containers.mjs`
Expected: FAIL (B's daemon does not start, or the volumes are equal). The volumes are throwaway ones of this run.

- [ ] **Step 3: Run it on the new behavior**

Expected: all `ok:` lines, exit 0, and `docker volume ls` shows none of the run's volumes.

- [ ] **Step 4: Add it to `verify-runtime.sh` and `docker/README.md`; commit**

```bash
git add docker/tests/dind-two-containers.mjs docker/verify-runtime.sh docker/README.md
git commit -m "test(docker): two containers of one project, each with its own Docker (#209)"
```

### Task 3: Docs, and the README of existing projects

**Files:**
- Modify: `agent-src/container/README.md:78-84`, `agent-src/lib/workspace-volume.mjs` (`migrateReadmeText`), `docs/dev-container.md:65-72,95-98,142-148`, `docs/updating.md` (v0.50, v0.49), `docker/README.md:220,465`, `features/src/docker-in-docker/README.md:23-25`, `AGENTS.md` (container.mjs, workspace-volume.mjs, old-volumes.mjs entries)
- Derived by `sync`: `features/src/docker-in-docker/devcontainer-feature.json`, `features/versions.json`, `agent-src/config/features.json`
- Test: `agent-src/lib/workspace-volume.test.mjs`

**Interfaces:**
- Produces: `README_DOCKER` exported from `workspace-volume.mjs`, the sentence below, also in the template.

- [ ] **Step 1: Write the failing test**

An existing `.adw/README.md` says "run only one of the two containers at a time". The file is the project's, so `upgrade` replaces the sentence only when it is still as written, as it does for moved folders.

```js
test('readme: the warning about two containers with docker-in-docker goes, also when reflowed', () => {
  const current = TEMPLATE_README.replace(/@@[A-Z_]+@@/g, '');
  const flat = current.replace(/\s+/g, ' ');
  assert.ok(flat.includes(README_DOCKER), 'the template has the sentence');
  const old = 'With the docker-in-docker Feature, run only one of\nthe two containers at a time: two Docker daemons on one volume can corrupt it.';
  const { text, changes, manual } = migrateReadmeText(`# x\n\n## Your code in the container\n\n${old}\n`);
  assert.deepEqual([changes.length, manual], [1, []]);
  assert.ok(text.includes(README_DOCKER) && !text.includes('only one of'));
  assert.deepEqual(migrateReadmeText(text).changes, []);
});
```

Run: `node --test --test-name-pattern "readme" agent-src/lib/workspace-volume.test.mjs`. Expected: FAIL (no `README_DOCKER`).

- [ ] **Step 2: Implement**

```js
export const README_DOCKER = 'With the docker-in-docker Feature, each container has Docker data of its own (images, databases). Do not run two JetBrains IDEs on this project at once: they may use the same Docker volume, which can corrupt it.';
```

`OLD_DOCKER` is built with `words(…)` like `OLD_MOVED`; the change line is `each container has its own Docker data`. The template gets the same sentence, wrapped. Run the test again. Expected: PASS.

- [ ] **Step 3: The other docs**

- `docs/dev-container.md`: the JetBrains bullet says the IDE shares code, logins and caches; the warning box becomes: with Docker inside the container, each container has its own images and databases, and two JetBrains IDEs should not run at once. "A second checkout" says it shares all but the Docker data. "Docker inside the container" says the data survives a rebuild, and a moved project folder starts empty.
- `docs/updating.md`, v0.50: the terminal, a JetBrains IDE and a second checkout can now run at the same time with Docker inside the container; `upgrade` does it; from v0.49, Docker starts with other data (images pulled again, databases set up again), the old volume stays, and `upgrade` prints how to remove it. v0.49: remove the warning paragraph and "images and databases" from the list, as an upgrade to v0.50 keeps them.
- `docker/README.md`: the sentence on running one container goes; the volume is `adw-dind-<id>`, one per container; how to find it: `docker inspect` of the container. Never a name filter.
- Feature README: the volume differs per container; do not mount one volume in two running containers.
- `AGENTS.md`: `FEATURE_VOLUMES` holds logins and .NET, not Docker, with the reason; `upgrade` also removes `adw-dind-<project>`; `old-volumes.mjs` leaves `adw-dind-<id>` out because it is in use.

- [ ] **Step 4: Derive the Feature version and check**

Run: `node docker/tools/inventory.mjs sync && node docker/tools/inventory.mjs check`
Expected: docker-in-docker 1.0.3; "Tool pins are in sync".
Run: `grep -rn "one of the two\|two Docker daemons\|two daemons\|every tool now shares" docs/*.md docker/README.md agent-src/container agent-src/lib features/src AGENTS.md`
Expected: only the old sentence in `OLD_DOCKER`, its test, and reasons given in comments.

- [ ] **Step 5: All tests in parallel (as Task 1 Step 6) plus `npm run test:features`, `npm pack --dry-run`, `node agent-src/generate.mjs check --root .`; commit**

```bash
git add AGENTS.md docs agent-src docker/README.md features
git commit -m "docs: each container has its own Docker data; bump docker-in-docker (#209)"
```
