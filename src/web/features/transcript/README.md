# src/web/features/transcript – Transkript (WP-15, WP-37, WP-55, WP-63, WP-66, WP-69, WP-159c)

Chat-Ansicht einer Session: virtualisierte Liste, Streaming-Markdown, Tool-Renderer, System-Items,
Plan-Karte; seit WP-37 Lightbox für Bilder, `handoff`-Zeile, Windows-Pfade im Markdown (V2-12);
seit WP-55 klickbare Dateiverweise (Slot `FileLink`) und Ausgabedatei in der Agent-Karte (Stop seit WP-155 nur im
Task-Panel);
seit WP-63 die **kompakte Ansicht** (Standard): jede Folge von Arbeitsschritten zwischen zwei
sichtbaren Einträgen ist eine Gruppenzeile, ihre Bilder stehen als Galerie darunter (auch zugeklappt),
die Lightbox blättert durch die Galerie; Limit-Warnungen (`rate_limit` allowed/allowed_warning) erscheinen
nicht mehr; seit WP-66 die **Seitenfragen-Karte** (`/btw`, nie Teil der Unterhaltung) und „Zurückholen“
an wartenden Nachrichten; seit WP-69 der **Subagent-Verlauf** im Seitenpanel (Slot `SubagentPanel`) und
**Hook-Läufe** nach der Einstellung `hookDisplay`. Details, Entscheidungen und Lücken: `docs/wp/WP-15.md`,
`docs/wp/WP-37.md`, `docs/wp/WP-55.md`, `docs/wp/WP-63.md`, `docs/wp/WP-66.md`, `docs/wp/WP-69.md`.

## Exporte (für WP-20 und WP-16 nur über Slots)

| Datei | Export | Zweck |
|---|---|---|
| `slots.tsx` | `TRANSCRIPT_SLOTS` (`Transcript`, `Markdown`, `ToolInputPreview`, WP-69 `SubagentPanel`), `TranscriptSlot`, `ToolInputPreviewSlot`, `SubagentPanelSlot` | WP-20 spreizt `TRANSCRIPT_SLOTS` in `APP_SLOTS`; Transcript, ToolInputPreview und SubagentPanel als Lazy-Chunks |
| `TranscriptView.tsx` | `TranscriptView` (`{ sessionKey }`, `memo`) | die Liste selbst (Tests, Playground) |
| `renderers/index.ts` | `toolRenderers: Record<string, ToolRenderer>`, `getToolRenderer(name)`, `genericToolRenderer`, Typen `ToolRenderer`, `ToolBodyProps`, `ToolPreviewProps`, `ToolFileRef` | Renderer-Registry; unbekannte und MCP-Tools → generischer Fallback |
| `markdown/Markdown.tsx` | `Markdown` (`{ text, streaming?, sessionKey?, baseDir?, textQuestions? }`), `preloadMarkdown()` | sicheres Markdown, Renderer lazy; mit `sessionKey` werden Dateiverweise zu `FileLink` (relativ zu `baseDir` bzw. cwd); WP-159: `textQuestions` = Marken „Fragen im Text“ (nur im fertigen Text) |
| `ToolInputPreview.tsx` | `ToolInputPreview` (`{ toolName, input, sessionKey? }`) | Eingabe-Vorschau für Permission-Karten (WP-16) |
| `playground.tsx` | `demos`, `slots` | Playground `#playground=transcript/<id>` (u. a. `files`: alle Verweisarten; `compact`: lange Bash-Folge, Gruppe mit Fehler, Bild-Schub, laufende Gruppe) |

## Aufbau

