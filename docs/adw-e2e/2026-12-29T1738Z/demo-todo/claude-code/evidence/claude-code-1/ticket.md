---
title: "Fälligkeitsdatum für Todos"
status: review
---

Todos sollen ein Fälligkeitsdatum bekommen, damit man sieht, was überfällig ist – in der API und in der Liste.

---
## Approved Spec
Todos bekommen ein optionales Fälligkeitsdatum `dueDate` (Kalenderdatum `YYYY-MM-DD` oder `null`), setzbar per `POST` und `PATCH`; ein falsches Format oder ein unmögliches Datum (z. B. `2027-02-30`) wird bei beiden mit HTTP 400 abgelehnt. Jede Antwort enthält das berechnete Feld `overdue`: wahr, wenn das Todo nicht erledigt ist und das Datum vor dem heutigen Tag (UTC) liegt; ohne Datum nie überfällig. `GET /todos?overdue=true|false` filtert, andere Werte ergeben 400. Die Liste zeigt Datum und einen roten Hinweis „überfällig“ und hat eine Checkbox „nur überfällige“, die die gefilterte API abfragt. Nicht enthalten: Formular zum Setzen des Datums, Uhrzeiten, Sortierung, Filterzustand in der URL. Keine Architekturentscheidung, keine Architekturänderung; Ende-zu-Ende-Test im Browser durch den Agent.

```diff
 Todo { id, title, done
+       dueDate: "YYYY-MM-DD" | null
+       overdue: boolean }                // berechnet
 
 GET /todos
+  ?overdue=true    → nur überfällige
+  ?overdue=false   → nur nicht überfällige
+  ?overdue=sonst   → 400
```

```text
overdue(todo, now)
  if todo.done or todo.dueDate is null → false
  return todo.dueDate < heute(UTC, now)
```

```mermaid
sequenceDiagram
    participant User
    participant Liste
    participant API
    Liste->>API: GET /todos
    API-->>Liste: Todos mit dueDate, overdue
    User->>Liste: hakt "nur überfällige" an
    Liste->>API: GET /todos?overdue=true
    API-->>Liste: nur überfällige
```

---
## Implementation Summary

**Approach**
- Store validates and keeps an optional `dueDate` (`YYYY-MM-DD` or `null`) and computes `overdue` on every read from an injected clock (`createStore({ now })`), using the UTC day.
- `GET /todos?overdue=true|false` filters on the server; the list page reloads through that filter when "nur überfällige" is toggled (one overdue logic only).

**Consequences**
- Every todo response gains `dueDate` and `overdue`.
- Invalid format or impossible dates (e.g. `2027-02-30`) on POST/PATCH, and any other `overdue` value, return 400.
- PATCH now validates all fields before changing anything; non-object JSON bodies return 400 instead of 500/silent 200.

**Possible side effects**
- API clients that compare whole todo objects see two new fields.

**Watch when testing**
- A todo due today is not overdue; a done todo is never overdue; the day switches at midnight UTC, not local time.
- End-to-end tested by the agent with Playwright: overdue item marked red, filter shows only it and back to all five; screenshots in `docs/screenshots/1_faelligkeitsdatum_fuer_todos/`.

**Decisions**
- No ADR added or superseded (no architecture decision or change, confirmed with the user).
- Candidate to backfill: UTC as the reference day for date logic.

Deferred review minors: stale list on very fast toggling, no error message when loading fails, clock read per todo, repeated `?overdue` accepted, years 0000–0099 rejected.

PR: https://adw-e2e.invalid/pull/1

---
## Cost Summary
Window: 2026-12-29T17:40:40Z → 2026-12-29T17:47:37Z · Models: claude-opus-5-5

| Input | Output | Cache read | Cache write | Total tokens | Est. USD |
|---|---|---|---|---|---|
| 142 | 37,618 | 4,046,742 | 135,914 | 4,220,416 | $2.51 |

Sessions counted: claude:1efe1a63-7d86-478e-ab7e-1b3afad199ce
USD is a local ccusage estimate. Every session on this machine active in the window is counted, including unrelated ones.
