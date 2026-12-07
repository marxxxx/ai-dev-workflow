# Auto-delete the plan file and remember the choice — design

Ticket: #142

## Intent

At close-out `agent-dev` asks whether to discard the plan file (default yes) and, on yes, only keeps it
out of the PR (`git rm --cached`); the file stays on disk. The user wants a yes to **delete** the file
and to be **remembered** in `.adw/project.json`, so later runs delete it without asking. Removing the
key brings the question back.

## Goals / non-goals

- Goal: yes deletes the plan file from disk and from the branch.
- Goal: yes records `"agentDev": { "discardPlan": true }` in `.adw/project.json`; with the key present,
  later runs delete the plan without asking.
- Non-goal: remembering a "no" (my call: a no is asked again next run).
- Non-goal: touching the spec file.
- Non-goal: any generator change. The key is read and written by the agent at runtime; `loadConfig`
  passes unknown keys through, `upgrade` strips only listed keys, `check` is unaffected.

## Approaches

1. **Runtime key in `.adw/project.json`, written by the agent on the feature branch (chosen).** The
   key lands in the run's PR and becomes the team default once merged. Matches the ticket.
2. Rendered token (generator reads the key, body text changes). Rejected: needs a `generate` after
   the first yes, and the generated files would drift until then.
3. Local, uncommitted state. Rejected: the ticket names `.adw/project.json`, and an uncommitted
   change gets lost or committed by accident.

## Design

- `agent-src/skills/agent-dev/body.md`, **Integration options offered** hook: if `.adw/project.json`
  has `agentDev.discardPlan: true`, delete the plan without asking. Otherwise ask as today (default
  yes). On yes, delete the plan (`git rm` if tracked, else delete the file), set the key in
  `.adw/project.json` keeping all other keys, commit both, and tell the user once that removing the
  key brings the question back. Drop "the local file stays for a resume".
- `README.md`: workflow step 3 wording, plus an "Upgrading to v0.44.0" note ("`upgrade` does it").
- Version bump to 0.44.0 (`package.json`, README `@X.Y.Z` references).

## Upgrade path

None beyond regenerating: `upgrade` re-renders `agent-dev`; a missing key means "ask", so existing
projects behave as before until the first yes.

## E2E coverage

- New contract check `plan_choice_recorded` in both the Harbor contract (`e2e/tasks/_shared/tests/checks.mjs`,
  listed in `e2e/lib/trial.mjs`) and the local one (`e2e/local/contract.mjs`): the PR head's
  `.adw/project.json` has `agentDev.discardPlan: true` (so a project that already had the key passes
  too). The persona already accepts the default (yes).
- `plan_discarded` also fails when a plan file is left untracked (or ignored) in the agent's checkout;
  both verifiers can see it (`/workspace` in Harbor, the work clone locally).
- Unit tests for both in `checks.test.mjs`, `contract.test.mjs` and `sandbox.test.mjs`.