| Ordner | Inhalt |
|---|---|
| `items/` | eine Komponente je Item-Art: `TranscriptRow` (`useItem` je Zeile; WP-69: `TranscriptItemView` zeichnet ein Item ohne Store, für den Subagent-Verlauf), `MessageRows` (User – lange Nachricht ab 14 Zeilen/2000 Zeichen zugeklappt mit „Alle n Zeilen anzeigen“, V4-07; `source: 'remote'` → Hinweis „Aus der Claude-App“, WP-64; `origin: 'other'` → zugeklappte Einzeilen-Zeile mit Herkunft aus `originKind` und Vorschau `lib/text.ts` `foreignPreview`, WP-72 –, Assistant, Thinking, Queue), `ToolCallRow` (Zeile + Bilder des Ergebnisses als Vorschau unter der Zeile, auch zugeklappt, R4W-03 + Entscheidung; Datei des Aufrufs als `FileLink` neben dem Umschalter, WP-55), `AgentCard` (Fortschritt, Ausgabedatei; kein Stop – WP-155, das liegt im Menü „…“ des Task-Panels; WP-69: „Verlauf“ → Shell-Anfrage `openSubagent`, nur mit Panel-Host und bekannter Agent-ID; `readOnly` blendet „Hintergrund“ aus), `PlanCard` (Plan-Datei als Link), `SystemRow` (Rate-Limit-Fenster übersetzt, V3-13; nur `rejected`, Warnungen rendern nichts – WP-63; Ausgabedatei einer Task-Meldung; WP-69 `HookRow`: fehlgeschlagener Lauf als Fehler-Notice „Hook … hat … blockiert“ bzw. „… fehlgeschlagen (Exit-Code n)“ mit aufklappbarer Ausgabe, erfolgreicher nur bei `all` als dezente Zeile – die Zeile prüft `hookDisplay` selbst); WP-70: an Fehler-Items `CLAUDE_AUTH_FAILED`/`CLAUDE_NOT_LOGGED_IN` der Knopf „Anmelden“ (`@web/shell/login/LoginButton`, Profil der Session; weg, sobald das Profil nach dem Fehler angemeldet wurde), `TurnFooter` (WP-74: zuerst die Modell-IDs des Turns, `claude-opus-… → claude-sonnet-…`, statt eines Badges an jeder Antwort), `StepGroupRow` (WP-63: Gruppenzeile `▸ 12 Schritte · 9× Bash, 2× Read · 1 Min. 40 s`, läuft die Gruppe: der aktuelle Schritt; roter Fehlerzähler öffnet die Gruppe; Galerie darunter; WP-69: `StepGroupLine` ohne Store, Hook-Läufe zählen als „n× Hook“); WP-66: `SideQuestionCard` (eigener Chunk, aus `TranscriptRow` per `React.lazy` in einer `SlotBoundary`) – ganzer Faden einer Seitenfrage an der Stelle seiner frühesten geladenen Frage, gestrichelter Rand auf `bg-side-question-surface`, Hinweis „Seitenfrage · nicht im Kontext“, Antworten als `Markdown`, „fragt…“ + Abbrechen, „Keine Antwort verfügbar“ (synthetisch), „Beantwortet von <Modell>“, eigene Texte für zu viele/nicht verfügbar/Session beendet; Nachfragen (kleines Feld, gleicher Faden), Kopieren (neueste Antwort), Löschen (ganzer Faden); keine Kosten. `MessageRows`: „Zurückholen“ (`Undo2`, `data-action="withdraw"`) an jeder wartenden Nachricht (`QueuedPromptRow` und graue `UserMessageRow`) |
| `renderers/` | Tool-Renderer (`shell`, `edit`, `read`, `search`, `misc` inkl. `NotebookEdit`, `generic`; WP-129 `delivery`: Karten für `SendUserFile` – Beschriftung, Chips, Bildvorschau – und `Artifact`-`publish` – Titel, Quelldatei, Link –, Zeile für `PushNotification`, Markdown für `SubagentHandback`, Zusammenfassung für `TaskCreate`/`TaskUpdate`; WP-131 `findings`: Karte für `ReportFindings` – Anzahl, Aufwand, je Befund Schwere/Ergebnis/Urteil als Badges, Überschrift, Datei-Chip an der Zeile, Aussage, Fehlerfall, lange Listen gekürzt) + gemeinsame Teile (`parts`: u. a. `ToolResultImages` – die Bilder eines Ergebnisses genau einmal unter der Zeile; die Bodies zeigen nur Text). Optional `file(item)`: Pfad + Zeile für den Link in der Zeile; `rowFor(item)` (WP-129): die eigene `Row` nur für passende Aufrufe, sonst die normale Zeile |
| `markdown/` | `Markdown` (Wrapper, Klartext-Fallback), `MarkdownRenderer` (react-markdown + remark-gfm, Lazy-Chunk), `rehype-file-refs` (markiert Verweise im Fließtext als `span[data-file-ref]`, nie in Links/Code), `FileReference` (Kontext Session/Basis, `FileLink` mit `verify`, UNC/Device bleiben Text; Inline-Code über `findCodeRefs`: ein Code-Span ist als Ganzes ein Pfad, auch mit Leerzeichen, V4-01) |
| `components/` | `Disclosure` (dünner Wrapper um `@web/ui/disclosure` mit `useExpanded`), `CodeBlock` und `DiffView` (dünne Wrapper um `@web/ui/code-block`/`@web/ui/diff-view` mit den Texten des Namespace und dem Hinweis „Kopiert“, WP-50 Teil 2), `ToolFileLink` (Pfad aus Tool-Ein-/Ausgabe als `FileLink` ohne `verify`), `AnsiText`, `CappedContent`/`TruncationNotice` (Inline-Budget für Volltexte), `ToolStatus`, `ImageThumb` (Blob-Bild als Knopf → Lightbox, WP-37; `loading="lazy"` nur mit bekannter Größe, V3-12), `ImageViewer` (die eine Lightbox der Liste, außerhalb der virtualisierten Zeilen; mit Galerie: vor/zurück, WP-63), `ImageGallery`/`ToolImagesGallery` (Thumbnail-Raster einer Gruppe bzw. benachbarter Bild-Ergebnisse, WP-63), WP-65: `SinceLastVisit` (Karte „Seit du zuletzt hier warst“ oben über der Liste: Turns, beantwortete/offene Entscheidungen, Kosten nur mit `showCost`, geänderte Dateien als `ToolFileLink` – höchstens 5 + „und n weitere“ –, letztes Fazit, wenn es nach `lastSeenAt` kam, „Zur ersten neuen Nachricht“, Schließen), `BackgroundButton` („In den Hintergrund“ an laufendem Bash und laufender Agent-Karte, `data-action="background"`; belegt, bis sich das Item ändert), WP-115: `RevealExcerpt` (Suchtreffer außerhalb der Liste: Items um den Treffer wie in der Liste, Treffer markiert, Karte oben, schließbar) – Kompositionen aus `@web/ui` |
| `lib/` | reine Helfer: `ansi` (Scanner), `delivery` (WP-129: `sentFiles` – verlinkt nur, was der Viewer erlaubt: Pfade aus dem Ergebnis der CLI, absolute Eingaben, Pfade unter dem cwd –, `isArtifactPublish` – erst mit `file_path` –, `publishedPage`), `findings` (WP-131: `reviewReport` – Befunde tolerant gelesen, kaputte übersprungen –, `countBy`), `safe-url` (http(s); lokale Link-Ziele nur für den FileLink), `tool-input` (zod-Leser), `text` (`clipForDisplay`, `INLINE_TEXT_BUDGET`, `collapsedPreview`/`COLLAPSE_AFTER` für lange Nutzer-Nachrichten, `previewImages`: Bilder eines Ergebnisses, ohne eigenen Namen nach `input.file_path` benannt, V3-09), `rate-limit` (bekannte `rateLimitType`-Fenster), `windows-paths` (`preserveWindowsPaths`, V2-12: Backslashes von Laufwerks-, UNC- und Device-Pfaden im Fließtext bleiben sichtbar, bei Laufwerkspfaden auch hinter einem Leerzeichen im Ordnernamen, V4-01), `grouping` (WP-63: `classifyItem` – Rolle sichtbar/Schritt/Schritt mit Bild/versteckt –, `buildRows` – ein O(n)-Durchlauf zu Zeilen, kompakt oder „Alle Schritte“ –, `summarizeGroup` – was die Gruppenzeile sagt), `since` (WP-65: `sinceFacts(items, since)` – nicht-synthetische Turn-Ergebnisse nach `since`, erfolgreiche Write/Edit/MultiEdit/NotebookEdit einmal je Pfad – `windowsPathKey` –, Entscheidungen beantwortet/offen, Kosten, erstes neues Item; null ohne neuen Turn); der Verweis-Erkenner liegt in `@web/lib/file-refs`, `splitMarkdownBlocks` seit WP-93 in `@web/lib/markdown-blocks`; WP-66: `grouping.itemCodesById` (Seitenfrage sichtbar, die weiteren Fragen eines Fadens versteckt), `withdraw` (`withdrawQueuedMessage`: `session.withdrawQueued`, zurückgeholt → Shell-Anfrage `composerText`, ohne Composer in die Zwischenablage; schon übernommen → Hinweis); WP-69: `agent-id` (`agentIdOf`: Task-ID, sonst `agentId` des Ergebnisses bzw. Zeile `agentId: …` im Ergebnistext, geprüft mit `subagentIdSchema`), `subagent-pages` (`mergeSubagentPage`, `pollOffset`, `hasMoreAfter`: Fenster des Verlaufs zusammenführen), `grouping` mit Hook-Codes `k`/`f`/`F` (aufgelöst in `buildRows` nach `hookDisplay`); WP-74: `turn-models` (`turnModelsById`: je `turn_result` die verschiedenen Modell-IDs der Haupt-Agent-Antworten, -Gedanken und -Aufrufe seit dem vorigen Turn, ohne Subagenten und `<synthetic>`; Cache je Items-Array) |
| `state/` | `expansion` (Auf/Zu je Item, übersteht Re-Mounts der Liste), `full-text` („Vollständig laden“, Blob-LRU 16 Texte/8 Mi Zeichen, austauschbarer Loader), `blob-source` (`blobSource`/`setBlobSourceResolver` – Playground ohne Blob-Server, `downloadNameOf` für „Speichern unter“, Endung über `@web/lib/media-types`), `tasks` (`useSessionCwd`; WP-65 `moveToBackground` – `session.backgroundTasks {toolUseId}`, Ablehnung als Hinweis), `groups` (WP-63: offene Schrittgruppen je Session, Schlüssel `group:<erste Item-ID>` – übersteht Streaming und Virtualisierung, Standard zu), WP-69 `subagent-transcript` (`useSubagentTranscript`: liest `session.subagentTranscript`, pollt alle 1,5 s ab dem ersten offenen Item, solange der Agent läuft; Stopp bei Unmount, verborgenem Fenster, Fehler), WP-115 `reveal` (`useReveal`: Shell-Anfrage `revealItem` der eigenen Session – auch vor dem View; Item im geladenen Teil → scrollen und `REVEAL_MARK_MS` markieren (`data-revealed` an der Zeile, Subagent-Items über ihre Agent-Karte), weiter zurück → `loadEarlier` bis `REVEAL_LOAD_ROUNDS`, andere Konversation oder nicht ladbar → Ausschnitt per `transcript.loadAround` (`components/RevealExcerpt.tsx`, Texte im Lazy-Namensraum `reveal`); `itemId: null` öffnet nur die Session) |
| `subagent/` | WP-69: `SubagentPanel` (Lazy-Chunk, Tab „Agent“ des Seitenpanels): Kopf mit Titel, Typ, Status und Anzahl, Liste wie das Transkript (kompakt/alle Schritte, folgt dem Ende, „Frühere Einträge laden“), nur lesend |
| `playground/` | Demo-Daten (`data.ts`), Live-Skript (`live.ts`), `TranscriptDemo` |
| `i18n/` | `en.ts`/`de.ts` (Namespace `transcript`) |
| `i18n-lazy/` | WP-69: Lazy-Namensraum (`useLazyTranscriptT`) für Texte, die nur Lazy-Chunks brauchen – Hook-Zeilen, „Verlauf“ an der Agent-Karte, Tab „Agent“; nicht im Start-Chunk (Budget) |

