# src/web/features/schedules – Geplante Sessions

Owner: **WP-160b**. Auftrag: `docs/wp/WP-160.md` §4.2–§4.9, §5.3; Entscheidungen ADR-315, ADR-316; Ergebnis
`docs/wp/WP-160b.md`.

Feature importiert keine anderen Features; Querverbindungen über `src/web/shell/requests.ts` (Anfrage `schedules`).
Der Slot `Schedules` wird vom `SchedulesHost` (`shell/AppShell.tsx`) nur gerendert, solange der Dialog offen ist
(`SchedulesSlotProps {request, seq, onClose}`); die Verdrahtung in `App.tsx` macht der Koordinator (Paket 160i). Nur
Rechner mit `HostState.features.schedules`. Sidebar-Zeile, Badge und Einstiege liegen in der Shell (160c).

| Datei | Inhalt |
|---|---|
| `index.ts` | `SCHEDULES_SLOTS` (Slot `Schedules`): lädt `SchedulesDialog` lazy hinter `Suspense`; importiert nichts Schweres |
| `SchedulesDialog.tsx` | Dialog „Pläne“ (Default-Export, so groß wie die Einstellungen): Liste je Rechner oder Formular (`draft` → neuer Plan, nur mit Stufe „Verwalten“; Bearbeiten lädt `schedule.get`). Kopf: „Neuer Plan“, bei einem Rechner „Alle pausieren/fortsetzen“. Weitere Anfrage (`seq` + 1) wechselt die Ansicht ohne Remount; `scheduleId` klappt den Verlauf auf und scrollt hin. Ein `draft` vor dem ersten bekannten Rechner wartet auf ihn. Hinweis nach „Speichern und jetzt testen“ mit „Session öffnen“; Schließen mit ungespeicherten Änderungen fragt |
| `components/HostSchedules.tsx` | Abschnitt je Rechner (`data-slot="schedule-host"`): Zeitzone, falls abweichend; „Nur ansehen“ ohne Verwalten; offline; leer; `PauseAllButton`; `planKey` |
| `components/ScheduleRow.tsx` | Zeile eines Plans: Name, Probleme, Worktree, Ordner, Rhythmus in Worten, nächster Lauf bzw. „verschoben bis“, Schalter aktiv/pausiert (Notaus eigens genannt), fehlendes Profil, letzter Lauf, „Jetzt ausführen“, Bearbeiten, Löschen mit Bestätigung, Verlauf |
| `components/ScheduleHistory.tsx` | Verlauf über `schedule.get` (neu geladen, wenn sich der Plan ändert), `schedule.markSeen` beim Ansehen mit Problemen |
| `components/RunLine.tsx` | Ein Lauf: Ergebnis mit Grund und „seit“, Link zur Session mit Live-Status (archiviert, entfernt) |
| `components/ScheduleForm.tsx` | Formular: Name, Rechner (nur bei mehreren), Ordner (`FolderBrowser`), Profil (`ProfileSelect`), Prompt, Modell/Modus, Worktree, Rhythmus, Vorschau, Schlaf-Hinweis; Feldfehler erst nach einem Speicherversuch (Rhythmus sofort), Ablehnung als `Alert`; „Speichern“ und „Speichern und jetzt testen“ (`schedule.save`, dann `schedule.runNow`) |
| `components/ModelModeFields.tsx` | Modell („Standard des Profils“ oder aus `profile.models`), Modus (Auto vorgewählt; ohne Auto-Fähigkeit des Modells der Profil-Standard; ohne Katalog Auto mit Hinweis; `dontAsk` = „Nie um Erlaubnis fragen“; Bypass nur mit Profil-Freigabe) |
| `components/RunWorktreeFields.tsx` | „Jeder Lauf in einem neuen Worktree“ nur in Repositories, Basis-Branch, Hinweise §4.2 |
| `components/RecurrenceFields.tsx` | Beide Rhythmus-Arten: Tage (`aria-pressed`), „Täglich“/„Werktags“, 1–4 Zeiten mit 60-Minuten-Regel; Intervall „alle n Stunden von–bis“ am selben Tag |
| `components/NextRuns.tsx` | Vorschau der nächsten 3 Läufe (`nextOccurrence` mit `HostState.timeZone`); ohne Zone der Hinweis aufs Speichern |
| `lib/describe.ts` | Rhythmus in Worten, Wochentage über `Intl`, `formatWhen` (heute/morgen/gestern/Datum in der Zone), `shownTimeZone` |
| `lib/run-text.ts` | Text und Ton eines Laufs (alle Ergebnisse und Gründe) |
| `lib/form.ts` | Entwurf: `newDraft`, `draftOf`, Rhythmus-Regeln, `draftIssues`, `autoSupport`, `effectiveMode`, `scheduleInputOf` (zod) |
| `lib/use-schedule-hosts.ts` | Rechner mit `features.schedules` (dieser, dann verfügbare andere) und ihre Stufe „Verwalten“ |
| `lib/use-form-data.ts` | `profile.models` je Profil, Basis-Branches (Worktrees und `git.branches` über eine Session desselben Repos) |
| `lib/demo-host.ts` | Nur Tests/Playground: FakeHost mit Plänen aller Ergebnisse, Zone, Profilen, Katalogen |
| `i18n/{en,de}.ts` | Namensraum `schedules` (Startchunk, nur `title`) |
| `i18n-lazy/{en,de,index}.ts` | Texte des Dialogs im Lazy-Chunk (`useScheduleT`, `scheduleT`) |
| `playground.tsx` | `#playground=schedules/<id>`: Liste, Verlauf, Formular (beide Rhythmen), Fehler, leer, nicht verfügbar |
| `*.test.ts(x)`, `i18n/i18n.test.ts` | Dialog und Formular mit FakeHost, reine Helfer, Playground, Wörterbuch-Parität und keine festen Texte in Attributen |
