# Dev Container Features hardening (#161) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the #161 findings that are cheap and matter for stability and developer experience, document the
intended behaviour behind three more, and leave the rest (see "Not done").

**Architecture:** Small, local changes in the toolstack runtime (`features/src/toolstack/lib/*.mjs`, `bin/adw-configure`)
with unit tests, and in the Feature install scripts (toolstack, dotnet-stack, serena, claude-code, codex, opencode)
with Dev Container Feature test scenarios. Feature versions follow their content hash (`inventory.mjs sync`).

**Tech Stack:** Node 24 builtins, bash, `devcontainer features test` via `node features/run-tests.mjs`.

**Spec:** issue #161 plus the evaluation agreed on 2026-12-14 (summarized under "Decisions" below). Work happens on
`feat/143-5-followups` (PR #164), without agent-dev.

## Decisions (the spec)

Do:
1. `adw-configure` run as root while `remote-user` names another user refuses with a clear message and exit 1
   (cause of the root-owned `managed.json`; the entrypoint repair stays root-of-tree only).
2. A `managed.json` that cannot be *read* (EACCES, EISDIR, …) says so; "not valid JSON" only for a parse error.
3. `planMcp` adopts an existing, unmanaged entry that equals the desired definition (`entryMatches`): no action, no
   warning, recorded in `managed`.
4. `safe.directory`: nothing to do when `--get-all` lists the workspace or `*`; else `--add` (never `--replace-all`).
5. toolstack and dotnet-stack install: an existing home directory (and an existing directory between home and a link)
   keeps its mode; only ownership is set. Existing content of a linked path (dir or `~/.claude.json` file) is copied
   into the state tree before the path is replaced by the link.
6. serena: the Roslyn unzip uses the Serena venv's Python (`/opt/uv/tools/serena-agent/bin/python`); the uv version
   check is an exact match.
7. claude-code, codex, opencode: `harness/<name>.json` records the resolved installed version, not a dist-tag.
8. OpenCode: a plugin revision change is no action (OpenCode's entry is only the path), so nothing is logged.

Document (behaviour unchanged): adw owns the names it registers while the Feature is installed (an edit is replaced,
removing the Feature removes the entry); a Feature update reinstalls Superpowers, re-enabling a disabled plugin, and
OpenCode gets the path back on every start (opt out by removing the superpowers Feature); adw rewrites Codex's
`config.toml` without its comments when it changes something there.

Not done (stay in #161 as won't-fix, or move): PATH duplicates, 120 s timeout, dangling file symlink in `atomicWrite`,
OpenCode `.json` + `.jsonc`, the five azure-cli Trivy entries (lapse 2027-01-04). `dotnet-install.sh` hash and the
unverified `astral.sh/uv` install script of the serena Feature go to #138.

## Global Constraints

- Zero new dependencies; Node builtins only (toolstack may use its existing smol-toml / jsonc-parser).
- LF line endings. Never hand-edit derived pins (`features/versions.json`, `agent-src/config/features.json`): run
  `node docker/tools/inventory.mjs sync`, then `check`.
- `adw-configure` without `--register-only` keeps exiting 0 on a harness failure (container start never blocked);
  the root refusal (Decision 1) is the exception: it is a misuse, not a start.
- Upgrade path: `npx @strobl_dev/adw@<new> upgrade` moves the Feature pins (`pins.mjs`); no new code needed.
- E2E: no `agent-dev` contract changes; coverage is unit tests plus Feature test scenarios.

## Review Focus

- `remote-user` file missing or empty (toolstack not installed alongside): `adw-configure` as root must not refuse.
- `remote-user` is `root` (scenarios with `remoteUser: root`, e.g. `dotnet-stack/build-output-owner`): runs normally.
- `safe.directory` list with several lines, one of them the workspace: no write at all.
- A pre-existing `~/.claude` in the image that is already a symlink (rebuild of an image that layers on an adw image):
  must not be copied into itself; only real directories/files are copied.
- Adopting an unmanaged entry must not adopt one that merely shares the name (differs): that still warns.

---

### Task 1: planMcp adopts an identical unmanaged entry

**Files:**
- Modify: `features/src/toolstack/lib/configure.mjs` (`planMcp`, ~line 136)
- Test: `features/src/toolstack/lib/configure.test.mjs`

**Interfaces:** `planMcp({ harness, desired, current, managed }) -> { actions, managed, warnings }` unchanged.

- [ ] **Step 1: Write the failing tests** (next to the planMcp tests, ~line 303)

```js
test('planMcp: an unmanaged entry equal to the desired one is adopted, without an action or a warning', () => {
  const r = planMcp({ harness: 'claude', desired: { playwright: def }, current: { playwright: { ...def, extra: 1 } }, managed: {} });
  assert.deepEqual(r.actions, []);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.managed, { playwright: defHash(def) });
});

test('configure: a server registered before managed.json was written is adopted, not warned about', t => {
  // first start, then delete managed.json (lost record / unwritable state on the first run), then start again
  // expect: second result.warnings has no "not managed by adw", managed.json lists playwright for all three harnesses,
  // and fake.calls of the second start contain no mcp add/remove.
});
```

The existing test "a same-named entry adw does not manage is left alone with a warning" (line 303) must keep passing:
make sure its `current` entry differs from `def` (adjust the fixture if it happens to be equal).

- [ ] **Step 2: Run** `node --test --test-name-pattern "adopted" features/src/toolstack/lib/configure.test.mjs` → FAIL.
- [ ] **Step 3: Implement**: in `planMcp`, before the not-managed warning branch, an unmanaged entry for which
  `entryMatches(current[name], def)` holds falls through to `next[name] = hash` with no action.
- [ ] **Step 4: Run** `node --test features/src/toolstack/lib/configure.test.mjs` → all PASS.
- [ ] **Step 5: Commit** `fix(toolstack): adopt an unmanaged MCP entry that equals adw's (#161)`.

### Task 2: managed.json read errors and the root refusal

**Files:**
- Modify: `features/src/toolstack/lib/configure.mjs` (`loadManaged`; new export `rootRefusal`)
- Modify: `features/src/toolstack/bin/adw-configure` (call `rootRefusal` before `configure`)
- Modify: `features/src/toolstack/README.md` (one sentence: run it as the remote user)
- Test: `features/src/toolstack/lib/configure.test.mjs`

**Interfaces:**
- Produces: `export const REMOTE_USER_FILE = '/usr/local/share/adw/remote-user'` and
  `export function rootRefusal({ uid: number, remoteUser: string | undefined }) -> string | null` in `configure.mjs`.

- [ ] **Step 1: Write the failing tests**

```js
test('rootRefusal: root refuses when remote-user names another user, never otherwise', () => {
  assert.match(rootRefusal({ uid: 0, remoteUser: 'dev' }), /as root.*dev.*docker exec -u dev/s);
  assert.equal(rootRefusal({ uid: 0, remoteUser: 'root' }), null);
  assert.equal(rootRefusal({ uid: 0, remoteUser: undefined }), null);
  assert.equal(rootRefusal({ uid: 0, remoteUser: '' }), null);
  assert.equal(rootRefusal({ uid: 1000, remoteUser: 'dev' }), null);
});

test('configure: an unreadable managed.json says it cannot be read, not that it is invalid JSON', t => {
  // state/managed.json created as a directory (EISDIR works without root, unlike chmod 000 under a root test run)
  // expect: result.failed[0] matches /managed\.json could not be read/ and does not match /not valid JSON/
});
```

- [ ] **Step 2: Run** them → FAIL.
- [ ] **Step 3: Implement**
  - `loadManaged`: read in its own try; on error throw
    `` `${file} could not be read (${error.message}); nothing was registered` ``. Parse errors keep today's message.
  - `rootRefusal`: `null` unless `uid === 0 && remoteUser && remoteUser !== 'root'`; else the message
    `` `runs as root, but the harness configs belong to ${remoteUser}: run it as that user (docker exec -u ${remoteUser} …, or devcontainer exec)` ``.
  - `bin/adw-configure`: after argument parsing, read `REMOTE_USER_FILE` (trimmed; missing file → `undefined`), and on a
    refusal print `adw-configure: <message>` to stderr and `process.exit(1)`.
  - README (toolstack), after the `--register-only` paragraph: "`adw-configure` runs as the remote user; started as root
    for another remote user it refuses (files it wrote as root would lock that user out)."
- [ ] **Step 4: Run** `node --test features/src/toolstack/lib/configure.test.mjs` → PASS.
- [ ] **Step 5: Commit** `fix(toolstack): adw-configure refuses root for another user; name unreadable managed.json (#161)`.

### Task 3: safe.directory keeps the user's entries

**Files:**
- Modify: `features/src/toolstack/lib/configure.mjs` (`advisories`, ~line 323)
- Test: `features/src/toolstack/lib/configure.test.mjs` (`fakeGit` ~line 111, test ~line 658)

- [ ] **Step 1: Update `fakeGit`** so `--add` appends a line and `--replace-all` overwrites (as git does), then write tests:

```js
test('configure: safe.directory is added next to the user\'s entries, and left alone when listed or *', t => {
  // .gitconfig-safe = '/other\n' → after configure: '/other\n/work\n', last git call ['git','config','--global','--add','safe.directory','/work']
  // .gitconfig-safe = '/other\n/work\n' → only the --get-all call
  // .gitconfig-safe = '*\n'            → only the --get-all call
});
```

  Change the expectation at line 677 from `--replace-all` to `--add`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**: split `stdout` into trimmed lines; return when it includes `workspace` or `'*'`; else
  `git config --global --add safe.directory <workspace>`.
- [ ] **Step 4: Run** the file → PASS.
- [ ] **Step 5: Commit** `fix(toolstack): add safe.directory instead of replacing the user's entries (#161)`.

### Task 4: no OpenCode plugin action for a revision change

**Files:**
- Modify: `features/src/toolstack/lib/plugins.mjs` (`planPlugins`, line 65)
- Test: `features/src/toolstack/lib/plugins.test.mjs`

- [ ] **Step 1: Write the failing test**

```js
test('planPlugins: opencode has nothing to do for a new revision of an installed plugin', () => {
  // markers: superpowers revision 'bbb'; managed: same plugin with revision 'aaa'; installed: new Set([plugin.path])
  // expect: actions [], managed.superpowers.revision === 'bbb'
});
```

- [ ] **Step 2: Run** `node --test features/src/toolstack/lib/plugins.test.mjs` → FAIL.
- [ ] **Step 3: Implement**: the `reinstall` branch applies only when `harness !== 'opencode'`.
- [ ] **Step 4: Run** plugins and configure tests → PASS (the opencode test at configure.test.mjs:521 must still pass).
- [ ] **Step 5: Commit** `fix(toolstack): no OpenCode reinstall for a new plugin revision (#161)`.

### Task 5: install keeps the home mode and moves existing config into the state tree

**Files:**
- Modify: `features/src/toolstack/install.sh` (lines 67–90), `features/src/dotnet-stack/install.sh` (lines 153–161)
- Create: `features/test/toolstack/foreign-home/Dockerfile`, `features/test/toolstack/foreign-home.sh`
- Modify: `features/test/toolstack/scenarios.json`

- [ ] **Step 1: Write the failing scenario**
  - `foreign-home/Dockerfile`: `FROM ai-dev-workflow-base:test`, then as one `RUN`: `chmod 0700 /home/dev`, create
    `/home/dev/.config` with mode 0700, `/home/dev/.claude/settings.json` = `{"fromImage":true}`,
    `/home/dev/.config/gh/hosts.yml` = `github.com: {}`, `/home/dev/.claude.json` = `{"fromImage":true}`,
    `chown -R dev:dev` on those.
  - scenario `foreign-home`: `remoteUser: dev`, `features: { toolstack: {} }`, `build.dockerfile: Dockerfile`
    (as `nested-mask-owner`).
  - `foreign-home.sh` checks: `stat -c %a ~` is `700`; `stat -c %a ~/.config` is `700`; `~/.claude` is a link into the
    state and `~/.claude/settings.json` contains `fromImage`; same for `~/.config/gh/hosts.yml` and `~/.claude.json`;
    the copied files are owned by dev.
- [ ] **Step 2: Run** `node features/run-tests.mjs` with the filter for this scenario (see the script's usage) → FAIL.
- [ ] **Step 3: Implement** in toolstack `install.sh`
  - `$REMOTE_HOME`: create with `install -d -o -g -m 0755` only when missing; `$STATE` and `$STATE/home` as today.
  - `owned_dirs`: an existing directory gets `chown "$REMOTE_USER:$REMOTE_GROUP"` only; a missing one `install -d … -m 0755`.
  - Before `rm -rf "$REMOTE_HOME/$rel"`: when it is a directory and not a link, `cp -a "$REMOTE_HOME/$rel/." "$STATE/home/$rel/"`
    and `chown -R "$REMOTE_USER:$REMOTE_GROUP" "$STATE/home/$rel"`. Same for `~/.claude.json` as a regular file
    (`cp -a` to `$STATE/home/.claude.json`, chown) before its `rm -f`.
  - dotnet-stack `install.sh`: same home rule for `$REMOTE_HOME` and the same copy before `rm -rf` for `.aspnet`, `.pki`.
- [ ] **Step 4: Run** the toolstack scenarios (`foreign-home`, `test`, `nested-mask-*`, `state-owner-repair`) and
  `_global/foreign-base` → PASS. dotnet-stack: run `build-output` (one SDK install) → PASS.
- [ ] **Step 5: Commit** `fix(toolstack,dotnet-stack): keep the home mode, move image config into the state volume (#161)`.

### Task 6: serena build steps

**Files:**
- Modify: `features/src/serena/lib/serena-roslyn.mjs` (`provision` signature and CLI), `features/src/serena/install.sh`

**Interfaces:** `provision(sourceFile, destination, python, platformId = \`linux-${process.arch}\`)`; CLI
`serena-roslyn.mjs <csharp_language_server.py> <destination> <python>` (usage message names all three).

- [ ] **Step 1: Implement** (wiring only, no unit test per the TDD workstyle): `run(python, ['-m', 'zipfile', …])`;
  `install.sh` passes `/opt/uv/tools/serena-agent/bin/python`; replace `uv --version | grep -F` with an exact compare
  of the second field of `uv --version` against `$UV_VERSION`, failing with
  `adw serena: expected uv $UV_VERSION, got <x>`.
- [ ] **Step 2: Run** `node --test features/src/serena/lib/*.test.mjs` and the Feature scenario `serena/serena-dotnet` → PASS.
- [ ] **Step 3: Commit** `fix(serena): unzip Roslyn with the Serena venv's Python; exact uv version check (#161)`.

### Task 7: harness Features record the resolved version

**Files:**
- Modify: `features/src/{claude-code,codex,opencode}/install.sh` (the `INSTALLED=` lines)
- Modify: `features/test/claude-code/scenarios.json`; Create: `features/test/claude-code/dist-tag.sh`

- [ ] **Step 1: Write the failing scenario** `dist-tag`: base image, `remoteUser: dev`, `toolstack` + `claude-code`
  with `"version": "latest"`. `dist-tag.sh`: recorded `version` matches `^[0-9]+\.[0-9]+\.[0-9]+` and
  `claude --version` contains it.
- [ ] **Step 2: Run** it → FAIL (records `latest`).
- [ ] **Step 3: Implement**: after either install branch,
  `INSTALLED="$(node -p 'require(process.argv[1]).version' "$PREFIX/node_modules/$PACKAGE/package.json")"` in all three.
- [ ] **Step 4: Run** `claude-code/dist-tag`, `claude-code/version-option`, `codex/version-option`,
  `opencode/version-option` → PASS.
- [ ] **Step 5: Commit** `fix(features): harness info records the resolved version, not a dist-tag (#161)`.

### Task 8: docs, versions, wrap-up

**Files:**
- Modify: `features/src/toolstack/README.md`, `features/src/superpowers/README.md`
- Modify (derived, via sync): `features/versions.json`, the Features' `devcontainer-feature.json` versions,
  `agent-src/config/features.json`
- Modify: `docs/superpowers/plans/2026-12-08-devcontainer-features-followups.md` (PR 5 row: #161 hardening done)

- [ ] **Step 1: Docs** (no tests): toolstack README, new paragraph after the registration one: adw owns the MCP server
  names it registers while the Feature is installed (a hand edit is replaced, removing the Feature removes the entry);
  when it changes Codex's `config.toml` it rewrites the file without comments. superpowers README: a Feature update
  reinstalls the plugin (a disabled one is enabled again), OpenCode gets the path back on every start; to opt out,
  remove the Feature.
- [ ] **Step 2: Sync** `node docker/tools/inventory.mjs sync && node docker/tools/inventory.mjs check` → exit 0.
- [ ] **Step 3: Verify** `npm test` and `npm pack --dry-run` (no lib list change expected) → PASS.
- [ ] **Step 4: Commit** `docs(features): ownership of registered entries; bump Feature versions (#161)`.
- [ ] **Step 5: Push** to PR #164; comment on #161 (done items, won't-fix with reasons) and close it; comment on #138
  (serena's unverified `astral.sh/uv` install script; prefer the SDK tarball + SHA-512 over `dotnet-install.sh`).
