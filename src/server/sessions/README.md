# src/server/sessions – Normalizer, Status, SessionManager

- **Port (eingefroren seit WP-02, Änderung nur per Contract-Änderung):** `ports.ts` –
  `NormalizerContext`, `LiveNormalizer`, `StatusSignal`/`StatusEvent`, `ReduceStatus`
  (+ `ReduceStatusContext`) mit den Pflichtregeln aus WP-02 §9.4 und R0 (Kommentar im Port,
  `docs/architecture.md` §6/§7).
- WP-12 besitzt `normalizer/**` und `status/**`: Normalizer mit zwei Eingangsadaptern (live und
  Verlauf) → identische UI-Items, Statusmaschine; Snapshot-Tests gegen `test/fixtures/sdk/*.jsonl`,
  synthetische Streams als `.ts` in `normalizer/synthetic/` (nie `.jsonl`, R0-06).
- WP-13 besitzt alle übrigen Dateien hier: SessionManager (Queue, Interrupt, Modell/Mode,
  Crash/interrupted) und PermissionBroker (mehrere offene Entscheidungen pro Session, Regeln
  `docs/architecture.md` §5.2).

Diese README pflegt der Koordinator (zwei Owner). Details: `docs/plan.md`, „Server-Bausteine“ und
Review A.3–A.6.

## Manager (WP-13b)

Design: `docs/wp/WP-13.md` §3.5, Ergebnis und Verdrahtung für WP-20: `docs/wp/WP-13b.md`.

