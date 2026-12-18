# Azure DevOps remotes in the Dev Container: `credential.useHttpPath` (design)

Ticket: #179

## Intent

On a Windows host, `git fetch` from a `dev.azure.com` `origin` fails in a VS Code terminal of the Dev Container:
VS Code's credential helper forwards to Git Credential Manager on the host, which needs the request path to find
the Azure DevOps organization. Git sends it only with `credential.https://dev.azure.com.useHttpPath=true`, which
Git for Windows sets in the host's *system* config; VS Code copies only `~/.gitconfig` into the container.

## Goals / non-goals

- Goal: an Azure DevOps project's container has the setting in its system git config, set once however often the
  install runs, so the fetch works with no host or project setting.
- Only Azure DevOps projects get it (user's call): other projects' git config is unchanged.
- Non-goal: `*.visualstudio.com` (the organization is in the hostname there; Git for Windows does not set it either).
- Non-goal: projects whose ticketing backend is not `azure-devops` but whose `origin` is on Azure DevOps; they keep
  the documented workaround.

## Approaches

1. **toolstack Feature, always** (the ticket's proposal): every container gets the setting. Rejected: applies to
   projects that do not use Azure DevOps.
2. **azure-cli Feature** (chosen): `init` installs it only for `ticketing.backend: azure-devops`
   (`BACKEND_FEATURE` in `container.mjs`), so the Feature itself is the project.json signal; no runtime lookup.
3. Runtime (`adw-configure` reads `.adw/project.json`): needs root for the system config at start and a new code
   path. Rejected as heavier for the same effect.

## Design

- `features/src/azure-cli/install.sh` appends `[credential "https://dev.azure.com"]` / `useHttpPath = true` to
  `/etc/gitconfig` unless that section header is already there (same pattern as toolstack's `safe.directory`:
  system config because VS Code replaces `~/.gitconfig`; written directly, git need not be installed); `chmod 0644`.
- Feature test `features/test/azure-cli/test.sh`: `git config --system --get credential.https://dev.azure.com.usehttppath`
  is `true`, and the section header appears exactly once.
- Feature README and the root README v0.47 note mention it.
- `node docker/tools/inventory.mjs sync` bumps the azure-cli Feature version (content hash) and `config/features.json`.

## Upgrade path and E2E

- Upgrade: `upgrade` moves the azure-cli Feature pin to the new version (`pins.mjs`); `./adw.sh rebuild` in latest
  mode does too. Nothing new needed.
- E2E: none. Harbor runs use Gitea, and a Windows host with GCM cannot be simulated; the Feature test covers the config.

## Decisions

No ADR (follows the existing system-gitconfig convention), no architecture change.
