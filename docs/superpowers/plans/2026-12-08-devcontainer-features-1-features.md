# Dev Container Features — PR 1: Features, base image, adw-configure, pins, Feature CI

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish the toolstack as a Dev Container Feature collection plus an own base image on GHCR, with native MCP/plugin registration (`adw-configure`). Every pin is still derived from `docker/tools/inventory.json`. Nothing changes for consumers yet.

**Architecture:** One Feature per unit under `features/src/<id>/` (`devcontainer-feature.json`, `install.sh`, `README.md`, derived `pins.env` and, for npm Features, `package.json` + lockfile). MCP/plugin Features drop markers into `/usr/local/share/adw/features.d/`. The `toolstack` Feature's `postStartCommand` `adw-configure` reconciles those markers with each installed harness through the harness CLIs. `inventory.mjs` derives the Feature files, the per-Feature versions (`features/versions.json`) and `agent-src/config/features.json`. The old Dockerfile stays buildable and derived until PR 2.

**Tech Stack:** Bash (`install.sh`, entrypoint), Node ≥ 24 builtins + smol-toml/jsonc-parser (in-container `adw-configure`), `@devcontainers/cli` (pinned), `devcontainers/action`, GitHub Actions, GHCR.

**Spec:** `docs/superpowers/specs/2026-12-07-devcontainer-features-design.md`. Overview and integration-branch rules: `docs/superpowers/plans/2026-12-08-devcontainer-features-overview.md`.

**Branch:** `feat/143-1-features` from `feat/143-devcontainer-features`; PR targets `feat/143-devcontainer-features`.

## Global Constraints

- Zero runtime dependencies for the generator; the devcontainer CLI is a pinned external tool (`@devcontainers/cli`, pin in `inventory.json`).
- `docker/tools/inventory.json` is the single source of pins; derived files change only through `node docker/tools/inventory.mjs sync`.
- Stable in-container paths: `/opt/agent-tools/harness/<name>`, `/opt/agent-tools/node_modules/.bin`, `/opt/superpowers`, `/opt/uv/bin/serena`, `/opt/ms-playwright`.
- Feature registry `ghcr.io/marxxxx/ai-dev-workflow/<id>`; base image `ghcr.io/marxxxx/ai-dev-workflow/base`; no Feature may be named `base`.
- Harness and MCP Features use `installsAfter`, never `dependsOn`, on `toolstack`; installed without `toolstack` they warn.
- `install.sh`: `set -euo pipefail`; checks the Debian family and Node ≥ 24 where needed; uses `_REMOTE_USER` / `_REMOTE_USER_HOME`; honours proxy and CA environment.
- Each npm Feature installs into its own prefix `/opt/agent-tools/<feature>/` (harnesses: `/opt/agent-tools/harness/<name>/`) and links its binaries into `/opt/agent-tools/node_modules/.bin`.
- State volume `adw-state-${devcontainerId}` → `/var/lib/adw/state`; `managed.json` at `/var/lib/adw/state/managed.json`.
- No secret ever lands in a config file: registered servers reference environment variables by name or placeholder.
- The registration touches only entries adw added; it writes only on a difference.
- Harness CLIs never update themselves: the version comes from the pin or the Feature's `version` option, and every updater is off.
- Everything published is scanned (Trivy) and attested; every workflow `uses:` is pinned to a commit SHA (zizmor).
- LF line endings; `install.sh` and scripts executable (`.gitattributes` `features/** text eol=lf`).

## Review Focus

1. **A user-defined MCP server with the same name as a managed one** (e.g. the user added `playwright` themselves): adw must leave it alone and warn, never remove or replace it. Test in Task 5 (`planMcp: a same-named entry adw does not manage is left alone with a warning`).
2. **A harness config file that is broken or missing** (`~/.claude.json` invalid JSON, no `~/.codex/config.toml`): missing means empty; invalid fails that harness with the file named, the other harnesses are still reconciled, and the container still starts. Test in Task 5 (`configure: an invalid ~/.claude.json fails claude only and names the file`).
3. **A fresh state volume after "Rebuild Container" on a Linux host with uid ≠ 1000** (`updateRemoteUserUID`): the state tree must end up owned by the remote user. Test in Task 4 (Feature test `state-owner-repair`).
4. **A dropped Feature** (project removes `playwright` from `devcontainer.json`): its servers disappear from all three harnesses on the next start, and nothing else does. Test in Task 5 (`planMcp: a managed server whose marker is gone is removed`).
5. **Proxy/CA environment at Feature install time** (corporate proxy, `HTTPS_PROXY` set, CA baked by the project Dockerfile): every download step (`npm ci`, `curl`, `uv`, `git fetch`, apt) must use it. Test in Task 13 (scenario `proxy-env`: `install.sh` of every Feature runs with an unreachable `HTTPS_PROXY`, then each one must fail at a download step whose error names the proxy. A step that quietly ignores the proxy would succeed instead.)

---

## File structure

```
docker/base/Dockerfile                         new: the base image
docker/build.mjs                               + base build/publish plans
docker/tools/inventory.mjs                     + Feature groups, pins.env, versions.json, features.json, publishedBase
docker/tools/ghcr.mjs                          new: GHCR tags/digests; check-published CLI
docker/tools/build/package.json + lock         new: @devcontainers/cli pin (derived)
features/versions.json                         derived: { <id>: { version, hash } }
features/src/<id>/devcontainer-feature.json    hand-written, `version` derived
features/src/<id>/install.sh, README.md        hand-written
features/src/<id>/pins.env                     derived
features/src/<id>/package.json + lock          derived (npm Features)
features/src/toolstack/entrypoint.sh           root entrypoint
features/src/toolstack/bin/adw-configure       node CLI → lib/configure.mjs
features/src/toolstack/lib/configure.mjs       reconcile (pure planner + executor)
features/src/toolstack/lib/harness-config.mjs  read/write of the three harness config formats
features/src/toolstack/lib/workspace-mounts.mjs, check-host-artifacts.mjs   moved copies (docker/ originals stay until PR 2)
features/src/toolstack/lib/*.test.mjs          unit tests
features/test/<id>/test.sh, scenarios.json     Feature tests
features/test/_global/scenarios.json + *.sh    composition scenarios
agent-src/config/features.json                 derived: refs for the generator
.github/workflows/features.yml                 new
.github/workflows/release.yml                  + published-pins gate
```

`npm test` gains `features/src/toolstack/lib/*.test.mjs` and `docker/tools/*.test.mjs` stays in `docker/tests/`. The toolstack unit tests need smol-toml and jsonc-parser: run them with `npm ci --prefix features/src/toolstack --ignore-scripts` first (CI step in Task 14). Do **not** add them to the root `npm test`, which must run without installs; add a `test:features` script instead.

---

### Task 1: Base image

**Files:**
- Create: `docker/base/Dockerfile`
- Modify: `docker/build.mjs` (add `BASE` and `basePlan`, `basePublishPlan`)
- Modify: `docker/tools/inventory.mjs` (derive `docker/base/Dockerfile` `FROM` + `ARG CORE_REFRESH`)
- Test: `docker/tests/build.test.mjs`, `docker/tests/inventory.test.mjs`

**Interfaces:**
- Produces: `BASE = { image: 'ai-dev-workflow-base', dockerfile: 'base/Dockerfile' }`; `basePlan({ tag, revision, noCache }) -> string[]` (docker args, `--load`, tags `ai-dev-workflow-base:<tag>` and `:latest`); `basePublishPlan({ tag, revision, repository }) -> string[]` (`--push`, tags `<repository>:<tag>` and `:latest`). CLI: `node docker/build.mjs base [--tag t] [--no-cache]`, `node docker/build.mjs push-base --repository ghcr.io/marxxxx/ai-dev-workflow/base [--tag t] [--digests-file f]` (reuses `sameImage`, `assertPublished`, `pushedDigest`).

- [ ] **Step 1: Write the failing tests**

