# backend/fake – FakeBackend-Bausteine (WP-13a)

Port `AgentBackend` ohne `claude` (Einstieg: `../fakeBackend.ts`, `createFakeBackend`). Ein
Abspieler für alles: aufgezeichnete Fixtures, synthetische Szenarien und das interaktive
Dev-Szenario laufen mit denselben Toren (input, canUseTool, control interrupt, close).
Design: `docs/wp/WP-13.md` §3.3, Ergebnis und Stolpersteine: `docs/wp/WP-13a.md`.

| Datei | Inhalt |
|---|---|
| `types.ts` | Szenario-, Handle-, Script-Kontext- und Diagnose-Typen (Re-Export über `fakeBackend.ts`); Phase 3: `FakeBackgroundTask`, `FakeTaskControl`, `filesRoot` |
| `session.ts` | `FakeSession` (= `AgentSession` + `FakeSessionHandle`): Tore, UUID-Abbildung, Antworten, Exit; Phase 3: Hintergrund-Tasks des Script-Modus (`stopTask` mit den CLI-Fehlertexten, `idle` zurückgehalten solange ein Task läuft, Folge-Turn nach der Notification), Nachrichten beim geordneten Ende (`onClose`) |
| `player.ts` | `EventPlayer` für Fixture-Format v1 (Abspielregeln §3.3), `compareDecision`; WP-112: `elicitation` ist ein Tor wie `canUseTool` (mit `fake.parallel` erst am `elicitationResult` zusammengeführt), `compareElicitation` (Abweichung → Diagnose `decision-mismatch`) |
| `common.ts` | `SessionStopped`, `TurnInterrupted`, `TaskStopped`, `mapUuids`, Prompt-Helfer (echtes `setImmediate`/`nextMacrotask` jetzt aus `lib/async.ts`, R2-10) |
| `dsl.ts` | Bausteine über WP-12 `synthetic/build.ts` (Turns, Blöcke, Entscheidungen, Subagents, Interrupt, `/clear`, `/rename`, Fehler, Crash); Phase 3: `inputChunks`, `subagentLaunch({runInBackground, outputFile})`, `taskProgress` (mit `activity` → `description` wie die CLI, WP61-07), `backgroundTasksChanged`, `subagentEnd({outputFile, status, usage})` |
| `interactive.ts` | Dev-Szenario mit Schlüsselwörtern (`fake:bash` … `/clear`; `fake:permission-later` = dieselbe Bash-Freigabe nach etwa 3 s Text; Phase 2: `fake:image` = Read mit Bild-Ergebnis, `fake:ratelimit` mit Reset in 60 s; Prompt mit Bildern → „Fake: received N image(s)“; Phase 3 siehe unten) |
| `turn.ts` | Bausteine der interaktiven Turns: `Turn`, `contextFor`, `ask` (canUseTool wie das CLI), `answerTurn`, `abortedByDecision` |
| `plan.ts` | `fake:plan` (Plan-Modus, Plan-Datei echt) und der Start mit frischem Kontext („Fake: implementing plan (N lines)“) |
| `planCheckpoints.ts` | WP-140 §3: `fake:plan-checkpoints` – derselbe Ablauf wie `fake:plan` mit einem deutschen Plan nach der Plan-Vorlage (`docs/plan-vorlage.md`: „Zu entscheiden“, „Offene Fragen“ mit einer Annahme in der Ich-Form, „Schritte“, „Risiken“, „Prüfung“); `FAKE_PLAN_CHECKPOINTS`, `initialPlanText(keyword)` |
| `phase3.ts` | `fake:background` (sendet Tätigkeiten „Running …“), `fake:todo`, `fake:files`, WP-129 `fake:send-file` (SendUserFile mit einer HTML-Seite unter der Fake-Wurzel, außerhalb des Projekts; ihr Skript schreibt einen Text – Beweis, dass Skripte im Viewer laufen), WP-130 `fake:push` (PushNotification und ein unaufgefordertes SendUserFile: zwei Benachrichtigungen „Nachricht von Claude“), `fake:worktree`/`fake:worktree-exit` (EnterWorktree in einen Ordner unter der Fake-Wurzel und zurück; `init.cwd` folgt), WP-131 `fake:findings` (ReportFindings mit zwei Befunden), `fake:writes-lost`, `fake:context-high` (V4-05), Antworten auf Anhänge/Pastes |
| `feedback.ts` | WP-63: `fake:steps` (6 Bash-Schritte mit Thinking, einer schlägt fehl, ein Satz an den Nutzer, 3 weitere Schritte, Antwort – zwei Gruppen im kompakten Transkript), `fake:images` (4× `Read` mit je einem PNG – Galerie), `fake:limit-warning` (`allowed_warning` für das Wochenfenster mit `unifiedWindows` – nur die Limit-Leiste, kein Transkript-Hinweis) |
| `overview.ts` | WP-65: `FakeUsage` (Planfenster des Fake-Kontos, Standard 5 h 8 %, Woche 23 %; jedes gespielte `rate_limit_event` aktualisiert sie; `readUsage` antwortet in der Rohform des SDK), `fakeTitle` (wie die CLI: mit `persist` gewinnt ein vorhandener Titel, sonst `Fake: <erste Wörter>`; ohne `persist` `Fake (new): …`), `fake:long-bash`, `fake:summary` (Hebel `FakeBackendOptions.overview`: `titles`/`usage`/`backgroundTasks`) |
| `sideQuestion.ts` | WP-66: `fakeSideMode`, `fakeSideAnswer` („Fake side answer (follow-up n): “Frage” – Claude is idle / working on a turn.“), `controlProgressMessage` (wie die CLI ein `started` je Seitenfrage, bei `retry` ein `api_retry`); Hebel `FakeBackendOptions.sideQuestions` (`mode`, `withdraw`) und Schlüsselwörter (siehe unten) |
| `sessionInfo.ts` | WP-67: `FakeSessionInfo` (Zustand je Session: Rohantworten aller sieben Reiter in CLI-Form, laufen durch denselben Parser wie das SdkBackend; ohne Kontodaten), MCP-Zustand `fake-docs` connected / `fake-search` failed / `fake-auth` needs-auth / `fake-off` disabled, `reloadSkills` ergänzt `fresh-skill` (`FAKE_FRESH_SKILL`), Export aus dem Fake-Verlauf mit CLI-Dateinamen; Hebel `FakeBackendOptions.sessionInfo` (`unavailable`, `actions`, `long`) und Schlüsselwörter (siehe unten) |
| `claudeSettings.ts` | WP-73: `FakeClaudeSettings` (Claudes `model`/`modelPicker` je Backend, `FakeBackendOptions.claudeSettings`, `FakeBackend.claudeSettings`), `fakeModelList` (wie CLI 2.1.323: eingebaute Zeilen bzw. nur Default bei `replaceBuiltInOptions`, fehlende kuratierte Zeilen, Tail-Zeile des aktuellen Modells, `opusplan` → „Opus Plan“), `FAKE_MODEL_PICKER`, `FAKE_OPUSPLAN_ROW`; Start ohne `model` läuft auf dem Settings-Modell; Hebel `fake:claude-model <model\|none>`, `fake:model-picker [replace\|off]` |
| `remote.ts` | WP-64 Remote Control: `fakeBridgeInfo` (`cse_fake<id>` ↔ `https://claude.ai/code/session_fake<id>`), `fakeEnableFailure`, `bridgeStateMessage`, `remotePromptTurn` (Turn eines Prompts aus der Claude-App: `command_lifecycle` mit fremder uuid, `init`, `user`-Replay mit `origin:{kind:'human'}`, Antwort); Hebel `fake:remote-prompt [text]`, `fake:remote-permission`, `fake:remote-fail`, `fake:remote-flaky` (siehe unten) |
| `elicit.ts` | WP-112: `fake:elicit-form`, `fake:elicit-url`, `fake:elicit-unsupported` (siehe unten), `FAKE_ELICIT_COMPLETE_MS`, `FAKE_ELICIT_URL`, `elicitAnswerText` |
| `hostTools.ts` | WP-165: `fake:start-session <ordner> [\| nachricht]` – Rückfrage, dann startet die Engine wirklich eine Session; ohne Remote Control eine Absage |
| `textQuestions.ts` | WP-159: `fake:rueckfragen` (siehe unten), Texte `FAKE_TEXT_QUESTIONS_INTERIM`/`_ANSWER`, erwartete Liste `FAKE_TEXT_QUESTIONS_EXPECTED` |
| `workers.ts` | WP-71: `fake:workers` (zwei Hintergrund-Agenten + eine Hintergrund-Shell, Konstanten `FAKE_WORKERS_*`; siehe unten) |
| `login.ts` | WP-70: `FakeLoginSession` (Port `LoginSession` + `FakeLoginHandle`): Links auf die harmlose Adresse `FAKE_LOGIN_HOST` (`https://login.parallax.invalid/oauth/authorize?code=true&state=fake-state-<pid>-<n>`, mit `automatic` zusätzlich ein Link mit `port=0`), jeder Code meldet „angemeldet“ (`subscriptionType` Standard `max`), außer `FAKE_LOGIN_REFUSED_CODE` (`LOGIN_FAILED code`) und `FAKE_LOGIN_EXPIRED_CODE` (`expired`); Test-Handle `complete()`/`fail()`/`close()`; Hebel `FakeBackendOptions.login` (`start: 'ok' \| 'unavailable' \| 'blocked'`, `automatic`, `subscriptionType`), Prozesse in `FakeBackend.logins` |
| `outputStyle.ts` | WP-70: `FAKE_OUTPUT_STYLES` (`default`, `Proactive`, `Concise`, `Explanatory`, `Learning`), `FakeOutputStyles` (Stil je Projekt, Schlüssel `windowsPathKey(cwd)`, `writes` für Tests) – `readOutputStyles` (nur Script-Modus; Events-Modus `null`), `setOutputStyle` zeichnet das Control `updateSettings` auf, `init.output_style` jedes Turns zeigt den Stil; Hebel `FakeBackendOptions.outputStyleError` |
| `files.ts` | `FakeFiles` (echte Dateien nur unter `<filesRoot>\<sessionId>\`, Pfade über `@shared/paths` geprüft), `defaultFakeFilesRoot()` = `%TEMP%\parallax-fake-files`, `patchHunks` |
| `defaults.ts` | Fake-Antworten: `getContextUsage` (Kategorien mit `id`; fester Füllstand bei `fake:context-high`), `supportedModels` (`FAKE_MODELS` = CLI 2.1.322, 14 Einträge), `supportedCommands` (inkl. Terminal-Befehle); `FAKE_CLAUDE_VERSION` = die CLI-Version, die das SDK erwartet (V4-05; Test gegen `claudeCodeVersion` des SDK), auch in `init.claude_code_version`; `FAKE_CONTEXT_HIGH_TOKENS` |
| `history.ts` | `FakeHistoryStore` (Rohformen wie das SDK, Import aus `history.jsonl`); WP-69: `recordSubagent(sessionId, agentId, messages)` hängt Nachrichten an den Verlauf eines Subagenten (`agent-<id>.jsonl` des SDK), `task_started` ordnet gespielte Subagent-Nachrichten (`parent_tool_use_id`) der Agent-ID zu, `subagentMessages` liest sie (das FakeBackend schneidet in `readSubagentHistory` ab `from` wie die Worker-Op `subagentSlice`) |
| `wp69.ts` | WP-69: Subagent-Verläufe (`FAKE_SUBAGENT_STEPS`, `FAKE_BACKGROUND_STEPS`, `subagentPromptMessage`, `subagentStepMessages`, `recordSubagent` – Prompt, je Schritt Thinking + Werkzeug + Ergebnis, nur im Verlauf, der Stream bleibt wie vorher) und `fake:hooks` (`hookRun`: je Lauf `hook_started` + `hook_response` wie CLI 2.1.323; `FAKE_HOOK_BLOCK_OUTPUT`, `FAKE_HOOK_BLOCK_COMMAND`, `FAKE_HOOKS_ANSWER`) |
| `integration.ts` | `createFakeClaudeIntegration({store?, consoleEnv?, launchEnv?})` (Port `ClaudeIntegration` ohne `claude`, `consoleLaunchFor` → Fake-Konsolen-Spec; `launchEnv` → Launch-Specs mit `FAKE_LAUNCH_ENV_KEYS` (PATH & Co.) für die Git-Branch-Suche, V3-11; der Fake-Server übergibt `process.env`); `testedVersion` = `FAKE_CLAUDE_VERSION` – kein Hinweis „neuer als geprüft“ (WP-62) |
| `console.ts` | `FAKE_CONSOLE_PROMPT`, `fakeConsoleAnswer`, `consoleTurnMessages` – Turns einer simulierten externen Konsole (`FakeBackend.simulateConsoleTurn`, WP-34) |
| `image.ts` | `FAKE_SHOT_PNG_BASE64` (gültiges 24×16-PNG), `promptImageCount`, `receivedImagesText` |
| `testing.ts` | nur Tests: `loadFixtureScenario`, `fixtureDecisionResponder`, `recordedPrompts`, `driveFixtureSession` |
| `<name>.ts`, `synthetic.ts` | synthetische Engine-Szenarien (`export const events`), Index `FAKE_SCENARIOS` |

## Phase 3 im interaktiven Szenario (WP-52)

| Eingabe | Ablauf |
|---|---|
| `fake:plan` | Modus → `plan` (system/status), Plan-Datei per `Write` (Eingabe in 8 `input_json_delta`-Teilen) als **echte** Datei `<filesRoot>\<sessionId>\plans\fake-plan.md`, dann `ExitPlanMode` mit `planFilePath`; Ablehnen mit Feedback → v2 in dieselbe Datei (`type:'update'` mit `structuredPatch`); Freigabe → Modus, `IMPLEMENTED` (`hello.txt` nur im Transkript) |
| `fake:plan-checkpoints` | wie `fake:plan`, aber v1 mit den Abschnitten der Plan-Vorlage (WP-140 §3, ADR-292): eine Entscheidung, zwei offene Fragen, ein Risiko, eine Prüfung und genug Überschriften für die Gliederung; Karte „1 decision · 2 open questions · 1 risk“ |
| `fake:background` | Agent mit `run_in_background`, `task_started`, `task_progress` mit `summary`, `background_tasks_changed`, Ergebnis sofort; nach 30 s (× `speed`, nicht durch `maxDelayMs` gekappt) `task_notification completed` mit `output_file` (echte Datei `tasks\task_<id>.output`) und Folge-Turn; `idle` erst danach. `stopTask(taskId)` beendet ihn vorher (`stopped`). WP-69: sein Verlauf wächst beim Start, zur Hälfte und vor dem Ende (`FAKE_BACKGROUND_STEPS`) |
| `fake:todo` | `TodoWrite` mit drei Punkten, dann `in_progress`, dann `completed` |
| `fake:files` | `Read`/`Write`/`Edit` auf echten Dateien unter `files\`; Antwort mit `<pfad>:12`, relativem Pfad, Markdown-Link und UNC-Pfad (Negativfall, nur Text) |
| `fake:writes-lost` | Antwort; beim geordneten Ende `system/session_writes_lost` (`ENOSPC`, `transcript`) vor dem Exit |
| `fake:context-high` | Context ab jetzt dauerhaft 75 % (150 000 von 200 000): `getContextUsage` und die `usage` jeder gestreamten Nachricht (Schätzung während späterer Turns, z. B. der Plan-Entscheidung von `fake:plan` – Hervorhebung „Empfohlen“ ab 60 %); zurück auf Normal nach `/clear` oder einer Kompaktierung (V4-05, FIX-R5) |
| Prompt mit PDF / `Attached files:` / `inlinePastes` | „Fake: received N document(s), M file(s)“ bzw. „Fake: received K paste(s)“ (Bilder wie bisher; je Art eine Zeile) |
| erster Prompt ohne Resume `Implement the following approved plan.` | „Fake: implementing plan (N lines)“; `init.permissionMode` = Startmodus |

## Remote Control (WP-64)

`FakeSession.setRemoteControl(true, {name, reattachSessionId})` sendet sofort `bridge_state ready`, nach
`FAKE_REMOTE_CONNECT_MS` (300 ms × `speed`) `connected`; Antwort `{bridgeSessionId: 'cse_fake<id>', sessionUrl:
'https://claude.ai/code/session_fake<id>'}`, mit `reattachSessionId` (oder schon verbunden) dieselbe Bridge.
`readClaudeSettings().remoteControlAtStartup` = `FakeBackendOptions.remoteControl.atStartup` (Standard `false`, damit neue
Sessions im Dev-Server/E2E nicht automatisch verbinden); `remoteControl.enable` = `unavailable` / `auth` /
`policy` / `failed` für die Fehlerfälle. Test-Handle: `remoteControl`, `bridgeState(state, fields)`,
`remotePrompt(text, {answer?, totalCostUsd?})` (Turn zwischen den Turns, nicht unterbrechbar).

| Eingabe (nur mit verbundener Fake-Bridge, sonst Hinweis-Antwort) | Ablauf |
|---|---|
| `fake:remote-prompt [text]` | lokaler Turn mit eigenem Echo (Replay gleiche uuid – der Normalizer verwirft es), danach ein Turn „aus der Claude-App“ mit `text` (Standard „Hello from the phone“), Antwort „From the app: …“; ein Interrupt im zweiten Teil bricht den fremden Prompt ab |
| `fake:remote-permission` | `Write` `handy.txt` mit Freigabe; nach `FAKE_REMOTE_ANSWER_MS` (1,5 s × `speed`) bricht die „App“ `canUseTool` ab, das Werkzeug läuft („approved in the Claude app“); vorher lokal beantwortet wie `fake:edit` |
| `fake:remote-fail` | `bridge_state failed` (terminal) – Bridge weg |
| `fake:remote-flaky` | `bridge_state failed` (`failure_kind: transient`), nach `FAKE_REMOTE_RECONNECT_MS` `connected` mit `recovered` |

Echte Fake-Dateien liegen nur unter `FakeBackendOptions.filesRoot` (Standard
`%TEMP%\parallax-fake-files`), nie im Projekt; sie werden nicht automatisch gelöscht. Tests geben ein
eigenes Temp-Verzeichnis als `filesRoot` mit.

Regeln: synthetische Szenarien nur als `.ts` (R0-06, nie `.jsonl`); jedes Event besteht
`fixtureEventSchema` und den echten Normalizer (`synthetic.test.ts`, `dsl.test.ts`). Nullverzögerungen
nutzen das beim Import gesicherte echte `setImmediate` – Fake-Timer der Tests halten das Abspielen
nicht an.

## Seitenfragen und Zurückholen (WP-66)

Die Seitenfrage (`askSideQuestion`) antwortet nach `FAKE_SIDE_ANSWER_MS` (600 ms × `speed`) mit einem
`control_request_progress started` davor; Schlüsselwörter in der Frage gewinnen über
`FakeBackendOptions.sideQuestions.mode`. Im Events-Modus (Fixtures) immer `unavailable`.

| Eingabe | Ablauf |
|---|---|
| `fake:busy` | `side_question_busy` → Item `failed` mit `SESSION_BUSY` |
| `fake:unavailable` | Methode fehlt → `CLAUDE_CONTROL_FAILED` |
| `fake:fail` | Anfrage scheitert → `CLAUDE_CONTROL_FAILED` |
| `fake:none` | CLI hat keine Antwort (`null`) → wie synthetisch ohne Text |
| `fake:synthetic` | synthetische Antwort („No response available …“) |
| `fake:fallback` | Antwort eines anderen Modells (`refusalFallback`, `FAKE_FALLBACK_MODEL`) |
| `fake:retry` | nach `FAKE_SIDE_RETRY_MS` ein `api_retry` (1/10), dann die Antwort |
| `fake:slow` | antwortet erst nach `FAKE_SIDE_SLOW_MS` (30 s × `speed`, bei `speed` 0 nie) – zum Abbrechen |
| `fake:taken` (in einer wartenden Nachricht) | `withdrawQueued` antwortet `false` („schon übernommen“); sonst verlässt eine noch nicht übernommene Nachricht den Puffer (`command_lifecycle cancelled`, `true`) |

## Session-Info (WP-67)

`readInfo(section)` antwortet aus `FakeSessionInfo` (eine je Session, wie die MCP-Verbindungen eines
CLI-Prozesses). Im Events-Modus: nicht verfügbar (`null`), Aktionen lehnen ab; nach dem Ende → reject.

| Eingabe | Ablauf |
|---|---|
| `fake:info-unavailable [section …]` | die genannten Reiter (`status`, `memory`, `skills`, `hooks`, `permissions`, `mcp`, `export`; ohne Angabe alle) → „nicht verfügbar mit dieser claude-Version“ |
| `fake:info-fail` | MCP-Aktionen und Neuladen scheitern (`FAKE_INFO_ACTION_ERROR`) → `CLAUDE_CONTROL_FAILED` |
| `fake:info-long` | lange Listen: 1200 zusätzliche Skills (über der Listengrenze → `truncated`), 240 Regeln, 60 MCP-Server, 120 Hooks, 20 000 Export-Zeilen |
| `fake:info-reset` | zurück auf `FakeBackendOptions.sessionInfo` (MCP-Zustand und Skills frisch) |

MCP: „Neu verbinden“ verbindet einen fehlgeschlagenen Server (`connected`), ein deaktivierter lehnt ab
(„MCP server "…" is disabled“), `needs-auth` bleibt; Aus/An schaltet um; unbekannter Name → Fehler.

## Übersicht (WP-65)

| Eingabe | Ablauf |
|---|---|
| `fake:long-bash` | Vordergrund-`Bash` „Run the test suite“ (`pnpm test --watch`) mit `tool_progress`; läuft `FAKE_LONG_BASH_MS` (60 s × `speed`, bei `speed` 0 endlos), bis `backgroundTasks()` sie verschiebt: dann `task_started` (`local_bash`, `is_backgrounded`), Tool-Ergebnis mit `backgroundTaskId`, Antwort, Turn-Ende; nach `FAKE_LONG_BASH_BACKGROUND_MS` (20 s × `speed`) `task_notification` und ein eigener Turn mit dem Bericht. Kein `background_tasks_changed` (ob die CLI eine verschobene Shell dort zählt, ist eine Live-Frage) |
| `fake:summary` | `Read` von `notes.md`, Pausen von `FAKE_SUMMARY_STEP_MS` (2,5 s × `speed`), Antwort; mit verbundener Fake-Bridge vor jedem Schritt `task_summary` (CLI-Satz) und vor dem `result` `post_turn_summary` des letzten Assistenten-Beitrags; ohne Bridge keins von beiden (Rückfall der Engine) |

## Subagent-Verlauf und Hooks (WP-69)

| Eingabe | Ablauf |
|---|---|
| `fake:subagent` | wie bisher (erstes Ergebnis, während der Agent läuft; Antwort `SUBAGENT SAID PONG`); dazu wächst der Verlauf des Agenten: Prompt beim Start, dann je `FAKE_SUBAGENT_STEP_MS` (1,5 s × `speed`, ≤ `maxDelayMs`) ein Schritt (Glob, Read, Grep mit Thinking), am Ende Thinking + `PONG` aus dem Stream – 9 Einträge |
| `fake:background` | siehe Phase 3; Verlauf mit zwei Schritten (Bash, Write) |
| `fake:hooks` | Hook-Läufe wie mit `includeHookEvents`: UserPromptSubmit, PreToolUse/PostToolUse eines `Read` (alle `success`), ein blockierender PreToolUse eines `Write` (`outcome: 'error'`, `exit_code: 2`, Ausgabe `FAKE_HOOK_BLOCK_OUTPUT`; das `Write` endet `is_error`), Antwort, Stop |

## Interne CLI-Nachrichten (WP-95, `cliNotices.ts`)

| Eingabe | Ablauf |
|---|---|
| `fake:cli-notices` | `Bash` (`git commit …`) mit `permission_check_status` `checking`, `FAKE_PERMISSION_CHECK_MS` (3 s × `speed`) Pause, `done` + Ergebnis; danach `vcs_state_changed` (commit), `model_fallback` (`FAKE_FALLBACK`), `file_attachments_missing` (1 von 2 Dateien), `peer_message_hold` `held` → `dropped` (`expired`) von `FAKE_PEER`, Antwort `FAKE_CLI_NOTICES_ANSWER` |

## Anmelden und Ausgabestil (WP-70)

| Eingabe | Ablauf |
|---|---|
| `fake:auth-failed` | wie `fake:error`: Assistant-Fehler `authentication_failed` → Fehler-Item `CLAUDE_AUTH_FAILED` mit „Anmelden“ |
| `fake:output-style` | Antwort „Fake: output style <stil>“ – der Stil des Projekts, den das `init` dieses Turns meldet |

## Was läuft wo (WP-71)

| Eingabe | Ablauf |
|---|---|
| `fake:workers` | zwei Hintergrund-Agenten (`subagentLaunch` mit `runInBackground`, `general-purpose`, `task_progress` mit `summary`) und eine Hintergrund-Shell (`Bash` `pnpm dev`, `task_started` `local_bash` mit `is_backgrounded`, Ergebnis mit `backgroundTaskId`) gleichzeitig, eine volle `background_tasks_changed`-Liste (Agenten `local_agent`, Shell `local_bash`), Antwort `FAKE_WORKERS_STARTED`, Turn-Ende. Die Shell endet nach `FAKE_WORKERS_SHELL_MS` (6 s × `speed`), die Agenten nach `FAKE_WORKERS_AGENT_MS` (9 s / 12 s × `speed`, nicht durch `maxDelayMs` gekappt); jedes Ende sendet `task_updated` (Agenten), `task_notification` und die Liste der übrigen; das letzte spielt den Folge-Turn (`FAKE_WORKERS_DONE`), `idle` erst danach. `stopTask(taskId)` beendet jeden vorher (`stopped`) |

## MCP-Elicitation (WP-112, ADR-256)

`ScriptContext.elicit(request)` fragt `StartSessionRequest.onElicitation` (ohne Handler: `decline` wie das SDK;
wirft der Handler: `cancel`); die Session steht dabei auf `waiting-decision`, Stop/Interrupt und Prozessende brechen
die offene Anfrage ab (Signal, Antwort `cancel`). Synthetische Szenarien: `elicitation-form` (Server `booking`,
Formular aus Text, Ganzzahl, Auswahl, Ja/Nein; aufgezeichnet `accept` mit `ELICITATION_FORM_CONTENT`),
`elicitation-url` (Server `calendar`, `fake.parallel`, danach `system/elicitation_complete`; aufgezeichnet `accept`),
`elicitation-unsupported` (Server `survey`, Mehrfachauswahl; aufgezeichnet `decline`). DSL: `elicitationStep`,
`expectElicitation`, `elicitationComplete`.

| Eingabe | Ablauf |
|---|---|
| `fake:elicit-form` | MCP-Werkzeug `mcp__fake-mcp__ask` fragt das Reservierungsformular ab; die Antwort nennt, was zurückkam („Fake: accepted with {…}.“, „Fake: declined.“, „Fake: cancelled.“) |
| `fake:elicit-url` | `mcp__fake-mcp__connect` bittet, `FAKE_ELICIT_URL` zu öffnen (parallel, die Anfrage bleibt offen); nach `FAKE_ELICIT_COMPLETE_MS` (5 s × `speed`, ≤ `maxDelayMs`) `system/elicitation_complete` – die Engine schließt damit die Karte –, Antwort `FAKE_ELICIT_URL_DONE` |
| `fake:elicit-unsupported` | Formular mit Mehrfachauswahl (außerhalb der Teilmenge): die Karte bietet nur „Ablehnen“; Antwort wie bei `fake:elicit-form` |

## Fragen im Text (WP-159, `textQuestions.ts`)

| Eingabe | Ablauf |
|---|---|
| `fake:rueckfragen` | Zwischentext mit Frage („Soll ich zuerst die Konfiguration prüfen?“), `Glob` mit Ergebnis, dann die Antwort `FAKE_TEXT_QUESTIONS_ANSWER`: Frage im Absatz, Frage in einer Liste, zitierte Frage „Wirklich senden?“, `>`-Zitat und Code-Block mit „?“ (beide zählen nicht), die Zwischenfrage noch einmal (ein Eintrag, `alsoIn`) und der Abschnitt „Offen für dich“ mit zwei Punkten ohne „?“. Erkannt werden die fünf Einträge aus `FAKE_TEXT_QUESTIONS_EXPECTED` (E2E von WP-159, Engine-Tests) |