| Datei | Exporte | Inhalt |
| --- | --- | --- |
| `manager.ts` | `createSessionManager(deps)` → `SessionManager` (= `SessionSource` + `attachPublisher`, `start`, `shutdown`, `publishHostState`, `onProfileChanged`, `inspect`, `orphansDone`, `externalChecksDone`), `SessionManagerDeps` (u. a. `proc?: Partial<ProcDeps>`), `DEFAULT_SESSION_MANAGER_OPTIONS`, `HOST_STATE_DEBOUNCE_MS`, `RECOVERY_TAIL_ITEMS`, `SHUTDOWN_INTERRUPT_MS`, `profileCacheKey`, `EngineEntryInfo` (u. a. `scheduledTurn`, ADR-121) | Port `SessionSource`, Serverstart (Recovery, Waisen und Konsolen-Prüfung im Hintergrund), Herzschlag-Schnappschuss der Prozessbäume (`processSnapshotMs` 30 s, WP22-06), Leerlauf-Schlaf (ADR-105; nie für einen Prozess mit geplantem Turn, ADR-121), geänderte Profile verwerfen Modell-Katalog und Launch-Env (`onProfileChanged`, ADR-102); beim Start nur persistierte Kataloge, deren `profileKey` zum Profil passt (CR2-05, ADR-132), Shutdown (C.8, ADR-090: je Session `close()` und bis `shutdownKillAfterMs` 5 s danach warten, dann `taskkill`; wartende Sessions ohne Queue erst `interrupt`, wartende mit Queue/Hintergrund-Task sofort `taskkill` + `PROMPT_NOT_DELIVERED` – `shutdownCanEndTurn`; ab Beginn parallel dazu höchstens `lifecycleShutdownWaitMs` 10 s auf laufende Lifecycle-Operationen wie `openExternal` warten, R4-03; `SHUTDOWN_SWEEP_GRACE_MS` für den Rahmen; Stores flushen, `backend.dispose()`), Host-State, Präsenz, native Toasts (`toasts?: NativeToasts`); WP-160: `startScheduledRun` (Kern von `session.create`, `Entry.scheduledRun`), Fakten der Läufe für den Planer, `deliverHostNotice` (`notify.schedule` über `routeHostNotice`), Hook `onStopWork`, `host.schedules` |
| `engine/*.ts` | `context.ts` (`EngineContext`: Abhängigkeiten mit Defaults, Einträge, `run` = Zustand des Serverlaufs), `types.ts` (`SessionManager`, `SessionManagerDeps` …), `options.ts`, `hostState.ts`, `profileCaches.ts`, `notifications.ts`, `idleSleep.ts`, `gitRefresh.ts`, `processSnapshots.ts`, `scheduledRuns.ts`, `startup.ts`, `shutdown.ts` | WP-167: die Teile von `manager.ts`, je eine Factory über `EngineContext` (wo nötig `EngineCore`); `manager.ts` verdrahtet sie und re-exportiert die öffentlichen Namen – andere Ordner importieren nur `sessions/manager` |
| `entryState.ts` | `EntryState`, `SessionManagerOptions` (u. a. `lifecycleShutdownWaitMs`, `freshContextResultMs`), `EngineStores` (`EngineCoreStores.decisions` ist ein `PlanIndexedDecisionStore`, CR3-09), `ProcDeps` (`isProcessAlive`, `queryProcesses`, `listProcesses`, `killProcessTree`; R2-02/03, WP22-06), `NormalizerFns`, `SleepPolicy`, `NEVER_SLEEP`, `settingsSleepPolicy` (`settings.idleSleep`), `EngineCore`; Gates (WP-30 §4.12): `EntryCommand`/`EntryCommandName`, `ARCHIVED_ALLOWED`, `EXTERNAL_ALLOWED`, `isExternal`, `assertEntryGate` (beim Eingang **und** erneut im Lifecycle-Lock, R4-01), `assertWithoutWork` („ohne Arbeit“, im Lock) | Zustand je Eintrag; der eine Op-Pfad `emit` (publizieren → Log → Mirror → `lastOrder`), Fakten nur über `reduceStatus`, Summary/Persistenz je Mikrotask gebündelt; WP-71: `runningTasks` der Summary (`updateRunningTasks`, `touchesTasks`, Option `runningTasksMinMs` 2 s; Integrationstest `runningTasks.integration.test.ts`, ADR-194) WP-77: `EngineStores.drafts?` (fehlt → nur im Speicher), `EntryState.draft`, `restoreDraft`, `nextDraftRev`, `setDraft` (Store, `detail.patch {draft}`, `hasDraft`); `session.setDraft` in beiden Gate-Listen.; WP-151: gehaltener Start-Prompt über `heldStart`/`setHeldStart`/`takeHeldStart`, gespiegelt in `Entry.pendingStart` (`pendingStartOf`); WP-161: `EngineStores.laterPrompts?`, `EntryState.laterPrompts`, `markAttended` (Plan-Lauf beaufsichtigt), `EngineCore.accountLimit`/`laterPromptNotice` |
| `runtime.ts` | `SessionRuntime` (`scheduled`, `markScheduled`, `nextTurnResult` – WP61-03), `startRuntime`, `closeRuntime`, `deliverPrompt`, `READY_ATTEMPTS`, `SCHEDULING_TOOLS`, `isLoopPrompt` | ein `claude`-Prozess: Event-Schleife, Normalizer, Signale, `/clear`, Prozessende, Auto-Retry, Bereitschaft (`supportedModels`, zwei Versuche, sonst `error` `CLAUDE_CONTROL_FAILED`; R2-04, ADR-053); geplante Turns (ADR-121): ein Tool-Call `ScheduleWakeup`/`CronCreate` (auch streamend/Subagent) oder ein gesendeter Prompt, der mit `/loop` beginnt (erst nach erfolgreichem `send()`, CR2-09/ADR-131), markiert den Prozess bis zu seinem Ende; `startRuntime` lehnt externe Einträge ab (`SESSION_EXTERNAL`, R4-01) |
| `commands.ts` | `handleCommand`, `CommandEngine` (`hostCommands`, `settingsChanged`) | alle Befehle (§3.5.6, architecture §5.2); Phase 2: Host-Routing, Archiv-/External-Gates (beim Eingang und erneut im Lock, R4-01; `sendPrompt` ändert Retry, Plan und Prompt-Titel erst nach den Prüfungen im Lock, CR2-04/ADR-131), `setPinned`/`setArchived`/`setFastMode`/`switchConversation` (WP-31; der Wechsel löscht ein geplantes Fortsetzen, R4-08), `openExternal`/`reclaim`/`consoleCommand`/`continueAfterLimit`, Anhänge in `session.create`/`sendPrompt` (WP-34) WP-77: `session.setDraft` (ADR-210, jeder Zustand, `DRAFT_TOO_LARGE`, `baseRev` nur geloggt); `sendPrompt` löscht den Entwurf, von dem gesendet wurde. |
| `attachments.ts` | `resolveAttachments`, `promptContent`, `PromptAttachments`, `NO_ATTACHMENTS` | Bild-Anhänge (ADR-103): Blob-Prüfung (`BLOB_NOT_FOUND`, `UNSUPPORTED_MEDIA_TYPE`, `PAYLOAD_TOO_LARGE`), Summe der Rohbytes ≤ `LIMITS.attachmentsTotalBytes` (ADR-125, `PAYLOAD_TOO_LARGE {bytes, max}` ohne `blobId`, vor dem base64), Prompt-Inhalt mit Bildern zuerst |
| `external.ts` | `openExternal`, `watchExternal`, `restoreExternal`, `returnFromExternal`, `consoleCommand`, `consoleState`, `consoleProcessOf`, `scrubConsoleReason`, `HANDOFF_IMPORT_SLACK_MS`, `CONSOLE_REASON_CHARS` | externe Konsole (ADR-104): im Lock Gate erneut prüfen (ein zweites `openExternal` → `SESSION_EXTERNAL`, R4-01), `checkCwd` und Konsolen-Spec vor dem Schließen (R4-09, CR2-02), Query schließen, nach Shutdown-Beginn nichts öffnen (R4-03), `claude --resume` über den `ConsoleLauncher`; geplantes Weiter und Auto-Retry erst nach geöffneter Konsole verwerfen (ADR-130), Überwachung, Rückkehr mit Import der Konsolen-Turns, Serverstart; Secrets der Konsolen-Env nie im Log |
| `continuePlan.ts` | `planContinue`, `cancelContinue`, `restoreContinue`, `CONTINUE_PROMPT`, `CONTINUE_CHUNK_MS`; WP-160: `autoContinueOnLimit`, `autoContinueRefusal`, `autoContinueAllowed`, `AUTO_CONTINUE_MAX`, `AUTO_CONTINUE_MAX_WAIT_MS`; WP-161: `shiftDeadline` (Wartezeit im Limit verschiebt die Frist der höchsten Laufzeit) | Fortsetzen nach Rate-Limit (ADR-112): `continueAt` + Status-Event `wakeup`, Gnadenfrist `continueGraceMs` beim Serverstart; Timer in Stücken von höchstens 60 s gegen die Wanduhr (WP-160); Läufe eines Plans setzen höchstens dreimal von selbst fort, Prüfung zum Zeitpunkt (ADR-316) |
| `catalogStore.ts` | `openCatalogStore`, `createMemoryCatalogStore`, `CatalogStore` (`removeModels`, `removeLimit`), Schemas | Modell-Kataloge (je Katalog `profileKey`, CR2-05/ADR-132) und Abo-Limits je Profil (ADR-114): `model-catalogs.json`, `account-limits.json`; neuere Version → `StoreVersionTooNewError` |
| `commandCatalog.ts` | `toSlashCommands`, `createCommandCatalogStore`, `createMemoryCommandCatalogStore` | Slash-Befehle je Eintrag (ADR-108): `entries/<id>/commands.json`, tolerant gelesen |
| `broker.ts` | `createBroker(deps)` → `Broker`, `BrokerDeps`, `RespondResult`, `DEFAULT_RECORDS_KEEP` (200) | PermissionBroker (WP-13a): mehrere offene Entscheidungen je Session, Records/Pläne, Neustart → `expired` |
| `brokerRules.ts` | `buildOffer`, `validateResponse`, `buildResult`, `rememberUpdates`, `cancelResult`, `approveModes`, `decisionKindFor`, `parseQuestions`, `parsePlan`, `BROKER_MESSAGES` | Regeln architecture §5.2, rein |
| `promptQueue.ts` | `PromptQueue` | Queue mit `uuid`/`priority`, Übernahme über Lifecycle bzw. `user_message_uuids` |
| `summary.ts` | `summaryOf`, Titelregeln (WP-143: `carriedTitles`, vom CLI nach `/clear` mitgenommene Titel), `/rename`-Parser, Unterhaltungs-Helfer, `neutralizeAtMentions` (U+200B vor den `@`, die die CLI expandiert; WP61-01, ADR-155) | rein WP-77: Option `hasDraft`. |
| `mirror.ts` | `baseView`, `applyToMirror`, `readMirrorItems`, `emptyDetail`, `findToolCallIn` | Mirror-View, Log-Tail + Verlaufs-Fallback (A.3) WP-77: Option `draft`. |
| `recovery.ts` | `registryFacts`, `wasActive`, `interruptedToolCalls`, `cleanupOrphans`, `splitOrphanRecords`, `keepsOrphanRecord`, `OrphanDeps`, `OrphanResult` (`killed`/`gone`/`not_ours`/`unknown`/`failed`), `ORPHAN_START_TOLERANCE_MS` (5 s) | Serverstart, Waisen (C.8): Lebend-Vorfilter, eine gebündelte Abfrage, `unknown`/`failed` behalten den Record (R2-02, ADR-051); beendet werden der verifizierte `claude.exe`-Wurzelprozess (dann nichts weiter) bzw. exakt passende Prozesse (PID + Image + Startzeit) des letzten Herzschlag-Schnappschusses, jeder nach frischer Prüfung unmittelbar vor seinem Kill (WP22-06, ADR-081, ADR-093) |
| `processStore.ts` | `openProcessStore`, `createMemoryProcessStore`, `ProcessStore` (`add`, `remove`, `heartbeat`, `flush`), `processRecordSchema`/`ProcessRecord`/`ProcessRecordInput`, `processChildSchema`, `processesFileSchema`, `PROCESSES_FILE`, `PROCESSES_SCHEMA_VERSION`, `MAX_RECORDED_CHILDREN` | `processes.json` (`entryId`, PID, Image, Startzeit, `aliveAt`, `children`; `add` mit `flush`, `remove`/`heartbeat` entprellt) |
| `notifier.ts` | `chooseChannel(clients, entryId, nativeAvailable?, rules?)`, `ChannelRules`/`DEFAULT_CHANNEL_RULES` (`focusedElsewhere`, `focusedDoneMinMs`), `NotificationChannel`, `planNotification`, `PlannedNotification`, `decisionsCleared`, `isProjectMuted`, WP-164 `isProjectHiddenWhilePresenting`/`isProjectSilenced` (stumm oder beim Präsentieren ausgeblendet → Filter `muted`), `isViewedByVisibleClient`, `isWatchedByFocusedClient` (fokussiertes, sichtbares Fenster zeigt den Eintrag → kein Leerlauf-Schlaf, ADR-105); `chooseChannelWithReason` (`ChannelChoice`, `ChannelReason`, `TieBreak`), `routeNotification` (`NotificationRoute`, `NotificationFilter`), `routeMessageNotification` (WP-130, Art `message`), `routeChannel` (`RouteChannel`), `presenceSummary` (`ClientPresenceSummary`); WP-161: `routeLaterPromptNotice` (Meldung zu einer geplanten Nachricht, Art `error`) – Grund, Gleichstands-Stufe und Präsenz für die `debug`-Zeile `notification route` der Engine (WP41-04); Ziel bei Gleichstand: Web Notifications → sichtbar → zuletzt verbunden (ADR-129) | Benachrichtigungskanal (A.9), rein; mit nativen Toasts: kein Fenster bzw. Fenster ohne Web Notifications → nativer Toast (WP22-03) |
| `claudeMessages.ts` | `claudeMessageOf`, `messageBody`, `ClaudeMessageTracker`, `ClaudeMessage`, `CLAUDE_MESSAGE_SEEN_MAX` | WP-130 (ADR-274): `PushNotification` und unaufgefordert gesendete Dateien (`SendUserFile` `proactive`) des Hauptagenten → Benachrichtigung `message` mit Claudes Text (je Aufruf einmal; `runtime.ts` → `EngineCore.claudeMessage`) |
| `workDir.ts` | `WorkDirTracker` (`observe(ops, entry)` → `WorkDirChange`), `WORK_DIR_SEEN_MAX` | WP-130 (ADR-275): Arbeitsordner der CLI aus `EnterWorktree`/`ExitWorktree` und `init.cwd` → `EntryState.setWorkDir`; ein `ExitWorktree` in Arbeit lässt die HEAD-Wache los |
| `nativeToasts.ts` | `createNativeToasts`, `NativeToasts`, `DISABLED_NATIVE_TOASTS`, `TOAST_TEXTS`, `toastText`, `TOAST_FAILURE_THRESHOLD`, `TOAST_BACKOFF_MS`, `TOAST_BACKOFF_MAX_MS`, `toastShowOptions`, `ToastShowOptions` | native Windows-Toasts der Engine (Texte en/de nach `settings.language`, nacheinander; ein deterministischer Fehler schaltet ab → Host-State `nativeNotifications: false`, andere zählen, ab dem dritten in Folge Pause mit Backoff, ADR-091); Phase 2: `toastShowOptions(entryId, kind, settings, system, windowNotified?)` → Klick-URI `parallax:` und `silent` nach den Einstellungen (ADR-109, WP-34), außerdem stumm, wenn ein Fenster dieselbe Meldung bekommt und selbst klingt (ADR-122) |
| `retry.ts` | `decideRetry`, `afterSuccessfulTurn`, `DEFAULT_AUTO_RETRY` | Auto-Retry nur nach Absturz im Leerlauf (ADR-025), rein |
| `models.ts` | `toModelCatalog`, `currentModelOption`, `withClaudeSettings` | `supportedModels()` → `ModelOption[]` (tolerant); WP-73: `curated` aus Claudes `modelPicker`, Tail-Zeile des Eintrags aus dem vorigen Profilkatalog (ADR-200) |
| `claudeSettings.ts` | `claudeModelOf`, `updateClaudeModel`, `applyModelSettings` | WP-73 (ADR-199): `Entry.claudeModel` (Profil-`--model`, sonst Claudes Settings-Modell), Profilkatalog und `detail.models` (nur bei Änderung) nach Bereitschaft und `refreshModels`; `session.setModel(null)` sendet das frisch gelesene `claudeModel` |
| `lib/` | `createSerial`, `Timers`/`createManualTimers`, `readGitBranch` (Rückfall `git branch --show-current` im Repo ohne Commit, V3-11; seit WP-117 über `git/runner.ts`) | siehe `lib/README.md` |
| `testing/harness.ts` | `createEngineHarness`, `answerFromFixture`, `HARNESS_*` | Manager + FakeBackend + Doubles + virtuelle Uhr (Tests, WP-20); `proc` mit `info` (lebende Prozesse) und `queries`; Phase 2: Kataloge, Schlaf-Policy, Host-Befehle, `consoleLauncher`, `profileStore`, `toastLaunchUri` WP-77: Option `drafts`; WP-161: Option `laterPrompts`. |
| `testing/consoleLauncher.ts` | `createTestConsoleLauncher({now, onOpen?})`, `TestConsoleLauncher`, `ConsoleHold`, `TEST_CONSOLE_FIRST_PID` | Test-Double des `ConsoleLauncher` (PIDs ab 60 000, `setState`, `failNext`, `unknownNext`, `holdNext()` hält das nächste `open()` an, bis der Test es freigibt – langsame PowerShell, R4-01/R4-03) |
| `testing/memoryStores.ts`, `testing/memoryPublisher.ts` | `createMemoryStores`, `createMemoryPublisher` | Test-Doubles der Store-Ports und des `SessionPublisher` (WP-13a) WP-77: `createMemoryDraftStore`. |

