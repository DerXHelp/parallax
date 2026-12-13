# src/web/playground/showcase – README-Screenshots (WP-68, WP-118, WP-159)

Erfundener, aber glaubwürdiger Arbeitstag eines Entwicklers (Donnerstag, 12.11.2026, 14:37): vier
Projekte unter `D:\dev\` (`nordlicht-shop` – Next.js, `fahrplan-api` – FastAPI, `vereinsapp` –
Flutter, `infra` – Terraform), neun laufende und drei archivierte Sessions in allen interessanten
Zuständen. Oberfläche und Inhalte deutsch, Code und CLI-Ausgaben englisch. Keine echten Konten,
Projekte oder Namen; nirgends sichtbar „Fake“, „Sample“ oder „Demo“ (Test in `showcase.test.tsx`).
Seit WP-118: die Session „Produktfilter mit Mehrfachauswahl“ arbeitet im Worktree
`nordlicht-shop\.claude\worktrees\multi-filter` (Branch `multi-filter`), „Flaky Test …“ ist
ungelesen, `dev\infra` stummgeschaltet; der Host meldet `features {git, search, overview}`.
Seit WP-159: „Anwesenheit beim Training“ (`vereinsapp`) endet mit sechs „Fragen im Text“ (Zwischentext,
Liste, Fließtext, zwei Punkte unter „Offen für dich“); die Liste erzeugt die echte Erkennung aus
`@shared/text-questions` wie der Server (`text-questions.ts`), Frage 1 hat eine Antwort, Frage 2
„Entscheide du“; der Host meldet `features.textQuestions`, die Einstellung „Fragen im Text erkennen“ ist an.
Seit WP-160: vier Pläne (`schedules.ts`, Zeitzone Europe/Berlin) – „Lighthouse-Check der Startseite“ (werktags 14:00,
Modus `default`; sein Lauf ist „Lighthouse: Bilder der Startseite“ und wartet auf eine Freigabe), „Abhängigkeiten
aktualisieren“ (mittwochs 11:00, Lauf „Abhängigkeiten aktualisieren“), „Flaky-Tests aufspüren“ (alle 2 h, pausiert,
Lauf „Flaky Test …“ von 10:00) und „Wochenbericht Infrastruktur“ (freitags 16:00, letzter Termin verpasst und gesehen);
die drei Läufe beginnen zu ihrem Termin und tragen das Abzeichen „Geplant“, der Host meldet `features.schedules`.
Seit WP-161 dazu der Einmal-Plan „Release 2.4 vorbereiten“ (morgen 07:30, eigener Worktree, höchstens 1 h, nur unter
80 % des 5-Stunden-Fensters); der Host meldet `features.schedulesV2`.

**Öffnen:** `pnpm dev:web` → `#playground=showcase-overview&bare` (bzw. `showcase-plan`,
`showcase-review`, `showcase-files`, `showcase-search`, `showcase-questions`, `showcase-schedules`). **Bilder neu erzeugen:**
`pnpm exec tsx --tsconfig tsconfig.tools.json scripts/screenshots.ts` (`scripts/README.md`).

