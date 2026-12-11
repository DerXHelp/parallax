# src/shared – Contracts (Server und Web)

Isomorpher Code, den Server **und** Web importieren (Alias `@shared/*`). Design: `docs/wp/WP-02.md`,
Überblick und R0-Ergänzungen: `docs/architecture.md`. zod-Schemas sind die Quelle der Wahrheit
(`Typ = z.infer<…>`).

| Modul | Inhalt |
|---|---|
| `common.ts` | IDs (`en_`/`cv_`/`dc_`/`cl_`/`pf_` + 32 Hex, UUIDs, Blob-IDs), `makeSessionKey`/`parseSessionKey`, Zeit, JSON, SDK-Enums (`PermissionMode`, `EffortLevel`, `RuleDestination`) mit toleranten Lesern (`parsePermissionMode`, `parseEffortLevels`, `unknownEnumCountKey`), `LIMITS`, `modelNameSchema` |
| `errors.ts` | Fehlercode-Katalog (`ERROR_CATALOG`, inkl. `PROFILE_*`, `LAUNCHER_TOKEN_INVALID`, `SESSION_HELD_ELSEWHERE`), `ErrorPayload`/`ErrorInfo`, Mapper `startup_failure_reason`/`assistant.error` → Code, `PROFILE_ARG_INVALID_REASONS` |
| `status.ts` | `StatusFacts`, `deriveDisplayStatus` (inkl. `needs-resume`, ADR-016), `canSleep`, `notificationFor` |
| `model.ts` | Profile, Settings, Registry-Einträge/Unterhaltungen, Transkript-Items, Entscheidungen (Antworten = Absichten, Records mit Snapshot), Context/Rate-Limit, Host-Zustand, Summary, Detail; WP-71: `SessionSummary.runningTasks` (nur Laufzeit, Default `null`) |
| `tasks.ts` | WP-71: reines Task-Zeilen- und Zählmodell (aus `web/lib/task-rows.ts`, ADR-158/194): `buildTaskRows`, `taskSourceItems`, `isTaskSourceItem`, `taskKind`, `isToolCallTaskLive`, `runningTaskCount`/`countRunningTasks`, `runningTaskCounts`, `summarizeRunningTasks`, `runningTaskTotal` – Server (Summary) und Web (Panel, Kopfzeile, Sidebar) zählen gleich |
| `protocol.ts` | WS-Nachrichten beider Richtungen, Befehle + Ergebnis-Schemas, `parseClientMessage`/`parseServerMessage`/`parseCommandResult` |
| `sync.ts` | reine Reducer für Server-Hub und Web-Store: `applySessionOp(s)`, `applySeqOps`, `mergeItems`, `trimItems` |
| `http.ts` | HTTP-/Auth-Contract (ADR-015): `API_PATHS`, Request/Response-Schemas, `authCookieName(port)`, Einmal-Code und Launcher-Token, `takeAuthCodeFromHash`, `allowedHosts`/`allowedOrigins`, Lockfile-Schema |
| `paths.ts` | reine Windows-Pfadregeln (C.10, ADR-017): `windowsPathIssue`, `isSafeWindowsPath`, `windowsPathKey`, `windowsPathsEqual`, `isWindowsPathInside`, `windowsNameIssue` + `NAME_MAX_CHARS` (Name eines neuen Ordners, WP-94) – die einzige Implementierung |
| `build.ts` | `BUILD_ID` (`pnpm build` bettet sie per `define` ein, sonst `'dev'`) |
| `samples.ts` | gültige Beispielobjekte (feste IDs/Zeiten) für Tests und Playground |
| `product.ts` | Produktname an genau einer Stelle (WP-00) |
| `devPorts.ts` | `DEV_WEB_PORT` ohne eigene Importe (Root-Configs laden es; `http.ts` re-exportiert) |
| `version.ts` | Versionsregel C.7: `compareVersions`, `cliVersionStatus` – die einzige Implementierung (Server und Web re-exportieren, WP-30 §4.9) |
| `pairing.ts` | WP-76: Kopplungscode der Rechner (128 Bit, Crockford-Base32, zwei Prüfzeichen mod 1021): `formatPairingCode`, `parsePairingCode`, Fenster-Limits |
| `changelog.ts` | WP-87: Parser für `CHANGELOG.md` (ADR-216, aus `scripts/release/changelog.ts`): `parseChangelog`, `findSection`, `releaseSection`, `changelogNotes`, `sectionsBetween` – Release-Skripte und „Was ist neu“ (Server) lesen gleich |
| `setup.ts` | WP-146: Einrichtungsdatei von `parallax setup` (`setupDocumentSchema`, streng), Antwort (Änderungen, Befunde) und Marker `setup.json` (ADR-299) |
| `markdown.ts` | WP-159 §5.1 (aus `web/lib`): reine Markdown-Helfer für Server und Web – `plainInline`, `clipText`, `splitMarkdownBlocks`, `openingFence`/`closesFence`, `atxHeadingOf`/`headingOf`, Abschnittsnamen der Plan-Prüfpunkte (`CHECKPOINT_GROUPS`, `CHECKPOINT_SECTION_NAMES`, `normalizeSectionName`, `NONE_ENTRY`); die Web-Module re-exportieren sie |
| `text-questions.ts` | WP-159 (ADR-311): „Fragen im Text“ – Schemas der Einträge und der Datei `text-questions.json`, Hilfen (`isOpenTextQuestion` …) und die Erkennung (§4): `detectTextQuestions`, `textQuestionWindow`, `mergeDetectedTextQuestions`, `normalizeTextQuestion`, `QUESTION_SECTION_NAMES` |
| `schedules.ts` | WP-160 (ADR-315/316): geplante Sessions – Schemas von Plan, Lauf, Datei `schedules.json` und Zusammenfassung (`scheduleSummaryOf`), `Entry.scheduledRun`; reine Zeitregeln mit IANA-Zeitzone als Parameter (`wallTimeOf`, `instantOfWallTime`, `nextOccurrence`, `occurrencesBetween`; Sommerzeit wie eine Uhr), `timesFarEnoughApart`, `scheduleBranchName` |

