# System context

```mermaid
flowchart LR
  %% source: README.md
  dev(["Developer<br/>[Person]"])
  %% source: AGENTS.md
  maint(["Maintainer of this repo<br/>[Person]"])
  %% source: AGENTS.md
  adw["ai-dev-workflow (adw)<br/>[Software system]"]

  %% source: agent-src/lib/harnesses.mjs
  harness[["Coding harnesses<br/>Claude Code, Codex, OpenCode, Mistral Vibe<br/>[External system]"]]
  %% source: features/src/superpowers/install.sh
  sp[["superpowers<br/>[External system: skills]"]]
  %% source: agent-src/includes/
  hosts[["Ticket and PR hosts<br/>GitHub, Gitea, Azure DevOps<br/>[External system]"]]
  %% source: e2e/config.json
  models[["Model providers<br/>Anthropic, OpenAI, Mistral<br/>[External system]"]]
  %% source: agent-src/lib/refresh.mjs; .github/workflows/features.yml; .github/workflows/release.yml
  reg[["Registries<br/>npm, PyPI, GHCR<br/>[External system]"]]
  %% source: agent-src/container/launch.mjs; e2e/local/image.mjs
  docker[["Docker<br/>[External system]"]]

  %% source: README.md
  dev -- "npx @strobl_dev/adw, ./adw.sh" --> adw
  %% source: agent-src/skills/adw/body.md
  dev -- "/adw with a ticket" --> harness
  %% source: AGENTS.md
  maint -- "self-test, releases" --> adw
  %% source: agent-src/lib/renderers.mjs; features/src/
  adw -- "skills, tools and settings (files)" --> harness
  %% source: e2e/local/session.mjs; e2e/lib/llm.mjs
  adw -- "E2E trials and judges (ACP, CLI)" --> harness
  %% source: agent-src/skills/adw/body.md
  harness -- "follows its skills" --> sp
  %% source: agent-src/includes/
  harness -- "tickets, draft PRs (gh, tea, az)" --> hosts
  %% source: e2e/local/ticket-import.mjs
  adw -- "reads the ticket of an E2E run (gh, tea, az)" --> hosts
  %% source: user 2026-12-29
  harness -- "HTTPS" --> models
  %% source: agent-src/lib/refresh.mjs
  adw -- "newest allowed versions (HTTPS)" --> reg
  %% source: agent-src/container/launch.mjs; e2e/local/devcontainer.mjs
  adw -- "builds and runs dev containers (CLI)" --> docker
```
