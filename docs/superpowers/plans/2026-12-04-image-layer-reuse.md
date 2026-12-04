# Image Layer Reuse and Core Update Cadence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cut what users download per image publish by reordering the image layers (stable → volatile), reusing the published layers in CI, skipping unchanged publishes, and moving core pins to a weekly refresh with automatic security pull-forward.

**Architecture:** One multi-stage `docker/Dockerfile` (core → stack → one layer per harness → runtime scripts), built per stack with `--build-arg STACK=…`. `docker/build.mjs` builds with the published image as registry cache and pushes a variant only when its layers or config changed. `docker/tools/inventory.mjs` splits pins into harness / core / other groups, records the last core refresh, detects advisories (npm audit, Node security releases) and exposes all of it as JSON with defined exit codes.

**Tech Stack:** Node ≥24 builtins only, `node --test`, Docker BuildKit / buildx (`docker-container` driver in CI), GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-04-image-layer-reuse-design.md`

## Global Constraints

- Zero runtime dependencies; builtins-only Node. LF line endings.
- `docker/tools/inventory.json` is the single source of pins; every derived file is rendered by `inventory.mjs` and covered by `check` (drift gate). Never hand-edit derived files.
- Local image names and published tags stay as they are: `ai-dev-workflow`, `ai-dev-workflow-node`, `ai-dev-workflow-dotnet`; published `marxx/ai-dev-workflow:{,node-,dotnet-}{YYYY.MM.DD,latest}`.
- In-image paths stay valid: `/opt/agent-tools/node_modules/.bin/{claude,codex,opencode}` (symlinks to the harness installs), `/opt/agent-tools/inventory.json` (now the reduced image inventory).
- Core refresh interval: **7 days** (`updatePolicy.coreRefreshIntervalDays: 7`). npm audit threshold: **high** (`updatePolicy.auditMinSeverity: "high"`, i.e. high and critical).
- `outdated --json` exit codes: `0` nothing due, `3` core refresh due, `1` the check failed, `2` usage error.
- Every RUN that a pin feeds declares that pin's `ARG` right before it (a changed pin must not invalidate unrelated earlier layers).
- Published images stay single-manifest: `--provenance=false --sbom=false` on every buildx build.

## Review Focus

1. **An advisory the refresh cannot fix** (today: GHSA-xcx6-jx8p-x3h5 in `@azure/msal-node` via the latest `@azure-devops/mcp` v2) must make the refresh due once, then be recorded as open and stop triggering. → Task 4 test `an advisory still open after the last refresh does not make it due`.
2. **A Node security release not yet in `node:24-bookworm-slim`** must not make the refresh due on every pass; only when the pending base image carries it. → Task 4 test `a node security release counts only once the base image carries it`.
3. **Remote `<prefix>latest` missing** (first publish, other repository) → push; **a lookup error other than not-found** → the push step fails, never "skip". → Task 3 test `classifies a missing remote image as changed and other lookup errors as failures`.
4. **Only ENV/ENTRYPOINT/USER changed** (identical layers) → pushed. → Task 3 test `an image whose config changed but layers did not is pushed`.
5. **CI run with "rebuild without cache"**: the publish build must reuse the tested build, never rebuild it differently. → Task 3 test `the publish build never passes --no-cache`.

---

### Task 1: Harness pins in their own group, per-harness lockfiles, reduced image inventory

The image build is broken between this task and Task 2 (the core lockfile no longer contains the harnesses); unit tests pass after each task.

**Files:**
- Modify: `docker/tools/inventory.json` (move the three harness entries from `npmPackages` into a new top-level `harnessNpmPackages`, placed after `npmPackages`)
- Modify: `docker/tools/verify-versions.mjs`, `docker/tests/verify-versions.test.mjs`
- Modify: `docker/tools/inventory.mjs`, `docker/tests/inventory.test.mjs`
- Create (derived, then rendered by `sync`): `docker/tools/harness/{claude,codex,opencode}/package.json` + `package-lock.json`, `docker/tools/image-inventory.json`
- Regenerate: `docker/tools/package-lock.json` (without the harnesses)
- Modify: `e2e/lib/config.mjs:25-31`, `e2e/lib/config.test.mjs`, `e2e/lib/harbor.test.mjs:15`

**Interfaces:**
- Produces (in `verify-versions.mjs`, importable both in the image and by `inventory.mjs`):
  - `export const HARNESSES = { claude: '@anthropic-ai/claude-code', codex: '@openai/codex', opencode: '@opencode/cli' }`
  - `export const HARNESS_ROOT = '/opt/agent-tools/harness'` (install prefix `${HARNESS_ROOT}/<short>`)
- Produces (in `inventory.mjs`): `NPM_GROUPS` entries `{ id, packages(inventory) → object, manifest, lockfile }` with ids `core`, `e2e`, `harness-claude`, `harness-codex`, `harness-opencode`; `export function imageInventory(inventory) → object`; derived path `tools/image-inventory.json`; `syncDerivedFiles(dir, { regenerateLockfile = true, freshGroups = [] })` (replaces the boolean `freshLockfile`; `freshGroups` lists NPM_GROUPS ids to regenerate from scratch).

- [ ] **Step 1: Write the failing tests** in `docker/tests/inventory.test.mjs` (extend `pinnedFiles` with the six harness files and `tools/image-inventory.json`):

```js
test('harness CLIs are pinned in their own group, one lockfile each', () => {
  const inventory = JSON.parse(readFileSync(path.join(dockerDir, 'tools/inventory.json'), 'utf8'));
  assert.deepEqual(Object.keys(inventory.harnessNpmPackages).sort(), ['@anthropic-ai/claude-code', '@openai/codex', '@opencode/cli']);
  for (const name of Object.keys(inventory.harnessNpmPackages)) assert.ok(!(name in inventory.npmPackages), name);
  for (const short of ['claude', 'codex', 'opencode']) {
    const manifest = JSON.parse(readFileSync(path.join(dockerDir, `tools/harness/${short}/package.json`), 'utf8'));
    assert.equal(Object.keys(manifest.dependencies).length, 1, short);
  }
});

