# Dev Container Features — PR 2: internal switch (test images, verification, scan, CI, Harbor)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build every image this repo tests from the Features of PR 1 instead of `docker/Dockerfile`. Retire the PATH wrapper runtime and the Docker Hub publish, and keep Harbor, `verify-runtime.sh` and the Trivy gate working on the new images.

**Architecture:** `docker/build.mjs` assembles local test images with `devcontainer build` from a generated fixture `devcontainer.json`. The fixture references the repo's Features by local path, copied into the fixture's `.devcontainer/`. The image names stay the same (`ai-dev-workflow[-node|-dotnet]:latest`), so Harbor task images keep their `FROM`. Feature entrypoints live only in the image's `devcontainer.metadata` label, so plain `docker run` users (verification scripts, Harbor) call the `toolstack` entrypoint and `adw-configure` themselves through a small e2e entrypoint script.

**Tech Stack:** Node ≥ 24 builtins, `@devcontainers/cli` (from `docker/tools/build`), Docker/buildx, Trivy, GitHub Actions, Harbor (Python agents in `e2e/agents/`).

**Spec:** `docs/superpowers/specs/2026-12-07-devcontainer-features-design.md` (sections "Test images, scanning, CI", "Pins and versioning"). Overview: `docs/superpowers/plans/2026-12-08-devcontainer-features-overview.md`.

**Branch:** `feat/143-2-internal` from `feat/143-devcontainer-features` (after PR 1 is merged there); PR targets `feat/143-devcontainer-features`. Independent of PR 3.

## Global Constraints

- Test images keep the local names `ai-dev-workflow:latest`, `ai-dev-workflow-node:latest`, `ai-dev-workflow-dotnet:latest`; nothing is pushed.
- Stable in-container paths: `/opt/agent-tools/harness/<name>`, `/opt/agent-tools/node_modules/.bin`, `/opt/superpowers`, `/opt/uv/bin/serena`, `/opt/ms-playwright`.
- `inventory.json` is the single source of pins; `inventory.mjs sync|check` derives everything.
- Nothing is published unscanned: the base image and the full-composition images pass `docker/scan.mjs` (fixable CRITICAL/HIGH fail); accepted findings stay in `docker/.trivyignore.yaml`.
- Every workflow `uses:` pinned to a commit SHA; zizmor clean.
- `e2e/` checks cover only `agent-dev`'s contract and observable outcomes; Python only in `e2e/agents/`.
- Python is allowed only in `e2e/agents/`; zero runtime dependencies for the generator.

## Review Focus

