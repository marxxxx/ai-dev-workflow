# Components: the `adw` command

```mermaid
flowchart TD
  %% source: agent-src/generate.mjs
  subgraph cli["adw command<br/>[Container: Node CLI]"]
    %% source: agent-src/lib/
    gen["Generator<br/>[Component: agent-src/lib]"]
    %% source: agent-src/container/
    tmpl["Dev Container and launcher templates<br/>[Component: agent-src/container]"]
    %% source: agent-src/skills/; agent-src/includes/
    units["Skills and includes<br/>[Component: agent-src/skills, agent-src/includes]"]
    %% source: agent-src/config/
    conf["Package configuration<br/>[Component: agent-src/config]"]
    %% source: e2e/local/; ADR-0002
    local["E2E runner<br/>[Component: e2e/local]"]
    %% source: e2e/lib/; ADR-0002
    lib["E2E judging, metrics, report<br/>[Component: e2e/lib]"]
  end

  %% source: agent-src/lib/container.mjs; agent-src/lib/launchers.mjs
  gen --> tmpl
  %% source: agent-src/lib/units.mjs; agent-src/lib/ticketing.mjs
  gen --> units
  %% source: agent-src/lib/config.mjs
  gen --> conf
  %% source: e2e/local/cli.mjs; e2e/local/config.mjs
  local --> gen
  %% source: e2e/local/devcontainer.mjs
  local --> tmpl
  %% source: e2e/local/cli.mjs; e2e/local/judges.mjs
  local --> lib
```

| Module | Path | Responsibility |
|---|---|---|
| Generator | [`agent-src/lib`](../../../agent-src/lib) | `init`, `generate`, `check`, `upgrade`, `refresh`: configuration, rendering, migrations, version pins |
| Templates | [`agent-src/container`](../../../agent-src/container) | `devcontainer.json`, the launchers, `.adw/README.md` |
| Skills and includes | [`agent-src/skills`](../../../agent-src/skills), [`agent-src/includes`](../../../agent-src/includes) | The skills `adw`, `adr` and `architecture`, and the procedures they read at runtime |
| Package configuration | [`agent-src/config`](../../../agent-src/config) | Workflow states, pinned Features and skills |
| E2E runner | [`e2e/local`](../../../e2e/local) | `adw e2e`: sandbox, dev containers, agent session, simulated user, run record |
| E2E judging, metrics, report | [`e2e/lib`](../../../e2e/lib) | Verifier, code review, token and cost metrics, comparison, redaction |

`e2e/local` and `e2e/lib` import nothing from `e2e/selftest` ([ADR-0002](../../adr/0002-run-the-self-test-on-the-shipped-adw-e2e-core.md)).