`context.ts`: `TranscriptSettingsContext` (Session-Modell, Kosten sichtbar, Zeilenkomponente, WP-69 `readOnly`),
`QueuedIdsContext` und `ImageViewerContext` (öffnet die Lightbox der Liste; ohne sie hat ein
`ImageThumb` eine eigene). `testing.ts`: Test-Helfer (ResizeObserver-/Layout-Stub und
Scroll-Ereignisse für virtua, `startTranscriptScenario`) – nur in Tests.

## Regeln

- Session-Daten nur über `@web/state/hooks` (`useTopLevelItemIds`, `useItem`, `useChildItemIds`,
  `useSessionMeta`, `useSessionSelector`, `useDecision`); Deltas rendern nur ihre Zeile neu.
- Kein Roh-HTML: react-markdown mit `skipHtml`, ohne rehype-raw; Links/Bilder nur http(s)
  (`lib/safe-url.ts`), Bilder werden nie geladen (Link); Terminal-Ausgabe über den ANSI-Scanner als
  Text; kein `dangerouslySetInnerHTML`. Geladen werden nur Blob-Bilder des eigenen Servers
  (`/api/blob/<id>`, Thumbnails und Lightbox) und, seit WP-129, Bilder, die Claude mit `SendUserFile`
  geschickt hat (`/api/file` über `sessionFileUrl`, freigegeben durch den Session-Index `sent`).
