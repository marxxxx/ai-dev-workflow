# Supply-chain security: maintainer runbook

The base image and the Dev Container Features (`ghcr.io/marxxxx/ai-dev-workflow/base` and
`.../<id>`) run on developers' machines, with the project mounted read-write and the agents'
credentials in the home volume. Whatever `main` publishes reaches every developer who builds a
container from them. This page says what protects that
path, what runs on its own, what you have to do, and how to handle a finding or an incident.

To be walked through any of it, ask your agent: the project skill `supply-chain-security`
(`.claude/skills/supply-chain-security/`) follows this page.

## What protects the published artifacts

| Layer | Stops | Does not stop |
|---|---|---|
| **Pinned inputs** (`docker/tools/inventory.json`): base and dind images by digest, Features by version, npm by lockfile integrity, `tea` by checksum, Serena and Superpowers by commit | A changed upstream artifact sneaking into a rebuild | A malicious release you pin on purpose; the `uv` and .NET installer scripts (#138) |
| **Scan gate** (`docker/scan.mjs`, Trivy, in CI and before every publish) | Publishing an image or Feature with a fixable CRITICAL or HIGH CVE in Debian, npm, Python, Go or .NET packages | Unfixed CVEs (reported, not blocking); malicious code without a CVE |
| **Accept list** (`docker/.trivyignore.yaml`) | Permanent exceptions: every entry has a reason and an expiry | — |
| **Required checks** (ruleset *main: required checks*) | Merging with a failing test, workflow lint or scan; nobody can bypass it | — |
| **Nightly rescan** (`image-scan.yml`) | A CVE disclosed after an image was published going unnoticed | — |
| **Pinned workflows** (every `uses:` on a commit SHA, enforced by zizmor) | A hijacked action tag running in CI (as with trivy-action in March 2026) | A malicious commit you pin on purpose |
| **Dependabot cooldown** (7 days, Actions only) | Adopting a hijacked action release in its first week | — |
| **Attestations** (signed provenance per published digest, plus an SBOM for the base image, by `features.yml`) | Developers running an image or Feature this CI didn't build | An artifact this CI built from bad inputs |
| **Feature collection** (`features.yml`): Trivy scan of the base image and of `features/src` (`docker/scan.mjs --image`, `--fs`) before every publish | Publishing the base image or a Feature with a fixable CRITICAL or HIGH finding | Unfixed CVEs; malicious code without a CVE |

## What runs on its own

| When | What | Produces |
|---|---|---|
| Every PR and push to `main` | CI: tests, workflow lint, test-image build (base + Features), runtime checks, **scan** (nothing is published from `ci.yml`) | Red/green checks; Trivy results in *Security → Code scanning* |
| Nightly, 04:23 UTC | **Image scan** of the published composition (`build.mjs published`: the pinned base digest and Feature versions from GHCR), plus `inventory.mjs outdated` | Updated code-scanning alerts; on a fixable finding or new advisory: one PR from `security/core-refresh` (by the `adw-security` App), or the issue *Unresolved image vulnerabilities* when the refresh changes nothing |
| Push to `main` (and the integration branch), scans green | `features.yml` publishes the base image and each Feature version not yet on GHCR (`ghcr.io/marxxxx/ai-dev-workflow/<id>`, `.../base`), then **attests** the base digest and every pinned Feature version that has no attestation yet | Packages on GHCR (made public once, by hand, then `publishedBase` pinned; until then the nightly scan fails); attestations under *Actions → Attestations* |
| Weekly | Dependabot | One grouped PR with new Actions SHAs |

The nightly job doesn't open a second refresh PR while one is open.

## Your duties

**When a `security/core-refresh` PR arrives** (any day)
1. Read which findings triggered it (PR body → scan run).
2. If its CI is green: read the release notes of the changed pins (the diff of `inventory.json`), then merge.
3. If its scan fails: the refresh didn't fix everything. Handle the rest as in [Handling a finding](#handling-a-finding), on the same branch.

**When the issue *Unresolved image vulnerabilities* is opened or updated** — a refresh changed nothing. Handle the findings as in [Handling a finding](#handling-a-finding); close the issue when the scan is green.

**When a Dependabot PR arrives** (weekly at most) — check that every bumped action is one you already use, skim its release notes, merge when green.

**Before an accept-list expiry** (next: **2027-01-04**; `grep expired_at docker/.trivyignore.yaml | sort -u`)
1. Run a core refresh (`dependency-update-check` skill, or `node docker/tools/inventory.mjs update --core`) so fixed vendor releases come in.
2. In the same PR, delete the entries whose path no longer exists or whose vendor shipped a fix, and let CI's scan tell you which findings are left.
3. Re-add only those, with a fresh reason and a new expiry (at most 90 days). Don't bump dates in bulk: that turns an exception into a permanent one.

If you miss the date, nothing breaks for developers: the published artifacts stay as they are, but every PR and every push fails the scan until you've done the above.

**Occasionally**
- **Trivy**: bump `version:` of `aquasecurity/setup-trivy` together in `ci.yml` (twice) and `image-scan.yml` after reading Trivy's release notes. Never use `latest`.
- **GitHub App key**: App keys don't expire. If one leaks, generate a new key on the App page, update `SECURITY_APP_PRIVATE_KEY`, delete the old key.

## Handling a finding

Get the list: on a PR, *Security → Code scanning* filtered to the PR, or the failed step's log
(`gh run view <run-id> --log-failed | grep -E 'Total:|CVE-|GHSA-'`). Each finding names a file
(the *target*), a package, the installed and the fixed version.

Work through these in order and stop at the first that applies:

1. **A pin of ours can be updated.** `node docker/tools/inventory.mjs outdated` lists newer versions.
   The finding is in our pin itself (e.g. `tea`, `uv`, an npm package of a Feature) or comes in
   through it. Update it with `inventory.mjs update --only <name>` (or `--core` / `--harnesses`),
   never by editing derived files. Then build and check: `node docker/build.mjs && node docker/scan.mjs`
   (or let CI do it).
2. **A held major version blocks the fix** (`updatePolicy.npmMajorHolds`, e.g. `@azure-devops/mcp` v2).
   That's a decision, not a routine update: open an issue (the `dependency-update-check` skill routes it), and
   accept the finding meanwhile (step 4).
3. **The fix is upstream but not in our pin yet**, e.g. Go's standard library inside a vendor binary
   (`tea`, TypeScript's native `tsc`, docker plugins), libraries bundled in `azure-cli`, npm or pnpm, or a
   Python package of Mistral Vibe (it pins every dependency exactly, so only a Vibe release moves one).
   Nothing to change on our side until the vendor ships a new build. Accept it (step 4).
4. **Accept it** in `docker/.trivyignore.yaml`, scoped to the reported file, so a new vendor build
   drops out of the entry:

   ```yaml
     - id: CVE-2026-130001
       paths:
         - "usr/local/bin/tea"
       statement: "Go standard library compiled into tea 0.16.0, the latest release; fixed in Go 1.26.12."
       expired_at: 2027-03-20
   ```

   One entry per CVE and target, a statement that says where the vulnerable code comes from and why it
   can't be fixed now, and an expiry at most 90 days ahead. Don't accept a CRITICAL finding in code the
   agents run on untrusted input (archive extraction, HTTP, TLS) without a compensating reason in the
   statement; if there is none, fix or remove the tool instead.

Never lower the gate (`GATE_SEVERITY` in `docker/scan.mjs`), add an entry without `expired_at`, or
bypass the required checks to get a PR in.

## Incident: a bad image is already published

For a hijacked dependency, a credential stealer, or a critical CVE that's being exploited. Order
matters: every push to `main` (or the integration branch) runs `features.yml`, which publishes the base image when it changed and every Feature version not yet on GHCR.

1. **Confirm and freeze.** Open the advisory yourself and check it names the version we ship
   (`docker/tools/inventory.json`). Then merge nothing into `main` except the fix, cancel `Features`
   runs on `main` that haven't published yet (`gh run list --branch main --workflow Features`, `gh run cancel <id>`),
   close an open `security/core-refresh` PR and pause the nightly job, which would pin npm's
   `latest` again: `gh workflow disable image-scan.yml`.
2. **Find the bad builds.** The base image carries the commit it was built from
   (`org.opencontainers.image.revision`); the first commit that pinned the bad version marks the
   start. Write down the bad base digests and Feature versions, and the last good ones
   (`docker buildx imagetools inspect ghcr.io/marxxxx/ai-dev-workflow/base:<tag>`).
3. **Take the bad versions down** (needs a GitHub account with package admin rights): delete the bad
   package versions on GHCR (*Packages → Package settings*), and point `base:latest` back at the last good
   build (`docker buildx imagetools create -t ghcr.io/marxxxx/ai-dev-workflow/base:latest ghcr.io/marxxxx/ai-dev-workflow/base@sha256:<good digest>`).
   Delete a Feature version only after the fix is merged: the fix changes the content, so `sync` bumps the
   version. Until then the source still carries the bad version, and the next publish restores a deleted one
   (`devcontainers/action` skips only versions already on GHCR).
   A project that builds its container from the Features picks a Feature version from `features.json`;
   after step 6 `upgrade` moves it to the fixed one. An image older than the attestations fails
   `gh attestation verify`; say so in the notice. Consuming projects that still use the Docker Hub
   images (`marxx/ai-dev-workflow`) are unaffected by new builds: those images are no longer updated.
4. **Rotate CI secrets.** CI runs the image's tools during its checks: renew the secrets the
   workflows use (`SECURITY_APP_PRIVATE_KEY`) and revoke the old ones.
5. **Tell developers** (pinned issue, chat), with the time the tags were reset:
   - which tags and dates are affected, and how to check their local images:
     `docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' <image>`;
   - stop the container, delete the images and the project's `<project>-ai_agent-home` volume
     (it may have been modified), then start again with the launcher (or pin the good dated tag
     in `.adw/.env`);
   - check the project checkout before running anything on the host, since the container could
     write to it: `.git/hooks`, `git config --local --list`, `git status`;
   - for a credential stealer: rotate everything the container could read: agent logins, `gh`,
     `tea`, `az` and npm tokens, proxy credentials, the secrets in `.adw/.env` and the project's
     `.env` files;
   - with `AGENT_DIND=1` the code could reach a privileged Docker daemon: treat the host as
     compromised.
6. **Fix the pin.** Set the last good version in `docker/tools/inventory.json` by hand and run
   `node docker/tools/inventory.mjs sync`. Don't use `update`: it resolves to npm's `latest`, the
   bad version. Open a PR; after the merge `features.yml` publishes the fixed base and Feature versions, with
   attestations. Re-enable the nightly job once the bad version is no longer npm's `latest`.
7. **Record it**: what was affected, from when to when, what developers had to do.

## Configuration reference

| Item | Where | Used by |
|---|---|---|
| GitHub App `adw-security` (contents, pull requests, issues: write; this repo only) | Developer settings → GitHub Apps | `image-scan.yml` remediation |
| `SECURITY_APP_CLIENT_ID` (variable), `SECURITY_APP_PRIVATE_KEY` (secret) | Settings → Secrets and variables → Actions | `image-scan.yml` remediation |
| Ruleset *main: required checks* | Settings → Rules → Rulesets | Merges into `main` |
| Accept list | `docker/.trivyignore.yaml` | `docker/scan.mjs` |
| Trivy version | `ci.yml`, `image-scan.yml` (`aquasecurity/setup-trivy` `version:`) | CI, nightly scan, SBOM |
| zizmor rules, Dependabot | `.github/zizmor.yml`, `.github/dependabot.yml` | Workflow lint, Actions updates |
