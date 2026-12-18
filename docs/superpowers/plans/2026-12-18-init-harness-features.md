# init syncs the harness Features Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `adw init` adds the Dev Container Feature of every selected harness that `.devcontainer/devcontainer.json` lacks and removes the Feature of every unselected one, editing the file textually.

**Architecture:** A pure text function in `agent-src/lib/harnesses.mjs` (next to `harnessFeatureWarnings`, same "is a harness Feature" rule) plus a small file wrapper; `onboard.mjs` calls the wrapper in both `init` paths once the selection is known, before the container step, and prints one line per change.

**Tech Stack:** Node >= 24 builtins, `node:test`; JSONC scanners from `agent-src/lib/jsonc.mjs` (`topLevelValue`, `skipTrivia`, `stringEnd`, `valueEnd`, `sameLineComments`).

**Spec:** `docs/superpowers/specs/2026-12-18-init-harness-features-design.md`

## Global Constraints

- Zero runtime dependencies; LF line endings in the repo.
- No new `agent-src/lib/*.mjs` file (so `package.json` `files` stays as it is).
- Textual edit: every byte outside the added/removed members stays as it was (comments, formatting, other Features, options of kept Features).
- A file with no adw harness Feature (`<registry>/<feature>:<anything>` key for a harness with a `feature` in `HARNESS_TABLE`) is never edited. A missing or unparseable file is never edited.
- Added member: `"<registry>/<feature>:<features.features[feature]>": {}`. Removed member: the whole member, options included.
- `upgrade` and `generate` do not change; `generate`/`check` keep their notes.

## Review Focus

- A CRLF `devcontainer.json` (Windows hosts): the inserted line uses `\r\n`, not a bare `\n` (test in Task 1).
- A comment after the anchor member on its line (`"…/opencode:1.0.2": {}, // ours`) stays on the anchor's line (test in Task 1).
- Removing the last member of `features`, so no dangling comma remains, and the result still parses (test in Task 1).
- The selection and the file are disjoint (only `codex` present, `vibe` selected): the new Feature still lands where the old one was (test in Task 1).
- Declined-overwrite `init` with the container question answered "no": the sync still happens (test in Task 2).

---

### Task 1: `syncHarnessFeaturesText` and `syncHarnessFeatures`

**Files:**
- Modify: `agent-src/lib/harnesses.mjs` (after `harnessFeatureWarnings`)
- Test: `agent-src/lib/harnesses.test.mjs`

