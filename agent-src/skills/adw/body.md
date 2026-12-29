# {{project.name}} ADW

Take one change from request to pull request with the **superpowers** workflow, unmodified. This
skill only adds what superpowers does not know about: the optional ticket, and two closing comments.
Read `{{ticketing.include}}` only when you touch the ticket or open a PR, and `{{cost.include}}` only
when you report cost.

## 1. Start

1. Record the start time: `date -u +%Y-%m-%dT%H:%M:%SZ`.
2. Read `AGENTS.md`.
3. If a ticket id was given: read the ticket and its comments, then move it to `in-progress`. If it
   already was, this run **resumes** an earlier one. Find where that one stopped, working on the
   ticket's branch (see **Naming**) if one exists:
   - **Spec file, no plan** — the ticket has a `{{artifact.spec}}` comment, and the branch holds the
     spec file that carries the ticket reference. If the branch already holds the implementation
     (its plan was discarded at integration), continue at **Integration options offered**.
     Otherwise skip brainstorming: invoke the superpowers `writing-plans` skill with that spec,
     then follow the workflow from there.
   - **Spec file and plan** (a plan file for that spec) — development was interrupted. Compare the
     plan's tasks with the branch's commits and working tree to find what is done, confirm that with
     the user, then continue executing the plan from the first unfinished task, as its header says.
   - **Otherwise** — continue with section 2, with the ticket and its comments (including a
     `{{artifact.spec}}` comment whose spec file is not found) as context.

   The **Scope agreed** hook has already fired for a posted `{{artifact.spec}}`; do not post it again.
   When resuming, if no `{{artifact.costSummary}}` comment covers the earlier session, ask whether to
   post a partial one for it first (section 4), and have the user confirm the window start (suggest
   when the ticket moved to `in-progress` or its last cost comment, if the backend shows it).
4. No ticket: ask the user whether you should **create a ticket** for this work. If yes, create it
   once brainstorming has settled the scope (see below); from then on it is the run's ticket, exactly
   as if its id had been given. If no, the flow is the same, and the summaries are printed instead of
   posted.

## 2. Superpowers workflow

Invoke the superpowers `brainstorming` skill and follow the workflow it leads you through, as its skills
write it. This skill adds only the hooks below. They are events, not steps: apply each one whenever
it occurs, wherever the workflow puts it.

**Worktree preference, declared by the user: no worktree.** Work on a branch in the current checkout,
never in a git worktree. When integration is offered, first push the branch to the `host` remote if the
checkout has one, so the user can fetch it on their host (`git fetch adw`).

- **Requirements interview** — a ticket is **context, not a spec**: tickets are often incomplete,
  so feed its content in as background and never skip or shorten the interview because a ticket
  exists. Note the ticket reference in a written spec. If the change has user-visible behavior (UI,
  user flows), also ask the user whether you should test it end to end in the running app or they
  prefer to test it manually. If they want you to but `AGENTS.md` has no end-to-end section, say so
  right away. Record the answer, together with the checks it covers, in the agreed scope.
- **Approaches compared** — read the project's architecture decision records (ADRs) for the area
  first; `AGENTS.md` says where they are. If an approach contradicts an accepted ADR, tell the user:
  choosing it means superseding that ADR.
- **Spec or plan written, handed to the user for review** — lead with a **show-me** view of its
  design, so the user can judge it without reading the whole file; the file stays the record.
  show-me is user-invoked only, so read `{{showMe.skill}}` and follow it. If it is
  missing, say once that adw's `upgrade` command installs it, then continue without it.
- **Scope agreed** (brainstorming hands over to building, at whatever size it chose) — the ticket
  must say what gets built. If the user asked for a new ticket, create it now with the ticket
  include's commands (it starts in `in-progress`): a short title and a few sentences summarizing the
  agreed scope as its description (add the ticket number to a written spec). With a given ticket,
  post with the include's commands as `{{artifact.spec}}` comments: for a written spec a condensed
  view of it, otherwise the agreements reached in the conversation, or nothing if the ticket already
  said everything. The condensed view is for people who will not read the whole spec: run show-me
  again on the final, approved spec, then write 3–5 sentences on what gets built and what explicitly
  does not, followed by the text views show-me produced that clarify the requirement (Mermaid
  included), as they are. None are forced: a trivial spec may need no view. HTML views stay with the
  user. Without show-me, the sentences alone. Spec and plan files are local working files: never name
  their paths on the ticket. If the scope changes later in the run, post the final version again at
  close-out.
