# src/web/features/tasks – Aufgaben (Phase 3)

Owner: **WP-55**. Auftrag und Ergebnis: `docs/wp/WP-55.md` (Design: `docs/wp/WP-50.md`, ADR-149,
ADR-150).

Task-Panel (Tab „Aufgaben“ des Seitenpanels, Slot `TasksPanel`: Hintergrund-Tasks mit Stop je
Task, „Alle stoppen“, `session.stopTask`) und die angeheftete Aufgabenleiste über dem Composer
(Slot `TaskStrip`, aus `SessionDetail.todos`).

WP-154 (ADR-305): Das Panel behält jeden Task der Unterhaltung, ohne Zeitfenster. Oben „Läuft · N“, darunter
„Beendet · N“ (neueste zuerst, einklappbar, solange kein Status gewählt ist). Filter-Chips nach Status und Art mit
Anzahl gelten je Session. Vordergrund-Shells sind keine Tasks (`@shared/tasks`).

WP-147: Fehlgeschlagene Tasks sind rot umrandet und gelten als gesehen, sobald das Panel sie zeigt (`markTasksSeen`;
die Kopfzeile nimmt dann ihre roten Chips weg). Ein Chip der Kopfzeile bittet über `useSidePanelTaskFocus` um einen
Task: Filter und Einklappen geben nach, das Panel scrollt hin, gibt der Zeile den Fokus und hebt sie zwei Sekunden
hervor.

## Exporte

| Datei | Export | Zweck |
| --- | --- | --- |
| `index.ts` | `TASKS_SLOTS` (`TasksPanel`, `TaskStrip`) | WP-60 spreizt sie in `APP_SLOTS` (App.tsx); beide Lazy-Chunks, der Strip-Slot prüft vorher billig auf offene Todos; WP-152: `TASKS_SESSION_STATE` (Präfix `STRIP_STORAGE_PREFIX` der Leiste, für das Aufräumen je Session) |
| `TasksPanel.tsx` | `TasksPanel` (`{ sessionKey }`, default) | Panel-Inhalt (Tests, Playground) |
| `TaskStrip.tsx` | `TaskStrip` (`{ sessionKey }`, default) | Aufgabenleiste (Tests, Playground) |
| `playground.tsx` | `demos`, `slots` | Playground `#playground=tasks/<id>` |

## Aufbau

| Pfad | Inhalt |
| --- | --- |
| `lib/rows.ts` | rein, Panel-Helfer: WP-154 `taskState` (laufend, fehlgeschlagen, fertig), `filterTaskRows`, `taskFacets` (Anzahl je Chip innerhalb der Wahl der anderen Gruppe, vorhandene Arten), `summaryRepeatsTitle`/`commandRepeatsTitle`; `canStopTask` + Schalter `TASK_STOP_BASH` (seit WP-147 Re-Export aus `@web/lib/task-rows`, auch für die Kopfzeile), `finishedDuration` – nur im Panel-Chunk. Das Zeilenmodell (`buildTaskRows`, `TaskRow`, `runningTaskCount`) liegt seit WP-71 in `@shared/tasks` (vorher CR3-02 `@web/lib/task-rows`, dort bleibt der Selektor `selectTaskSources`), weil Kopfzeile und Sidebar (`SessionSummary.runningTasks` des Servers) dieselbe Zählung nutzen (ohne Ambient-Tasks, ohne Vordergrund-Shells – WP61-06, seit WP-154 auch die des Haupt-Agenten –, `pending`-Tool-Calls nicht laufend – CR3-07) |
| `lib/todo-progress.ts` | rein: `todoProgress` (erledigt/gesamt, aktiver Eintrag, offen) – als einziges Modul statisch im Start-Chunk (`index.ts`, R5W-01) |
| `state/tasks.ts` | `useTaskRows` (rendert nur bei Änderungen an Task-Items/Hintergrundliste neu), `stopTasks` (nacheinander über `stopTask` aus `@web/state/tasks`) – nur im Panel-Chunk |
| `state/todos.ts` | `useTodos` (Leiste und Panel; zieht `rows.ts` nicht in den Leisten-Chunk) |
| `state/view.ts` | WP-154: Filter (Status, Art), „Beendet eingeklappt“ und die Hervorhebung nach einem Chip der Kopfzeile je Session, global im Fenster (zustand), nach dem Neuladen alles sichtbar; `showAllTasks` hebt Filter und Einklappen auf; geht mit der Session (`TASKS_SESSION_STATE`, R5W-08) |
| `state/strip.ts` | Auf/Zu der Leiste je Session in localStorage (`storageKey('tasks','strip',…)`, Fehler geschluckt) |
| `components/` | `TaskFilterBar` (WP-154: zwei `ToggleGroup` – Status, immer einer gewählt, ohne Zeilen deaktiviert; Art ab zwei Arten, zweiter Klick zeigt alle), `TaskRowView` (WP-154: „Im Transkript zeigen“ – `revealItem` mit `itemId`, `task-reveal` –, Befehl einer Shell – `task-command` –, Zusammenfassung nur, wenn sie nicht die Beschreibung wiederholt, lange auf vier Zeilen mit „Mehr zeigen“, beendete nicht mehr ausgegraut; WP-147: Beschreibung über die volle Breite, bis zu zwei Zeilen, daneben „Verlauf“ als Symbol – WP-74: „Verlauf“ an Agent-Zeilen → Shell-Anfrage `openSubagent` mit der Task-ID als Agent-ID, `data-slot="task-transcript"` –; WP-155: „Stoppen“ nur im Menü „…“ eines laufenden Tasks (`task-menu`, Eintrag `task-stop`), nie als Knopf auf der Karte; darunter Art, Agent-Typ, Laufzeit als Uhr, Tokens/Tool-Aufrufe, Status; „Gerade:“ mit dem Schritt der CLI und der Zeit des letzten Berichts, nach zwei Minuten „Seit … keine Aktivität“ – `task-activity`, `task-quiet` –; Zusammenfassung, Ausgabedatei als `FileLink` – nicht bei Agenten; fehlgeschlagen rot umrandet, `data-failed`; `data-highlighted`, die Zeile ist per `tabIndex -1` fokussierbar), `TodoItems` (Liste mit Status-Icons) |
| `testing.ts` | Fixtures + FakeHost-Szenario (Tests, Playground) |
| `i18n/en.ts`, `i18n/de.ts` | Namespace `tasks` (registriert in `src/web/i18n/dictionaries.ts` bzw. `dictionary.de.ts`, ADR-153) |

## Regeln

- Stop im Composer beendet nur den Turn (F4); Hintergrund-Agents stoppt man hier oder in der
  Agent-Karte des Transkripts.
- Ambient-Tasks (keine Nutzeraktivität) erscheinen nie.
- Keine Imports aus anderen Features; Dateiverweise nur über den Slot `FileLink`, die Leiste öffnet
  das Panel über `requestShell({ kind: 'sidePanel', sessionKey, tab: 'tasks' })`.
