# Dev Container Features — PR 4: `adw e2e` on the devcontainer CLI

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `adw e2e` replays `agent-dev` on a project whose container is a Dev Container (image or compose mode) instead of the old compose service. It keeps per-trial isolation, the e2e layer, the fake PR CLIs, the judges and the teardown on Ctrl-C.

**Architecture:** The project image comes from `devcontainer build` of the project's own `devcontainer.json`; the thin acpx layer goes on top as today (`adw-e2e:<sha12>`). Each trial starts its agent container with `devcontainer up --override-config`. The override config sets the image to the layer tag and drops `features`/`build`, so the Feature metadata in the image label still applies. Compose mode gets an extra compose file and `COMPOSE_PROJECT_NAME`. From then on everything runs through `docker exec` on the returned container (overview, spec deviation 4). Judge-side calls run in one judge dev container per trial. Calls that need their own mounts or a read-only checkout, and the model probes, use a plain `docker run` of the layer image, whose entrypoint calls the `toolstack` entrypoint and `adw-configure`.

**Tech Stack:** Node ≥ 24 builtins, `@devcontainers/cli` via `npx` (pin from `agent-src/config/features.json`), Docker.

**Spec:** `docs/superpowers/specs/2026-12-07-devcontainer-features-design.md` (section "`adw e2e`"). Overview: `docs/superpowers/plans/2026-12-08-devcontainer-features-overview.md`.

**Branch:** `feat/143-4-adw-e2e` from `feat/143-devcontainer-features` after PR 1 and PR 3 are merged there; PR targets `feat/143-devcontainer-features`.

## Global Constraints

- The ticket is read once, never written; opening a draft PR is recorded by the fake `gh`/`tea`/`az`, never sent.
- Every container and volume a run starts is removed again, on Ctrl-C too (`d.onSignal` → `teardownAll`).
- Logins go in by environment *name* or by file through stdin/read-only mounts; values never reach argv; collected logs are scrubbed (`scrubSecretsInTree`).
- `e2e/local/package.test.mjs`: the import closure of `cli.mjs` is listed in `package.json` `files`.
- `e2e/local/pr-fake.test.mjs`: every PR command an `includes/ticketing-*.md` documents is faked.
- Pins of the e2e layer derive from `inventory.json` `e2eNpmPackages`.
- Zero runtime dependencies.

## Review Focus

1. **Two trials (or a trial and its judge) in compose mode at the same time**: they must not share a compose project, database volume or state volume. Test in Task 2 (`overrideConfig: compose mode names a per-trial compose project`) and Task 3 (`agent and judge containers get different compose projects and id labels`).
2. **Ctrl-C during `devcontainer up`** (the image build of a large project): nothing of the trial may stay behind. Test in Task 2 (`startSession tears down after a failed up, including named volumes`) and Task 3 (`onSignal removes every active dev container`).
3. **A project's `devcontainer.json` that publishes ports** (`appPort`, `-p` in `runArgs`, compose `ports:`): trials running side by side must not collide. Test in Task 1 (`overrideConfig strips published ports in both modes`).
4. **A project without `.devcontainer/devcontainer.json`** (not migrated yet, or no container): the setup offers to write it, and a scripted run fails with a clear message instead of a compose error. Test in Task 4 (`stepContainerFiles: offers init's container questions when devcontainer.json is missing`).
5. **Logins copied from the project's own dev container** (the user logged in with `./adw.sh claude`): they come from the state volume's home tree and are deleted after the run. Test in Task 4 (`copyProjectLogins reads /var/lib/adw/state/home and the caller removes the copy`).

---

### Task 1: The e2e image from the Dev Container build

**Files:**
- Modify: `e2e/local/image.mjs`, `e2e/local/image.test.mjs`, `e2e/local/image/Dockerfile`
- Create: `e2e/local/image/adw-e2e-entrypoint.sh`
- Modify: `package.json` (`files` += `e2e/local/image/adw-e2e-entrypoint.sh`)

