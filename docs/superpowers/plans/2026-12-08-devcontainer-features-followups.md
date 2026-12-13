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
| 4 | `feat/143-4-adw-e2e` | merged (#157) into `feat/143-devcontainer-features` on 2026-12-13 (`2026-12-08-devcontainer-features-4-adw-e2e.md`) |
| 5 | `feat/143-5-followups` | this list, branched from the integration branch on 2026-12-13 |

Every item below was checked against the code of the integration branch on 2026-12-13 (after #157): done items were
removed, stale wording was corrected.

## Next steps, in order

- [ ] Work through this list on `feat/143-5-followups`: fix what the release needs, open issues for the rest.
- [ ] Run the manual release checks of the overview (`2026-12-08-devcontainer-features-overview.md`) and the test
  scenarios below.
- [ ] Release PR (see below).

Settled on 2026-12-13 and removed from this list: the first-publish checks (a push of an unchanged base logged
"`base:latest` unchanged; not pushed"; the Feature scan with the `paths:` scope of CVE-2026-109461 passed; the
attestation checks), the CI image-mode scans of the node, dotnet and dind images (#157 uploaded all five categories),
and the Harbor regression on the Feature-built images (claude-code `2026-12-11T1101Z`, codex `2026-12-11T1300Z`,
opencode `2026-12-11T1435Z`: every acceptance criterion passed in all six trials).
Done earlier: every GHCR package is public (the collection metadata `ghcr.io/marxxxx/ai-dev-workflow:latest` can stay
private) and `publishedBase` is pinned. `node docker/build.mjs published` works once every version in `features.json`
is on GHCR, i.e. after the merge of a Feature change has run `features.yml`.

Still to watch:

- CVE-2026-128145 (.NET SDK 10.0.405's `dotnet-user-jwts`) is accepted in `docker/.trivyignore.yaml` until
  2027-03-11; drop the entry when an SDK with the fixed Microsoft.Bcl.Cryptography is pinned.
- #154: the OpenCode run of `2026-12-11T1435Z` read 0 MCP calls, `e2e_performed` and `show_me_read` because the
  metrics did not read OpenCode 2.4.4's `session_part`. The fix is on the integration branch (df0e7a9); one OpenCode
  Harbor run (`e2e-run`) confirms it end to end and closes #154. The same fix is open against `main` as #155 (see
  Release PR).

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

## Left from Plan 3 (generator)

Plan 3 did the rest of what was carried to it: `localizeFeatures` (`docker/devcontainer-fixture.mjs`), both mask
recipes in `check-host-artifacts`, the `ADW_WORKSPACE` docs (toolstack README "Without adw"), the per-file
`importLegacyHome`, the `/etc/profile.d` PATH snippets, the dogfood migration and the certificates test
(`docker/tests/devcontainer-certs.mjs`).

- toolstack `install.sh:69,72` still hardcodes the home-link parents (`.config`, `.local`, `.local/share`). The loop
  now creates each entry's direct parent, but not every ancestor: a deeper new home entry would bring back the
  root-owned parent bug. Create every ancestor in the loop.
- The toolstack README documents `"containerEnv": { "ADW_WORKSPACE": "${containerWorkspaceFolder}" }` for people who
  use the Features without adw. Nothing proved it on a plain `devcontainer up` (Plan 3 Task 11 asked for that). Try
  it once with a `/workspaces/<name>` project and a nested mask.
- This repo's own `.devcontainer/devcontainer.json` still mounts `ai-dev-workflow_deps-docker-tools` at
  `/workspace/docker/tools/node_modules`. `docker/tools` has no `package.json` any more (only `docker/tools/build/`,
  which has its own mask): drop the mount.
- The TLS-inspecting proxy with a company CA stays a manual release check (overview).

## From PR 4 (adw e2e)

- An `adw e2e` trial container in compose mode runs `adw-configure` twice at once: the e2e layer's `ENTRYPOINT`
  (`e2e/local/image/adw-e2e-entrypoint.sh:15`, which the compose override keeps) and the toolstack
  `postStartCommand`. The second run warns "MCP server … exists and is not managed by adw" (`configure.mjs:145`)
  because the first has not written `managed.json` yet; the end state is right. `./adw.sh` is not affected: the
  toolstack entrypoint does not run `adw-configure`, and neither the base image nor the certificates `Dockerfile`
  sets an `ENTRYPOINT`. Skip the e2e entrypoint's run when a `postStartCommand` follows, or serialize `adw-configure`
  (a lock in the state dir).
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
  import; `cleanupSetup` lost its `d` parameter but `cli.mjs:184,188` and `setup.test.mjs:390` still pass it;
  renamed fixed-name volumes start empty in trials (by design, not documented as a limitation).

## Test scenarios before the release

- Login-shell PATH: the `/etc/profile.d/adw-path.sh` snippets (toolstack, dotnet-stack) fixed `bash -l`, and the
  Feature tests check it. Still unchecked: a shell under `devcontainer exec` (`userEnvProbe`) and a VS Code
  integrated terminal see the harness CLIs and `adw-configure` on PATH.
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

- Remove the integration branch from `ci.yml` (`on.*.branches`) and `features.yml` (`on.*.branches` and the
  publish job's `github.ref` condition, `features.yml:122`), and from the user docs (`docker/README.md:131`).
- Code scanning: `main`'s open alerts in `container-image/node` (99) and `container-image/dotnet` (1) come from the
  old Docker Hub image scans. After the release the same categories are uploaded by `ci.yml`'s scan of the
  Feature-built images (the nightly scan uploads `base` and `published`), so the first `main` CI run should close
  the fixed ones. Close what stays open by hand.
- Open PRs against `main` that the release supersedes:
  - #151 (security core refresh) changes `docker/Dockerfile`, `docker/tools/package.json`,
    `docker/tools/image-inventory.json` and `agent-src/container/compose.dind.yml`, which #143 deleted. Close it
    when the release merges; until then the nightly scan on `main` keeps it open.
  - #155 (#154, OpenCode `session_part`) carries the fix that is already on the integration branch (df0e7a9).
    Merge it into `main` first and `main` into the integration branch, or close it as superseded.
- Add a `paths:` filter to `.github/workflows/features.yml`, so it runs only when its inputs change (`features/**`,
  `docker/base/**`, `docker/build.mjs`, `docker/scan.mjs`, `docker/.trivyignore.yaml`, `docker/tools/**`,
  `agent-src/config/features.json`, the workflow). A filtered required check stays pending on PRs outside it.
- The base already has a refresh path: the core refresh bumps `ARG CORE_REFRESH` in `docker/base/Dockerfile`, which
  rebuilds its `apt-get upgrade` layer despite the registry cache, and the nightly scan scans the pinned base digest.
  The gap is the pin: the core-refresh PR re-pins `publishedBase` (and `features.json.base`) to the base that is on
  GHCR *before* its own merge publishes the refreshed one, so consumers get a refreshed base only with the next
  refresh. Re-pin after the publish (a follow-up commit or a second job), or accept the lag.

## Deferred findings (non-blocking)

The reviews of Plan 1 found these and judged none of them blocking. Fix them when you touch the code, or
open an issue when one starts to matter. Verified against the code on 2026-12-09: disproved items were removed, and
fixed ones are listed at the end. Re-checked on 2026-12-13 (after #157): none was fixed by PRs 2–4 except the
`docker/build.mjs` duplication; line references and stale comparisons with the retired runtime (`docker/Dockerfile`,
`docker/launch-agent.mjs`, deleted in ead7f21) are corrected.

**Behaviour**
- The serena Feature leaves a 144 MB `/root/.cache/uv` in every image. Its `filelock` copy is a hardlink of the accepted
  `opt/uv` path, so the scan gate passes only because image mode reads a hardlink once. Clean the uv cache in
  `features/src/serena/install.sh` (bumps the version).
- `docker/.trivyignore.yaml`: the azure-cli Python entries CVE-2026-69247, -69249, -118669, -97687, -97689 match
  nothing in the Feature-built images; they expire 2027-01-04, let them lapse.
- PATH repeats `/opt/agent-tools/node_modules/.bin` up to 8 times (azure-cli, claude-code, codex, context7,
  node-stack, opencode, playwright and toolstack each prepend it in `containerEnv`); cosmetic. The login-shell
  snippet `/etc/profile.d/adw-path.sh` only adds missing directories.
- adw-configure rewrites Codex's `config.toml` through smol-toml and loses its comments
  (`harness-config.mjs` `writeCodexConfig`).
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
  - `safe.directory --replace-all` wipes the user's other entries (`configure.mjs:326-328`).
  - A reinstall after a Feature update re-enables a plugin the user disabled; OpenCode re-adds a removed plugin
    path on every start.
  - OpenCode logs a reinstall that changed nothing.
- serena:
  - the Roslyn step runs `python3 -m zipfile` (fails loudly without python3; the venv's own Python would do).
  - The uv version check is a substring match.
- `dotnet-install.sh` is not pinned by hash (`features/src/dotnet-stack/install.sh:52-55`).
- The harness Features record a dist-tag version as the tag, not the resolved version.
- toolstack `install.sh:53` guards a pins.env that toolstack does not have: dead code, delete it.

**Tests**
- `devcontainer features test` builds its autogenerated test image from every `-f` id and runs every listed
  Feature's `test.sh`, scenarios and duplicate test; scenarios copy local Features whether listed or not. So the
  `features` column of the CI matrix (comment at `features.yml:28-30`) only multiplies work: toolstack's tests run
  in 11 rows, the serena row also runs dotnet-stack's, the dotnet-stack row playwright's. One id per row would end
  the next two items too; checks that need toolstack (`dotnet-stack/test.sh`'s state links) then move into a scenario.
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
- The scenarios hardcode `ai-dev-workflow-base:test` (19 places in the `scenarios.json` files, plus
  `_global/dind-compose/compose.yml`, `toolstack/nested-mask-owner/Dockerfile` and the overridable default in
  `_negative/lib.sh`); `-i` reaches only the autogenerated test, so a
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
- In `docker/build.mjs`, `buildBase` repeats `main`'s drift-check block and calls `findDrift` directly instead of
  the injected `drifted` (the rest of the base/variant duplication went with 960a206).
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
