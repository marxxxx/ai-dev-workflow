# Mistral Vibe: Dev Container Feature and E2E coverage — design

Ticket: #167 (second part). Builds on the generator part (`vibe` harness id, PR #177) on the integration branch
`167_mistral_vibe_support`; this work lands on `167_mistral_vibe_e2e` and its PR targets the integration branch.

## Intent

Prove that Mistral Vibe works in adw as well as Claude Code, Codex and OpenCode do, measured the same way. Every
E2E trial of the other harnesses runs on the test images built from our Dev Container Features: the harness Feature
installs the pinned CLI and the toolstack's `adw-configure` wires superpowers and the MCP servers into it. So Vibe
gets the same: a `mistral-vibe` Feature and `adw-configure` registration first, then E2E coverage (Harbor self-test
and `adw e2e`) on top. The part that needs proving most is our own integration: superpowers on Vibe is unofficial
(upstream superpowers loaded as a Claude-format plugin).

## Facts this design relies on (Vibe 3.2.4)

- PyPI package `mistral-vibe` (Python 3.12, installed as a uv tool), binaries `vibe` and `vibe-acp` (ACP server).
- `VIBE_HOME` (default `~/.vibe`) holds `config.toml`, `.env` (API key), `trusted_folders.toml`
  (`trusted = [...]`, `untrusted = [...]`), `plugins/`, `logs/session/`. Any config field can be overridden by a
  `VIBE_<FIELD>` environment variable.
- MCP servers: `[[mcp_servers]]` in `config.toml`; `vibe mcp add NAME --transport stdio --command C --arg A --env K=V`
  and `vibe mcp remove NAME` edit the user config.
- Plugins: each directory in `$VIBE_HOME/plugins/` is a plugin root. A folder with `.claude-plugin/plugin.json` loads
  as a Claude Code plugin; adapted plugins contribute only skills and MCP servers. superpowers' SessionStart hook is
  ignored (warning), so `using-superpowers` is never injected; `agent-dev` names the entry skill itself.
- Project config and project skills load only in a trusted folder.
- Auth: `MISTRAL_API_KEY` (shell or `$VIBE_HOME/.env`, written by `vibe --setup`), or OIDC browser sign-in (device
  flow works headless); `VIBE_TOKEN_STORE=file` keeps OIDC tokens as `0600` files in `$VIBE_HOME`.
- Session store: `$VIBE_HOME/logs/session/unified/<id>/` with JSON chunks and journals; tool calls carry `toolName`
  and `input`, skill loads appear as `vibe.skill_invocation` events.
- Harbor 0.24's built-in `vibe` agent has no ACP mode (`vibe -p` only); our runner drives targets over ACP.
- ccusage does not read Vibe sessions.

## Goals

1. A `mistral-vibe` Dev Container Feature installs Vibe at a pinned version, root-owned, updater off, and is
   built, tested, scanned and published like the other harness Features.
2. `adw-configure` registers the adw MCP servers, superpowers, and workspace trust for Vibe, and Vibe's home
   persists in the state volume, exactly as for the other harnesses.
3. The pin is maintained by the existing tooling: `inventory.mjs` (`update | sync | check`, `outdated`), `refresh`
   (latest mode, min age, same major) and `upgrade`'s pin bumps.
4. The generator treats Vibe as a container harness: `init` adds the Feature, `nextSteps` and the container README
   show its login and start commands, the "run Vibe on the host" note goes.
5. `node e2e/run.mjs run --harness vibe` runs the full `agent-dev` workflow on both tasks with the same contract
   checks, verifier and review judge, and its results are comparable with the other harnesses (above all with
   OpenCode, which runs the same model, `mistral-large-4`).
6. `adw e2e <base> <ticket> vibe` replays a consumer ticket with Vibe as the agent under test.

## Non-goals