- Dateiverweise nur über den Slot `FileLink`: Text/Inline-Code mit `verify` (Link erst nach
  `file.statMany`, F1), Tool-Pfade ohne; UNC-/Device-Pfade erreichen den Slot nie. Code-Blöcke und
  der noch streamende letzte Block werden nicht verlinkt.
- Ans Ende scrollen nur über `scrollTop` (nicht virtuas `scrollToIndex`, das einen Scroll nach oben
  während des Streamings zurückholt – FIX-E2E-EDGE157, WP-55).
- Schweres lädt lazy: Markdown-Renderer, Shiki (`shiki/core` + JS-Regex-Engine, Grammatiken
  einzeln), `diff`; die Slots `Transcript`/`ToolInputPreview` selbst sind Lazy-Chunks.
- Farben nur über Tokens: Shiki nutzt das CSS-Variablen-Theme (`--shiki-token-*` → Tokens in
  `@web/ui/code-block`), ANSI-Farben → `text-destructive`, `text-success` … (`AnsiText`).
- Neuer Tool-Renderer: Datei in `renderers/`, Eintrag in `toolRenderers`, Test in
  `renderers/renderers.test.tsx`, Demo-Item in `playground/data.ts`.

## Seitenfragen und „Zurückholen“ (WP-66)