test('reports a harness lockfile that disagrees with the inventory', t => {
  // set harnessNpmPackages['@openai/codex'] = '9.9.9' in the fixture → findDrift matches /tools\/harness\/codex\/package\.json/ and /tools\/harness\/codex\/package-lock\.json/
});

test('the image inventory holds only the pins baked into the image', () => {
  // imageInventory(sampleInventoryWithHarnesses) has exactly the keys
  // ['baseImage','npmPackages','harnessNpmPackages','systemTools','sourceRevisions','derivedImages'] (plus $comment),
  // and no e2eNpmPackages, agentSkills, updatePolicy, dindImage, coreRefresh
});

test('an e2e or skill bump does not change the image inventory', () => {
  // render twice with a different e2eNpmPackages.acpx and agentSkills.cli → identical tools/image-inventory.json
});
```

Also update `sampleInventory()` / `fakeSources()`: move `@anthropic-ai/claude-code` into `harnessNpmPackages`; the expected change keeps the name and gets `path: ['harnessNpmPackages', '@anthropic-ai/claude-code']`.

In `docker/tests/verify-versions.test.mjs`: `versionChecks` reads the harness pins from `harnessNpmPackages`; the `package @openai/codex` check's `file` is `/opt/agent-tools/harness/codex/node_modules/@openai/codex/package.json`.

In `e2e/lib/config.test.mjs` and `harbor.test.mjs`: read the codex pin from `harnessNpmPackages`.

- [ ] **Step 2: Run them to verify they fail**

Run: `node --test docker/tests/inventory.test.mjs docker/tests/verify-versions.test.mjs e2e/lib/config.test.mjs e2e/lib/harbor.test.mjs`
Expected: FAIL (no `harnessNpmPackages`, no harness files, no `imageInventory` export)

- [ ] **Step 3: Implement**

- `verify-versions.mjs`: `HARNESSES`, `HARNESS_ROOT`; `versionChecks` takes the `claude`/`codex`/`opencode` command checks and `package <name>` checks for harnesses from `harnessNpmPackages` (file under `${HARNESS_ROOT}/<short>/node_modules/<name>/package.json`); `npmPackages` checks stay under `/opt/agent-tools/node_modules`.
- `inventory.mjs`: generalize `NPM_GROUPS` as in Interfaces; `renderDerivedFiles` renders each group's manifest from `packages(inventory)` (harness manifests: `{ name: "ai-dev-workflow-harness-<short>", version: "1.0.0", private: true, description: "Pinned <package> for ai-dev-workflow container images", license: "UNLICENSED", dependencies }`); `findDrift`/`syncDerivedFiles` iterate the groups; `followerDrift` stays on the core lockfile. Render `tools/image-inventory.json` = `{ $comment: "Derived from docker/tools/inventory.json: …", ...imageInventory(inventory) }` and add it to `DERIVED_FILES`. `resolveUpdates` loops `['npmPackages', 'harnessNpmPackages', 'e2eNpmPackages']`; `inventoryNames` includes the harness names. `update` passes `freshGroups: NPM_GROUPS ids` when no `--only` (today's behaviour).
- `e2e/lib/config.mjs` `harnessVersion`: read `harnessNpmPackages`.
- Create the three harness `package.json` files with the fields above and empty `dependencies`, then run `node docker/tools/inventory.mjs sync` (needs Docker: lockfiles come from the base image's npm).

- [ ] **Step 4: Run tests and the drift gate**

Run: `node docker/tools/inventory.mjs check && npm test && node --test docker/tests/*.test.mjs`
Expected: `Tool pins are in sync…`, all tests PASS. `docker/tools/package-lock.json` no longer contains `node_modules/@anthropic-ai/claude-code`.

- [ ] **Step 5: Commit**

```bash
git add docker/tools e2e/lib docker/tests
git commit -m "feat(docker): pin each harness CLI in its own lockfile; reduced image inventory"
```

---

### Task 2: One multi-stage Dockerfile, stable → volatile

**Files:**
- Modify: `docker/Dockerfile` (rewrite as stages), delete `docker/Dockerfile.node`, `docker/Dockerfile.dotnet`
- Modify: `docker/tools/inventory.mjs` (`DOCKERFILE_ARGS`: everything targets `Dockerfile`; FROM pattern), `docker/tests/inventory.test.mjs` (drop `Dockerfile.dotnet` from fixtures and tests)
- Modify: `docker/build.mjs` (build plan only; publishing in Task 3), `docker/tests/build.test.mjs`
- Modify: `docker/verify-runtime.sh` only if image names change (they do not); comments in `docker/launch-agent.mjs:23` and `docker/launch-agent.test.mjs:372` (`Dockerfile.dotnet` → the `stack-dotnet` stage)

**Interfaces:**
- Consumes: Task 1 harness files under `tools/harness/<short>/`, `tools/image-inventory.json`, `HARNESSES`.
- Produces: stages `core`, `stack-generic`, `stack-node`, `stack-dotnet`, final (`FROM stack-${STACK}`); global `ARG STACK=generic` before the first `FROM`.
- Produces (`build.mjs`): `export const VARIANTS = [{ image: 'ai-dev-workflow', stack: 'generic', tagPrefix: '' }, { image: 'ai-dev-workflow-node', stack: 'node', tagPrefix: 'node-' }, { image: 'ai-dev-workflow-dotnet', stack: 'dotnet', tagPrefix: 'dotnet-' }]`; `buildPlan({ tag, revision, noCache = false, cacheFrom }) → [{ image, args }]` (`cacheFrom` used in Task 3).

Stage contents (moved, not rewritten; keep every existing command and comment that still applies):
- `core`: `FROM <baseImage.reference> AS core`; ENV block; apt (gh, Azure CLI, Docker CLI packages); az extension; tea; user setup; core `npm ci` (`tools/package.json` + lockfile, ccusage chmod); Chromium; uv + Serena (+ `prepare-serena-config.mjs`, `serena-typescript.mjs`); Superpowers.
- `stack-generic`: `FROM core AS stack-generic` (nothing else).
- `stack-node`: today's `Dockerfile.node` body minus its `verify-versions` call.
- `stack-dotnet`: today's `Dockerfile.dotnet` body minus its `verify-versions` call (keeps `serena-roslyn.mjs`, `trust-dev-cert.sh`, `verify-artifacts.mjs`, `verify-dev-cert.mjs`).
- final: three harness layers in the order **codex, claude, opencode** (largest first), each: `COPY tools/harness/<short>/package.json tools/harness/<short>/package-lock.json ${HARNESS_ROOT}/<short>/`, then one `RUN` with `npm ci --prefix … --omit=dev --no-audit --no-fund`, the symlink `/opt/agent-tools/node_modules/.bin/<cli>` → `/opt/agent-tools/harness/<short>/node_modules/.bin/<cli>`, `npm cache clean --force`; the opencode layer also removes `node_modules/@opencode/cli-linux-*` (moved from today's core step). Then `COPY tools/image-inventory.json /opt/agent-tools/inventory.json`, the runtime-script `COPY`s, the agent symlink `RUN` (+ `chown`, `mcp-server-azuredevops --version`, `node /usr/local/lib/agent-runtime/verify-versions.mjs "${IMAGE_VARIANT:-base}"`), `WORKDIR`, `ENTRYPOINT`, `CMD`.

- [ ] **Step 1: Write the failing tests** in `docker/tests/build.test.mjs` (replace the old plan/variant tests):

```js
test('builds every variant from the one Dockerfile with its stack', () => {
  const plan = buildPlan({ tag: '2026.09.11', revision: 'abc123' });
  assert.deepEqual(plan.map(s => s.image), ['ai-dev-workflow', 'ai-dev-workflow-node', 'ai-dev-workflow-dotnet']);
  for (const [i, stack] of ['generic', 'node', 'dotnet'].entries()) {
    const args = plan[i].args;
    assert.deepEqual(args.slice(0, 4), ['buildx', 'build', '-f', path.join(dockerDir, 'Dockerfile')]);
    assert.equal(args[args.indexOf('--build-arg') + 1], `STACK=${stack}`);
    for (const expected of [`${plan[i].image}:2026.09.11`, `${plan[i].image}:latest`, '--load', '--provenance=false', '--sbom=false',
      'org.opencontainers.image.version=2026.09.11', 'org.opencontainers.image.revision=abc123']) assert.ok(args.includes(expected), expected);
    assert.equal(args.at(-1), dockerDir);
    assert.ok(!args.includes('--cache-from'));
  }
});

test('the Dockerfile orders layers stable to volatile', () => {
  // indexes in docker/Dockerfile: 'AS core' < 'AS stack-generic' < 'AS stack-node' < 'AS stack-dotnet'
  // < 'FROM stack-${STACK}' < harness COPY codex < claude < opencode < 'COPY tools/image-inventory.json' < 'COPY launch-agent.mjs'
});

test('each pinned ARG is declared right before the step that uses it', () => {
  // For every `ARG NAME=` after the first FROM: the first following non-ARG, non-comment instruction
  // (continuation lines included) references `${NAME}` or `$NAME`.
});
```

Keep `passes --no-cache…`, `rejects tags…`, `defaults the tag…`.

- [ ] **Step 2: Run them to verify they fail**

Run: `node --test docker/tests/build.test.mjs docker/tests/inventory.test.mjs`
Expected: FAIL (old plan shape, `Dockerfile.node` still exists, ARGs grouped at the top)

- [ ] **Step 3: Implement** the Dockerfile stages above, the `build.mjs` plan (always `docker buildx build … --load`, `--build-arg STACK=<stack>`), and in `inventory.mjs` move `DOTNET_SDK_VERSION`/`DOTNET_EF_VERSION` under `Dockerfile` and render the FROM line with `/^FROM [^\r\n]* AS core$/m` → `FROM ${baseImage.reference} AS core`. Delete `Dockerfile.node`/`Dockerfile.dotnet`.

- [ ] **Step 4: Unit tests and drift gate**

Run: `node docker/tools/inventory.mjs check && node --test docker/tests/*.test.mjs docker/launch-agent.test.mjs`
Expected: PASS.

- [ ] **Step 5: Build and verify the images**

Run: `npm ci --prefix docker/tools --ignore-scripts && node docker/build.mjs && bash docker/verify-runtime.sh`
Expected: three images built; `Version verification (base|node|dotnet): N checks ok` in the build logs; `verify-runtime.sh` exits 0.

- [ ] **Step 6: Check the layer order in a built image**

Run: `docker history --format '{{.Size}}\t{{printf "%.80s" .CreatedBy}}' ai-dev-workflow-node:latest | head -12`
Expected: top entries are the runtime-script layers, then the opencode, claude and codex `npm ci` layers, then the node stack layer.

- [ ] **Step 7: Commit**

```bash
git add -A docker
git commit -m "feat(docker): one multi-stage Dockerfile ordered stable to volatile"
```

---

### Task 3: Reuse published layers in CI, publish only what changed

**Files:**
- Modify: `docker/build.mjs`, `docker/tests/build.test.mjs`
- Modify: `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: `VARIANTS`, `buildPlan` from Task 2.
- Produces (`build.mjs`):
  - `buildPlan({ …, cacheFrom })`: when `cacheFrom` (a repository) is set, adds `--cache-from type=registry,ref=<cacheFrom>:<tagPrefix>latest` and `--cache-to type=inline`.
  - `publishPlan({ tag, revision, repository, variant }) → string[]`: same build as `buildPlan` for that variant, but tags `<repository>:<prefix><tag>` and `<repository>:<prefix>latest`, `--push` instead of `--load`, cache from `<repository>:<prefix>latest` and inline cache export; never `--no-cache`.
  - `sameImage(local, remote) → boolean`: `local` = `docker image inspect` object, `remote` = OCI image config (`imagetools inspect --format '{{json .Image}}'`) or `null`. True iff `local.RootFS.Layers` equals `remote.rootfs.diff_ids` and the config fields `Env, Entrypoint, Cmd, WorkingDir, User, ExposedPorts, Volumes, StopSignal, Labels` are equal, with `org.opencontainers.image.version`/`.revision` removed from both label sets and `null`/missing/`{}`/`[]` treated alike.
  - `remoteLookup(result) → { config } | { missing: true }`, throwing for any other failure: `result` = `{ status, stdout, stderr }` of `docker buildx imagetools inspect <ref> --format '{{json .Image}}'`; not-found = non-zero status with `not found` or `manifest unknown` in stderr.
  - The repository pattern (push `--repository`, `--cache-from`) additionally accepts an optional registry host prefix with port, e.g. `localhost:5000/adw` (needed by Task 6); Docker Hub names keep working.
  - CLI: `node docker/build.mjs [--tag T] [--no-cache] [--cache-from <repository>]`; `node docker/build.mjs push --tag T --repository R`: per variant, inspect local `<image>:<T>` and remote `R:<prefix>latest`; unchanged → log `R:<prefix>latest unchanged; not pushed`; otherwise run `publishPlan`. Exits non-zero on any failure.

- [ ] **Step 1: Write the failing tests**

```js
test('builds with the published image of the same variant as cache', () => {
  const plan = buildPlan({ tag: 't', revision: 'r', cacheFrom: 'marxx/ai-dev-workflow' });
  assert.equal(plan[1].args[plan[1].args.indexOf('--cache-from') + 1], 'type=registry,ref=marxx/ai-dev-workflow:node-latest');
  assert.ok(plan.every(s => s.args[s.args.indexOf('--cache-to') + 1] === 'type=inline'));
});

test('the publish build pushes both tags and never passes --no-cache', () => {
  const args = publishPlan({ tag: '2026.12.04', revision: 'r', repository: 'marxx/ai-dev-workflow', variant: VARIANTS[2] });
  for (const expected of ['marxx/ai-dev-workflow:dotnet-2026.12.04', 'marxx/ai-dev-workflow:dotnet-latest', '--push', 'STACK=dotnet']) assert.ok(args.includes(expected), expected);
  assert.ok(!args.includes('--no-cache') && !args.includes('--load'));
});

test('an unchanged image is not pushed', () => {
  // local { RootFS: { Layers: ['sha256:a','sha256:b'] }, Config: { Env: ['A=1'], Labels: { 'org.opencontainers.image.revision': 'new', x: '1' } } }
  // remote { rootfs: { diff_ids: ['sha256:a','sha256:b'] }, config: { Env: ['A=1'], Labels: { 'org.opencontainers.image.revision': 'old', x: '1' } } }
  // → sameImage true
});

test('an image whose config changed but layers did not is pushed', () => {
  // same layers, remote Entrypoint differs → false; same for Env and User
});

test('a changed layer list is pushed', () => { /* one diff_id differs, or one more layer → false; remote null → false */ });

