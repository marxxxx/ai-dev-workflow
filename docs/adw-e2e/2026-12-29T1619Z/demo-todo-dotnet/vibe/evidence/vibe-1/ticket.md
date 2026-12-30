---
title: "Fälligkeitsdatum für Todos"
status: review
---

Todos sollen ein Fälligkeitsdatum bekommen, damit man sieht, was überfällig ist – in der API und in der Liste.

---
## Approved Spec

Todos bekommen ein optionales Fälligkeitsdatum (`dueDate`, reines Datum `"YYYY-MM-DD"`, Stichtag UTC) — sichtbar in der JSON-API und in der Liste. Überfällig heißt: nicht erledigt und Datum vor heute (UTC); überfällige Todos erscheinen im JSON mit `overdue: true` und in der Liste mit einer „überfällig"-Markierung neben dem Datum. Per PATCH lässt sich das Datum setzen, ändern und mit `null` wieder entfernen; `GET /todos?overdue=true` filtert die API nach überfälligen Todos, die Liste hat dafür das Bedienelement „nur überfällige". Ungültige Datumsangaben liefern HTTP 400. Der Agent testet selbst Ende-zu-Ende mit Playwright gegen localhost:3000. Kein ADR, keine Architektur-Änderung; kein Sortieren, keine Uhrzeit, kein Löschen von Todos in der UI.

```text
Home.razor
  <ul data-testid="todo-list">
    <li data-testid="todo-item">
      <span data-testid="todo-title">Milch kaufen ✓</span>
      <span data-testid="todo-due-date">2026-12-20</span>
      <span data-testid="todo-overdue">überfällig</span>
  <label><input type="checkbox" data-testid="only-overdue"> nur überfällige</label>
```

```text
POST   /todos   {"title": "A", "dueDate": "2027-01-15"} → 201 mit dueDate + overdue
PATCH  /todos/1 {"dueDate": null} → Datum entfernt; {"dueDate": "2027-02-01"} → geändert; Feld fehlt → unverändert
GET    /todos?overdue=true → nur überfällige; ungültige Werte → 400
```

---
## Implementation Summary

**Approach**
- `Todo` gained `DateOnly? DueDate` and a computed `Overdue` (`!Done && DueDate < today UTC`); both serialize into the JSON automatically (`src/DemoTodo/TodoStore.cs`).
- PATCH distinguishes absent / `null` / date-string for `dueDate` via `JsonObject` binding + `TodoPatch.FromJson` with a `DueDateProvided` flag (`Program.cs`, `TodoStore.cs`).
- `GET /todos?overdue=true|false` filters on the computed value; unparseable values are 400.
- The list page shows the due date (`data-testid="todo-due-date"`, invariant `yyyy-MM-dd`), marks overdue items with „überfällig" (`data-testid="todo-overdue"`), and the „nur überfällige" checkbox (`data-testid="only-overdue"`) filters directly on the injected `TodoStore` — never via the HTTP API.

**Consequences**
- API responses now always include `dueDate` (nullable) and `overdue`; POST accepts `dueDate`; PATCH can set, change and clear it. Invalid date values return 400 `{"error": "..."}`.
- The existing exact-JSON assertion was updated for the two new fields.

**Possible side effects**
- Clients that assumed exactly `{id,title,done}` in responses now see two more fields.
- PATCH with an invalid body on an unknown id returns 400 before 404 (spec was silent).

**Watch when testing**
- Boundary: `dueDate` == today (UTC) is not overdue; done todos are never overdue.
- E2E: tested by the agent with Playwright against `http://localhost:3000` — four seeded todos rendered exactly one „überfällig" marker, and the toggle filtered the list to that item. Evidence: `docs/screenshots/1_faelligkeitsdatum/01-liste-mit-ueberfaellig.png`, `02-nur-ueberfaellige.png`. `dotnet test`: 20/20.

**Decisions**
- No ADR (agreed: an optional field on an in-memory record is local and cheap to reverse); no architecture change.
- Ruling: `JsonElement?` cannot distinguish "absent" from "explicit null", so PATCH binds `JsonObject` — the agreed contract (absent=unchanged, null=clear, string=set, invalid=400) is unchanged.

PR: https://adw-e2e.invalid/pull/1

---
## Cost Summary
Window: 2026-12-29T16:24:35Z → 2026-12-29T16:36:27Z · Models: none recorded

| Input | Output | Cache read | Cache write | Total tokens | Est. USD |
|---|---|---|---|---|---|
| 0 | 0 | 0 | 0 | 0 | 0 (incomplete) |

Sessions counted: none — `ccusage@20 session --json --since 20261229` found no sessions in the window. This run is a Mistral Vibe session, which ccusage does not read, so these numbers do not cover this run.
