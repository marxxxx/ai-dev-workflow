# Getting started

From an empty setup to the first ticket. It works in any repository (.NET, Go, Rust, Node.js, …); your project does
not need a `package.json`, and nothing is installed into it.

## What you need

- **Node.js 24 or later** on your machine, to run `npx`.
- **At least one coding agent**: Claude Code, Codex, OpenCode or Mistral Vibe.
- **Docker**, if you want the [dev container](dev-container.md) or [E2E testing](e2e-testing.md).

## 1. Set up the project

In the root of your repository:

```bash
npx @strobl_dev/adw@latest init
```

`init` asks for the project name, the repository, your [ticketing backend](ticketing.md), the pull request target
branch and the coding agents you use. It also offers two extras:

- the **show-me** skill, which gives you [compact views of specs and plans](workflow.md#reviewing-specs-and-plans);
- the **[dev container](dev-container.md)**, an isolated environment with all tools installed.

Then write the files for your agents:

```bash
npx @strobl_dev/adw@latest generate
```

Commit everything `init` and `generate` wrote. [Configuration](configuration.md#files-in-your-repository) lists the files.

## 2. Install the tools

**With the dev container** the tools are already in it. Start it and log in once:

```bash
./adw.sh claude        # Windows PowerShell: .\adw.ps1 claude
```

`init` prints the login commands for your agents and your ticketing backend; they are also in `.adw/README.md`.

**Without the dev container**, install the tools for the coding agent you use. Each project documents how:

| Tool | | What it is used for |
|---|---|---|
| [superpowers](https://github.com/obra/superpowers) | **required** | The development workflow: interview, plan, implementation with TDD and review |
| [serena](https://github.com/oraios/serena) | recommended | MCP server: finds and edits code by symbol instead of by text |
| [playwright](https://github.com/microsoft/playwright-mcp) | recommended | MCP server: drives a browser for [end-to-end checks](workflow.md#end-to-end-testing) |
| [context7](https://github.com/upstash/context7) | recommended | MCP server: current documentation of libraries and frameworks |
| [ccusage](https://ccusage.com) | recommended | Measures tokens and cost for the [cost summary](workflow.md#cost-summary) |

Your ticketing backend may need its own command line tool, see [Ticketing](ticketing.md).

## 3. Describe your project in `AGENTS.md`

Every run reads `AGENTS.md` first. Let your coding agent create it with its `/init` command (Mistral Vibe has none: ask
it to write the file), then check that it contains:

- the build and test commands;
- your conventions and the rules agents must keep;
- where your [architecture decision records](architecture-docs.md) are;
- optionally, [how to start and test the app](workflow.md#end-to-end-testing).

This file and your decision records are the guardrails the agents work within.

## 4. Run your first ticket

On GitHub and Gitea, first create the three status labels the workflow uses: [GitHub](ticketing.md#github),
[Gitea](ticketing.md#gitea).

Start your coding agent in the project and give it a ticket number:

```text
/adw 42
```

In Codex it is `$adw 42`. Without a ticket, `/adw` asks what you want to build and offers to create one.
[The workflow](workflow.md) describes what happens next and what you decide.

## Keep your team on one version

Every generated file names the adw version that wrote it. Pin that version in CI, so a stale or hand-edited file
fails the build:

```bash
npx @strobl_dev/adw@<version> check
```

[Updating](updating.md) describes how to move to a newer version.

In a Node.js project you can pin adw as a dev dependency instead (`npm install --save-dev --save-exact @strobl_dev/adw`)
and add scripts:

```json
"scripts": {
  "agents:generate": "adw generate",
  "agents:check": "adw check",
  "agents:upgrade": "adw upgrade"
}
```