test('classifies a missing remote image as changed and other lookup errors as failures', () => {
  assert.deepEqual(remoteLookup({ status: 1, stdout: '', stderr: 'ERROR: marxx/x:latest: not found' }), { missing: true });
  assert.throws(() => remoteLookup({ status: 1, stdout: '', stderr: 'unauthorized: authentication required' }), /unauthorized/);
  assert.deepEqual(remoteLookup({ status: 0, stdout: '{"rootfs":{"diff_ids":[]}}', stderr: '' }), { config: { rootfs: { diff_ids: [] } } });
});
```

```js
test('accepts a registry host with port as repository', () => {
  assert.ok(publishPlan({ tag: 't', revision: 'r', repository: 'localhost:5000/adw', variant: VARIANTS[0] }).includes('localhost:5000/adw:latest'));
  assert.throws(() => publishPlan({ tag: 't', revision: 'r', repository: 'Marxx/x', variant: VARIANTS[0] }), /repository/);
});
```

Remove the old `pushPlan` tests; keep the invalid-repository cases (`''`, `ai-dev-workflow`, `Marxx/ai-dev-workflow`, `marxx/ai dev`) against `publishPlan`.

- [ ] **Step 2: Run them to verify they fail**

Run: `node --test docker/tests/build.test.mjs`
Expected: FAIL (`publishPlan`, `sameImage`, `remoteLookup` not exported)

- [ ] **Step 3: Implement** the interfaces above in `build.mjs`; drop `pushPlan`.

- [ ] **Step 4: Run tests**

Run: `node --test docker/tests/build.test.mjs`
Expected: PASS

- [ ] **Step 5: Update `.github/workflows/ci.yml`**

- `workflow_dispatch.inputs.no_cache`: `{ type: boolean, default: false, description: 'Rebuild the images without cache (refreshes unpinned apt packages)' }`.
- container job, before the build: `uses: docker/setup-buildx-action@v4` (sets a `docker-container` builder as default).
- Build step: `node docker/build.mjs --tag "$IMAGE_TAG" --cache-from "$DOCKERHUB_REPOSITORY" ${{ inputs.no_cache && '--no-cache' || '' }}` (PRs too: read-only cache).
- Push step unchanged in condition: `node docker/build.mjs push --tag "$IMAGE_TAG" --repository "$DOCKERHUB_REPOSITORY"`.
- Update the job comment: builds reuse the published layers; a variant is pushed only when it changed.

- [ ] **Step 6: Lint the workflow** — Run: `node -e "require('node:fs').readFileSync('.github/workflows/ci.yml','utf8')"` and, if available, `actionlint .github/workflows/ci.yml`. Expected: no errors (or note that actionlint is unavailable).

- [ ] **Step 7: Commit**

```bash
git add docker/build.mjs docker/tests/build.test.mjs .github/workflows/ci.yml
git commit -m "feat(ci): reuse published image layers and push only changed variants"
```

---

### Task 4: Core refresh cadence, advisories, machine-readable `outdated`

**Files:**
- Modify: `docker/tools/inventory.json` (`updatePolicy.coreRefreshIntervalDays: 7`, `updatePolicy.auditMinSeverity: "high"`, top-level `"coreRefresh": { "date": "2026-12-01", "openAdvisories": [] }` — 2026-12-01 is the last full update, #129)
- Modify: `docker/tools/inventory.mjs`, `docker/tests/inventory.test.mjs`
- Modify: `docker/Dockerfile` (core stage: `ARG CORE_REFRESH=<date>` right before the apt `RUN`, which references it, e.g. `echo "core refresh ${CORE_REFRESH}";` as its first command)

**Interfaces:**
- Consumes: `NPM_GROUPS` ids, `syncDerivedFiles(dir, { freshGroups })` (Task 1); `DOCKERFILE_ARGS` (Task 2).
- Produces (`inventory.mjs`):
  - `export const EXIT_REFRESH_DUE = 3`
  - `pinGroup(change) → 'harness' | 'core' | 'other'`: `path[0] === 'harnessNpmPackages'` → harness; `e2eNpmPackages`, `agentSkills` → other; everything else (incl. `dindImage`) → core.
  - `npmAuditAdvisories(auditJson, minSeverity) → Advisory[]`: one per advisory object in `vulnerabilities[*].via` with severity ≥ `minSeverity` (`low < moderate < high < critical`), deduplicated by id. `Advisory = { source: 'npm' | 'node', package, severity, id, title, url }`; npm id = last path segment of `url` (`GHSA-…`), else `npm-<source>`.
  - `nodeSecurityAdvisories(releases, pinned, available) → Advisory[]`: releases from `https://nodejs.org/dist/index.json` with `security: true`, same major as `pinned`, `pinned < version ≤ available`; id `node-v<version>`, url `https://nodejs.org/en/blog/release/v<version>`, severity `'security-release'`. `available` = `to.node` of the pending `baseImage` change, else `pinned`.
  - `coreRefreshStatus({ inventory, today, advisories }) → { due, reasons: string[], last, intervalDays, openAdvisories }`: due when `coreRefresh.date` is missing (reason `never refreshed`), ≥ `intervalDays` days old (reason `interval: last refresh <date>, <n> days ago (interval <d> days)`), or any advisory whose id is not in `coreRefresh.openAdvisories` (reason `advisory: <id> <package> (<severity>)`).
  - `outdatedReport({ inventory, changes, advisories, today }) → { harness: Change[], core: Change[], other: Change[], advisories: (Advisory & { open: boolean })[], coreRefresh: <coreRefreshStatus result> }`
  - `parseUpdateArgs(args) → { group: 'all' | 'harnesses' | 'core' | 'only', only: string[], json: boolean }`; `--harnesses`, `--core`, `--only` are mutually exclusive (throws a usage error → exit 2); `--json` only for `outdated`.
  - Testable entry points used by `main`: `runOutdated({ inventory, sources, today, json }) → { output: string, code: number }` and `runUpdate({ dir, args, sources, today, generateLockfile }) → Promise<number>` (exit code); `syncDerivedFiles(dir, { regenerateLockfile, freshGroups, generateLockfile })` takes the lockfile generator as an optional parameter (default: the Docker-based one).
  - Sources: `nodeReleases()` (GET index.json), `npmAudit(dir)` (host `npm audit --package-lock-only --omit=dev --json` in `dir`; parses stdout whatever the exit code; throws when stdout is not JSON).
  - `DOCKERFILE_ARGS.Dockerfile.CORE_REFRESH = inventory => inventory.coreRefresh.date`.