- Locking Vibe's Python dependencies. Only the harness version is pinned (decided: we care about the version of
  the harness itself, not its ~80 dependencies). Vibe floats its dependencies within its own constraints at build
  time; Trivy still scans the installed image.
- Cost numbers for Vibe. The E2E records cost as `null` (ccusage cannot read Vibe); tokens are recorded.
- Vibe as the simulated user, verifier, review judge or `adw e2e` answerer/judge (decided). A Vibe-only project
  cannot use `adw e2e` until it selects a second harness.
- Vibe on by default. `DEFAULT_HARNESSES` stays the three existing ids.
- The community superpowers port.

## Anti-goals

- Any change to the behavior, checks or baselines of the other three harnesses (their E2E fingerprints stay
  comparable).
- A user's own Vibe settings, MCP servers or plugins being overwritten or removed by `adw-configure`.
- A secret (Mistral key, OIDC tokens) in an image layer, a committed file or E2E results.

## Approaches

**Pinning a PyPI harness.**
- A. Hashed lockfile: `inventory.mjs sync` generates a `requirements.txt` with hashes, `install.sh` installs with
  `--require-hashes`. Reproducible like `npm ci`, but a new lock path in the tooling.
- **B. Top-level pin (chosen).** `uv tool install mistral-vibe==<pin>`, the pattern the Serena Feature already uses.
  Small tooling change; Vibe's dependencies float.

**How Vibe gets into the E2E container.**
- A. E2E-only install in the task image layer, wired by the Harbor agent. Rejected: no other harness is tested that
  way, the wiring would be throwaway, and the numbers would not measure the product path.
- **B. A real Feature, then E2E on the test images (chosen).** Same path as the other harnesses; also an acceptance
  criterion of #167.

**Container login (decided: both).** API key via `./adw.sh vibe --setup`, and Mistral browser sign-in with
`VIBE_TOKEN_STORE=file`, both persisted in the state volume.

**`adw e2e` (decided: in scope).** `vibe-acp` ships with Vibe, so it is a harness entry plus the session readers.

## Design

### 0. Go/no-go spike first

The Vibe facts above were checked with interactive `vibe` and `vibe -p`; both E2E paths drive `vibe-acp`. Before
building the Feature and its tooling, a short spike installs Vibe the way `install.sh` will, in the base image, and
confirms through `vibe-acp` (driven by `acpx`): the Claude-format superpowers plugin from `$VIBE_HOME/plugins/`
loads, user-config MCP servers load, project skills load in a folder listed in `trusted_folders.toml`, and a skill
load shows up as `vibe.skill_invocation` in the session store. It also settles the left-to-builder questions it can
(environment variable names, MCP server environment, model alias). A failure comes back to the user before any
building.

### 1. The `mistral-vibe` Feature (`features/src/mistral-vibe/`)

- Feature id `mistral-vibe` (the PyPI name); harness id stays `vibe`; short name and binary `vibe`.
- `pins.env` (derived): `PACKAGE=mistral-vibe`, `VERSION=<pin>`, `UV_VERSION=<systemTools.uv>`.
- `install.sh`, shaped like the other harness Features:
  - validates the `version` option (`pinned`, or a version string; anything else is refused with
    `adw mistral-vibe: invalid version option …`);
  - installs uv at `UV_VERSION` if `uv` is missing or another version (same installer and env as Serena:
    `UV_PYTHON_INSTALL_DIR=/opt/uv/python`, `UV_NATIVE_TLS=1`, throwaway cache);
  - `uv tool install --python 3.12 mistral-vibe==$VERSION` with `UV_TOOL_DIR=/opt/agent-tools/harness/vibe/tools`
    and `UV_TOOL_BIN_DIR=/opt/agent-tools/harness/vibe/bin`; a non-`pinned` option installs that version with a
    "pin bypassed" warning;
  - links `vibe` and `vibe-acp` into `/opt/agent-tools/node_modules/.bin` (already on `PATH`);
  - writes `/usr/local/share/adw/harness/vibe.json` (`{package, version, bin}`, version read from the installed
    tool) and `/usr/local/share/adw/pins/mistral-vibe.env`; everything root-owned and world-readable;
  - warns when the toolstack Feature is missing (no MCP/superpowers registration).