```js
test('basePlan builds docker/base/Dockerfile with the date tag and latest', () => {
  const args = basePlan({ tag: '2026.12.08', revision: 'abc' });
  assert.deepEqual(args.slice(0, 4), ['buildx', 'build', '-f', path.join(DOCKER_DIR, 'base', 'Dockerfile')]);
  assert.ok(args.includes('ai-dev-workflow-base:2026.12.08') && args.includes('ai-dev-workflow-base:latest'));
  assert.ok(args.includes('--load'));
});
test('basePublishPlan pushes to the GHCR repository', () => {
  const args = basePublishPlan({ tag: '2026.12.08', revision: 'abc', repository: 'ghcr.io/marxxxx/ai-dev-workflow/base' });
  assert.ok(args.includes('--push') && args.includes('ghcr.io/marxxxx/ai-dev-workflow/base:2026.12.08'));
});
test('assertRepository accepts a GHCR path with three components', () => {
  assert.doesNotThrow(() => assertRepository('ghcr.io/marxxxx/ai-dev-workflow/base'));
});
// inventory.test.mjs
test('renderDerivedFiles pins the base Dockerfile FROM and CORE_REFRESH', () => {
  const out = renderDerivedFiles(inventory, current);
  assert.match(out['base/Dockerfile'], new RegExp(`^FROM ${escape(inventory.baseImage.reference)}$`, 'm'));
  assert.match(out['base/Dockerfile'], new RegExp(`^ARG CORE_REFRESH=${inventory.coreRefresh.date}$`, 'm'));
});
```

- [ ] **Step 2: Run them, expect FAIL** — `node --test docker/tests/build.test.mjs docker/tests/inventory.test.mjs` (`basePlan` not exported; `base/Dockerfile` missing).

- [ ] **Step 3: Implement**
  - `docker/base/Dockerfile`: `FROM node:24-bookworm-slim@sha256:…` (no stage name), `ENV DEBIAN_FRONTEND=noninteractive`, `ARG CORE_REFRESH=…`, one `RUN` doing `apt-get update && apt-get upgrade -y --no-install-recommends && apt-get install -y --no-install-recommends ca-certificates curl git gnupg gosu libsecret-1-0 openssl python3 ripgrep xz-utils && rm -rf /var/lib/apt/lists/*`, then `userdel node; groupadd --gid 1000 dev; useradd --uid 1000 --gid 1000 --create-home --home-dir /home/dev --shell /bin/bash dev`. No `ENTRYPOINT`/`CMD` override, no `HEALTHCHECK`/`SHELL`/`ONBUILD` (the `sameImage` rule in `build.test.mjs` applies here too).
  - `REPOSITORY` in `build.mjs` already allows `<host>/<path>`? It does not: extend it so a host with a dot and no port (`ghcr.io/...`) is accepted.
  - `inventory.mjs`: add `'base/Dockerfile'` to `DOCKERFILE_ARGS` (`CORE_REFRESH` only) and to `DERIVED_FILES`; the `FROM` replacement for this file matches `^FROM \S+$`.

- [ ] **Step 4: Run the tests, expect PASS**; then `node docker/build.mjs base` builds locally and `docker run --rm ai-dev-workflow-base:latest id dev` prints `uid=1000(dev)`.

- [ ] **Step 5: Commit** — `feat(docker): own base image for the Dev Container Features (#143)`

---

### Task 2: Inventory — Feature npm groups, pins.env, new pins

**Files:**
- Modify: `docker/tools/inventory.json`, `docker/tools/inventory.mjs`
- Create (initial stubs, then derived): `features/src/<id>/package.json` for every npm Feature, `features/src/<id>/pins.env` for every Feature with pins, `docker/tools/build/package.json`
- Test: `docker/tests/inventory.test.mjs`

**Interfaces:**
- Produces in `inventory.mjs`:
  - `FEATURES_DIR` (`<repo>/features`), `FEATURE_IDS = ['toolstack','claude-code','codex','opencode','superpowers','serena','playwright','context7','github-cli','tea','azure-cli','docker-in-docker','node-stack','dotnet-stack']`.
  - `FEATURE_NPM = { toolstack: ['ccusage','jsonc-parser','smol-toml'], playwright: ['@playwright/mcp','playwright'], context7: ['@upstash/context7-mcp'], 'azure-cli': ['@azure-devops/mcp'], serena: ['typescript-language-server','typescript-serena'], 'node-stack': ['pnpm','typescript','typescript-language-server','yarn'] }` (names from `npmPackages`); harness Features take their one package from `harnessNpmPackages` (`claude-code` → `@anthropic-ai/claude-code`, `codex` → `@openai/codex`, `opencode` → `@opencode/cli`).
  - `FEATURE_PINS: Record<id, Record<KEY, inventory => string>>`: `superpowers: { SUPERPOWERS_REVISION }`, `serena: { UV_VERSION, SERENA_REVISION }`, `tea: { TEA_VERSION }`, `'azure-cli': { AZURE_CLI_VERSION, AZURE_DEVOPS_EXTENSION_VERSION }`, `'docker-in-docker': { DOCKER_CE_VERSION, CONTAINERD_VERSION, DOCKER_CLI_VERSION, DOCKER_BUILDX_VERSION, DOCKER_COMPOSE_VERSION }`, `'dotnet-stack': { DOTNET_SDK_VERSION, DOTNET_EF_VERSION }`, each harness: `{ PACKAGE, VERSION }`.
  - `renderPinsEnv(id, inventory) -> string`: header `# Derived from docker/tools/inventory.json: edit that, then run node docker/tools/inventory.mjs sync.`, then `KEY=value` lines sorted by key.
  - NPM groups `feature-<id>` (manifest `../features/src/<id>/package.json`) and `build` (`tools/build/package.json`, packages `inventory.buildNpmPackages`).
  - `inventory.json` additions: `"buildNpmPackages": { "@devcontainers/cli": "0.92.0" }`, `systemTools.dockerCeDebianPackage` and `systemTools.containerdDebianPackage` (current docker.com bookworm versions), `"publishedBase": { "repository": "ghcr.io/marxxxx/ai-dev-workflow/base", "digest": null }`.
  - `resolveUpdates`: `DOCKER_DEBIAN_PACKAGES` gains `dockerCeDebianPackage: 'docker-ce'` and `containerdDebianPackage: 'containerd.io'`; new source `sources.ghcrImageDigest(repository, tag)`, used for `publishedBase` (tag `latest`; a missing package resolves to no change); `buildNpmPackages` resolves like the npm groups. `pinGroup`: `publishedBase` and `buildNpmPackages` → `core`.
  - `collectAdvisories` audits every non-harness Feature lockfile (not only `tools/package-lock.json`).
  - `inventoryNames` includes `publishedBase` and the new pins.

- [ ] **Step 1: Write the failing tests**

