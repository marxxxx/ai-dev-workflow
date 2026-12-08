# Dev Container Features (#143): open work and follow-ups

Running list of what is still open for #143. It collects what the execution of Plan 1 decided or found
and left for later. Update it as items are done, and delete it in the release PR once it is empty or
every remaining item has an issue.

## State (2026-12-08)

| PR | Branch | State |
|---|---|---|
| 1 | `feat/143-1-features` | #149 open against `feat/143-devcontainer-features`. Reviewed task by task and as a whole branch; CI on GitHub not yet seen green. |
| 2 | `feat/143-2-internal` | not started (`2026-12-08-devcontainer-features-2-internal-switch.md`) |
| 3 | `feat/143-3-generator` | not started (`2026-12-08-devcontainer-features-3-generator.md`); read "Carry to Plan 3" below first |
| 4 | `feat/143-4-adw-e2e` | not started (`2026-12-08-devcontainer-features-4-adw-e2e.md`); needs 1 and 3 |

The integration branch `feat/143-devcontainer-features` is pushed, with the Step 0 CI commit.

## Next steps, in order

- [ ] #149: get `ci.yml` and `features.yml` green on GitHub. This is the first time the 14-row Feature matrix,
  the Trivy fs scan and `devcontainers/action` v1.4.4 run in CI. Failures that happen only in CI are possible.
- [ ] Merge #149 into the integration branch. That push runs the first publish to GHCR.
- [ ] Check the first publish's attest job. Two things could not be tested before a real publish:
  - Does the GitHub attestations API answer `GITHUB_TOKEN` (with `attestations: read`) for a missing
    attestation with 404 or with an empty list? `ghcr.mjs attestationPlan` accepts both and fails loudly on
    anything else.
  - Does `predicate_type=sbom` match the CycloneDX predicate that `actions/attest` writes? If not, the base
    SBOM is attested again on every run. That is noisy but harmless.
- [ ] Manual steps after the first publish (overview): make every new GHCR package public, then
  `node docker/tools/inventory.mjs update --only publishedBase` + `check`, and commit on the integration branch.
- [ ] Start Plan 2 and Plan 3 (they are independent), each on its own branch from the integration branch.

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

## Carry to Plan 2 (internal switch)

- `features/src/serena/lib/prepare-home.mjs` duplicates helpers of `docker/launch-agent.mjs`. Remove the
  originals when the old image goes.

## Carry to Plan 3 (generator)

- `features/src/toolstack/lib/check-host-artifacts.mjs`: the recipe text still names `.adw/compose.yml`.
  Plan 3 needs a step that points it at the `devcontainer.json` mounts.
- Workspace default: toolstack assumes `/workspace` unless `ADW_WORKSPACE` is set (`entrypoint.sh`,
  `runtime.mjs`, `workspace-mounts.mjs`, `check-host-artifacts.mjs`). A plain devcontainer mounts the
  project at `/workspaces/<name>`. The generated `devcontainer.json` must set `workspaceFolder` and
  `workspaceMount` to `/workspace` (or set `ADW_WORKSPACE`). Document this for people who use the Features
  without adw.
- `inventory.mjs check` does not report orphan entries in `features/versions.json` (a Feature removed or
  renamed). Add this before Features get renamed.

## Release PR

- User docs (`docker/README.md:157`) name the integration branch. Drop that wording when the branch goes.
- Add a `paths:` filter to `.github/workflows/features.yml`, so it runs only when its inputs change.

## Deferred findings (non-blocking)

The reviews of Plan 1 found these and judged none of them blocking. Fix them when you touch the code, or
open an issue when one starts to matter.

**Behaviour**
- adw-configure rewrites Codex's `config.toml` through smol-toml and loses its comments. The old launcher
  behaves the same.
- toolstack `install.sh`: `install -d` re-modes an existing home directory. It also `rm -rf`s a pre-existing
  `~/.config/gh` (and similar) on a foreign base before linking it into the state volume.