| Datei | Inhalt |
|---|---|
| `clock.ts` | `SHOWCASE_NOW` – die Uhr der Screenshots (das Skript hält eine Kopie) |
| `data.ts` | Szenario-Daten: Host-Zustand (`backend: 'sdk'`, Deutsch, Theme „System“, Zoom 85 %, Abo-Limits, stummes Projekt), Summaries, Snapshots mit Details (Review-Kommentare der Filter-Session), offene Entscheidungen (Freigabe, Plan v2), Plan-Versionen und Dateien-Index (`prepareShowcaseHost`); `onCommand` für `git.*`, `review.*`, `search.query`, `session.setUnread` |
| `review.ts` | WP-118: Worktree, Diff (drei Dateien), Git-Status (2 Commits vor `origin`) und zwei Review-Kommentare (einer gesendet, einer offen) der Filter-Session; `showcaseGitCommand`, `showcaseReviewCommand` (Antworten wie der Server, Review als Ops) |
| `search.ts` | WP-118: `showcaseSearch` – Volltextsuche über die Showcase-Daten wie der Such-Worker des Servers (Titel, Fazits, Prompts, Antworten, Seitenfragen; Snippet mit Treffern, neueste zuerst); WP-151: Projektfilter (`search.query.projects`) und `planVersion` der Plan-Treffer |
| `schedules.ts` | WP-160/161: die fünf Pläne mit Verlauf (`showcasePlans` für `FakeHost.setSchedules`, `showcaseScheduleSummaries` für `HostState.schedules`), `showcaseScheduledRun` für das Abzeichen der Läufe, `SHOWCASE_RUN_MINUTES_AGO` (Termine relativ zur Uhr; die Läufe starten dann) |
| `slots.ts` | WP-118: `SHOWCASE_SLOTS` – `ChangesPanel`, `SearchDialog` und (WP-160) `Schedules` der Features per `import.meta.glob` (der Playground lädt sonst nur `features/*/playground.tsx`, statische Feature-Importe verbietet ESLint) |
| `transcripts.ts` | Transkripte der neun Sessions (Schritt-Gruppen, Diff, laufendes Bash, Plan v1 abgelehnt/v2 offen, Explore-Agent im Hintergrund, Seitenfrage, Prompt aus der Claude-App, Review-Nachricht der Filter-Session, Fragen im Text der Anwesenheits-Session) |
| `text-questions.ts` | WP-159: `showcaseTextQuestions` – die „Fragen im Text“ einer Session wie der Tracker des Servers (`textQuestionWindow`, `detectTextQuestions` je Item, `mergeDetectedTextQuestions`, Nummern in Fensterreihenfolge), Antworten je Nummer; so passen Karte, Marken und Zeile der Seitenleiste zum Transkript |
| `transcript-builder.ts` | kleiner Baukasten für Items mit festen IDs und Zeiten relativ zu `now` |
| `plans.ts` | Plan v1 und v2 der Session „Rate-Limiting für /v2/connections“ |
| `files.ts` | Dateien der Projekte (Viewer, FileLinks) mit Änderungszeit, Pfad des Filter-Worktrees; `src/web/state/fake-host.ts` nimmt sie in jede Dateitabelle auf (die statische FileSource des Files-Playgrounds liest die Tabelle beim Modul-Laden) |
| `demos.tsx` | `showcase-overview`, `showcase-plan`, `showcase-review`, `showcase-files`, `showcase-search`, `showcase-questions`, `showcase-schedules`: die ganze App (`AppShell`) über dem Szenario, Sidebar nach Projekt gruppiert und 336 px breit, je Demo Session und Seitenpanel bzw. ein Dialog (Suche, Pläne); die Fragen-Demo startet eine Runde „Durchgehen“ und geht mit „Weiter“ von der am längsten wartenden Session (Plan) zur Anwesenheits-Session („2 von 4“, Fokus auf der ersten offenen Frage) und wartet, bis die Markierung im Transkript verblasst ist; `data-showcase-ready` für das Skript |
| `showcase.test.tsx` | Schemas, verbotene Wörter, Fragen im Text aus der echten Erkennung, Antworten auf `git.*`/`review.*`/`search.query`, `&bare`, die sieben Demos in happy-dom |

Hinweise für Änderungen: Die Kopfzeile der App ist bei 1440 px knapp – Task-Chips, lange
Live-Zeilen und Titel teilen sich die Breite; zuerst rücken die Chips hinter „+N“, dann kürzt der Pfad,
zuletzt der Titel (WP-147; das Modell steht nur im Composer). Zoom 85 % und Sidebar 336 px sind so gewählt, dass die deutschen
Filter-Schalter und die Kopfzeile auch mit offenem Seitenpanel nicht abschneiden. Sichtbar wird nur
das Ende des Transkripts; was oben herausfällt, zuerst kürzen. Diff-Zeilen im Tab „Änderungen“
höchstens etwa 60 Zeichen, sonst brechen sie um. Suchtreffer: das Suchwort früh im Text, sonst
liegt es hinter dem „…“ der Zeile. Fragen im Text: Die Karte ist höchstens 40 % der Fensterhöhe hoch,
darin scrollt die Liste – sichtbar sind die Fragen 1–3, Frage 4 ragt an der Kante hinein. Fragen mit
anderem Kontext als dem Fragetext (Fließtext) bekommen eine Zeile „Kontext“; deshalb stehen die
Listenfragen vor der Fließtext-Frage. Die Reihenfolge der Runde hängt an der Wartezeit (Plan 4 Min.,
Fragen 3 Min., Freigabe 2 Min.).