**Contracts v2 (Phase 2, `docs/wp/WP-30.md` §4):** `PROTOCOL_VERSION` 2, `REGISTRY_SCHEMA_VERSION` 2;
Settings (Benachrichtigungen, Leerlauf, `promptSuggestions`, Port, Autostart), Profil-Eingabe und
-Befunde, Entry/Summary (`gitBranch`, `external`, `continueAt`), System-Event `handoff`, Ordner-Browser
(`fsListingSchema`), Host-Befehle (`HOST_COMMAND_NAMES`), Upload-Schemas und Protokoll-URI (`http.ts`).

**Contracts v5 (Mehrere Rechner, `docs/wp/WP-76.md` §C):** `PROTOCOL_VERSION` 5; Entwürfe im Server; Rolle,
Rechnerliste, Fernzugang und Verbindungsprotokoll (`model.ts`); Befehle `multiHost.*`, `remoteAccess.*`, `hosts.*`,
`session.setDraft`, Allowlist über den Fernzugang (`protocol.ts`); Vermittler- und Fernzugangs-Pfade (`http.ts`).

**Favoriten (WP-119, ADR-258):** additiv zu v8 – `favoriteSchema`, `settings.favorites`, `HostState.features.favorites`,
`DEFAULT_FAVORITE_SYMBOL` (`model.ts`), drei `LIMITS` (`common.ts`).

**Ordner-Icons und eigene Bilder (WP-128, ADR-269):** additiv zu v9 – `favoriteSchema.image` (Blob-ID),
`folderIconSchema` (Favorit ohne Profil), `settings.folderIcons`, `HostState.features.folderIcons` (`model.ts`),
`LIMITS.folderIconsMax` (`common.ts`), `sampleFolderIcon`.

**Plan-Workflow (WP-140, ADR-293):** additiv zu v9 – Anmerkungsart `replace` mit `planAnnotationSchema.replacement`,
`HostState.features.planReplace` (Review: die Web-UI bietet „Ersetzen …“ und das Übernehmen nur Rechnern an, die die
Art kennen; Default `false`).

Tests liegen daneben (`*.test.ts`, Typ-Tests in `contracts.types.test.ts`).

- Import-Reihenfolge ohne Zyklen: `common` → `errors` → `status` → `model` → `protocol` → `sync`;
  `http` nach `protocol` (nutzt auch `model`); `paths` und `version` sind unabhängig.
- Nur `zod` und relative Shared-Module; kein DOM, keine Node-APIs, keine SDK-Typen
  (tsconfig ohne `lib: DOM` und ohne `@types/node`, ESLint `no-restricted-imports`).
- Importiert nie aus `src/server` oder `src/web`.
- **Eingefroren:** Änderungen nur nach Freigabe des Koordinators (Anfrage im WP-Bericht unter
  „SCHNITTSTELLEN/CONTRACT-ABWEICHUNGEN“) und mit Eintrag im Contract-Changelog (`docs/progress.md`).