- **Scope agreed: architecture decision?** — settle with the user whether the agreed design makes an
  architecture decision: one the project's ADR guidance lists, or one that is expensive to reverse
  and that a later reader would question (a new technology or dependency, module boundaries or how
  modules communicate, data model or storage, a public API, a cross-cutting policy such as a
  security default). Following an existing ADR or convention, a bug fix, or a local change is not
  one. A spec does not record a decision: it is a working file. Settle in the same question whether
  the design will add, remove or change a container (a separately running unit), an external system
  it talks to, or a module or a dependency between modules (a new endpoint or field is none of
  these): propose yes or no with a one-line reason for the user to confirm. Record both answers in
  the agreed scope.
- **Branch created** — name it per **Naming** below.
- **Implementation verified, before integrating** — if the work sits on `{{git.prTarget}}`, move it
  to a branch per **Naming**. Only if the agreed scope says the agent tests end to end: start the
  app as the `AGENTS.md` end-to-end section describes, exercise the changed flows in a browser
  (Playwright), capture evidence outside the repo (screenshots, or observations), and shut the app
  down. If there is no such section, no browser tooling, or startup fails, do not block: report it
  in the summary instead. If you tested it and the change is visual, commit its screenshots: copy one
  per checked flow, showing its final working state without secrets or personal data, to
  `<folder>/<branch>/` as `01-<flow>.png`, `02-<flow>.png`, replacing those of an earlier test.
  `<folder>` is `agentDev.screenshots` in `.adw/project.json`, or `docs/screenshots` if the key is
  missing; with `false`, commit none. If git ignores the folder, do not force it; say so in the
  summary. If the agreed scope includes an architecture decision, record it now with
  the `adr` skill, from the design and the code as built, and commit it on the branch. If the agreed
  scope includes an architecture decision or an architecture change, then document the architecture
  with the `architecture` skill: if `docs/architecture/README.md` exists, in `update` mode,
  otherwise `init`; commit the result on the branch. A change with neither never touches
  `docs/architecture/`.
- **Integration options offered** (merge, PR, keep, discard), or the workflow finishes without
  offering them — do **not** present them: the choice is already made. Base branch
  `{{git.prTarget}}`. If a plan file exists for this work (also from an earlier run), discard it
  without asking when `.adw/project.json` has `"agentDev": { "discardPlan": true }`; otherwise ask
  whether to discard the plan documents (default: yes). On yes, set that key in
  `.adw/project.json` (keep every other key) and tell the user once that removing it brings the
  question back; a no is not recorded. To discard: delete the file (`git rm` if it is tracked on the
  branch) and commit, together with the key. The spec is not affected. Write the implementation summary (section 3), then push the branch and open a
  **draft pull request** with the ticket include's commands, so a human can review and test before
  publishing it. PR title per **Naming** below; the summary plus the ticket reference is the PR
  description.

Besides the screenshots, the spec and plan the workflow writes, if any, are the only durable working
files, the plan only until it is discarded. Only the agreed
scope goes onto the ticket; the plan never does.

### Naming

Both names derive from the ticket: its number, and a **short title** (its title cut to a few words).

- Branch: `<number>_<short_title_slug>`: lowercase ASCII, words joined by `_` (for example
  `42_user_login_form`). Without a ticket: `<short_title_slug>`.
- PR title: `<number>: <short title>` (for example `42: User login form`). Without a ticket:
  `<short title>`.

## 3. Close-out

The `{{artifact.implementationSummary}}` — at most about 250 words. Under each heading, one bullet
per distinct point; never run several points together in one paragraph:

```markdown
## {{artifact.implementationSummary}}

**Approach**
- <what was built and how>

**Consequences**
- <a behavior, API, data, or config change>

**Possible side effects**
- <what else this could affect>

**Watch when testing**
- <a concrete thing to check>
- <end-to-end status: tested by the agent (what, with evidence and the screenshots folder), left to
  manual testing at the user's request, or not tested (why)>

**Decisions**
- <an ADR this change adds or supersedes, or none>
- <an earlier, unrecorded decision the work relied on, as a candidate to backfill>

PR: <link, added once the draft PR exists>
```

Once the draft PR is open, produce the `{{artifact.costSummary}}` per `{{cost.include}}`. With a
ticket, post both as comments and move the ticket to `review`. Without one, print both.

## 4. Failure or interruption

If the work is blocked, abandoned, or stopped by the user before the draft PR exists, ask the user
whether they want a cost summary of the process so far. If yes, produce a **partial**
`{{artifact.costSummary}}` per `{{cost.include}}`; post it on the ticket (or print it) and leave the
ticket at `in-progress`. Failed attempts then still count toward the ticket's cost.

## Guardrails

- Never close the ticket; acceptance is human.
- Never merge and never publish the draft PR; both belong to the human reviewer.
- Never change the context or decision of an accepted ADR; supersede it with a new one.
- Post nothing to the ticket beyond the agreed scope, the implementation summary, and the cost
  comments.