- `devcontainer-feature.json`: `containerEnv` sets `PATH`, `VIBE_ENABLE_UPDATE_CHECKS=false` (updater off, like
  `OPENCODE_DISABLE_AUTOUPDATE`), `VIBE_TOKEN_STORE=file` (no keyring in the container), and
  `VIBE_ENABLE_SYSTEM_TRUST_STORE=true` if that is what makes Vibe honor the container's CA bundle (builder verifies;
  certificates must work as they do for the other harnesses). `installsAfter` toolstack.
- `README.md` like the other harness Features.

### 2. `adw-configure` (toolstack Feature)

- `HARNESSES` gains `vibe`; detection stays `commandExists('vibe')`.
- Config file: `$VIBE_HOME/config.toml` (default `~/.vibe`); `managedKey`, `--register-only` and
  `bin/adw-configure` honor `VIBE_HOME` like `CLAUDE_CONFIG_DIR`/`CODEX_HOME`.
- MCP servers: `desiredServers` gets a `vibe` shape (`transport = "stdio"`, `command`, `args`, `env`); registration
  through `vibe mcp add` / `vibe mcp remove`, tracked in the managed state like Claude and Codex, so a user's own
  server is never touched. The environment the servers see must match Codex's (`envVars` such as the .NET ones, and
  `NETWORK_ENV`): if Vibe passes its own environment to stdio servers nothing is needed, otherwise the builder finds
  the equivalent. Serena's marker gets a `harnessArgs.vibe` context (builder picks the fitting one).
