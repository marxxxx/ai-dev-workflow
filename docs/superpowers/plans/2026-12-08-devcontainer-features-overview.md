# Dev Container Features (#143): delivery overview

> **For agentic workers:** this file is the map; the work is in the four plans below. Each plan is
> executed with superpowers:subagent-driven-development (recommended) or superpowers:executing-plans.

**Spec:** `docs/superpowers/specs/2026-12-07-devcontainer-features-design.md`
**Open work and follow-ups:** `docs/superpowers/plans/2026-12-08-devcontainer-features-followups.md` (read it before starting a plan)

## Why four PRs and an integration branch

The spec touches every layer: new published artifacts (Features, base image), the in-container
runtime (the PATH wrapper becomes `adw-configure`), image builds and CI, the generator's `init` /
`upgrade` / launchers, and `adw e2e`. One PR would be well over 100 files and could not be reviewed
in one sitting. The spec proposed three PRs. This plan splits its PR 2 into two, because `adw e2e`
needs the generator's new container files (`devcontainer.json`, launchers) and so belongs after
the generator cut-over:

| PR | Branch | Plan | Depends on | Consumers notice |
|---|---|---|---|---|
| 1 | `feat/143-1-features` | `2026-12-08-devcontainer-features-1-features.md` | — | nothing |
| 2 | `feat/143-2-internal` | `2026-12-08-devcontainer-features-2-internal-switch.md` | 1 | nothing |
| 3 | `feat/143-3-generator` | `2026-12-08-devcontainer-features-3-generator.md` | 1, 2 | everything (on release) |
| 4 | `feat/143-4-adw-e2e` | `2026-12-08-devcontainer-features-4-adw-e2e.md` | 1, 2, 3 | `adw e2e` |

The PRs land in order. PR 3 was planned as independent of PR 2, but PR 2 carries the `publishedBase` pin and the
`devcontainer-fixture`/`devcontainer-smoke` code that PR 3 builds on (checked 2026-12-11).

**Integration branch:** `feat/143-devcontainer-features` (it already carries the spec commits).
Every PR branches from it and targets it. Nothing reaches `main` until all four are merged and the
integration branch passes the manual checks below. Then one PR `feat/143-devcontainer-features →
main` carries the release.

## Step 0 (on the integration branch, before PR 1)

- [ ] **Let CI run for PRs into the integration branch.** In `.github/workflows/ci.yml` add
  `feat/143-devcontainer-features` to `on.pull_request.branches` and `on.push.branches`. The Docker
  Hub push is already guarded by `github.ref == 'refs/heads/main'`. Remove the branch again in the
  release PR (see below).
- [ ] Push the integration branch: `git push -u origin feat/143-devcontainer-features`.
- [ ] Commit: `ci: run CI for the #143 integration branch`.

## Publishing while on the integration branch

PR 1 adds `.github/workflows/features.yml`. Its publish job runs on pushes to `main` **and** to
`feat/143-devcontainer-features`, so the base image and the Features exist on GHCR before the
release and the integration branch can be tested with the real `ghcr.io/marxxxx/ai-dev-workflow/*`
references. No released generator references them before the release, so publishing early harms
nobody. `devcontainers/action` skips versions that are already published, so the later run on `main`
publishes nothing new unless content changed.

Manual steps after the first publish (after PR 1 is merged into the integration branch):

- [ ] Make every new GHCR package public (GitHub → Packages → each `ai-dev-workflow/<id>` and
  `ai-dev-workflow/base` → Package settings → Change visibility → Public). GHCR creates packages
  private, and consumers pull anonymously.
- [ ] Pin the published base: `node docker/tools/inventory.mjs update --only publishedBase`, then
  `node docker/tools/inventory.mjs check`, commit `chore(docker): pin the published base image` on
  the integration branch. PR 3 renders this digest into every `devcontainer.json`.

## How to test the integration branch before the release

On a copy of a consumer project (never the original):

```sh
git -C ~/src/ai-dev-workflow switch feat/143-devcontainer-features
node ~/src/ai-dev-workflow/agent-src/generate.mjs upgrade --root <copy> --dry-run
node ~/src/ai-dev-workflow/agent-src/generate.mjs upgrade --root <copy>
cd <copy> && ./adw.sh claude
```

