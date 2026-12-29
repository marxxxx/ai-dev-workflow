---
title: "Fälligkeitsdatum für Todos"
status: review
---

Todos sollen ein Fälligkeitsdatum bekommen, damit man sieht, was überfällig ist – in der API und in der Liste.

---
## Approved Spec
Todos bekommen ein optionales Fälligkeitsdatum `dueDate` (`YYYY-MM-DD`), setzbar bei `POST /todos` und `PATCH /todos/:id`, `null` entfernt es; ein ungültiges oder unmögliches Datum (z. B. 30. Februar) gibt HTTP 400. Jedes Todo trägt in der API `overdue`: nicht erledigt, Datum gesetzt und vor heute in UTC; ohne Datum nie überfällig. `GET /todos?overdue=true|false` filtert danach, andere Werte geben 400. Die Liste zeigt das Datum neben dem Titel, markiert überfällige mit dem Wort „überfällig“ und hat eine Checkbox „nur überfällige“, die über den API-Filter neu lädt. Nicht enthalten: Sortierung nach Datum, Uhrzeiten, ein Formular zum Anlegen in der Liste. Kein ADR, keine Architekturänderung; der Agent testet Ende-zu-Ende im Browser.

```text
POST/PATCH /todos  { dueDate: "YYYY-MM-DD" | null }
  falscher Typ, falsches Format oder unmögliches Datum  → 400
GET /todos[?overdue=true|false]
  jedes Todo → { id, title, done, dueDate, overdue }
  overdue = nicht erledigt UND dueDate gesetzt UND dueDate < heute (UTC)
```

```text
Todos
[ ] nur überfällige
• Steuer abgeben   2026-12-01  überfällig
• Milch kaufen     2027-01-05
• Aufräumen
```

---
## Implementation Summary

**Approach**
- Todos haben ein optionales Feld `dueDate` (`YYYY-MM-DD`). Es lässt sich bei `POST /todos` und `PATCH /todos/:id` setzen, `null` entfernt es.
- Der Store berechnet `overdue` bei jedem Lesen: nicht erledigt, Datum gesetzt und vor dem heutigen Tag in UTC. Die Uhr lässt sich für Tests austauschen (`createStore({ now })`).
- `GET /todos?overdue=true|false` filtert. Die Checkbox „nur überfällige“ auf der Liste lädt über diesen Filter neu.

**Consequences**
- Jede Antwort hat jetzt die Form `{ id, title, done, dueDate, overdue }`, `dueDate` ist ohne Datum `null`.
- Ein ungültiges Datum (falsches Format, falscher Typ, unmöglich wie `2026-02-30`) und ein ungültiger `overdue`-Wert geben 400.
- `PATCH` prüft jetzt alle Felder, bevor es etwas ändert. Eine ungültige Anfrage ändert also nichts mehr, auch nicht teilweise.

**Possible side effects**
- Clients, die die genaue Antwortform prüfen, sehen zwei neue Felder.
- Store-Methoden geben jetzt Kopien zurück statt der intern gespeicherten Objekte.

**Watch when testing**
- Rund um Mitternacht UTC: Ein Todo mit dem Datum von gestern ist überfällig, eines mit dem Datum von heute nicht.
- Getestet vom Agenten im Browser (Playwright): Datum neben dem Titel, Wort „überfällig“, die Checkbox filtert und blendet wieder ein, ein erledigtes Todo mit vergangenem Datum wird nicht markiert. Die API-Antworten habe ich per curl geprüft, 30. Februar ergab 400. Screenshots: `docs/screenshots/1_faelligkeitsdatum_fuer_todos/`.
- Zurückgestellte Kleinigkeiten aus dem Review: Ein wiederholter `overdue`-Parameter wird nur nach seinem ersten Wert beurteilt. Die Liste hat keine Fehleranzeige und kann bei schnellem Umschalten veraltete Ergebnisse zeigen. Das Jahr `0000` wird akzeptiert.

**Decisions**
- Kein ADR. Eine lokale Erweiterung der bestehenden API, keine Architekturänderung.
- Kandidat für einen Folge-Ticket (älter als diese Änderung): Ein JSON-Body `null` oder eine Zahl bei POST/PATCH ergibt 500 statt 400.

PR: https://adw-e2e.invalid/pull/1

Ticket: #1

---
## Cost Summary
Window: 2026-12-29T15:10:06Z → 2026-12-29T15:17:38Z · Models: claude-opus-5-5

| Input | Output | Cache read | Cache write | Total tokens | Est. USD |
|---|---|---|---|---|---|
| 130 | 34,801 | 3,440,513 | 129,101 | 3,604,545 | 2.30 |

Sessions counted: claude:d9d6d841-1dcd-4013-afae-f4d9628d1319
USD is a local ccusage estimate. Every session on this machine active in the window is counted, including unrelated ones.