```js
test('every npmPackages entry belongs to at least one Feature', () => {
  const assigned = new Set(Object.values(FEATURE_NPM).flat());
  assert.deepEqual(Object.keys(inventory.npmPackages).filter(n => !assigned.has(n)), []);
});
test('renderDerivedFiles writes each Feature package.json with exactly its packages', () => {
  const out = renderDerivedFiles(inventory, current);
  assert.deepEqual(JSON.parse(out['../features/src/playwright/package.json']).dependencies,
    { '@playwright/mcp': inventory.npmPackages['@playwright/mcp'], playwright: inventory.npmPackages.playwright });
  assert.deepEqual(JSON.parse(out['../features/src/claude-code/package.json']).dependencies,
    { '@anthropic-ai/claude-code': inventory.harnessNpmPackages['@anthropic-ai/claude-code'] });
});
test('renderPinsEnv renders sorted KEY=value lines under the derived header', () => {
  assert.equal(renderPinsEnv('tea', inventory), `# Derived from docker/tools/inventory.json: edit that, then run node docker/tools/inventory.mjs sync.\nTEA_VERSION=${inventory.systemTools.tea}\n`);
});
test('resolveUpdates proposes the published base digest from GHCR', async () => {
  const sources = fakeSources({ ghcrImageDigest: async () => 'sha256:' + 'b'.repeat(64) });
  const changes = await resolveUpdates(inventory, sources);
  assert.deepEqual(changes.find(c => c.name === 'publishedBase').to.digest, 'sha256:' + 'b'.repeat(64));
});
test('resolveUpdates leaves publishedBase alone while the package does not exist', async () => {
  const sources = fakeSources({ ghcrImageDigest: async () => null });
  assert.equal((await resolveUpdates(inventory, sources)).find(c => c.name === 'publishedBase'), undefined);
});
test('findDrift reports a Feature lockfile whose root dependencies differ', () => { /* fixture dir with a stale features/src/context7/package-lock.json */ });
```

`fakeSources` extends the existing fake in `inventory.test.mjs`; the drift fixture dir gets a `features/src/…` tree next to `docker/`.

- [ ] **Step 2: Run, expect FAIL** — `node --test docker/tests/inventory.test.mjs`.
- [ ] **Step 3: Implement** the interfaces above. `ghcrImageDigest`: `GET https://ghcr.io/token?scope=repository:<path>:pull&service=ghcr.io` → `HEAD https://ghcr.io/v2/<path>/manifests/<tag>` with `Accept: application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.list.v2+json`; return `docker-content-digest` or `null` on 401/404 (put the token/HEAD code in `docker/tools/ghcr.mjs`, Task 14 extends it; create the file here with `ghcrToken` and `manifestDigest`).
- [ ] **Step 4: Run, expect PASS**. Then `node docker/tools/inventory.mjs sync` (generates every new lockfile with the base image's npm) and `node docker/tools/inventory.mjs check` → `Tool pins are in sync`. Verify while building: the `containerd.io` version string in the docker.com `Packages` index has the `~debian.12~bookworm` suffix the other docker pins use. If it has not, give `latestDebianVersion` the suffix it does have.
- [ ] **Step 5: Commit** — `feat(docker): derive per-Feature npm groups and pins from the inventory (#143)`

---

### Task 3: Inventory — Feature versions, content hash, features.json

**Files:**
- Modify: `docker/tools/inventory.mjs`
- Create (derived): `features/versions.json`, `agent-src/config/features.json`
- Modify: `package.json` (`files` += `agent-src/config/features.json`)
- Test: `docker/tests/inventory.test.mjs`

**Interfaces:**
- Produces:
  - `featureHash(featureDir) -> 'sha256:<hex>'`: over every file below the dir (sorted POSIX relative paths, `path\0content\0` per file), with the `version` value of `devcontainer-feature.json` replaced by `"0.0.0"` before hashing.
  - `bumpPatch('1.2.3') -> '1.2.4'`.
  - `syncFeatureVersions(featuresDir) -> string[]` (changed ids): for each id, if `featureHash` ≠ `versions.json[id].hash` → set hash and bump the patch version (a new id starts at `1.0.0`), then write the version into `devcontainer-feature.json` (only the `"version": "…"` value, text-preserving).
  - `featureVersionDrift(featuresDir) -> string[]`: hash mismatch (`features/versions.json: <id> content changed; run sync`) and `devcontainer-feature.json` version ≠ `versions.json` version.
  - `renderFeaturesConfig(inventory, versions) -> string` (JSON): `{ "$comment": "Derived from docker/tools/inventory.json and features/versions.json: …", "registry": "ghcr.io/marxxxx/ai-dev-workflow", "base": "<repository>@<digest>" | null, "devcontainerCli": "<pin>", "features": { "<id>": "<version>", … } }`.
  - `findDrift` includes both; `sync` runs `syncFeatureVersions` **after** rendering the derived Feature files (`pins.env`, `package.json`, lockfiles are part of the hash).
- Rule for a deliberate minor/major bump: run `sync`, then edit the version in `versions.json` and run `sync` again (the hash is current, so only the version is copied into `devcontainer-feature.json`). Document this in `docker/README.md` (Task 15).

- [ ] **Step 1: Write the failing tests**

```js
test('featureHash ignores the version value of devcontainer-feature.json', () => {
  const dir = fixtureFeature({ version: '1.0.0' });
  const before = featureHash(dir);
  setVersion(dir, '1.0.7');
  assert.equal(featureHash(dir), before);
});
test('featureHash changes when install.sh changes', () => { /* edit install.sh, expect a different hash */ });
test('syncFeatureVersions bumps the patch version once per content change and writes it into devcontainer-feature.json', () => {
  const root = fixtureFeatures({ tea: { version: '1.0.0', hash: 'sha256:old' } });
  assert.deepEqual(syncFeatureVersions(root), ['tea']);
  assert.equal(readVersions(root).tea.version, '1.0.1');
  assert.match(read(root, 'src/tea/devcontainer-feature.json'), /"version": "1\.0\.1"/);
  assert.deepEqual(syncFeatureVersions(root), []);
});
test('a new Feature starts at 1.0.0', () => { /* no versions.json entry */ });
test('featureVersionDrift reports a changed hash and a version mismatch', () => { /* both cases */ });
test('renderFeaturesConfig: base null until publishedBase.digest is pinned', () => {
  assert.equal(JSON.parse(renderFeaturesConfig({ ...inventory, publishedBase: { repository: 'ghcr.io/x/base', digest: null } }, versions)).base, null);
});
test('no Feature is named base', () => { assert.ok(!FEATURE_IDS.includes('base')); });
```

- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Keep `syncFeatureVersions` and `featureVersionDrift` free of network and git.
- [ ] **Step 4: Run, expect PASS**; `npm pack --dry-run | grep features.json` lists it.
- [ ] **Step 5: Commit** — `feat(docker): per-Feature semver from content hashes; features.json for the generator (#143)`

---

### Task 4: `toolstack` Feature — install, state volume, root entrypoint

**Files:**
- Create: `features/src/toolstack/{devcontainer-feature.json,install.sh,entrypoint.sh,README.md}`, `features/src/toolstack/lib/{workspace-mounts.mjs,check-host-artifacts.mjs}` (copied from `docker/`, which keeps its originals until PR 2), `features/src/toolstack/lib/workspace-mounts.test.mjs`, `lib/check-host-artifacts.test.mjs` (moved copies of the docker tests)
- Create: `features/test/toolstack/{test.sh,scenarios.json,state-owner-repair.sh,nested-mask-owner.sh}`
- Modify: `.gitattributes` (`features/** text eol=lf`)

**Interfaces:**
- Produces (contract for every other Feature and for `adw-configure`):
  - `devcontainer-feature.json`: `id: toolstack`, `containerEnv: { "PATH": "/usr/local/share/adw/bin:/opt/agent-tools/node_modules/.bin:${PATH}", "ADW_STATE": "/var/lib/adw/state" }`, `mounts: [{ "source": "adw-state-${devcontainerId}", "target": "/var/lib/adw/state", "type": "volume" }]`, `entrypoint: "/usr/local/share/adw/entrypoint.sh"`, `postStartCommand: "adw-configure"`.
  - Every Feature with a `pins.env` copies it to `/usr/local/share/adw/pins/<id>.env` (tests read the expected versions from there).
  - Files at install: `/usr/local/share/adw/remote-user` (the `_REMOTE_USER` name), `/usr/local/share/adw/owned-mounts` (empty; Features append mount targets the entrypoint must keep owned by the remote user), `/usr/local/share/adw/features.d/` (empty, world-readable), `/usr/local/share/adw/startup.d/` (hooks, executed in name order by `adw-configure`), `/usr/local/share/adw/harness/` (harness info files, Task 7), `/usr/local/share/adw/bin/adw-configure` (+ `lib/`), `/opt/agent-tools/toolstack/` (`npm ci` of the Feature lockfile; `ccusage` chmod as in today's Dockerfile), `/opt/agent-tools/node_modules/.bin/` (created; `ccusage` linked).
  - State layout created owned by the remote user: `/var/lib/adw/state/home/{.claude,.codex,.config/opencode,.local/share/opencode,.azure,.config/gh,.config/tea}` (dirs) and the symlinks `$_REMOTE_USER_HOME/<each>` → `/var/lib/adw/state/home/<each>`; `$_REMOTE_USER_HOME/.claude.json` → `/var/lib/adw/state/home/.claude.json` (a dangling link is fine; the CLIs create the file through it).
  - `entrypoint.sh` (root, no arguments, never fatal for advisory parts): (1) chown the state tree and each path in `owned-mounts` to the remote user's uid:gid when its root has foreign ownership (`find -xdev -ignore_readdir_race`, as `own_tree` today); (2) for each nested mount under `${ADW_WORKSPACE:-/workspace}` (`node lib/workspace-mounts.mjs`) with foreign owner, own it the same way; (3) `exec "$@"` when arguments are given.

- [ ] **Step 1: Write the failing Feature tests** (`features/test/toolstack/test.sh`, uses `dev-container-features-test-lib`):

```bash
check "adw-configure on PATH" command -v adw-configure
check "state dirs owned by the remote user" bash -c '[ "$(stat -c %U /var/lib/adw/state/home/.claude)" = "$(cat /usr/local/share/adw/remote-user)" ]'
check ".claude is a symlink into state" bash -c '[ "$(readlink ~/.claude)" = /var/lib/adw/state/home/.claude ]'
check "ccusage runs" ccusage --version
check "features.d exists" test -d /usr/local/share/adw/features.d
```

Scenarios (`scenarios.json`), image `ai-dev-workflow-base:test` for all (built in CI by `node docker/build.mjs base --tag test`):
- `state-owner-repair`: `toolstack` with `"remoteUser": "root"`. The test runs as root: `chown -R 12345:12345 /var/lib/adw/state`, runs `/usr/local/share/adw/entrypoint.sh`, then asserts the owner is `dev` (the name in `/usr/local/share/adw/remote-user`).
- `nested-mask-owner`: `mounts` adds a fresh volume at `/workspace/node_modules`. The test asserts it is owned by `dev` after the start.

- [ ] **Step 2: Run, expect FAIL** — `npx --prefix docker/tools/build devcontainer features test --project-folder features --features toolstack --skip-autogenerated` (Feature missing).
- [ ] **Step 3: Implement** `install.sh` (Debian check: `. /etc/os-release` and `ID`/`ID_LIKE` contains `debian`, else exit 1 with `adw toolstack: needs a Debian or Ubuntu base image`; Node check: `node -p 'process.versions.node.split(".")[0]'` ≥ 24, else exit 1 naming the found version), `entrypoint.sh`, the README (what it installs, the state volume, "mandatory entry; no harness = plain toolstack").
- [ ] **Step 4: Run, expect PASS**; also `node --test features/src/toolstack/lib/*.test.mjs`.
- [ ] **Step 5: Commit** — `feat(features): toolstack Feature with state volume and root entrypoint (#143)`

---

### Task 5: `adw-configure` — MCP reconcile (pure planner + executor)

**Files:**
- Create: `features/src/toolstack/lib/configure.mjs`, `lib/harness-config.mjs`, `bin/adw-configure`, `lib/configure.test.mjs`, `lib/harness-config.test.mjs`
- Modify: `features/src/toolstack/install.sh` (install `bin/` + `lib/`, link `/usr/local/bin/adw-configure`)
- Modify: `package.json` (`"test:features": "node --test features/src/toolstack/lib/*.test.mjs"`)

**Interfaces:**
- Marker (`/usr/local/share/adw/features.d/<id>.json`), written by MCP/plugin Features:
  ```json
  { "id": "playwright",
    "mcp": { "name": "playwright", "command": "/opt/agent-tools/node_modules/.bin/playwright-mcp",
             "args": ["--headless", "--browser", "chromium", "--isolated", "--output-dir", "/tmp"],
             "env": { "PLAYWRIGHT_BROWSERS_PATH": "/opt/ms-playwright" },
             "envVars": [], "harnessArgs": {}, "codex": {} } }
  ```
  `envVars` are names; `${workspace}` and `${home}` in `args`/`env` values are substituted. `harnessArgs.<claude|codex|opencode>` are appended to `args`. `codex` holds extra Codex keys (`tool_timeout_sec`).
- `harness-config.mjs`:
  - `readClaudeServers(home) -> Record<name, object>` (`~/.claude.json` `mcpServers`; missing file → `{}`; invalid → throws `HarnessConfigError` naming `~/.claude.json`).
  - `readCodexConfig(home) -> object` / `writeCodexConfig(home, value)` (smol-toml; atomic write as `atomicWrite` today).
  - `readOpenCodeConfig(home) -> { file, value, text }` (`opencode.jsonc` wins over `opencode.json` when both exist? No: use the file that exists, `opencode.json` first, as OpenCode 2's `mcp add --global` writes there) and `editOpenCodeConfig(text, path[], value) -> text` (jsonc-parser `modify` + `applyEdits`, comments preserved).
- `configure.mjs`:
  - `NETWORK_ENV` (as today in `launch-agent.mjs`).
  - `readMarkers(dir) -> Marker[]` (sorted by id; an invalid marker is skipped with a warning).
  - `desiredServers(markers, harness, { workspace, home }) -> Record<name, def>` in the harness-native form: claude `{ type: 'stdio', command, args, env }` where each `envVars` name becomes `env[K] = '${K:-}'`; codex `{ command, args, env, env_vars: [...envVars, ...NETWORK_ENV], ...marker.codex }`; opencode `{ type: 'local', command: [command, ...args], environment: { ...env, [K]: '{env:K}' } }`.
  - `defHash(def) -> string` (sha256 of key-sorted JSON).
  - `planMcp({ harness, desired, current, managed }) -> { actions: Array<{ kind: 'add'|'replace'|'remove', name, def? }>, managed: Record<name, hash>, warnings: string[] }`. Rules: desired & absent → add; desired & present & managed → replace when `defHash(def) !== managed[name]` or the current entry no longer matches `def` (someone edited it); desired & present & **not** managed → leave alone, warn `<harness>: MCP server <name> exists and is not managed by adw; left as is`; managed & not desired → remove (only if still present).
  - `mcpCommands(harness, action) -> string[][]`: claude add `['claude','mcp','add-json','--scope','user',name,JSON.stringify(def)]`, replace = `['claude','mcp','remove','-s','user',name]` then add, remove = the remove; codex add/replace `['codex','mcp','add',name,'--',command,...args]` (then the `env`/`env_vars`/extras edit below), remove `['codex','mcp','remove',name]`; opencode add/replace `['opencode','mcp','add',name,'--global',...Object.entries(environment).flatMap(([k,v]) => ['--env',`${k}=${v}`]),'--',...command]`, remove `['opencode','mcp','remove',name,'--global']`.
  - `withCodexServerExtras(config, name, def) -> config` (sets `mcp_servers.<name>.env`, `.env_vars` and extras; returns the same object when nothing changes).
  - `configure({ home, state, workspace, markersDir, run, commandExists, log }) -> { changed: boolean, warnings: string[], failed: string[] }`: loads `managed.json` (`{ version: 1, mcp: { <harness>: { <name>: <hash> } }, plugins: {…} }`), detects harnesses with `commandExists`, reconciles each harness in its own try/catch (a failure goes to `failed`, the others continue), writes `managed.json` only when it changed. `run(argv) -> { status, stdout, stderr }`.
  - `bin/adw-configure`: wires real `run` (`spawnSync`, the harness binary from PATH), `commandExists` (`command -v` equivalent over PATH), prints warnings, exit status 0 even with `failed` entries (prints them with the file named), so a broken user config never blocks the container start.

- [ ] **Step 1: Write the failing tests**

```js
test('desiredServers: env var names become placeholders, never values', () => {
  const marker = { id: 'context7', mcp: { name: 'context7', command: '/x/context7-mcp', args: [], envVars: ['CONTEXT7_API_KEY'] } };
  process.env.CONTEXT7_API_KEY = 'secret-value';
  for (const h of ['claude', 'codex', 'opencode']) {
    assert.ok(!JSON.stringify(desiredServers([marker], h, ctx)).includes('secret-value'));
  }
  assert.equal(desiredServers([marker], 'claude', ctx).context7.env.CONTEXT7_API_KEY, '${CONTEXT7_API_KEY:-}');
  assert.equal(desiredServers([marker], 'opencode', ctx).context7.environment.CONTEXT7_API_KEY, '{env:CONTEXT7_API_KEY}');
  assert.deepEqual(desiredServers([marker], 'codex', ctx).context7.env_vars.slice(0, 1), ['CONTEXT7_API_KEY']);
});
test('desiredServers substitutes ${workspace} and appends harnessArgs', () => { /* serena marker → --project /work, --context claude-code */ });
test('planMcp: missing → add, unchanged → nothing', () => { /* two runs, second has no actions */ });
test('planMcp: a changed definition → replace', () => {});
test('planMcp: a managed server whose marker is gone is removed', () => {});
test('planMcp: a same-named entry adw does not manage is left alone with a warning', () => {
  const r = planMcp({ harness: 'claude', desired: { playwright: def }, current: { playwright: { command: 'mine' } }, managed: {} });
  assert.deepEqual(r.actions, []);
  assert.match(r.warnings[0], /playwright exists and is not managed by adw/);
});
test('planMcp: a managed entry edited by hand is replaced', () => {});
test('mcpCommands: claude replace removes then adds', () => {
  assert.deepEqual(mcpCommands('claude', { kind: 'replace', name: 'p', def }).map(a => a.slice(0, 3)), [['claude','mcp','remove'], ['claude','mcp','add-json']]);
});
test('configure: an unchanged second start runs no write command and does not rewrite managed.json', () => { /* fake run records argv; mtime of managed.json unchanged */ });
test('configure: an invalid ~/.claude.json fails claude only and names the file', () => {
  const r = configure({ ...fakes, home: homeWithInvalidClaudeJson });
  assert.match(r.failed.join('\n'), /~\/\.claude\.json/);
  assert.ok(fakes.calls.some(a => a[0] === 'codex'));
});
test('configure: harnesses that are not installed are skipped', () => {});
test('editOpenCodeConfig keeps comments', () => {});
test('withCodexServerExtras writes env_vars and returns the same object when nothing changes', () => {});
```

- [ ] **Step 2: Run, expect FAIL** — `npm ci --prefix features/src/toolstack --ignore-scripts && npm run test:features`.
- [ ] **Step 3: Implement** the interfaces. Port `atomicWrite`, `deepSort`, the JSON/JSONC/TOML readers from `docker/launch-agent.mjs` (it stays until PR 2). The Codex edit runs after `codex mcp add`, as a read-modify-write of `~/.codex/config.toml` that writes only when the value changed.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(features): adw-configure reconciles MCP servers natively per harness (#143)`

---

### Task 6: `adw-configure` — plugins, Codex base config, workspace, legacy home, startup hooks

**Files:**
- Modify: `features/src/toolstack/lib/configure.mjs`, `lib/configure.test.mjs`

**Interfaces:**
- Consumes: Task 5's `configure`, `readMarkers`, harness readers.
- Produces:
  - Plugin marker: `{ "id": "superpowers", "plugin": { "name": "superpowers", "path": "/opt/superpowers", "revision": "<sha>", "claudeMarketplace": "superpowers-dev", "codexMarketplace": "/usr/local/share/adw/codex-marketplace" } }`.
  - `planPlugins({ harness, markers, managed, installed }) -> { actions: Array<{ kind: 'install'|'reinstall'|'uninstall', plugin }>, managed }`. Revision change → reinstall. `pluginCommands(harness, action) -> string[][]`: claude install `[['claude','plugin','marketplace','add',path],['claude','plugin','install','superpowers@superpowers-dev','--scope','user']]`, reinstall = `plugin uninstall …` + `plugin marketplace update superpowers-dev` + install; codex install `[['codex','plugin','marketplace','add',codexMarketplace,'--json'],['codex','plugin','add','superpowers@agent-runtime','--json']]`; opencode has no commands, it uses the config edit `plugins` ∋ `/opt/superpowers` (jsonc-parser, comments kept); uninstall removes that entry.
  - `installedPlugins(harness, run, home) -> Set<string>`: claude `claude plugin list --json`, codex `codex plugin list --json` (`installed[].pluginId`), opencode from the config.
  - `codexBaseConfig(config, { workspace }) -> config`: `cli_auth_credentials_store = 'file'`, `projects[workspace].trust_level = 'trusted'`, `check_for_update_on_startup = false`; same object back when nothing changes.
  - `resolveWorkspace({ env, run, cwd }) -> string`: `ADW_WORKSPACE`, else `git rev-parse --show-toplevel`, else `cwd`.
  - `importLegacyHome({ legacy = '/var/lib/adw/legacy-home', stateHome, managed }) -> string[]` (copied entries): when `legacy` exists and `managed.legacyHomeImported` is not set, copy each of `.claude`, `.claude.json`, `.codex`, `.config/opencode`, `.local/share/opencode`, `.azure`, `.config/gh`, `.config/tea` that exists in `legacy` and is missing or empty in `stateHome` (`cpSync(…, { recursive: true, verbatimSymlinks: true })`), then set `managed.legacyHomeImported = true`. Used by PR 3's migration.
  - `runStartupHooks(dir, run, log)`: every executable file in name order; a failing hook logs its stderr, never throws.
  - Advisories after reconcile: `check-host-artifacts.mjs` for the workspace (never fatal); a warning when the workspace's `.git` points outside the workspace (port the check from `docker/validate-workspace.mjs` as `gitDirOutside(workspace) -> string | null`); `git config --global --replace-all safe.directory <workspace>`.
  - Order inside `configure`: legacy import → Codex base config → MCP → plugins → startup hooks → advisories.

- [ ] **Step 1: Write the failing tests**

```js
test('planPlugins: a new superpowers revision reinstalls', () => {});
test('planPlugins: an unchanged revision does nothing', () => {});
test('opencode superpowers is a config entry, comments kept, written once', () => {});
test('codexBaseConfig trusts the workspace and disables the update check', () => {
  assert.equal(codexBaseConfig({}, { workspace: '/workspace' }).check_for_update_on_startup, false);
});
test('resolveWorkspace: ADW_WORKSPACE, then git toplevel, then cwd', () => {});
test('importLegacyHome copies only missing entries and only once', () => {});
test('runStartupHooks runs executables in name order and survives a failing hook', () => {});
test('gitDirOutside reports a worktree whose gitdir is outside the workspace', () => {});
test('configure works without .adw/project.json and never reads it', () => {
  /* workspace with an invalid .adw/project.json: configure succeeds, no read of that path (spy on readFileSync) */
});
```

- [ ] **Step 2: Run, expect FAIL.**  - [ ] **Step 3: Implement.**  - [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(features): adw-configure registers Superpowers and takes over the runtime setup (#143)`

---

### Task 7: Harness Features (`claude-code`, `codex`, `opencode`)

**Files:**
- Create: `features/src/{claude-code,codex,opencode}/{devcontainer-feature.json,install.sh,README.md}` (+ derived `package.json`, lockfile, `pins.env` from Task 2)
- Create: `features/test/{claude-code,codex,opencode}/{test.sh,scenarios.json,version-option.sh}`

**Interfaces:**
- Options: `version` (string, default `"pinned"`: `npm ci` from the lockfile; any other value: `npm install --prefix … <PACKAGE>@<version>` and a printed warning that the pin is bypassed). `installsAfter: ["ghcr.io/marxxxx/ai-dev-workflow/toolstack"]`.
- Install: prefix `/opt/agent-tools/harness/<short>` (`claude`, `codex`, `opencode`), root-owned; OpenCode removes `node_modules/@opencode/cli-linux-*` after install as today; info file `/usr/local/share/adw/harness/<short>.json` = `{ "package": "<PACKAGE>", "version": "<VERSION or option>", "bin": "<short>" }`; without `/usr/local/share/adw/bin/adw-configure` it prints `adw <id>: the toolstack Feature is not installed; MCP servers and Superpowers will not be registered`.
- `/opt/agent-tools/node_modules/.bin/<bin>` is a symlink to `/opt/agent-tools/harness/<short>/node_modules/.bin/<bin>`; no wrapper.
- Updaters off through the Feature's static `containerEnv`: `{ "DISABLE_UPDATES": "1" }` (claude), `{ "OPENCODE_DISABLE_AUTOUPDATE": "1" }` (opencode); codex has none, `adw-configure` sets `check_for_update_on_startup = false` (Task 6).

- [ ] **Step 1: Write the failing Feature tests** (`test.sh`): `check "<bin> --version prints the pin" bash -c '. /usr/local/share/adw/pins/<id>.env && <bin> --version | grep -F "$VERSION"'`; claude: `check "updates disabled" bash -c 'claude doctor 2>&1 | grep -F "DISABLE_UPDATES"'`; opencode: `check "updates disabled" bash -c '[ "$OPENCODE_DISABLE_AUTOUPDATE" = 1 ]'`. Scenario `version-option` (`"version": "<an older published version>"`): `<bin> --version` prints that version and the info file records it.
- [ ] **Step 2: Run, expect FAIL.**  - [ ] **Step 3: Implement.**  - [ ] **Step 4: Run, expect PASS** (`devcontainer features test … --features claude-code,codex,opencode`).
- [ ] **Step 5: Commit** — `feat(features): harness Features with pinned CLIs and updaters off (#143)`

---

### Task 8: MCP and plugin Features (`superpowers`, `serena`, `playwright`, `context7`)

**Files:**
- Create: `features/src/{superpowers,serena,playwright,context7}/{devcontainer-feature.json,install.sh,README.md}` (+ derived files), `features/src/serena/lib/{prepare-serena-config.mjs,serena-typescript.mjs,serena-roslyn.mjs,prepare-home.mjs}` (the first three copied from `docker/tools/`, with their tests copied to `features/src/serena/lib/*.test.mjs` and added to `test:features`)
- Create: `features/test/{superpowers,serena,playwright,context7}/{test.sh,scenarios.json}`

**Interfaces:**
- Each writes its marker (Task 5 schema) and uses `installsAfter: [".../toolstack"]`.
- `superpowers`: clone at `SUPERPOWERS_REVISION` into `/opt/superpowers` with today's checks (`rev-parse` equals the pin, `.codex-plugin/plugin.json` and `skills/using-superpowers/SKILL.md` exist, `.git` removed); builds the static Codex marketplace `/usr/local/share/adw/codex-marketplace` (`.claude-plugin/marketplace.json` as `configureRuntime` builds it today, `plugins/superpowers` → `/opt/superpowers`); plugin marker.
- `serena`: uv at `UV_VERSION` into `/usr/local/bin`, `UV_TOOL_DIR=/opt/uv/tools`, `UV_TOOL_BIN_DIR=/opt/uv/bin`, `UV_PYTHON_INSTALL_DIR=/opt/uv/python`, `uv tool install --python 3.12 git+https://github.com/oraios/serena.git@<SERENA_REVISION>`; `npm ci` into `/opt/agent-tools/serena` (typescript-language-server, typescript-serena); the serena-runtime config and TypeScript link as today (paths now under `/opt/agent-tools/serena/node_modules`); Roslyn (`serena-roslyn.mjs`) only when `command -v dotnet` (`installsAfter` also lists `.../dotnet-stack`); `containerEnv: { "UV_NATIVE_TLS": "1" }`; marker `mcp: { name: 'serena', command: '/opt/uv/bin/serena', args: ['start-mcp-server','--project','${workspace}','--enable-web-dashboard','false'], harnessArgs: { claude: ['--context','claude-code'], codex: ['--context','codex'], opencode: ['--context','ide-assistant'] }, env: { SERENA_HOME: '${home}/.cache/ai-dev-workflow/serena' }, envVars: <dotnet ? ['ArtifactsPath','NUGET_PACKAGES','DOTNET_ROOT','DOTNET_CLI_TELEMETRY_OPTOUT'] : []>, codex: { tool_timeout_sec: 300 } }`; startup hook `/usr/local/share/adw/startup.d/20-serena-home` running `prepare-home.mjs` (copies `serena_config.yml` into `SERENA_HOME`, `linkLanguageServers` ported from `launch-agent.mjs`).
- `playwright`: `npm ci` into `/opt/agent-tools/playwright`, link `playwright-mcp`; `playwright install-deps chromium` + `playwright install chromium` with `PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright`; `containerEnv: { "PLAYWRIGHT_BROWSERS_PATH": "/opt/ms-playwright" }`; marker as in Task 5's example.
- `context7`: `npm ci` into `/opt/agent-tools/context7`, link `context7-mcp`; marker `envVars: ['CONTEXT7_API_KEY']`.

- [ ] **Step 1: Write the failing Feature tests**: superpowers `test -f /opt/superpowers/skills/using-superpowers/SKILL.md` and the marker; serena `serena --help`, marker, `ls /opt/serena-runtime/ls/TypeScriptLanguageServer`; playwright `node` run of a copy of `docker/tools/verify-browser.mjs` (copy it into `features/test/playwright/`); context7 `context7-mcp --help`. Scenario `serena-dotnet` (with `dotnet-stack`): `ls /opt/serena-runtime/ls/` lists the Roslyn class directory.
- [ ] **Step 2: Run, expect FAIL.**  - [ ] **Step 3: Implement.**  - [ ] **Step 4: Run, expect PASS** (including the copied serena unit tests).
- [ ] **Step 5: Commit** — `feat(features): Superpowers, Serena, Playwright and Context7 Features (#143)`

---

### Task 9: CLI Features (`github-cli`, `tea`, `azure-cli`)

**Files:**
- Create: `features/src/{github-cli,tea,azure-cli}/{devcontainer-feature.json,install.sh,README.md}` (+ derived files), `features/test/{github-cli,tea,azure-cli}/test.sh`

**Interfaces:**
- `github-cli`: GitHub CLI apt repo + `apt-get install gh` (unpinned, as today: the apt repo is mutable, `inventory.json` `reproducibility` says so).
- `tea`: `tea-<TEA_VERSION>-linux-$(dpkg --print-architecture)` + `.sha256`, `sha256sum -c`, install to `/usr/local/bin/tea`.
- `azure-cli`: Microsoft apt repo, `azure-cli=<AZURE_CLI_VERSION>`; `AZURE_EXTENSION_DIR=/opt/azure-cli/extensions` (also as `containerEnv`, plus `AZURE_CORE_COLLECT_TELEMETRY=false`), `az extension add --name azure-devops --version <pin>`; `npm ci` into `/opt/agent-tools/azure-cli` and link `mcp-server-azuredevops`. No marker (the `ado` server comes from the project configs).

- [ ] **Step 1: Write the failing tests**: `gh --version`; `. /usr/local/share/adw/pins/tea.env && tea --version | grep -F "$TEA_VERSION"`; `az version --output none && az devops --help >/dev/null && mcp-server-azuredevops --version`.
- [ ] **Step 2: Run, expect FAIL.**  - [ ] **Step 3: Implement.**  - [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(features): GitHub CLI, tea and Azure CLI Features (#143)`

---

### Task 10: `docker-in-docker` Feature

**Files:**
- Create: `features/src/docker-in-docker/{devcontainer-feature.json,install.sh,entrypoint.sh,docker-proxy-config.mjs,README.md}` (`docker-proxy-config.mjs` copied from `docker/`), `features/test/docker-in-docker/{test.sh,scenarios.json}`

**Interfaces:**
- `devcontainer-feature.json`: `privileged: true`, `mounts: [{ "source": "adw-dind-${devcontainerId}", "target": "/var/lib/docker", "type": "volume" }]`, `entrypoint: "/usr/local/share/adw/dind-entrypoint.sh"`, `installsAfter: [".../toolstack"]`.
- Install: docker.com apt repo; `docker-ce=<DOCKER_CE_VERSION> docker-ce-cli=<…> containerd.io=<…> docker-buildx-plugin=<…> docker-compose-plugin=<…>`; `usermod -aG docker <remote user>`; startup hook `/usr/local/share/adw/startup.d/30-docker-proxy` running `docker-proxy-config.mjs` (as today, for the remote user's `~/.docker/config.json`).
- Entrypoint (root): start `dockerd` in the background (log `/var/log/dockerd.log`, socket `/var/run/docker.sock`, group `docker`) when not running; wait up to 30 s for `docker info`; never block the container start on failure (log and continue); `exec "$@"` with arguments.
- README: the `DIND_WARNING` text (root-equivalent; Docker Desktop VM), why `privileged`.

- [ ] **Step 1: Write the failing test** (`test.sh`, ported from `docker/tests/dind-smoke.mjs`): as the remote user, `docker info`, `docker run --rm hello-world` (scenario needs network), a published port answers on `localhost` (`docker run -d -p 18080:80 nginx` then `curl -fsS localhost:18080`), `docker compose version`, `docker buildx version`.
- [ ] **Step 2: Run, expect FAIL.**  - [ ] **Step 3: Implement.**  - [ ] **Step 4: Run, expect PASS.** Verify while building (not probed by the spike): the same Feature in a compose-mode scenario (`_global/dind-compose`, Task 13).
- [ ] **Step 5: Commit** — `feat(features): pinned docker-in-docker Feature (#143)`

---

### Task 11: Stack Features (`node-stack`, `dotnet-stack` SDK + dev certificate)

**Files:**
- Create: `features/src/node-stack/{devcontainer-feature.json,install.sh,README.md}`, `features/src/dotnet-stack/{devcontainer-feature.json,install.sh,trust-dev-cert.sh,README.md}` (+ derived files)
- Create: `features/test/node-stack/test.sh`, `features/test/dotnet-stack/{test.sh,scenarios.json}` (copy `docker/tools/verify-dev-cert.mjs` and `verify-semantic.mjs` into the test dirs as needed)

**Interfaces:**
- `node-stack`: apt `build-essential default-jre-headless g++ make python3`; `npm ci` into `/opt/agent-tools/node-stack` and link `pnpm`, `yarn`, `tsc`, `typescript-language-server`; `containerEnv: { "IMAGE_VARIANT": "node" }`.
- `dotnet-stack` (this task: SDK, tools, certificate; build output is Task 12): apt `libicu72 libnss3-tools libssl3 openssl`; `dotnet-install.sh --version <DOTNET_SDK_VERSION> --install-dir /usr/share/dotnet`, link `/usr/local/bin/dotnet`; `dotnet-ef` at `<DOTNET_EF_VERSION>` into `/opt/dotnet-tools` (throwaway `NUGET_PACKAGES`). `containerEnv`: `DOTNET_ROOT=/usr/share/dotnet`, `DOTNET_CLI_TELEMETRY_OPTOUT=1`, `DOTNET_SKIP_FIRST_TIME_EXPERIENCE=1`, `DOTNET_NOLOGO=1`, `IMAGE_VARIANT=dotnet`, `PATH=/opt/dotnet-tools:${PATH}`, `SSL_CERT_DIR=/var/lib/adw/state/home/.aspnet/dev-certs/trust:/etc/ssl/certs`. Symlinks `$_REMOTE_USER_HOME/.aspnet` and `$_REMOTE_USER_HOME/.pki` into `/var/lib/adw/state/home/` (spec deviation 6, overview); startup hook `/usr/local/share/adw/startup.d/10-trust-dev-cert` = today's `trust-dev-cert.sh`.

- [ ] **Step 1: Write the failing tests**: node `gcc --version && java -version && pnpm --version && yarn --version && tsc --version && typescript-language-server --version`; dotnet `dotnet --version | grep -F "$DOTNET_SDK_VERSION"`, `dotnet-ef --version`; scenario `dev-cert` (with `toolstack`): after `adw-configure`, `node verify-dev-cert.mjs` passes, and the cert files sit under `/var/lib/adw/state/home/.aspnet`.
- [ ] **Step 2: Run, expect FAIL.**  - [ ] **Step 3: Implement.**  - [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(features): node and dotnet stack Features (#143)`

---

### Task 12: `dotnet-stack` build-output isolation (`ArtifactsPath`, `NUGET_PACKAGES`)

Spec, Persistence: .NET build output stays out of the bind mount. Otherwise `obj/project.assets.json` holds absolute paths (`/workspace/…` vs `C:\…`), and host and container restores break each other. Today the image `ENV` provides this, and a Feature has no image `ENV`.

**Files:**
- Modify: `features/src/dotnet-stack/devcontainer-feature.json`, `features/src/dotnet-stack/install.sh`, `features/src/dotnet-stack/README.md`
- Create: `features/test/dotnet-stack/build-output.sh` (scenario test, replaces the build-time `docker/tools/verify-artifacts.mjs`; the original stays until PR 2 removes the Dockerfile); scenario `build-output` and `build-output-rebuild` in `features/test/dotnet-stack/scenarios.json`

**Interfaces:**
- `devcontainer-feature.json` additions (exact values):
  - `"containerEnv": { "ArtifactsPath": "/var/cache/adw/dotnet/artifacts", "NUGET_PACKAGES": "/var/cache/adw/dotnet/nuget/packages", … }` (merged with Task 11's entries). Fixed paths, because `containerEnv` cannot use `_REMOTE_USER_HOME`.
  - `"mounts": [{ "source": "adw-dotnet-${devcontainerId}", "target": "/var/cache/adw/dotnet", "type": "volume" }]`.
- `install.sh`: `install -d -o "$_REMOTE_USER" -g "$(id -gn "$_REMOTE_USER")" /var/cache/adw/dotnet /var/cache/adw/dotnet/artifacts /var/cache/adw/dotnet/nuget /var/cache/adw/dotnet/nuget/packages`. A fresh volume takes its owner and content from the image (the spike showed Feature mounts do). Also append `/var/cache/adw/dotnet` to `/usr/local/share/adw/owned-mounts` (Task 4 contract), so the `toolstack` entrypoint repairs a foreign owner after `updateRemoteUserUID` on Linux. Without `toolstack`, the layout is still created and only the repair is missing.
- Serena's marker (Task 8) already forwards `ArtifactsPath` and `NUGET_PACKAGES` by name, so Roslyn builds into the same place.
- README: why the paths are fixed, that the volume survives "Rebuild Container", and how to reset it (`docker volume rm adw-dotnet-<id>`).

- [ ] **Step 1: Write the failing scenario test** `build-output.sh` (port of `verify-artifacts.mjs`):

```bash
set -e
source dev-container-features-test-lib
check "ArtifactsPath is the fixed cache path" test "$ArtifactsPath" = /var/cache/adw/dotnet/artifacts
check "NUGET_PACKAGES is the fixed cache path" test "$NUGET_PACKAGES" = /var/cache/adw/dotnet/nuget/packages
check "cache owned by the remote user" bash -c '[ "$(stat -c %U /var/cache/adw/dotnet/artifacts)" = "$(whoami)" ]'
proj="$(mktemp -d)/App"; mkdir -p "$proj"
fw="net$(dotnet --version | cut -d. -f1).0"
printf '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>%s</TargetFramework><OutputType>Exe</OutputType></PropertyGroup></Project>\n' "$fw" > "$proj/App.csproj"
printf 'System.Console.WriteLine("ok");\n' > "$proj/Program.cs"
check "dotnet build succeeds" dotnet build "$proj" --nologo
check "no in-tree bin/obj" bash -c "[ ! -e '$proj/bin' ] && [ ! -e '$proj/obj' ]"
check "output under ArtifactsPath" bash -c 'ls /var/cache/adw/dotnet/artifacts/bin/App >/dev/null'
check "packages restored into NUGET_PACKAGES" bash -c 'ls /var/cache/adw/dotnet/nuget/packages >/dev/null'
reportResults
```

Scenario `build-output-owner` (`dotnet-stack` + `toolstack`, `"remoteUser": "root"`): the test runs `chown -R 12345:12345 /var/cache/adw/dotnet` and then `/usr/local/share/adw/entrypoint.sh`. It asserts `/var/cache/adw/dotnet/artifacts` is owned by `dev` again, then runs the build as dev (`su dev -c 'dotnet build …'`) and asserts it succeeds.

- [ ] **Step 2: Run, expect FAIL** — `devcontainer features test --project-folder features --features dotnet-stack --filter build-output` (env vars not set, no mount).
- [ ] **Step 3: Implement** the `containerEnv` + `mounts` entries, the `install.sh` layout and the `owned-mounts` entry.
- [ ] **Step 4: Run, expect PASS** (both scenarios, plus the toolstack test).
- [ ] **Step 5: Commit** — `feat(features): keep .NET build output and packages on a dotnet-stack volume (#143)`

---

### Task 13: Composition scenarios (`_global`)

**Files:**
- Create: `features/test/_global/scenarios.json` and one `<scenario>.sh` per scenario; `features/test/_global/lib.sh` (shared checks)

**Interfaces:**
- Scenarios, all on `ai-dev-workflow-base:test` unless noted:
  - `claude-code-only`: `toolstack`, `claude-code`, `superpowers`, `serena`, `playwright`, `context7`. Checks: `claude mcp list` shows `serena`, `playwright`, `context7`; `~/.claude.json` contains `${CONTEXT7_API_KEY:-}` and not the value of a test `CONTEXT7_API_KEY=fixture-secret` from `containerEnv`; `claude plugin list --json` has `superpowers@superpowers-dev`; `codex`/`opencode` absent.
  - `all-three`: all harnesses + MCP Features. Checks per harness: claude as above; `codex mcp get context7` shows `env_vars`; `opencode --standalone debug config` (run in `/tmp`) resolves `mcp.servers.playwright` and `plugins` ∋ `/opt/superpowers`; the OpenCode skill check from `verify-agent-config.sh` (server start, `skill.list` contains `brainstorming`). Then run `adw-configure` a second time: `/var/lib/adw/state/managed.json` and `~/.claude.json` mtimes unchanged.
  - `toolstack-only`: `toolstack` alone. `adw-configure` exits 0 with no harness; `ccusage --version`.
  - `foreign-base`: image `mcr.microsoft.com/devcontainers/base:bookworm` + `ghcr.io/devcontainers/features/node` (pinned major with Node 24) + `toolstack`, `claude-code`, `playwright`: registration works for remote user `vscode`.
  - `no-node`: image `debian:bookworm-slim` + `toolstack`: the build fails, and its log contains `needs Node` (wrap the scenario in a shell test outside the test lib if `devcontainer features test` cannot expect a failure: `features/test/_negative/no-node.sh`, run by `features.yml`).
  - `dind-compose`: compose-mode fixture (`features/test/_global/compose/`) with a sidecar plus `docker-in-docker`: `docker info` works inside the dev service.
  - `proxy-env` (Review Focus 5): every Feature with `HTTPS_PROXY=http://127.0.0.1:9` passed as a build arg; the build must fail with an error that names the proxy or `127.0.0.1:9` (`features/test/_negative/proxy-env.sh`).
  - `dropped-feature` (Review Focus 4): start with `playwright`, then `devcontainer up --override-config` without it on the same state volume: `claude mcp list` no longer lists `playwright`, still lists `serena`.

- [ ] **Step 1: Write the scenario files and scripts** (they fail until all Features exist, so this task comes last among the Feature tasks).
- [ ] **Step 2: Run** `devcontainer features test --project-folder features --global-scenarios-only` and the two `_negative` scripts. Fix what fails in the owning Feature (one commit per fix, in that Feature's terms).
- [ ] **Step 3: Commit** — `test(features): composition scenarios for the Feature collection (#143)`

---

### Task 14: Feature CI, GHCR publish and the release gate

**Files:**
- Create: `.github/workflows/features.yml`
- Modify: `docker/tools/ghcr.mjs` (+ `listTags`, `check-published` CLI), `docker/tests/ghcr.test.mjs`
- Modify: `.github/workflows/release.yml` (gate), `.github/workflows/ci.yml` (the `test` job also runs `npm ci --prefix features/src/toolstack --ignore-scripts && npm run test:features`)

**Interfaces:**
- `ghcr.mjs`: `ghcrToken(repository, fetch) -> string`, `manifestDigest(repository, reference, fetch) -> string | null`, `listTags(repository, fetch) -> string[]`, `unpublished(featuresConfig, fetch) -> string[]` (refs from `agent-src/config/features.json` whose version tag or base digest is missing; `base: null` counts as missing). CLI `node docker/tools/ghcr.mjs check-published` → exit 1 listing them.
- `features.yml` (on `pull_request` to `main` and `feat/143-devcontainer-features`, `push` to both, `workflow_dispatch`; `permissions: contents: read` at top):
  - job `test` (matrix over `FEATURE_IDS` + `global` + `negative`): checkout, setup-node 24, `npm ci --prefix docker/tools/build --ignore-scripts`, `node docker/build.mjs base --tag test`, `devcontainer features test --project-folder features --features <id> --skip-scenarios=false` (or `--global-scenarios-only` / the `_negative` scripts).
  - job `publish` (`needs: test`, `if` push to `main` or the integration branch; `permissions: contents: read, packages: write, id-token: write, attestations: write`): `docker/login-action` to `ghcr.io` with `GITHUB_TOKEN`; build base, `node docker/scan.mjs --image ai-dev-workflow-base:<tag>` (add this minimal `--image <ref>` option to `scan.mjs` here; PR 2 reworks the rest of `scan.mjs`); `node docker/build.mjs push-base --repository ghcr.io/marxxxx/ai-dev-workflow/base --tag <date> --digests-file …`; attest the base digest (provenance + Trivy CycloneDX SBOM, as in `ci.yml`'s `attest`); record the Feature tags before publishing (`listTags` per id), run `devcontainers/action` (pinned SHA; `publish-features: true`, `base-path-to-features: ./features/src`, `generate-docs: false`), then attest each newly published Feature version (`manifestDigest` of `<id>:<version>`; `actions/attest` with `subject-name: ghcr.io/marxxxx/ai-dev-workflow/<id>`).
  - Every `uses:` pinned to a commit SHA with the version comment; zizmor clean (`persist-credentials: false`).
- `release.yml`: before `npm publish`, `node docker/tools/ghcr.mjs check-published`.

- [ ] **Step 1: Write the failing tests**

```js
test('unpublished lists a Feature version missing on GHCR and a null base', async () => {
  const fetch = fakeGhcr({ 'marxxxx/ai-dev-workflow/tea': ['1.0.0'] });
  assert.deepEqual(await unpublished({ registry: 'ghcr.io/marxxxx/ai-dev-workflow', base: null, features: { tea: '1.0.1' } }, fetch),
    ['ghcr.io/marxxxx/ai-dev-workflow/base (no digest pinned)', 'ghcr.io/marxxxx/ai-dev-workflow/tea:1.0.1']);
});
test('manifestDigest returns null for 404', async () => {});
test('scanImages with --image scans exactly that ref', () => {});
```

- [ ] **Step 2: Run, expect FAIL.**  - [ ] **Step 3: Implement**, then run zizmor locally (`uvx zizmor --config .github/zizmor.yml .github/workflows/`).  - [ ] **Step 4: Run tests, expect PASS**; open the PR and watch both workflows pass on it.
- [ ] **Step 5: Commit** — `ci(features): test, scan, publish and attest the Feature collection and base image (#143)`

---

### Task 15: Documentation for PR 1

**Files:**
- Modify: `docker/README.md` (new section "Features and base image": layout, `inventory.mjs` derivations incl. versions and the minor/major bump rule, local testing with `devcontainer features test`, publishing, making GHCR packages public), `AGENTS.md` ("Container images" paragraph: the Features and the base image now live in `features/` + `docker/base/`, derived files list gains `features/src/*/{pins.env,package.json,package-lock.json}`, `features/versions.json`, `agent-src/config/features.json`, `docker/tools/build/`), `docs/supply-chain-security.md` (GHCR artifacts, attestation of Features), `.claude/skills/dependency-update-check/SKILL.md` (new pins `publishedBase`, `buildNpmPackages`, docker-ce/containerd; Feature version bumps).

- [ ] **Step 1: Write the docs** (prose only, no tests: AGENTS.md TDD workstyle).
- [ ] **Step 2: Check** `node docker/tools/inventory.mjs check` and `npm test` still pass.
- [ ] **Step 3: Commit** — `docs: Feature collection, base image and their pins (#143)`

**After merge into the integration branch:** the overview's "Manual steps after the first publish" (make the packages public, pin `publishedBase`).