Integrationstests: `fixtures.integration.test.ts` (alle aufgezeichneten Fixtures), `engine.integration.test.ts`
(Crash, Retry, Neustart, Rennen, Präsenz, Waisen, Shutdown), `commands.integration.test.ts` (Befehlstabelle),
`ws.integration.test.ts` (echter Hub über WebSocket), `phase2.integration.test.ts` (WP-31: Schlaf inkl. geplanter
Turns ADR-121, Archiv/Pin, Fast-Modus, Unterhaltungswechsel, Git, Kataloge, Settings-Wirkung, HostState),
`phase2b.integration.test.ts` (WP-34: Anhänge inkl. Summengrenze, Fortsetzen nach Rate-Limit, Toast-Felder,
Profil-Caches inkl. Profil-Schlüssel nach Neustart, CR2-05), `external.integration.test.ts` (WP-34: externe
Konsole, Rückkehr, Neustart, Secrets; Fix-Runde R4: Gate im Lock, Shutdown während `open()`, `checkCwd`; Fix-Runde
CR2: Plan/Retry bei gescheitertem Öffnen, abgewiesener Prompt im Lock), `relay.integration.test.ts` (WP-81:
Benachrichtigung an den Wächter des steuernden Rechners statt eines lokalen Toasts).

Phase 2: Lebenszyklus, Archiv und Unterhaltungen `docs/wp/WP-31.md`; Konsole, Fortsetzen, Anhänge
und Toast-Klick `docs/wp/WP-34.md` (jeweils §2 inkl. Verdrahtung für WP-40).

