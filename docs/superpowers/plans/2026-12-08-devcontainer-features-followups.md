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
| 5 | `feat/143-5-followups` | this list, branched from the integration branch on 2026-12-13; worked through on 2026-12-13 (fixes below, the rest in issues #158–#163) |

Every item below was checked against the code of the integration branch on 2026-12-13 (after #157): done items were
removed, stale wording was corrected.

## Next steps, in order

- [x] Work through this list on `feat/143-5-followups`: fix what the release needs, open issues for the rest.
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

- The TLS-inspecting proxy with a company CA stays a manual release check (overview).

Done in PR 5: the toolstack creates every ancestor of a home link; this repo's `devcontainer.json` no longer mounts
`docker/tools/node_modules`; the README's `ADW_WORKSPACE` recipe was tried on a plain `devcontainer up` of a
`/workspaces/<name>` project (local toolstack on `ai-dev-workflow-base:test`): with it, a top-level and a nested
`node_modules` volume belong to `dev`, without it both stay `root`.

## From PR 4 (adw e2e)

Done in PR 5: `adw-configure` runs once in a compose-mode trial container (the compose override sets
`ADW_E2E_DEVCONTAINER_UP`, and the e2e entrypoint then only runs the command; not yet proven by a compose-mode
`adw e2e` run); the fake `tea` knows `--draft` (tea 0.16.0 has it: it prepends `WIP: `) and rejects other unknown
`pulls create` flags with tea's usage error, and the gitea include no longer claims tea has no draft flag;
`devcontainer build` gets a private user data folder; `cleanupSetup`'s callers no longer pass `d`.

Open, in issues: the committed `.adw/e2e` store in the clone's history (#158), `containerEnv` values in the
`docker run` argv (#159, a series-level decision), the remaining review minors (#160).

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

- Once `features.yml` has published the PR 5 Feature versions (toolstack 1.0.8, serena 1.0.2, dotnet-stack,
  claude-code, codex, opencode, superpowers; `agent-src/config/features.json`), move this repo's own
  `.devcontainer/devcontainer.json` pins to them (`upgrade`'s `pins.mjs` does it).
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

The reviews of Plan 1 found these and judged none of them blocking. They are in issues now: behaviour (#161), tests
(#162), code quality (#163). Done in PR 5: the serena Feature leaves no uv cache (~144 MB) in the image; toolstack
`install.sh` lost its dead `pins.env` guard; the #161 hardening (`2026-12-14-feature-hardening-161.md`), after which
#161 is closed with its won't-fix items explained and the download checksums moved to #138.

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
