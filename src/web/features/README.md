# src/web/features – Feature-Bereiche

Ein Unterordner pro Feature; jedes Feature gehört genau einem Paket (diese README pflegt der
Koordinator):

- `transcript/` (WP-15): Streaming-Markdown, Diff, Bash, generischer Fallback, virtualisierte
  Liste (`virtua`), Shiki nur auf geschlossenen Code-Blöcken. Liefert die Slots `Markdown` und
  `ToolInputPreview`, nutzt den Slot `DecisionCard` (Plan-Karte über `tool_call.decision`).
- `decisions/`, `composer/` (WP-16): Permission-, Frage- und Plan-Karten, angedockte
  Entscheidungsleiste, Queue, Stop, Entwürfe, Picker, Context-Gauge. Liefert `DecisionCard`,
  nutzt `Markdown` und `ToolInputPreview`.
- Phase 2 (Ownership `docs/wp/WP-30.md` §6): `transcript/` + `composer/` → WP-37 (Slash-Menü,
  Screenshots, Lightbox), `profiles/` (WP-36, Slot `ProfilesSettings`), `preferences/` (WP-38, Slot
  `SettingsPage`); `decisions/` bleibt unverändert. Querverbindungen zur Shell laufen zusätzlich über
  den Anfragekanal `src/web/shell/requests.ts`.
- Phase 3 (Ownership `docs/wp/WP-50.md` §6): neu `files/` (WP-54: Viewer, `FileLink`, Dateien-Panel; Slots
  `FilePanel`, `FilesPanel`, `FileLink`) und `tasks/` (WP-55: Task-Panel, Aufgabenleiste; Slots `TasksPanel`,
  `TaskStrip`); `decisions/` liefert den Slot `PlanPanel` (Tab „Plan“ des Seitenpanel-Hosts
  `shell/side-panel`, ADR-150). Code-Block, Diff-Ansicht und Kopierknopf liegen seit WP-50 Teil 2 in
  `src/web/ui`, Shiki/Diff-Helfer in `src/web/lib` (für Transkript und Viewer).
- WP-87/88a: neu `updates/` (Update in der App: Hinweis in der Sidebar, Banner, Einstellungen „Updates“, Dialoge „Was ist
  neu“ und Lizenzen; Slots `UpdateNotice`, `UpdateBanner`, `UpdatesSettings`, Namensraum `updates`).
- WP-69: `transcript/` liefert den lazy Slot `SubagentPanel` (Tab „Agent“, eigener Chunk mit dem
  Lazy-Namensraum `transcript/i18n-lazy`, ADR-183) und rendert Hook-Läufe nach der Einstellung
  `hookDisplay` (`preferences`, Zustand in `src/web/state/hook-display.ts`).
- WP-99: neu `terminal/` (eingebettetes Terminal, ADR-239): lazy Slot `TerminalPanel` (Tab „Terminal“ des
  Seitenpanels, nur bei lokalen Sessions mit `terminalAvailable`), xterm.js und der lazy Namensraum
  `terminal/i18n` nur im Chunk `TerminalPanel.tsx`, eigener Socket `API_PATHS.terminalWs`.

- WP-110 (Ausbau 1, Ownership CLAUDE.md und `docs/wp/WP-110.md` §6): neu `changes/` (WP-113: Diff, Review-Kommentare,
  Git-Leiste; Slot `ChangesPanel`, Tab „Änderungen“), `worktrees/` (WP-114: Slots `WorktreeNotice`, `WorktreeCleanup`,
  Anfrage `worktree.cleanup`) und `search/` (WP-115: Slot `SearchDialog`, Anfrage `search.open`); je Namensraum wie der
  Ordner. `decisions/` zeigt Eingabe-Anfragen von MCP-Servern (Elicitation, WP-116), `preferences/` den Bereich
  „Projekte“ (Platzhalter `sections/ProjectsSection.tsx`, WP-114).
- WP-160: neu `schedules/` (geplante Sessions, Paket 160b): Slot `Schedules` (Dialog „Pläne“, gerendert vom
  `SchedulesHost` im AppShell nur solange offen), Anfrage `schedules`; Namensraum `schedules`.

Aufbau eines Feature-Ordners (R0-03): `i18n/{en,de}.ts` (Namespace = Ordnername, Stubs von WP-14),
`playground.tsx` (`export const demos: PlaygroundDemo[]`, per `import.meta.glob` gefunden),
optional `components/`, `state/`, `lib/` für feature-eigene Teile. Features importieren einander
**nie**; gemeinsame Komponenten laufen über `FeatureSlots` (`src/web/shell/slots.tsx`), die WP-20 in
`App.tsx` verdrahtet (ESLint meldet Querimporte, architecture §2.3h). Shell-Bausteine (Komponenten,
Kanäle) dürfen Features importieren, die Shell nie Features (ADR-126) – z. B. `shell/HostFacts.tsx`
(`preferences`, Bereich „Über“) und `shell/new-session/FolderBrowser` (`profiles`); reine Helfer, die
mehrere Features brauchen, liegen in `src/web/lib` (z. B. `media-types.ts` für Composer und Transkript,
`zod-range.ts` für Profile und Einstellungen). `src/web/{ui,lib,state,i18n}` sind in Welle 1b read-only. Regel für die `DecisionCard` (Leiste einzig bedienbar, Transkript lesend mit
„Zur Entscheidung“, Endzustand aus `tool_call.decision`): architecture §2.3e; Session-Daten nur über
die Hooks (`useSessionMeta`, `useSessionSelector`, `useTopLevelItemIds` …, §2.3g), Hinweise über
`showNotice` (§2.3i), schwere Renderer lazy (§2.3j).

Kein `rehype-raw`, kein `dangerouslySetInnerHTML` (Review C.10). `streamdown` hängt von
`rehype-raw` ab: Plugins so setzen, dass kein Roh-HTML gerendert wird.
