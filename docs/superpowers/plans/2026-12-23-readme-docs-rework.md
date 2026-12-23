# README and Docs Rework Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the 643-line README with a user-focused landing page and move the details to eight linked pages under `docs/`.

**Architecture:** The pages are written first, from the current README and checked against the code; then the README, which links them; then everything that points at old README sections. A throwaway script outside the repo checks links, anchors and forbidden content after every task.

**Tech Stack:** Markdown, Mermaid, one hand-written SVG, Node.js 24 for the check script.

**Spec:** `docs/superpowers/specs/2026-12-23-readme-docs-rework-design.md`

## Global Constraints

- Tagline, verbatim: `**Agents do the work. You make the decisions.**`
- Description, verbatim: "Humans stay in the driver's seat: agents run autonomously within guardrails you define, while condensed specs, decision records and architecture diagrams show you where your judgment is needed."
- E2E question, verbatim, in the README and `docs/e2e-testing.md`: "How do changes to your agentic setup influence the quality and cost of the outcome?"
- README: about 120 lines, at most 160. No version numbers in it; setup commands use `@latest`.
- README and the eight pages: no `node …` command, no `.adw/custom`, no "overlay", nothing about source layout.
- Harness names: Claude Code, Codex, OpenCode, Mistral Vibe (opt-in). Backends: GitHub, Gitea, Azure DevOps, files.
- No sales claims, no invented results. Every command, flag, key and default is checked against the code.
- No behavior change. No new tests: this is prose (`AGENTS.md`, TDD Workstyle). LF line endings, no dependencies.

## Review Focus

- A reader follows an old anchor or link from code, a template or another doc: it must lead to the page that now has the content.
- A user upgrading to v0.49 must still find "push your container work first" and the docker-in-docker warning.
- A Vibe or file-backend user must not read a promise that does not hold for them (cost, draft PR).
- A reader on npmjs.com or in dark mode must be able to read the overview image.
- A user copies a command: it must run as shown, on a project that has no `package.json`.

Each is a check in Task 5.

---

### Task 1: Check script and workflow pages

**Files:**
- Create: `<scratchpad>/check-docs.mjs` (not committed), `docs/getting-started.md`, `docs/workflow.md`, `docs/architecture-docs.md`, `docs/ticketing.md`

**Interfaces:**
- Produces: `node <scratchpad>/check-docs.mjs <repo> <file…>`: exits 1 and lists every relative link whose file or GitHub-style heading anchor is missing, every forbidden string of the Global Constraints in the README or the eight pages, and a README over 160 lines.
- Produces: the anchor `docs/workflow.md#end-to-end-testing`, used by Task 4.

- [ ] **Step 1:** Write the check script. Run it on the current `README.md`: it must fail on forbidden content.
- [ ] **Step 2:** `docs/getting-started.md`: prerequisites; `npx @strobl_dev/adw@latest init`, `generate`, commit; `AGENTS.md` through the agent's `/init`; tooling table (superpowers required, serena, playwright, context7, ccusage recommended; the Dev Container has them); first run `/adw 42` (Codex `$adw 42`); pinning `@<version>` and `check` in CI; optional npm scripts for Node projects.
- [ ] **Step 3:** `docs/workflow.md`: a Mermaid flow with the human decisions marked, then the run's stages, what lands on the ticket, resume, naming, show-me and its opt-out, `## End-to-end testing` (what to put into `AGENTS.md`), cost summary and its limits (not for Vibe; other sessions in the time window count).
- [ ] **Step 4:** `docs/architecture-docs.md`: ADRs (`/adr`, when a run asks, backfill, never rewritten) and C4 diagrams (`/architecture init|update|check`, the four views, sources and `inferred — confirm`), with one small example diagram.
- [ ] **Step 5:** `docs/ticketing.md`: states `new → in-progress → review`; per backend what to install, log in to and configure (facts from `agent-src/includes/ticketing-*.md` and `agent-src/container/ticketing/*.md`); link to `gitea-backend-setup.md`; file backend: the agent may only push the branch.
- [ ] **Step 6:** Run the check script on the four pages. Expected: no findings, except links to pages of Task 2. Commit: `docs: user pages for setup, workflow, architecture docs and ticketing (#195)`.

### Task 2: Container, E2E, configuration and updating pages

**Files:**
- Create: `docs/dev-container.md`, `docs/e2e-testing.md`, `docs/configuration.md`, `docs/updating.md`

**Interfaces:**
- Consumes: the check script and pages of Task 1.
- Produces: the page paths above, used by Tasks 3 and 4.

