# Mistral Vibe Feature and E2E Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a `mistral-vibe` Dev Container Feature wired by `adw-configure`, maintained by the pin tooling, and covered by the Harbor E2E self-test and `adw e2e` like the other three harnesses.

**Architecture:** The Feature installs Vibe with uv at a top-level pin from `inventory.json` `harnessPyPackages`; `adw-configure` registers MCP servers (`vibe mcp add`), links the image's superpowers checkout into `$VIBE_HOME/plugins/`, and trusts the workspace. E2E drives `vibe-acp` through a Harbor agent subclass and reads Vibe's session store for the same metrics the other harnesses report.

**Tech Stack:** Node ≥24 builtins only (generator, tooling, E2E), bash (Feature `install.sh`, Feature tests), Python (Harbor agent in `e2e/agents/` only), uv, Harbor 0.24.0, Vibe 3.2.4.

**Spec:** `docs/superpowers/specs/2026-12-17-mistral-vibe-feature-e2e-design.md`

## Global Constraints

- Branch `167_mistral_vibe_e2e` in the current checkout, no worktree; PR targets `167_mistral_vibe_support`.
- Zero runtime dependencies; LF line endings; never hand-edit derived files (`pins.env`, `features/versions.json`, `agent-src/config/features.json`): edit `docker/tools/inventory.json` or code, then `node docker/tools/inventory.mjs sync`.
- A new or renamed non-test `agent-src/lib/*.mjs` or shipped `e2e/lib`/`e2e/local` module goes into `package.json` `files` in the same commit (`npm pack --dry-run`).
- Feature id `mistral-vibe`; harness id `vibe`; binary and short name `vibe`; PyPI package `mistral-vibe`; pin `3.2.4`.
- Vibe is installed with `uv tool install --python 3.12 mistral-vibe==<pin>`; its dependencies are not locked.
- Python only in `e2e/agents/`.
- `DEFAULT_HARNESSES` stays `['claude-code', 'codex', 'opencode']`.
- No change to the behavior, checks or fingerprints of the other three harnesses.
- No secret in an image layer, committed file or E2E result.
- Commit messages end with `(#167)` and the `Co-Authored-By` trailer.

## Review Focus

1. A user-made `$VIBE_HOME/plugins/superpowers` (a directory, or a link adw did not make) → left alone with a warning, never deleted or replaced. (Task 4)
2. A user's own `[[mcp_servers]]` entry named `serena`/`playwright`/`context7` in `~/.vibe/config.toml` → left as is with the existing "not managed by adw" warning. (Task 3)
3. `VIBE_HOME` set for `--register-only` while `vibe` is not on `PATH` → failure naming `VIBE_HOME`, like `CLAUDE_CONFIG_DIR`. (Task 3)
4. An invalid `trusted_folders.toml` or `config.toml` → a `HarnessConfigError` naming the file; only Vibe's steps are skipped. (Tasks 3, 4)
5. PyPI listing pre-, post- or dev releases (`3.3.0rc1`, `3.2.4.post1`, `3.3.0.dev2`) → ignored by `inventory.mjs update` and by `refresh`. (Tasks 1, 6)

---

### Task 0: `vibe-acp` go/no-go spike (throwaway)

No product code. Work in the scratchpad. Result: a findings note appended to the spec as `## Spike findings (vibe-acp)` and a trimmed session-store fixture for Task 8.