**Interfaces:**
- Produces:
  - `syncHarnessFeaturesText(text: string, selected: string[], features: { registry: string, features: Record<string,string> }) -> { text: string, added: string[], removed: string[] }` — `added`/`removed` hold Feature ids (`'mistral-vibe'`, `'codex'`), in `HARNESS_IDS` order. Unchanged input returns the same string and empty lists. Throws `Error` naming the Feature when `features.features` has no pin for a Feature it must add.
  - `syncHarnessFeatures(projectRoot: string, selected: string[], features) -> { added: string[], removed: string[] }` — reads `.devcontainer/devcontainer.json` (the module's `DEVCONTAINER` constant), returns empty lists when it is missing or `parseJsonc` fails, writes only when the text changed.

Placement rules (the tests pin them):
- Insert first, then remove. Anchor = the last member of the `features` object (in file order) that is a harness Feature *before* removal. Missing Features are inserted after the anchor in `HARNESS_IDS` order, each on its own line with the anchor line's leading whitespace and the file's line ending (`\r\n` if the text contains one, else `\n`).
- If a comma follows the anchor's value, insert after that comma and any same-line comments (`sameLineComments`) as `<eol><indent>"key": {},`-style members so the existing separator stays valid; if the anchor is the last member, put a `,` right after its value and the new members after its same-line comments.
- Removal of a member drops its key through its value, the comma after it and the rest of its line (whitespace, same-line comments, line break), and the leading whitespace of its line when only whitespace precedes the key. If it is the last member, drop the comma before it instead. Comment lines above a removed member stay (harmless; never lose user text).
- Share the "which keys are harness Features" logic with `harnessFeatureWarnings` (one helper), so both use the same rule.

- [ ] **Step 1: Write the failing tests** in `harnesses.test.mjs` (`R = 'ghcr.io/marxxxx/ai-dev-workflow'`, `FEAT = { registry: R, features: { 'claude-code': '1.0.3', codex: '1.0.3', opencode: '1.0.3', 'mistral-vibe': '1.0.3' } }`):

```js
const BMWEB = `// header comment
{
  "features": {
    "${R}/toolstack:1.0.20": {},
    "${R}/claude-code:1.0.2": {},
    "${R}/codex:1.0.2": {},
    "${R}/opencode:1.0.2": {},
    "${R}/serena:1.0.5": {}
  },
  "remoteUser": "dev"
}
`;

test('syncHarnessFeaturesText adds the selected and removes the unselected harness Features, keeping every other byte', () => {
  const r = syncHarnessFeaturesText(BMWEB, ['claude-code', 'opencode', 'vibe'], FEAT);
  assert.deepEqual([r.added, r.removed], [['mistral-vibe'], ['codex']]);
  assert.equal(r.text, BMWEB
    .replace(`    "${R}/codex:1.0.2": {},\n`, '')
    .replace(`"${R}/opencode:1.0.2": {},\n`, `"${R}/opencode:1.0.2": {},\n    "${R}/mistral-vibe:1.0.3": {},\n`));
});

test('syncHarnessFeaturesText returns the same text when the Features match the selection', () => {
  const r = syncHarnessFeaturesText(BMWEB, ['claude-code', 'codex', 'opencode'], FEAT);
  assert.equal(r.text, BMWEB);
  assert.deepEqual([r.added, r.removed], [[], []]);
});

test('syncHarnessFeaturesText leaves a file without any harness Feature alone', () => {
  const text = `{ "features": { "${R}/toolstack:1.0.20": {} } }\n`;
  assert.equal(syncHarnessFeaturesText(text, ['vibe'], FEAT).text, text);
});

test('syncHarnessFeaturesText keeps a same-line comment on the anchor line', () => {
  const text = `{\n  "features": {\n    "${R}/codex:1.0.2": {}, // ours\n    "${R}/serena:1.0.5": {}\n  }\n}\n`;
  assert.equal(syncHarnessFeaturesText(text, ['codex', 'vibe'], FEAT).text,
    `{\n  "features": {\n    "${R}/codex:1.0.2": {}, // ours\n    "${R}/mistral-vibe:1.0.3": {},\n    "${R}/serena:1.0.5": {}\n  }\n}\n`);
});

test('syncHarnessFeaturesText removes the last member and its options without a dangling comma', () => {
  const text = `{\n  "features": {\n    "${R}/claude-code:1.0.2": {},\n    "${R}/codex:1.0.2": {\n      "version": "0.1.0"\n    }\n  }\n}\n`;
  const r = syncHarnessFeaturesText(text, ['claude-code'], FEAT);
  assert.equal(r.text, `{\n  "features": {\n    "${R}/claude-code:1.0.2": {}\n  }\n}\n`);
  parseJsonc(r.text, 'x');
});

test('syncHarnessFeaturesText puts the new Feature where the only old one was', () => {
  const text = `{\n  "features": {\n    "${R}/toolstack:1.0.20": {},\n    "${R}/codex:1.0.2": {},\n    "${R}/serena:1.0.5": {}\n  }\n}\n`;
  assert.equal(syncHarnessFeaturesText(text, ['vibe'], FEAT).text,
    `{\n  "features": {\n    "${R}/toolstack:1.0.20": {},\n    "${R}/mistral-vibe:1.0.3": {},\n    "${R}/serena:1.0.5": {}\n  }\n}\n`);
});

test('syncHarnessFeaturesText uses the file line ending', () => {
  const crlf = BMWEB.replace(/\n/g, '\r\n');
  const out = syncHarnessFeaturesText(crlf, ['claude-code', 'codex', 'opencode', 'vibe'], FEAT).text;
  assert.equal(out, crlf.replace(`"${R}/opencode:1.0.2": {},\r\n`, `"${R}/opencode:1.0.2": {},\r\n    "${R}/mistral-vibe:1.0.3": {},\r\n`));
});

test('syncHarnessFeaturesText throws when the Feature to add has no pin', () => {
  assert.throws(() => syncHarnessFeaturesText(BMWEB, ['vibe'], { registry: R, features: {} }), /mistral-vibe/);
});

test('syncHarnessFeatures writes only a changed, parseable devcontainer.json', () => {
  // tmp root: missing file -> { added: [], removed: [] }; '{ broken' -> same and file unchanged;
  // BMWEB with ['claude-code','opencode','vibe'] -> file equals syncHarnessFeaturesText(...).text, result lists match
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `node --test --test-name-pattern "syncHarnessFeatures" agent-src/lib/harnesses.test.mjs`
Expected: FAIL — `syncHarnessFeaturesText` is not exported.

- [ ] **Step 3: Implement both functions in `agent-src/lib/harnesses.mjs`** following the placement rules above; scan the members of `features` with `topLevelValue(text, 'features')` and the `jsonc.mjs` scanners, never re-serialize.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test agent-src/lib/harnesses.test.mjs`
Expected: PASS, including the existing `harnessFeatureWarnings` tests.

- [ ] **Step 5: Commit**

```bash
git add agent-src/lib/harnesses.mjs agent-src/lib/harnesses.test.mjs
git commit -m "feat(harnesses): sync the harness Features of devcontainer.json textually"
```

### Task 2: `init` runs the sync; docs

**Files:**
- Modify: `agent-src/lib/onboard.mjs` (`cmdInit` both paths; `setUpContainer` option)
- Modify: `README.md` (the `init` row of the commands table, line ~92; "Using Mistral Vibe", line ~190), `AGENTS.md` (the `harnesses.mjs` bullet: "both warn when `devcontainer.json` disagrees with the selection (never edited)")
- Test: `agent-src/lib/onboard.test.mjs`

**Interfaces:**
- Consumes: `syncHarnessFeatures(projectRoot, selected, features)` from Task 1; `loadFeaturesConfig()` from `container.mjs`.
- Produces: `setUpContainer(projectRoot, container, config, { runRefresh, edited = [] })` — paths in `edited` are not reported as "exists — left untouched".

Behavior:
- Declined-overwrite path: right after the harness question (and `saveHarnesses`), before `askContainer`, call the sync with the new selection.
- Full interview: after `.adw/project.json` is written, before `setUpContainer`, call it with `selectedHarnesses(config)`.
- Print `Added the <feature> Feature to .devcontainer/devcontainer.json.` / `Removed the <feature> Feature from .devcontainer/devcontainer.json.` per change, then once `./adw.sh recreates the container with the changed Features on its next start.` Pass `edited: [DEVCONTAINER_FILE]` to `setUpContainer` when anything changed.

- [ ] **Step 1: Write the failing tests** in `onboard.test.mjs` (write `BMWEB`-like content with `loadFeaturesConfig().registry` keys into `.devcontainer/devcontainer.json`):
  - `cmdInit with declined overwrite syncs the harness Features even without the container step`: existing `.adw/project.json` with `harnesses: ['claude-code','codex','opencode']`; answers `{ overwrite: 'N', harnesses: 'claude-code,opencode,vibe', container: { enabled: 'n' } }` → `harnessFeatures`-style check: file has claude-code, opencode, mistral-vibe and no codex; output matches `/Added the mistral-vibe Feature to \.devcontainer\/devcontainer\.json\./`, `/Removed the codex Feature from \.devcontainer\/devcontainer\.json\./`, `/recreates the container/`.
  - `cmdInit with declined overwrite and the container step does not call a synced devcontainer.json untouched`: same with `container: { enabled: 'y', stack: 'generic' }` and an injected `runRefresh` → output does not match `/devcontainer\.json exists .* left untouched/`.
  - `cmdInit interview syncs an existing devcontainer.json`: no project.json, answers `{ ...GITHUB_ANSWERS, harnesses: 'codex' }` → claude-code and opencode removed, codex kept.
  - The existing test `cmdInit with an existing devcontainer.json reports it untouched` (`{ "mine": true }`) keeps passing unchanged.

- [ ] **Step 2: Run them to verify they fail**

Run: `node --test --test-name-pattern "sync" agent-src/lib/onboard.test.mjs`
Expected: FAIL — the file still has codex / no "Added" line.

- [ ] **Step 3: Implement the wiring in `onboard.mjs`** as described under Behavior.

- [ ] **Step 4: Update the docs** — README `init` row: "If `.devcontainer/devcontainer.json` exists, adds the Features of the selected harnesses and removes those of the others." "Using Mistral Vibe": replace "add … to its `features` yourself (the file is yours; `generate` reminds you)" with "run `init` and add `vibe` to the harnesses: it adds the Feature." `AGENTS.md` `harnesses.mjs` bullet: `init` brings the harness Features of an existing `devcontainer.json` in line with the selection (textually); `generate`/`check` only warn.

- [ ] **Step 5: Run the full suite**

Run: `npm test`
Expected: all tests pass.

- [ ] **Step 6: Commit**

```bash
git add agent-src/lib/onboard.mjs agent-src/lib/onboard.test.mjs README.md AGENTS.md docs/superpowers
git commit -m "feat(init): add and remove harness Features in an existing devcontainer.json"
```
