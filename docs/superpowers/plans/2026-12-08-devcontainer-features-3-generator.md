# Dev Container Features — PR 3: generator cut-over (init, launchers, upgrade, migration)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `adw init` writes a project-owned `.devcontainer/devcontainer.json` that uses the published Features. `adw.sh`/`adw.ps1` become generated launchers over the pinned devcontainer CLI. `upgrade` moves every compose project to a Dev Container completely, or reports what it could not map and leaves the old files in place. The compose path ends.

**Architecture:** `agent-src/lib/container.mjs` renders the Dev Container files from `@@KEY@@` templates and `agent-src/config/features.json` (derived in PR 1). The launcher logic is one generated, self-contained `.adw/launch.mjs`; `adw.sh`/`adw.ps1` are generated two-line wrappers, rendered by the pipeline whenever `.devcontainer/devcontainer.json` exists. `agent-src/lib/devcontainer-migrate.mjs` classifies the old compose setup semantically: the input is `docker compose config --no-interpolate --format json`, translated into image-mode or compose-mode Dev Container files. `upgrade` runs it after the old-root-layout migration.

**Tech Stack:** Node ≥ 24 builtins only (generator); the host's `docker compose` (migration input only); `@devcontainers/cli` via `npx` (launchers).

**Spec:** `docs/superpowers/specs/2026-12-07-devcontainer-features-design.md` (sections "Generator, launchers", "Migration of compose projects", "Certificates and proxy", "Upgrade path"). Overview, incl. spec deviations 4 and 6: `docs/superpowers/plans/2026-12-08-devcontainer-features-overview.md`.

**Branch:** `feat/143-3-generator` from `feat/143-devcontainer-features` (after PR 1 and the `publishedBase` pin); PR targets `feat/143-devcontainer-features`. Independent of PR 2. **Between this PR and PR 4, `adw e2e` refuses projects** (it still expects compose); that is fine on the integration branch.

## Global Constraints

- Zero runtime dependencies; Node builtins only; LF line endings.
- Rule 1: generated files carry the `DO NOT EDIT` banner (`bannerText()`), are written by `generate` and checked by `check`. `devcontainer.json` is **project-owned**: written once by `init` when missing, never regenerated; `upgrade` only bumps the `ghcr.io/marxxxx/ai-dev-workflow/*` versions and the base digest in it, textually and JSONC-preserving.
- Rule 2: add every new runtime `agent-src/lib/*.mjs` to `package.json` `files` in the same commit; verify with `npm pack --dry-run`.
- Workspace path `/workspace`; `remoteUser: dev`.
- Hardening `runArgs` (`--cap-drop=ALL`, `--cap-add` CHOWN, DAC_OVERRIDE, FOWNER, KILL, SETUID, SETGID, `--security-opt=no-new-privileges`), not with dind.
- Backend CLI Feature: github → `github-cli`, gitea → `tea`, azure-devops → `azure-cli`, file → none.
- Anti-goals: no secret written into any file (`${localEnv:VAR}` references only); nothing the user owns is touched except the pin bump; nothing is lost silently: unknown compose elements are reported, and the old files then stay.
- Obsolete `.adw/.env` keys (`AGENT_IMAGE`, `AGENT_DIND`, `PROJECT_ROOT`, `HOST_UID`, `HOST_GID`) are commented out with a note, never deleted.
- User docs say only what the user needs (README "Updating" note: the switch, and that `upgrade` does it).
- Fixtures carry no customer or project names.

## Review Focus

1. **A second `upgrade` on an already migrated project**: no file changes, no duplicated mounts or masks, exit 0. Test in Task 8 (`upgrade twice: the second run changes nothing`).
2. **A compose bind whose source is outside the project** (`/srv/data:/data`, or a Windows path): never written as a machine-specific absolute path without saying so. It is reported as unknown, and the old files stay. Test in Task 7 (`translate: a bind outside the project root is unknown`).
3. **A project environment value that comes from the host** (`API_KEY: ${API_KEY}`): it must reach the container by reference (`${localEnv:API_KEY}` / compose interpolation), and its value must never appear in a written file. Test in Task 6 (`classify keeps interpolations as references; no host value is read`) and Task 7.
4. **A hand-edited `devcontainer.json` with comments, trailing commas and extra Features**: the pin bump changes only adw's version strings and the base digest, byte-for-byte. Test in Task 5 (`bumpPins leaves every other byte unchanged`).
5. **`.adw/.env` with CRLF line endings, and Windows hosts** (`npx` is a `.cmd` shim): the launcher must parse the file and start the CLI. Test in Task 3 (`parseEnvFile strips CR`, `npxCommand uses a shell on win32`).

---

### Task 1: Dev Container templates and `renderDevcontainerFiles`

**Files:**
- Create: `agent-src/container/devcontainer.json` (JSONC template), `agent-src/container/Dockerfile` (certificates template), `agent-src/lib/jsonc.mjs`, `agent-src/lib/jsonc.test.mjs`
- Modify: `agent-src/lib/constants.mjs`, `agent-src/lib/container.mjs`, `agent-src/lib/container.test.mjs`, `agent-src/container/README.md` (rewritten for the Dev Container: start, log in, ticketing, proxy/certificates, Docker inside, customize; VS Code "Reopen in Container")
- Modify: `package.json` (`files` += `agent-src/lib/jsonc.mjs`)