- [ ] **Step 1:** Start `docker run -it --rm -e MISTRAL_API_KEY ghcr.io/marxxxx/ai-dev-workflow/base@<inventory publishedBase.digest> bash` (key read from the Mistral entry of `~/.config/adw/opencode-credentials.json`, never echoed). Install uv `0.13.14` and `uv tool install --python 3.12 mistral-vibe==3.2.4` into `/opt/agent-tools/harness/vibe/{tools,bin}`; clone superpowers at `inventory.sourceRevisions.superpowers` into `/opt/superpowers`; `npm i -g acpx@<e2eNpmPackages.acpx>`.
- [ ] **Step 2:** With `VIBE_HOME=/tmp/vh`: `ln -s /opt/superpowers $VIBE_HOME/plugins/superpowers`; `vibe mcp add context7 --transport stdio --command npx --arg=-y --arg @upstash/context7-mcp`; write `trusted_folders.toml` with `trusted = ["/workspace"]`; create `/workspace` with `AGENTS.md` and `.agents/skills/hello/SKILL.md`.
- [ ] **Step 3:** Through `acpx --agent vibe-acp --cwd /workspace --approve-all`, ask it to list its skills and MCP tools, then to load the `brainstorming` skill. Record: superpowers skills listed (namespaced?), `hello` listed, context7 tools listed, `vibe.skill_invocation` present in `$VIBE_HOME/logs/session/unified/*`.
- [ ] **Step 4:** Record answers: the stored shape of a `vibe mcp add` entry in `config.toml`; whether stdio MCP servers inherit Vibe's environment (spawn a server that prints `env`); whether `VIBE_ENABLE_UPDATE_CHECKS=false` and `VIBE_ENABLE_SYSTEM_TRUST_STORE=true` are accepted (no "ignored setting" warning, `vibe config` effective value); the alias that selects Mistral Large 4 and how `vibe-acp` takes a model (env `VIBE_ACTIVE_MODEL` or ACP `session/set_model`); where token usage and tool-call errors appear in the session store; the `vibe -p --output json` shape (for the preflight probe).
- [ ] **Step 5:** Copy one session's `meta.json`, `CURRENT`, the referenced journal and chunk files (secrets removed) to the scratchpad as `vibe-session-fixture/`.
- [ ] **Step 6:** Go/no-go. If superpowers, MCP or project skills do not load through `vibe-acp`, stop and report to the user. Otherwise append the findings to the spec and commit: `docs: vibe-acp spike findings (#167)`.

### Task 1: Inventory — `harnessPyPackages`, pins, PyPI updates

**Files:**
- Modify: `docker/tools/inventory.json`, `docker/tools/inventory.mjs`
- Test: `docker/tests/inventory.test.mjs`

**Interfaces:**
- Produces: `inventory.harnessPyPackages = { "mistral-vibe": "3.2.4" }`; `HARNESSES.vibe = 'mistral-vibe'`; `FEATURE_PINS['mistral-vibe'] = { PACKAGE, VERSION, UV_VERSION }`; `features.json` `harnesses["mistral-vibe"] = { package: "mistral-vibe", version: "3.2.4", registry: "pypi" }` (npm entries unchanged, no `registry` key); `sources.pypiProject(name) → PyPI JSON`; `latestFinalRelease(releases) → "X.Y.Z" | null`.

- [ ] **Step 1: Failing tests** in `inventory.test.mjs`:
  - `renderPinsEnv('mistral-vibe', inv)` → `PACKAGE=mistral-vibe`, `UV_VERSION=<systemTools.uv>`, `VERSION=3.2.4` (sorted lines).
  - `renderFeaturesConfig(inv, versions).harnesses['mistral-vibe']` deep-equals `{ package: 'mistral-vibe', version: '3.2.4', registry: 'pypi' }`; `harnesses.codex` has no `registry`.
  - `renderDerivedFiles` renders no `features/src/mistral-vibe/package.json`.
  - `latestFinalRelease({ '3.2.4': [...], '3.3.0rc1': [...], '3.2.5.post1': [...], '3.3.0.dev2': [...], '3.2.5': [...] })` → `'3.2.5'`; a release whose files are all `yanked` is skipped.
  - `resolveUpdates` with a fake `sources.pypiProject` proposes `{ name: 'mistral-vibe', path: ['harnessPyPackages', 'mistral-vibe'], from: '3.2.4', to: '3.2.5' }`.
  - `pinGroup({ path: ['harnessPyPackages', 'mistral-vibe'] })` → `'harness'`; `inventoryNames(inv)` includes `mistral-vibe`.
  - The test's `harnessFeatures` list and the `harnessNpmPackages` key assertion keep passing (Vibe is not an npm group).