1. **A test image built while a Feature's derived files drifted** (lockfile stale after an inventory edit): the build must refuse, as `build.mjs` does today with the Dockerfile. Test in Task 1 (`main refuses to build when findDrift reports drift`).
2. **The local Feature copy going stale**: a fixture `.devcontainer/` reused from an earlier build would test old Feature code. Test in Task 1 (`prepareFixture copies the current features/src into a fresh directory each time`).
3. **Harbor post-verification judges on the new task image** (`docker run` with `E2E_VERIFY=1`, the checkout at `/workspace`): they need registered MCP servers and the remote-user switch the old entrypoint did. Test in Task 6 (`dockerRunArgs: no AGENT_TOOLSTACK_ONLY, entrypoint unchanged`) plus the Harbor regression run.
4. **The nightly rescan of an image that is not published** (the full composition exists only as Features): the scan must build it from the *published* refs, not from the working tree. Test in Task 4 (`publishedFixture uses the features.json refs and the pinned base digest`).
5. **A second container start that rewrites harness config** (registration not idempotent once real CLIs run): `devcontainer-smoke` must fail on it. Test in Task 3 (the smoke's second-start check compares mtimes of `managed.json`, `~/.claude.json`, `~/.codex/config.toml` and `~/.config/opencode/opencode.json`).

---

### Task 1: Test images from the Features (`devcontainer build`)

**Files:**
- Create: `docker/devcontainer-fixture.mjs`, `docker/tests/devcontainer-fixture.test.mjs`
- Modify: `docker/build.mjs`, `docker/tests/build.test.mjs`

**Interfaces:**
- Produces in `devcontainer-fixture.mjs`:
  - `TEST_COMPOSITIONS = { generic: [...], node: [..., 'node-stack'], dotnet: [..., 'dotnet-stack'] }`, where `...` = `toolstack, claude-code, codex, opencode, superpowers, serena, playwright, context7, github-cli, tea, azure-cli` (no `docker-in-docker`: its smoke is the Feature test).
  - `fixtureConfig({ stack, baseImage, featureRef = (id) => `./features/${id}` }) -> object` (devcontainer.json: `image`, `features` in `TEST_COMPOSITIONS[stack]` order with `{}` options, `remoteUser: 'dev'`, `workspaceMount: 'source=${localWorkspaceFolder},target=/workspace,type=bind'`, `workspaceFolder: '/workspace'`).
  - `prepareFixture({ stack, baseImage, featuresDir, tmp }) -> string` (a fresh temp workspace with `.devcontainer/devcontainer.json` and `.devcontainer/features/<id>/` copied from `featuresDir/src/<id>`).
- `build.mjs`: `VARIANTS` keep `image` and `stack` (drop `tagPrefix`); `testImagePlan({ tag, stack, workspace, cli }) -> [cmd, args]` = `[cli, ['build', '--workspace-folder', workspace, '--image-name', `${image}:${tag}`, '--image-name', `${image}:latest`]]` (no `--no-cache`: it implies `--pull`, which fails for the local-only base, spike quirk); `cli` = `docker/tools/build/node_modules/.bin/devcontainer`. `main`: drift check (now including Feature versions), `basePlan` (Task 1 of PR 1), then the three test images on `ai-dev-workflow-base:<tag>`. `--no-cache` rebuilds only the base (`docker buildx build --no-cache`), then the Feature layers rebuild on top of it.
  - Remove `publishPlan`, `push` for the test images, `--cache-from`. Keep `push-base`, `sameImage`, `assertPublished`, `pushedDigest`, `remoteLookup` (used by `push-base`).

- [ ] **Step 1: Write the failing tests**

```js
test('fixtureConfig lists the stack Feature last and references local copies', () => {
  const config = fixtureConfig({ stack: 'dotnet', baseImage: 'ai-dev-workflow-base:t' });
  assert.equal(config.image, 'ai-dev-workflow-base:t');
  assert.equal(Object.keys(config.features).at(-1), './features/dotnet-stack');
  assert.equal(config.workspaceFolder, '/workspace');
});
test('prepareFixture copies the current features/src into a fresh directory each time', () => {
  const a = prepareFixture({ stack: 'generic', baseImage: 'b', featuresDir, tmp });
  const b = prepareFixture({ stack: 'generic', baseImage: 'b', featuresDir, tmp });
  assert.notEqual(a, b);
  assert.ok(existsSync(path.join(b, '.devcontainer/features/toolstack/install.sh')));
});
test('testImagePlan tags the date tag and latest, without --no-cache', () => {
  const [, args] = testImagePlan({ tag: '2026.12.08', stack: 'node', workspace: '/w', cli: 'devcontainer' });
  assert.deepEqual(args, ['build', '--workspace-folder', '/w', '--image-name', 'ai-dev-workflow-node:2026.12.08', '--image-name', 'ai-dev-workflow-node:latest']);
});
test('main refuses to build when findDrift reports drift', () => { /* inject findDrift → ['x']; exit 1, no docker call */ });
```

- [ ] **Step 2: Run, expect FAIL** — `node --test docker/tests/devcontainer-fixture.test.mjs docker/tests/build.test.mjs`.
- [ ] **Step 3: Implement**; `main` takes injectable `findDrift`/`spawn` for the test.
- [ ] **Step 4: Run, expect PASS**; `npm ci --prefix docker/tools/build && node docker/build.mjs` builds base + three images locally; `docker image inspect ai-dev-workflow-node:latest --format '{{index .Config.Labels "devcontainer.metadata"}}'` contains `adw-configure`.
- [ ] **Step 5: Commit** — `feat(docker): build the test images from the Features (#143)`

---

### Task 2: Retire the wrapper runtime and the Dockerfile derivations

**Files:**
- Delete: `docker/Dockerfile`, `docker/.dockerignore` (if only used by it), `docker/launch-agent.mjs`, `docker/launch-agent.test.mjs`, `docker/agent-wrapper.sh`, `docker/configure-agents.sh`, `docker/entrypoint.sh`, `docker/verify-agent-config.sh`, `docker/validate-workspace.mjs`, `docker/workspace-mounts.mjs`, `docker/check-host-artifacts.mjs`, `docker/docker-proxy-config.mjs`, `docker/trust-dev-cert.sh`, `docker/tools/{package.json,package-lock.json,image-inventory.json,verify-versions.mjs,verify-artifacts.mjs,prepare-serena-config.mjs,serena-typescript.mjs,serena-roslyn.mjs}`, `docker/tools/harness/`, and their tests in `docker/tests/` (`workspace*.test.mjs`, `host-artifacts.test.mjs`, `docker-proxy-config.test.mjs`, `prepare-serena-config.test.mjs`, `serena-*.test.mjs`, `verify-versions.test.mjs`). The Feature copies from PR 1 are now the only ones.
- Modify: `docker/tools/inventory.mjs` (drop the `core` and `harness-*` npm groups, `Dockerfile` args, `IMAGE_INVENTORY`; keep `DIND_OVERLAY` and `SKILLS_CONFIG` until PR 3), `docker/tests/inventory.test.mjs`
- Modify: `docker/tools/inventory.mjs` imports `HARNESSES` from `verify-versions.mjs` today: move `HARNESSES` and `versionOf` into `inventory.mjs`

**Interfaces:**
- `inventory.mjs` `DERIVED_FILES` = the Feature files + `base/Dockerfile` + `tools/build/package.json` + `features/versions.json` + `../agent-src/config/features.json` + the e2e manifest + `DIND_OVERLAY` + `SKILLS_CONFIG`.
- `collectAdvisories` audits the non-harness Feature lockfiles (already so since PR 1); `runUpdate`'s post-refresh audit does the same.
- `freshGroups` for `--core` = every `feature-*` group except the harness Features, plus `build`; for `--harnesses` = the harness Features + `e2e`.

- [ ] **Step 1: Adjust the tests first**: drop the assertions on the removed files, add `test('findDrift no longer reads docker/Dockerfile or tools/package-lock.json', …)` (a fixture dir without them has no drift) and `test('update --core regenerates the non-harness Feature lockfiles from scratch', …)`.
- [ ] **Step 2: Run, expect FAIL.**  - [ ] **Step 3: Delete and implement.**
- [ ] **Step 4: Run** `node --test docker/tests/*.test.mjs`, `npm run test:features`, `node docker/tools/inventory.mjs check`; expect PASS. `grep -rn "launch-agent\|agent-wrapper\|image-inventory\|AGENT_TOOLSTACK_ONLY" --exclude-dir=docs .` lists only `e2e/` (Task 6) and `agent-src/container/` (PR 3).
- [ ] **Step 5: Commit** — `refactor(docker): retire the Dockerfile and the PATH wrapper runtime (#143)`

---

### Task 3: `verify-runtime.sh` and `devcontainer-smoke`

**Files:**
- Modify: `docker/verify-tools.sh` (runs mounted from the host), `docker/verify-runtime.sh`
- Move: `docker/tools/{verify-browser,verify-mcp,verify-semantic,verify-dev-cert}.mjs` stay in `docker/tools/` and are mounted too
- Create: `docker/tests/devcontainer-smoke.mjs`
- Delete: `docker/tests/runtime-smoke.mjs`, `docker/tests/runtime-smoke.sh`, `docker/tests/dind-smoke.mjs` (moved to the Feature test in PR 1)
- Modify: `docker/tests/semantic-csharp.mjs` (start through the e2e-style entrypoint, see below, instead of `entrypoint.sh`)

**Interfaces:**
- `verify-tools.sh <variant>`: no wrapper checks; `[[ -r /opt/agent-tools/inventory.json ]]` goes; the claude/codex/opencode check becomes "the CLI on PATH runs `--version`"; `verify-versions.mjs` call replaced by reading `/usr/local/share/adw/pins/*.env` and the harness info files (`/usr/local/share/adw/harness/*.json`) and comparing with `--version` output; `startup.d/trust-dev-cert.sh` path → `/usr/local/share/adw/startup.d/10-trust-dev-cert`. Called as `docker run --rm --init --network none --shm-size 1g --user dev -v "$root/docker:/opt/adw-verify:ro" --entrypoint bash <image> /opt/adw-verify/verify-tools.sh <variant>`; it calls the verify `.mjs` scripts from `/opt/adw-verify/tools/`.
- `devcontainer-smoke.mjs` (CLI from `docker/tools/build`): builds a fixture project (`prepareFixture` with stack `generic` plus a `.mcp.json` with an `http` server and a `.codex/config.toml`, a nested `apps/web/node_modules` with a host marker masked by a `mounts` volume, a project path with spaces), runs `devcontainer up --workspace-folder <fixture>`, then `devcontainer exec`:
  1. `claude mcp list`, `codex mcp list`, `opencode --standalone debug config` (cwd `/tmp`) show `serena`, `playwright`, `context7`;
  2. Superpowers loaded: `claude plugin list --json` has `superpowers@superpowers-dev`, `codex plugin list --json` has `superpowers@agent-runtime` enabled, the OpenCode server `skill.list` contains `brainstorming` (port the snippet from the deleted `verify-agent-config.sh`);
  3. logins in the state volume: write `~/.codex/auth.json`, `devcontainer up --remove-existing-container`, the file is still there;
  4. second start changes no config: record mtimes of `/var/lib/adw/state/managed.json`, `~/.claude.json`, `~/.codex/config.toml`, `~/.config/opencode/opencode.json`, restart (`docker restart <id>` + run `adw-configure`), compare: all equal;
  5. the host marker in `apps/web/node_modules` is untouched and the mask is owned by `dev`;
  6. teardown: `docker rm -f` the container, `docker volume rm` its named volumes (read from `docker inspect` mounts).
- `verify-runtime.sh`: `node --test docker/tests/*.test.mjs`; `npm run test:features`; `verify-tools.sh` per test image; `node docker/tests/devcontainer-smoke.mjs`; `AGENT_IMAGE=ai-dev-workflow-dotnet node docker/tests/semantic-csharp.mjs`.

- [ ] **Step 1: Write `devcontainer-smoke.mjs`** with the checks above as `assert` calls (it is the test).
- [ ] **Step 2: Run it against the Task 1 images, expect FAIL** until `verify-tools.sh` and the smoke's helpers exist (first run on a clean machine).
- [ ] **Step 3: Implement** `verify-tools.sh` changes and the smoke helpers.
- [ ] **Step 4: Run** `bash docker/verify-runtime.sh`, expect PASS.
- [ ] **Step 5: Commit** — `test(docker): verify the Feature-built images through the devcontainer CLI (#143)`

---

### Task 4: Scanning the base and the full composition

**Files:**
- Modify: `docker/scan.mjs`, `docker/tests/scan.test.mjs`, `docker/devcontainer-fixture.mjs` (+ `publishedFixture`), `docker/build.mjs` (+ `published` command), `.github/workflows/image-scan.yml`

**Interfaces:**
- `scanImages({ tag = 'latest', published = false, image }) -> Array<{ name, ref }>`: local mode → `base` (`ai-dev-workflow-base:<tag>`) + `generic`/`node`/`dotnet` test images; `published` → `base` (`<features.json base>`) + `published` (`ai-dev-workflow-published:latest`); `image` → that one ref (PR 1). SARIF category `container-image/<name>/`.
- `publishedFixture({ featuresConfig, tmp }) -> string`: workspace whose `devcontainer.json` uses `featuresConfig.base` and `${registry}/${id}:${version}` for the `dotnet` composition plus `node-stack` (the widest set).
- `node docker/build.mjs published` → `devcontainer build` of `publishedFixture` as `ai-dev-workflow-published:latest`.
- `image-scan.yml`: replace the Docker Hub repository scan with `node docker/build.mjs published` then `node docker/scan.mjs --published --sarif-dir …`. The remediation job is unchanged (`inventory.mjs update --core`, which now also moves `publishedBase`).

- [ ] **Step 1: Write the failing tests**

```js
test('scanImages local: base plus the three test images', () => {
  assert.deepEqual(scanImages({ tag: 't' }).map(i => i.ref), ['ai-dev-workflow-base:t', 'ai-dev-workflow:t', 'ai-dev-workflow-node:t', 'ai-dev-workflow-dotnet:t']);
});
test('scanImages published: the pinned base digest and the published composition', () => {});
test('publishedFixture uses the features.json refs and the pinned base digest', () => {
  const ws = publishedFixture({ featuresConfig: { registry: 'ghcr.io/x', base: 'ghcr.io/x/base@sha256:' + 'a'.repeat(64), features: { toolstack: '1.0.2' } }, tmp });
  const config = JSON.parse(readFileSync(path.join(ws, '.devcontainer/devcontainer.json'), 'utf8'));
  assert.ok(config.features['ghcr.io/x/toolstack:1.0.2']);
});
test('publishedFixture refuses a features.json without a base digest', () => {});
```

- [ ] **Step 2: Run, expect FAIL.**  - [ ] **Step 3: Implement.**  - [ ] **Step 4: Run, expect PASS**; zizmor clean.
- [ ] **Step 5: Commit** — `ci(docker): scan the base image and the Feature compositions (#143)`

---

### Task 5: `ci.yml` builds, verifies and scans only

**Files:**
- Modify: `.github/workflows/ci.yml`

**Interfaces:**
- Job `container`: free disk; checkout; setup-node 24; `npm ci --prefix docker/tools/build --ignore-scripts`; `npm ci --prefix features/src/toolstack --ignore-scripts`; `node docker/tools/inventory.mjs check`; `node docker/build.mjs --tag "$IMAGE_TAG"` (no `--cache-from`); `bash docker/verify-runtime.sh`; Trivy setup + DB cache as today; `node docker/scan.mjs --tag "$IMAGE_TAG" --sarif-dir …`; SARIF upload as today. Removed: Docker Hub login, push step, `outputs.pushed`, the whole `attest` job, `DOCKERHUB_*` env, `workflow_dispatch.inputs.no_cache` stays (passes `--no-cache`).
- Header comment: required checks unchanged ("Test", "Workflow lint", "Container runtime (Linux)") plus the `features.yml` test jobs.

- [ ] **Step 1: Edit the workflow.**  - [ ] **Step 2: Run** zizmor locally; push and watch the PR's CI pass.
- [ ] **Step 3: Commit** — `ci: build, verify and scan only; Docker Hub publishing ends (#143)`

---

### Task 6: Harbor on the Feature-built images

**Files:**
- Create: `e2e/tasks/_shared/environment/adw-e2e-entrypoint.sh`
- Modify: `e2e/.gitignore` (`tasks/*/environment/adw-e2e-entrypoint.sh`), `e2e/tasks/demo-todo/environment/Dockerfile`, `e2e/tasks/demo-todo-dotnet/environment/Dockerfile`, `e2e/tasks/_shared/environment/seed/seed.sh` (comment only: it now runs from `/usr/local/share/adw/startup.d/`)
- Modify: `e2e/agents/opencode_subscription.py`, `e2e/agents/codex_subscription.py`, `e2e/agents/claude_subscription.py` (only where they name the wrapper or `/opt/agent-tools/node_modules/.bin`)
- Modify: `e2e/lib/llm.mjs` (`containerFlags`: drop `AGENT_TOOLSTACK_ONLY=1`, `HOST_UID`, `HOST_GID`), `e2e/lib/llm.test.mjs`

**Interfaces:**
- `adw-e2e-entrypoint.sh` (root): `/usr/local/share/adw/entrypoint.sh`; `[ -x /usr/local/share/adw/dind-entrypoint.sh ] && /usr/local/share/adw/dind-entrypoint.sh`; `exec gosu dev bash -c 'ADW_WORKSPACE=/workspace adw-configure >&2; exec "$@"' bash "${@:-bash}"`. `adw-configure` runs the `startup.d` hooks, including the seed.
- Task Dockerfiles: `COPY seed/seed.sh /usr/local/share/adw/startup.d/50-e2e-seed`, `COPY adw-e2e-entrypoint.sh /usr/local/bin/`, `ENTRYPOINT ["/usr/local/bin/adw-e2e-entrypoint.sh"]`; the `HEALTHCHECK` stays; `ENV PROJECT_ROOT` goes.
- OpenCode agent: `WRAPPER`/`WRAPPER_LINK` checks go; it now checks that `/opt/agent-tools/node_modules/.bin/opencode` resolves (`readlink -f`) into `/opt/agent-tools/harness/opencode/`. `IMAGE_BINARY` stays `/opt/agent-tools/node_modules/.bin/opencode`. The comment about `OPENCODE_CONFIG_CONTENT` being overwritten goes: nothing sets it any more. Keep passing the model via `OPENCODE_CONFIG`.

- [ ] **Step 1: Write the failing test**

```js
test('dockerRunArgs: no AGENT_TOOLSTACK_ONLY, no HOST_UID/HOST_GID, entrypoint unchanged', () => {
  const args = dockerRunArgs({ image: 'img', uid: 1, gid: 1 })({ name: 'n', checkout: '/c', argv: ['x'] });
  assert.ok(!args.join(' ').match(/AGENT_TOOLSTACK_ONLY|HOST_UID|HOST_GID/));
  assert.ok(!args.includes('--entrypoint'));
});
```

- [ ] **Step 2: Run, expect FAIL** — `node --test e2e/lib/llm.test.mjs`.
- [ ] **Step 3: Implement** the entrypoint script, Dockerfiles, agent tweaks.
- [ ] **Step 4: Run** `npm test`, then the Harbor regression run with the `e2e-run` skill on all three harnesses and both tasks. Expected: contract checks pass at least as often as in the previous run in `docs/adw-e2e/` (the skill's comparison). Record the run dir in the PR description.
- [ ] **Step 5: Commit** — `test(e2e): Harbor tasks run on the Feature-built images (#143)`

---

### Task 7: Documentation for PR 2

**Files:**
- Modify: `docker/README.md` (image build and verification now go through Features; no Docker Hub; scan targets), `docs/supply-chain-security.md` (published artifacts are the base image and the Features on GHCR; nightly scan of the published composition), `.claude/skills/supply-chain-security/SKILL.md`, `.claude/skills/e2e-run/SKILL.md` (image build command), `AGENTS.md` ("Container images" and "E2E self-test" paragraphs).

- [ ] **Step 1: Write the docs.**  - [ ] **Step 2: Check** `npm test` passes and no doc names a deleted file (`grep -rn "launch-agent\|runtime-smoke\|image-inventory\|marxx/ai-dev-workflow:" AGENTS.md docker docs/supply-chain-security.md .claude/skills`).
- [ ] **Step 3: Commit** — `docs: images are built from the Features (#143)`
