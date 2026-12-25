# src/web/features/schedules – Geplante Sessions

Owner: **WP-160b**, Stufe 2 **WP-161c**. Auftrag: `docs/wp/WP-160.md` §4.2–§4.9, §5.3 und `docs/wp/WP-161.md` §2 A,
B, D, G, H, §3.4; Entscheidungen ADR-315, ADR-316; Ergebnis `docs/wp/WP-160b.md`, `docs/wp/WP-161c.md`.

Stufe 2 (Einmalig, Schwelle, höchste Laufzeit, `git.branches {cwd}`) nur auf Rechnern mit
`HostState.features.schedulesV2`; ohne das Flag zeigt das Formular nichts davon und sendet die Felder nicht.

Feature importiert keine anderen Features; Querverbindungen über `src/web/shell/requests.ts` (Anfrage `schedules`).
Der Slot `Schedules` wird vom `SchedulesHost` (`shell/AppShell.tsx`) nur gerendert, solange der Dialog offen ist
(`SchedulesSlotProps {request, seq, onClose}`); die Verdrahtung in `App.tsx` macht der Koordinator (Paket 160i). Nur
Rechner mit `HostState.features.schedules`. Sidebar-Zeile, Badge und Einstiege liegen in der Shell (160c).

| Datei | Inhalt |
|---|---|
| `index.ts` | `SCHEDULES_SLOTS` (Slot `Schedules`): lädt `SchedulesDialog` lazy hinter `Suspense`; importiert nichts Schweres |
| `SchedulesDialog.tsx` | Dialog „Zeitpläne“ (WP-167: so heißen sie in der Oberfläche; „Plan“ ist dort Claudes Plan) (Default-Export, so groß wie die Einstellungen): Liste je Rechner, Formular (`draft` → neuer Zeitplan, nur mit Stufe „Verwalten“; Bearbeiten lädt `schedule.get`) oder Aufräumen. Kopf: „Neuer Zeitplan“, bei einem Rechner „Alle pausieren/fortsetzen“. Weitere Anfrage (`seq` + 1) wechselt die Ansicht ohne Remount; `scheduleId` klappt den Verlauf auf und scrollt hin. Ein `draft` vor dem ersten bekannten Rechner wartet auf ihn; `draft.once` öffnet „Einmalig“ in 1 h (nur `schedulesV2`). „Erneut planen“ = Bearbeiten desselben Plans mit Termin in 1 h. Hinweis nach „Speichern und jetzt testen“ mit „Session öffnen“; Schließen mit ungespeicherten Änderungen fragt (`ui/discard-confirm`; „Weiter bearbeiten“ und Esc zurück ins verlassene Feld), während des Aufräumens gesperrt |
| `components/HostSchedules.tsx` | Abschnitt je Rechner (`data-slot="schedule-host"`): Zeitzone, falls abweichend; „Nur ansehen“ ohne Verwalten; offline; leer; `PauseAllButton`; `planKey` |
| `components/ScheduleRow.tsx` | Zeile eines Plans: Name, Probleme, Worktree, Ordner, Rhythmus in Worten bzw. „Einmalig · Di., 15.12. 09:00“, nächster Lauf bzw. „verschoben bis“, Schalter aktiv/pausiert (Notaus eigens genannt), fehlendes Profil, letzter Lauf, „Jetzt ausführen“, Bearbeiten, Löschen mit Bestätigung, Verlauf. Erledigt: „Erledigt · Lauf am …“/„Verpasst am …“, kein Schalter, „Erneut planen“ statt Bearbeiten. „N Worktrees von Läufen“ mit „Aufräumen…“ |
| `components/ScheduleHistory.tsx` | Verlauf über `schedule.get` (neu geladen, wenn sich der Plan ändert), `schedule.markSeen` beim Ansehen mit Problemen |
| `components/RunLine.tsx` | Ein Lauf: Ergebnis mit Grund und „seit“, Link zur Session mit Live-Status (archiviert, entfernt) |
| `components/ScheduleForm.tsx` | Formular: Name, Rechner (nur bei mehreren), Ordner (`FolderBrowser`), Profil (`ProfileSelect`), Prompt, Modell/Modus, Worktree, Rhythmus, Vorschau, Grenzen eines Laufs (nur `schedulesV2`), Schlaf-Hinweis; Feldfehler erst nach einem Speicherversuch (Rhythmus sofort), Ablehnung als `Alert`; „Speichern“ und „Speichern und jetzt testen“ (`schedule.save`, dann `schedule.runNow`). WP-167: der Rechner wechselt nie still – fällt er weg, bleibt der Entwurf mit Hinweis (`data-slot="schedule-host-gone"`) und Speichern ist gesperrt, bis er zurück ist oder (nur neue Zeitpläne) ein anderer gewählt ist; „pausiert“ ist kein Feld des Entwurfs, gesendet wird der aktuelle Stand; ein wartender Einmal-Plan ist mit unveränderter, auch vergangener Zeit speicherbar (`savedOnce`) |
| `components/ModelModeFields.tsx` | Modell („Standard des Profils“ oder aus `profile.models`), Modus (Auto vorgewählt; ohne Auto-Fähigkeit des Modells der Profil-Standard; ohne Katalog Auto mit Hinweis; `dontAsk` = „Nie um Erlaubnis fragen“; Bypass nur mit Profil-Freigabe) |
| `components/RunWorktreeFields.tsx` | „Jeder Lauf in einem neuen Worktree“ nur in Repositories, Basis-Branch, Hinweise §4.2 |
| `components/RecurrenceFields.tsx` | Rhythmus-Arten: Tage (`aria-pressed`), „Täglich“/„Werktags“, 1–4 Zeiten mit 60-Minuten-Regel; Intervall „alle n Stunden von–bis“ am selben Tag; „Einmalig“ (nur `schedulesV2`, beginnt mit „In 1 h“) |
| `components/OnceFields.tsx` | Datum (natives Feld, heute bis 365 Tage) und Uhrzeit in der Zone des Rechners, Kurzwahl „In 1 h“, „Heute …“, „Morgen 09:00“, „Nach dem Limit-Reset (≈ …)“; Fehler sofort |
| `components/RunLimitsFields.tsx` | „Nur starten, wenn das 5-Stunden-Fenster unter [80 %] liegt“ (aus, 50–95 %), „Lauf höchstens“ (Unbegrenzt, 15 min … 8 h) |
| `components/RunCleanup.tsx` | Aufräumen der Lauf-Worktrees eines Plans: je Lauf Datum, Session, läuft ja/nein, `worktree.inspect` nacheinander; Vorauswahl nur gemergt, sauber, inaktiv; sonst nur ausdrücklich mit Warnung; je Lauf `session.close`, `worktree.remove`, `session.setArchived`; Fehler je Zeile, „Trotzdem löschen“ nach gescheitertem Teardown |
| `components/NextRuns.tsx` | Vorschau der nächsten 3 Läufe (`nextOccurrence` mit `HostState.timeZone`), bei „Einmalig“ der eine Termin; ohne Zone der Hinweis aufs Speichern |
| `lib/describe.ts` | Rhythmus in Worten, Wochentage über `Intl`, `formatWhen` (heute/morgen/gestern/Datum in der Zone), `formatOnce` (gespeicherte Wandzeit), `formatDateTime`, `shownTimeZone`, `zoneOrWindow` |
| `lib/run-text.ts` | Text und Ton eines Laufs (alle Ergebnisse und Gründe, Grenze `limitKind`, „nach 1 h gestoppt“), `durationText`, Zeile eines erledigten Plans (`doneText`, `doneTone`) |
| `lib/form.ts` | Entwurf: `newDraft`, `draftOf`, `rescheduleDraft`, Rhythmus-Regeln, `onceIssue`, `draftIssues`, `autoSupport`, `effectiveMode`, `scheduleInputOf` (zod; Stufe-2-Felder nur mit `schedulesV2`) |
| `lib/once.ts` | Einmal-Termine: `onceAt`, `parseOnce`, `onceDateRange`, Kurzwahl `oncePicks`, erreichtes Limit eines Profils (`profileLimitInfo` über gleichen Konfigurationsordner, `reachedLimitUntil`) |
| `lib/run-cleanup.ts` | Lauf-Worktrees eines Plans (`runWorktreesOf`, `runWorktreeCounts`), `isRunActive`, Vorauswahl, `runCleanupPlan` (Zweig nur gemergt, `force` nur für geänderte Dateien) |
| `lib/use-schedule-hosts.ts` | Rechner mit `features.schedules` (dieser, dann verfügbare andere) und ihre Stufe „Verwalten“ |
| `lib/use-form-data.ts` | `profile.models` je Profil, Basis-Branches (Worktrees, mit `schedulesV2` `git.branches {cwd}`, sonst bzw. im Fehlerfall über eine Session desselben Repos) |
| `lib/demo-host.ts` | Nur Tests/Playground: FakeHost mit Plänen aller Ergebnisse, Zone, Profilen, Katalogen; Stufe 2 (`demoV2Options`): Einmal-Pläne, erreichtes Limit, Lauf-Worktrees, Antworten auf `worktree.inspect`/`worktree.remove` |
| `i18n/{en,de}.ts` | Namensraum `schedules` (Startchunk, nur `title`) |
| `i18n-lazy/{en,de,index}.ts` | Texte des Dialogs im Lazy-Chunk (`useScheduleT`, `scheduleT`) |
| `playground.tsx` | `#playground=schedules/<id>`: Liste, Verlauf, Formular (beide Rhythmen), Fehler, Einmal-Pläne (`once`), Formular Stufe 2 (`form-v2`), Aufräumen (`cleanup`), leer, nicht verfügbar |
| `*.test.ts(x)`, `i18n/i18n.test.ts` | Dialog und Formular mit FakeHost, reine Helfer, Playground, Wörterbuch-Parität und keine festen Texte in Attributen |
