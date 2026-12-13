# Dev Container Features (#143): open work and follow-ups

Running list of what is still open for #143. It collects what the execution of Plan 1 decided or found
and left for later. Update it as items are done, and delete it in the release PR once it is empty or
every remaining item has an issue.

## State (2026-12-13)

| PR | Branch | State |
|---|---|---|
| 1 | `feat/143-1-features` | merged (#149) into `feat/143-devcontainer-features`; the first GHCR publish succeeded on 2026-12-10. |
| 2 | `feat/143-2-internal` | merged (#152) into `feat/143-devcontainer-features` on 2026-12-11 (`2026-12-08-devcontainer-features-2-internal-switch.md`) |
| 3 | `feat/143-3-generator` | merged (#156) into `feat/143-devcontainer-features` on 2026-12-12 (`2026-12-08-devcontainer-features-3-generator.md`) |
| 4 | `feat/143-4-adw-e2e` | PR opened against `feat/143-devcontainer-features` on 2026-12-13 (`2026-12-08-devcontainer-features-4-adw-e2e.md`) |

The integration branch `feat/143-devcontainer-features` is pushed, with the Step 0 CI commit.

## Next steps, in order

- [x] #149: `ci.yml`'s `Container runtime` needed the core refresh #150 merged into main and main merged into the
  integration branch (the old image's node-tar CVE; nothing of #149).
- [x] Merge #149 into the integration branch. That push ran the first publish to GHCR (succeeded 2026-12-10).
- [ ] Check the first publish. The run succeeded; still to confirm what only it can show:
  - `push-base` treats GHCR's `denied`/`unauthorized` for the not yet existing `base` package as missing; a token
    without access then fails at the push. A second push of an unchanged base should log "unchanged; not pushed"
    (registry cache, as for the variant images).
  - The `paths:` scope of CVE-2026-109461 in `docker/.trivyignore.yaml` is first exercised by the Feature scan of
    the push that carries it.
  - Settled on 2026-12-09 with read-only API calls: the attestations API answers 404 for an unattested digest
    (`attestationPlan` accepts it), and `predicate_type=sbom` returns the `https://cyclonedx.org/bom` predicate that
    `actions/attest` writes, so no SBOM is attested twice.
- [x] Manual steps after the first publish: every GHCR package is public (anonymous pull checked 2026-12-11), and
  `publishedBase` is pinned to `base@sha256:deba12d8…` (`2026.12.10`). The collection metadata
  `ghcr.io/marxxxx/ai-dev-workflow:latest` can stay private. `node docker/build.mjs published` works once every
  version in `features.json` is on GHCR, i.e. after the merge of a Feature change has run `features.yml`.
- [ ] Plan 2 is merged (#152, 2026-12-11). Confirm that these are settled:
  - CVE-2026-128145 (.NET SDK 10.0.405's `dotnet-user-jwts`) is accepted in `docker/.trivyignore.yaml` until
    2027-03-11; drop the entry when an SDK with the fixed Microsoft.Bcl.Cryptography is pinned.
  - The node, dotnet and dind images were scanned locally only as a rootfs (disk space); CI runs the first
    image-mode scan of them.
  - Run the Harbor regression (`e2e-run` skill) on all three harnesses. Watch the seed hook: `adw-configure` runs
    startup hooks with a 120 s timeout, and the seed waits for Gitea; if it times out, run the seed from
    `adw-e2e-entrypoint.sh` directly.
- [x] Start Plan 3 on its own branch from the integration branch after #152 (PR 3 needs PR 2's `publishedBase` pin
  and `devcontainer-fixture`/`devcontainer-smoke`): `feat/143-3-generator`, 2026-12-11.
- [x] PR 4: full `adw e2e` trials ran on 2026-12-13 in image mode (an `init` fixture) and in compose mode (a
  migrated-shape fixture with a sidecar and a legacy home volume); results are in the PR description.

## Decisions taken during Plan 1

These were made without the maintainer. Veto any of them and the listed cost is the rework.

| # | Decision | Cost if wrong |
|---|---|---|
| R1 | Version sync, drift check and `features.json` cover only Feature dirs that contain a `devcontainer-feature.json`. | small refactor of `inventory.mjs` |
| R2 | Task 4 shipped a stub `adw-configure` that Task 5 replaced. | none |
| R3 | The ownership-repair scenarios assert the user named in `/usr/local/share/adw/remote-user`; the tests write `dev` there. | the uid≠1000 case runs as root rather than as dev (same code path) |
| R4 | Per-harness Serena args/contexts: today's `docker/launch-agent.mjs` values win where the plan differed. | low |
| R5 | All Features reset to 1.0.0 before the first publish. | none |
| R6 | OpenCode 2.4.4 has no `mcp remove`, so removing a managed MCP server edits the global config with jsonc-parser. | low |
| R7 | `featureHash` skips `node_modules`, so a local `npm ci` changes no version. | low |
| R8 | Feature sources keep the GHCR `installsAfter` id. `features/run-tests.mjs` rewrites it to `./<id>` in a temp copy, so tests never need GHCR. | one small script; the real GHCR ids are first exercised after publish |
| R9 | The Debian check sits only in install scripts that use apt/dpkg; npm-only Features check Node ≥ 24 only. | copy a 4-line guard |
| R10 | No `build-output-rebuild` scenario. The plan names it but never describes it; surviving a Rebuild Container is a manual release check. | one scenario later |
| R11 | The proxy-env scenario proves every download step of every Feature, not only the first. | longer CI run |
| R12 | Plan 1 Task 14 Step 4 (open the PR, watch CI) was left to the maintainer. | CI-only failures surface late (see Next steps) |

Also open to veto: `docker/.trivyignore.yaml` accepts CVE-2026-109461 (msal-node 5.6.0, azure-cli Feature)
until 2027-03-01. Its statement that only the Entra login path is affected was not verified.

## Carry to Plan 3 (generator)

Folded into Plan 3 on 2026-12-11: `localizeFeatures` (Task 10), the compose-shape mask advice (Task 6), the workspace
default and `ADW_WORKSPACE` docs (Tasks 1 and 11), `importLegacyHome` (Task 6), the login-shell PATH (Task 6, reproduce
first), the dogfood migration incl. `AGENT_TOOLSTACK_ONLY` (Tasks 7 and 10), the certificates test (Task 2; the full
TLS-inspecting proxy stays a manual release check). Not folded in: the toolstack `install.sh` home-link parents (only
matters when a nested home entry is added). Delete each item below once its task is done.

- `localizeFeatures` (Task 9): the same `installsAfter` rewrite as in Plan 2; reuse `copyFeatures`.
- The `check-host-artifacts` recipe now names a `devcontainer.json` mount `adw-nm-${devcontainerId}-<slug>`, the name
  Task 1 generates. A compose-shape project masks in `.devcontainer/compose.yml` (`deps-<slug>`) instead; decide
  whether adw-configure should tell the two apart.
- Workspace default: the toolstack entrypoint assumes `/workspace` unless `ADW_WORKSPACE` is set (`entrypoint.sh`,
  `workspace-mounts.mjs`); adw-configure finds the workspace through `ADW_WORKSPACE`, the git toplevel or the cwd.
  A plain devcontainer mounts the project at `/workspaces/<name>`, where a nested mask then stays root-owned. The
  generated `devcontainer.json` sets `/workspace`; document `ADW_WORKSPACE` for people who use the Features without
  adw (a toolstack `containerEnv` of `${containerWorkspaceFolder}` may do it, untested).
- Before the manual "logins survive migration" check: `runtime.mjs` `importLegacyHome` skips a whole entry whose
  target is not empty and sets its done flag even after a failed copy. Anything written to `~/.claude/` before
  postStart (the VS Code Claude extension, say) loses the old `.credentials.json`. Copy per file without overwriting,
  and set the flag only when every entry copied.
- A login shell (`bash -l`) resets PATH (Debian `/etc/profile`), so the harness CLIs are not on PATH there: the
  Features set PATH only through `containerEnv`. Check devcontainer `userEnvProbe` and VS Code terminals, and consider
  a `/etc/profile.d` snippet in toolstack.
- This repo's own `.adw/compose.yml` (dogfood container) still sets `AGENT_TOOLSTACK_ONLY` and masks
  `docker/tools/node_modules`; migrate it with `upgrade`.
- toolstack `install.sh` hardcodes the three home-link parents (`.local`, ...) it chowns. A new nested home entry
  would bring back the root-owned parent bug: create every ancestor in the loop.
- The proxy-env scenario covers a CONNECT-only proxy. A TLS-inspecting proxy with a company CA (both real consumers)
  is untested; Plan 3 brings the certificates Dockerfile, so the test belongs there.

## From PR 4 (adw e2e)

- Compose mode runs `adw-configure` twice at once: the toolstack entrypoint at container start and the
  `postStartCommand`. The second run warns "MCP server … exists and is not managed by adw" because the first has not
  written `managed.json` yet; the end state is right. Likely the same for `./adw.sh` in compose mode. Serialize the
  two (a lock in the state dir) or skip the entrypoint's run when a `postStartCommand` follows.
- The fake `tea` of the e2e layer accepts any flag. An agent that guessed `tea pulls create --draft` (the gitea
  include says tea has no draft flag and uses a `WIP:` title) got a PR recorded as not draft; a real `tea` without
  the flag would have failed and let it correct itself. Reject unknown `pulls create` flags with tea's error.
- A committed `.adw/e2e/<ticket>/` (answers, acceptance criteria) reached the agent's clone; the codex agent of the
  PR 4 compose-mode run listed `acceptance.md`, so that run's 7/7 acceptance is not a clean result. The sandbox now
  drops `.adw/e2e/` from the trial's tree, but the base commit stays in the clone's history (`git show <base>:…`).
  Closing that needs a base without the store (a rewritten base commit or a shallow, history-free clone).
- `devcontainer build` in compose mode (the project image of `adw e2e`) leaves a
  `docker-compose.devcontainer.build-*.yml` in `/tmp/devcontainercli-<user>/` (build args only, no secrets); pass a
  private `--user-data-folder` there too if it accumulates.
- The image-mode `docker run` of a trial container carries the project's resolved `containerEnv` values
  (e.g. `CONTEXT7_API_KEY`) in its argv, exactly like `./adw.sh`; a series-level decision.
- Deferred minors of the PR 4 reviews (non-blocking, see the PR description): attached `-p3000:3000` in `runArgs`;
  unquoted checkout path in the per-container compose file; `${containerWorkspaceFolder}` mount targets; HOME assumes
  remote user `dev`; a timed-out verifier keeps running until its container goes; the own-tests container lives
  until the trial ends; `projectExec` runs `up` once per copied login; `ticket-import` wraps an interrupt as a failed
  import; `cleanupSetup`'s unused `d`; renamed fixed-name volumes start empty in trials.

## Test scenarios before the release

- OpenCode showed Serena as `failed` in a dev container (reported 2026-12-13; project and moment unknown). Not
  reproduced: in the WorkLog container (published Features, toolstack 1.0.6, OpenCode 2.4.4) `opencode mcp list` shows
  `serena connected` (21 tools, 4.3 s), and no OpenCode log in any `adw-state-*` volume on the dev machine records a
  Serena failure (Dursthelfer: 5.5–9 s). OpenCode's default MCP startup timeout is 30 s; Serena answers `tools/list`
  in 1.4 s when run alone. Ruled out: the registration (`opencode.json` holds the right command, `SERENA_HOME` and
  the `{env:…}` .NET variables, all set by `dotnet-stack`) and an empty `SERENA_HOME` (Serena still starts, but
  degraded: `agent_interface: REPL`, 2 tools). Scenario at the end of #143, for a Node and a .NET project:
  1. `./adw.sh rebuild`, then start `opencode` in the container at once (before and after `postStartCommand`
     finished), and once from a VS Code terminal of the same container.
  2. Open the MCP status in the TUI and run `opencode mcp list`; on `failed`, keep
     `~/.local/share/opencode/log/opencode.log` (`mcp connect failed` lines) and the newest
     `~/.cache/ai-dev-workflow/serena/logs/*/mcp_*.txt`.
  3. With Claude Code and Codex running in the same container: each starts its own Serena on the same
     `serena_config.yml`, which Serena rewrites at every start ("Legacy configuration was migrated").
  A first, cold `opencode mcp list` printed "No MCP servers configured" while it started the background service; the
  second call listed all three. Unrelated to the failure but seen: the pinned Serena logs that the OpenCode context
  `ide-assistant` is deprecated and now named `claude-code` (`features/src/serena/install.sh`).

## Release PR

- Stale code-scanning categories `container-image/{generic,node,dotnet}/` from the Docker Hub scans: close their
  alerts.
- User docs (`docker/README.md:157`) name the integration branch. Drop that wording when the branch goes.
- Add a `paths:` filter to `.github/workflows/features.yml`, so it runs only when its inputs change (`features/**`,
  `docker/base/**`, `docker/build.mjs`, `docker/scan.mjs`, `docker/.trivyignore.yaml`, `docker/tools/**`,
  `agent-src/config/features.json`, the workflow). A filtered required check stays pending on PRs outside it.
- The base image now reuses its published layers, so its `apt-get upgrade` layer refreshes only when the pinned
  `FROM` digest changes or a build runs without cache. Give the base the variants' refresh path (nightly scan, core
  refresh) before the old image goes.

## Deferred findings (non-blocking)

The reviews of Plan 1 found these and judged none of them blocking. Fix them when you touch the code, or
open an issue when one starts to matter. Verified against the code on 2026-12-09: disproved items were removed, and
fixed ones are listed at the end.

**Behaviour**
- The serena Feature leaves a 144 MB `/root/.cache/uv` in every image. Its `filelock` copy is a hardlink of the accepted
  `opt/uv` path, so the scan gate passes only because image mode reads a hardlink once. Clean the uv cache in
  `features/src/serena/install.sh` (bumps the version).
- `docker/.trivyignore.yaml`: the azure-cli Python entries CVE-2026-69247, -69249, -118669, -97687, -97689 match
  nothing in the Feature-built images; they expire 2027-01-04, let them lapse.
- PATH repeats `/opt/agent-tools/node_modules/.bin` about 7 times after the entrypoint chain (each Feature's
  `containerEnv` prepends it); cosmetic.
- adw-configure rewrites Codex's `config.toml` through smol-toml and loses its comments. The old launcher
  behaves the same.
- toolstack `install.sh` (build time only): `install -d` re-modes an existing home directory (0700 → 0755). It also
  `rm -rf`s a pre-existing `~/.config/gh` (and similar) on a foreign base before linking it into the state volume.
  dotnet-stack does the same.
- The toolstack entrypoint repairs ownership only where the root of a tree is foreign. A root-owned file inside a
  state volume the user owns (from `docker exec -u root … adw-configure`) stays; managed.json then reads as broken.
- `configure.mjs`:
  - read errors (EACCES) are reported as "not valid JSON" (the real error is appended).
  - If the state dir is unwritable, or the first run is interrupted, the CLI adds happen but are not recorded;
    those servers are then the user's forever. Taking over an unmanaged entry that equals the desired one covers all
    three causes.
  - `atomicWrite` replaces a dangling file-level symlink with a regular file.
  - adw owns its names while the Feature is installed: a user's edit of a managed entry is replaced, and removing
    the Feature also deletes such an edited entry (plan-mandated).
  - The 120 s timeout per call (CLIs, startup hooks, git) can stall postStart, which `devcontainer up` waits for.
  - OpenCode: only one of `opencode.json` / `opencode.jsonc` is read; with both present, a user's server in
    `.jsonc` gets a duplicate in `.json`.
- plugins:
  - `safe.directory --replace-all` wipes the user's other entries (parity with today).
  - A reinstall after a Feature update re-enables a plugin the user disabled; OpenCode re-adds a removed plugin
    path on every start.
  - OpenCode logs a reinstall that changed nothing.
- serena:
  - the Roslyn step runs `python3 -m zipfile` (fails loudly without python3; the venv's own Python would do).
  - The uv version check is a substring match.
- `dotnet-install.sh` is not pinned by hash (as today).
- The harness Features record a dist-tag version as the tag, not the resolved version.
- toolstack `install.sh:43` guards a pins.env that toolstack does not have: dead code, delete it.

**Tests**
- `devcontainer features test` builds its autogenerated test image from every `-f` id and runs every listed
  Feature's `test.sh`, scenarios and duplicate test; scenarios copy local Features whether listed or not. So the
  `features` column of the CI matrix (comment at `features.yml:28-30`) only multiplies work: toolstack's tests run
  in 11 rows, the serena row also runs dotnet-stack's. One id per row would end the next two items too; checks that
  need toolstack (`dotnet-stack/test.sh`'s state links) then move into a scenario.
- `toolstack/test.sh` asserts that adw-configure "writes nothing". It fails in an image that combines
  toolstack, a harness and an MCP marker Feature. No CI row combines them today.
- Most CI rows include toolstack, so only the `_global/without-toolstack` scenario proves the PATH contract.
- proxy-env:
  - phase 2 prints but does not assert the proxy request count (the `--internal` network already fails a bypass).
  - There is a proxy startup race (wait for the listening line).
  - The one-time retry is not recorded in the pass line.
  - `NAMES_PROXY` also matches `127.0.0.1:9xxx`.
- `build-output.sh`: "packages restored" passes on an empty dir (the test app has no PackageReference).
- Local test runs leave the named state/dind/dotnet volumes behind (the CLI removes containers without `-v`).
  Never clean up by an `adw-*` prefix: that hits real project volumes.
- The scenarios hardcode `ai-dev-workflow-base:test` (21 places); `-i` reaches only the autogenerated test, so a
  stale local `:test` gives mixed-image results.
- `features/install-validation.test.mjs` runs `install.sh` on the host. If validation regressed and the run
  is root, it would install into `/opt`. Guard it with a stub npm on PATH.
- `hello-world`/`nginx` pulls need Docker Hub (rate limits); `mirror.gcr.io/library/...` avoids that.
- Untested paths:
  - `runUpdate` changing `publishedBase` (and so `features.json.base`), the documented post-publish step;
  - `run-tests.mjs` drops `result.error` on a spawn failure (exit 1, no message).
- Nothing compares the CI matrix with `FEATURE_IDS` and the `features/src` dirs: a new Feature without a row is
  published untested.

**Code quality**
- Duplicated code and lists:
  - `install.sh`/`test.sh` are ~90% the same across the three harnesses;
  - the Debian/Node guard blocks are duplicated;
  - `HOME_ENTRIES` vs the install.sh paths;
  - `isObject` is defined in `configure.mjs`, `harness-config.mjs` and `plugins.mjs`.
- In `docker/build.mjs`, `pushBase`, `buildBase` and `baseArgs` repeat parts of the existing build/push code.
- `inventory.mjs`:
  - `syncFeaturesConfig` also syncs versions, which the name hides;
  - `featureHash` ignores mode bits: a commit that only changes `chmod +x` bumps no version, so it never ships.
    Adding mode bits after the first publish bumps every Feature with an executable file;
  - a symlink in a Feature dir is hashed as a file (a dir link throws);
  - a missing root file reads as `''` and gives an unclear `replaceLine` error.
- dotnet-stack `install.sh` runs `touch`/`grep` on every loop iteration, and its owned-mounts `echo` is not
  deduplicated.
- Docs: the dotnet-stack README should say that the static `SSL_CERT_DIR` and the hook's `$HOME` path are one
  directory (the hook prepends the literal `$HOME/.aspnet/...`, which matches only the remote user's home).
- `IMAGE_VARIANT` is set by both node-stack and dotnet-stack with no order between them (only one stack per project).

**Fixed on 2026-12-09 (#149)**
- docker-in-docker: the entrypoint stops waiting as soon as dockerd exits (it waited 30 s in every container without
  privileges, such as Plan 4's judge runs of a dind project).
- serena logs when no dotnet is on PATH, instead of skipping Roslyn and the dotnet env vars silently.
- The `check-host-artifacts` recipe named `.adw/compose.yml`; it now names a `devcontainer.json` mount.
- The base image builds with the published base as registry cache, so an unchanged base is not republished on
  every push (each push used to give a new digest and move `:latest` past the `publishedBase` pin).
- `features.yml` publishes with an explicit `oci-registry`/`features-namespace`, without repo tagging (no
  `contents: write`), and in one concurrency group for both branches.
- `inventory.mjs check` reports a `versions.json` entry without its Feature, and `sync` removes it.
- CVE-2026-109461 is accepted for `azure-cli/package-lock.json` only; the `purls` scope had extended the image's own
  entry for the same CVE to 2027-03-01.

## Task 6 findings (2026-12-11)

- Login-shell PATH: reproduced with `docker run --user dev ai-dev-workflow:latest bash -lc 'command -v claude adw-configure'`
  (Debian's `/etc/profile` resets PATH; only `/usr/local/bin/adw-configure` was found). Not checked under
  `devcontainer exec` (whether `userEnvProbe` already restores PATH) or in a VS Code integrated terminal. The
  `/etc/profile.d` snippets are harmless if it does. The dotnet-stack Feature scenario passed locally on 2026-12-12
  (`node features/run-tests.mjs -f dotnet-stack -i ai-dev-workflow-base:latest`), including its login-shell check.
