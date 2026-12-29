---
title: "Fälligkeitsdatum für Todos"
status: review
---

Todos sollen ein Fälligkeitsdatum bekommen, damit man sieht, was überfällig ist – in der API und in der Liste.

---
## Approved Spec

Todos erhalten ein optionales `dueDate` als echten Kalendertag im Format `YYYY-MM-DD`; `null` entfernt das Datum, ein ausgelassenes Feld lässt es bei PATCH unverändert. Alle Todo-Antworten enthalten `dueDate` und den bei jedem Zugriff neu berechneten booleschen Status `overdue`: Nur nicht erledigte Todos mit einem Datum vor dem heutigen UTC-Tag sind überfällig. GET `/todos?overdue=true` liefert ausschließlich diese Todos; ohne Parameter werden alle geliefert, andere Werte einschließlich `false` ergeben HTTP 400, ebenso ungültige Datumswerte bei POST und PATCH, ohne gespeicherte Daten zu verändern. Die Liste zeigt Datum und „Überfällig“ und bietet die anfangs deaktivierte Checkbox „nur überfällige“, die den API-Filter nutzt; der Agent prüft API, UTC-Grenzen, Filterumschaltung und leere Trefferlisten selbst Ende-zu-Ende mit Playwright. Es entstehen keine weiteren Filter, Formulare, Erinnerungen oder Persistenz; gemäß Nutzervorgabe ist dies keine Architekturentscheidung und keine Architekturänderung, daher kein ADR und keine Änderung der Architekturdokumentation.

```text
heute = aktueller UTC-Kalendertag
überfällig = nicht erledigt
             und Fälligkeitsdatum vorhanden
             und Fälligkeitsdatum < heute
```

---
## Implementation Summary

**Approach**
- Optionales Fälligkeitsdatum mit strikter Kalenderprüfung und bei jedem Zugriff neu berechnetem UTC-Überfälligkeitsstatus im bestehenden Store umgesetzt.
- API-Filter und Checkbox „nur überfällige“ verwenden dieselbe serverseitige Regel; die Liste zeigt Datum und Überfälligkeitskennzeichnung.

**Consequences**
- Todo-Antworten enthalten zusätzlich `dueDate` und `overdue`; PATCH mit `null` entfernt das Datum.
- Ausschließlich `GET /todos?overdue=true` filtert. Andere Werte einschließlich `false` sowie ungültige Datumswerte bei POST/PATCH ergeben HTTP 400; abgelehnte Änderungen bleiben vollständig unappliziert.

**Possible side effects**
- Clients mit exakten JSON-Vergleichen müssen die zusätzlichen Antwortfelder berücksichtigen.
- Der Status folgt UTC; die Seite aktualisiert ihn beim Laden oder Filtern, ohne automatische Mitternachtsaktualisierung.

**Watch when testing**
- 59 automatisierte Tests bestanden, einschließlich Schaltjahren, atomaren Fehlern und UTC-Tageswechsel ohne Schreibzugriff; zusätzlich in Honolulu und Kiritimati geprüft.
- Ende-zu-Ende vom Agenten mit Playwright getestet: gestern/heute/morgen, ohne Datum, erledigte Todos, Filter ein/aus samt API-Aufruf, Datum ändern/entfernen, leere Trefferliste und Netzwerkfehler mit erfolgreichem Wiederholen.
- Fünf Screenshots als Belege: `docs/screenshots/1_faelligkeitsdatum_todos/`; Test-App anschließend beendet. Unabhängiges Review ohne Befund.

**Decisions**
- Gemäß Nutzervorgabe keine Architekturentscheidung, kein ADR und keine Änderung der Architekturdokumentation.
- Übernommene bestehende Vorgaben: Node-Builtins und In-Memory-Speicher; die bisher in AGENTS.md dokumentierte Speicherwahl wäre gegebenenfalls ein separater Backfill-Kandidat.

PR: https://adw-e2e.invalid/pull/1 (Draft, Basis `main`).

---
## Cost Summary
Window: 2026-12-29T15:29:39Z → 2026-12-29T15:49:42.347Z · Models: gpt-6.1-sol, gpt-6.3-astra

| Input | Output | Cache read | Cache write | Total tokens | Est. USD |
|---|---|---|---|---|---|
| 144993 | 33966 | 3736188 | 0 | 3915147 | $1.230631 |

Sessions counted: codex:2026/12/29/rollout-2026-12-29T15-29-26-01a2c26b-ad32-70e1-b1a1-0251ea6de56e, codex:2026/12/29/rollout-2026-12-29T15-40-51-01a2c276-2088-7900-947a-c39006a84196.
USD ist eine lokale ccusage-Schätzung. Alle auf dieser Maschine im Zeitfenster aktiven Sessions werden mitgezählt, einschließlich unabhängiger Sessions und Subagenten. Erfasst mit ccusage@20; Werte entsprechen dem Erfassungsstand.