- CLI behaviour:
  - `outdated`: human output in groups `Harness updates:`, `Core updates:`, `Outside the image:`, `Advisories:` (open ones marked `open since the last refresh`), then `Core refresh: due (<reasons; …>)` or `Core refresh: not due (last <date>, <n> days ago, interval <d> days)`; exit 0.
  - `outdated --json`: prints `outdatedReport` as JSON; exit `EXIT_REFRESH_DUE` when due, else 0.
  - `update --harnesses`: applies harness + other changes; `freshGroups` = harness and e2e ids.
  - `update --core`: applies core changes (followers included), sets `coreRefresh.date` to today (UTC, `YYYY-MM-DD`) even when no pin changed, `freshGroups: ['core']`, then audits the fresh core lockfile and stores the ids still reported (≥ threshold) in `coreRefresh.openAdvisories`.
  - `update` (no flag): both of the above. `update --only a,b`: as today, no date change.
  - No prompts anywhere; after `update`, `check` passes.

- [ ] **Step 1: Write the failing tests** (fake sources; fixed `today = new Date('2026-12-10T12:00:00Z')`):

```js
test('groups changes into harness, core and outside the image', async () => {
  // resolveUpdates(sampleInventory(), fakeSources()).map(pinGroup):
  // '@anthropic-ai/claude-code' → harness; baseImage, dindImage, '@playwright/mcp', uv, serena, dotnetSdk → core; acpx, skills, 'show-me' → other
});

test('the core refresh is due after the interval', () => {
  // coreRefresh.date '2026-12-03' → due, reasons[0] starts with 'interval: last refresh 2026-12-03, 7 days ago'
  // '2026-12-04' → not due; missing coreRefresh → due with reason 'never refreshed'
});

test('a high npm advisory makes the core refresh due, a moderate one does not', () => {
  // audit JSON with via [{ url: 'https://github.com/advisories/GHSA-aaaa', severity: 'high', name: 'x', title: 't' },
  //                      { url: 'https://github.com/advisories/GHSA-bbbb', severity: 'moderate', … }]
  // npmAuditAdvisories(json, 'high') → only GHSA-aaaa; coreRefreshStatus with date '2026-12-09' → due, reasons include 'advisory: GHSA-aaaa'
});

test('an advisory still open after the last refresh does not make it due', () => {
  // coreRefresh { date: '2026-12-09', openAdvisories: ['GHSA-aaaa'] } + the same advisory → not due; outdatedReport marks it open: true
});

test('a node security release counts only once the base image carries it', () => {
  // releases [{ version: 'v24.24.0', security: true }, { version: 'v24.23.1', security: false }, { version: 'v25.1.0', security: true }]
  // nodeSecurityAdvisories(releases, '24.23.0', '24.23.0') → []
  // nodeSecurityAdvisories(releases, '24.23.0', '24.24.0') → [{ id: 'node-v24.24.0', … }]
});

test('outdated --json exits 3 when the core refresh is due and 0 otherwise', async () => {
  // runOutdated({ inventory, sources, today, json: true }) → code 3 and JSON output with coreRefresh.due true (date '2026-12-01');
  // date '2026-12-09', no advisories → code 0
});

test('update --core records the refresh date and the advisories it could not fix', async () => {
  // fixture dir, fake sources, npmAudit returning GHSA-aaaa after the refresh, regenerateLockfile stubbed
  // → inventory.coreRefresh = { date: '2026-12-10', openAdvisories: ['GHSA-aaaa'] }; harness pins unchanged
});

test('update --harnesses leaves core pins and the refresh date alone', async () => { /* … */ });

test('rejects combined update selectors', () => {
  assert.throws(() => parseUpdateArgs(['--core', '--harnesses']), /usage/);
  assert.throws(() => parseUpdateArgs(['--core', '--only', 'uv']), /usage/);
});

test('sync renders the core refresh date into the Dockerfile', t => {
  // set coreRefresh.date in the fixture → rendered Dockerfile has 'ARG CORE_REFRESH=<date>'; findDrift reports it before sync
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `node --test docker/tests/inventory.test.mjs`
Expected: FAIL (missing exports)

- [ ] **Step 3: Implement** the interfaces and CLI behaviour above; update the usage line and the header comment of `inventory.mjs` (document the exit codes there). Add the inventory keys and the Dockerfile `ARG CORE_REFRESH`, then `node docker/tools/inventory.mjs sync`.

- [ ] **Step 4: Run tests and the drift gate**

Run: `node docker/tools/inventory.mjs check && node --test docker/tests/*.test.mjs`
Expected: PASS

- [ ] **Step 5: Live smoke (network)**

Run: `node docker/tools/inventory.mjs outdated; node docker/tools/inventory.mjs outdated --json > /dev/null; echo "exit $?"`
Expected: grouped output listing the msal-node advisory (GHSA-xcx6-jx8p-x3h5) as new, `Core refresh: due (…advisory…)`, and `exit 3`. Do not run `update` here.

- [ ] **Step 6: Commit**

```bash
git add docker/tools docker/Dockerfile docker/tests/inventory.test.mjs
git commit -m "feat(docker): weekly core refresh with advisory pull-forward; outdated --json"
```

---

### Task 5: Docs and the dependency-update skill

**Files:**
- Modify: `docker/README.md` (Build images, Published images, Tool inventory/updates sections)
- Modify: `.claude/skills/dependency-update-check/SKILL.md`
- Modify: `AGENTS.md` ("Container images" paragraph: derived files now include `docker/tools/harness/*/package.json` + lockfiles and `docker/tools/image-inventory.json`; the Dockerfile ARG/FROM pins live in the one `docker/Dockerfile`)

Content to state (user-facing, no implementation history):
- README build: one Dockerfile; `docker build -f docker/Dockerfile --build-arg STACK=node -t ai-dev-workflow-node docker` replaces the per-variant files; `--cache-from <repository>` reuses a published build.
- README published images: a dated tag exists only for a build whose content changed; unchanged builds are not pushed; the CI input "Rebuild the images without cache".
- README layer order (one sentence: base and stack below, harness CLIs and runtime scripts on top, so a harness update downloads only those layers).
- README updates: harness pins update with every pass; core pins (everything else in the image) in a full refresh every 7 days, earlier for a security advisory (`outdated` flags npm advisories ≥ high and Node security releases) or when needed; `outdated --json` with exit codes 0/3/1/2; `update --harnesses | --core | --only`; the refresh date rebuilds the system packages; open advisories after a refresh need a decision issue.
- Skill: step 1 runs `outdated` and reads the grouping and the refresh status; act: harness (+ outside-the-image) pins every pass via `update --harnesses`; `update --core` when due or requested, plus: check release notes/advisories of the pending core updates without a feed (Debian packages, Chromium via Playwright, Azure CLI, `gh`, Docker CLI, Serena) and pull the refresh forward for an advisory affecting a component reachable from the agent runtime; the PR names which group moved and why (interval / advisory id / request); an advisory still listed as open after a refresh → a "needs a decision" issue. Replace references to `Dockerfile*` with `docker/Dockerfile` and "all three images still build" stays.

- [ ] **Step 1: Edit the three files.**
- [ ] **Step 2: Check references** — Run: `grep -rn "Dockerfile\.\(node\|dotnet\)\|freshLockfile\|pushPlan" --include=*.md --include=*.mjs --include=*.yml --include=*.sh . | grep -v node_modules | grep -v '^./docs/superpowers/\(plans\|specs\)/20\(26-0\|26-10\|26-11\)'` — Expected: no hits.
- [ ] **Step 3: Commit**

```bash
git add docker/README.md .claude/skills/dependency-update-check/SKILL.md AGENTS.md
git commit -m "docs: image layering, publish-on-change and the core refresh cadence"
```

---

### Task 6: Prove layer reuse locally with a throwaway registry

No code change; records the result for the PR description.

- [ ] **Step 1: Start a registry and a `docker-container` builder that can reach it over plain HTTP**

```bash
S=/tmp/claude-1002/s/143217794953/scratchpad   # any scratch directory
printf '[registry."localhost:5000"]\n  http = true\n' > "$S/buildkitd.toml"
docker run -d --rm --name adw-reg -p 5000:5000 registry:2
docker buildx create --name adw-reuse --driver docker-container --driver-opt network=host --buildkitd-config "$S/buildkitd.toml" --use
```

- [ ] **Step 2: Publish once** — Run: `node docker/build.mjs --tag t1 && node docker/build.mjs push --tag t1 --repository localhost:5000/adw`. Expected: three pushes (remote `latest` missing → changed).

- [ ] **Step 3: Drop the builder cache and rebuild from the registry cache**

```bash
docker buildx prune --builder adw-reuse -af
node docker/build.mjs --tag t2 --cache-from localhost:5000/adw && node docker/build.mjs push --tag t2 --repository localhost:5000/adw
```

Expected: build steps `CACHED`; push logs `localhost:5000/adw:latest unchanged; not pushed` for all three variants.

- [ ] **Step 4: Harness-only change** — temporarily bump one harness pin with `node docker/tools/inventory.mjs update --only @openai/codex` (or edit + `sync` to another published version), rebuild with `--cache-from`, push as `t3`, then compare manifests:

```bash
layers() { docker buildx imagetools inspect --raw "localhost:5000/adw:$1" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).layers.map(l=>l.digest).join("\n")))'; }
diff <(layers node-t1) <(layers node-t3)
```

Expected: identical compressed layer digests up to the node stack layer; differences only from the codex layer upward. Revert the pin bump (`git checkout docker/tools`).

- [ ] **Step 5: Clean up** — `docker buildx rm adw-reuse; docker stop adw-reg`.

- [ ] **Step 6: Note the result** (layers reused / pushed per step) for the PR description. If reuse fails, stop and report before opening the PR. After merge, repeat the comparison on Docker Hub for the first two publishes from `main` (the first one necessarily replaces every layer above the Debian base, because the layer order changed).