- [ ] **Step 2:** Run `node --test docker/tests/inventory.test.mjs` → FAIL.
- [ ] **Step 3: Implement.** Add `harnessPyPackages` to `inventory.json`. In `inventory.mjs`: `HARNESSES.vibe`; a `FEATURE_PY_HARNESS = { 'mistral-vibe': 'mistral-vibe' }` driving `FEATURE_PINS` (`harnessPins` reads `harnessPyPackages`, plus `UV_VERSION`) and `renderFeaturesConfig` (`registry: 'pypi'`), not `featureGroups`; `FEATURE_IDS` gains `mistral-vibe` after `opencode`; `createSources().pypiProject = name => getJson('https://pypi.org/pypi/<name>/json')`; `latestFinalRelease` accepts only `/^\d+\.\d+\.\d+$/` keys with at least one non-yanked file, highest by numeric compare; `resolveUpdates` loops `harnessPyPackages` after the npm groups; `pinGroup` and `inventoryNames` include the section. The existing test that `HARNESSES` equals the `harnessNpmPackages` keys compares only the npm entries.
- [ ] **Step 4:** Run `node --test docker/tests/inventory.test.mjs` → PASS.
- [ ] **Step 5:** Commit `feat(inventory): pin PyPI harnesses (mistral-vibe) and look them up on PyPI (#167)`. (`sync` runs in Task 2, once the Feature dir exists.)

### Task 2: The `mistral-vibe` Feature

**Files:**
- Create: `features/src/mistral-vibe/{devcontainer-feature.json,install.sh,README.md}`, `features/src/mistral-vibe/pins.env` (via `sync`), `features/test/mistral-vibe/{scenarios.json,test.sh,version-option.sh}`
- Modify: `features/versions.json`, `agent-src/config/features.json` (both via `sync`), `features/install-validation.test.mjs`, `.github/workflows/features.yml`

**Interfaces:**
- Consumes: Task 1's `FEATURE_PINS['mistral-vibe']`.
- Produces: `/opt/agent-tools/node_modules/.bin/{vibe,vibe-acp}` → `/opt/agent-tools/harness/vibe/bin/…`; `/usr/local/share/adw/harness/vibe.json` `{ "package": "mistral-vibe", "version": "<installed>", "bin": "vibe" }`; `/usr/local/share/adw/pins/mistral-vibe.env`; containerEnv `VIBE_ENABLE_UPDATE_CHECKS=false`, `VIBE_TOKEN_STORE=file` (+ trust-store variable if Task 0 confirmed it).

- [ ] **Step 1: Failing test:** `install-validation.test.mjs` lists `mistral-vibe` with the expected message `adw mistral-vibe: invalid version option`.
- [ ] **Step 2:** `npm run test:features` → FAIL for `mistral-vibe` (no `install.sh`).
- [ ] **Step 3: Implement** `install.sh` per spec §1, shaped like `features/src/opencode/install.sh` with Serena's uv setup (`UV_INSTALL_DIR=/usr/local/bin`, `UV_NO_MODIFY_PATH=1`, `UV_PYTHON_INSTALL_DIR=/opt/uv/python`, `UV_NATIVE_TLS=1`, cache under `/tmp/adw-mistral-vibe-uv-cache`, removed). uv is installed only when `uv --version` is not `UV_VERSION`. Version option regex `^[A-Za-z0-9._+~-]+$`; `pinned` installs `mistral-vibe==$VERSION`, any other value `mistral-vibe==$VERSION_OPTION` with `adw mistral-vibe: installing mistral-vibe==<v> instead of the pinned <pin>; the pin is bypassed`. Installed version from `uv tool list` (or the dist-info). `devcontainer-feature.json`: `id`, `name: "ADW Mistral Vibe"`, `version: "1.0.0"`, `version` option like OpenCode's (description says PyPI version), containerEnv as in Interfaces plus `PATH`, `installsAfter` toolstack. README in the shape of `features/src/opencode/README.md`.
- [ ] **Step 4:** `node docker/tools/inventory.mjs sync`, then `node docker/tools/inventory.mjs check` → clean; `pins.env`, `versions.json` and `features.json` updated.
- [ ] **Step 5: Feature tests.** `features/test/mistral-vibe/test.sh`: `vibe --version` prints `VERSION` from `/usr/local/share/adw/pins/mistral-vibe.env`; both links resolve into `/opt/agent-tools/harness/vibe/bin/`; `harness/vibe.json` fields; `/opt/agent-tools/harness/vibe` root-owned; `vibe-acp --help` exits 0. `version-option.sh` with a scenario installing an older 3.x release prints that version. `scenarios.json` like OpenCode's (`toolstack` + `mistral-vibe`).
- [ ] **Step 6:** `npm run test:features` → PASS; `node features/run-tests.mjs -f mistral-vibe` → PASS.
- [ ] **Step 7:** features.yml matrix line `- { name: mistral-vibe, kind: feature, features: toolstack mistral-vibe }` after opencode.
- [ ] **Step 8:** Commit `feat(features): mistral-vibe Feature installs a pinned Vibe with uv (#167)`.