- Eine Seitenfrage (`side_question`, Engine-Item) ist **sichtbar** und nie Teil einer Schrittgruppe.
  Nur die früheste geladene Frage eines Fadens (`threadId`, normalerweise die erste) ist eine Zeile –
  ihre Karte zeigt den ganzen Faden (Selektor mit WeakMap je `view.items`); die übrigen Fragen sind
  `h` (`itemCodesById`). Nach einem Neuladen steht die Karte wieder da (die Items liegen im Log).
- Aktionen der Karte senden `session.cancelSideQuestion`, `session.askSideQuestion {threadId}`,
  `session.deleteSideQuestion {threadId}`; Ablehnungen als Hinweis. Fehlertexte: `SESSION_BUSY` →
  „Gerade zu viele Seitenfragen – gleich nochmal versuchen“, `CLAUDE_CONTROL_FAILED` → „Seitenfrage
  nicht verfügbar“, `SESSION_NOT_RUNNING` → „Die Session endete vor der Antwort“, sonst der Fehlercode.
- „Zurückholen“ geht über die Shell-Anfrage `composerText` an den Composer (Features importieren
  einander nicht); Anhänge der Nachricht kommen nicht zurück (der Server liefert nur den Text).

## „Seit du zuletzt hier warst“ (WP-65 §1.2)

- `TranscriptView` hält `summary.lastSeenAt` beim Öffnen fest (`useState`): ein neuer Wert, während die
  Session offen ist, verschiebt die Karte nicht. Ohne Wert oder ohne neuen Turn keine Karte.
