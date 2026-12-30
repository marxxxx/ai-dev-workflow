---
title: "Fälligkeitsdatum für Todos"
status: review
---

Todos sollen ein Fälligkeitsdatum bekommen, damit man sieht, was überfällig ist – in der API und in der Liste.

---
## Approved Spec
Ticket #1: Todos erhalten ein optionales Fälligkeitsdatum `dueDate` (`YYYY-MM-DD`, echtes UTC-Kalenderdatum, zeitzonenfrei). Beim Anlegen (`POST /todos`) setzbar, später per `PATCH` änderbar oder mit `null` entfernbar; ungültige Werte → 400. Ein Todo ist überfällig, wenn es nicht erledigt ist und `dueDate` strikt vor heute (UTC) liegt. API-Antworten enthalten `dueDate` und ein berechnetes `overdue`; `GET /todos?overdue=true` filtert auf überfällige Todos. Die Liste zeigt das Datum neben dem Titel (`todo-due-date`), überfällige mit dem Wort „überfällig“ (`todo-overdue`), dazu ein Bedienelement „nur überfällige“ (`only-overdue`), das nur die Überfälligen anzeigt. Nicht gebaut: Sortierung, Gestaltungsvorgaben, ADR, Persistenz, Uhrzeiten. E2E-Test durch den Agenten per Playwright laut AGENTS.md. Spec-Datei mit Ticket-Referenz ist im Branch committet.

---
## Implementation Summary

**Approach**
- `dueDate` (optional `YYYY-MM-DD` UTC calendar date) stored per todo in `src/store.mjs`; validated on POST and PATCH (`null` clears it), invalid values → `ValidationError` → HTTP 400
- `overdue` computed at serialization time (!done && dueDate < today UTC); all API responses carry `dueDate` and `overdue`
- `GET /todos?overdue=true` filters server-side (only the exact value "true" filters); the list page shows `todo-due-date` next to the title, marks overdue items with `todo-overdue` („überfällig"), and an `only-overdue` checkbox („nur überfällige") refetches with the filter
- `update()` validates all fields before applying: a rejected PATCH (400) changes nothing

**Consequences**
- Todo API responses gained two additive fields (`dueDate`, `overdue`) — backward compatible
- New query parameter `overdue` on `GET /todos`; list page gained the „nur überfällige“ toggle

**Possible side effects**
- Clients doing strict deep-equal on todo objects will see the new fields
- Error responses from PATCH no longer partially apply (pre-existing pattern, fixed in this change)

**Watch when testing**
- UTC boundary: due today is not yet overdue; done todos are never overdue; `?overdue=false` returns the full list
- E2E: tested by the agent with Playwright against the running app (list rendering, overdue marker, toggle on/off); evidence in `docs/screenshots/1_faelligkeitsdatum_fuer_todos/`; `npm test` 13/13

**Decisions**
- No ADR: optional field in the existing in-memory data model; no new container, module, or dependency
- Whole-branch review: ready to merge, no critical/important findings; one review finding (PATCH 400 partial mutation) re-graded to important and fixed with a test

PR: https://adw-e2e.invalid/pull/1 (draft)

---
## Cost Summary
Window: 2026-12-29T16:49:18Z → 2026-12-29T16:59:05Z · Models: mistral-large-4

| Input | Output | Cache read | Cache write | Total tokens | Est. USD |
|---|---|---|---|---|---|
| 161515 | 43253 | 3751424 | 0 | 3956192 | 0.47 |

Sessions counted: opencode:ses_d3d4b569fffevKe3A4JdYnMMIj, opencode:ses_d3d4501c5ffem2Nl7DMI3e58l1
USD is a local ccusage estimate. Every session on this machine active in the window is counted, including unrelated ones.