Or install the integration branch as a package: `npx github:marxxxx/ai-dev-workflow#feat/143-devcontainer-features upgrade`
(npm honors `files` for Git installs, so this also proves the allowlist).

Manual release checks (spec "Test coverage → Manual, before release"):

- [ ] Migrate copies of both real consumer projects (`--dry-run` first). Confirm logins, database and
  `node_modules` volumes, sidecar reachability, ports, the dotnet build and its `/workspace` launch
  profile, and the company CA at build and run time.
- [ ] .NET build output (dotnet project copy): `./adw.sh dotnet build` leaves no `bin/` or `obj/` in
  the checkout, and `printenv ArtifactsPath NUGET_PACKAGES` shows `/var/cache/adw/dotnet/artifacts` and
  `/var/cache/adw/dotnet/nuget/packages`. A host restore (Windows/macOS) and a container restore then
  run one after the other without breaking each other. After "Rebuild Container"
  (`./adw.sh rebuild`), the next `dotnet build` is incremental (restored packages are still there).
- [ ] In VS Code (Dev Containers: Reopen in Container): the Claude extension sees the MCP servers; a
  login survives "Rebuild Container".
- [ ] Harbor run on the Feature-built test images (`e2e-run` skill): no regression against the last run.
- [ ] `adw e2e` on a migrated fixture project.

## Release PR (`feat/143-devcontainer-features → main`)

- [ ] Remove the integration branch from `ci.yml` and `features.yml` triggers.
- [ ] `node docker/tools/ghcr.mjs check-published` passes (every Feature version and the base digest
  in `agent-src/config/features.json` exist on GHCR). `release.yml` runs the same gate.
- [ ] Bump `package.json` to the next **minor** version (`0.45.0`), update `@0.44.1` → `@0.45.0` in
  `README.md`, merge, tag `v0.45.0`, push the tag (AGENTS.md "Releasing").

## Spec deviations decided in these plans

Each is repeated in the task that implements it. Confirm or veto them when you review the plans.

1. **No certificate install at container start.** The spec's "Certificates and proxy" section bakes
   the CA into the image and needs no certificate mount, so the `toolstack` entrypoint does not
   install CAs. (The spec's Feature table still lists "CA install".)
2. **`check-host-artifacts` and `startup.d` run in `adw-configure`** (`postStartCommand`, as the remote
   user), not in the root entrypoint. Their output then shows in `devcontainer up` and the IDE log,
   and the hooks (dev-cert trust, Docker proxy config, Serena home) are per-user work anyway. The root
   entrypoint keeps the ownership fixes.
3. **The launcher logic lives in a generated `.adw/launch.mjs`.** `adw.sh` and `adw.ps1` are
   generated two-line wrappers around it. The devcontainer CLI needs Node on the host anyway, and one
   implementation replaces the duplicated sh/PowerShell `.env` parsing and certificate copying.
4. **`adw e2e` talks to running dev containers with `docker exec`** (containers started by
   `devcontainer up`), not `devcontainer exec`. That keeps `callLlm`'s argv builders and the
   session's exec helpers unchanged. The generated config sets everything through `containerEnv`,
   which `docker exec` sees too.
5. **Logins move through a read-only mount, not a host-side copy.** A migrated `devcontainer.json`
   mounts the old `<slug>-ai_agent-home` volume read-only at `/var/lib/adw/legacy-home`. On its first
   start `adw-configure` copies the harness homes from there into the state volume. Copying from the
   host would need the CLI's internal `devcontainerId` before the container exists.
6. **The ASP.NET dev-certificate dirs (`~/.aspnet`, `~/.pki`) are symlinks into the state volume**, so
   `SSL_CERT_DIR` in the `dotnet-stack` Feature's static `containerEnv` can name a fixed path
   (`/var/lib/adw/state/home/.aspnet/dev-certs/trust`). The spec does not say where the dev
   certificate lives once `/home/dev` is no volume. `ArtifactsPath` and `NUGET_PACKAGES` follow the
   spec exactly: the `adw-dotnet-${devcontainerId}` mount at `/var/cache/adw/dotnet`, which has its own
   task (Plan 1, Task 12).