- **Bis zum Öffnen (WP-167):** `openedAt` hält fest, was beim ersten geladenen Stand da war (letztes `order`, offene
  Entscheidungen), dazu die Turn-Zusammenfassung. Späteres zählt nicht: eigene Nachrichten, die Antwort darauf, eine
  jetzt beantwortete Entscheidung. Sendet der Nutzer etwas (`useOwnActions` „message“, `useTranscriptFollowHandler`),
  schließt die Karte. Sie steht im Fluss über der Liste und verdeckt keinen Text.
- Gezählt wird nur, was geladen ist (die Liste lädt die Session ganz); der Sprung sucht die Zeile auch
  in Gruppen- und Galerie-Zeilen und scrollt per `scrollToIndex(…, { align: 'start' })`, danach klebt
  die Liste nicht mehr unten („Zu den neuesten“ erscheint).

## Nichts doppelt sagen (WP-167)

- „Der Durchlauf ist fehlgeschlagen“ (`TURN_FAILED`) ist versteckt, wenn zwischen zwei Nachrichten des Nutzers der Grund
  schon dasteht (Nutzungslimit, Absturz, anderer Fehler); ebenso der Limit-Fehler neben dem Limit-Hinweis
  (`repeatedErrors` in `lib/grouping.ts`). Beim Absturz steht dabei, dass die nächste Nachricht die Session fortsetzt.
- Ein Aufruf, der auf eine Entscheidung wartet, zeigt nur Symbol und „Zur Entscheidung“; den Rest sagt die Karte.
- Ist der Plan-Tab offen, beginnt eine beantwortete Plan-Karte zugeklappt.

## Kompakte Ansicht (WP-63)

- Die Ansicht („Kompakt“/„Alle Schritte“) liest die Liste aus `@web/state/transcript-view`; gesetzt
  wird sie auf der Einstellungsseite (features/preferences) – beide nur über dieses Modul.
- Rollen (`lib/grouping.ts`): **sichtbar** – Nutzer- und Assistenten-Nachrichten, Turn-Fuß,
  Entscheidungen (Tool-Aufruf mit `decision`, AskUserQuestion, ExitPlanMode), Agent-Karten,
  WP-129: was Claude dem Nutzer gibt (`SendUserFile`, `PushNotification`, `Artifact` mit `publish`),
  WP-131: Befunde eines Reviews (`ReportFindings`),
  Fehler-/Warn-Notices, `rate_limit` rejected, Compact-Grenze, neue Unterhaltung, API-Retry,
  Modell-Fallback, Permission denied, Übergaben, Task-Meldungen; **Schritt** – Thinking, jeder andere
  Tool-Aufruf, ruhige System-Items (Memory, Notifications, informational auf Stufe info,
  unbekannte); **versteckt** – `rate_limit` allowed/allowed_warning (alte Logs), trennt keine Gruppe.
  WP-69 Hook-Läufe nach `hookDisplay`: erfolgreich bei `all` Schritt, sonst versteckt; fehlgeschlagen
  sichtbar, bei `off` versteckt; ein fehlgeschlagener SessionStart/Setup-Hook immer sichtbar.
  WP-95: `attachments_missing` und `peer_message_hold` (jeder Zustand) sichtbar; die Rollen der
  System-Events stehen erschöpfend in `SYSTEM_EVENT_ROLES` (ein neues Event braucht dort eine Entscheidung);
  die Antwort des CLI auf ein `/rename <Titel>` ist versteckt (`itemCodesById` über das vorige Top-Level-Item).
- Ab 2 Schritten eine Gruppe; ein einzelner Schritt bleibt eine normale Zeile. Eine offene Gruppe
  folgt mit ihren Schritten als eingerückte Zeilen (`data-nested`); deren Bilder stehen nur in der
  Galerie (`hideImages`). In „Alle Schritte“ bilden ≥2 benachbarte Bild-Ergebnisse eine Galerie-Zeile.
- Auf-/Zuklappen einer Gruppe folgt nicht dem Ende: die Liste behält ihren Offset (auch während virtua
  die neuen Zeilen misst), die angeklickte Gruppenzeile bleibt stehen; danach klebt sie nur wieder
  unten, wenn das Ende sichtbar ist, sonst erscheint „Zu den neuesten“ (`TranscriptView.tsx`).
