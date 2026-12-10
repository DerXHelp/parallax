# src/server/schedules – Geplante Sessions (Stufe 1)

Der Planer wiederkehrender Sessions dieses Rechners (`docs/wp/WP-160.md` §4, §5.2; ADR-315/316). Ergebnis, Entscheidungen
und Verdrahtung: `docs/wp/WP-160a.md`. Ein Lauf ist eine normale Session mit `Entry.scheduledRun`; der Planer liest ihre
echten Fakten über den `SessionManager` (später gebunden, `ScheduleEngine`).

| Datei | Inhalt | Owner |
| --- | --- | --- |
| `store.ts` | `openScheduleStore({home, warnings?, …})` über `JsonStore` (`schedules.json`, `schedulesFileSchema`, atomar mit `.bak`, Quarantäne, neuere Version bricht den Start ab), `update` entprellt, `flush` sofort; Verlauf je Plan auf `LIMITS.scheduleRunsMax` gekürzt (`trimRuns`); `createMemoryScheduleStore` (Testdoppel, zählt `writes`/`flushes`) | WP-160a |
| `scheduler.ts` | `createScheduler({store, now?, timers?, timeZone?, …})` – eine serielle Warteschlange, Takt `SCHEDULE_TICK_MS` (30 s), Frist `SCHEDULE_GRACE_MS` (5 min), Abstand `SCHEDULE_START_GAP_MS` (30 s); Durchläufe, Write-ahead `queued`, Auflösen beim Start, Befehle, Notaus (`onStopWork`), `hostState()`; `hostTimeZone()` | WP-160a |
| `activity.ts` | `runBlock`/`isRunActive`/`blockingRun` – ist ein Lauf des Plans aktiv (§4.4 Schritt 3), mit Grund und „seit“ | WP-160a |
| `limits.ts` | `knownLimit`, `usesApiKey`, `limitDecision` – bekanntes Limit (§4.4 Schritt 4): verschieben bis Reset + `LIMIT_DEFER_MARGIN_MS` oder auslassen | WP-160a |
| `runner.ts` | `startRun(engine, start)` – Start über `SessionManager.startScheduledRun` (Kern von `session.create`), Zweig `scheduleBranchName` mit Endung `-2` … bei `BRANCH_EXISTS`; wirft nie | WP-160a |
| `notices.ts` | `createScheduleNotices` – verpasst gesammelt, ausgelassen nur einmal je Plan und Ursache, stumme Projekte, Halten bis 60 s nach dem Start (`NOTICE_HOLD_MS`), zufällige `id` | WP-160a |
| `handlers.ts` | `createScheduleCommands(scheduler)` – die Host-Befehle `schedule.*` (`SCHEDULE_COMMAND_NAMES`) | WP-160a |

Regeln: Pläne ändern sich synchron im Befehl, Starts laufen nur über die Warteschlange des Planers (außer „Jetzt
ausführen“, das sofort startet). Kein Schreiben je Takt. Der Planer fragt nie `process.platform` und liest die Zeit nur
über `now()`/`timers` (Tests: `sessions/testing/scheduleHarness.ts`).

Tests: `store.test.ts` (Temp-Home), `activity.test.ts`, `limits.test.ts`, `notices.test.ts` (rein),
`scheduler.integration.test.ts` (echter Manager, FakeBackend, Memory-Stores, virtuelle Uhr).