### Task 3: `adw-configure` — Vibe config, MCP servers, homes

**Files:**
- Modify: `features/src/toolstack/lib/{configure.mjs,harness-config.mjs,runtime.mjs}`, `features/src/toolstack/bin/adw-configure`, `features/src/toolstack/install.sh`, `features/src/serena/install.sh` (`harnessArgs.vibe`)
- Test: `features/src/toolstack/lib/{configure.test.mjs,harness-config.test.mjs,runtime.test.mjs}`, `features/test/serena/test.sh`

**Interfaces:**
- Produces: `vibeConfigFile(home, env) → string` (`$VIBE_HOME/config.toml`, default `~/.vibe/config.toml`); `readVibeConfig(home, env) → object`; `readVibeServers(home, env) → { [name]: entry }` (the `mcp_servers` array keyed by `name`, `name` removed); `HARNESSES` = `['claude','codex','opencode','vibe']`; `desiredServers(…, 'vibe')` → `{ transport: 'stdio', command, args, env }` (+ whatever Task 0 says env passthrough needs); `mcpCommands('vibe', action)`; `managedKey('vibe', home, { VIBE_HOME })`; `HOME_ENTRIES` gains `.vibe`.

- [ ] **Step 1: Failing tests:**
  - `vibeConfigFile('/h', {})` → `/h/.vibe/config.toml`; with `{ VIBE_HOME: '/x' }` → `/x/config.toml`.
  - `readVibeServers` on `[[mcp_servers]]\nname = "a"\ntransport = "stdio"\ncommand = "c"\nargs = []` → `{ a: { transport: 'stdio', command: 'c', args: [] } }`; invalid TOML throws `HarnessConfigError` naming `~/.vibe/config.toml`.
  - `desiredServers([serenaMarker], 'vibe', …)` includes `harnessArgs.vibe`.
  - `mcpCommands('vibe', { kind: 'add', name: 'x', def })` → `[['vibe','mcp','add','x','--transport','stdio','--command',def.command, ...def.args.map(a => `--arg=${a}`), ...env as '--env', 'K=V']]`; `replace` → remove then add; `remove` → `[['vibe','mcp','remove','x']]`.
  - `configure` with a fake `run`/`commandExists` that has `vibe` registers each marker's server once; a second run issues no command (idempotence); a user entry with a managed name and other content yields the "not managed by adw" warning (Review Focus 2).
  - `--register-only` with `env.VIBE_HOME` set and no `vibe` on PATH → `failed` contains `VIBE_HOME is set (…), but vibe is not on PATH` (Review Focus 3).
  - `managedKey('vibe', '/h', { VIBE_HOME: '/x' })` → `vibe@/x`.
  - `runtime.test.mjs`: `HOME_ENTRIES` includes `.vibe` and still equals the paths `toolstack/install.sh` links.
- [ ] **Step 2:** `node --test features/src/toolstack/lib/*.test.mjs` → FAIL.
- [ ] **Step 3: Implement** the Interfaces; `currentServers` and `reconcile` gain the `vibe` branch; `bin/adw-configure` passes `VIBE_HOME`; `register` checks `['vibe','VIBE_HOME']` with the other register-only pairs; `toolstack/install.sh` `paths` gains `.vibe`; Serena's marker gets `harnessArgs.vibe` (context from Task 0) and `features/test/serena/test.sh` expects it.
- [ ] **Step 4:** `npm run test:features` → PASS.
- [ ] **Step 5:** Commit `feat(toolstack): adw-configure registers MCP servers for Vibe and keeps ~/.vibe in the state volume (#167)`.

### Task 4: `adw-configure` — superpowers plugin link and workspace trust

**Files:**
- Modify: `features/src/toolstack/lib/{plugins.mjs,configure.mjs,runtime.mjs,harness-config.mjs}`
- Test: `features/src/toolstack/lib/{plugins.test.mjs,runtime.test.mjs,configure.test.mjs}`; `features/test/_global/{all-three.sh,lib.sh,scenarios.json,toolstack-only.sh,claude-code-only.sh,without-toolstack.sh}`, `features/test/_negative/dropped-feature.sh`

