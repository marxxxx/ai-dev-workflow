# init syncs the harness Features in devcontainer.json — design

Status: approved 2026-12-18.

## Why

`init` asks for the harness selection but leaves an existing `.devcontainer/devcontainer.json` untouched, so the
selection and the installed harness Features drift apart. Seen on a real project: `upgrade` migrated the compose
setup with the default selection (claude-code, codex, opencode), `init` then selected claude-code, opencode and vibe,
and the container still installed codex and lacked mistral-vibe. `generate` only printed notes.

## Goal

When `init` settles the harness selection and the project already has a `devcontainer.json`, `init` adds the Feature
of every selected harness that is missing and removes the Feature of every harness that is no longer selected.

Non-goals: `upgrade` and `generate` do not change (`generate`/`check` keep their notes as the fallback). No other
Feature (stack, backend, dind) is touched.

Anti-goal: losing the user's edits in the project-owned file — comments, formatting, other Features, options.

## Design

- **When:** in both `init` paths (existing `.adw/project.json` kept with the harness question asked again, and the
  full interview), once the selection is known, if `.devcontainer/devcontainer.json` exists and already holds at
  least one adw harness Feature (`<registry>/<feature>:<version>`) — the same rule as `harnessFeatureWarnings`. A
  file without any adw harness Feature is the user's own setup: left alone.
- **Add:** `"<registry>/<feature>:<pin from config/features.json>": {}`, inserted after the last harness Feature
  present, so the `featureIds` order holds.
- **Remove:** the whole member of an unselected harness Feature, its options included.
- **How:** a textual JSONC edit like `pins.mjs`: every other byte is kept. One printed line per change.
- **No extra prompt:** choosing the harnesses is the consent. A changed `.devcontainer/` makes `./adw.sh` recreate the
  container; `rebuild` in latest mode refreshes the added pin.

## Approaches

1. **init syncs the harness Features textually (picked).** Fixes the drift where the selection is made; keeps the
   file's edits.
2. Re-render `devcontainer.json` from the template on a selection change — rejected: loses the project's edits.
3. Make `generate` fix it — rejected: `generate` never edits the project-owned container files; it stays warn-only.

## Upgrade path and E2E

Existing projects get it by running `init`, the documented way to change the selection; a README line says so. No
E2E check: `agent-dev`'s contract is unchanged; unit tests cover the text edit and both `init` paths.

## Left to the builder

Placement details of the inserted member (indentation and comma follow the neighbouring members), the printed
wording, where the helper lives (next to the pins editing code or in `container.mjs`).
