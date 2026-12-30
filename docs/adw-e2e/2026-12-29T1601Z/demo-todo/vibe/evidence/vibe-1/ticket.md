---
title: "Fälligkeitsdatum für Todos"
status: review
---

Todos sollen ein Fälligkeitsdatum bekommen, damit man sieht, was überfällig ist – in der API und in der Liste.

---
## Approved Spec

Todos bekommen ein optionales Fälligkeitsdatum `dueDate` (ISO-Kalenderdatum `YYYY-MM-DD`, sonst `null`), setzbar beim Anlegen per `POST /todos` und später änderbar oder entfernbar per `PATCH /todos/:id` (`dueDate: null` entfernt es). Ungültige Daten (falsches Format, z. B. 30. Februar) liefern HTTP 400. Überfällig heißt: nicht erledigt, Datum gesetzt und Datum vor heute (UTC) — erledigte und datumslose Todos sind nie überfällig. Die API filtert über `GET /todos?overdue=true`; die Liste zeigt das Datum neben dem Titel, überfällige mit dem Wort „überfällig“, plus Bedienelement „nur überfällige“. Nicht gebaut werden: Uhrzeit/Zeitzone pro Todo, Sortierung nach Fälligkeit, Pflichtfeld, Erinnerungsfunktion. Architekturentscheidung: keine, kein ADR (nur neues Feld + Query-Parameter, kein Container/externes System/Modul/Dependency). Ende-zu-Ende testet der Agent selbst in der laufenden App (Playwright, siehe AGENTS.md); manuelles Testen durch den User ist nicht vorgesehen.

API-Form:

```text
POST /todos        { "title": "Milch kaufen", "dueDate": "2026-01-15" }  → 201 { id, title, done, dueDate }
PATCH /todos/:id   { "dueDate": "2026-01-20" }  → ändern
                   { "dueDate": null }            → entfernen
                   { "dueDate": "30.02.2026" }    → 400 ValidationError
GET  /todos?overdue=true                            → nur überfällige
```

Overdue-Regel:

```text
isOverdue(todo, todayUtc)  // todayUtc = "YYYY-MM-DD" in UTC
  = !todo.done && todo.dueDate !== null && todo.dueDate < todayUtc
```

Listen-Ansicht:

```text
[ ] nur überfällige          ← data-testid="overdue-only"
• Milch kaufen   fällig 15.01.2026  überfällig   ← todo-title, todo-due, todo-overdue
• Yoga           fällig 02.02.2026                 ← todo-due
```

---
## Implementation Summary

**Approach**
- Optionales Feld `dueDate` (ISO `YYYY-MM-DD` oder `null`) am Todo in `src/store.mjs`, Validierung als echte Kalenderprüfung inkl. Schaltjahr; Fehler als `ValidationError` → HTTP 400
- Überfällig-Regel als abgeleitete Eigenschaft: `isOverdue(todo, todayUtc)` = nicht erledigt, Datum gesetzt, Datum < heute (UTC); `GET /todos?overdue=true` filtert serverseitig
- Liste (`public/index.html`): `todo-due` zeigt `fällig DD.MM.YYYY`, `todo-overdue` zeigt „überfällig“, Checkbox „nur überfällige“ (`overdue-only`) filtert clientseitig nach derselben Regel

**Consequences**
- API: `POST /todos` und `PATCH /todos/:id` akzeptieren `dueDate` (`null` entfernt es); jede Todo-Antwort enthält das Feld; `GET /todos?overdue=true` liefert nur Überfällige — rückwärtskompatibel (nur zusätzliches Feld, Default `null`)
- UI: zwei neue `data-testid` (`todo-due`, `todo-overdue`) plus `overdue-only`

**Possible side effects**
- Bestehende API-Clients sehen ein neues Feld `dueDate` in jeder Todo-Antwort
- `update()` bleibt wie vor dem Ticket nicht atomar über mehrere Patch-Keys zugleich (bestehendes Verhalten, Review als Minor deferred)

**Watch when testing**
- 29.02. nur in Schaltjahren gültig; „heute“ ist nicht überfällig; erledigte und datumslose Todos nie überfällig; `?overdue=true` filtert nur bei exakt `true`
- Ende-zu-Ende vom Agenten selbst getestet (laufende App auf PORT=3000, Playwright): Liste, Überfällig-Markierung, Checkbox, API-Filter, 400 bei „30.02.2026“ — Screenshots in `docs/screenshots/1_faelligkeitsdatum_fuer_todos/`

**Decisions**
- Kein ADR: nur Feld + Query-Parameter, kein Container/externes System/Modul/Dependency
- Plan-Dokument nach Implementierung verworfen (`discardPlan: true` in `.adw/project.json`); Spec bleibt liegen

PR: https://adw-e2e.invalid/pull/1

---
## Cost Summary
Window: 2026-12-29T16:03:27Z → 2026-12-29T16:20Z · Models: —

| Input | Output | Cache read | Cache write | Total tokens | Est. USD |
|---|---|---|---|---|---|
| 0 | 0 | 0 | 0 | 0 | 0 |

Sessions counted: none — ccusage@20 reports no sessions for this window. Note: ccusage does not read Mistral Vibe sessions, so this run (Vibe, incl. the reviewer subagent) is not covered by these numbers.