## Phase 3 – Engine (WP-51)

Ergebnis, Abbildung der `todos` und Verdrahtung für WP-60: `docs/wp/WP-51.md` §2. Die Zeile
`attachments.ts` oben gilt in dieser Fassung.

| Datei | Exporte | Inhalt |
| --- | --- | --- |
| `attachments.ts` | `checkAttachments`, `materializeAttachments`, `promptContent`, `sentText`, `checkPastes`, `resolveAttachments` (Kompatibilität, `files` erlaubt), `PromptAttachments`, `NO_ATTACHMENTS`, `ATTACHED_FILES_HEADER`, `PDF_MEDIA_TYPE`, `FILE_MEDIA_TYPE` | Anhänge (ADR-103, ADR-146): Bild → `image`, PDF → `document` (≤ `pdfBytes`), `application/octet-stream` → `AttachmentFileStore.materialize` (≤ `fileAttachmentBytes`; ohne Store `UNSUPPORTED_MEDIA_TYPE`) und Block `Attached files:` am Ende des **gesendeten** Texts; Bild + PDF ≤ `attachmentsTotalBytes`; Pastes müssen im Text stehen (`VALIDATION_FAILED {reason 'paste_not_in_text', index}`) |
| `detailTracker.ts` | `DetailTracker`, `DetailContext`, `TODO_TEXT_CHARS`, `PLAN_FILE_CANDIDATES` | `todos` (ADR-149: `TodoWrite` bzw. `TaskCreate`/`TaskUpdate`/`TaskList`) und `planFile` (ADR-148, Regeln a/b) aus fertigen Haupt-Tool-Calls; `EntryState` füttert ihn im Op-Pfad und sät ihn beim Aufbau des Mirrors |
| `freshContext.ts` | `approveFreshContext`, `FreshContextRequest` | „Mit frischem Kontext umsetzen“ (ADR-147, ADR-155): Prüfungen; Retry-Abbruch erst nach Annahme im Lock (CR3-08), deny + interrupt, höchstens `freshContextResultMs` auf das `result` des Planungs-Turns warten (WP61-03), Unterhaltung endet mit `fresh_session`, neue ohne Resume, erster Prompt `freshContextPrompt` (`summary.ts`, `@` neutralisiert, WP61-01) |
| `planIndex.ts` | `withPlanIndex`, `PlanIndexedDecisionStore` | bekannte Planversionen je Serverlauf (gespeichert oder gelesen); `planStored` ohne erneutes Lesen, unbekannte einmal (CR3-09, ADR-155); der Manager umhüllt `stores.decisions` |

