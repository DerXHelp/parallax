# src/server/sessions/lib – Helfer der Session-Engine (WP-13b)

Kleine, gekapselte Helfer des SessionManagers („Helfer nur in `*/lib`“). Owner: WP-13b.

| Datei | Exporte | Inhalt |
| --- | --- | --- |
| `serial.ts` | `createSerial()` → `Serial` (`run`, `pending`, `idle`) | Lifecycle-Lock je Eintrag: start/close/resume/rename (ruhend)/Auto-Retry strikt nacheinander, ein Fehler blockiert nichts |
| `timers.ts` | `Timers`, `TimerHandle`, `realTimers`, `createManualTimers()` → `ManualTimers` (`advance`, `runNext`, `pending`, `elapsed`), `settledWithin(timers, work, ms)` (Promise gegen eine Obergrenze auf der Engine-Uhr; Shutdown, frischer Kontext – CR3-S) | Timer-Seam aller Engine-Verzögerungen (Retry, Context, Host-State, Shutdown-Obergrenze, Schlaf); echte Timer `unref()`; manuelle Uhr für Tests (0 ms → nächste echte Makrotask, sonst nur per `advance`) |
| `noticeHold.ts` | `createNoticeHold({audience, nowMs, timers})` → `NoticeHold` (`holdUntil`, `emit` → `delivered`/`held`/`dropped`, `dispose`), `NOTICE_HOLD_MS`, `NOTICE_HOLD_POLL_MS` | Meldungen der ersten Minute nach dem Start warten auf ein Fenster oder einen Beobachter (alle 2 s nachgesehen), danach an den Kanal, den es gibt; Plan-Meldungen (`schedules/notices.ts`) und geplante Nachrichten (`manager.ts`, WP-161) |
| `limits.ts` | `knownLimit`, `usesApiKey`, `limitDecision`, `reachedLimit`, `thresholdReached`, `ProfileLimitFacts` | bekanntes Limit eines Profils (WP-160 §4.4, WP-161): verschieben bis Reset + `LIMIT_DEFER_MARGIN_MS` oder auslassen; genutzt vom Planer und von „später senden“ (aus `schedules/` hierher, WP-167: kein Import im Kreis) |
| `gitBranch.ts` | `readGitBranch(cwd, env, deps?)`, `GIT_BRANCH_TIMEOUT_MS` | `git rev-parse --abbrev-ref HEAD` am Turn-Ende, scheitert das (frisches Repo ohne Commit) `git branch --show-current` (V3-11); `git` nur über `resolveExecutable` (R1-04, nie nackt), kein Git → `null` |

Tests liegen daneben (`*.test.ts`).