- Die Liste vergleicht nur die Rollen-Codes flach (`selectItemCodes`, WeakMap je `view.items`): ein
  Delta, das keine Rolle ändert, baut keine Zeilen neu; eine Gruppenzeile rendert nur neu, wenn sich
  eines ihrer Items ändert (`useItems`).

## Subagent-Verlauf und Hook-Läufe (WP-69)

- Die Agent-Karte schickt `openSubagent {sessionKey, agentId, title, subagentType}`; die Shell öffnet den Tab
  „Agent“ und rendert den Slot `SubagentPanel` (Features importieren einander nicht, die Shell nie ein Feature).
- Die Items des Verlaufs liegen **nicht** im Store (eigene Liste des Servers, eigene `order`): das Panel hält sie
  in `useSubagentTranscript` und zeichnet sie mit `TranscriptItemView`/`StepGroupLine`; offene Gruppen unter
  einem eigenen Schlüssel (`<sessionKey>` + NUL + `agent:<agentId>`). `readOnly` im Kontext blendet Session-Aktionen aus.
- Polling nur, solange das Panel gemountet ist, der Server `running` meldet (bzw. noch Einträge nach dem Fenster
  liegen) und das Fenster sichtbar ist; immer nur ein Lesen gleichzeitig, ab `pollOffset`.
- Hook-Einstellung nur über `@web/state/hook-display` (`useHookDisplay`); gesetzt auf der Einstellungsseite.
- Texte der WP-69-Teile liegen im Lazy-Namensraum `i18n-lazy/` (`lt('subagent.finished')`), nicht im statischen
  Wörterbuch `transcript` – sie kämen sonst in den Start-Chunk.

## Neuere CLI-Meldungen (WP-95)

- `SystemRow`: `attachments_missing` als Warn-Notice („2 von 3 angehängten Dateien kamen nicht an“ / „Claude macht
  ohne sie weiter.“), `peer_message_hold` als ruhige Zeile je Zustand (zurückgehalten mit Grund, durchgelassen,
  nicht zugestellt mit Ergebnis; unbekannte Gründe, Ergebnisse und Zustände roh), Absender `fromName ?? from`.
- `ToolCallRow`: „Berechtigung wird geprüft…“ in der Zeile, solange `permissionCheck` gesetzt ist und der Aufruf
  noch arbeitet (`isCheckingPermission`); die Gruppenzeile sagt dann „prüft Berechtigung: …“.
- `/rename <Titel>` (`lib/rename.ts`): die Nachricht als ruhige Zeile „Titel an Claude Code übergeben: …“ bzw.
  „In der Claude-App umbenannt: …“ (`source: 'remote'`); die Antwort ist versteckt – live der Text des lokalen
  Befehls `rename`, im Verlauf `local_command_output` direkt nach der Nachricht. Ohne Titel bleibt alles wie bisher.
- Texte im Lazy-Namensraum `i18n-lazy/` (`system.attachmentsMissing.*`, `system.peerHold.*`, `tool.*`, `user.*`,
  `group.checkingPermission`, WP-129 `delivery.*`, WP-131 `findings.*`).

## Abgelehnte Aufrufe (fix/ablehnung-im-agenten, ADR-318)

- `SystemRow` → `PermissionDeniedRow` für `permission_denied`: Fehler-Notice mit Schild. Der Titel nennt, wer
  entschieden hat (`lib/permission-denied.ts`, `deniedTitleKey(reasonType)`: Auto-Modus, Regel, Modus,
  Hintergrund-Agent, Hook, Sicherheitsprüfung, Ordner; sonst „Blockiert“). Dazu kommen:
  - die Uhrzeit (`at`);
  - die Zusammenfassung des abgelehnten Aufrufs (Renderer-`summary`, Aufruf über `state/item-index.ts`,
    `useToolCall`);
  - der Grund (`reason`);
  - zugeklappt „Nachricht an Claude“ (der Text der CLI an das Modell).

  Ein alter Eintrag oben, dessen Aufruf in einem Subagenten lief, nennt den Subagenten.