## Nutzer-Feedback 1 (WP-63)

- **`session.remove {entryId}`** (`commands.ts` `removeSession`): Retry abbrechen, im Lifecycle-Lock
  geplantes Fortsetzen löschen, laufenden Prozess wie `session.close` beenden (`closeRuntime(…,
  'remove')` – offene Entscheidungen verfallen als `cancelled`/`process_exit`), dann
  `CommandEngine.removeEntry` → Manager: `EntryState.removed = true` (kein `emit`/`flush`, kein Start
  mehr – `startRuntime` und `assertEntryGate` antworten `ENTRY_NOT_FOUND`), Timer weg, aus Speicher
  und Registry (`sessions.json`), Benachrichtigungen und Engine-Warnung weg, `summary.remove` an alle
  (der Hub schickt Abonnenten `session.unavailable`), Host-State (`entryCount`). Erlaubt auch für
  archivierte und externe Einträge. Löscht auch `entries/<id>/draft.json` (WP-77).
- **Auf der Platte bleibt alles** (außer dem Entwurf): das claude-Transkript (`<configDir>\projects\…\<sessionId>.jsonl`
  des Profils), `PARALLAX_HOME\entries\<entryId>\` (Transkript-Log `*.transcript.jsonl`,
  `decisions.json`, `plans\v<n>.md`, `attachments\`, Datei-Index, `commands.json`) und die Blobs
  (`PARALLAX_HOME\blobs\`). Kein Aufräumlauf beim Start löscht sie (geprüft: gelöscht werden nur der
  Web-Schnappschuss, Lock-Datei und `.bak` der Auth; die Waisen-Bereinigung betrifft Prozesse).
  „Wiederherstellen“ gibt es nicht; `claude --resume <sessionId>` funktioniert weiter.
- **Context:** `ContextGauge.autoCompactThreshold`/`isAutoCompactEnabled` aus `getContextUsage`; die
  Schätzung während eines Turns übernimmt den letzten bekannten Wert (`runtime.ts`).
- **Rate-Limit:** nur `rejected` wird ein Transkript-Item; `allowed`/`allowed_warning` speisen nur die
  Limit-Leiste (Signal → `setAccountLimit`).
- Integrationstest: `wp63.integration.test.ts`.

## Remote Control (WP-64)

| Datei | Exporte | Inhalt |
| --- | --- | --- |
| `remoteControl.ts` | `RemoteState`, `REMOTE_OFF`, `nextRemoteState`, `onBridgeState`, `bridgeOf`, `enableRemote`, `remoteControlAfterReady`, `setRemoteControl`, `endRemoteBeforeClose`, `remoteProcessEnded` | Wunsch `Entry.remoteControlWanted` (persistiert) und Live-Zustand `EntryState.remote` (nur mit Prozess: `bridge_state` ready → `connecting`, connected → `connected`, failed nicht-terminal → `reconnecting`, terminal → `failed` `REMOTE_CONTROL_FAILED`, policy_disabled → `failed` `REMOTE_CONTROL_POLICY_DISABLED`); Einschalten sofort bei laufendem, bereitem Prozess, sonst nach der nächsten Bereitschaft mit `reattachSessionId` der aktuellen Unterhaltung (gleicher Link); ein gescheitertes Reattach einmal ohne; Generationen verwerfen veraltete Antworten; Fehler beim Einschalten → `failed` mit Fehler (der Befehl gelingt) |
| `hostTools.ts` | `createHostToolsFactory`, `knownProjects`, `hostFolder`, `START_LIMIT`, `START_WINDOW_MS`, `REMOTE_WAIT_MS` | WP-165 (ADR-327): Claude startet aus einer Session mit Remote Control eine neue (Ordner prüfen/anlegen, `createSessionCore`, auf die Bridge warten); höchstens 5 Starts je 10 Minuten, nie in Läufen eines Plans |

- **Neue Einträge:** `settings.remoteControl.newSessions` – `on`/`off` sofort, `follow_claude` startet mit
  dem zuletzt gelesenen `remoteControlAtStartup` des Profils und übernimmt nach der ersten Bereitschaft
  den frisch gelesenen Wert (`EntryState.followClaudeDefault`; eine eigene Wahl vorher gewinnt). Jede
  Bereitschaft liest den Wert (`readClaudeSettings`, WP-73) → Host-State `remoteControlDefault`
  (Standardprofil, sofort veröffentlicht).
- **Bridge je Unterhaltung:** `Conversation.bridgeSessionId`/`sessionUrl`; `/clear` und frischer Kontext
  erben die Bridge (`bridgeOf`, gleicher Link); Ausschalten, Archivieren und Entfernen vergessen sie
  (`endRemoteBeforeClose` schaltet vorher im laufenden Prozess ab). Schließen, Absturz und Serverneustart
  behalten Wunsch und Link (`keepSessionOnExit`), die Summary zeigt den gespeicherten Link.
- **Kein Leerlauf-Schlaf** bei `connecting`/`connected`/`reconnecting` (`sleepEligible`, ADR-105 erweitert;
  `EntryState.setRemote` plant den Schlaf neu, wenn die Bridge kommt oder geht).
- **Turns aus der Claude-App:** der Normalizer liefert das `user`-Item mit `source: 'remote'`; Status über
  `session_state`/`command_lifecycle` wie sonst, die Queue ignoriert fremde uuids, Kosten über `result`.
- **„In der Claude-App beantwortet“:** `BrokerDeps.answeredElsewhere` – bricht die CLI eine Anfrage ab,
  während die Bridge `connected`/`reconnecting` ist, wird das Ergebnis `answered_elsewhere` statt
  `cancelled` (Heuristik; ein Interrupt beendet Entscheidungen vorher selbst).
- Befehl `session.setRemoteControl` (nicht für archivierte/externe Einträge). Harness-Option
  `remoteControl` (`FakeBackendOptions.remoteControl`). Integrationstest:
  `remoteControl.integration.test.ts`.

Außerdem: `EngineStores.attachments?` (`entryState.ts`, fehlt → `null`), `attachmentsDir` bei jedem
`startRuntime` (Fehler → Warnung, `null`), `session.stopTask`/`plan.list` (über `planStored` des Plan-Index, CR3-09)/`plan.read` in `commands.ts`,
Broker `check`/`latestPlanVersion`/`latestPlanFilePath`/`planRecords`/`loadLastPlan` und Ergebnis
`fresh-context`, `deliverPrompt` setzt ein abgelehntes `/rename X` zurück (CR2). Harness-Option
`attachments: false` (Engine ohne Anhang-Store). Integrationstest: `phase3.integration.test.ts`.

## Übersicht (WP-65)

| Datei | Exporte | Inhalt |
| --- | --- | --- |
| `overview.ts` | `ActivityTracker`, `activityTarget`, `fallbackSummary`, `autoTitleDescription`, `regenerateTitleDescription`, `mergeUsage` | rein: Live-Aktivität (CLI-Satz aus `task_summary` > neuestes laufendes Haupt-Tool mit Ziel > „thinking“), Rückfall-Fazit (erste Zeile der Antwort ohne Markdown, ≤ 200 Zeichen), Beschreibungen für `generateSessionTitle`, Nutzungsabfrage in die Limits des Profils mischen (ADR-114: Fenster ersetzen, `cleared` entfernen, Status/Typ des letzten `rate_limit` bleiben); WP-71: ein Werkzeug in `awaiting_decision` bleibt die Tätigkeit (Vorrang, ADR-196) |
| `stopWork.ts` | `stopAllWork`, `reportUndelivered`; WP-161: `stopEntryWork` (dasselbe für einen Eintrag im Lifecycle-Lock, höchste Laufzeit eines Plan-Laufs) | Not-Aus (WP-123, WP-76 §B.15.3): beendet alle Claude-Arbeit. `SessionManager.stopWork()` erhöht die Stop-Epoche; Befehle, Timer und Worktree-Setups merken sie bei ihrer Ankunft (`core.stopEpoch()`) und prüfen sie unmittelbar vor der Wirkung (`assertNotStopped`). Nie `close()`: die CLI arbeitete erst noch ihre Warteschlange ab |
| `laterPrompts.ts` | `setLaterPrompts`, `laterResetAt`, `armLaterPrompt`, `sendLaterPrompt`, `restoreLaterPrompts`, `discardLaterPrompts`, `holdLaterPrompts`, `schedulePrompt`, `laterPromptAction`, `LATER_PROMPT_CHUNK_MS`, `LATER_PROMPT_RETRY_MS` | „Später senden“ (WP-161, ADR-319): höchstens 5 Nachrichten je Session in `entries/<id>/later-prompts.json` (`EngineStores.laterPrompts?`, fehlt → nur im Speicher), Cache `Entry.laterPromptAt`/`laterPromptsHeld`, `detail.laterPrompts`; Zeitgeber in 60-s-Stücken gegen die Wanduhr; Senden im Lock: prüfen → entnehmen → schreiben → senden (nie doppelt), Fehler hält an (`failed`), mehr als 1 h zu spät hält an (`late`), Notaus hält an (`stop`), Archivieren/Entfernen verwirft; WP-167: eine unlesbare Datei ist nicht leer – Cache bleibt, Befehle antworten `INTERNAL_ERROR`, neuer Versuch nach `LATER_PROMPT_RETRY_MS`, ein Notaus bis dahin hält beim Lesen an. Dasselbe gilt für Entwurf, Review-Kommentare und Fragen im Text |
| `ownPrompt.ts` | `acceptOwnPrompt`, `deliverOwnPrompt`, `OwnPrompt` | Kern von `session.sendPrompt` ohne den gehaltenen Start (WP-161): Runtime starten, Prompt zustellen; geteilt mit `laterPrompts.ts` |
| `titles.ts` | `autoTitle`, `regenerateTitle` | Auto-Titel nach dem ersten echten Turn je Unterhaltung (`persist: true`, nur bei Titelquelle `none`/`prompt`; ein eigener Titel gewinnt, auch während der Abfrage; WP-143: antwortet sie einen mitgenommenen Titel, einmal `persist: false`), sonst wie bisher die AI-Titel-Abfrage; „Titel neu erzeugen“ (`persist: false`, Quelle `ai`, `/rename` an die CLI – das Echo behält `ai`). Fehlt die Methode, einmal je Eintrag eine Warnung |
| `usagePoll.ts` | `createUsagePoller`, `usageSources` | Nutzungsabfrage: solange ein Prozess läuft alle `usagePollMs` (5 min), die erste `usageFirstMs` (10 s) nach einem Spawn; je Profil eine laufende Abo-Session (`apiKeySource 'none'`), nie zwei Runden gleichzeitig, Fehler leise |

- **Summary-Felder:** `activity` (nur mit laufendem Turn, gedrosselt auf `activityMinMs` 2 s – der erste
  Wert und `null` sofort), `turnSummary` (CLI-`post_turn_summary` des letzten Turns, sonst Rückfall aus dem
  Ergebnis; persistiert), `lastSeenAt` (Präsenz endet – `onPresenceChanged` –, Prompt bzw. Freigabe aus
  der Claude-App; nie rückwärts, `markSeen`).
- **Befehle** (`commands.ts`): `session.backgroundTasks {toolUseId|null}` (Ctrl+B des Terminals,
  `SESSION_NOT_RUNNING` ohne Prozess, Ablehnung → `CLAUDE_CONTROL_FAILED`), `session.regenerateTitle`
  (startet einen ruhenden Prozess; nicht für archivierte/externe Einträge).
- Integrationstest: `overview.integration.test.ts` (Fake: `fake:summary`, `fake:long-bash`, Titel, Nutzung).

## Seitenfragen und wartende Nachricht zurückholen (WP-66)

| Datei | Exporte | Inhalt |
| --- | --- | --- |
| `sideQuestions.ts` | `askSideQuestion`, `cancelSideQuestion`, `deleteSideQuestionThread`, `endSideQuestions`, `threadHistory`, `finishedItem`, `SIDE_HISTORY_MAX` (10), `PendingSideQuestion` | Item `side_question` gehört der Engine (der Normalizer sieht es nie): sofort `pending` in der aktuellen Unterhaltung (`order` über `LiveNormalizer.claimOrder()`, id `px:<conversationId>:<order>`), Anfrage im Hintergrund, Ergebnis per `item.upsert` (`answered`/`failed`/`cancelled`, `retry` während `api_retry`). Thread = id der ersten Frage; Nachfragen schicken die beantworteten, nicht synthetischen Fragen des Threads als `history` (älteste zuerst, höchstens die letzten 10). Prozessende/Server-Stopp → `failed` (`SESSION_NOT_RUNNING {reason: exited|shutdown}`); ein nach Absturz `pending` gebliebenes Item repariert `EntryState.repairStaleSideQuestions` beim Laden des Spiegels. Löschen = `item.remove` für den ganzen Thread. Kein Einfluss auf unread, Benachrichtigungen, Status, `lastActivityAt`; eine offene Frage hält den Prozess wach (Leerlauf-Schlaf wartet, `considerSleep` danach) |

- **Befehle** (`commands.ts`): `session.askSideQuestion {question, threadId|null}` → `{itemId}` (im
  Lifecycle-Lock; ruhender Eintrag wird ohne Turn gestartet; nicht für archivierte/externe Einträge –
  Fehler der Anfrage landen am Item: `side_question_busy` → `SESSION_BUSY`, fehlende Methode/sonstiges →
  `CLAUDE_CONTROL_FAILED`), `session.cancelSideQuestion {itemId}` (offene Frage → `cancelled`, sonst
  nichts), `session.deleteSideQuestion {threadId}`, `session.withdrawQueued {messageUuid}` →
  `{withdrawn, text}` (`cancelAsyncMessage`; `true` oder ein noch `sending` Eintrag → aus der Queue,
  Text zurück; `false` bei `queued` = schon übernommen, unbekannte uuid → nicht zurückgeholt, Fehler →
  `CLAUDE_CONTROL_FAILED`).
- Persistenz: im Transkript-Log der Unterhaltung, in der gefragt wurde (eine späte Antwort nach `/clear`
  nur ins Log, ohne Op). Der Spiegel lädt nur die letzten 150 Items – ein `pending` weiter vorn bleibt bis
  `loadEarlier` unrepariert (in der Praxis nicht erreichbar, siehe WP-66 „Abweichungen“).
- Harness-Option `sideQuestions` (= `FakeBackendOptions.sideQuestions`). Integrationstest:
  `sideQuestions.integration.test.ts`.

## Session-Info mit Reitern (WP-67)

| Datei | Exporte | Inhalt |
| --- | --- | --- |
| `sessionInfo.ts` | `readSessionInfo`, `mcpAction`, `reloadSession` | `session.info {section}` → `{available, data}`, `session.mcpAction {server, action}` → `{}`, `session.reload {what}` → `{}` – nur auf Anfrage, kein Polling, kein Cache. Ein Start im Lifecycle-Lock wird abgewartet (wie `session.interrupt`), ohne laufenden Prozess `SESSION_NOT_RUNNING` (kein Auto-Wake – der Dialog bietet „Session starten“). Backend `null` → `{available:false, data:null}` ohne Fehler; Fehler → `CLAUDE_CONTROL_FAILED` – Lesen `{method: 'readInfo', section}` (kein CLI-Text: er könnte Kontodaten tragen), Aktionen `{method: 'mcpAction'|'reload', detail}` (`detail` = CLI-Fehlertext, ≤ 300 Zeichen). Antworten werden nie geloggt (Status-Zeilen enthalten Kontodaten). Archiviert/extern → `SESSION_ARCHIVED`/`SESSION_EXTERNAL` (nicht in den Gate-Listen) |

- Harness-Option `sessionInfo` (= `FakeBackendOptions.sessionInfo`). Integrationstest:
  `sessionInfo.integration.test.ts`.

## Subagent-Verlauf (WP-69)

| Datei | Exporte | Inhalt |
| --- | --- | --- |
| `subagentTranscript.ts` | `readSubagentTranscript`, `isSubagentRunning`, `SUBAGENT_CACHE_MAX` (8), `SUBAGENT_CACHE_IDLE_MS` (5 min), `SUBAGENT_LAUNCH_REUSE_MS` (60 s) | `session.subagentTranscript {agentId, conversationId, …}` → Seite mit Items einer **eigenen** Liste (Order ab 1, nie in der Unterhaltung, kein Log), nur auf Anfrage (das Panel pollt, solange der Agent läuft – ADR-185). Je (Eintrag, Claude-Session, Agent) ein inkrementeller Akkumulator (`createHistoryAccumulator` aus `normalizer/history.ts`), das Backend liefert nur neue Nachrichten (`readSubagentHistory`); passt die uuid vor dem Stück nicht, wird neu gelesen. Ohne Prozess (nur Datei): auch schlafend, archiviert, extern. `running` = Prozess läuft und die Aufgabe des Agenten ist live. Fehler `CONVERSATION_NOT_FOUND`, `SESSION_NOT_STARTED`, `FILE_NOT_READABLE`; fehlende Datei = leere Seite |

- Integrationstest: `subagentTranscript.integration.test.ts`. Hook-Läufe (`exitCode`) übernimmt nur der
  Live-Normalizer; nach einem History-Import gibt es keine Hook-Zeilen (WP-69 §3.3).

## Ausgabestil und Anmeldung (WP-70)

| Datei | Exporte | Inhalt |
| --- | --- | --- |
| `outputStyle.ts` | `setOutputStyle` | `session.setOutputStyle {style}` → `{}`: im Prozess der Session (den schlafenden Eintrag startet der Aufrufer ohne Turn, wie bei `session.regenerateTitle`), nur Stile aus `availableOutputStyles` (sonst `VALIDATION_FAILED`), ohne Prozess `SESSION_NOT_RUNNING`; die Summary zeigt den Stil sofort, das nächste `system/init` bestätigt ihn. Stil und Liste liest die Engine bei `ready()` (`readOutputStyles`) und aus jedem `system/init` (`Summary.outputStyle`, Detail `availableOutputStyles`) (ADR-191) |
| `worktrees.ts` | `createSessionWorktree`, `addSessionWorktree`, `finishSessionWorktree`, `removeSessionWorktree`, `releaseHeldStart`, `allocatePortBlock`, `WORKTREE_PORTS`, `withWorktreePort`, `worktreePortOf`, `worktreeFolderName`, `sessionBaseSha`, `engineGitCommands`, `SETUP_TITLE`/`TEARDOWN_TITLE` | WP-111 (ADR-250…253): Worktree einer neuen Session (`session.create.worktree`, `<repo>/.claude/worktrees/<name>`, `.worktreeinclude`) – `git worktree add` und Anhänge laufen vor dem Anlegen des Eintrags (CR10); Setup/Teardown als Terminal-Tab (`runScript`), der Start-Prompt wartet auf das Setup; Portblock je Session (10 ab 41000, bis `createEntry` reserviert, `PARALLAX_WORKTREE_PORT`); Diff-Basis; `worktree.remove` behält den Datensatz mit `removedAt` (`liveWorktree`, CR5); WP-151: `restoreHeldStart` (beim Start aus `Entry.pendingStart`: Anhänge aus dem Blob-Speicher, fehlende verworfen; Setup `failed` mit `interrupted: true`, „Trotzdem starten“ schickt ihn); WP-167: scheitert der Start nach dem Setup, bleibt der Prompt liegen (Setup `failed`) |
| `review.ts` | `createReviewCommands`, `REVIEW_COMMAND_NAMES`, `isReviewCommand`, `handleReviewCommand` | WP-111: Host-Befehle `review.*` (ADR-254) über den Review-Store (`store/review.ts`), Ops `review.upsert`/`review.remove` |
| `unread.ts` | `setUnread`, `reopenedSinceMark` | WP-112: `session.setUnread` über das Status-Ereignis `mark_unread`; eine gezeigte Session bleibt ungelesen, bis ein Fenster sie verlässt und wieder öffnet |

- `remoteControl.ts`: `retryRemoteAfterLogin` – nach erfolgreicher Anmeldung (`onProfileLoggedIn` des Managers,
  Dep `loginState`) verbinden Einträge des Profils mit gewünschtem Remote Control und Fehler `REMOTE_CONTROL_AUTH`
  neu. Der Anmelde-Dienst selbst liegt in `server/host/login.ts` (ADR-188/189).
