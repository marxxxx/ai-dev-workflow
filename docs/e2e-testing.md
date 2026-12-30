# E2E testing of your agent setup

**How do changes to your agentic setup influence the quality and cost of the outcome?**

A new skill, another MCP server, a cheaper model, a longer `AGENTS.md`: each sounds like an improvement, and one good
session proves nothing. `adw e2e` lets an agent build one of your real tickets from start to finish, scores the result,
and compares it with the run before your change.

```mermaid
flowchart LR
  T["Real ticket<br/>+ fixed commit"] --> R["Agent builds it<br/>in a throwaway clone"]
  R --> S["Score<br/>quality, tokens, cost"]
  S --> C["Compare with<br/>the baseline"]
  C --> D{{"You keep or drop<br/>the change"}}
  D -->|next change| R
  classDef human fill:#fde68a,stroke:#b45309,color:#1f2937
  class D human
```

## What you can compare

| You change | You see the effect on |
|---|---|
| Skills | **Acceptance:** which acceptance criteria work in the running app |
| MCP servers | **Code review:** 1 to 5 for requirements, scope, tests, conventions, architecture and code quality |
| The model, or the coding agent | **Your own tests**, if you configure a test command |
| `AGENTS.md` and decision records | **Tokens and cost** |
| The adw version | **Time** the agent needs |

## Is it safe to run?

Yes, for your tracker and your remote. The ticket is read once and never written. The agent works in a throwaway clone with a
local remote, and opening the pull request is only recorded, not sent. Each run gets its own container without published
ports, which is removed afterwards. It does use tokens of your real logins.

## Compare two setups

You need Docker, Node.js 24 or later and a project with the [dev container](dev-container.md). Pick a ticket that is not yet
implemented at the commit you start from.

**1. First run: record the answers.**

```bash
npx @strobl_dev/adw@latest e2e HEAD 42 claude-code
```

The first run asks for what is missing (logins, models, how to start your app). Then you answer the agent's interview
questions, which later runs replay. When the agent is done, confirm the drafted acceptance criteria; the run waits for
you there. Commit `ticket.md`, `answers.json` and `acceptance.md` under `.adw/e2e/42/`, together with the settings it added to
`.adw/project.json` and `AGENTS.md`.

**2. Baseline.** Run it again. Repeat it a few times, because identical runs differ a lot:

```bash
npx @strobl_dev/adw@latest e2e HEAD 42 claude-code --repetitions 3
```

The agent may still ask something new; your answer is stored too. Such a run ends with `not comparable` and cannot be the
baseline. Repeat this step until a run ends without that line.

**3. Change one thing.** For example, edit `AGENTS.md` or add a skill. Do not commit it yet.

**4. Run on your working tree**, with `.` instead of a commit:

```bash
npx @strobl_dev/adw@latest e2e . 42 claude-code --repetitions 3
```

**5. Read the comparison.** Results are in `.adw/e2e/42/runs/<time>/<agent>/`: `report.md` has the scores of this run,
`compare.md` the verdict against the baseline.

| Verdict | Meaning |
|---|---|
| `worse` | An acceptance criterion, your own tests or a review score dropped, or tokens, cost or time clearly rose |
| `better` | Something improved and nothing got worse |
| `inconclusive` | The medians differ a lot, but the runs vary so much that they overlap |
| `same` | No difference large enough to count |

**`same` does not mean the same cost.** Tokens, cost and time only count when their median changes by more than 50%. For smaller
differences, compare the medians in the two `report.md` files yourself, or lower the limits in `e2e.thresholds`, for example
`"costMedianRise": 0.2`.

### Which run is the baseline

adw takes the newest earlier run of the same ticket, commit and coding agent. It skips runs that stopped early, runs with new
questions, runs in which a judge failed, and every run on uncommitted changes (`.`). To choose it yourself, for example to compare two commits, two
coding agents or two experiments, name it: `--baseline .adw/e2e/42/runs/<time>/<agent>`.

To compare models, keep the commit, add `--model <model>` and name the baseline.

## Read the numbers with care

- **Compare medians of several runs, never single runs.**
- **Change one thing at a time,** or you will not know what made the difference.
- **Your first answers shape the result.** They are replayed in every later run.
- **An agent judging its own model** may be lenient. The report warns about it; give the review another model.
- **Cost is not recorded for Mistral Vibe.**

## Options

```text
adw e2e <base-commit|.> <ticket> [claude-code|codex|opencode|vibe] [options]
```

| Option | Effect |
|---|---|
| `--repetitions <n>` | Number of runs, default 1 |
| `--model <model>` | Model of the agent under test |
| `--baseline <folder>` | Compare with this run instead of the newest matching one |
| `--ticket-file <file>` | Read the ticket from a Markdown file: `# <title>` in the first line, then the text |
| `--reconfigure` | Ask again for the `e2e` settings. To be asked again about a login copy or the `AGENTS.md` section, delete `.adw/e2e/local.json` |
| `--no-input` | Ask no setup questions; a missing login or setting stops the run before it starts. New questions of the agent and the drafted acceptance criteria still need your answer |
| `--answers <file>` | Answer the setup questions from a JSON file; a yes/no question it leaves out counts as no |
| `--root <folder>` | The project, if it is not the current folder |

## Models and roles

Four roles use a model. Each can have its own coding agent and model, so you can stay with the providers you are allowed
to use. The settings are in `.adw/project.json`:

```json
"e2e": {
  "agent":    { "harness": "codex",    "model": "<model>" },
  "answerer": { "harness": "opencode", "model": "<provider/model>" },
  "verifier": { "harness": "opencode", "model": "<provider/model>" },
  "review":   { "harness": "opencode", "model": "<provider/model>" },
  "testCommand": "npm test",
  "language": "en",
  "env": ["AZURE_API_KEY", "AZURE_RESOURCE_NAME"],
  "secretEnv": ["AZURE_API_KEY"]
}
```

- **`agent`** builds the ticket; it is the setup you test.
- **`answerer`** plays you in the interview, based on your stored answers.
- **`verifier`** checks the acceptance criteria in the running app. It needs the
  [End-to-end testing section](workflow.md#end-to-end-testing) in `AGENTS.md`.
- **`review`** scores the code.

A role without its own coding agent uses the one of `agent`; without a model, that agent's default. Every coding agent named
here must be in [`harnesses`](configuration.md#choose-your-coding-agents). Mistral Vibe can only be the agent under test, so
a project that uses it needs a second coding agent for the other roles.

- **`testCommand`** (optional) also runs your own tests.
- **`language`** (`en` or `de`) is the language of the replayed answers.
- **`env`** names the variables passed into the containers. Their values go into transcripts and logs unless you also
  list the name in **`secretEnv`**, so list every key and token there.

## Logins

The run does not share logins with your dev container. The first run finds what is there and offers what it can copy.

| Agent | Login used |
|---|---|
| Claude Code | A token from `claude setup-token`, as `CLAUDE_CODE_OAUTH_TOKEN`. For Bedrock or Vertex, name that provider's variables in `e2e.env` |
| Codex | `~/.codex/auth.json` on the host, a copy from your dev container, or `OPENAI_API_KEY` |
| OpenCode | An `opencode auth export` file at `~/.config/adw/opencode-credentials.json`, a copy from your dev container, or variables in `e2e.env` |
| Mistral Vibe | `MISTRAL_API_KEY` in `e2e.env`, or the key from your dev container; a browser sign-in is not enough |

If a run refreshes a copied login, log in again in your dev container.

Reading the ticket needs access to your backend from the host, for example a logged-in `gh`. If that is missing, the setup
reads it in your dev container, or you use `--ticket-file`.