- superpowers: a managed symlink `$VIBE_HOME/plugins/superpowers` → the marker's plugin path (`/opt/superpowers`).
  A directory or link there that adw did not create is left alone with a warning (it is the user's). The plugin
  marker needs no new field (`pluginProblem` must not require one for Vibe).
- Base config (next to `codexBaseConfig`): `/workspace` (the `ADW_WORKSPACE`) added to `trusted` in
  `$VIBE_HOME/trusted_folders.toml`, keeping every other entry; nothing else in the user's config is written.
- Home persistence: `.vibe` joins `HOME_ENTRIES` (`runtime.mjs`) and the linked paths in `toolstack/install.sh`.
- A second start writes nothing (the existing idempotence check covers Vibe's files).

### 3. Pin tooling

- `inventory.json`: new section `harnessPyPackages: { "mistral-vibe": "3.2.4" }` (current release at build time).
- `inventory.mjs`:
  - `pinGroup` counts `harnessPyPackages` as `harness` (so `update --harnesses` moves it and `--core` does not);
    `inventoryNames`/`--only` accept it;
  - `resolveUpdates` looks it up on PyPI (`https://pypi.org/pypi/<name>/json`), proposing the newest final release
    (no pre-, post- or dev releases; X.Y.Z only);
  - derived files: `features/src/mistral-vibe/pins.env`; no `package.json`/lockfile for this Feature;
  - `features.json` `harnesses["mistral-vibe"] = { package, version, registry: "pypi" }` (npm entries unchanged);
  - `FEATURE_IDS` and the tests that list harness Features include it.
- `refresh.mjs`: for a `registry: "pypi"` pin, the release lookup reads PyPI's JSON (release upload times) instead
  of `npm view`, and feeds the same `pickHarnessVersion` logic (same major, `harnessMinAgeDays`, never backwards,
  a new major only reported). Overridable for tests like `ADW_NPM`. `pins.mjs` needs no change (X.Y.Z versions).

### 4. Build, test, scan, publish

- `docker/devcontainer-fixture.mjs` `COMMON` gains `mistral-vibe`: every test image, the dind scan image and the
  published composition include it.
- `docker/verify-tools.sh`: `vibe` on `PATH`, `--version` matches the pin; a uv-tool branch for the harness check
  (no `node_modules` path); `PINS` knows `mistral-vibe`.
- `docker/tests/devcontainer-smoke.mjs`: Vibe's MCP servers, superpowers link, trust entry and login persistence.
- Feature tests: `features/test/mistral-vibe/` (pinned version, links, `harness/vibe.json`, root ownership,
  version option, invalid option); the `_global` scenarios that cover every harness check Vibe's registration
  (MCP list, superpowers, trust, `--register-only` into `VIBE_HOME`, second start writes nothing, no secret in
  configs); scenarios that assert absent harnesses include `vibe`; `install-validation.test.mjs` lists it.
- `.github/workflows/features.yml` matrix gains `{ name: mistral-vibe, kind: feature, features: toolstack mistral-vibe }`.
  Publishing and scanning already cover all of `features/src`; `release.yml`'s `check-published` covers it through
  `features.json`.

### 5. Generator

- `HARNESS_TABLE.vibe.feature = 'mistral-vibe'`, so `init`/`featureIds`, `harnessFeatureWarnings`,
  `devcontainer-migrate` and `refresh` include it.
- `container.mjs` `HARNESS_COMMANDS.vibe`: login `./adw.sh vibe --setup` (API key or browser sign-in), start
  `./adw.sh vibe`; the "Vibe is not in the Dev Container yet" note and the host fallback go. The container README
  template gets the Vibe login lines.

### 6. Harbor E2E (`e2e/`)

- `e2e/config.json` `harnesses.vibe`: agent `agents.vibe_subscription:VibeSubscription`, `inventoryPackage:
  "mistral-vibe"`, model `mistral-large-4` (Vibe's alias for it, builder verifies), `agentKwargs: {}`.
  `harnessVersion` also reads `harnessPyPackages`.
- `e2e/agents/vibe_subscription.py`: subclass of Harbor's `Vibe` plus the ACP mixin.
  - `install`: uses the image's Vibe; fails if its version differs from the requested one (like OpenCode's).
  - `acp_command`: `vibe-acp` with `VIBE_HOME` under the synced agent log dir, so the session store comes back with
    the trial; model selected per run.
  - `acp_install`: writes the Mistral key into that `VIBE_HOME/.env` (`0600`; removed again with the results'
    credential scrub), then `VIBE_HOME=… ADW_WORKSPACE=/workspace adw-configure --register-only`, so MCP servers,
    superpowers and trust are registered exactly as at container start.
- Auth: the Mistral entry of the existing OpenCode credentials file (`auth.opencodeCredentials`) is the key; no new
  secret file. Preflight checks it for `vibe`; the key is a staged secret, redacted from results and leak-checked.
- Seeds: `seedTask(t, 'vibe')` generates a Vibe-only project (only `.agents/skills/…`, no `openai.yaml`).
  `only_own_harness` treats that as Vibe's own; the fingerprint records Vibe's skill path without changing the
  other harnesses' fingerprints.
- Readers (`metrics.mjs`, `trial.mjs`): a Vibe session-store reader feeding `targetTokens`, `toolCalls`,
  `toolUsage` (MCP calls grouped by server), tool error count, `showMeRead`, `e2ePerformed`, and
  `softSignals.superpowersActive` from a completed `vibe.skill_invocation` of an entry skill
  (`SUPERPOWERS_ENTRY_SKILLS`). Quota detection recognizes Mistral rate-limit errors. Unit tests run on a fixture
  trimmed from a real trial's session store.
- Default runs: `harnesses.vibe` joins the default harness set of `node e2e/run.mjs run`/`preflight`. It needs no
  new prerequisite: the Mistral key it uses is the one OpenCode's trials already bill.
- Preflight: the model probe for `vibe` runs inside the task's test image (`docker run … vibe -p` with the key passed
  in), not through a host CLI: Vibe is not a host prerequisite. A wrong alias or bad key fails before the run.
- Cost: `ccusageUsage('vibe', …)` returns no cost and says why; reports and `compare` handle `null` cost (no false
  regression, no crash).
- The task image layer needs nothing new (`vibe-acp` comes with the Feature).
- `e2e-run` skill and `docs/adw-e2e/README.md` list `vibe`.

### 7. `adw e2e` (`e2e/local/`)

- Vibe is a valid harness for the agent under test only (decided). `llm.mjs`'s `HARNESSES` splits into the agent
  harnesses (with `vibe`) and the role harnesses (without). When the agent is `vibe`, a role (answerer, verifier,
  review) without its own `harness` falls back to the first other harness the project selected, in table order
  (claude-code, codex, opencode). With none, `adw e2e` refuses and asks for `e2e.<role>.harness`; an explicit
  `e2e.<role>.harness: "vibe"` is refused too. Other agents keep "roles follow the agent".
- `session.mjs`: CLI `vibe`, ACP command `vibe-acp`, session logs from `~/.vibe/logs/session`, auth env
  `MISTRAL_API_KEY`.
- Login: `MISTRAL_API_KEY` from `e2e.env`, or the API key in the project container's `~/.vibe/.env`, copied the way
  the Codex and OpenCode logins are (by stdin, never mounted). A browser sign-in (OIDC) is not carried into trials;
  `adw e2e` says so and asks for an API key.
- Usage text and setup prompts list `vibe`.

### 8. Docs

- README: harness list; "Using Mistral Vibe" rewritten (Feature in the container, `./adw.sh vibe --setup`, trust is
  automatic, superpowers preinstalled, cost not counted); Feature composition examples; `adw e2e` harness list.
- `docker/README.md`, `features/src/toolstack/README.md`, `AGENTS.md` (harness table, Feature list, PyPI pin),
  `.claude/skills/dependency-update-check/SKILL.md` (four harness CLIs, PyPI lookup).

## Upgrade path

- No released adw version has the `vibe` harness yet (the generator part is unreleased on the integration branch),
  so no existing project needs migrating. Projects without `vibe` see no change.
- A project that selects `vibe` gets the Feature from `init`; one whose `devcontainer.json` lacks it gets the
  existing "lacks the Feature" warning from `generate`/`upgrade`. `refresh` and `upgrade` then maintain the pin like
  the others.

## E2E coverage and success

- `npm test` covers the logic (inventory, refresh, adw-configure, generator, E2E readers); the Feature tests and
  `verify-runtime.sh` cover the images.
- Proof: one `node e2e/run.mjs run --harness vibe` over both tasks (via the `e2e-run` skill, repetitions per the
  config unless the user wants fewer for cost), compared with the latest OpenCode run (same model). Success: trials
  complete; `superpowersActive` true; `show_me_read` and the ticket/PR contract checks pass at a rate comparable to
  OpenCode's; failures that remain are explained (model compliance vs. our integration). The spike already saw
  Mistral Large 4 skip the design doc and `writing-plans` once: a model-compliance finding is reported, not hidden.

## Left to the builder

- Exact `VIBE_*` variable names (update checks, trust store) and whether CA certificates need one, verified in the
  built image.
- Serena's Vibe context; how Vibe passes environment to stdio MCP servers.
- The Vibe model alias for Mistral Large 4; session-store parsing details.
- Wording of notes and docs.

## Calls made by the designer (not discussed)

- Feature id `mistral-vibe`; binary and short name `vibe`.
- Vibe installed under `/opt/agent-tools/harness/vibe` (uv tool dir) with uv pinned to the existing `systemTools.uv`.
- MCP registration through `vibe mcp add/remove` (as Claude and Codex use their CLIs), not a `config.d` fragment.
- superpowers through a managed symlink to the image's `/opt/superpowers`, the same checkout the other harnesses load.
- Harbor auth reuses the Mistral entry of the OpenCode credentials file.
- Cost `null` for Vibe in E2E results.
- Vibe is in the default E2E harness set (same Mistral key as OpenCode); its preflight probe runs in the test image.
- The plan starts with the `vibe-acp` go/no-go spike.
- This repo's own `.devcontainer/` is left unchanged.

## Spike findings (vibe-acp)

Go. Vibe 3.2.4 in the published base image, installed as `install.sh` will (uv 0.13.14, `uv tool install --python 3.12
mistral-vibe==3.2.4` into `/opt/agent-tools/harness/vibe/{tools,bin}`, run as `dev`), driven by `acpx@0.26.0 --agent
vibe-acp --approve-all` in a `/workspace` listed in `trusted_folders.toml`:

- **Loaded through `vibe-acp`:** the superpowers symlink in `$VIBE_HOME/plugins/` (15 skills, namespaced
  `superpowers:<name>`, e.g. `superpowers:brainstorming`; `SessionStart` hook ignored with a warning), the user-config
  MCP server (`mcp_context7` with `query_docs`, `resolve_library_id`), the project skill `.agents/skills/hello` (bare
  name `hello`) and `AGENTS.md`. `session/new` returns `_meta.workspace_trust.status: "trusted"`.
- **Skill loads in the store:** a model-loaded skill is an `effect` with `detail.toolName: "skill.read"`,
  `detail.input.name` (`"superpowers:brainstorming"`), `state.status: "completed"`. `vibe.skill_invocation` exists only
  for a *user-typed* `/name`: `userDisplayContent.content[{type: "vibe.skill_invocation", name}]` on the user message
  (it is also rendered as a `skill.read` effect). `superpowersActive` therefore reads completed `skill.read` effects
  and strips the `superpowers:` prefix before matching `SUPERPOWERS_ENTRY_SKILLS`. `tool-calls.jsonl` maps a tool
  call id to `plugin_name: "superpowers"`.
- **Session store** (`$VIBE_HOME/logs/session/unified/<session-id>/`, format
  `mistral.vibe.unified-session-store/v1`): `CURRENT` (`{generation, …}`) → `generations/<generation>/manifest.json`
  → `projection_state.chunks` / `checkpoint.chunks` / `runtime_state.chunks`, each `chunks/<sha256>.json` (a JSON
  array). Projection entries: `type` `message` (`role`, `content[].text`), `reasoning`, `effect` (`detail.toolName`,
  `detail.input`, `state.status` `completed|failed`, `state.error {code, message}`). The manifest's
  `recovery_journal_segment` is the next (usually empty) `journal/<seq>.jsonl`; earlier records are in the lower
  segments. Runtime-state chunk: `[{tool_groups[{name, tools}], skills, …}]`.
- **Tool names:** MCP tools `mcp_<server>.<tool>` (`mcp_context7.resolve_library_id`), built-ins
  `file_system.read_file`, `file_system.bash`, …, `skill.read`, `search_tool_functions` (tool discovery).
  A failed call: `state.status: "failed"`, `state.error.code: "tool_failed"`. ACP mirrors this in
  `tool_call(_update)` with `_meta.tool_name` and `status: "failed"`.
- **Token usage:** `meta.json` `token_usage {input_tokens, output_tokens, total_tokens, cached_input_tokens}`
  (session total; `child_sessions` lists subagents), the same in `listing-summary.json` `entry.session.tokenUsage`, and
  per turn in the ACP `session/prompt` result `usage {totalTokens, inputTokens, outputTokens, cachedReadTokens}`.
  Model in `meta.json` `config.model_name`.
- **Rate limits** (source, not observed): ACP error code `-31001`, message `Rate limit exceeded…` or
  `You're out of Vibe allowance.` (`data.reason: "usage_limit"`); projection turn error `completion_rate_limited`.
- **`vibe mcp add` shape:** `[[mcp_servers]]` with `name`, `transport = "stdio"`, `command`, `args = [...]`,
  optional `startup_timeout_sec`/`tool_timeout_sec` (floats), and `[mcp_servers.env]` `K = "V"`. Re-adding an
  identical server: "already configured", exit 0; same name with other values: exit 1. So an update is
  `vibe mcp remove NAME` then `add` (`remove` of an unknown name exits 0). `vibe mcp add` also creates
  `trusted_folders.toml` (`trusted = []`, `untrusted = []`) if missing.
- **MCP server environment: not inherited.** Stdio servers start from the MCP SDK allowlist (`HOME`, `LOGNAME`,
  `PATH`, `SHELL`, `TERM`, `USER`) plus their `env`; a variable set only on `vibe-acp` (and `MISTRAL_API_KEY`) did not
  reach the server. `adw-configure` must pass `envVars` and `NETWORK_ENV` explicitly with `--env`.
- **Settings:** `VIBE_ENABLE_UPDATE_CHECKS=false` and `VIBE_ENABLE_SYSTEM_TRUST_STORE=true` are accepted under
  `VIBE_STRICT_CONFIG=1` and show as effective in `export.json` `config`. `enable_system_trust_store` already defaults
  to `true` (truststore reads `/etc/ssl/certs/ca-certificates.crt`, so a CA added with `update-ca-certificates` is
  honored); the explicit variable is harmless. Vibe has no `vibe config show`; `vibe -p … --output-dir DIR` writes
  the effective config to `DIR/export.json`.
- **Connectors: must be off for trials.** With an API key, Vibe enables the account's Mistral connectors by default
  (here: GitHub, Gmail, Slack, calendars, SharePoint, Atlassian, …) as tools. `VIBE_ENABLE_CONNECTORS=false` removes
  them (verified through `vibe-acp`); the Harbor agent, `adw e2e` and the preflight probe set it. Also on by default
  and worth a decision: `enable_telemetry`, `enable_pr_monitoring` (watches `gh pr create`), session title generation
  (an extra model call).
- **Model:** model key `mistral-large-4-0` (built-in, works with `VIBE_ENABLE_MODEL_CATALOG=false`); the catalog adds
  the alias `mistral-large-4`. Use `mistral-large-4-0` in `e2e/config.json`. `vibe-acp` takes the model from env
  `VIBE_ACTIVE_MODEL` (aliases resolve; an unknown value falls back to the default silently) or ACP
  `session/set_config_option {configId: "model", value}` (unknown value: error `-32602`), which **persists**
  `active_model` to `$VIBE_HOME/config.toml`; `session/set_model` is not implemented (`-32601`). Use the env variable,
  and read the effective model from `session/new` `configOptions[id=model].currentValue` or `meta.json`.
- **ACP session:** default mode `accept-edits` (modes `ask`, `accept-edits`, `auto-approve`); acpx `--approve-all`
  answers the permission requests. Auth: `MISTRAL_API_KEY` in the environment worked; no `authenticate` call needed.
- **`vibe -p "…" --output json`:** stdout is a JSON array of projection entries; the answer is the last
  `{type: "message", role: "assistant"}` entry's `content[].text`; exit 0. `--output-dir DIR` adds `export.json`
  (`usage`, `outcome: "finished"`, `exit_code`, `error`, `warnings[{message, source}]`, `config`, `vibe_version`).
  The spike's probe: `VIBE_ACTIVE_MODEL=mistral-large-4-0 vibe -p "Reply with exactly: OK" --output json --max-turns 1`
  (`--model ALIAS` per `vibe --help`, not tried).
- **Install:** `uv tool install` creates three binaries: `vibe`, `vibe-acp`, `vibe-app-server` (only the first two
  are linked).