- Der Server hängt die Ablehnung an den Parent des abgelehnten Aufrufs. Die eines Subagenten steht also in seiner
  Agent-Karte, auch wenn sie nach dem Turn-Ende kommt.
- `AgentCard` zeigt im Kopf rot „N blockiert“ (`useDeniedChildIds`). Ein Klick öffnet die Schritte und scrollt zur
  ersten Ablehnung.
- `state/item-index.ts` enthält `itemIndex` je `view.items`: nach Id, Tool-Aufrufe nach `toolUseId`, Ablehnungen je
  Parent. `state/reveal.ts` nutzt ihn mit; mit `textQuestionId` zeigt `state/show-question.ts` nur die Marke der Frage (WP-166);
  ohne Marke wird die Zeile markiert (`markRow`), eine Zeile im Bild wird nicht gescrollt (WP-167).
- Texte stehen im Lazy-Namensraum (`system.denied.*`, `agent.blocked*`). Tests: `items/permission-denied.test.tsx`.

## Fragen im Text (WP-159c, ADR-312)

Ein Aufsatz von Parallax, nie Claudes eigenes Fragen-Werkzeug (`docs/wp/WP-159.md` §3.0, §3.4). Alles nur, wenn der Rechner der
Session `features.textQuestions` meldet und die Einstellung „Fragen im Text erkennen“ an ist (`state/text-questions.ts`
`useTextQuestionsEnabled`; die Liste setzt es einmal als `TextQuestionsContext`, außerhalb – Subagent-Verlauf, Playground –
ist es aus).

- **Marken:** `AssistantTextRow` holt die Einträge seines Items aus `SessionDetail.textQuestions` (`useItemTextQuestionMarks`:
  nicht ausgeblendet, auch über `alsoIn`, gleiches Array, solange sich nur der Antworttext ändert) und reicht sie an
  `Markdown`. Der Renderer hängt `rehypeTextQuestionMarks` (`@web/lib/text-question-marks`) **nach** den Dateiverweisen an
  jeden Block: Treffer werden zu `<mark data-text-question-id>` (Fläche `bg-text-questions-mark`, gepunktete Unterstreichung,
  Tooltip „Von Parallax erkannt“ bzw. bei Stellen „Von dir markiert“), dahinter ein `<button data-number>` ohne Text – die
  Ziffer kommt aus `after:content-[attr(data-number)]` und steht weder in `textContent` noch im kopierten Text; beantwortet
  mit Haken (`data-answered`). Nicht gefunden → keine Marke. Während des Streamings keine Marken.
- **Klick auf die Nummer:** ein Handler an der Liste (Event-Delegation über `button[data-text-question-id]`) →
  `focusTextQuestion(sessionKey, id)` (Karte am Composer, 159b).
- **Stelle beantworten:** `AssistantTextRow` trägt `data-item-id` und, wenn das Item im Fenster liegt
  (`selectPassageItemIds`: `textQuestionWindow` ohne Kenntnis der Parallax-eigenen Prompts, rückwärts erweitert bis zum
  ältesten Item mit erkannter Frage), `data-passage`. `components/PassageToolbar.tsx` zeigt bei einer Auswahl darin die
  Leiste „Antworten (C)“ (gestrichelter Rand in der Parallax-Farbe); Knopf oder Taste C → `textQuestions.addPassage` mit
  `quoteAt`/`spanOfRange` über den gerenderten Text (geschnitten auf das Item, in dem die Auswahl beginnt, höchstens
  `LIMITS.textQuestionChars`), danach `focusTextQuestionWhenReady` auf die neue Stelle; Ablehnung als Notice. Bei
  `LIMITS.textQuestionPassagesMax` Stellen gesperrt.
- **Durchgehen:** `useRevealSinceLastVisit` (`components/SinceLastVisit.tsx`) nimmt die Anfrage
  `transcript.revealSinceLastVisit` der eigenen Session an (auch während die Ansicht lädt), öffnet die Karte „Seit du zuletzt
  hier warst“ wieder und setzt den Fokus auf „Zur ersten neuen Nachricht“ (ohne Sprung auf die Karte, ohne Karte auf die
  Liste).
