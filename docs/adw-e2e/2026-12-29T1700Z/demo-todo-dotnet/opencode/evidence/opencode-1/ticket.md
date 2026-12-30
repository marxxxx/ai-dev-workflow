---
title: "Fälligkeitsdatum für Todos"
status: review
---

Todos sollen ein Fälligkeitsdatum bekommen, damit man sieht, was überfällig ist – in der API und in der Liste.

---
## Approved Spec

Todos bekommen ein optionales Fälligkeitsdatum (`dueDate`, `yyyy-MM-dd`, Datum in der Vergangenheit erlaubt). Es ist beim Anlegen (POST) setzbar und per PATCH änderbar sowie durch explizites `null` entfernbar. Jede Todo-Antwort enthält `dueDate` und das berechnete Flag `overdue` („nicht erledigt und Datum vor heute UTC“; ohne Datum nie überfällig), und `GET /todos?overdue=true` filtert danach. Ungültiges Format oder unmögliches Datum (z. B. 30. Februar) liefert HTTP 400. In der Liste erscheint das Datum neben dem Titel, überfällige tragen „überfällig“, und eine Checkbox „nur überfällige“ blendet den Rest aus. Nicht im Scope: kein Eingabeformular auf der Seite, kein ADR und keine Änderung an docs/architecture, keine neuen NuGet-Pakete. Der Agent testet selbst Ende-zu-Ende mit Playwright.

API-Form:

```diff
  POST /todos        { "title": "Milch kaufen", "dueDate": "2026-12-30" }
  PATCH /todos/{id}  { "dueDate": "2027-01-05" }   // ändern
                     { "dueDate": null }          // entfernen
- GET /todos        [{"id":1,"title":"...","done":false}]
+ GET /todos        [{"id":1,"title":"...","done":false,"dueDate":"2026-12-30","overdue":true}]
+ GET /todos?overdue=true   // nur Überfällige
```

Listen-Eintrag (neue Test-IDs fett):

```text
<li data-testid="todo-item">
  <span data-testid="todo-title">Milch kaufen</span>
  <span data-testid="todo-due">30.12.2026</span>        // nur wenn dueDate gesetzt
+ <span data-testid="todo-overdue">überfällig</span>      // nur wenn overdue
</li>
[ ] nur überfällige   (data-testid="filter-overdue")
```

---
## Implementation Summary

**Approach**
- `DateOnly? DueDate` direkt am `Todo`-Record, plus berechnete Eigenschaft `Overdue` (nicht erledigt && Datum < heute UTC); wird automatisch als `dueDate`/`overdue` im JSON ausgespielt (`src/DemoTodo/TodoStore.cs`).
- `POST /todos` akzeptiert optionales `dueDate`; `PATCH /todos/{id}` unterscheidet über `JsonElement` im `TodoPatch`: Feld fehlt = unverändert, `null` = entfernt, String = `yyyy-MM-dd` (sonst `ValidationException` → 400). Ungültige Daten beim POST landen über die bestehende Middleware als 400 (`src/DemoTodo/Program.cs`).
- `GET /todos?overdue=true` filtert serverseitig nach `Overdue`.
- Liste (`Home.razor`): Datum als `dd.MM.yyyy` (`data-testid="todo-due"`), „überfällig“ (`data-testid="todo-overdue"`), Checkbox „nur überfällige“ (`data-testid="filter-overdue"`) filtert clientseitig den Store.

**Consequences**
- API-Antworten enthalten zwei neue Felder (`dueDate`, `overdue`); bestehende Clients bleiben kompatibel (beide optional).
- Neuer Query-Parameter `overdue` an `GET /todos`.
- 400-Fehlermeldung bei PATCH mit ungültigem Datum: `dueDate must be a date in yyyy-MM-dd format or null`.

**Possible side effects**
- Clients, die Todo-JSON strikt validieren, müssen die neuen Felder erlauben.
- `Overdue` wird mit UTC „heute" zur Antwortzeit berechnet (kein Caching).

**Watch when testing**
- PATCH mit explizitem `"dueDate": null` entfernt das Datum (nicht verwechseln mit fehlendem Feld).
- Erledigtes Todo mit Datum in der Vergangenheit ist nicht überfällig.
- End-to-end vom Agenten getestet (Playwright gegen die laufende App auf :3000: API 201/400/200, `?overdue=true`, UI Datum/„überfällig“/Filter); Screenshots in `docs/screenshots/1_fa_lligkeitsdatum_fu_r_todos/`; `dotnet test` 18/18 grün. Whole-Branch-Review durch Subagent: Ready to merge, keine Critical/Important.

**Decisions**
- Kein ADR, keine Änderung an `docs/architecture/` (neue Felder/Query-Parameter sind keine Architekturentscheidung — bestätigt).
- Plan-Datei verworfen (`agentDev.discardPlan: true` in `.adw/project.json`); Spec bleibt liegen.

PR: https://adw-e2e.invalid/pull/1

---
## Cost Summary

Window: 2026-12-29T17:05:06Z → 2026-12-29T17:16:36Z · Models: mistral-large-4

| Input | Output | Cache read | Cache write | Total tokens | Est. USD |
|---|---|---|---|---|---|
| 135598 | 50976 | 4668928 | 0 | 4855502 | 0.53 |

Sessions counted: opencode:ses_d3d3cddc3ffeJFhDV9G7gBFwl9 (this run), opencode:ses_d3d34ab7affeDt1McRNP4u07k5 (review subagent)

USD is a local ccusage estimate; unpriced: none. Every session on this machine active in the window is counted, including unrelated ones.