**Interfaces:**
- Consumes: Task 3's `vibeConfigFile`/`managedKey`.
- Produces: `vibePluginLink(home, env, name) → string` (`$VIBE_HOME/plugins/<name>`); `planPlugins({ harness: 'vibe', … })` → install/uninstall actions; plugin apply for vibe = `symlinkSync(plugin.path, link)` / `unlinkSync(link)`; `vibeTrustedFolders(text, { workspace }) → string | null` (null = unchanged) in `runtime.mjs`.

- [ ] **Step 1: Failing tests:**
  - `installedPlugins('vibe', run, home, env)` → the names in `$VIBE_HOME/plugins/` that are symlinks to the marker path.
  - `configure` with the superpowers marker and `vibe` present creates `~/.vibe/plugins/superpowers` → `/opt/superpowers` and records it in `managed.plugins.vibe`; a second run changes nothing; with the marker gone, the managed link is removed.
  - A pre-existing directory, or a link to another target, at that path → untouched, warning `vibe: ~/.vibe/plugins/superpowers exists and is not managed by adw; left as is` (Review Focus 1).
  - `pluginProblem` still accepts the current marker (no new field).
  - `vibeTrustedFolders('', { workspace: '/workspace' })` → `trusted = ["/workspace"]\nuntrusted = []\n`; an existing file keeps its other entries and order; `/workspace` already trusted → `null`; invalid TOML throws `HarnessConfigError` naming `~/.vibe/trusted_folders.toml` (Review Focus 4).