**Interfaces:**
- `constants.mjs`: `DEVCONTAINER_DIR = '.devcontainer'`, `DEVCONTAINER_FILE = '.devcontainer/devcontainer.json'`, `DEVCONTAINER_DOCKERFILE = '.devcontainer/Dockerfile'`, `DEVCONTAINER_COMPOSE = '.devcontainer/compose.yml'`, `CERTS_DIR = '.devcontainer/certs'`, `LAUNCHERS = { sh: 'adw.sh', ps1: 'adw.ps1', mjs: '.adw/launch.mjs' }`. `COMPOSE_FILES` stays (legacy names, read by the migration).
- `jsonc.mjs`: `parseJsonc(text, label) -> any` (strips `//` and `/* */` comments outside strings and trailing commas, then `JSON.parse`; errors name `label`).
- `container.mjs`:
  - `HARNESSES = ['claude', 'codex', 'opencode']`; `HARNESS_FEATURE = { claude: 'claude-code', codex: 'codex', opencode: 'opencode' }`; `BACKEND_FEATURE = { github: 'github-cli', gitea: 'tea', 'azure-devops': 'azure-cli', file: null }`; `STACK_FEATURE = { node: 'node-stack', dotnet: 'dotnet-stack', generic: null }`.
  - `loadFeaturesConfig() -> { registry, base, devcontainerCli, features }`. It throws `agent-src/config/features.json pins no published base image` when `base` is null.
  - `featureIds({ stack, harnesses, backend, dind }) -> string[]` in this order: `toolstack`, the harness Features in `HARNESSES` order, `superpowers`, `serena`, `playwright`, `context7`, backend, stack, `docker-in-docker`.
  - `nodeModulesTargets(projectRoot) -> string[]`: `/workspace/<rel>/node_modules` for the root and every directory up to depth 5 holding a `package.json` (skipping `node_modules`, `.git`), sorted.
  - `devcontainerConfig({ name, stack, harnesses, backend, dind, certs, masks, features }) -> object`: `name`; `image: features.base` or, with `certs`, `build: { dockerfile: 'Dockerfile', args: { BASE_IMAGE: features.base, HTTP_PROXY: '${localEnv:HTTP_PROXY}', HTTPS_PROXY, NO_PROXY, http_proxy, https_proxy, no_proxy } }`; `features: { '<registry>/<id>:<version>': {} }`; `remoteUser: 'dev'`; `init: true`; `workspaceMount: 'source=${localWorkspaceFolder},target=/workspace,type=bind'`; `workspaceFolder: '/workspace'`; `containerEnv` = `${localEnv:…}` for `CONTEXT7_API_KEY`, `AZURE_TENANT_ID` and the six proxy variables; `runArgs` = hardening + `--shm-size=1g` (dind: only `--shm-size=1g`); `mounts` = one per mask: `source=adw-nm-${devcontainerId}-<slug>,target=<target>,type=volume` (slug as `check-host-artifacts`' `volumeName`, `root` for the project root).
  - `renderDevcontainerFiles({ name, stack, harnesses, backend, dind, certs, giteaLogin, projectDir }) -> Array<{ path, content, mode? }>`: `DEVCONTAINER_FILE` (template header comment + `JSON.stringify(config, null, 2)` body), `DEVCONTAINER_DOCKERFILE` only with `certs`, `README_FILE`. Throws on a leftover `@@KEY@@`.
  - `writeContainerFiles(projectRoot, { env, ...opts }) -> { written, skipped, kept }`: each file only when missing; `.gitignore` ∋ `.adw/.env` and `.devcontainer/certs/`; `.gitattributes` ∋ `adw.sh text eol=lf`; `env` keys into `.adw/.env` as today (`setEnvVar`); with `certs` and a set `AGENT_CA_DIR`, `syncCerts` (Task 2).
  - `DIND_WARNING` (unchanged text, `AGENT_DIND=1` wording replaced by "the docker-in-docker Feature in .devcontainer/devcontainer.json"), `nextSteps({ backend, version })` (steps: `generate`; `./adw.sh claude`; ticketing login; AGENTS.md via `/init`; commit `.devcontainer/`, `.adw/`, `adw.sh`, `adw.ps1` and the generated dirs; VS Code: "Dev Containers: Reopen in Container").
  - Removed: `IMAGES`, `NODE_MOUNT`, `NODE_VOLUME`, `composeSlug`, `renderContainerFiles`, `containerWarnings` and its helpers (`killWarning`, `pullWarning`).
- `Dockerfile` template: spec's lines, plus a normalising `RUN` before `update-ca-certificates`. It splits PEM bundles into one `.crt` per certificate and converts DER (`openssl x509 -inform DER`), as today's entrypoint `install_extra_cas` does, because `update-ca-certificates` only takes single-certificate PEM `.crt` files.

- [ ] **Step 1: Write the failing tests**

```js
const features = { registry: 'ghcr.io/marxxxx/ai-dev-workflow', base: 'ghcr.io/marxxxx/ai-dev-workflow/base@sha256:' + 'a'.repeat(64), devcontainerCli: '0.92.0',
  features: Object.fromEntries(['toolstack', 'claude-code', 'codex', 'opencode', 'superpowers', 'serena', 'playwright', 'context7',
    'github-cli', 'tea', 'azure-cli', 'docker-in-docker', 'node-stack', 'dotnet-stack'].map((id) => [id, '1.0.0'])) };
test('featureIds: toolstack first, chosen harnesses, MCP tools, backend CLI, stack, dind last', () => {
  assert.deepEqual(featureIds({ stack: 'dotnet', harnesses: ['codex'], backend: 'gitea', dind: true }),
    ['toolstack', 'codex', 'superpowers', 'serena', 'playwright', 'context7', 'tea', 'dotnet-stack', 'docker-in-docker']);
});
test('devcontainerConfig: image mode pins the base digest and exact Feature versions', () => {
  const c = devcontainerConfig({ name: 'x', stack: 'generic', harnesses: HARNESSES, backend: 'file', features, masks: [] });
  assert.equal(c.image, features.base);
  assert.ok(c.features['ghcr.io/marxxxx/ai-dev-workflow/toolstack:1.0.0']);
  assert.equal(c.workspaceFolder, '/workspace');
  assert.ok(c.runArgs.includes('--cap-drop=ALL'));
});
test('devcontainerConfig: certificates switch to build mode with BASE_IMAGE and proxy args', () => {});
test('devcontainerConfig: dind drops the hardening runArgs', () => {});
test('devcontainerConfig: no secret value, only ${localEnv:…} references', () => {
  process.env.CONTEXT7_API_KEY = 'secret';
  assert.ok(!JSON.stringify(devcontainerConfig({ ...args })).includes('secret'));
});
test('nodeModulesTargets: root and workspace packages, never inside node_modules', () => {});
test('renderDevcontainerFiles: the rendered devcontainer.json parses as JSONC', () => {
  assert.doesNotThrow(() => parseJsonc(fileOf(renderDevcontainerFiles(args), DEVCONTAINER_FILE).content, 'x'));
});
test('writeContainerFiles never overwrites an existing devcontainer.json', () => {});
test('loadFeaturesConfig refuses a features.json without a base digest', () => {});
test('parseJsonc: comments, trailing commas, // inside strings', () => {});
```

- [ ] **Step 2: Run, expect FAIL** — `node --test agent-src/lib/container.test.mjs agent-src/lib/jsonc.test.mjs`.
- [ ] **Step 3: Implement.** Tests inject `features` (do not depend on the real `features.json` values).
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(container): init writes a Dev Container using the published Features (#143)`

---

### Task 2: Certificates in the build context

**Files:**
- Modify: `agent-src/container/launch.mjs` (created in Task 3; implement `syncCerts` there first if Task 3 is not done, the module is the single home of this function), `agent-src/lib/container.mjs` (imports it), tests in `agent-src/lib/launchers.test.mjs`

**Interfaces:**
- `syncCerts(caDir, destDir) -> { copied: string[], removed: string[] }`: mirrors the files in `caDir` with `.crt`, `.pem`, `.cer` or `.cert` (case-insensitive, top level only) into `destDir`. It copies only changed files and removes files in `destDir` that are gone from `caDir`. A missing or non-absolute `caDir` throws `AGENT_CA_DIR=<v> is not an existing absolute directory`.

- [ ] **Step 1: Write the failing tests**: copies only certificate extensions; second run copies nothing; a removed source file is removed from the destination; a relative `caDir` throws.
- [ ] **Step 2: Run, expect FAIL.**  - [ ] **Step 3: Implement.**  - [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(container): copy company root certificates into the Dev Container build context (#143)`

---

### Task 3: Generated launchers (`.adw/launch.mjs`, `adw.sh`, `adw.ps1`)

**Files:**
- Create: `agent-src/container/launch.mjs` (template, importable module), `agent-src/lib/launchers.mjs`, `agent-src/lib/launchers.test.mjs`
- Rewrite: `agent-src/container/adw.sh`, `agent-src/container/adw.ps1` (two-line wrappers)
- Modify: `agent-src/lib/pipeline.mjs` (`renderAll` adds launcher outputs; `writeAll` applies `mode`), `agent-src/lib/pipeline.test.mjs`, `package.json` (`files` += `agent-src/lib/launchers.mjs`)

**Interfaces:**
- `launch.mjs` template (spec deviation 3). Its only placeholders sit inside string literals, so the template itself is valid JavaScript and importable: `const CLI = '@devcontainers/cli@@@DEVCONTAINER_CLI@@'` becomes `'@devcontainers/cli@0.92.0'`, and `const ADW = '@@PACKAGE_SPEC@@'`. Exports:
  - `parseEnvFile(text) -> Record<string,string>` (rules of today's `adw.sh`: comments, `export `, valid keys, one pair of quotes, `\r` stripped).
  - `loadEnv(root, env) -> env` (`.adw/.env` never overrides a set variable).
  - `syncCerts` (Task 2).
  - `npxCommand(platform) -> { command: 'npx', shell: boolean }` (`shell: true` on `win32`).
  - `upArgs(root, { rebuild }) -> string[]` = `['--yes', CLI, 'up', '--workspace-folder', root, ...(rebuild ? ['--remove-existing-container'] : [])]`.
  - `execArgs(root, argv) -> string[]` = `['--yes', CLI, 'exec', '--workspace-folder', root, ...(argv.length ? argv : ['bash'])]`.
  - `main(argv, { root, env, spawn, platform, log }) -> number`: refuses when `.adw/compose.yml` exists (`Old compose setup found: run npx ${ADW} upgrade`); `syncCerts` when `AGENT_CA_DIR` is set (into `.devcontainer/certs/`); `adw.sh rebuild` → `up` with `rebuild` and exit; otherwise `up` (a no-op on a running, unchanged container: the spec leaves "detect config changed" to the builder; always calling `up` is the decision), then `exec` with `stdio: 'inherit'`; returns the exit status. It runs only when invoked directly (`import.meta.url` check as in `generate.mjs`).
- `adw.sh`: `#!/bin/sh` · banner comment · `exec node "$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)/.adw/launch.mjs" "$@"`. `adw.ps1`: banner comment · `& node (Join-Path $PSScriptRoot '.adw/launch.mjs') @args; exit $LASTEXITCODE`.
- `launchers.mjs`: `renderLaunchers(projectRoot, { features = loadFeaturesConfig() } = {}) -> Array<{ path, content, mode? }>`: empty unless `DEVCONTAINER_FILE` exists; otherwise the three files with the banner in their comment syntax (`// ` for `.mjs`, `# ` for sh/ps1) and `mode: 0o755` for `adw.sh`.
- `pipeline.mjs`: `renderAll` appends `renderLaunchers(projectRoot)` (duplicate-path check as for other outputs); `writeAll` does `chmodSync(abs, out.mode)` when set; `checkAll` compares content only.

- [ ] **Step 1: Write the failing tests** (import the template module directly):

```js
test('parseEnvFile strips CR and one pair of quotes', () => {
  assert.deepEqual(parseEnvFile('A="x"\r\nexport B=y\r\n# c\r\n'), { A: 'x', B: 'y' });
});
test('loadEnv never overrides a set variable, even an empty one', () => {});
test('npxCommand uses a shell on win32', () => { assert.equal(npxCommand('win32').shell, true); assert.equal(npxCommand('linux').shell, false); });
test('main: up then exec with the given command; bash without one', () => {
  const calls = [];
  main(['claude', '--help'], { root, env: {}, spawn: (c, a, o) => { calls.push(a); return { status: 0 }; }, platform: 'linux', log() {} });
  assert.deepEqual(calls.map((a) => a[2]), ['up', 'exec']);
  assert.deepEqual(calls[1].slice(-2), ['claude', '--help']);
});
test('main: rebuild removes the existing container and does not exec', () => {});
test('main: refuses while .adw/compose.yml exists', () => {});
test('main: refreshes .devcontainer/certs from AGENT_CA_DIR before up', () => {});
test('renderLaunchers: nothing without devcontainer.json; banner and 0755 adw.sh with it', () => {});
test('renderLaunchers pins the devcontainer CLI from features.json', () => {});
// pipeline.test.mjs
test('generate writes the launchers and check reports a stale one', () => {});
```

- [ ] **Step 2: Run, expect FAIL.**  - [ ] **Step 3: Implement.**  - [ ] **Step 4: Run, expect PASS**; `node --check` on the rendered `launch.mjs`.
- [ ] **Step 5: Commit** — `feat(container): generated launchers over the pinned devcontainer CLI (#143)`

---

### Task 4: `init` asks for the Dev Container

**Files:**
- Modify: `agent-src/lib/onboard.mjs`, `agent-src/lib/onboard.test.mjs`

**Interfaces:**
- `askContainer(prompter, projectRoot) -> { enabled: false } | { enabled: true, stack, harnesses: string[], dind: boolean, certs: boolean, env: Record<string,string> }`. Order: `Set up the dev container? (Y/n)` (`container.enabled`, scripted default `n`) → stack (`container.stack`, default `detectStack`) → `Harnesses (claude,codex,opencode)` (`container.harnesses`, comma list, default all three; each must be in `HARNESSES`; at least one or the literal `none`, which gives "plain toolstack") → dind (`container.dind`, prints `DIND_WARNING`) → certificates (`container.certs`, then `container.caDir` → `env.AGENT_CA_DIR`).
- `setUpContainer(projectRoot, container, config)` passes `stack, harnesses, dind, certs` to `writeContainerFiles`, prints written/skipped/kept and `nextSteps`; `AGENT_CA_DIR` messages as today, with "section 4" pointing at the new README.
- `DEPENDENCIES` text: unchanged (host-only users still install their own tooling).

- [ ] **Step 1: Write the failing tests**: scripted answers `{ container: { enabled: 'y', stack: 'node', harnesses: 'claude,opencode', dind: 'n', certs: 'n' } }` produce a `devcontainer.json` with exactly `claude-code` and `opencode` among the harness Features and a root `node_modules` mask; `harnesses: 'none'` produces no harness Feature; `harnesses: 'claude,vim'` throws `init: answer "container.harnesses"`; an existing `devcontainer.json` is reported as left untouched.
- [ ] **Step 2: Run, expect FAIL.**  - [ ] **Step 3: Implement.**  - [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(init): Dev Container questions (stack, harnesses, dind, certificates) (#143)`

---

### Task 5: Pin bump in project-owned files

**Files:**
- Create: `agent-src/lib/pins.mjs`, `agent-src/lib/pins.test.mjs`
- Modify: `agent-src/generate.mjs` (`generate`/`check` print `pinWarnings`; `upgrade` applies `bumpProjectPins`), `package.json` (`files` += `agent-src/lib/pins.mjs`)

**Interfaces:**
- `bumpPins(text, features) -> { text, changes: Array<{ from, to }> }`: replaces `ghcr.io/marxxxx/ai-dev-workflow/<id>:<x.y.z>` for every `<id>` in `features.features` (versions only; unknown ids stay) and `ghcr.io/marxxxx/ai-dev-workflow/base@sha256:<64 hex>` with `features.base`. Pure string replacement: no parse, no reformat.
- `PIN_FILES = [DEVCONTAINER_FILE, DEVCONTAINER_COMPOSE, DEVCONTAINER_DOCKERFILE]` plus a project Dockerfile named in `build.dockerfile` of `devcontainer.json` (resolved relative to `.devcontainer/`).
- `bumpProjectPins(projectRoot, { dryRun, features }) -> Array<{ file, changes }>`; `pinWarnings(projectRoot, { features }) -> string[]` (`.devcontainer/devcontainer.json pins older adw Features or base image; run npx @strobl_dev/adw@<v> upgrade`).
- `upgrade` prints `Bumped <file>: <from> → <to>` (or `Would bump …`).

- [ ] **Step 1: Write the failing tests**

```js
test('bumpPins leaves every other byte unchanged', () => {
  const text = '{\r\n  // mine\r\n  "features": {\r\n    "ghcr.io/marxxxx/ai-dev-workflow/codex:1.0.0": { "version": "0.175.0" },\r\n    "ghcr.io/devcontainers/features/node:1": {},\r\n  },\r\n}\r\n';
  const { text: out } = bumpPins(text, { base: B2, features: { codex: '1.0.3' } });
  assert.equal(out, text.replace('codex:1.0.0', 'codex:1.0.3'));
});
test('bumpPins replaces the base digest in build args and compose image lines', () => {});
test('bumpPins ignores ids it does not know', () => {});
test('pinWarnings is empty for a current project', () => {});
```

- [ ] **Step 2: Run, expect FAIL.**  - [ ] **Step 3: Implement.**  - [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(upgrade): bump the adw pins in project-owned Dev Container files (#143)`

---

### Task 6: Migration — semantic classification of the compose setup

**Files:**
- Create: `agent-src/lib/devcontainer-migrate.mjs`, `agent-src/lib/devcontainer-migrate.test.mjs`, fixtures `agent-src/lib/fixtures/compose-sidecars.json` and `agent-src/lib/fixtures/compose-dotnet-dind.json` (synthetic `docker compose config --no-interpolate --format json` output modelled on the spec's two projects; no customer names)
- Modify: `package.json` (`files` += `agent-src/lib/devcontainer-migrate.mjs`; fixtures are test-only, not listed)

**Interfaces:**
- `DEV_SERVICE = 'ai-dev-workflow'`; `STANDARD_ENV = ['PROJECT_ROOT','HOST_UID','HOST_GID','AZURE_TENANT_ID','CONTEXT7_API_KEY','HTTP_PROXY','HTTPS_PROXY','NO_PROXY','http_proxy','https_proxy','no_proxy','DOCKER_HOST','TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE','TESTCONTAINERS_HOST_OVERRIDE']`; `STANDARD_CAPS` = the six capabilities.
- `classify(config, { root, env }) -> Classified`:
  ```
  { name, shape: 'image' | 'compose', stack: 'node'|'dotnet'|'generic', dind: boolean, certs: boolean,
    build: { context, dockerfile, args } | null,          // project Dockerfile, args without BASE_IMAGE
    environment: Record<string,string>,                    // project env, values verbatim (references kept)
    masks: Array<{ target, volume }>, volumes: Array<{ type, source, target, readOnly }>,
    ports: string[], extraHosts: string[], shmSize: string | null, envFiles: string[],
    services: Record<string, object>, topVolumes: Record<string, object>,
    resolved: string[], unknown: string[], notes: string[] }
  ```
  Rules (spec "Semantic, not textual"):
  - *Standard, dropped or translated*: `image` `${AGENT_IMAGE:-marxx/ai-dev-workflow:<variant>}` (→ `stack`; a set `AGENT_IMAGE` in `env` → a note), `working_dir: /workspace`, `init`, `tty`, `stdin_open`, `command: ["bash"]`, `security_opt` = no-new-privileges, `cap_drop: [ALL]`, `cap_add` ⊆ `STANDARD_CAPS`, `shm_size` of 1 GiB, `STANDARD_ENV` keys, the `/workspace` bind, the `agent-home` → `/home/dev` volume, the certificates bind to `/etc/agent-certs`, the dind `docker` service (image `docker:*-dind*`), `network_mode: service:docker`, `depends_on.docker`, the `docker-socket` mount, top-level `agent-home`, `docker-data`, `docker-socket`.
  - *Project-specific, carried*: other environment, volumes with a target below `/workspace/` (→ `masks`), other volumes/binds, `ports` (also those on the dind `docker` service: `resolved` gets "ports move back to the dev container"), `extra_hosts`, a different `shm_size`, `build`, `env_file`, other services and their `depends_on`.
  - *Unknown*: every other key of the dev service; a `build` whose Dockerfile has no `ARG BASE_IMAGE` used in `FROM` (read the file); a dind overlay that differs from the template beyond ports.
  - `shape = 'compose'` iff there is any non-standard service.
  - `config --no-interpolate` already keeps `${VAR}`; `classify` never reads host values.

- [ ] **Step 1: Write the failing tests**

```js
test('classify: sidecars, many masks, ports, extra_hosts, shm_size and own Dockerfile → compose shape', () => {
  const c = classify(load('compose-sidecars.json'), { root: '/p', env: {} });
  assert.equal(c.shape, 'compose');
  assert.deepEqual(Object.keys(c.services).sort(), ['db', 'db-test']);
  assert.equal(c.masks.length, 13);
  assert.deepEqual(c.unknown, []);
});
test('classify: old dotnet template + TZ + certificates + dind → image shape, dind, certs', () => {
  const c = classify(load('compose-dotnet-dind.json'), { root: '/p', env: { AGENT_DIND: '1', AGENT_CA_DIR: '/c', AGENT_IMAGE: 'x' } });
  assert.deepEqual([c.shape, c.stack, c.dind, c.certs], ['image', 'dotnet', true, true]);
  assert.deepEqual(c.environment, { TZ: 'Europe/Vienna' });
  assert.match(c.notes.join('\n'), /AGENT_IMAGE/);
});
test('classify keeps interpolations as references; no host value is read', () => {
  const c = classify(withEnv({ API_KEY: '${API_KEY}' }), { root: '/p', env: { API_KEY: 'host-secret' } });
  assert.equal(c.environment.API_KEY, '${API_KEY}');
  assert.ok(!JSON.stringify(c).includes('host-secret'));
});
test('classify: an unknown dev-service key is reported', () => { /* privileged: true → unknown "services.ai-dev-workflow.privileged" */ });
test('classify: dind ports are resolved, not unknown', () => {});
test('classify: a build without ARG BASE_IMAGE is unknown', () => {});
```

- [ ] **Step 2: Run, expect FAIL.**  - [ ] **Step 3: Implement.**  - [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(upgrade): classify an old compose setup semantically (#143)`

---

### Task 7: Migration — translation into Dev Container files

**Files:**
- Modify: `agent-src/lib/devcontainer-migrate.mjs`, `agent-src/lib/devcontainer-migrate.test.mjs`

**Interfaces:**
- Consumes: `classify`, `devcontainerConfig`, `featureIds`, `nodeModulesTargets` (Task 1), `loadFeaturesConfig`.
- `toLocalEnv(value) -> string`: `${VAR}` → `${localEnv:VAR}`, `${VAR:-x}` → `${localEnv:VAR:x}`, literals unchanged.
- `relativize(p, root, fromDir) -> string | null`: a path at or below `root` → relative to `fromDir` (POSIX separators); otherwise `null`.
- `translate(classified, { root, features, harnesses = HARNESSES, backend, existingMasks }) -> { files: Array<{ path, content }>, unknown: string[], notes: string[] }`:
  - **Image shape**: `devcontainerConfig` with the classified `stack`/`dind`/`certs` and `backend`, then project additions: `containerEnv` += `toLocalEnv` of `environment`; `mounts` += masks as `source=<name>_<volume>,target=<target>,type=volume` (old volume, content kept) + other volumes (named → `source=<name>_<vol>`; binds → `source=${localWorkspaceFolder}/<rel>` via `relativize`, else unknown `bind <source> is outside the project`); `forwardPorts` (container port numbers) from `ports`; `runArgs` += `--add-host=<h>` per `extraHosts`, `--shm-size=<v>` instead of `1g`; `build` (`dockerfile` and `context` relativized to `.devcontainer/`, `args.BASE_IMAGE = features.base`, other args kept); the legacy-home mount `source=<name>_agent-home,target=/var/lib/adw/legacy-home,type=volume,readonly` (deviation 5); `env_file` → unknown in image shape.
  - **Compose shape**: `.devcontainer/compose.yml` (YAML written by a small emitter for this known subset: `name:`, `services:` with string/list/map values, `volumes:`), `name: <old name>`, the project services verbatim (paths relativized to `.devcontainer/`, absolute outside-root binds → unknown), the dev service with `image: <features.base>` or the relativized `build` + `args.BASE_IMAGE`, `volumes: ['..:/workspace:cached', <masks>, <project volumes>, 'agent-home:/var/lib/adw/legacy-home:ro']`, `env_file: [{ path: '../.adw/.env', required: false }]`, project environment verbatim, `ports`, `extra_hosts`, `shm_size`, `depends_on`, `command: sleep infinity`; top-level volumes = project volumes + `agent-home`. `devcontainer.json`: `dockerComposeFile: 'compose.yml'`, `service: 'ai-dev-workflow'`, `runServices` = all services, `workspaceFolder: '/workspace'`, `features`, `remoteUser`, `containerEnv` (the standard `${localEnv:…}` set), `runArgs` not used (hardening goes into the dev service: `cap_drop`, `cap_add`, `security_opt`; not with dind).
  - Missing masks (part 2 of #113): every `nodeModulesTargets(root)` target without an existing mask gets a new one (image: `adw-nm-${devcontainerId}-<slug>`; compose: volume `deps-<slug>`).
  - The certificates Dockerfile when `certs`; a project Dockerfile is never edited (a note says which lines to add when certificates are configured, spec "Certificates and proxy").
- `commentObsoleteEnv(text) -> { text, keys }`: comments out `AGENT_IMAGE`, `AGENT_DIND`, `PROJECT_ROOT`, `HOST_UID`, `HOST_GID` lines as `# <line>  # obsolete: the dev container is defined in .devcontainer/ (adw <version>)`; keeps CRLF if present.
- `composeDocs(root) -> string[]`: tracked `*.md` files (`git ls-files '*.md'`, else a walk skipping `node_modules`/`.git`) matching `compose\.ai-dev\.yml|\.adw/compose|docker compose[^\n]*ai-dev-workflow`.

- [ ] **Step 1: Write the failing tests**

```js
test('translate image shape: TZ, certificates Dockerfile, dind Feature, legacy home mount', () => {
  const { files } = translate(classify(load('compose-dotnet-dind.json'), ctx), opts);
  const dc = parseJsonc(fileOf(files, DEVCONTAINER_FILE).content);
  assert.equal(dc.containerEnv.TZ, 'Europe/Vienna');
  assert.equal(dc.build.args.BASE_IMAGE, features.base);
  assert.ok(Object.keys(dc.features).some((k) => k.includes('/docker-in-docker:')));
  assert.ok(dc.mounts.includes('source=fixture-ai_agent-home,target=/var/lib/adw/legacy-home,type=volume,readonly'));
});
test('translate compose shape keeps the compose name, sidecars, depends_on and the old mask volumes', () => {
  const { files } = translate(classify(load('compose-sidecars.json'), ctx), opts);
  const yml = fileOf(files, DEVCONTAINER_COMPOSE).content;
  assert.match(yml, /^name: fixture-ai$/m);
  assert.match(yml, /deps-apps-web:\/workspace\/apps\/web\/node_modules/);
  assert.match(yml, /path: \.\.\/\.adw\/\.env/);
});
test('translate: a bind outside the project root is unknown', () => {});
test('translate: host-environment references become ${localEnv:…}', () => {});
test('translate adds masks for node_modules directories that had none', () => {});
test('commentObsoleteEnv comments exactly the obsolete keys and keeps CRLF', () => {});
test('composeDocs lists docs naming the compose setup', () => {});
```

- [ ] **Step 2: Run, expect FAIL.**  - [ ] **Step 3: Implement.**  - [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(upgrade): translate compose setups into Dev Container files (#143)`

---

### Task 8: Migration runner and `upgrade` wiring; refuse the compose layout elsewhere

**Files:**
- Modify: `agent-src/lib/devcontainer-migrate.mjs` (+ runner), `agent-src/lib/layout.mjs`, `agent-src/lib/layout.test.mjs`, `agent-src/generate.mjs`, `agent-src/generate.test.mjs`, `agent-src/cli.test.mjs`, `agent-src/test-helpers.mjs` (fake `docker` for `ADW_DOCKER`)

**Interfaces:**
- `composeFilesFor(root, env) -> string[]`: `.adw/compose.yml`, plus `compose.certs.yml` with `AGENT_CA_DIR`, plus `compose.dind.yml` (and `compose.dind-certs.yml` with `AGENT_CA_DIR`) with `AGENT_DIND=1`. This is the stack the old launcher used.
- `readComposeConfig(root, env, { run }) -> object`: `${ADW_DOCKER || 'docker'} compose --project-directory <root> -f … config --no-interpolate --format json`. A failure throws `docker compose could not read the old setup: <stderr tail>`.
- `migrateCompose(root, { dryRun, run, log, features }) -> { status: 'none'|'migrated'|'partial'|'conflict', written, deleted, unknown, notes, docs }`:
  1. `none` without `.adw/compose.yml`.
  2. `conflict` when `.devcontainer/devcontainer.json` already exists: "finish the remaining items, then delete .adw/compose*.yml". Nothing is written.
  3. classify + translate. With `dryRun`, print the planned files and the classification (`standard` / `carried` / `unknown`) and stop.
  4. Write the new files, `commentObsoleteEnv`, copy certificates (`syncCerts`) when `AGENT_CA_DIR` is set; replace `.adw/README.md` when it still contains `.adw/compose.yml` (the old template); otherwise note it.
  5. With no unknowns: delete `.adw/compose*.yml` and the old project-owned launchers (`adw.sh`/`adw.ps1` whose second line starts with `# Project-owned; written once by adw init`) → `migrated`. Otherwise keep every old file → `partial`.
- `layout.mjs`: `LEGACY_REWRITES` keeps `AI-DEV.md → .adw/README.md` (rendered with `renderDevcontainerFiles`' README); `ai-dev.sh`/`ai-dev.ps1` are deleted instead (the launchers are generated now); `assertCurrentLayout` also throws `Old compose setup found (.adw/compose.yml). Run adw's \`upgrade\` command to move it to a Dev Container.` (so `generate`, `check`, `init` and later `adw e2e` refuse it).
- `generate.mjs` `upgrade()`: `migrateLayout` → `migrateCompose` → on `partial`/`conflict` print the task list (unknowns, notes, docs to update) and return 1 without rendering. Otherwise `bumpProjectPins` → render → obsolete cleanup → `writeAll` (writes the launchers) → skills → `pinWarnings` (empty by now) → print notes and `composeDocs` (listed, never edited) → 0.

- [ ] **Step 1: Write the failing tests** (fake docker prints a fixture JSON):

```js
test('upgrade migrates an image-shape compose project and deletes the old files', () => {});
test('upgrade --dry-run writes nothing and prints the classification', () => {});
test('upgrade with an unknown element writes the new files, keeps the old ones and exits 1 with a task list', () => {});
test('upgrade twice: the second run changes nothing', () => {
  runUpgrade(root); const before = snapshot(root); assert.equal(runUpgrade(root).status, 0); assert.deepEqual(snapshot(root), before);
});
test('generate refuses a project that still has .adw/compose.yml', () => {});
test('the old root layout chain: ai-dev.sh + compose.ai-dev.yml → .adw → Dev Container in one upgrade', () => {});
test('the generated adw.sh replaces the old project-owned one after a migration', () => {});
```

- [ ] **Step 2: Run, expect FAIL.**  - [ ] **Step 3: Implement.**  - [ ] **Step 4: Run, expect PASS** (`npm test`).
- [ ] **Step 5: Commit** — `feat(upgrade): migrate compose projects to a Dev Container in one upgrade (#143)`

---

### Task 9: Remove the compose path; smoke test on the generator's output

**Files:**
- Delete: `agent-src/container/compose.yml`, `compose.certs.yml`, `compose.dind.yml`, `compose.dind-certs.yml`; the repo's own dogfooding copies `.adw/compose*.yml` move to a migrated `.devcontainer/` by running `node agent-src/generate.mjs upgrade --root .` on this repo (it has `.adw/project.json`; review the result like any migration)
- Modify: `docker/tools/inventory.mjs` (drop `DIND_OVERLAY`, `dindImage` in `resolveUpdates`/`inventoryNames`), `docker/tools/inventory.json` (drop `dindImage`), `docker/tests/inventory.test.mjs`
- Modify: `docker/devcontainer-fixture.mjs` (+ `localizeFeatures(config, { featuresDir, baseImage }) -> config`: rewrites `ghcr.io/marxxxx/ai-dev-workflow/<id>:<v>` keys to `./features/<id>` copies and `image`/`build.args.BASE_IMAGE` to the local base), `docker/tests/devcontainer-smoke.mjs` (fixture = `renderDevcontainerFiles` for a `generic` + `azure-devops` project, localized), `docker/tests/devcontainer-fixture.test.mjs`
- Modify: `package.json` `files` (verify: `agent-src/container` still listed as a dir, which now holds `devcontainer.json`, `Dockerfile`, `launch.mjs`, `adw.sh`, `adw.ps1`, `README.md`, `ticketing/`)

**Interfaces:**
- `localizeFeatures` keeps the Feature options and order; unknown registries stay.

- [ ] **Step 1: Write the failing test**: `localizeFeatures` turns `ghcr.io/marxxxx/ai-dev-workflow/toolstack:1.0.0` into `./features/toolstack` and the base into `ai-dev-workflow-base:latest`.
- [ ] **Step 2: Run, expect FAIL.**  - [ ] **Step 3: Implement + delete.**
- [ ] **Step 4: Run** `npm test`, `node --test docker/tests/*.test.mjs`, `node docker/tools/inventory.mjs check`, `npm pack --dry-run` (lists `launchers.mjs`, `pins.mjs`, `jsonc.mjs`, `devcontainer-migrate.mjs`, `features.json`, no `compose*.yml`), and `node docker/tests/devcontainer-smoke.mjs` (needs PR 2's images; on the integration branch after both are merged).
- [ ] **Step 5: Commit** — `refactor(container): the compose path retires (#143)`

---

### Task 10: Documentation for PR 3

**Files:**
- Modify: `README.md` (setup now writes `.devcontainer/`; three composition examples: Claude Code only, all three harnesses, plain toolstack, each as a `devcontainer.json` `features` block; "Updating" note "Upgrading to v0.45: the container moves from Docker Compose to a Dev Container; `upgrade` does it, including logins, and lists anything it could not move. Claude Code now loads the project's `.mcp.json` natively, with its usual approval prompt"), `agent-src/README.md` (output map: launchers are generated; `devcontainer.json` project-owned), `AGENTS.md` (Rule 1 list gains `adw.sh`, `adw.ps1`, `.adw/launch.mjs`; architecture bullets for `container.mjs`, `launchers.mjs`, `pins.mjs`, `devcontainer-migrate.mjs`; `layout.mjs` bullet without compose; remove "Every `docker compose` call passes `--project-directory`"), `agent-src/container/README.md` (done in Task 1; re-read against the final launcher behaviour).

- [ ] **Step 1: Write the docs.**  - [ ] **Step 2: Check** `grep -rn "compose.yml\|AGENT_IMAGE\|AGENT_DIND\|marxx/ai-dev-workflow:" README.md AGENTS.md agent-src/README.md agent-src/container` shows only the migration note.
- [ ] **Step 3: Commit** — `docs: Dev Container setup and the v0.45 upgrade note (#143)`
