# src/server/schedules – Geplante Sessions (Stufe 1 und 2)

Der Planer geplanter Sessions dieses Rechners (`docs/wp/WP-160.md` §4, §5.2; ADR-315/316; Stufe 2 `docs/wp/WP-161.md`
§2 A, B, D und §3.2, ADR-319/320). Ergebnis, Entscheidungen und Verdrahtung: `docs/wp/WP-160a.md`, `docs/wp/WP-161a.md`.
Ein Lauf ist eine normale Session mit `Entry.scheduledRun`; der Planer liest ihre echten Fakten über den
`SessionManager` (später gebunden, `ScheduleEngine`).

| Datei | Inhalt | Owner |
| --- | --- | --- |
| `store.ts` | `openScheduleStore({home, warnings?, …})` über `JsonStore` (`schedules.json`, `schedulesFileSchema`, atomar mit `.bak`, Quarantäne, neuere Version bricht den Start ab), `update` entprellt, `flush` sofort; Verlauf je Plan auf `LIMITS.scheduleRunsMax` gekürzt (`trimRuns`); `createMemoryScheduleStore` (Testdoppel, zählt `writes`/`flushes`) | WP-160a |
| `scheduler.ts` | `createScheduler({store, now?, timers?, timeZone?, …})` – eine serielle Warteschlange, Takt `SCHEDULE_TICK_MS` (30 s), Frist `SCHEDULE_GRACE_MS` (5 min), Abstand `SCHEDULE_START_GAP_MS` (30 s); Durchläufe, Write-ahead `queued`, Auflösen beim Start, Befehle, Notaus (`onStopWork`), `hostState()`; `hostTimeZone()`. WP-161: Termine nur über `nextDueOf`/`dueTimesBetween` (Einmal-Pläne, `completedAt`), `once` geprüft (`validateOnce`), Felder der Stufe 2 bleiben bei einem älteren Web stehen, je Durchlauf die höchste Laufzeit (`stopOverdueRuns`) | WP-160a, WP-161a |
| `activity.ts` | `runBlock`/`isRunActive`/`blockingRun` – ist ein Lauf des Plans aktiv (§4.4 Schritt 3), mit Grund und „seit“; WP-161: `isWorking`/`isWaiting` und `isOverdue` (unbeaufsichtigt, Frist vorbei, arbeitet noch oder hat einen geplanten Zug) | WP-160a, WP-161a |
| `limits.ts` | `knownLimit`, `usesApiKey`, `limitDecision` – bekanntes Limit (§4.4 Schritt 4): verschieben bis Reset + `LIMIT_DEFER_MARGIN_MS` oder auslassen; WP-161: `reachedLimit` (jedes Fenster ≥ 100 % mit künftigem Reset, Art `overage` bei Extra-Nutzung), `thresholdReached` (Schwelle des 5-h-Fensters); ohne nächsten Termin (Einmal-Plan) immer verschieben | WP-160a, WP-161a |
| `runner.ts` | `startRun(engine, start)` – Start über `SessionManager.startScheduledRun` (Kern von `session.create`), Zweig `scheduleBranchName` mit Endung `-2` … bei `BRANCH_EXISTS`; wirft nie | WP-160a |
| `notices.ts` | `createScheduleNotices` – verpasst gesammelt, ausgelassen nur einmal je Plan und Ursache (mit `limitKind`, `thresholdPercent`), gestoppt (`stoppedMinutes`, `entryId`), stumme und beim Präsentieren ausgeblendete Projekte (WP-164), Halten bis 60 s nach dem Start (`NOTICE_HOLD_MS`), zufällige `id` | WP-160a, WP-161a |
| `handlers.ts` | `createScheduleCommands(scheduler)` – die Host-Befehle `schedule.*` (`SCHEDULE_COMMAND_NAMES`) | WP-160a |

Regeln: Pläne ändern sich synchron im Befehl, Starts laufen nur über die Warteschlange des Planers (außer „Jetzt
ausführen“, das sofort startet). Kein Schreiben je Takt. Der Planer fragt nie `process.platform` und liest die Zeit nur
über `now()`/`timers` (Tests: `sessions/testing/scheduleHarness.ts`). Ein Einmal-Plan liest seinen Rückfall-Rhythmus
(`recurrence`, nur für ältere Webs) nie. Gestoppt wird ein Lauf nur über `SessionManager.stopScheduledRun` (prüft in der
Sperre der Session erneut).

Tests: `store.test.ts` (Temp-Home), `activity.test.ts`, `limits.test.ts`, `notices.test.ts` (rein),
`scheduler.integration.test.ts` (Stufe 1) und `scheduler.v2.integration.test.ts` (Stufe 2) – echter Manager,
FakeBackend, Memory-Stores, virtuelle Uhr.
