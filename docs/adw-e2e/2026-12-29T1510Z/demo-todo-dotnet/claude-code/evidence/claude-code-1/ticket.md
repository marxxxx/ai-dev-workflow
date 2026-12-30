---
title: "Fälligkeitsdatum für Todos"
status: review
---

Todos sollen ein Fälligkeitsdatum bekommen, damit man sieht, was überfällig ist – in der API und in der Liste.

---
## Approved Spec
Todos bekommen ein optionales Fälligkeitsdatum `dueDate` (reines Kalenderdatum `YYYY-MM-DD`), das per API beim Anlegen gesetzt und per PATCH gesetzt, geändert oder (mit `null`) entfernt werden kann; ungültige Formate und unmögliche Daten wie der 30. Februar ergeben 400. Jede Todo-Antwort enthält ein berechnetes `overdue`: nicht erledigt und Datum vor heute (UTC), ohne Datum nie überfällig. `GET /todos?overdue=true|false` filtert danach. Die Liste zeigt Datum und den Hinweis „überfällig“ und hat ein Kontrollkästchen „nur überfällige“. Nicht enthalten: Sortierung, Erinnerungen, Gestaltung, Bearbeiten in der Liste. Kein ADR, keine Architekturänderung; der Agent testet Ende-zu-Ende selbst.

```diff
 Todo { id, title, done
+       dueDate: "YYYY-MM-DD" | null
+       overdue: bool }          # berechnet: !done && dueDate < heute (UTC)

 POST  /todos        { title, dueDate? }
 PATCH /todos/{id}   { title?, done?, dueDate? }
+                    # dueDate fehlt → unverändert · null → entfernen · String → prüfen + setzen
 GET   /todos
+      ?overdue=true|false   # andere Werte → 400
```

```text
[ ] nur überfällige                     ← overdue-filter
• Steuer abgeben  fällig 2026-12-01  überfällig     ← todo-due, todo-overdue
• Milch kaufen    fällig 2027-01-15
• Ohne Datum
```

---
## Implementation Summary

**Approach**
- `TodoStore` validates `dueDate` strictly as `YYYY-MM-DD` (`TryParseExact`, invariant culture) and throws `ValidationException` → 400 `{"error":"dueDate must be a valid date (YYYY-MM-DD)"}`.
- `overdue` is computed on every read from an injected `TimeProvider` (UTC date); the API (`GET /todos?overdue=true|false`) and the list page share `List(bool? overdue)`.
- `TodoPatch.DueDate` is a raw `JsonElement`, so PATCH distinguishes absent (keep), `null` (clear) and a string (set).
- List page shows "fällig YYYY-MM-DD", "überfällig" and a checkbox "nur überfällige" (`todo-due`, `todo-overdue`, `overdue-filter`).

**Consequences**
- Every todo JSON now carries `dueDate` (or `null`) and `overdue`.
- `TimeProvider.System` is registered in DI.

**Possible side effects**
- API clients comparing exact JSON see two new fields.
- The list does not live-refresh after API changes (pre-existing).

**Watch when testing**
- A todo due today is not overdue; one due yesterday (UTC) is, unless done.
- `?overdue=TRUE` is accepted and POST with a numeric `dueDate` returns a generic 400 message (deferred minors).
- End to end tested by the agent: API calls via curl and list plus filter toggle in Playwright; screenshots in `docs/screenshots/1_faelligkeitsdatum_fuer_todos/`. Found and fixed missing spaces between title, date and marker.

**Decisions**
- No ADR added or superseded (confirmed with the user).
- Candidate to backfill: in-memory singleton store shared directly by API and Blazor page.

PR: https://adw-e2e.invalid/pull/1

---
## Cost Summary
Window: 2026-12-29T15:11:10Z → 2026-12-29T15:20:20Z · Models: claude-opus-5-5

| Input | Output | Cache read | Cache write | Total tokens | Est. USD |
|---|---|---|---|---|---|
| 166 | 48,744 | 4,867,763 | 145,387 | 5,062,060 | 2.98 |

Sessions counted: claude:78c660d8-f525-4038-a64c-6840c7249152
USD is a local ccusage estimate. Every session on this machine active in the window is counted, including unrelated ones.
