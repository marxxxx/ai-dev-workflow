# Ticketing

The [workflow](workflow.md) reads the ticket you name, posts the approved spec and the summaries as comments, and moves
the ticket through three states:

```mermaid
flowchart LR
  N[new] --> P[in-progress] --> R[review] --> A{{You accept<br/>and close}}
  classDef human fill:#fde68a,stroke:#b45309,color:#1f2937
  class A human
```

`init` asks which backend you use and stores it in `.adw/project.json`:

| Backend | Value | Tool | How states are stored |
|---|---|---|---|
| [GitHub](#github) | `github` | `gh` | Labels `status:new`, `status:in-progress`, `status:review` |
| [Gitea](#gitea) | `gitea` | `tea` | The same labels |
| [Azure DevOps](#azure-devops) | `azure-devops` | `az` and an MCP server | The same names as tags, plus the board state |
| [Files](#files) | `file` | none | A `status:` line in the ticket file |

The dev container includes the command line tool of your backend. The login commands for it are in your project's
`.adw/README.md`. The agents never create logins or handle tokens; if a login is missing, they stop and tell you.

Pushing the branch needs Git credentials for your remote, whatever the backend.

## GitHub

Install the [GitHub CLI](https://cli.github.com) and log in; the second command lets `git push` use the same login:

```bash
gh auth login
gh auth setup-git
```

Create the three labels in your repository:

```bash
for s in new in-progress review; do gh label create "status:$s"; done
```

## Gitea

Install [`tea`](https://gitea.com/gitea/tea), Gitea's command line tool, add a login and create the three labels.
[Gitea backend setup](gitea-backend-setup.md) describes each step. Gitea marks a draft pull request with `WIP:` in the
title.

## Azure DevOps

`init` asks for the organization, the project and the process template (`basic` or `scrum`).

- **Work items** are read and written through the Azure DevOps MCP server. `generate` adds it to the MCP configuration of
  your coding agents and keeps your other servers.
- **Pull requests** are created with the [Azure CLI](https://learn.microsoft.com/cli/azure/) and its `azure-devops`
  extension. Log in with `az login`; if you have no Azure subscription, add `--allow-no-subscriptions`.

The agent moves the board state along with the tag, but never to *Done*. The states it uses are in
`ticketing.azureDevOps.stateMapping` in `.adw/project.json`; change them if your board has others.

## Files

Tickets are Markdown files in your repository, by default in `.tickets/issues/`. There is nothing to install, so this is
the quickest way to try the workflow.

This backend has no pull requests of its own. If a command line tool for your Git host is set up, the agent uses it to open
the draft; otherwise it pushes the branch and leaves the pull request to you.