**Interfaces:**
- `devcontainerCli(features = loadFeaturesConfig()) -> { command: 'npx', prefix: ['--yes', '@devcontainers/cli@<pin>'] }` (shared by Tasks 2–4; put it in `e2e/local/devcontainer.mjs`, created here, `files` += it).
- `readDevcontainer(root) -> { config, file, composeMode: boolean }` (`parseJsonc` from PR 3's `agent-src/lib/jsonc.mjs`; a missing file throws `no .devcontainer/devcontainer.json: run adw init or upgrade`).
- `projectImageTag(root) -> 'adw-e2e-project:<sha12 of root>'`.
- `ensureE2eImage({ root, runDir, env, exec, log, imageDir = IMAGE_DIR }) -> { image, imageId, tag, overrideFile, composeMode, mountPoints }`:
  1. `npx … build --workspace-folder <root> --image-name <projectImageTag>` (streamed; the CLI rebuilds from cache on a newer base like `adw.sh`).
  2. `image inspect` → id and user, `layerTag(imageId, …LAYER_FILES)` with `LAYER_FILES = ['Dockerfile', 'package-lock.json', 'pr-cli.mjs', 'adw-e2e-entrypoint.sh']`, the layer build as today (proxy build args by name; `--build-context certs=…` goes: the CA is in the project image now).
  3. Writes the override config (below) into `runDir`.
- `overrideConfig(config, { tag, composeFile }) -> { config, compose?: string }`. Image mode: a copy with `image = tag`, without `build`, `dockerFile`, `features`, `appPort`, and without `-p`/`--publish` in `runArgs`. Compose mode: `dockerComposeFile` = the project's files made absolute + `composeFile` (the written `compose.adw-e2e.yml`: `services.<service>: { image: <tag>, pull_policy: never, build: !reset null, ports: !reset [] }` and `ports: !reset []` for every other service), `features` removed.
- `mountPoints`: mount targets below `/workspace` from `mounts` (image mode) or the dev service's volumes (compose mode), relative, same shape as today.
- Layer `Dockerfile`: `COPY adw-e2e-entrypoint.sh /usr/local/bin/` and `ENTRYPOINT ["/usr/local/bin/adw-e2e-entrypoint.sh"]` (used only by plain `docker run`; `devcontainer up` sets its own entrypoint). The script is the same as Harbor's (PR 2 Task 6), kept as a separate file because it ships in the npm package.

- [ ] **Step 1: Write the failing tests**

```js
test('ensureE2eImage builds the project image with the devcontainer CLI, then the layer', () => {
  const calls = fakeExec({ 'image inspect': '{"Id":"sha256:1"} {"User":"dev"}' });
  ensureE2eImage({ root: '/p', runDir, env: {}, exec: calls.exec, log() {} });
  assert.deepEqual(calls.argv[0].slice(2, 5), ['build', '--workspace-folder', '/p']);
});
test('overrideConfig strips published ports in both modes', () => {
  const { config } = overrideConfig({ image: 'b', features: { a: {} }, runArgs: ['-p', '3000:3000', '--init'], appPort: [3000] }, { tag: 't' });
  assert.deepEqual([config.image, config.features, config.appPort, config.runArgs], ['t', undefined, undefined, ['--init']]);
  const compose = overrideConfig(composeConfig, { tag: 't', composeFile: '/r/compose.adw-e2e.yml' }).compose;
  assert.match(compose, /ports: !reset \[\]/);
});
test('readDevcontainer: a missing file names init and upgrade', () => {});
test('layerTag changes when adw-e2e-entrypoint.sh changes', () => {});
```

- [ ] **Step 2: Run, expect FAIL** — `node --test e2e/local/image.test.mjs`.  - [ ] **Step 3: Implement.**  - [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(e2e): build the adw e2e image from the project's Dev Container (#143)`

---

### Task 2: Agent sessions through `devcontainer up` + `docker exec`

**Files:**
- Modify: `e2e/local/session.mjs`, `e2e/local/session.test.mjs`, `e2e/local/devcontainer.mjs`

**Interfaces:**
- `devcontainer.mjs`:
  - `upDevcontainer({ work, overrideFile, idLabel, composeProject, containerEnv, mounts, env, exec }) -> { containerId, remoteUser, remoteWorkspaceFolder }`. Before calling `up`, it writes a per-container copy of the override config with `containerEnv` (`{ NAME: '${localEnv:NAME}' }` for logins and `e2e.env` names, so values never reach argv) and extra `mounts` (strings). Then it runs `npx … up --workspace-folder <work> --override-config <copy> --id-label <idLabel>` with `env` plus `COMPOSE_PROJECT_NAME=<composeProject>` in compose mode, and parses the JSON result line (`outcome !== 'success'` throws with its `message`). The CLI honours `COMPOSE_PROJECT_NAME`; the spike's `name:` rule loses to it.
  - `removeDevcontainer({ containerId, composeProject, idLabel, exec })`: `docker inspect` → named volumes; `docker rm -f`; in compose mode `docker compose -p <composeProject> down -v` (needs no files: label-based); `docker volume rm` for the named volumes; also `docker ps -aq --filter label=<idLabel>` for a container a failed `up` left behind. Every step tolerates "No such …".
  - `dockerExecArgs({ containerId, user, workspace, env = {} }) -> (argv, { interactive }) => string[]`: `['exec', ...(interactive ? ['-i'] : []), '-u', user, '-w', workspace, ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), containerId, ...argv]`.
- `session.mjs` `startSession({ root, work, origin, harness, model, project, creds, envNames, exec, env, turnTimeoutSec, overrideFile, composeMode, warn })`: `upDevcontainer` with `idLabel: adw.e2e.trial=<project>`, `composeProject: project`, `containerEnv` = the agent's login names + `envNames`, `mounts` = `source=<origin>,target=<origin>,type=bind` when `origin`. `devcontainer up` runs `postStartCommand` (`adw-configure`) before it returns, so the `READY` polling loop and `CA_ENV` go. `inAgent`/`writeIn`/`prompt`/`close`/`appListening`/`cliVersion` use `docker exec` against `containerId` with `remoteUser`/`remoteWorkspaceFolder`. `teardown` = `removeDevcontainer`. `cliVersion` runs the shim on PATH (`<cli> --version`).
- `launchEnv({ root, env }) -> env` (replaces `composeEnv`: `.adw/.env` under the process env; no `PROJECT_ROOT`/`HOST_UID`/`HOST_GID`). `composeProject(root, trialId)` keeps its name and rules (it now names compose projects *and* id labels).
- Removed: `composeBaseArgs`, `composeEnv`, `CA_ENV`, `READY`, `listening` stays.

- [ ] **Step 1: Write the failing tests**

```js
test('startSession: up with a per-trial id label, logins by name in containerEnv, then docker exec', () => {
  const r = fakeExec({ up: '{"outcome":"success","containerId":"c1","remoteUser":"dev","remoteWorkspaceFolder":"/workspace"}' });
  startSession({ ...base, exec: r.exec, creds: { envNames: ['CLAUDE_CODE_OAUTH_TOKEN'], authFiles: [], secrets: [] } });
  const up = r.argv.find((a) => a.includes('up'));
  assert.ok(up.includes('adw.e2e.trial=' + base.project));
  assert.ok(!up.join(' ').includes(process.env.CLAUDE_CODE_OAUTH_TOKEN ?? '§'));
  assert.ok(r.argv.some((a) => a[0] === 'exec' && a.includes('c1')));
  assert.match(readFileSync(r.overrideCopy, 'utf8'), /"CLAUDE_CODE_OAUTH_TOKEN": "\$\{localEnv:CLAUDE_CODE_OAUTH_TOKEN\}"/);
});
test('startSession tears down after a failed up, including named volumes', () => {});
test('overrideConfig: compose mode names a per-trial compose project', () => { /* COMPOSE_PROJECT_NAME in the up env */ });
test('removeDevcontainer tolerates containers and volumes that are already gone', () => {});
test('launchEnv: .adw/.env never overrides a set variable', () => {});
```

- [ ] **Step 2: Run, expect FAIL.**  - [ ] **Step 3: Implement.**  - [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(e2e): agent sessions run in a per-trial Dev Container (#143)`

---

### Task 3: Judges, probes and the project's own tests

**Files:**
- Modify: `e2e/local/cli.mjs`, `e2e/local/cli.test.mjs`, `e2e/lib/llm.mjs` (remove `composeRunArgs`), `e2e/lib/llm.test.mjs`

**Interfaces:**
- Consumes: `upDevcontainer`, `removeDevcontainer`, `dockerExecArgs` (Task 2); `dockerRunArgs` (existing, PR 2 removed `AGENT_TOOLSTACK_ONLY`).
- `judgeArgs({ judge, layerTag, uid, gid, envNames, creds }) -> (harnesses) => buildArgs` where `buildArgs({ name, checkout, readOnly, mounts, argv, env })` returns `dockerExecArgs({ containerId: judge.containerId, user: judge.remoteUser, workspace: judge.remoteWorkspaceFolder, env })(argv, { interactive: true })` when `!readOnly && !mounts.length`; otherwise `dockerRunArgs({ image: layerTag, uid, gid, envNames, authMounts: authMounts(creds, harnesses) })({ name, checkout, readOnly, mounts, argv, env })`.
- Per trial, after the agent session: start the judge container with `upDevcontainer({ work, idLabel: adw.e2e.trial=<judgeProject>, composeProject: judgeProject, containerEnv: envNames + creds.envNames, mounts: auth files as `source=<from>,target=<to>,type=bind,readonly` })`; register it in `active` (`active.set(judgeProject, { containerId, composeProject, idLabel })`); `down(project)` = `removeDevcontainer`.
- Own tests: `docker exec` `bash -lc <testCommand>` in the judge container (`dockerExecArgs`), exit status as today (130/143 → `InterruptError`).
- Model probes: `dockerRunArgs` on the layer tag (no dev container, nothing to tear down but the `--rm` container); `createMountPoints` stays for the read-only checkouts.
- `runPrepared`: no `composeFile`/`certsFile`/`composeArgs`; `ensureE2eImage` gets `{ root, runDir, env, exec, log }`.

- [ ] **Step 1: Write the failing tests** (existing `cli.test.mjs` fakes `d.exec`; extend them):

```js
test('judge calls without extra mounts exec into the trial judge container', () => {});
test('the read-only review judge and calls with mounts use docker run of the layer image', () => {});
test('agent and judge containers get different compose projects and id labels', () => {});
test('the own test command runs in the judge container', () => {});
test('onSignal removes every active dev container', () => {});
```

- [ ] **Step 2: Run, expect FAIL** — `node --test e2e/local/cli.test.mjs e2e/lib/llm.test.mjs`.  - [ ] **Step 3: Implement.**  - [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(e2e): judges and own tests run beside the trial's Dev Container (#143)`

---

### Task 4: Setup steps on the Dev Container

**Files:**
- Modify: `e2e/local/setup.mjs`, `e2e/local/setup.test.mjs`

**Interfaces:**
- `stepContainerFiles({ root, prompter })`: checks `DEVCONTAINER_FILE`. When it is missing, it asks `No dev container (.devcontainer/devcontainer.json). Set it up now? (Y/n)` and then runs PR 3's `askContainer`/`setUpContainer`. If `.adw/compose.yml` exists instead, it fails with the upgrade message from `assertCurrentLayout`.
- `projectExec({ root, env, exec, argv, stdio = 'pipe', tty = false }) -> spawnSync result`: `devcontainer up --workspace-folder <root>` (the project's own container, as `./adw.sh` would start it) + `docker exec [-it] -u <remoteUser> -w <remoteWorkspaceFolder> <containerId> …argv`. Replaces `ownComposeRun`; used by the ticket import (`stepTicket`) and by `claude setup-token` (`tty: true`, `stdio: 'inherit'`).
- `copyProjectLogins({ root, env, exec, harnesses, into }) -> string[]` (relative paths copied): finds the project's dev container (`docker ps -aq --filter label=devcontainer.local_folder=<root>`), `docker cp <id>:/var/lib/adw/state/home/<rel>` for `.codex/auth.json` and `.config/adw/opencode-credentials.json` (the files `stageCredentials` looks for) into `into` (the run's `fallbackHome`); a missing container or file is skipped. Replaces `projectVolume` and the volume copy.
- The AGENTS.md draft (`setup` project): `upDevcontainer` on the clone with `idLabel: adw.e2e.setup=<composeProject(root,'setup')>`; teardown `removeDevcontainer`.

- [ ] **Step 1: Write the failing tests**

```js
test('stepContainerFiles: offers init\'s container questions when devcontainer.json is missing', () => {});
test('stepContainerFiles: an old compose setup fails with the upgrade message', () => {});
test('copyProjectLogins reads /var/lib/adw/state/home and the caller removes the copy', () => {});
test('the ticket import falls back to the CLI inside the project dev container', () => {});
test('claude setup-token runs interactively in the project dev container', () => {});
```

- [ ] **Step 2: Run, expect FAIL.**  - [ ] **Step 3: Implement.**  - [ ] **Step 4: Run, expect PASS** (`npm test`).
- [ ] **Step 5: Commit** — `feat(e2e): adw e2e setup works with the project's Dev Container (#143)`

---

### Task 5: Packaging, a real run, docs

**Files:**
- Modify: `package.json` (`files`: `e2e/local/devcontainer.mjs`, `e2e/local/image/adw-e2e-entrypoint.sh`; remove nothing that `cli.mjs` still imports), `README.md` (`adw e2e` section: requires a Dev Container; Docker and Node on the host), `AGENTS.md` (`e2e/local/` bullet: Dev Container, `docker exec`), `agent-src/generate.mjs` (usage comment for `e2e` unchanged except the requirement)

- [ ] **Step 1: Run** `node --test e2e/local/package.test.mjs e2e/local/pr-fake.test.mjs` and `npm pack --dry-run`; expect PASS and both new files listed.
- [ ] **Step 2: Real run** (manual, before the PR leaves draft): migrate a copy of a small fixture project with PR 3's `upgrade`, then `node agent-src/generate.mjs e2e . <ticket> claude-code --root <copy>`. Expected: one trial completes, `run.json` and the judges' results are written, and `docker ps -a --filter label=adw.e2e.trial` and `docker volume ls | grep adw-state` show nothing left afterwards. Repeat with a compose-mode copy (one sidecar). Record both run dirs in the PR description.
- [ ] **Step 3: Write the docs.**
- [ ] **Step 4: Commit** — `docs(e2e): adw e2e runs on the Dev Container (#143)`
