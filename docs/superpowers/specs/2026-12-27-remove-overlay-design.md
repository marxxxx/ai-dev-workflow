# Remove the overlay functionality

Ticket: marxxxx/ai-dev-workflow#196 (part of the README overhaul, #195)

## Intent

adw is three areas: workflow, Dev Container, E2E testing. Changing the text of the shipped skills is not one of them, so
the code for it goes, not only its documentation.

## What is removed

1. **Project overrides, `.adw/custom/{agents,skills}/<name>/`**: `body.md` (replaces a skill's body) and `append.md`
   (added to it), the second source in the `DO NOT EDIT` banner, and the move of a renamed unit's folder.
2. **Platform overlays, `agent-src/{agents,skills}/<name>/overlays/<platform>.md`**: per-harness additions inside the
   package. No unit has one.

A skill's rendered text is then its package `body.md` with the tokens filled in. The output for a project without
`.adw/custom/` stays byte-identical.

## Existing projects

- `upgrade` deletes `.adw/custom/`, whatever is in it. It names every deleted file and says once that rules for the
  agents belong in `AGENTS.md`, and that git still has the old text. `--dry-run` lists the same files and deletes nothing.
- The deletion runs only after the config rendered, next to the other obsolete files, so a failing `upgrade` keeps the folder.
- `generate` and `check` ignore the folder, print a note that it no longer applies and that `upgrade` deletes it, and keep
  their exit status rules.
- The old root folder `agent-custom/` is deleted by the same step, where it is. (Changed after the review; first planned as
  a move to `.adw/custom/`. The move broke relative links and asked users with both folders to merge text that then went.)
- `adw e2e` deletes the folder in its throwaway clone, as it applies the other upgrade steps there.
- `docs/updating.md` gets a v0.50 note: what goes, and to move rules to `AGENTS.md` before running `upgrade`.

## Approaches

1. Keep the folder and warn. Loses nothing, but leaves dead files in projects.
2. **Delete it in `upgrade` (chosen by the user).** Clean; the text is only in git afterwards.
3. Say nothing. The rules would stop working unnoticed.

## Not included

- Docker and compose "overlays" (Dev Container migration, its fixtures, the docker-in-docker Feature), CSS `overlay`, and
  the `AGENTS.md` section `adw e2e` adds to an old commit: other things with the same word.
- Old specs, plans and E2E reports: they are history.
- A replacement for `body.md`, a migration of `append.md` into `AGENTS.md` (hand-owned, never written by adw).
- Per-unit `manifest.tokens` with a value per platform: a token feature, unused by this change.

## References that stay

The ticket asks for none anywhere. The upgrade step needs the folder's name: `CUSTOM_DIR`, `LEGACY_CUSTOM_DIR`,
`upgrade.mjs`, their tests, one line in `AGENTS.md`, and the note in `docs/updating.md`.

## Calls made while writing

- No check for uncommitted files before the deletion: `.adw/custom/` was documented as committed, and `upgrade` deletes
  the old compose files the same way. The dry run and the note in `docs/updating.md` are the safeguard.
- No new E2E contract check: the skill text the harnesses get does not change, and the existing checks run on it. Unit
  and CLI tests cover the deletion.
- No version bump here; that is the release's commit. The removal is breaking, so v0.50.0.
