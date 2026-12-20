# Rename the `agent-dev` skill to `adw` — design

Ticket: #190

## Intent

One brand name: the skill users start is called what the tool is called, and `/adw` / `$adw` is
shorter to type, especially on mobile.

## Goals

- The generated skill is `adw` in every harness: `/adw [ticket]` (Claude Code, OpenCode, Vibe),
  `$adw [ticket]` (Codex).
- An existing project gets it with one `npx @strobl_dev/adw@<new> upgrade`, without reading release
  notes: the old skill stops loading, its customizations keep applying.
- Docs, includes, `init` copy, tests and e2e checks say `adw` for the skill.

## Non-goals

- No `agent-dev` alias skill.
- `.adw/project.json` `agentDev.discardPlan` keeps its name.
- Historical records (`docs/adw-e2e/<ts>/`, older specs/plans/debriefs) stay untouched.
- No change to what the skill does.

## Anti-goals

- A project after `upgrade` that loads both `agent-dev` and `adw`.
- A project's `.adw/custom/skills/agent-dev/` silently no longer applied.
- Docs where "run `adw`" could mean either the skill or the CLI.

## Approaches

- **A. Clean rename, `upgrade` migrates (chosen).** Rename the unit; `upgrade` deletes the old
  banner-carrying skill files and moves the custom dir.
- B. Rename plus a temporary `agent-dev` alias skill — rejected: a second skill loaded every run,
  against the lean rule, and `upgrade` already removes the stale one.
- C. Rename only the trigger, keep the source unit named `agent-dev` — rejected: generated dirs follow
  the name anyway; source and projects would disagree.

## Design

- **Unit:** `agent-src/skills/agent-dev/` → `agent-src/skills/adw/`; manifest `name: adw`, description
  triggers on `/adw` or `$adw`, display name `{{project.name}} ADW`, default prompt `Use $adw …`.
- **Upgrade:** add `agent-dev` to `OBSOLETE_UNITS.skills` (deletes `.claude/`, `.opencode/`,
  `.agents/skills/agent-dev/…` only when they carry that unit's banner). Move
  `.adw/custom/skills/agent-dev/` to `.adw/custom/skills/adw/` when the target does not exist;
  if both exist, keep both and report it. `adw e2e`'s sandbox already calls `removeObsoleteOutputs`;
  it applies the custom-dir move too, so a base commit from before the rename replays faithfully.
- **Docs wording:** the skill is "the `adw` skill" / `/adw`; the CLI is always written as
  `npx @strobl_dev/adw …`, `adw e2e`, or `./adw.sh`. README gets an "Upgrading to v0.48.0" note:
  `agent-dev` is now `adw` (`/adw`, `$adw`); `upgrade` does it, including `.adw/custom/`.
- **E2E:** `checks.mjs`, `verify.mjs`, `fingerprint.mjs`, `metrics.mjs`, the Harbor instruction and
  the `adw e2e` opening/fallback prompts (`language.mjs`, `answerer.mjs`) use `adw`. The existing
  `only_own_harness` contract check then proves the renamed skill is the one generated; an e2e run
  shows the agent picks up `/adw`.
- **Release:** `0.48.0` (user-visible command change).

## Architecture

No architecture decision (a rename, reversible with the same upgrade mechanism; follows existing
conventions) and no architecture change (no container, external system, or module boundary).

## Left to the builder

- Exact wording of renamed prose; the `answerer.mjs` negation regex stays correct for "adw Skill".
- Test cases for the custom-dir move (moved, target exists, absent).
