# src/web/shell/header-tasks – Tasks in der Kopfzeile (WP-147)

Owner: **Koordinator**. Design: `docs/wp/WP-147.md`, ADR-301.

Die laufenden und fehlgeschlagenen Tasks der Session als Chips in der Kopfzeile, zwischen den Badges und
den Fakten. Ein Chip zeigt Art-Symbol, Namen und Laufzeit als Uhr („3:01“, so breit wie „00:00“ – eine
neue Ziffer verschiebt nichts). Fehlgeschlagene Tasks stehen rot vorn, bis der Nutzer sie im Task-Panel
gesehen hat (`@web/state/task-seen`), höchstens eine Stunde nach ihrem Ende. Hover oder Fokus öffnet
eine Karte mit Details, ein Klick zeigt den Task im Task-Panel (scrollt hin und hebt ihn hervor).

Platz: so viele Chips, wie passen (gemessen an einer unsichtbaren Kopie, `fittingChipCount` aus
`@web/lib/header-tasks`), der Rest hinter „+N“ – eine Liste aller Tasks mit „Task-Panel öffnen“. Passt
kein Chip, steht eine Zähler-Pille (Agenten, Shells, Sonstige, fehlgeschlagen), die dieselbe Liste öffnet.
Die Zone beansprucht die Breite aller Chips (`flex-basis`, gemessen) und wächst in freie Breite; die
Session-Zeile (`children`) bekommt den Rest. Bei Platzmangel gibt sie nach den Pfaden und vor dem Titel nach
(`flex-shrink` 10^5 zwischen 10^8 und 1, `SessionHeader.tsx`), bis hinunter zur Breite der Pille.

| Datei | Inhalt |
| --- | --- |
| `HeaderTasks.tsx` | `HeaderTasks({sessionKey, children, childrenBasis?})` (WP-167: `childrenBasis` = Breite, die die Session-Zeile vor den Pfaden beansprucht) – Zone `data-slot="header-tasks"` (mit Tasks `role="group"`, Mindestbreite = Pille), Chips `data-slot="header-task"` (`data-state` `running`/`failed`, `data-task-id`), „+N“ bzw. Pille `data-slot="header-tasks-more"` mit der Liste (`header-task-row`, `header-tasks-panel`); Messkopie (`data-measure`), ResizeObserver; Daten: `buildTaskRows` (dasselbe Modell wie Task-Panel und Seitenleiste) → `headerTasks` |
| `TaskDetails.tsx` | Karte eines Chips (`data-slot="header-task-card"`): Name, Laufzeit, Agent-Typ, Tokens, Werkzeugaufrufe, „Gerade:“ mit dem Schritt der CLI (`TaskInfo.activity`) und der Zeit des letzten Berichts („vor 12 s“, `roundedElapsed`), nach zwei Minuten ohne Bericht der leise Hinweis „Seit 3 Min. keine Aktivität“ (`header-task-quiet`), Fortschritt; Knopf „Verlauf“ (Agenten, `header-task-transcript`). Kein „Stoppen“ (WP-155): die Karte öffnet beim Überfahren, ein Fehlklick soll nichts beenden – Stoppen geht im Task-Panel über „…“ |
| `actions.ts` | `openTaskPanel`, `showTaskInPanel` (Fokus-Anfrage `focusSidePanelTask` + Tab „Aufgaben“), `openTaskTranscript` (Anfrage `openSubagent`) |
| `HeaderTasks.test.tsx` | Reihenfolge, gesehene Fehler, Klick → Panel, Karte mit Schritt, ohne Stopp, „+N“ und Pille mit gemessenen Breiten |

Texte im Namensraum `navigation` (`navigation.headerTasks.*`, `shell/navigation/i18n`).