- [ ] **Step 2:** `node --test features/src/toolstack/lib/*.test.mjs` → FAIL.
- [ ] **Step 3: Implement**; `register` applies Vibe's trust step (like `applyCodexBaseConfig`) when `vibe` is present.
- [ ] **Step 4: Global Feature scenarios:** `all-three` covers Vibe (add `mistral-vibe` to its Features; name kept, or renamed `all-harnesses` with `scenarios.json` updated): `~/.vibe/config.toml` lists serena/playwright/context7, the superpowers link resolves to `/opt/superpowers`, `/workspace` is trusted, `--register-only` with `VIBE_HOME` registers there, the second start writes nothing (`configured_files` includes Vibe's files), `no_secret_in_configs` includes them. Absence assertions list `vibe`.
- [ ] **Step 5:** `npm run test:features` and `node features/run-tests.mjs --global` (the `_global` + `_negative` runner flags as in `features/run-tests.mjs`) → PASS.
- [ ] **Step 6:** Commit `feat(toolstack): superpowers plugin and workspace trust for Vibe (#167)`.

### Task 5: Images — build, verify, smoke

**Files:**
- Modify: `docker/devcontainer-fixture.mjs` (`COMMON` += `'mistral-vibe'` after `'opencode'`), `docker/verify-tools.sh`, `docker/tests/devcontainer-smoke.mjs`
- Test: `docker/tests/devcontainer-fixture.test.mjs`

- [ ] **Step 1: Failing test:** `fixtureConfig({ stack: 'node', baseImage })` features include `./mistral-vibe`; `PUBLISHED_COMPOSITION` includes it.
- [ ] **Step 2:** `node --test docker/tests/devcontainer-fixture.test.mjs` → FAIL; implement `COMMON`; → PASS.
- [ ] **Step 3:** `verify-tools.sh`: `vibe` in the on-PATH list and the `--version` loop; for `harness/vibe.json` check `<bin> --version` and `/opt/agent-tools/harness/vibe/bin/vibe` instead of the `node_modules` package path; `PINS[mistral-vibe]=harnessPin`. `devcontainer-smoke.mjs`: Vibe's config file in `CONFIG_FILES`, its MCP list, superpowers link, trust entry, and `~/.vibe/.env` surviving a container recreate.
- [ ] **Step 4:** `node docker/build.mjs` then `docker/verify-runtime.sh` → PASS for generic, node and dotnet; `node docker/scan.mjs` → no new fixable CRITICAL/HIGH (an accepted finding goes in `docker/.trivyignore.yaml` with statement and expiry, per the `supply-chain-security` skill).
- [ ] **Step 5:** Commit `feat(docker): test images carry the mistral-vibe Feature (#167)`.

### Task 6: Generator — Vibe as a container harness, `refresh` on PyPI

**Files:**
- Modify: `agent-src/lib/{harnesses.mjs,container.mjs,refresh.mjs}`, `agent-src/container/README.md`
- Test: `agent-src/lib/{harnesses.test.mjs,container.test.mjs,refresh.test.mjs,onboard.test.mjs}`

**Interfaces:**
- Produces: `HARNESS_TABLE.vibe.feature = 'mistral-vibe'`; `HARNESS_COMMANDS.vibe = { login: './adw.sh vibe --setup', start: './adw.sh vibe' }`; `pypiReleases(json) → { time, versions, distTags }` in `refresh.mjs` (the shape `pickHarnessVersion` takes; `distTags.latest` = newest final release); `refresh(…, { fetchJson })` (default `fetch`-based, injectable in tests).

- [ ] **Step 1: Failing tests:**
  - `featureIds` / `devcontainerConfig` with `harnesses: ['vibe']` include `ghcr.io/marxxxx/ai-dev-workflow/mistral-vibe:<version>`.
  - `harnessFeatureWarnings` reports a project selecting `vibe` whose devcontainer.json lacks the Feature.
  - `nextSteps({ backend: 'github', version, harnesses: ['vibe'] })` contains `./adw.sh vibe --setup` and `Start working: ./adw.sh vibe`, and no `on the host`.
  - `pypiReleases({ releases: { '3.2.4': [{ upload_time_iso_8601: t1 }], '3.3.0rc1': [...], '3.2.5': [{ upload_time_iso_8601: t2, yanked: false }] } })` → `versions` `['3.2.4','3.2.5']`, `distTags.latest` `'3.2.5'` (Review Focus 5).
  - `refresh` on a project with `mistral-vibe` and `features.harnesses['mistral-vibe'].registry === 'pypi'` calls `fetchJson('https://pypi.org/pypi/mistral-vibe/json')`, not `npm view`, and moves the `version` option to the newest same-major release at least `harnessMinAgeDays` old; a failed fetch becomes a `problems` line and keeps the pin.
- [ ] **Step 2:** `node --test agent-src/lib/*.test.mjs` → FAIL.
- [ ] **Step 3: Implement**; remove the vibe host note and host fallback in `nextSteps`; container README template gets `./adw.sh vibe --setup` (API key or browser sign-in) next to the other logins.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit `feat(container): Vibe runs in the Dev Container; refresh looks PyPI harnesses up on PyPI (#167)`.

### Task 7: Harbor E2E — config, auth, preflight, agent

**Files:**
- Create: `e2e/agents/vibe_subscription.py`
- Modify: `e2e/config.json`, `e2e/lib/{config.mjs,secrets.mjs,preflight.mjs,fingerprint.mjs}`, `e2e/run.mjs` (preflight `has` map), `e2e/tasks/_shared/environment/seed/answers.json` only if `harnesses` needs it
- Test: `e2e/lib/{config.test.mjs,secrets.test.mjs,preflight.test.mjs,fingerprint.test.mjs}`

**Interfaces:**
- Produces: `config.harnesses.vibe = { agent: 'agents.vibe_subscription:VibeSubscription', inventoryPackage: 'mistral-vibe', model: '<alias from Task 0>', agentKwargs: {} }`; `harnessVersion(config, 'vibe')` reads `harnessPyPackages`; staged env `MISTRAL_API_KEY` (value of the `mistral` entry of the OpenCode export, also in `values` for redaction); preflight auth key for vibe `MISTRAL_API_KEY`; `defaultProbe('vibe', config, { env, image })` runs `docker run --rm -e MISTRAL_API_KEY --entrypoint bash <image> -c 'vibe -p --trust --output json "Antworte nur mit OK"'`; the image version check also runs `vibe --version`; fingerprint `skill.vibe` (`.agents` path, set only for a vibe run; the other harnesses' fingerprints keep their keys and values).

- [ ] **Step 1: Failing tests:** `harnessVersion(config, 'vibe')` → `'3.2.4'`; `stageSecrets` with an OpenCode export holding a `mistral` entry sets `env.MISTRAL_API_KEY` and lists it in `values`, without one leaves it unset; `runPreflight` with `harnesses: ['vibe']` and `authPresent` false reports `vibe: login missing`; with auth, calls the probe with the task image; fingerprint for codex is unchanged by the new key.
- [ ] **Step 2:** `node --test e2e/lib/*.test.mjs` → FAIL; implement; → PASS.
- [ ] **Step 3: `VibeSubscription(Vibe, ACPAgentMixin)`** per spec §6: `install` checks `/opt/agent-tools/node_modules/.bin/vibe --version` resolves into `/opt/agent-tools/harness/vibe/` at the requested version (else `RuntimeError` "rebuild the image"); `acp_install` creates `VIBE_HOME=<environment_logs_dir>/vibe-home`, uploads `.env` with `MISTRAL_API_KEY` (`0600`, owner dev), runs `VIBE_HOME=… ADW_WORKSPACE=/workspace adw-configure --register-only` (non-zero fails the install); `acp_command` → `['env', f'VIBE_HOME={home}', <model selection from Task 0>, 'vibe-acp']`; `acp_teardown` removes `.env`. `run.mjs` adds the vibe trial's `vibe-home/.env` to the post-trial credential scrub next to `removeOpenCodeDbCredentials`.
- [ ] **Step 4:** `node e2e/run.mjs preflight --task demo-todo` (after Task 5's images) → `preflight ok` including vibe.
- [ ] **Step 5:** Commit `feat(e2e): Vibe harness in the Harbor self-test (#167)`.

### Task 8: E2E readers for Vibe

**Files:**
- Create: `e2e/lib/fixtures/vibe/…` (trimmed session store from Task 0, replaced by one from the first real trial if richer)
- Modify: `e2e/lib/metrics.mjs`
- Test: `e2e/lib/metrics.test.mjs`, `e2e/lib/trial.test.mjs`

**Interfaces:**
- Produces: `vibeEvents(trialDir) → object[]` (entries of every session under `agent/vibe-home/logs/session/unified/*`, chronological); vibe branches in `targetTokens`, `toolCalls` (`{ name: toolName, text: JSON.stringify(input) }`), `toolUsage` (MCP tools grouped by server as Vibe names them), `toolErrorCount`, `softSignals` (`superpowersActive` = a completed `vibe.skill_invocation` whose skill id ends with an entry of `SUPERPOWERS_ENTRY_SKILLS`); `errors().quota` also matches Mistral 429/rate-limit text in the bridge trajectory; `ccusageUsage('vibe', …)` returns `EMPTY` (already does: no layout).

- [ ] **Step 1: Failing tests** on the fixture: token totals equal the fixture's summed usage; a known Bash call and a known MCP call appear in `toolCalls`/`toolUsage`; `showMeRead` 1 when a call reads `show-me/SKILL.md`; `superpowersActive` true for a `superpowers:brainstorming` invocation, false for a non-superpowers skill; `e2ePerformed` 1 for a Playwright navigation to `localhost:3000`; `buildTrialRecord` for `vibe` yields `cost: null` and no crash; `renderSummary`/`compare` with `null` cost produce `—`, not a regression.
- [ ] **Step 2:** `node --test e2e/lib/metrics.test.mjs e2e/lib/trial.test.mjs` → FAIL; implement; → PASS.
- [ ] **Step 3:** Commit `feat(e2e): read Vibe's session store for tokens, tools, show-me and superpowers (#167)`.

### Task 9: `adw e2e` with Vibe as the agent

**Files:**
- Modify: `e2e/lib/llm.mjs` (`AGENT_HARNESSES`), `e2e/local/{config.mjs,session.mjs,setup.mjs,cli.mjs}`
- Test: `e2e/local/{config.test.mjs,session.test.mjs,setup.test.mjs,cli.test.mjs}`, `e2e/lib/llm.test.mjs`

**Interfaces:**
- Produces: `AGENT_HARNESSES = [...HARNESSES, 'vibe']` (`HARNESSES` unchanged, used for roles); `loadLocalConfig` role fallback per spec §7; session `CLI.vibe = 'vibe'`, `LOGS.vibe = { from: '~/.vibe/logs/session', to: 'agent/vibe-home/logs/session' }`, `AUTH_ENV.vibe = ['MISTRAL_API_KEY']`, ACP command `['vibe-acp']` (+ model selection from Task 0); login copy reads `MISTRAL_API_KEY` from the project container's `~/.vibe/.env`.

- [ ] **Step 1: Failing tests:**
  - `loadLocalConfig(root, { harness: 'vibe' })` with `harnesses: ['vibe','codex']` → `answerer/verifier/review.harness === 'codex'`; with `['claude-code','vibe']` → `claude-code`; with `['vibe']` → throws `no harness for the answerer: Vibe runs only as the agent under test; select a second harness or set e2e.answerer.harness`; `e2e.verifier.harness: 'vibe'` → throws `e2e.verifier.harness must be one of claude-code, codex, opencode`; agent `codex` keeps "roles follow the agent".
  - `stageCredentials({ harnesses: ['vibe'], env: { MISTRAL_API_KEY: 'k' } })` → no `missing`, `k` in `secrets`; neither env nor file → `missing` `{ harness: 'vibe', what: 'MISTRAL_API_KEY (e2e.env) or ~/.vibe/.env' }`; an `auth_mechanism.json` saying OIDC without a key → the message tells the user browser sign-in is not carried into trials and asks for an API key.
  - The ACP command for `vibe` is `vibe-acp`; trial logs copy from `~/.vibe/logs/session`.
  - `USAGE` lists `vibe`.
- [ ] **Step 2:** `node --test e2e/local/*.test.mjs e2e/lib/llm.test.mjs` → FAIL; implement; → PASS. Check `e2e/local/package.test.mjs` still passes (files allowlist).
- [ ] **Step 3:** Commit `feat(adw-e2e): Vibe as the agent under test; roles fall back to another selected harness (#167)`.

### Task 10: Docs

**Files:** `README.md`, `docker/README.md`, `features/src/toolstack/README.md`, `AGENTS.md`, `.claude/skills/dependency-update-check/SKILL.md`, `.claude/skills/e2e-run/SKILL.md`, `docs/adw-e2e/README.md`

- [ ] **Step 1:** README: harness list; "Using Mistral Vibe" rewritten (select `vibe`, the Feature installs it, `./adw.sh vibe --setup` with API key or browser sign-in, workspace trusted and superpowers preinstalled, cost summaries do not count Vibe); composition examples include `mistral-vibe`; `adw e2e` harness list and the role note.
- [ ] **Step 2:** `docker/README.md` Feature list, harness login/persistence (`~/.vibe`), `adw-configure` registration, inventory `harnessPyPackages`/PyPI and `update --harnesses`; toolstack README (`VIBE_HOME`, `--register-only`, home links); AGENTS.md harness table (`vibe` has Feature `mistral-vibe`), PyPI pin note, Feature list; dependency-update-check skill (four harness CLIs, PyPI lookup); e2e-run skill description and `docs/adw-e2e/README.md` (vibe harness, Mistral key from the OpenCode credentials, cost not counted).
- [ ] **Step 3:** Commit `docs: Mistral Vibe in the Dev Container and the E2E (#167)`.

### Task 11: Prove it — E2E run and comparison

- [ ] **Step 1:** `npm test`, `npm run test:features`, `node docker/tools/inventory.mjs check` → all pass.
- [ ] **Step 2:** With the `e2e-run` skill: `node e2e/run.mjs run --harness vibe` on both tasks (repetitions: ask the user, default from `e2e/config.json`).
- [ ] **Step 3:** Compare with the latest OpenCode run (same model): reward rate, contract checks (`show_me_read`, `spec_comment*`, `pr_draft`, `plan_discarded`, `only_own_harness`), `superpowersActive`, tokens, agent time, MCP calls. Write the comparison into the summary for the PR; explain each failing check as model compliance or integration. An integration failure goes back to the owning task before the PR.
- [ ] **Step 4:** If the first real trial's session store exposes cases the Task 0 fixture lacked, refresh the fixture and the reader tests (Task 8 files), commit `test(e2e): Vibe fixture from a real trial (#167)`.

### Task 12: ADR — top-level-only pin for a PyPI harness

- [ ] **Step 1:** With the `adr` skill (new decision), from the design and the code as built: PyPI harnesses are pinned at their own version only (`harnessPyPackages`, `uv tool install <pkg>==<pin>`); their dependencies float; Trivy scans the built image; the inventory's reproducibility note says so. Alternatives: hashed `requirements.txt` lock; E2E-only install.
- [ ] **Step 2:** Update `inventory.json` `reproducibility` to name the exception (then `inventory.mjs sync`/`check`).
- [ ] **Step 3:** Commit `docs(adr): pin PyPI harnesses at their own version only (#167)`.
