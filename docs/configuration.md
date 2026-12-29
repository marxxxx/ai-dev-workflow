# Configuration

## Commands

```bash
npx @strobl_dev/adw@latest <command>
```

| Command | Effect |
|---|---|
| `init` | Asks the setup questions and writes `.adw/project.json`, and the dev container files if you want them. Asks before it overwrites a configuration |
| `generate` | Writes the files for your coding agents, and removes generated files of agents you no longer use |
| `check` | Changes nothing. Fails if a generated file is stale or was edited by hand; meant for CI |
| `upgrade` | Moves the project to this adw version, see [Updating](updating.md). `--dry-run` only lists the changes |
| `refresh` | Moves the dev container's versions forward, see [Dev container](dev-container.md#keep-it-up-to-date). `--dry-run` only lists them |
| `e2e` | Measures your agent setup on a real ticket, see [E2E testing](e2e-testing.md) |

All commands accept `--root <folder>` for a project that is not in the current folder. `init --answers <file>` reads the
answers from a JSON file.

## Files in your repository

Commit all of them, except where noted.

| File | Yours to edit? | What it is |
|---|---|---|
| `.adw/project.json` | yes | The [settings](#settings) below |
| `AGENTS.md` | yes | Your project's rules and commands; every run reads it first |
| `docs/adr/`, `docs/architecture/` | yes | [Decision records and diagrams](architecture-docs.md) |
| `docs/superpowers/` | yes | Specs and plans of the runs |
| `docs/screenshots/` | yes | Screenshots of the [end-to-end tests](workflow.md#end-to-end-testing), one folder per ticket. Delete old ones whenever you like |
| `.devcontainer/`, `.adw/README.md` | yes | The [dev container](dev-container.md) and its guide. adw only changes the versions, or on an upgrade what that version needs |
| `.adw/.env` | yes, **not committed** | Settings of your machine, such as proxy variables |
| `.adw/e2e/` | yes | Ticket, answers and acceptance criteria of [E2E testing](e2e-testing.md). Its `runs/` and `local.json` are **not committed** |
| `.adw/outbox/` | no, **not committed** | Receives what the dev container pushes |
| `.claude/`, `.codex/`, `.opencode/`, `.agents/` | no | Generated skills for your coding agents. Your own skills next to them are left alone |
| `adw.sh`, `adw.ps1`, `.adw/launch.mjs` | no | Generated: they start the dev container |
| `skills-lock.json` and the `show-me` folders | no | The show-me skill, installed by `init` and `upgrade` |
| `.mcp.json`, `.codex/config.toml`, `.vibe/config.toml` | yes | Only for Azure DevOps: adw adds its MCP server and keeps your other entries |

Generated files start with a `DO NOT EDIT` line. If you edit one, `check` fails and the next `generate` replaces it.

## Settings

A complete `.adw/project.json` for a project on GitHub:

```json
{
  "project": { "name": "shop" },
  "repository": { "slug": "my-org/shop" },
  "ticketing": { "backend": "github" },
  "git": { "prTarget": "main" },
  "harnesses": ["claude-code", "codex", "opencode"],
  "skills": { "show-me": true },
  "container": { "updates": "latest" }
}
```

| Setting | Meaning | Default |
|---|---|---|
| `project.name` | Name of the project, also used for the container's volumes | asked by `init` |
| `repository.slug` | Repository on your Git host, `owner/name` | asked by `init` |
| `ticketing.backend` | `github`, `gitea`, `azure-devops` or `file`, see [Ticketing](ticketing.md) | asked by `init` |
| `ticketing.gitea`, `ticketing.azureDevOps`, `ticketing.file` | Settings of that backend: login profile; organization, project and board states; ticket folder | asked by `init` |
| `git.prTarget` | Branch that pull requests go to | asked by `init` |
| `harnesses` | The coding agents you use | all except `vibe` |
| `skills.show-me` | `false` opts out of the [show-me](workflow.md#reviewing-specs-and-plans) skill | `true` |
| `agentDev.discardPlan` | `true` discards the plan before each pull request without asking; remove the key to be asked again | ask |
| `agentDev.screenshots` | Folder for the screenshots of the [end-to-end tests](workflow.md#end-to-end-testing); `false` commits none | `docs/screenshots` |
| `container.updates` | `latest` or `pinned`, see [Keep it up to date](dev-container.md#keep-it-up-to-date) | `latest` |
| `container.harnessMinAgeDays` | Days a coding agent's release must be out before the container takes it | `2` |
| `e2e` | Settings of [E2E testing](e2e-testing.md#models-and-roles) | asked by the first run |

Run `generate` after a change and commit the result.

## Choose your coding agents

List the ones you use in `harnesses`: `claude-code`, `codex`, `opencode`, `vibe`. The easiest way is to run `init` again and
keep your configuration: it asks only for the coding agents and the dev container, and brings the container in line with
your choice. Then run `generate`, and `upgrade` to install show-me for a newly added agent.

### Mistral Vibe

Mistral Vibe is opt-in. A few things differ from the other agents:

- **Cost:** its sessions are not part of the [cost summary](workflow.md#cost-summary). E2E results show its tokens and time, but
  no cost.
- **In the dev container** it is ready to use after `./adw.sh vibe --setup`. Telemetry and update checks are off. The
  connectors of your Mistral account (such as Gmail or Slack) stay on; to turn them off, set
  `VIBE_ENABLE_CONNECTORS=false` in `remoteEnv` of `devcontainer.json`.
- **On the host**, trust the project folder when Vibe asks, and install superpowers yourself:

  ```bash
  git clone https://github.com/obra/superpowers ~/.vibe/plugins/superpowers
  ```
