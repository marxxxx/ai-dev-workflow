# Components: the E2E self-test

```mermaid
flowchart TD
  %% source: e2e/run.mjs
  subgraph st["E2E self-test<br/>[Container: Node CLI, not shipped]"]
    %% source: e2e/selftest/; ADR-0002
    self["Self-test<br/>[Component: e2e/selftest]"]
    %% source: e2e/tasks/
    tasks["Demo projects and tickets<br/>[Component: e2e/tasks]"]
  end

  %% source: agent-src/generate.mjs; ADR-0002
  subgraph cli["adw command<br/>[Container: Node CLI]"]
    %% source: e2e/local/
    local["E2E runner<br/>[Component: e2e/local]"]
    %% source: e2e/lib/
    lib["E2E judging, metrics, report<br/>[Component: e2e/lib]"]
    %% source: agent-src/lib/
    gen["Generator<br/>[Component: agent-src/lib]"]
  end

  %% source: docker/devcontainer-fixture.mjs; features/run-tests.mjs
  subgraph img["Image tooling of this repo<br/>[Component: docker, features]"]
    %% source: docker/devcontainer-fixture.mjs; features/run-tests.mjs
    fix["Local Features and base image"]
  end

  %% source: e2e/lib/tasks.mjs; e2e/selftest/project.mjs
  self --> tasks
  %% source: e2e/selftest/run.mjs
  self -- "runE2e" --> local
  %% source: e2e/selftest/checks.mjs; e2e/selftest/judge.mjs
  self --> lib
  %% source: e2e/selftest/project.mjs
  self -- "adw init" --> gen
  %% source: e2e/selftest/project.mjs
  self --> fix
```

| Module | Path | Responsibility |
|---|---|---|
| Self-test | [`e2e/selftest`](../../../e2e/selftest) | Builds the demo project, answers unexpected questions, checks the `adw` skill's internal steps, `verify` and `calibrate` |
| Demo projects and tickets | [`e2e/tasks`](../../../e2e/tasks) | The Node and .NET seed projects, ticket, acceptance criteria, calibration variants |
| Image tooling | [`docker`](../../../docker), [`features`](../../../features) | Base image and Dev Container Features, used from this checkout |

The self-test calls the shipped runner; the runner does not know it ([ADR-0002](../../adr/0002-run-the-self-test-on-the-shipped-adw-e2e-core.md)).
