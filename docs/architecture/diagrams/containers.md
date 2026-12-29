# Containers

```mermaid
flowchart LR
  %% source: README.md
  dev(["Developer<br/>[Person]"])
  %% source: AGENTS.md
  maint(["Maintainer of this repo<br/>[Person]"])

  %% source: AGENTS.md
  subgraph adw["ai-dev-workflow (adw)<br/>[Software system]"]
    %% source: agent-src/generate.mjs; package.json
    cli["adw command<br/>[Container: Node CLI, npm package]"]
    %% source: agent-src/container/launch.mjs
    launcher["Launcher<br/>adw.sh, adw.ps1, .adw/launch.mjs<br/>[Container: Node script in the project]"]
    %% source: agent-src/container/devcontainer.json; features/src/; docker/base/Dockerfile
    devc["Dev container<br/>[Container: base image and Dev Container Features]"]
    %% source: e2e/run.mjs; ADR-0002
    selftest["E2E self-test<br/>[Container: Node CLI, not shipped]"]
  end

  %% source: agent-src/lib/harnesses.mjs
  harness[["Coding harnesses<br/>[External system]"]]
  %% source: agent-src/includes/
  hosts[["Ticket and PR hosts<br/>[External system]"]]
  %% source: agent-src/lib/refresh.mjs
  reg[["Registries<br/>npm, PyPI, GHCR<br/>[External system]"]]

  %% source: README.md
  dev -- "npx" --> cli
  %% source: README.md
  dev -- "./adw.sh" --> launcher
  %% source: AGENTS.md
  maint -- "node e2e/run.mjs" --> selftest
  %% source: agent-src/lib/launchers.mjs
  cli -- "writes (files)" --> launcher
  %% source: agent-src/container/launch.mjs
  launcher -- "rebuild: refresh (npx)" --> cli
  %% source: agent-src/container/launch.mjs
  launcher -- "up, exec (@devcontainers/cli)" --> devc
  %% source: e2e/local/devcontainer.mjs
  cli -- "adw e2e: one per trial and judge (docker exec, docker run)" --> devc
  %% source: e2e/selftest/run.mjs; ADR-0002
  selftest -- "runE2e (in process)" --> cli
  %% source: features/src/
  devc -- "installs and configures" --> harness
  %% source: agent-src/includes/
  harness -- "gh, tea, az" --> hosts
  %% source: e2e/local/ticket-import.mjs
  cli -- "reads a ticket (gh, tea, az)" --> hosts
  %% source: agent-src/lib/refresh.mjs
  cli -- "HTTPS" --> reg
```

The harness runs inside the dev container when the project uses one; without one it runs on the developer's machine.