- `configure.mjs`:
  - read errors (EACCES) are reported as "not valid JSON".
  - If the state dir is unwritable, the CLI adds happen but are not recorded. Check writability first.
  - `atomicWrite` replaces a dangling file-level symlink with a regular file.
  - A user who re-adds a name adw managed and removed gets it replaced (plan-mandated).
  - The 120 s timeout per call can stall postStart.
  - OpenCode: only one of `opencode.json` / `opencode.jsonc` is read.
- plugins:
  - `safe.directory --replace-all` wipes the user's other entries (parity with today).
  - A reinstall re-enables a plugin the user disabled.
  - A partial `cpSync` plus its done flag blocks a retry.
  - OpenCode logs a reinstall that changed nothing.
- docker-in-docker: no early exit when dockerd dies during the 30 s wait.
- serena:
  - the Roslyn step runs `python3 -m zipfile` without checking for python3.
  - The install silently skips Roslyn/envVars when dotnet is absent.
  - The uv version check is a substring match.
- `dotnet-install.sh` is not pinned by hash (as today).
- The harness Features record a dist-tag version as the tag, not the resolved version.
- The pins.env install guard hides typos.

**Tests**
- `toolstack/test.sh` asserts that adw-configure "writes nothing". It fails in an image that combines
  toolstack, a harness and an MCP marker Feature. No CI row combines them today; scope the check before
  adding such a row.
- Most CI rows include toolstack, so only the `_global/without-toolstack` scenario proves the PATH contract.
- proxy-env:
  - phase 2 does not assert the proxy was actually used.
  - There is a proxy startup race (wait for the listening line).
  - The forward proxy has no allowlist.
  - The TLS-inspecting (CA) half is not exercised.
  - The one-time retry is not recorded in the pass line.
  - `NAMES_PROXY` also matches `127.0.0.1:9xxx`.
- `build-output.sh`: "packages restored" passes on an empty dir.
- Other scenario checks are too loose:
  - the dind-compose mount check also matches bind mounts;
  - `no_secret_in_configs` skips missing files;
  - empty ids give "PASS 0 Features".
- Test leftovers and isolation:
  - test runs leave `adw-state-*` volumes behind;
  - nested-mask-owner/-repair share one volume name.
- The global scenarios hardcode `ai-dev-workflow-base:test`.
- `features/install-validation.test.mjs` runs `install.sh` on the host. If validation regressed and the run
  is root, it would install into `/opt`. Guard it with a stub npm on PATH.
- `hello-world`/`nginx` pulls need Docker Hub (rate limits).
- Untested paths:
  - `manifestDigest` HEAD 404/non-OK;
  - the sync CLI / `runUpdate` rewriting `features.json`;
  - `run-tests.mjs` ignores `result.error` on spawn failure and copies only `src` and `test`.

**Code quality**
- Duplicated code and lists:
  - `install.sh`/`test.sh` are ~90% the same across the three harnesses;
  - the Debian/Node guard blocks are duplicated;
  - `HOME_ENTRIES` vs the install.sh paths;
  - the CI matrix vs `FEATURE_IDS`;
  - `plugins.mjs` duplicates `isObject`.
- In `docker/build.mjs`, `pushBase`, `buildBase` and `baseArgs` repeat parts of the existing build/push code.
- `inventory.mjs`:
  - `syncFeaturesConfig` also syncs versions, which the name hides;
  - `featureHash` ignores mode bits and symlinked dirs;
  - `followerDrift` checks only the core lockfile;
  - a missing root file reads as `''` and gives an unclear `replaceLine` error.
- dotnet-stack `install.sh` runs `touch`/`grep` on every loop iteration, and its owned-mounts `echo` is not
  deduplicated.
- `devcontainers/action` has no `features-namespace` input. A fork, rename or case change could publish
  elsewhere.
- Docs: the dotnet-stack README should say that the static `SSL_CERT_DIR` and the hook's `$HOME` path are one
  directory. `verify-dev-cert.mjs` is coupled to the playwright layout.
