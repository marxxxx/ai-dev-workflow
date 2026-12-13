# Dev Container Features — PR 4: `adw e2e` on the devcontainer CLI

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `adw e2e` replays `agent-dev` on a project whose container is a Dev Container (image or compose mode) instead of the old compose service. It keeps per-trial isolation, the e2e layer, the fake PR CLIs, the judges and the teardown on Ctrl-C.

**Architecture:** The project image comes from `devcontainer build` of the project's own `devcontainer.json`; the thin acpx layer goes on top as today (`adw-e2e:<sha12>`). A dev container starts with `devcontainer up --override-config`. The override config is written per container: it sets the image to the layer tag and drops `features`/`build`, so the Feature metadata in the image label still applies. In compose mode it adds a per-container compose file (layer image, no published ports, the trial's checkout at the workspace target) and sets `COMPOSE_PROJECT_NAME`. From then on everything runs through `docker exec` on the returned container (overview, spec deviation 4); logins go in by name at each `docker exec` or by stdin, never through `containerEnv`. Two kinds of calls need a dev container: the agent session (on the trial's work tree) and the judge-side calls that run the project: the verifier (on its own checkout) and the own tests (on the work tree). Every `readOnly` call (answerer, acceptance draft, review judge, model probes, the AGENTS.md draft) and every call with extra mounts uses a plain `docker run` of the layer image, whose entrypoint calls the `toolstack` entrypoint and `adw-configure`.

**Tech Stack:** Node ≥ 24 builtins, `@devcontainers/cli` via `npx` (pin `devcontainerCli` in `agent-src/config/features.json`, 0.92.0 today), Docker.

**Spec:** `docs/superpowers/specs/2026-12-07-devcontainer-features-design.md` (section "`adw e2e`"). Overview: `docs/superpowers/plans/2026-12-08-devcontainer-features-overview.md`.

**Branch:** `feat/143-4-adw-e2e` from `feat/143-devcontainer-features`. Its prerequisites are merged there: PR 1 (#149), PR 2 (#152), PR 3 (#156). The PR targets `feat/143-devcontainer-features`.

**Checked against the code on 2026-12-13** (after the merge of #156). What the devcontainer CLI 0.92.0 does was read from its source:
- `up` takes the compose project name from `COMPOSE_PROJECT_NAME` before the compose file's `name:`.
- `build --image-name` also tags the image in compose mode.
- `up` resolves `${localEnv:…}` in `containerEnv` into `docker run -e NAME=value` (in compose mode into a generated compose file).
- With a host uid other than the image user's, `up` builds a `vsc-<basename>-<sha256(workspace folder)>-uid` image per workspace folder.

## Upgrade path and E2E coverage (AGENTS.md convention)

- **Upgrade path:** none of its own. `adw e2e` only reads `.devcontainer/devcontainer.json`. A project on the old compose setup gets that file from the `upgrade` of PR 3, and `adw e2e` refuses the old layout with that message already (`assertCurrentLayout`). The README "Upgrading to v0.45" note loses its "`adw e2e` does not support the Dev Container setup yet" (Task 5).
- **E2E coverage:** `adw e2e` is itself the E2E tool for consumer projects. The Harbor self-test does not run it. Coverage is the unit tests here plus the manual real runs in Task 5 Step 2 (image mode and compose mode), recorded in the PR description.

## Global Constraints

- The ticket is read once, never written; opening a draft PR is recorded by the fake `gh`/`tea`/`az`, never sent.
- Every container, volume and image a run creates is removed again, on Ctrl-C too (`d.onSignal` → `teardownAll`). This covers the per-trial state and mask volumes, the compose project of a compose-mode container, and the CLI's `vsc-…-uid` image.
- Logins go in by environment *name* (`docker run -e NAME`, `docker exec -e NAME`) or by file through stdin or read-only mounts of `docker run`. Their values never reach argv or a file the run writes. So login names never go into the override config's `containerEnv`, because the CLI would resolve them into the `docker run` argv or a compose file. Collected logs are scrubbed (`scrubSecretsInTree`).
- `e2e/local/package.test.mjs`: the import closure of `cli.mjs` is listed in `package.json` `files`.
- `e2e/local/pr-fake.test.mjs`: every PR command an `includes/ticketing-*.md` documents is faked.
- Pins of the e2e layer derive from `inventory.json` `e2eNpmPackages`.
- Zero runtime dependencies.

## Review Focus

1. **Two trials (or a trial and its judge) in compose mode at the same time**: they must not share a compose project, database volume or state volume. Tests in Task 2 (`upDevcontainer: compose mode names a per-container compose project`) and Task 3 (`agent and judge containers get different compose projects and id labels`).
2. **Compose mode mounts the trial's checkout, never the project root.** The migrated `.devcontainer/compose.yml` mounts `..:/workspace`. With the project's compose files made absolute, `..` is the project root. The per-container compose file puts `<checkout>:/workspace` on the same target, and compose merges `volumes` by target. Test in Task 1 (`overrideConfig: compose mode mounts the given checkout at the workspace target`).
3. **The verifier judges its own checkout.** `postVerify` checks the PR head out into its own directory, so the verifier gets a dev container on that checkout, not the trial's judge container on the work tree. Test in Task 3 (`the verifier execs into a dev container on its own checkout`).
4. **Ctrl-C during `devcontainer up`** (the image build of a large project): nothing of the trial may stay behind. Tests in Task 2 (`startSession tears down after a failed up, including named volumes and the uid image`) and Task 3 (`onSignal removes every active dev container`).
5. **A project's `devcontainer.json` that publishes ports** (`appPort`, `-p` in `runArgs`, compose `ports:`): trials running side by side must not collide. Test in Task 1 (`overrideConfig strips published ports in both modes`).
6. **No login value in argv or in a written file**: not in the `up` argv, not in the override config, not in the compose file. Test in Task 2 (`startSession: logins by name at docker exec, never in the override config`).
7. **A project without `.devcontainer/devcontainer.json`** (not migrated yet, or no container): the setup offers to write it, and a scripted run fails in preflight with a clear message instead of a compose error. PR 3 already moved `stepContainerFiles` to the Dev Container (Plan 3 Tasks 4 and 9, tests `stepContainerFiles: offers init's container questions when devcontainer.json is missing` and `… an old compose setup fails with the upgrade message`). The preflight still asks for `.adw/compose.yml` and changes in Task 3.
8. **Logins copied from the project's own dev container** (the user logged in with `./adw.sh claude`): they are read inside that container (`cat`, `opencode auth export`), land in the run's `fallbackHome` with mode 600 and are deleted after the run. Test in Task 4 (`copyProjectLogins reads the logins in the project dev container and the caller removes the copy`).

---

### Task 1: The e2e image from the Dev Container build

**Files:**
- Create: `e2e/local/devcontainer.mjs`, `e2e/local/devcontainer.test.mjs`, `e2e/local/image/adw-e2e-entrypoint.sh`
- Modify: `e2e/local/image.mjs`, `e2e/local/image.test.mjs`, `e2e/local/image/Dockerfile`
- Modify: `package.json` (`files` += `e2e/local/devcontainer.mjs`, `e2e/local/image/adw-e2e-entrypoint.sh`)

**Interfaces** (`devcontainer.mjs` unless noted; Tasks 2–4 build on it):
- `devcontainerCli(features = loadFeaturesConfig()) -> { command: 'npx', prefix: ['--yes', '@devcontainers/cli@<features.devcontainerCli>'] }`. `loadFeaturesConfig` comes from `agent-src/lib/container.mjs`.
- `readDevcontainer(root) -> { config, file, dir, composeMode: boolean }`. It reads the file with `parseJsonc` from `agent-src/lib/jsonc.mjs`; `dir` is `<root>/.devcontainer`. A missing file throws `no .devcontainer/devcontainer.json: run adw init (an old compose setup: adw upgrade)`.
- `syncProjectCerts({ root, env, log })`: the launcher's certificate step, using `buildsWithCerts`, `isUsableCaDir` and `syncCerts` from `agent-src/container/launch.mjs`. When `env.AGENT_CA_DIR` is set and `.devcontainer/Dockerfile` copies `certs/`, it mirrors the directory into `.devcontainer/certs`; otherwise it logs the launcher's message. This runs before every `devcontainer build`/`up` of the project's own config (here and in Task 4's `projectExec`).
- `launchEnv(root, env)` = `loadEnv(root, env)` from `agent-src/container/launch.mjs`: `.adw/.env` under the process env, never overriding a set variable. It replaces `composeEnv`; there is no `PROJECT_ROOT`/`HOST_UID`/`HOST_GID` any more.
- `image.mjs` `projectImageTag(root) -> 'adw-e2e-project:<sha12 of the resolved root>'`.
- `image.mjs` `ensureE2eImage({ root, env, exec, log, imageDir = IMAGE_DIR }) -> { image, imageId, tag, devcontainer, mountPoints }`, where `devcontainer` is `readDevcontainer(root)`. It writes nothing outside Docker, so the setup's AGENTS.md draft (Task 4) can call it too:
  1. `syncProjectCerts`, then `npx … build --workspace-folder <root> --image-name <projectImageTag>` (streamed, env = `launchEnv`). Like `adw.sh`, the CLI builds on the cached layers.
  2. `image inspect` → id. `layerTag(imageId, …LAYER_FILES)` with `LAYER_FILES = ['Dockerfile', 'package-lock.json', 'pr-cli.mjs', 'adw-e2e-entrypoint.sh']`. The layer is built as today: proxy build args by name, label `adw.e2e.root=<root>`, older layers of the root pruned. `--build-context certs=…` goes away, because the certificates `Dockerfile` bakes the CA into the project image and sets `NODE_EXTRA_CA_CERTS`.
  3. `mountPoints` (below).
- `overrideConfig(devcontainer, { tag, checkout, mounts = [], composeFile }) -> { config, compose?: string }` is pure; Task 2's `upDevcontainer` writes the result per container.
  - Image mode: a copy of the config with `image = tag`. It drops `build`, `dockerFile`, `features` and `appPort`, and removes `-p X`, `-p=X`, `--publish X` and `--publish=X` from `runArgs`. `mounts` gets the given extra mount strings. The workspace needs nothing, because `workspaceMount`'s `${localWorkspaceFolder}` is the `--workspace-folder` that `up` gets (the checkout).
  - Compose mode: `dockerComposeFile` = the project's files resolved absolute against `devcontainer.dir`, plus `composeFile`. `features` is removed, and `mounts` gets the extras. `compose` is the text of `composeFile`: `services.<service>: { image: <tag>, pull_policy: never, build: !reset null, ports: !reset [], volumes: ['<checkout>:<workspaceFolder ?? /workspace>'] }`, plus `ports: !reset []` for every other service of the project's compose config. Compose merges a service's `volumes` by target, so this replaces the project's `..:/workspace`. Relative paths of the project's files (`../.adw/.env`, sidecar builds) still resolve against the project's `.devcontainer/`, which is wanted: `.adw/.env` is git-ignored and exists only in the root.
- `mountPoints`: the mount targets below the workspace, relative to it, in the same `{ path, file }` shape as today (`createMountPoints`). In image mode they come from `config.mounts`, as an object (`{ source, target, type }`, what `init` and `upgrade` write) or a string (`target=`/`destination=`/`dst=`). In compose mode they come from the dev service's volumes in `docker compose -f <absolute project files> config --format json` (env `launchEnv`). There is no YAML parser, and Compose resolves the relative paths. `file` is true for a bind of a host file.
- Layer `Dockerfile`:
  - The `certs` stage and the CA step before `npm ci` go.
  - `COPY adw-e2e-entrypoint.sh /usr/local/bin/` and `ENTRYPOINT ["/usr/local/bin/adw-e2e-entrypoint.sh"]` are added. Only a plain `docker run` uses them; `devcontainer up` sets its own entrypoint.
  - The file ends with `USER root` instead of `USER ${BASE_USER}`, and `BASE_USER` goes. The entrypoint needs root for the uid remap and the toolstack entrypoint. `devcontainer up` takes `remoteUser` from the image metadata. The base image runs as root anyway.
- The entrypoint script is the same as Harbor's (`e2e/tasks/_shared/environment/adw-e2e-entrypoint.sh`, PR 2 Task 6). It is kept as a separate file because it ships in the npm package.
- Removed from `image.mjs`: `devImage`, `SERVICE`, `overrideYaml`, the `composeFiles`/`runDir`/`isFile` parameters and the written `compose.adw-e2e.yml`.

- [ ] **Step 1: Write the failing tests**

```js
test('ensureE2eImage builds the project image with the devcontainer CLI, then the layer', () => {
  const calls = fakeExec({ 'image inspect': '{"Id":"sha256:1"}' });
  ensureE2eImage({ root: '/p', env: {}, exec: calls.exec, log() {} });
  assert.deepEqual(calls.argv[0].slice(2, 5), ['build', '--workspace-folder', '/p']);
  assert.ok(!calls.argv.flat().includes('--build-context'));
});
test('ensureE2eImage syncs AGENT_CA_DIR into .devcontainer/certs before the build when the Dockerfile copies certs/', () => {});
test('overrideConfig strips published ports in both modes', () => {
  const { config } = overrideConfig({ config: { image: 'b', features: { a: {} }, runArgs: ['-p', '3000:3000', '--publish=4000:4000', '--init'], appPort: [3000] }, composeMode: false }, { tag: 't', checkout: '/w' });
  assert.deepEqual([config.image, config.features, config.appPort, config.runArgs], ['t', undefined, undefined, ['--init']]);
  const { compose } = overrideConfig(composeDevcontainer, { tag: 't', checkout: '/w', composeFile: '/r/compose.adw-e2e.yml' });
  assert.match(compose, /ports: !reset \[\]/);
});
test('overrideConfig: compose mode mounts the given checkout at the workspace target', () => {
  const { config, compose } = overrideConfig(composeDevcontainer, { tag: 't', checkout: '/runs/1/work', composeFile: '/r/c.yml' });
  assert.deepEqual(config.dockerComposeFile, ['/p/.devcontainer/compose.yml', '/r/c.yml']);
  assert.match(compose, /- \/runs\/1\/work:\/workspace/);
});
test('mountPoints: object and string mounts in image mode, the dev service volumes in compose mode', () => {});
test('readDevcontainer: a missing file names init and upgrade', () => {});
test('layerTag changes when adw-e2e-entrypoint.sh changes', () => {});
```

- [ ] **Step 2: Run, expect FAIL** — `node --test e2e/local/image.test.mjs e2e/local/devcontainer.test.mjs`.  - [ ] **Step 3: Implement.**  - [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(e2e): build the adw e2e image from the project's Dev Container (#143)`

---

### Task 2: Agent sessions through `devcontainer up` + `docker exec`

**Files:**
- Modify: `e2e/local/devcontainer.mjs`, `e2e/local/devcontainer.test.mjs`, `e2e/local/session.mjs`, `e2e/local/session.test.mjs`

**Interfaces:**
- `devcontainer.mjs`:
  - `upDevcontainer({ dir, checkout, devcontainer, tag, idLabel, composeProject, mounts = [], env, exec }) -> { containerId, remoteUser, remoteWorkspaceFolder }`.
    - It writes `overrideConfig(…)` to `<dir>/devcontainer.json`, and in compose mode the compose text to `<dir>/compose.adw-e2e.yml`. `dir` is one directory per container below the run dir, e.g. `<runDir>/containers/<composeProject>`.
    - It then runs `npx … up --workspace-folder <checkout> --override-config <dir>/devcontainer.json --id-label <idLabel>` with `env` (`launchEnv`), adding `COMPOSE_PROJECT_NAME=<composeProject>` in compose mode.
    - It parses the last JSON line of stdout; `outcome !== 'success'` throws with its `message`.
    - It never puts login names into `containerEnv`: the CLI would resolve them into the `docker run` argv or a compose file.
  - `removeDevcontainer({ containerId, composeProject, idLabel, exec })`. Every step tolerates "No such …".
    1. Collects the containers: `containerId` plus `docker ps -aq --filter label=<idLabel>`, which finds a container that a failed or interrupted `up` left behind.
    2. For each container, `docker inspect` → its named volumes (state `adw-state-<devcontainerId>`, masks `adw-nm-<devcontainerId>-…`) and its image.
    3. `docker rm -f`.
    4. In compose mode, `docker compose -p <composeProject> down -v`. It needs no files, because Compose finds the project by label.
    5. `docker volume rm` for the named volumes.
    6. `docker image rm` of the image when it is the CLI's `vsc-…-uid` image. There is one per workspace folder, so one per trial.
  - `dockerExecArgs({ containerId, user, workspace, envNames = [] }) -> (argv, { interactive = false, env = {} } = {}) => string[]`: `['exec', ...(interactive ? ['-i'] : []), '-u', user, '-w', workspace, ...envNames.flatMap((n) => ['-e', n]), ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), containerId, ...argv]`. Logins and `e2e.env` go in as names, and docker copies their values from its own env, which the caller sets to `launchEnv`. `env` holds only non-secret settings (`ADW_OPENCODE_CONFIG`).
  - `writeInContainer({ exec, containerId, user, to, input })`: content by stdin into a file owned by the user, mode 600 (today's `writeIn`). The session and Task 3's judge containers share it.
- `session.mjs` `startSession({ root, work, origin, harness, model, project, creds, envNames, exec, env, turnTimeoutSec, devcontainer, tag, containerDir, warn })`:
  - `upDevcontainer` with `checkout: work`, `idLabel: adw.e2e.trial=<project>`, `composeProject: project`, and `mounts` = `source=<origin>,target=<origin>,type=bind` when `origin` is set.
  - Every exec gets the agent's login names plus `envNames` through `dockerExecArgs({ envNames })`, with `launchEnv` as the spawn env. This includes `acpx sessions ensure`, which starts the adapter, and every `acpx prompt`.
  - `devcontainer up` runs `postStartCommand` (`adw-configure`) before it returns, so the `READY` polling loop and `CA_ENV` go.
  - Auth files go in by stdin as today (`writeInContainer`).
  - `inAgent`/`prompt`/`close`/`appListening`/`cliVersion` use `docker exec` against `containerId`, with `remoteUser`/`remoteWorkspaceFolder`. `teardown` is `removeDevcontainer`.
  - `cliVersion` runs `<cli> --version` from PATH. The PATH wrappers are gone (PR 2), so `AGENT_BIN` goes.
- `composeProject(root, trialId)` keeps its name and rules. It now names compose projects *and* id labels.
- Removed from `session.mjs`: `composeBaseArgs`, `composeEnv`, `parseEnvFile` (now `loadEnv` of `launch.mjs`), `CA_ENV`, `READY`, `AGENT_BIN`. `listening` stays.

- [ ] **Step 1: Write the failing tests**

```js
test('startSession: up with a per-trial id label, then docker exec', () => {
  const r = fakeExec({ up: '{"outcome":"success","containerId":"c1","remoteUser":"dev","remoteWorkspaceFolder":"/workspace"}' });
  startSession({ ...base, exec: r.exec, creds: { envNames: ['CLAUDE_CODE_OAUTH_TOKEN'], authFiles: [], secrets: [] } });
  const up = r.argv.find((a) => a.includes('up'));
  assert.ok(up.includes('adw.e2e.trial=' + base.project));
  assert.ok(r.argv.some((a) => a[0] === 'exec' && a.includes('c1')));
});
test('startSession: logins by name at docker exec, never in the override config', () => {
  // the acpx execs carry ['-e', 'CLAUDE_CODE_OAUTH_TOKEN'] (no '='); the written devcontainer.json has no such name and no
  // ${localEnv:…} for it; no argv holds the token value
});
test('startSession tears down after a failed up, including named volumes and the uid image', () => {});
test('upDevcontainer: compose mode names a per-container compose project', () => { /* COMPOSE_PROJECT_NAME in the up env */ });
test('upDevcontainer: an outcome other than success throws its message', () => {});
test('removeDevcontainer tolerates containers, volumes and images that are already gone', () => {});
test('removeDevcontainer removes a container a failed up left behind, found by its id label', () => {});
test('dockerExecArgs: names without values, settings with values', () => {});
```

- [ ] **Step 2: Run, expect FAIL** — `node --test e2e/local/session.test.mjs e2e/local/devcontainer.test.mjs`.  - [ ] **Step 3: Implement.**  - [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(e2e): agent sessions run in a per-trial Dev Container (#143)`

---

### Task 3: Judges, probes and the project's own tests

**Files:**
- Modify: `e2e/local/cli.mjs`, `e2e/local/cli.test.mjs`, `e2e/lib/llm.mjs`, `e2e/lib/llm.test.mjs`

**Interfaces:**
- Consumes `upDevcontainer`, `removeDevcontainer`, `dockerExecArgs`, `writeInContainer` and `launchEnv` (Tasks 1–2), and `dockerRunArgs` (existing; PR 2 removed `AGENT_TOOLSTACK_ONLY` from it).
- **Preflight:** it asks for `DEVCONTAINER_FILE` instead of `COMPOSE_FILES.base`. A missing file is the problem `no .devcontainer/devcontainer.json: run adw init (an old compose setup: adw upgrade)`. The old layout is refused earlier, by `assertCurrentLayout`.
- `judgeArgs({ layerTag, uid, gid, envNames, creds, judgeContainer }) -> (harnesses) => buildArgs`, where `buildArgs({ name, checkout, readOnly, mounts, argv, env })`:
  - `readOnly || mounts.length` → `dockerRunArgs({ image: layerTag, uid, gid, envNames, authMounts: authMounts(creds, harnesses) })(…)`. This covers the answerer, the acceptance draft, the review judge, the model probes and the AGENTS.md draft: all are `readOnly`, so none needs a dev container.
  - Otherwise (the verifier) → `judgeContainer(checkout, harnesses)` returns the dev container for that checkout, then `dockerExecArgs({ containerId, user, workspace, envNames })(argv, { interactive: true, env })`.
- `judgeContainer(checkout, harnesses)` keeps one dev container per checkout per trial and starts it at first use:
  - `upDevcontainer({ checkout, idLabel: adw.e2e.trial=<p>, composeProject: <p> })` with `p = composeProject(root, `${ticket}-${ts}-${i}-judge-${n}`)`.
  - The login files of `harnesses` go in by stdin (`writeInContainer`). No bind mounts: `~/.codex` is a link into the fresh state volume, and `up --mount` has no `readonly`.
  - Each container is registered in `active` (`active.set(p, { containerId, composeProject: p, idLabel })`) and removed at the end of the trial.
  - The verifier's container goes right after `postVerify` returns. Its checkout was removed by then, but the CLI's uid update gives the container's files to the host user, so `rmSync` works.
- `down(project)` = `removeDevcontainer`; `teardownAll` removes every entry of `active`.
- **Own tests:** `docker exec` of `bash -lc <testCommand>` in `judgeContainer(work, [])`. The exit status is used as today (130/143 → `InterruptError`). `bash -l` finds the CLIs through toolstack's `/etc/profile.d/adw-path.sh`.
- **Model probes:** `dockerRunArgs` on the layer tag. There is no dev container, so nothing needs tearing down but the `--rm` container. `createMountPoints` stays for the read-only checkouts.
- `run` (the spawn of each judge call) uses `launchEnv` as env, so `-e NAME` takes the values from it.
- `runPrepared`: `composeFile`, `certsFile`, `composeArgs` and `overrideFile` go. `ensureE2eImage` gets `{ root, env, exec, log }`, and `startSession` gets `{ devcontainer, tag, containerDir }`.
- `e2e/lib/llm.mjs`:
  - `composeRunArgs` goes, along with `containerFlags`' `legacy` parameter (`AGENT_TOOLSTACK_ONLY=1`) and its comment.
  - `llm.test.mjs` loses the `composeRunArgs` tests.
  - `postverify.mjs`'s comment no longer names `composeRunArgs`.
  - This settles the followups item "Carry to Plan 4".

- [ ] **Step 1: Write the failing tests** (the existing `cli.test.mjs` fakes `d.exec`; extend them):

```js
test('preflight: a project without .devcontainer/devcontainer.json fails with the init message', () => {});
test('readOnly judge calls and calls with mounts use docker run of the layer image', () => {});
test('the verifier execs into a dev container on its own checkout', () => {});
test('the own test command runs in a dev container on the work tree', () => {});
test('judge dev containers get the login files by stdin, never as mounts', () => {});
test('agent and judge containers get different compose projects and id labels', () => {});
test('onSignal removes every active dev container', () => {});
```

- [ ] **Step 2: Run, expect FAIL** — `node --test e2e/local/cli.test.mjs e2e/lib/llm.test.mjs`.  - [ ] **Step 3: Implement.**  - [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(e2e): judges and own tests run beside the trial's Dev Container (#143)`

---

### Task 4: Setup steps on the Dev Container

**Files:**
- Modify: `e2e/local/setup.mjs`, `e2e/local/setup.test.mjs`, `e2e/local/devcontainer.mjs`

**Interfaces:**
- `stepContainerFiles` was done in PR 3 (Plan 3 Tasks 4 and 9): it checks `DEVCONTAINER_FILE`, offers `askContainer`/`setUpContainer`, and refuses `.adw/compose.yml` with the upgrade message. Nothing changes here.
- `devcontainer.mjs` `projectExec({ root, env, exec, argv, stdio = 'pipe', tty = false }) -> spawnSync result`. It works on the project's own container, the one `./adw.sh` starts:
  1. `syncProjectCerts`, then `npx … up --workspace-folder <root>` (env `launchEnv`, output captured, JSON result parsed).
  2. Then `docker exec [-i -t] -u <remoteUser> -w <remoteWorkspaceFolder> <containerId> …argv`.
  3. The container stays running, as after `./adw.sh`.

  It does not use the generated `.adw/launch.mjs`, because `setUpContainer` writes `devcontainer.json` without the launchers. It replaces `ownComposeRun` and is used by:
  - the ticket import (`stepTicket`);
  - `claude setup-token` (`tty: true`, `stdio: 'inherit'`; `claude` from PATH, the wrapper is gone);
  - `copyProjectLogins`.
- `copyProjectLogins({ root, env, exec, harnesses, into, log }) -> string[]` (the relative paths copied) reads each login inside the project's dev container, through `projectExec`:
  - codex: `sh -c 'cat "$HOME/.codex/auth.json"'`;
  - opencode: `sh -c 'cd /tmp && opencode --standalone auth export'`. `.config/adw/opencode-credentials.json` is not in the state volume (`HOME_ENTRIES`), so it must be exported.

  Each result is checked (`JSON.parse` / `openCodeExport`) and written to `<into>/.codex/auth.json` or `<into>/<OPENCODE_LOGIN>` (mode 600), where `stageCredentials` looks under `fallbackHome`. A missing or unusable login is logged and skipped. This replaces `projectVolume` and the volume copy.
- `stepLogins`:
  - Its questions name "this project's dev container" instead of the agent-home volume.
  - The machine-local key `loginFromVolume` in `local.json` keeps its name, so stored answers stay valid.
- The AGENTS.md draft (`draftE2eSection`) uses `d.ensureE2eImage({ root, env, exec, log })`. That image is built once and cached by its tag, so the run reuses it. The draft then uses `dockerRunArgs({ image: tag, uid, gid, envNames, authMounts })` with `readOnly: true` on the clone of HEAD. No dev container starts, so `state.setupProject` and `downSetupProject` go. `cleanupSetup` keeps the login copies and the draft file.
- Removed from `setup.mjs`: `ownComposeRun`, `projectComposeConfig`, `projectVolume`, `downSetupProject`, `VOLUME_LOGIN`'s volume copy, and the imports of `devImage`, `COMPOSE_FILES`, `composeBaseArgs`, `composeEnv`, `composeRunArgs` and `AGENT_BIN`. `stepInterview`, `stepLogins` and `stepEnvValues` use `launchEnv` instead of `composeEnv`.

- [ ] **Step 1: Write the failing tests** (they replace the `ownComposeRun`, `projectVolume` and volume-login tests of `setup.test.mjs`):

```js
test('copyProjectLogins reads the logins in the project dev container and the caller removes the copy', () => {});
test('copyProjectLogins: opencode is exported with opencode auth export, an unusable login is skipped', () => {});
test('the ticket import falls back to the CLI inside the project dev container', () => {});
test('claude setup-token runs interactively in the project dev container', () => {});
test('the AGENTS.md draft runs read-only on the layer image and starts no dev container', () => {});
```

- [ ] **Step 2: Run, expect FAIL** — `node --test e2e/local/setup.test.mjs`.  - [ ] **Step 3: Implement.**  - [ ] **Step 4: Run, expect PASS** (`npm test`).
- [ ] **Step 5: Commit** — `feat(e2e): adw e2e setup works with the project's Dev Container (#143)`

---

### Task 5: Packaging, a real run, docs

**Files:**
- Modify: `package.json` (`files`: `e2e/local/devcontainer.mjs`, `e2e/local/image/adw-e2e-entrypoint.sh`; remove nothing that `cli.mjs` still imports)
- Modify: `README.md`
  - The "Upgrading to v0.45" note drops "`adw e2e` does not support the Dev Container setup yet".
  - The `adw e2e` prerequisites drop "`adw e2e` does not support the Dev Container setup (`.devcontainer/`) yet". They now say that the run builds the layer on the image of `.devcontainer/devcontainer.json`, and that it needs Docker and Node on the host.
- Modify: `AGENTS.md` (`e2e/local/` bullet: Dev Container, `devcontainer up`, `docker exec`)
- Modify: `agent-src/generate.mjs` (usage comment for `e2e`: only the requirement changes)
- Modify: `docs/superpowers/plans/2026-12-08-devcontainer-features-followups.md` (state table; strike "Carry to Plan 4")

- [ ] **Step 1: Run** `node --test e2e/local/package.test.mjs e2e/local/pr-fake.test.mjs` and `npm pack --dry-run`; expect PASS and both new files listed.
- [ ] **Step 2: Real run** (manual, before the PR leaves draft). Migrate a copy of a small fixture project with PR 3's `upgrade` (image mode), then run `node agent-src/generate.mjs e2e . <ticket> claude-code --root <copy>`. Expected:
  - one trial completes, and `run.json` and the judges' results are written;
  - afterwards nothing is left: `docker ps -a --filter label=adw.e2e.trial`, `docker volume ls` (no `adw-state-…`/`adw-nm-…` volume of the run's containers) and `docker image ls 'vsc-*-uid'` (no image of the run's work trees) all show nothing.

  Repeat with a compose-mode copy (one sidecar) and check that the agent container mounts the trial's work tree, not the copy's root (`docker inspect` during the run). Record both run dirs in the PR description.
- [ ] **Step 3: Write the docs.**
- [ ] **Step 4: Commit** — `docs(e2e): adw e2e runs on the Dev Container (#143)`
