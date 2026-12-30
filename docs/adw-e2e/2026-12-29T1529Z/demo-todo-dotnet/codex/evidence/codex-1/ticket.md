---
title: "Fälligkeitsdatum für Todos"
status: review
---

Todos sollen ein Fälligkeitsdatum bekommen, damit man sieht, was überfällig ist – in der API und in der Liste.

---
## Approved Spec

Todos erhalten ein optionales Kalenderdatum `dueDate` im strikten Format `YYYY-MM-DD`; überfällig ist ausschließlich ein unerledigtes Todo mit Datum vor heute in UTC, sichtbar als `isOverdue` in der API. POST und PATCH akzeptieren nur existierende Kalenderdaten und lehnen falsche Formate, Uhrzeiten und unmögliche Daten wie `2026-02-30` mit HTTP 400 im bestehenden JSON-Fehlerformat ab; bei PATCH behält ein fehlendes Feld das Datum bei und `null` entfernt es. Die Liste zeigt das Datum neben dem Titel, eine Textmarkierung „Überfällig“ und eine zunächst ausgeschaltete Checkbox „nur überfällige“; `GET /todos?overdue=true` filtert nach derselben Regel, während ein fehlender Parameter oder `overdue=false` alle Todos liefert. Der Agent prüft API, Anzeige, interaktiven Filter, Leerzustand, Datumsänderungen und Validierung selbst Ende-zu-Ende mit Playwright; zusätzliche Bearbeitungsformulare, Sortierung, Persistenz und automatische Aktualisierung um Mitternacht sind nicht Teil des Umfangs. Kalenderdatum, UTC und API-Vertrag werden als ADR unter `docs/adr/` festgehalten; Container, externe Systeme und Modulgrenzen ändern sich nicht.

```text
[ ] nur überfällige

Milch kaufen       2026-12-28  Überfällig
Bericht abgeben    2026-12-29
Termin planen      kein Fälligkeitsdatum
Archivieren ✓      2026-12-28
```

---
## Implementation Summary

**Approach**
- Optionales Kalenderdatum mit zentraler Validierung und aktueller UTC-Überfälligkeitsberechnung im gemeinsamen Store ergänzt.
- Datum neben dem Titel, Textmarkierung und interaktive Checkbox „nur überfällige“ umgesetzt.

**Consequences**
- Todo-Antworten enthalten `dueDate` und `isOverdue`; `GET /todos?overdue=true` filtert, fehlender Parameter oder `false` liefert alle Todos.
- PATCH unterscheidet fehlendes Datum (beibehalten) von `null` (entfernen); falsche Formate und unmögliche Daten ergeben HTTP 400 mit JSON-Fehler, ohne Datenänderung.

**Possible side effects**
- Clients mit exakten JSON-Feldvergleichen müssen die beiden zusätzlichen Antwortfelder berücksichtigen.
- Bereits geöffnete Listen aktualisieren sich bei Neuladen oder Filterbedienung; kein automatischer Mitternachts-Refresh.

**Watch when testing**
- Gestern/heute/morgen in UTC sowie erledigte und undatierte Todos bleiben in API und Liste konsistent; Tageswechsel mit kontrollierter Uhr geprüft.
- Agent hat selbst Ende-zu-Ende mit Playwright getestet: Tastaturfilter, Rückwechsel, Leerzustand, API-Filter, Datumsänderung/-entfernung, Validierung und mobile Ansicht. Fünf Screenshots: `docs/screenshots/1_faelligkeitsdatum_todos/`.
- `dotnet test`: 53 bestanden; Browserkonsole ohne Fehler. App und Browser beendet.

**Decisions**
- ADR-0001 dokumentiert Kalenderdatum, UTC und API-Vertrag; Architekturansichten geprüft, keine Strukturänderung.
- Bestehender gemeinsamer In-Memory-Singleton für API und Blazor ist ein möglicher ADR-Nachtrag.

PR: https://adw-e2e.invalid/pull/1 (draft)

---
## Cost Summary
Window: 2026-12-29T15:33:40Z → 2026-12-29T15:56:10Z · Models: gpt-6.1-sol, gpt-6.3-astra

| Input | Output | Cache read | Cache write | Total tokens | Est. USD |
|---|---|---|---|---|---|
| 170688 | 42046 | 5229825 | 0 | 5442559 | 1.598313 |

Sessions counted: codex:2026/12/29/rollout-2026-12-29T15-33-28-01a2c26f-5fd5-79b2-811d-a7f8059675ca, codex:2026/12/29/rollout-2026-12-29T15-54-24-01a2c282-88d6-7452-bb1f-3ca3b3d260a2
USD is a local ccusage estimate. Every session on this machine active in the window is counted, including unrelated ones.