- [ ] **Step 1:** `docs/dev-container.md`: what is isolated and what is not; start and login; **Use your IDE** as the second section (VS Code *Reopen in Container*; Rider, IntelliJ IDEA and other JetBrains IDEs; shared code, logins and caches; the docker-in-docker one-container rule); moving code (`host` and `adw` remotes); parallel sessions; `rebuild`, `rebuild --force`, `refresh`, pinned mode; Features with one example; docker-in-docker as root-equivalent; proxy and certificates. Source: `agent-src/container/README.md`.
- [ ] **Step 2:** `docs/e2e-testing.md`: opens with the E2E question and a table "what you change → what you compare" (skills, MCP servers, models, `AGENTS.md`, adw version → contract checks, acceptance criteria, review scores, tokens, cost); how to compare two setups step by step (baseline run, change, `adw e2e . <ticket>`, read the comparison); then first run, logins, roles and models, flags, files to commit, limits (variance, self-judging, no cost for Vibe). Facts from `e2e/local/`.
- [ ] **Step 3:** `docs/configuration.md`: commands `init`, `generate`, `check`, `upgrade`, `refresh`, `e2e` and `--root`; files adw writes, who owns them, what to commit; `.adw/project.json` keys with defaults (`project`, `repository`, `ticketing`, `git.prTarget`, `harnesses`, `skills.show-me`, `agentDev.discardPlan`, `container.updates`, `container.harnessMinAgeDays`, `e2e`); choosing harnesses; Mistral Vibe.
- [ ] **Step 4:** `docs/updating.md`: `upgrade --dry-run`, `upgrade`, review and commit, `check` in CI; then the v0.49 note with every warning kept, its last link pointing to `dev-container.md`.
- [ ] **Step 5:** Run the check script on all eight pages. Expected: no findings. Commit: `docs: user pages for container, e2e testing, configuration and updating (#195)`.

### Task 3: README and overview image

**Files:**
- Create: `docs/images/overview.svg`
- Modify: `README.md` (full rewrite)

**Interfaces:**
- Consumes: the eight page paths.

- [ ] **Step 1:** Draw the SVG: project and ticket → three areas → results, human decisions marked (approve the spec, accept the PR). Its own light background card, system fonts, `<title>` and `<desc>`. E2E reads "How do setup changes affect quality and cost?"; Dev Container names "your IDE".
- [ ] **Step 2:** Render it with headless Chrome on a white and a dark page and look at both. No clipped or overlapping text.
- [ ] **Step 3:** Write the README in the spec's order: opening, overview, Workflow, Dev Container (IDE integration among the first bullets), E2E testing (opens with the question; Mermaid loop: change the setup → replay the same ticket → compare quality and cost), Try it, Documentation, License.
- [ ] **Step 4:** Run the check script on the README and all pages. Expected: no findings. Commit: `docs: user-focused README (#195)`.

### Task 4: References and package description

**Files:**
- Modify: `agent-src/lib/onboard.mjs:22-24`, `agent-src/container/README.md:119,197`, `.adw/README.md` (the same two pointers), `docs/adw-e2e/README.md` (last section), `agent-src/README.md:131`, `docker/README.md:201`, `AGENTS.md` (Releasing; Conventions), `package.json` (`description`)

**Interfaces:**
- Consumes: `docs/workflow.md#end-to-end-testing`, `docs/e2e-testing.md`, `docs/dev-container.md`, `docs/updating.md`.

- [ ] **Step 1:** Shipped text uses full URLs, `https://github.com/marxxxx/ai-dev-workflow/blob/main/docs/<page>`; repo docs use relative links.
- [ ] **Step 2:** `docker/README.md:201`: drop the parenthesis, keep the `upgrade` sentence. `agent-src/README.md:131`: drop the link sentence.
- [ ] **Step 3:** `AGENTS.md`: Releasing no longer updates README versions; "README 'Updating' notes" and "README notes" become `docs/updating.md`; add that the README stays a landing page and details go to `docs/`.
- [ ] **Step 4:** `package.json` description: "Agentic development workflow for Claude Code, Codex, OpenCode and Mistral Vibe: from ticket to pull request, with an isolated dev container and E2E tests of your agent setup. Works in any repo."
- [ ] **Step 5:** `grep` for `README "`, `#customizing-the-skill`, `#updating` and `E2E on your project` outside `docs/superpowers`, results, debriefs and fixtures: no stale hit. `npm test`: 1022 pass. Commit: `docs: point references to the new pages (#195)`.

### Task 5: Final verification

- [ ] **Step 1:** Check script on the README, the eight pages and every doc edited in Task 4. Expected: no findings.
- [ ] **Step 2:** Render every Mermaid block of the README and the pages in headless Chrome. Expected: no parse error.
- [ ] **Step 3:** In a throwaway git repo without `package.json`, run the packed CLI (`npm pack`) for `init --answers`, `generate`, `check`, `upgrade --dry-run` as the pages show them. Expected: exit 0.
- [ ] **Step 4:** Go through the Review Focus lines and the ticket's acceptance criteria one by one; fix what fails and commit.
- [ ] **Step 5:** `npm test` and `npm pack --dry-run`. Expected: all pass; the file list is unchanged (91 files).
