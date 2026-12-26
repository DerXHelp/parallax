# SDK-Findings (WP-01: Spike gegen das echte `claude`)

**Stand:** 26.12.2026 · **CLI** 2.1.358 · **SDK** `@anthropic-ai/claude-agent-sdk` 0.3.355
(`claudeCodeVersion` 2.1.355) · Fixtures neu aufgezeichnet (außer `interrupt-requesting`), siehe
„Nachtrag 26.12.2026 (SDK-0.3.355)“ am Ende; davor „Nachtrag 13.12.2026 (SDK-0.3.341)“, „Nachtrag 07.12.2026 (SDK-0.3.335)“, „Nachtrag 02.12.2026
(SDK-0.3.327)“ und „Nachtrag 11.11.2026 (SDK-0.3.322)“.
Ursprünglicher Spike: 15.10.2026 · **CLI** 2.1.300 (`C:\Users\<USER>\.local\bin\claude.exe`, Abo-Login
„Claude Max“) · **SDK** 0.3.296 (`claudeCodeVersion` im SDK-Manifest: 2.1.296) · **Modell** `haiku`
(= `claude-haiku-5-5`, 1M-Kontextfenster) · Node 26.4.0 · Windows 11.

**Nachträge:** 16.10.2026 aus der Live-Abnahme WP-22 (`docs/wp/WP-22.md`, Abnahme 15.10., Nachprüfung
16.10.2026; gleiche CLI 2.1.300 und SDK 0.3.296). Sie stehen als „Nachtrag 16.10.2026 (WP-22)“ bei den
betroffenen Punkten; die ursprünglichen Befunde bleiben unverändert stehen. 18.10.2026 (WP-41),
11.11.2026 (SDK-Upgrade 0.3.322), 02.12.2026 (SDK-Upgrade 0.3.327), 07.12.2026 (SDK-Upgrade 0.3.335) und 13.12.2026
(SDK-Upgrade 0.3.341) stehen am Ende.

Der Plan wurde gegen SDK 0.3.299 / CLI 2.1.299 geprüft. Alle dort zitierten APIs existieren auch in
0.3.296 (`perTaskStopAffordance`, `suppressAlwaysAllowRule`, `defaultToNo`, `toolConfig.askUserQuestion`,
`renameSession`, `stopTask`, `getContextUsage({detail})`, `applyFlagSettings`, `spawnClaudeCodeProcess`,
`conversation_reset` mit `trigger: 'plan_mode_exit'`, …). `query.enableRemoteControl()` fehlt wie erwartet
in `sdk.d.ts`, ist aber in `sdk.mjs` vorhanden. Abweichungen betreffen fast nur das **Laufzeitverhalten**
und **untypisierte Zusatzfelder** (siehe unten).

**Belege:** `szenario#seq` = Datei `test/fixtures/sdk/<szenario>.jsonl`, Event mit dieser `seq`.
Belege in den Punkten 1–17 (und in Code-Kommentaren, die sie zitieren) meinen die Aufnahme mit CLI
2.1.300; seit dem 26.12.2026 liegen in `test/fixtures/sdk/` die Aufnahmen mit 2.1.358 (andere `seq`/IDs).
Frühere Fassungen der Fixtures finden sich in der Git-Historie (2.1.300: `git show 61a7d37:test/fixtures/sdk/<szenario>.jsonl`,
2.1.322: `git show 32ef790:test/fixtures/sdk/<szenario>.jsonl`, 2.1.337: `git show 56be96f:test/fixtures/sdk/<szenario>.jsonl`).
Befehlsausgaben sind mit `$` markiert (E-Mail/Org geschwärzt). Aufgezeichnet mit `pnpm record`
(siehe „Recorder“). Rohaufzeichnungen liegen nur lokal in `.recordings/` (git-ignoriert).

---

## Die wichtigsten Abweichungen vom Plan (Kurzfassung)

1. **`/clear`: `new_conversation_id` ist nicht die neue Session-ID.** Nach `/clear` tragen `init` und alle
   Messages eine *dritte* ID; `getSessionInfo(new_conversation_id)` liefert nichts. Plan C.5 („nach
   `/clear` `new_conversation_id` als Session-ID speichern“) ist falsch → `session_id` des nächsten
   `system/init` übernehmen (Punkt 7).
2. **„Immer erlauben“ = alle `suggestions` ist gefährlich:** Die Vorschläge enthalten fast immer
   `{type:'setMode', mode:'acceptEdits', destination:'session'}` und `addRules` mit Ziel
   `localSettings` (schreibt `<cwd>\.claude\settings.local.json`). Ungefiltert zurückgegeben wechselt
   die Session in `acceptEdits`, danach laufen `rm`/`touch` ohne Rückfrage (Punkt 3).
3. **Wiederholte Bash-Abfragen trotz Regel:** Eine `addRules`-Regel (Ziel `session` oder `localSettings`,
   auch zusammen mit `addDirectories`) verhinderte die erneute Abfrage desselben `mkdir`-Befehls nicht;
   die CLI fragt wegen `blockedPath` erneut (Punkt 3).
4. **Weggelassener `permissionMode` ergab `default`, nicht `auto`** (dieses Konto/diese CLI; Auto ist
   offenbar nicht eingerichtet). Der Default ist also maschinen-/kontoabhängig (Punkt 2).
5. **Plan-Modus mit Haiku plant auf Sonnet 5.5:** Alle Requests bis zur Freigabe liefen auf
   `claude-sonnet-5-5`, danach wieder Haiku (~96 % der Spike-Kosten). Modellanzeige muss aus
   `assistant.message.model` kommen, nicht aus `init.model` (Punkt 6).
6. **`getSessionMessages` liefert Timestamps** (Plan A.3: „keine Timestamps“), aber weiterhin kein
   `tool_use_result`; das Roh-JSONL enthält `toolUseResult` (Punkt 15).
7. **`CLAUDE_CONFIG_DIR` wird pro Aufruf aus `process.env` gelesen**, ein `worker_threads`-Worker mit
   eigenem `env` ist isoliert – das Worker-Konzept aus A.3 funktioniert (Punkt 15).
8. **Neuer, untypisierter Message-Typ `command_lifecycle`** (`queued`/`started`/`completed`/`cancelled`
   je gesendeter User-Message-UUID) und `system/session_title_changed` – beide fehlen in der
   `SDKMessage`-Union von 0.3.296 (Punkte 9, 8).
9. **Mit eigenem `spawnClaudeCodeProcess` ruft das SDK den `stderr`-Callback nicht auf** – der Wrapper
   muss stderr selbst lesen (sonst läuft die Pipe voll). Die PID gibt es alternativ über
   `initializationResult().pid` (Punkt 16).
10. **Token-Verbrauch:** Jeder Request liest ~27 k Tokens System-Prompt/Tools (Nutzer-Plugins, Skills,
    MCP) – der Spike verbrauchte ~2,1 Mio. Tokens (93 % Cache-Reads) statt „niedrig fünfstellig“;
    geschätzte Kosten 0,22 USD, Abo-5h-Fenster von 0 % auf 1 % (Abschnitt „Verbrauch“).

> **Nachtrag 16.10.2026 (WP-22):** Nr. 4 gilt nicht mehr allgemein – in der Abnahme wechselte der
> Default derselben CLI für dasselbe Konto von `default` auf `auto` (Punkt 2). Neu dazu: der KI-Titel
> steht auch in `getSessionInfo().customTitle` (Punkt 8), `total_cost_usd` begann nach einem Resume bei
> 0 (Punkt 14), nach hartem Server-Abbruch überleben Tool-Prozesse (Punkt 16).

---

## Punkt 1 – Auth mit Abo-Login, `apiKeySource`, `init`-Felder

- **Frage:** Funktioniert das SDK mit dem Abo-Login des installierten `claude`? Was steht in `system/init`?
- **Ergebnis:** Ja. `system/init.apiKeySource` = **`"none"`** (= kein API-Key, claude.ai-OAuth),
  kein `assistant.error`, `result.is_error=false`, kein `startup_failure_reason`.
  `accountInfo()` → `{email, organization, subscriptionType:"Claude Max", apiProvider:"firstParty"}`.
  `rate_limit_event` meldet `overageStatus:"rejected"`, `overageDisabledReason:"out_of_credits"` – es
  gibt keine API-Credits, Abrechnung läuft über das Abo.
  `init` kommt **zu Beginn jedes Turns erneut** (Plan C.5 bestätigt) und enthält: `cwd`, `session_id`,
  `tools` (31, u. a. `Bash` **und** `PowerShell`, `AskUserQuestion`, `ExitPlanMode`, `Agent`), `mcp_servers`
  (`{name, status:"pending", source}` – beim ersten `init` noch *pending*), `model:"claude-haiku-5-5"`,
  `permissionMode`, `slash_commands` (70), `terminal_slash_commands`, `apiKeySource`,
  `claude_code_version:"2.1.300"`, `output_style`, `agents`, `skills`, `plugins` (mit Pfaden),
  `capabilities` (`interrupt_receipt_v1`, `interrupt_cancel_queued_v1`, `interrupt_send_now_v1`,
  `msg_lifecycle_v1`, `request_marker_lists_v1`, `sdk_mcp_*`, `mcp_read_resource_v1`,
  `mcp_tool_ui_meta_v1`, `ui_surface_v1`), `fast_mode_state`, `view_mode`; **untypisiert**:
  `analytics_disabled`, `product_feedback_disabled`, `memory_paths`, `messaging_socket_path`,
  `per_turn_effort_active`, `powershell_path`.
  `initializationResult()` enthält zusätzlich `pid`, `current_permission_mode`, `session_state`,
  `account`, `models`, `commands`, `remote_control_available:true` u. a.
- **Beleg:** `auth-probe#7` (init), `#9` (rate_limit_event), `#18` (result), `#21` (mark auth-ok),
  `#26` (initializationResult), `#27` (accountInfo).
- **Konsequenz:** Grundrisiko geklärt. `apiKeySource` in der UI anzeigen; `init` bei jedem Turn als
  Update behandeln. `mcp_servers.status` aus `init` ist beim Start unzuverlässig (pending) →
  `mcpServerStatus()` bzw. spätere `init`s nutzen.

> **Nachtrag 16.10.2026 (WP-22):** Mit dem echten Startweg (`pnpm start`, SdkBackend) bestätigt:
> `apiKeySource: "none"`, kein Auth-/Billing-Fehler. `rate_limit_event` brachte den Hinweis
> „Approaching the usage limit – 79–81 % used · seven_day“ (Wochenfenster des Kontos). Ohne Modell im
> Profil folgte die CLI `ANTHROPIC_MODEL=haiku` aus der Server-Umgebung (`claude-haiku-5-5`).

## Punkt 2 – Weggelassener `permissionMode`

- **Ergebnis:** Ohne `permissionMode` startete die Session in **`default`**
  (`init.permissionMode`, `initializationResult().current_permission_mode`), obwohl `supportedModels()`
  für Haiku `supportsAutoMode:true` meldet. Die Nutzer-Settings haben kein `permissions.defaultMode`;
  in `slash_commands` steht `auto-mode-setup` (Auto vermutlich nicht eingerichtet). Ein
  `setPermissionMode()` im Leerlauf erzeugt **kein** `system/status`; der Modus erscheint im nächsten
  `init`. Während eines Turns kommt `system/status` mit `status:null, permissionMode:<neu>`.
- **Beleg:** `auth-probe#7`, `#26`, `#24` (Haiku-Zeile), `#29`/`#33` (setPermissionMode, keine Message);
  `permissions#285`, `plan-mode#101` (status bei Moduswechsel im Turn).
- **Konsequenz:** Plan C.3 bleibt richtig („weglassen, tatsächlichen Modus anzeigen“), aber Parallax
  darf nicht annehmen, dass „weggelassen = auto“. Modus aus `init`/`status`, bei Leerlauf-Änderung
  zusätzlich lokal setzen (der Server weiß, was er gesetzt hat).

> **Nachtrag 16.10.2026 (Quelle: WP-22, Befund WP22-04; ADR-080):** In der Abnahme am 15.10.2026
> (CLI 2.1.300, SDK 0.3.296, dasselbe Konto) startete die erste Session um 22:21 ohne `permissionMode`
> noch in `default`; ab ≈ 23:20 starteten neue **und** fortgesetzte Sessions in **`auto`**
> (`initializationResult().current_permission_mode`, auch per SDK-Probe ohne Prompt – für einen neuen
> Ordner und für den Ordner der Session von 22:21; Transkript `permissionMode: "auto"`; in
> `~/.claude.json` u. a. `hasSeenAutoDefaultNotice`). Im Auto-Modus legte Claude eine Datei per
> `Set-Content` ohne Permission-Karte an. Der Default ist also nicht nur konto-/maschinenabhängig,
> sondern kann im Lauf ohne Versionswechsel umspringen; „weggelassen = `default`“ gilt nicht mehr
> allgemein. Parallax setzt bewusst **keinen** eigenen Modus (Plan C.3, ADR-080): es zeigt den
> tatsächlichen Modus aus `init`/`system/status` (auch einen Wechsel durch die CLI im Turn); wer immer
> gefragt werden will, wählt „Manual“ bzw. setzt `defaultMode` (der Live-Smoke wählt „Manual“ vor dem
> ersten Prompt).

## Punkt 3 – `canUseTool`: Signatur, Optionen, Entscheidungen

- **Typings 0.3.296:** `(toolName, input, {signal, suggestions?, blockedPath?, mcpServer?,
  decisionReason?, title?, displayName?, description?, defaultToNo?, suppressAlwaysAllowRule?,
  toolUseID, agentID?, requestId, matchedAskRule?}) => Promise<PermissionResult | null>`.
  `suppressAlwaysAllowRule` und `defaultToNo` **existieren**. `PermissionResult` hat zusätzlich
  `toolUseID?` und `decisionClassification?` (`user_temporary|user_permanent|user_reject`).
- **Beobachtet:** `suggestions`, `blockedPath`, `displayName`, `description`, `toolUseID`, `requestId`,
  `decisionReason` (nur einmal: `"This command requires approval"`) und **untypisiert**
  `decisionReasonType` (`"other"`, `"subcommandResults"`) sowie `requiresUserInteraction:true`
  (bei AskUserQuestion/ExitPlanMode). Nicht beobachtet: `title`, `agentID`, `defaultToNo`,
  `suppressAlwaysAllowRule`, `matchedAskRule`, `mcpServer`. Bei mehreren Tool-Calls in einer
  Assistant-Message kommen die `canUseTool`-Aufrufe **nacheinander**; während eine Entscheidung offen
  ist, steht `session_state_changed:requires_action`.
- **Suggestions:** Write/Edit → nur `[{type:'setMode', mode:'acceptEdits', destination:'session'}]`;
  Bash → `[{addRules:[{toolName:'Bash', ruleContent:'<ganzer Befehl>'}], behavior:'allow',
  destination:'localSettings'}, {addDirectories:[<cwd>|<blockedPath>], destination:'session'},
  {setMode acceptEdits, session}]`; PowerShell → teils `addRules`, teils nur
  `addDirectories`+`setMode`, teils gar keine.
- **Entscheidungen:**
  - *allow einmal* (`updatedInput` = Input) → Tool läuft (`permissions#41`).
  - *allow „immer“ nur mit `addRules`, Ziel → `session`* (`permissions#46`) → derselbe Befehl wurde
    **erneut abgefragt** (`permissions#162`); ebenso mit `addRules`+`addDirectories` (session)
    (`permissions-rules#112` → `#197`) und mit `addRules` (localSettings) (`#371` → `#406`, Datei
    `.claude\settings.local.json` wurde geschrieben, `#465`). Ursache laut Optionen: `blockedPath`
    (Pfad-Prüfung, die eine Befehlsregel nicht überstimmt).
  - *allow „immer“ mit allen Suggestions* (`permissions#282`) → `system/status mode=acceptEdits`
    (`#285`), danach `touch` **ohne** `canUseTool` (`#314`–`#318`), Regel in `settings.local.json` (`#330`).
  - *deny mit `message`* → `tool_result` `is_error:true` mit genau der Nachricht, `tool_use_result`
    = `"Error: <message>"`, Claude antwortet weiter, `result` `success`, Eintrag in
    `result.permission_denials` (`permissions#201`, `#205`, `#214`).
  - *deny mit `interrupt:true`* → `tool_result` „The user doesn't want to proceed …“
    (`tool_use_result:"User rejected tool use"`), User-Text `[Request interrupted by user for tool use]`,
    `result` **`error_during_execution`**, `is_error:true`, `terminal_reason:"aborted_tools"`,
    `command_lifecycle:cancelled`; die Session bleibt benutzbar (`permissions#236`–`#244`, `#259`).
- **Konsequenz (Contracts/WP-13/16):** „Immer“ nie als ungefilterte `suggestions` senden. Karte:
  `setMode` als **eigene, explizite** Option („Edits automatisch“) anzeigen; `addRules`/`addDirectories`
  mit wählbarem Ziel. Die Karte darf nicht „nie wieder fragen“ versprechen. `decisionReasonType`,
  `requiresUserInteraction` tolerant übernehmen. `interrupt:true`-Deny ist ein Fehler-`result`, aber
  kein Session-Fehler → Status `idle`/`interrupted`, nicht `error`. `decisionClassification` mitsenden.

> **Nachtrag 16.10.2026 (WP-22):** Live bestätigt: Write/Edit bieten nur `setMode acceptEdits`, keine
> Regel. Eine „Immer erlauben · Diese Session“-Regel für einen PowerShell-Befehl ohne Pfad
> (`ping -n 30 …`) verhinderte die erneute Abfrage desselben Befehls (kein `.claude\settings.local.json`
> im Projekt). Eine PowerShell-Karte für eine Datei **im** Projektordner meldete „Outside the allowed
> folders: <cwd>\notify.txt“ – der Text kommt aus der CLI (`blockedPath`).

## Punkt 4 – Write/Edit/Read/Bash/PowerShell: `tool_use_result` live

- **Write (neu):** `{type:"create", filePath, content, structuredPatch:[], originalFile:null,
  userModified:false}` – **bei neuen Dateien ist `structuredPatch` leer** (`permissions#43`).
  Write (Update): `type:"update"` (`plan-mode#100`).
- **Edit:** `{filePath, oldString, newString, originalFile, structuredPatch:[{oldStart, oldLines,
  newStart, newLines, lines:["-alpha","+beta"]}], userModified, replaceAll}` (`permissions#160`).
- **Read:** `{type:"text", file:{filePath, content, numLines, startLine, totalLines}}` (`plan-mode#188`).
- **Bash:** `{stdout, stderr, interrupted, isImage, noOutputExpected}`, LF; leere Ausgabe →
  `tool_result` „(Bash completed with no output)“ (`permissions#48`). Hintergrund:
  `backgroundTaskId`, untypisiert `backgroundedToDeliverMessage:true` (`queue-priority#107`).
- **PowerShell:** wie Bash ohne `noOutputExpected`, Ausgabe mit **CRLF** (`permissions#170`).
- **Konsequenz:** Diff-Renderer: Write-Create als „neue Datei“ aus `content` rendern (kein Patch);
  Edit aus `structuredPatch`. Bash/PowerShell-Renderer müssen `\r\n` normalisieren.

## Punkt 5 – AskUserQuestion

- **Input:** `{questions:[{question, header, multiSelect:false, options:[{label, description,
  preview}]}]}`; `preview` mit `previewFormat:'markdown'` ist ein Markdown-Codeblock
  (`ask-user-question#42`, `#44`).
- **Antwort:** `allow` mit `updatedInput = {...input, answers:{"<Fragetext>":"Blue"},
  annotations:{"<Fragetext>":{notes, preview}}}` (`#45`). Das Tool-Result an Claude lautet
  „The user answered: "<Frage>"="Blue" selected preview: … notes: …“, `tool_use_result` =
  `{questions, answers, annotations}` (`#50`); Claude gab Auswahl und Notiz korrekt wieder (`#135`).
- **Konsequenz:** Plan bestätigt. Schlüssel ist der **Fragetext**; Mehrfachauswahl laut Typings
  kommagetrennt; Freitext („Andere“) ist einfach ein anderer String. Notizen über `annotations`.

## Punkt 6 – Plan-Modus und Plan-Freigabe

- **Ablauf (`permissionMode:'plan'`):** Claude schreibt die Plan-Datei per **Write ohne `canUseTool`**
  nach `<HOME>\.claude\plans\<slug>.md` (`plan-mode#35`, `#45`), lädt `ExitPlanMode` erst per
  `ToolSearch select:ExitPlanMode` (deferred tool, `#43`) und ruft es dann auf.
- **`ExitPlanMode`-Input in `canUseTool`:** `{plan, planFilePath}` (vom CLI injiziert, nicht im Typ;
  Optionen `requiresUserInteraction:true`, keine `suggestions`) (`#55`).
- **Deny mit Feedback** → `tool_result` Fehler mit dem Feedback, Claude bleibt im Plan-Modus, schreibt
  die Datei neu und ruft `ExitPlanMode` erneut auf (v2, `#56`–`#98`).
- **Allow mit `updatedInput.plan` (geändert) + `updatedPermissions:[{type:'setMode', mode:'acceptEdits',
  destination:'session'}]`** (`#99`) → `system/status mode=acceptEdits` (`#101`); `tool_use_result`
  `{plan, isAgent:false, filePath, planWasEdited:true}`, Tool-Result „User has approved your plan …
  ## Approved Plan (edited by user): …“ (`#103`); die **Plan-Datei enthält die Änderung** (`#201`).
  Danach Write/Read ohne Abfrage (`#167`–`#188`), `IMPLEMENTED` (`#194`).
- **Modell:** Planungs-Requests liefen auf `claude-sonnet-5-5`, nach der Freigabe auf Haiku
  (`#35`–`#93` vs. `#153`–`#194`); `init.model` blieb `claude-haiku-5-5`.
- **Konsequenz:** Plan C.4 bestätigt (Feldnamen, `destination:'session'`, Bearbeiten über
  `updatedInput`). Plan-Datei-Erkennung: Write auf `planFilePath`/`<configDir>/plans` ist im Plan-Modus
  sichtbar, aber **ohne** Permission-Karte. „Mit frischem Kontext umsetzen“ nicht getestet (kein SDK-Request,
  Fallback aus C.4). Modell pro Assistant-Message anzeigen; Plan-Modus kostet mit Haiku deutlich mehr.

> **Nachtrag 16.10.2026 (WP-22):** Erneut beobachtet: Plan-Modus mit Haiku plante auf
> `claude-sonnet-5-5` (3 Requests, ≈ 0,20 der ≈ 0,25 USD der Abnahme); Plan-Datei
> `~/.claude/plans/<slug>.md`, Feedback-Runde v1 → v2 und Freigabe mit `acceptEdits` wie oben.

## Punkt 7 – `/clear`

- **Ergebnis:** `/clear` als User-Message → `conversation_reset {new_conversation_id, uuid (= dieselbe
  ID), trigger:"clear", user_message_uuid, timestamp}` (`clear-rename#39`), zweimal
  `system/session_title_changed` für die **neue** Session (`#40`, `#41`), `init` mit neuer
  `session_id` (`#42`), `result` mit `num_turns:0`, `total_cost_usd:0` (`#43`). Die neue `session_id`
  (`9b779de6…`) ist **nicht** `new_conversation_id` (`96ce35cc…`) (`#47`, `#65`).
  `getSessionInfo(new_conversation_id)` → `null` (`#68`, `#69`), es gibt kein Transkript dazu (`#73`);
  `listSessions` zeigt die alte und die neue Session (`#70`). Der **eigene Titel wird übernommen**
  (`customTitle` der neuen Session = alter Titel). `total_cost_usd` beginnt nach `/clear` bei 0.
  `/clear` hat laut `supportedCommands()` die Aliase `reset`, `new` und ein optionales `[name]`.
- **Konsequenz (Contract-Änderung):** Nach `conversation_reset` die Session-ID aus dem nächsten
  `system/init` (bzw. `session_id` der Folge-Messages) übernehmen; `new_conversation_id` nur als
  Korrelation speichern. Titel nach `/clear` nicht automatisch zurücksetzen – die CLI behält ihn.
  Kosten-/Usage-Summen pro Unterhaltung führen.

> **Nachtrag 16.10.2026 (WP-22):** Live bestätigt: nach `/clear` neue Session-ID (≠ Korrelations-ID
> `new_conversation_id`), der Titel bleibt.

## Punkt 8 – `/rename`, Titel, KI-Titel

- **Ergebnis:** `/rename <name>` über die laufende Session funktioniert: `system/session_title_changed
  {title}` (`clear-rename#24`), synthetische Assistant-Message (`model:"<synthetic>"`, untypisiert
  `local_command_run:{command:"rename", args}`, `local_command_source`) (`#26`), `result` mit
  `num_turns:0` (`#27`). `getSessionInfo` → `customTitle` und `summary` = neuer Titel (`#31`).
  **SDK-Sessions bekommen KI-Titel:** Transkripte enthalten `ai-title`-Einträge, `getSessionInfo().summary`
  ist z. B. „Simple OK reply“, „Notes.txt file creation and directory listing“
  (`history#6`, `#16`, `#9` Eintragstypen).
- **Konsequenz:** `/rename` durchreichen und `session_title_changed` auswerten (kein `renameSession()`
  auf laufende Sessions). Auto-Titel: nach `result` `getSessionInfo().summary` lesen, solange
  `titleIsCustom=false`. `session_title_changed` gehört in den Contract (untypisiert).

> **Nachtrag 16.10.2026 (Quelle: WP-22, Befund WP22-02; ADR-085):** Mit SDK 0.3.296/CLI 2.1.300
> liefert `getSessionInfo()` den KI-Titel einer **nie umbenannten** Session auch als `customTitle`
> (Beleg: `{summary: "Datei test.txt erstellen", customTitle: "Datei test.txt erstellen", firstPrompt:
> "lege test.txt …"}`; im Transkript nur `ai-title`-Einträge, dazu legt die CLI
> `<session>\custom-title.json` an). Laut ADR-085 füllt das SDK `customTitle` aus `custom-title` ‖
> Sidecar `custom-title.json` ‖ `aiTitle`. `customTitle !== null` ist damit **kein** Beleg für einen
> eigenen Titel – `titleIsCustom` (Konsequenz oben) darf nicht daraus abgeleitet werden. Parallax
> erkennt eigene Titel nur selbst (`titleSource 'custom'` nach `/rename`, `session.rename` oder Titel
> beim Anlegen) und übernimmt sonst `customTitle` bzw. `summary`; Nachprüfung 16.10.2026:
> `titleSource: ai`.

## Punkt 9 – Streaming-Input-Queue, `priority`, `replay-user-messages`

- **`priority:'next'`** während eines Bash-Calls (`queue-priority#20`): `command_lifecycle queued`
  (`#25`), nach dem Tool-Result in den laufenden Turn gefaltet (`#29` Replay, `#30` started), `status`
  und `result` listen **beide** UUIDs in `user_message_uuids` (`#31`, `#80`); ein gemeinsames `result`.
- **`priority:'now'`** (`#101`): der laufende Bash wird **in den Hintergrund verschoben**
  (`task_updated is_backgrounded:true` `#106`, `tool_result` „Command was moved to the background … so
  that a message that arrived while it was running can reach you“ `#107`), Turn C endet mit `result`
  `success`, `stop_reason:"tool_use"`, `terminal_reason:"aborted_tools"`, `queued_turn_count:1` (`#108`),
  Lifecycle C `cancelled` (`#109`); D läuft als eigener Turn (`#110`–`#156`). Der Hintergrund-Task
  meldet sich danach per `task_notification` und startet **automatisch einen weiteren Turn** ohne
  User-UUID (`#160`–`#216`).
- **`extraArgs:{'replay-user-messages':null}`** → CLI-Flag `--replay-user-messages`; jede User-Message
  kommt beim **Verarbeiten** als `user` mit `isReplay:true` zurück (`#10`, `#29`, `#89`, `#113`). Ohne das
  Flag (alle anderen Fixtures) gibt es keine Echos – `command_lifecycle` (Capability `msg_lifecycle_v1`)
  liefert dieselbe Information (`queued`/`started`/`completed`/`cancelled` je `command_uuid`).
- **Konsequenz:** Eigene `uuid` je Nachricht ist richtig. „Grau bis verarbeitet“ über
  `command_lifecycle` (oder `user_message_uuids`); `replay-user-messages` ist für die Queue **nicht**
  nötig (später ggf. für Rewind). „Jetzt senden“ (`now`) bricht den laufenden Turn ab und schiebt Tools
  in den Hintergrund → UI-Hinweis. `command_lifecycle` muss in den Contract (untypisiert!).

> **Nachtrag 16.10.2026 (WP-22):** Live bestätigt: `next` während eines Tools wird nach dem Tool
> übernommen; `now` schiebt das laufende Tool in den Hintergrund, die neue Nachricht wird beantwortet,
> nach der Task-Notification folgt automatisch ein weiterer Turn.

## Punkt 10 – `interrupt()` und `session_state_changed`

- **Während eines laufenden Tools** (`interrupt#25`–`#36`): `interrupt()` liefert `{still_queued:[]}`
  (`#31`), ~2,6 s später `tool_result` „User rejected tool use“ und User-Text
  `[Request interrupted by user for tool use]`, `result error_during_execution`, `is_error:true`,
  `terminal_reason:"aborted_tools"`, Lifecycle `cancelled`, dann `idle` (`#32`–`#36`). Folge-Turn
  funktioniert (`#51`).
- **Während eines Requests/Streams** (`interrupt-requesting#25`–`#29`, `#156`–`#162`): User-Text
  `[Request interrupted by user]`, `result error_during_execution`, `terminal_reason:"aborted_streaming"`.
  Ein `aborted:true` an Assistant-Messages wurde nicht beobachtet (Haiku war jeweils schon fertig).
- **Im Leerlauf:** `interrupt()` → `{still_queued:[]}`, keine Messages (`interrupt#173`).
- **Zustände:** `running` beim Annehmen der Eingabe (vor `init`), `requires_action` während einer offenen
  `canUseTool`-Entscheidung, `idle` am Ende. **In allen 12 Fixtures kommt `result` vor `idle`.** Mit
  Hintergrundarbeit kommen mehrere `result`s und erst danach ein `idle` (`subagent#87`, `#100`, `#102`;
  `queue-priority#108`, `#156`, `#158`).
- **Nebenbefund:** Die CLI blockiert `sleep N` (auch verkettet): „Blocked: standalone sleep 30 … use
  Monitor …“ (`interrupt-requesting#20`).
- **Konsequenz:** „Fertig“ nur aus `idle` (C.5 bestätigt). Interrupt-`result` ist `error_during_execution`
  mit `terminal_reason aborted_*` → Status `interrupted`/`idle`, kein Fehlerbanner. `requires_action`
  ist ein zusätzliches Signal für „wartet auf dich“.

> **Nachtrag 16.10.2026 (Quelle: WP-22, Befund WP22-08; ADR-087):** Nach jedem Stop/Interrupt enthält
> `result.errors` (CLI 2.1.300) einen internen Diagnose-Eintrag, z. B. `[ede_diagnostic]
> result_type=user last_content_type=n/a stop_reason=tool_use`; Parallax zeigt `[…diagnostic]`-Einträge
> nicht an. Live: `interrupt()` während `ping -n 30` → `idle` nach 228 ms, bei offener PowerShell-Karte
> → `idle` nach 252 ms (Karte weg, Tool abgebrochen).

## Punkt 11 – Subagent (Agent-Tool)

- **Ergebnis:** `Agent` startet per Default **im Hintergrund**: `background_tasks_changed` (`subagent#25`),
  `task_started {task_id, tool_use_id, is_backgrounded:true, spawn_depth:1, task_type:"local_agent",
  prompt}` (`#26`), `tool_result` „Async agent launched successfully …“ mit `tool_use_result
  {isAsync:true, status:"async_launched", agentId, resolvedModel, outputFile, …}` (`#28`).
  Subagent-Messages kommen als `assistant` mit `parent_tool_use_id` = Agent-`tool_use_id` (thinking +
  text, **ohne** Stream-Events; trotz `forwardSubagentText` = Default) (`#31`, `#32`). Ende:
  `task_updated status:completed` (`#33`), `task_notification status:completed, output_file, summary`
  (`#34`), `background_tasks_changed []` (`#35`). Der erste Haupt-`result` kommt, während der Agent
  noch „läuft“ (`#87`); die Notification startet automatisch einen zweiten Turn (`#90`–`#100`),
  `idle` erst danach (`#102`). `task_progress` erschien nicht (zu kurz).
  Verlauf: `listSubagents` / `getSubagentMessages` liefern die Subagent-Unterhaltung mit
  `parent_tool_use_id` (`history#87`, `#88`).
- **Konsequenz:** Agent-Karte aus `task_*` + `tool_use_result`; „fertig“ nur bei `idle` und leerem
  `background_tasks_changed`. Subagent-Text kann auch ohne `forwardSubagentText` erscheinen →
  immer per `parent_tool_use_id` einsortieren.

## Punkt 12 – Query-Methoden ohne API-Call

- `getContextUsage({detail:'summary'})` → `{categories:[{name, tokens, color, isDeferred?, kind}],
  totalTokens:26702, maxTokens:1000000, rawMaxTokens:1000000, percentage:3, gridRows, model, memoryFiles,
  mcpTools, agents, …}` + untypisiert `autocompactSource:"model-default"` (`auth-probe#22`), Antwort in
  < 200 ms ohne Request.
- `supportedCommands()` → 70 Einträge `{name, description, argumentHint, aliases?, builtin?}` (`#23`);
  `supportedModels()` → `default`, `opus`, `claude-fable-5-1[1m]`, `sonnet`, `haiku` … mit
  `supportsEffort`, `supportedEffortLevels`, `supportsAdaptiveThinking`, `supportsFastMode`,
  `supportsAutoMode`, untypisiert `supportsThinkingOff` (`#24`); `supportedAgents()` (`#25`).
- `setPermissionMode('default')`, `setModel('haiku')`, `applyFlagSettings({fastMode:false})` existieren
  und lösen mit `undefined` auf (`#29`–`#31`), ohne Messages (`#33`).
- **Konsequenz:** Context-Gauge wie in C.1. Bei 1M-Fenstern (Haiku 5.5) bleibt die Gauge lange niedrig.

> **Nachtrag 16.10.2026 (WP-22, Befunde WP22-12/-14):** `getContextUsage({detail:'summary'})` und
> `/context` lieferten dieselbe Summe (36,6 k von 1 M), aber andere Kategorien (System tools 13.8K
> vs. 7.9k, MCP tools (deferred) 33.6K vs. 25.6k, Messages 10.7K vs. 16.5k) – nur Beobachtung.
> `supportedModels()` beschreibt „Default (recommended)“ nach den Nutzer-Settings (hier „Opus 5.5“),
> auch wenn die Session per `ANTHROPIC_MODEL=haiku` auf Haiku läuft; das tatsächliche Modell kam aus
> `assistant.message.model` (`claude-haiku-5-5`).

## Punkt 13 – `rate_limit_event`, Stream-Deltas, Abgleich mit der finalen Message

- **`rate_limit_event`:** einmal pro Session beim ersten Request, `status:"allowed"`,
  `rateLimitType:"five_hour"`, `resetsAt`, `overageStatus:"rejected"`, `overageDisabledReason:
  "out_of_credits"`, `isUsingOverage:false`, untypisiert `unifiedWindows:{five_hour:{utilization,
  resetsAt}, seven_day:{…}}` (`auth-probe#9`).
- **Stream:** `message_start` (mit `message.id`, Usage), `content_block_start` (text/thinking/tool_use),
  `content_block_delta` mit `text_delta`, `thinking_delta`, `signature_delta`, **`input_json_delta`**
  (`partial_json`, z. B. `permissions#13`–`#23`), `content_block_stop`, `message_delta` (stop_reason,
  Usage), `message_stop`. Jedes Stream-Event trägt untypisiert **`api_message_id`** (778 von 778 Deltas);
  das erste trägt `user_message_uuid(s)`, `ttft_ms`, `thinking_display`.
- **Abgleich:** Pro fertigem Content-Block kommt eine eigene `assistant`-Message mit **derselben
  `message.id`** wie `message_start` (alle 72 gestreamten Messages hatten ein `message_start` mit gleicher ID;
  mehrere Assistant-Messages je ID z. B. `permissions#24`/`#35`), `stop_reason` dort `null`.
  Ohne Stream kommen nur Subagent-Messages und synthetische Local-Command-Antworten.

> **Nachtrag 19.11.2026 (fix/context-estimate):** Anthropic-kompatible Gateways für andere Modelle liefern die Usage
> im Stream oft unvollständig: `message_start` mit `input_tokens: 0` (Input erst am Ende bekannt) oder
> `message_delta` nur mit `output_tokens` (ältere Stream-Spezifikation). Die Schätzung während des Turns (C.1) zählte
> fehlende Felder als 0, die Anzeige fiel kurz auf ~0 % und sprang beim nächsten Event zurück. Seitdem gilt eine
> Usage ohne Input (Input + Cache-Felder fehlen oder ergeben 0) als unbekannt: `message_start` schätzt dann nicht,
> ein `message_delta` ohne Input nimmt den Input seines `message_start`. `<synthetic>`-Messages schätzen nie.
> Die Anthropic-Fixtures liefern in beiden Events volle Usage, die Snapshots bleiben gleich.
  `system/thinking_tokens` (geschätzte Thinking-Tokens) kommt sehr häufig (262 Frames).
- **Konsequenz:** Normalizer: Item-ID `messageId:blockIndex`, die Block-Message ersetzt den gestreamten
  Block (B bestätigt). `thinking_tokens` drosseln/ignorieren. Abo-Limit-Anzeige aus `unifiedWindows`.

## Punkt 14 – Resume

- **Ergebnis:** `resume:<id>` + `permissionMode:'default'` → CLI-Flag `--resume=<id>`, gleiche
  `session_id` in `init` (`resume#2`, `#7`, `#20`), Antwort `RESUMED` (`#12`), Fortsetzung im selben
  Transkript. `result.total_cost_usd` enthält die Kosten der ursprünglichen Session (0,00755 statt
  0,00212 USD, `#17`/`#20`). `promptSuggestions:true` lieferte innerhalb von 25 s **kein**
  `prompt_suggestion` (`#21`).
- **Konsequenz:** Resume wie geplant (gleicher `cwd`, gespeicherter Modus). Kosten nicht über Resumes
  summieren. Prompt-Suggestions nicht als verlässlich annehmen (nach Resume evtl. „erster Turn“).

> **Nachtrag 16.10.2026 (Quelle: WP-22, Befund WP22-10; ADR-087):** In der Abnahme begann
> `result.total_cost_usd` nach einem Resume **bei 0** (Unterhaltung `845aaf25…`: vor dem Neustart
> über 0,003 USD, im fortgesetzten Prozess 0,00053 USD) – anders als oben, bei derselben CLI 2.1.300; die
> Ursache des Unterschieds ist nicht geklärt. „Enthält die Kosten der ursprünglichen Session“ und
> „Kosten nicht über Resumes summieren“ sind damit nicht verlässlich. Parallax summiert die Kosten je
> Unterhaltung über die Query-Segmente (Nachprüfung 16.10.2026: 0,0080 + 0,0015 = 0,0095 USD über zwei
> Prozesse). Außerdem bestätigt: Resume nach Serverneustart mit derselben Session-ID; `claude --resume
> <id> -p … --output-format json` in der Konsole setzt eine Parallax-Session mit gleicher
> `session_id` fort – aus einer Claude-Code-Shell nur ohne `CLAUDECODE`/`CLAUDE_CODE_*` (die CLI
> schützt sich gegen verschachtelte Sessions).

## Punkt 15 – Verlauf: `getSessionMessages`/`listSessions`/`getSessionInfo`, `CLAUDE_CONFIG_DIR`, `dir`

- **Felder:** `SessionMessage` = `{type, uuid, session_id, message, parent_tool_use_id, parent_agent_id,
  timestamp, origin}` (+ vereinzelt `isQueuedCommand`, `isCompletedLocalCommand`) – **mit Timestamps**,
  **ohne `tool_use_result`** (Tool-Ergebnisse nur als `tool_result`-Content). Das Roh-JSONL enthält
  `toolUseResult` (z. B. 9 Einträge bei `permissions`) (`history#11`–`#19`). Subagent-Messages fehlen im
  Hauptverlauf, `getSubagentMessages` liefert sie mit `parent_tool_use_id` (`#87`, `#88`).
  `includeSystemMessages:true` änderte die Anzahl nicht.
- **`dir`:** Mit und ohne `dir` gleiche Ergebnisse; die **Laufwerksbuchstaben-Schreibweise in `dir` ist
  egal** (`C:`/`c:` jeweils gefunden, `history#4`/`#5`, `#43`/`#44`). Das CLI legt den Projektordner
  aber **mit der übergebenen Schreibweise** an: `c--Users-…-clear-rename` vs. `C--Users-…` (siehe Liste
  unten) – B („cwd exakt behalten“) bestätigt.
- **`CLAUDE_CONFIG_DIR`:** pro Aufruf aus `process.env` gelesen: Umsetzen auf einen leeren Ordner →
  0 Messages, `getSessionInfo` undefined; zurücksetzen → wieder 33 (`history#99`–`#101`). In einem
  `worker_threads`-Worker mit `env:{…, CLAUDE_CONFIG_DIR:<leer>}` → 0, mit geerbtem Env → 33
  (`#102`, `#103`).
- **Konsequenz:** A.3 bleibt (eigenes Transkript-Log, weil `tool_use_result` fehlt); der Verlaufs-Adapter
  kann Timestamps übernehmen. Mehrere Config-Dirs: je Profil ein Worker (bestätigt) – im Hauptprozess
  `process.env` nie umsetzen (Race mit parallelen Aufrufen).

## Punkt 16 – Prozesse, PID, Waisen, stderr

- **PID:** `spawnClaudeCodeProcess` existiert; der Wrapper bekommt `{command:<claude.exe>, args, cwd,
  env, signal}` und spawnt direkt die `.exe` (kein Node), PID sofort verfügbar (`permissions#2`).
  Alternativ liefert `initializationResult().pid` die PID (`auth-probe#26`).
- **Prozessbaum:** `claude.exe` → `conhost.exe` + 3× `cmd.exe` → `node.exe` (die User-MCP-Server
  github/primevue/chrome-devtools via `cmd /c npx …`) (`auth-probe#34`). Nach `close()` endet `claude.exe`
  nach **0,76–0,98 s**, nach Input-EOF nach **1,87 s**; **keine überlebenden Kinder** in allen 13
  Sessions (`process`-Event `after-close` mit `survivors:[]`, z. B. `auth-probe#37`, `permissions#335`;
  Exit-Zeiten in `spike-state`, Abschnitt „Verbrauch“ zählt die Sessions). Exit-Code 0, nach
  einem vorherigen Interrupt einmal 1 (`interrupt-requesting#165`).
- **stderr:** Laut `sdk.mjs` liest das SDK stderr nur in seinem eigenen Spawn; mit
  `spawnClaudeCodeProcess` wird der `stderr`-Callback nie aufgerufen. Der Recorder liest die Pipe selbst –
  in keiner Session kam stderr-Ausgabe (0 `stderr`-Events). Das SDK setzt `CLAUDE_CODE_ENTRYPOINT=sdk-ts`
  (falls nicht gesetzt) und entfernt `NODE_OPTIONS`.
- **Konsequenz:** C.8 bestätigt; Waisen traten im Normalbetrieb nicht auf, `taskkill /T /F` bleibt
  Fallback (harte Server-Abbrüche nicht getestet). WP-13: eigener Spawn-Wrapper **muss stderr
  konsumieren** (sonst blockiert die Pipe) und ins Log schreiben; `windowsHide:true` setzt das SDK im
  Default ebenfalls.

> **Nachtrag 16.10.2026 (Quelle: WP-22, Befunde WP22-05/-06/-07; ADR-081, ADR-083, ADR-084):**
> - **Harter Server-Abbruch** (`taskkill /PID <server> /F`, am 15. und 16.10.2026): `claude.exe`
>   beendete sich selbst (stdin zu) samt MCP-Servern; die von ihm gestarteten Tool-Prozesse
>   (`powershell.exe` → `PING.EXE`) liefen als **Waisen** weiter, bis der Befehl von selbst endete.
>   Prozessbaum vorher: `claude.exe` → `conhost.exe`, 3× `cmd.exe`/`node.exe` (MCP), `cmd.exe` →
>   `powershell.exe` → `PING.EXE`; ein Herzschlag-Schnappschuss zählte 21 Nachkommen. Parallax beendet
>   beim nächsten Start exakt verifizierte Prozesse des letzten Schnappschusses (ADR-081).
> - **Ende mit offener Entscheidung:** Eine Session, deren CLI auf eine `canUseTool`-Antwort wartet,
>   endete nach Input-EOF/`Query.close()` nicht innerhalb von 5 s (laut ADR-084 wartet die CLI auf die
>   Antwort, während das SDK das `canUseTool`-Signal vorher abbricht) → `taskkill`, Exit-Code 1. Mit
>   `interrupt()` vor `close()` endete sie nach ≈ 1,3 s.
> - **Umgebung der Tools** (Env-Probe): Im Tool-Prozess einer Session setzt die CLI selbst
>   `CLAUDECODE`, `AI_AGENT` (`claude-code_<version>_agent`), `CLAUDE_CODE_SESSION_ID` (eigene
>   Session), `CLAUDE_PID` (eigene PID), `CLAUDE_CODE_MESSAGING_SOCKET`/`_TOKEN`,
>   `CLAUDE_CODE_SESSION_ATTENDED` (`0`) und `CLAUDE_CODE_CHILD_SESSION`; vom SDK kommen
>   `CLAUDE_CODE_ENTRYPOINT=sdk-ts`, `CLAUDE_AGENT_SDK_VERSION` und
>   `CLAUDE_CODE_QUESTION_PREVIEW_FORMAT=markdown`. Diese Namen in einer Session sind also kein Leck
>   der aufrufenden Umgebung. Was `buildEnv` durchlässt, sehen auch die Tools (in der Abnahme
>   `PARALLAX_HOME` des Servers) – deshalb entfernt `buildEnv` jedes geerbte `PARALLAX_*` (ADR-083;
>   Nachprüfung: nur noch `PARALLAX`, `PARALLAX_ENTRY_ID`).

## Punkt 17 – Claude-Auflösung, `--version`, `auth status`

```
$ where claude
C:\Users\<USER>\.local\bin\claude.exe
$ dir %USERPROFILE%\.local\bin
claude.exe  claude.exe.old.1791966999163.6044  claude.exe.old.1792002982454.21564
$ npm prefix -g
C:\Users\<USER>\AppData\Roaming\npm      (kein claude*.cmd, kein node_modules\@anthropic-ai\claude-code)
$ claude --version
2.1.300 (Claude Code)
$ claude auth status            (Default = --json; Exit 0)
{ "loggedIn": true, "authMethod": "claude.ai", "apiProvider": "firstParty", "analyticsDisabled": false,
  "projectsDirectory": "C:\\Users\\<USER>\\.claude\\projects", "configDirectory": "C:\\Users\\<USER>\\.claude",
  "email": "<EMAIL>", "orgId": "<ORG_ID>", "orgName": "<ORG>", "subscriptionType": "max" }
$ claude auth status --text
Login method: Claude Max account
Organization: <ORG>
Email: <EMAIL>
```
- **Konsequenz:** `resolveClaude`: `.local\bin\claude.exe` bevorzugen, `claude.exe.old.*` ignorieren
  (C.7 bestätigt). `.cmd`-Shim-Auflösung ist auf diesem Rechner **nicht verifizierbar** (keine
  npm-Installation) → in WP-11 mit Test-Fixture/Fake-Verzeichnis prüfen. Preflight/„Profil testen“:
  `auth status --json` parsen (`loggedIn`, `authMethod`, `apiProvider`, `subscriptionType`); `email`/`org*`
  nicht loggen. WP-163 (ADR-324): beide nur als Fingerabdruck `auth.accountId` weitergeben.

---

## Beobachtete Message-Typen und Subtypen (alle Fixtures)

| type/subtype | Anzahl | typisiert in 0.3.296? |
|---|---|---|
| `stream_event/content_block_delta/input_json_delta` | 274 | ja |
| `system/thinking_tokens` | 262 | ja |
| `stream_event/content_block_delta/thinking_delta` | 248 | ja |
| `stream_event/content_block_delta/text_delta` | 242 | ja |
| `system/session_state_changed` (`running`, `requires_action`, `idle`) | 94 | ja |
| `command_lifecycle` (`queued`, `started`, `completed`, `cancelled`) | 90 | **nein** |
| `assistant` | 75 | ja |
| `stream_event/content_block_start` / `content_block_stop` | je 72 | ja |
| `system/status` (`requesting`, `null`+`permissionMode`) | 52 | ja |
| `stream_event/message_start` / `message_delta` / `message_stop` | je 49 | ja |
| `user` (tool_result, Interrupt-Texte, Replays mit `isReplay`) | 38 | ja |
| `system/init` | 31 | ja |
| `result/success` | 27 | ja |
| `stream_event/content_block_delta/signature_delta` | 14 | ja |
| `rate_limit_event` | 11 | ja (ohne `unifiedWindows`) |
| `result/error_during_execution` | 4 | ja |
| `system/background_tasks_changed` | 4 | ja |
| `system/session_title_changed` | 3 | **nein** |
| `system/task_started` / `task_updated` / `task_notification` | je 3 | ja |
| `conversation_reset` | 1 | ja |

Nicht beobachtet (in der Union, kein Szenario dafür): `compact_boundary`, `api_retry`, `tool_progress`,
`task_progress`, `prompt_suggestion`, `permission_denied`, `memory_recall`, `notification`,
`informational`, `local_command_output`, `hook_*`, `auth_status`, `tool_use_summary`, `files_persisted`,
`elicitation_complete` u. a. `system/commands_changed` kam zweimal im ersten (verlorenen) Permissions-Lauf
vor, in keinem erhaltenen Fixture. → FakeBackend/Normalizer behandeln unbekannte Typen tolerant.

> **Nachtrag 16.10.2026 (WP-22):** Hauptlauf und Live-Smoke gegen CLI 2.1.300 ohne einen einzigen
> Validierungs-Drop echter SDK-Daten im Server-Log (R3-05); im Live-Smoke `unknownCounts` `{}`.

## Abweichungen 0.3.296 / Laufzeit gegenüber den Plan-Annahmen

| Thema | Plan | Beobachtet (Beleg) | Konsequenz |
|---|---|---|---|
| `/clear` | `new_conversation_id` = neue Session-ID | dritte ID im `init` (`clear-rename#42`, `#65`) | ID aus nächstem `init` |
| Titel nach `/clear` | zurücksetzen | CLI übernimmt `customTitle` (`clear-rename#40`, `#70`) | nicht selbst zurücksetzen |
| „Immer erlauben“ | `updatedPermissions = suggestions` | enthält `setMode acceptEdits` + `localSettings` (`permissions#282`, `#285`) | filtern, Ziel wählbar |
| Regel verhindert Rückfrage | ja | nein bei `blockedPath` (`permissions#162`, `permissions-rules#197`, `#406`) | kein „nie wieder“ versprechen |
| `permissionMode` weggelassen | evtl. `auto` | `default` (`auth-probe#7`) | immer tatsächlichen Modus zeigen |
| Plan-Modus-Modell | Haiku | Sonnet 5.5 bis zur Freigabe (`plan-mode#35`–`#93`) | Modell je Message, Budget |
| Plan-Datei schreiben | Write sichtbar | Write ohne `canUseTool` (`plan-mode#35`) | keine Karte, nur Erkennung |
| `getSessionMessages` | ohne Timestamps | mit `timestamp` (`history#2`) | im Verlaufs-Adapter nutzen |
| Queue-Status | über Replays | `command_lifecycle` (`queue-priority#25`, `#30`) | Replays nicht nötig |
| `stderr`-Callback | ins Log | mit eigenem Spawn nie aufgerufen (sdk.mjs) | Wrapper liest stderr |
| `canUseTool`-Optionen | `decisionReason` | meist `decisionReasonType` (untypisiert), `requiresUserInteraction` | tolerant übernehmen |
| `sleep` in Bash | – | CLI blockiert `sleep N` (`interrupt-requesting#20`) | Tests nicht mit `sleep` |
| Token-Verbrauch | niedrig fünfstellig | ~27 k Tokens Kontext je Request | Budget/Erwartung anpassen |

Untypisierte Zusatzfelder (Auswahl): `init.{memory_paths, messaging_socket_path, powershell_path,
per_turn_effort_active, analytics_disabled}`, Stream-Events `api_message_id`, `thinking_display`,
`status.user_message_uuids`, `result.{subagent_stats, first_request_input_tokens, safety_stops,
request_sent_wall_ms}`, `rate_limit_info.unifiedWindows`, `canUseTool.options.{decisionReasonType,
requiresUserInteraction}`, `assistant.{local_command_run, local_command_source}`,
`tool_use_result.backgroundedToDeliverMessage`, `getContextUsage().autocompactSource`,
`ModelInfo.supportsThinkingOff`, `initializationResult().{pid, current_permission_mode, session_state}`.

> **Nachtrag 16.10.2026 (WP-22), weitere Abweichungen:** `permissionMode` weggelassen → in WP-22
> zuerst `default`, dann `auto` (Punkt 2); `getSessionInfo().customTitle` enthält auch den KI-Titel
> (Punkt 8); `total_cost_usd` nach Resume begann bei 0 (Punkt 14); `result.errors` enthält nach
> Interrupts `[ede_diagnostic] …` (Punkt 10); Tool-Prozesse überleben einen harten Server-Abbruch
> (Punkt 16).

## Fixture-Format (Version 1)

Datei `test/fixtures/sdk/<szenario>.jsonl`, UTF-8, LF, eine JSON-Zeile pro Datensatz. Validierung:
`parseFixture()` in `src/server/backend/fixture.ts` (zod, einzige Quelle; `scripts/record/format.ts`
re-exportiert es), Test `test/fixtures/sdk/fixtures.test.ts`.

**Zeile 1 – Header:**
```json
{"fixtureVersion":1,"scenario":"<szenario = Dateiname>","description":"…","sdkVersion":"0.3.296",
 "cliVersion":"2.1.300","recordedAt":"<ISO>","options":{"cwd":"<SCRATCH>\\work\\…","model":"haiku",
 "permissionMode":"default|plan|(omitted)","settingSources":[…],"systemPrompt":{…},"thinking":{…},
 "toolConfig":{…},"maxTurns":8,"resume":null,"extraArgs":null,"promptSuggestions":false,
 "canUseTool":"recorder policy","spawnClaudeCodeProcess":"…","env":{"set":{…},"removed":[…],
 "pathEntriesRemoved":0,"sessionExtra":{}}}}
```
**Ab Zeile 2 – Events:** `{"seq":<1…n lückenlos>,"tMs":<ms seit Szenariostart, nicht fallend>,
"kind":"<kind>","payload":{…}}`

| kind | payload | Bedeutung für FakeBackend (WP-13) |
|---|---|---|
| `message` | SDKMessage aus dem Iterator, **unverändert** (nur bereinigt) | in Reihenfolge ausgeben |
| `canUseTool` | `{toolName, input, options (ohne signal), signalAborted}` | `canUseTool` aufrufen, auf Entscheidung warten |
| `decision` | `{toolName, toolUseID, result: PermissionResult}` | die im Original gegebene Antwort (Referenz/Assertion) |
| `input` | gepushte `SDKUserMessage` inkl. `uuid`, `priority`, `origin` | vom Test-Treiber erwartete Eingabe |
| `control` | `{method, args, result \| error, ms}` (interrupt, setModel, setPermissionMode, applyFlagSettings) | Antwort auf Control-Aufruf |
| `call` | `{fn, args, result \| error, ms}` (getContextUsage, supportedModels, getSessionInfo, fs-Prüfungen …) | Antwort auf lesende Aufrufe |
| `stderr` | `{source:'pipe'\|'callback', data}` | ins Log |
| `error` | `{where, name, message}` | Iterator-/Szenario-Fehler |
| `abort` | `{source:'canUseTool.signal'\|'guard', …}` | abgebrochene Entscheidung / Guard |
| `mark` | `{label, …}` | Schrittmarke, ignorieren |
| `spawn` | `{pid, command, args, cwd}` | Prozessstart (PID-Erfassung) |
| `exit` | `{pid, code, signal, msSinceClose}` | Prozessende |
| `process` | `{phase:'before-close'\|'after-close'\|'cleanup', rootPid, processes\|survivors\|killed}` | Prozessbaum (nur Namen/PIDs) |

Regeln: unbekannte `kind`s ignorieren; ein `message` hat immer `payload.type`. Bereinigung ersetzt
`<HOME>`, `<SCRATCH>` (Scratch-Wurzel `%TEMP%\parallax-spike-<stamp>`, auch in Projektordner-Kodierung
`C--Users-…`), `<USER>`, `<HOST>`, `<EMAIL>`, `<ORG>`, `<ORG_ID>`, `<ACCOUNT_ID>`, `<TOKEN>`,
`<SIGNATURE>` (Thinking-Signaturen), `<REDACTED>`; Session-/Message-UUIDs bleiben. Gestreamte Blöcke
werden **als Ganzes** bereinigt und auf dieselbe Anzahl Deltas neu verteilt (ein Pfad kann über zwei
`input_json_delta`-Chunks verteilt sein) – die Konkatenation der Deltas entspricht immer dem bereinigten
Block. Pfadangaben in den Fixtures verlieren dadurch die Laufwerks-Schreibweise.

**Fixtures:** `auth-probe` (Text-Turn, Init, Calls), `permissions` (allow/always/deny/deny+interrupt,
accept-all), `permissions-rules` (Wiederholungsabfragen), `ask-user-question`, `plan-mode`
(Feedback-Runde + Freigabe), `clear-rename` (`/rename`, `/clear`), `queue-priority` (`next`/`now`,
Replays), `interrupt` (Tool-Interrupt, Leerlauf-Interrupt), `interrupt-requesting`
(Request-/Stream-Interrupt), `subagent`, `resume`, `history` (nur `call`s, kein Live-Lauf).

## Recorder

- `pnpm record --list` · `pnpm record --stats` · `pnpm record --resanitize [szenario…]` (Fixtures aus
  `.recordings/<stamp>/<szenario>.raw.jsonl` neu bereinigen, ohne Session) ·
  `PARALLAX_LIVE=1 pnpm record <szenario…|all>`.
- Guards: ohne `PARALLAX_LIVE=1` kein Live-Lauf; `claude auth status` muss `claude.ai`/`firstParty`
  melden; jedes Szenario nach `auth-probe` setzt einen erfolgreichen Auth-Probe voraus; Abbruch bei
  `apiKeySource ≠ none`, `assistant.error` aus der Auth-Gruppe, `credits_required`, `rejected`,
  `startup_failure_reason` (setzt `blocked` in `.recordings/spike-state.json`, nur `--unblock` hebt es
  auf) und bei > 2 USD geschätztem Gesamtverbrauch.
- Env: spike-lokales `buildSpikeEnv()` (`scripts/record/env.ts`, Regeln aus C.2 plus Entfernen von
  `ANTHROPIC_API_KEY`/`_AUTH_TOKEN`/`_BASE_URL` und `PARALLAX_LIVE`). Optionen wie im Plan:
  `settingSources ['user','project','local']`, Preset-Systemprompt, `includePartialMessages`,
  `thinking {adaptive, summarized}`, `toolConfig.askUserQuestion.previewFormat 'markdown'` (alle in
  0.3.296 vorhanden), Modell `haiku`, User-Messages mit `origin:{kind:'human'}`.
- Rohdaten in `.recordings/` (git-ignoriert) enthalten persönliche Daten – nie committen.

## Verbrauch

13 Live-Sessions (inkl. einer verlorenen Rohaufzeichnung, siehe WP-01.md), 39 `result`s,
82 `num_turns` (Hauptschleife), **66 API-Antworten** (eindeutige `message.id`, inkl. Subagent).
Nicht sichtbar: Hilfs-Requests der CLI (KI-Titel, Klassifizierer).

| Modell | Input | Output | Cache-Read | Cache-Write | USD (Schätzung) |
|---|---|---|---|---|---|
| claude-haiku-5-5 | 14 776 | 7 689 | 1 691 454 | 278 806 | 0,0763 |
| claude-sonnet-5-5 (Plan-Modus) | 6 | 540 | 63 908 | 33 682 | 0,1465 |
| **Summe** | **14 782** | **8 229** | **1 755 362** | **312 488** | **0,2228** |

Quelle: `result.modelUsage` (kumulativ je Query; `/clear` setzt zurück → Segmente summiert; Resume
abzüglich der übernommenen Vorkosten). `rate_limit_event.unifiedWindows.five_hour.utilization` stieg
während des Spikes von 0 auf 0,01, `seven_day` blieb bei 0,35 (`auth-probe#9`, `resume#16`).

## Vom Spike erzeugte Dateien außerhalb des Repos (nicht gelöscht)

Transkript-Ordner unter `C:\Users\<USER>\.claude\projects\`:
```
C--Users-<USER>-AppData-Local-Temp-parallax-spike-20261015-005104-work-auth-probe        (1 Transkript, auch resume)
C--Users-<USER>-AppData-Local-Temp-parallax-spike-20261015-005949-work-permissions       (1, erster Lauf)
C--Users-<USER>-AppData-Local-Temp-parallax-spike-20261015-010553-work-permissions       (1)
C--Users-<USER>-AppData-Local-Temp-parallax-spike-20261015-010735-work-ask-user-question (1)
C--Users-<USER>-AppData-Local-Temp-parallax-spike-20261015-010825-work-plan-mode         (1)
c--Users-<USER>-AppData-Local-Temp-parallax-spike-20261015-011013-work-clear-rename      (2: vor/nach /clear)
C--Users-<USER>-AppData-Local-Temp-parallax-spike-20261015-011132-work-queue-priority    (1)
C--Users-<USER>-AppData-Local-Temp-parallax-spike-20261015-011409-work-permissions-rules (1)
C--Users-<USER>-AppData-Local-Temp-parallax-spike-20261015-011548-work-interrupt         (1, = interrupt-requesting)
C--Users-<USER>-AppData-Local-Temp-parallax-spike-20261015-011820-work-interrupt         (1, verworfen)
C--Users-<USER>-AppData-Local-Temp-parallax-spike-20261015-011952-work-interrupt         (1)
C--Users-<USER>-AppData-Local-Temp-parallax-spike-20261015-012048-work-subagent          (1)
```
Außerdem: Plan-Datei `C:\Users\<USER>\.claude\plans\plan-how-to-create-velvet-quail.md`; Scratch-Ordner
`%TEMP%\parallax-spike-20261015-*` (14, inkl. `.claude\settings.local.json` aus den Regel-Tests);
Task-Ausgaben unter `%TEMP%\claude\C--Users-<USER>-…-parallax-spike-…` (5 Ordner). Der Eintrag in
`~/.claude.json` (Projektliste) wurde von der CLI ergänzt.

## Nicht verifiziert / offen

- `.cmd`-Shim-Auflösung (keine npm-Installation vorhanden) → WP-11.
- `conversation_reset` mit `trigger:'plan_mode_exit'` per SDK (kein Request vorhanden; Fallback C.4).
- Waisen nach **hartem** Server-Abbruch (nur `close()`/EOF getestet).
- `aborted:true` an Assistant-Messages, `task_progress`, `api_retry`, `compact_boundary`,
  `prompt_suggestion`, `permission_denied` (Auto-Modus) – nicht ausgelöst (`permission_denied` live gesehen am
  12.12.2026, Nachtrag unten).
- Verhalten mit Auto-Modus als CLI-Default (auf diesem Konto nicht aktiv).

> **Nachtrag 16.10.2026 (WP-22):** „Waisen nach hartem Server-Abbruch“ ist live geprüft (Punkt 16);
> der Auto-Modus wurde während der Abnahme zum CLI-Default dieses Kontos (Punkt 2).

> **Nachtrag 18.10.2026 (WP-41):** CLI 2.1.300, SDK 0.3.296, Haiku, Abo-Login (Details `docs/wp/WP-41.md`).
> - `prompt_suggestion`: mit `promptSuggestions` an (ADR-117, frischer Prozess) kam in zwei Turns keine
>   Vorschlags-Message, auch keine unbekannten Typen im Log – weiter „nicht ausgelöst“ (WP41-03).
> - `compact_boundary` ist live ausgelöst: `/compact` mit 35 526 → 3 465 Token (A8).
> - `--version` und `auth status` mit einem leeren `CLAUDE_CONFIG_DIR` legen dort `.claude.json` und
>   `backups\` an – „Profil testen“ ist also nicht rein lesend (WP41-06).
> - `claude --resume <id>` in einer externen Konsole: die Konsolen-Turns kommen über `getSessionMessages`
>   mit Zeitstempeln zurück, ohne Dubletten (A6, A20). `/clear` liefert die neue Session-ID im nächsten
>   `init` (bestätigt F.7).
> - Abo-Limits (5 h/Woche) stimmen mit `/usage` überein (A12).

## Nachtrag 11.11.2026 (SDK-0.3.322)

SDK 0.3.296 → **0.3.322**, CLI 2.1.322, Haiku, Abo-Login (`apiKeySource: none`). Details, Kosten und
Rückbau: `docs/wp/SDK-0.3.322.md` §5. Alle Fixtures außer `interrupt-requesting` sind neu aufgezeichnet
(`record all`, 10 Sessions); die Belege `szenario#seq` in den Punkten 1–17 meinen die alte Aufnahme.

- **Keine Contract- oder Normalizer-Lücke:** `unknownCounts` ist in allen Snapshots und im Live-Smoke
  `{}`, `ignoredCounts` unverändert, 0 Validierungs-Drops. Es gibt keine neuen Message-Typen in den
  Fixtures. Die tolerant gelesenen Felder (`command_lifecycle`, `system/session_title_changed`,
  `autocompactSource`, `initializationResult().pid`) sind in 0.3.322 weiter untypisiert.
- **`message_start.usage`** trägt bei kurzen Antworten schon die finalen `output_tokens`. Das
  `message_delta` danach hat dann dasselbe Total und erzeugt kein zweites `context_estimate`
  (Dedup, gewollt).
- **`/clear`** sendet nach `conversation_reset` zusätzlich `system/background_tasks_changed` mit
  `tasks: []` (`clear-rename#40`).
- **Lange Vordergrund-Bash** meldet `task_started`/`task_notification` (`local_bash`,
  `is_backgrounded:false`, beim Interrupt `status: stopped`) wie schon in `queue-priority`
  (`interrupt#31`, `#34`).
- **Stream-Interrupt** ist jetzt in `interrupt` enthalten (`#182`–`#189`). Ergebnis:
  `error_during_execution` mit `terminal_reason: aborted_streaming`, Text-Item `aborted`,
  `system/interrupted`.
- **Punkt 3 bestätigt** (`permissions-rules`): Beide „immer erlauben“-Varianten verhindern die
  Wiederholungsfrage nicht (`Bash:denied=2`). Haiku weicht diesmal nicht auf PowerShell aus.
- **Punkt 5 bestätigt:** Der Plan-Modus mit Haiku plant auf `claude-sonnet-5-5` (0,1463 von 0,1951 USD
  der Aufnahme).
- **`init`** hat neu `original_cwd`, `additional_directories`, `ultrathink_available`,
  `ultrathink_typed_raises` und `user_message_uuids`. Neue Capabilities: `interrupt_requeue_taken_v1`,
  `ask_user_question_unanswered_v1`, `lifecycle_wakeup_source_v1`, `mcp_call_result_not_for_model_v1`
  und `mcp_call_check_permissions_v1`.
- **`getContextUsage()`**: Die Kategorien haben eine stabile `id` (`system_prompt`, `system_tools`,
  `mcp_tools`, `memory_files`, `skills`, `messages` …). Neu sind außerdem `mcpInstructions` je Server
  und die Plugin-Herkunft bei Skills und Agents.
- **`supportedModels()`**: 14 statt 5 Einträge (Aliase `default`, `opus`, `fable`, `sonnet`, `haiku`
  plus volle Modell-IDs; `claude-fable-5-1` ohne `[1m]`). Das FakeBackend (`FAKE_MODELS`) zeigt weiter
  den alten Stand.
- **Neu in den Typen, live nicht ausgelöst:** `system/session_writes_lost` (`ENOSPC`/`EDQUOT`),
  `result.credential_expires_at`, die Startgründe `config_file_invalid`, `initialize_not_first` und
  `sandbox_required_unavailable` (Parallax: Fallback `CLAUDE_STARTUP_FAILED`) sowie
  `pending_elicitation_requests`. Weitere neue Fähigkeiten: SDK-0.3.322.md §5.8.
- **Recorder:** `PARALLAX_RECORD_BUDGET_USD` senkt den 2-USD-Guard für einen Lauf (Wert in (0, 2]).

| Verbrauch 11.11.2026 | Sessions | `result`s | API-Antworten | USD |
|---|---|---|---|---|
| Aufnahme, `claude-haiku-5-5` | 10 | 28 | 47 | 0,0487 |
| Aufnahme, `claude-sonnet-5-5` (Plan-Modus) | – | – | – | 0,1463 |
| Live-Smoke `e2e/live` (6/6) | 1 | – | – | 0,0054 |
| **Summe** | **11** | | | **0,2005** |

## Nachtrag 12.11.2026 (WP-61, live)

CLI 2.1.322, SDK 0.3.322, Haiku, Abo-Login (`apiKeySource: none`). Belege und Kosten:
`docs/wp/WP-61.md` §2 (Befunde WP61-01…07).

- **`@` im SDK-Prompt:** Die CLI expandiert `@pfad` auch in Prompts, die per SDK (stream-json) ohne
  `client_composed` kommen. Ein Plantext mit `@README.md` erzeugt ein Datei-Attachment samt Read
  (WP61-01). Regel der CLI 2.1.322 (aus dem Binary): ohne Anführungszeichen ein Token aus `[^\s]+`,
  dessen `@` am Tokenanfang oder direkt nach 。、？！ steht; mit Anführungszeichen
  `(^|[\s。、？！])@"([^"]+)"`. U+200B ist kein `\s` – ein vorangestelltes U+200B verhindert die
  Expansion (Fix CR3-S, ADR-155).
- **Aufgabenliste:** `todoFeatureEnabled` (Flag-Settings, nach dem Start angewendet) bewirkt nichts.
  Weder `TodoWrite` noch `TaskCreate` stehen in `init.tools` oder unter den deferred Tools (WP61-02).
- **Plan-Modus:** läuft trotz `ANTHROPIC_MODEL=haiku` auf `claude-sonnet-5-5` (Punkt 5). Wird der
  Prozess nach der Plan-Freigabe geschlossen (frischer Kontext), kommt kein `result` und damit kein
  `total_cost_usd` für die Planung (WP61-03). Seit CR3-S wartet die Engine nach `deny + interrupt` bis zu
  3 s auf das `result`; live noch nicht bestätigt.
- **`credential_expires_at`** kam live in keinem `result` an, das Parallax geloggt hätte; Parallax
  schreibt das Feld nirgends hin (WP61-04).
- **Bash-Tool:** Ein alleinstehendes `sleep N` wird blockiert (Hinweis der CLI: auf eine Bedingung
  warten oder `run_in_background`). Für Hintergrund-Tests `ping -n N 127.0.0.1` verwenden.
- **Task-Ereignisse:** `task_progress.description` ist die aktuelle Tätigkeit („Running
  <Tool-Beschreibung>“), nicht der Task-Name (WP61-07). Die Vordergrund-Shell eines Subagenten
  erscheint als `local_bash` mit `isBackgrounded:false`; `background_tasks_changed` zählt nur den
  Agenten (WP61-06).
- **Vordergrund-Befehle des Haupt-Agenten (WP-154, gespeichertes Transkript vom 06.12.2026):** Jeder Bash- und
  PowerShell-Aufruf eines Turns kommt als Task: `task_started` (`local_bash`, `is_backgrounded:false`), am Ende Status
  `completed` oder bei einem Exit-Code ungleich 0 `failed`. Es gibt keine Ausgabedatei und keinen Exit-Code; die
  Zusammenfassung ist die Beschreibung. Parallax zeigt solche Shells nicht als Tasks (ADR-305).
- **Ausgabe-Dateien:** Das Agent-Tool-Ergebnis nennt `output_file:
  %TEMP%\claude\<hash>\<sessionId>\tasks\<agentId>.output`. Gestoppte Hintergrund-Shells bekommen
  `task_notification` mit `output_file …\tasks\<id>.output` (im Stream erst `killed`, dann
  `stopped`). Im Verlauf steht die Meldung als `queue-operation` `<task-notification>`.
- **Nur Hintergrund-Agent, kein Turn:** Die CLI meldet weiter Arbeit. Neue Prompts (`next` wie
  `now`) werden sofort als neuer Turn beantwortet; `interrupt` ohne laufenden Turn bewirkt nichts
  (WP-61 §2.3).
- **Account-Limits (Abo max):** nur `seven_day` gemeldet, kein 5h-Fenster.
- **Haiku 5.5:** 1 M Context (`maxTokens` 1 000 000). Prüfungen mit hohem Context-Anteil sind live
  teuer (B28 übersprungen).

| Verbrauch 12.11.2026 | Sessions | USD |
|---|---|---|
| Live-Läufe B2–B29, `claude-haiku-5-5` (25 Turns) | 5 | 0,0475 |
| Planung B2/B3, `claude-sonnet-5-5` (ohne `result`, aus dem CLI-JSONL geschätzt) | – | ≈ 0,12 |
| Live-Smoke `e2e/live` (6/6) | 1 | 0,0055 |
| **Summe** | **6** | **≈ 0,17** |

## Nachtrag 02.12.2026 (SDK-0.3.327)

SDK 0.3.322 → **0.3.327**, CLI 2.1.333, Haiku, Abo-Login (`apiKeySource: none`). Details, Kosten und Rückbau:
`docs/wp/SDK-0.3.327.md` §2. Alle Fixtures außer `interrupt-requesting` sind neu aufgezeichnet (`record all`,
10 Sessions); Belege `szenario#seq` aus dem Nachtrag 11.11.2026 meinen die Aufnahme mit 2.1.322.

- **Keine Contract- oder Normalizer-Lücke:** `unknownCounts` ist in allen Snapshots und im Live-Smoke `{}`,
  `ignoredCounts` unverändert, 0 Validierungs-Drops, keine neuen Message-Typen. Die tolerant gelesenen Felder und die
  internen `Query`-Methoden sind in 0.3.327 weiter untypisiert bzw. vorhanden.
- **KI-Titel live:** Die CLI sendet ihren KI-Titel jetzt ohne `/rename` als `system/session_title_changed`, der erste
  gleich zu Beginn des ersten Turns vor `system/init` (`auth-probe#8`, `permissions#9`; ein zweiter in `permissions#239`). Im Transkript stehen dazu
  `custom-title`- und `agent-name`-Einträge; `getSessionInfo().summary`/`customTitle` liefern diesen Titel. Die Titel
  tragen meist den Ordnernamen als Präfix (`permissions: …`) und folgen nicht der Sprache des Prompts. Die
  Startargumente sind unverändert, die Änderung kommt aus der CLI. Parallax übernimmt sie als `titleSource: ai`
  (R0-05e), solange kein eigener Titel gesetzt ist, und lässt den Ordnernamen vorne weg (fix/ki-titel-praefix).
- **`init`** hat neu `sandbox_enabled`, `served_by_anthropic` und `written_at`, `initializationResult()` neu
  `hooks_when_unanswered_kept` und `sandbox_enabled`. Neue Capabilities: `mcp_call_soft_error_result_v1`,
  `voice_call_talk_line_v1`, `withdrawn_files_note_v2`, `withdrawn_tools_v1`, `ui_pane_widget_v1`,
  `reload_plugins_refuse_if_busy_v1`, `get_usage_detached_v1`, `silent_resend_files_v1`. Neues Werkzeug
  `McpTaskCheck`. `TodoWrite`/`TaskCreate` fehlen weiter (ADR-156).
- **Unverändert:** `supportedModels()` (14 Einträge), Context-Kategorien, `PermissionUpdate` und die Vorschläge von
  `canUseTool` (Punkt 3 bestätigt: `permissions-rules` fragt beide Wiederholungen wieder).
- **Punkt 5 bestätigt:** Der Plan-Modus mit Haiku plant auf `claude-sonnet-5-5` (0,1496 von 0,1992 USD der
  Aufnahme).
- **Neu in den Typen, live nicht ausgelöst:** Startgründe `managed_settings_not_delivered` und
  `initialize_fields_not_delivered` (Parallax: Fallback `CLAUDE_STARTUP_FAILED`), `result.invalid_config_file`,
  Option `mcpServersDelivery` (Parallax setzt keine `mcpServers`, daher keine `DeprecationWarning`),
  `archiveSession`/`unarchiveSession`, `matchDeniedModels`, `reloadPlugins({ refuseIfBusy })`. Weitere: SDK-0.3.327.md
  §2.7.

| Verbrauch 02.12.2026 | Sessions | `result`s | USD |
|---|---|---|---|
| Aufnahme, `claude-haiku-5-5` | 10 | 28 | 0,0496 |
| Aufnahme, `claude-sonnet-5-5` (Plan-Modus) | – | – | 0,1496 |
| Live-Smoke `e2e/live` (6/6) | 1 | – | 0,0094 |
| **Summe** | **11** | | **0,2086** |

## Nachtrag 03.12.2026 (WP-130/131, live)

CLI 2.1.333, SDK 0.3.327, Haiku, Abo-Login, `e2e/live/worktree-findings.spec.ts` (grün, 0,0063 USD).

- **`EnterWorktree`/`ExitWorktree` sind aufgeschobene Werkzeuge:** Haiku lädt sie mit `ToolSearch`
  (`select:EnterWorktree`, Ergebnis `{matches, query, total_deferred_tools: 25}`) und ruft sie danach auf. In der
  kompakten Ansicht ergeben `ToolSearch` und das Werkzeug zwei Schritte, also eine Schrittgruppe.
- **`EnterWorktree {name}`** legt `<cwd>\.claude\worktrees\<name>` auf dem Branch `worktree-<name>` an. Strukturiertes
  Ergebnis `{worktreePath, worktreeBranch, message}`, der Text nennt Pfad und Branch in typografischen Anführungszeichen.
- **`system/init.cwd` folgt:** Der nächste Zug meldet den Worktree als `cwd`; nach `ExitWorktree` wieder den
  Startordner. ADR-275 ist damit bestätigt.
- **`ExitWorktree {action: 'remove'}`:** strukturiert `{action, originalCwd, worktreePath, worktreeBranch,
  discardedFiles, discardedCommits, restoredCwd, originalCwdMissing, message}`. Unter Windows wurde der Ordner gelöscht,
  während Parallax `HEAD` beobachtete (die Wache lässt während des Aufrufs los).
- **`ReportFindings {level?, findings[]}`:** Ergebnis-Text `1 finding reported.`, strukturiert `{count, level,
  findings}` (die Eingabe wiederholt). Auch dieses Werkzeug ist aufgeschoben. Die Beschreibung verlangt, die Befunde
  nicht zusätzlich als Text zu schreiben – ohne eigene Karte (ADR-276) wären sie nur im eingeklappten Schritt.

## Nachtrag 07.12.2026 (SDK-0.3.335)

SDK 0.3.327 → **0.3.335**, CLI 2.1.337, Haiku, Abo-Login (`apiKeySource: none`). Details, Kosten und Rückbau:
`docs/wp/SDK-0.3.335.md` §2. Alle Fixtures außer `interrupt-requesting` sind neu aufgezeichnet (`record all`,
10 Sessions); Belege `szenario#seq` aus den Nachträgen 11.11. und 02.12.2026 meinen die älteren Aufnahmen.

- **Keine Normalizer-Lücke:** `unknownCounts` ist in allen Live-, Verlaufs- und Context-Snapshots und im Live-Smoke `{}`,
  `ignoredCounts` unverändert (`queue-priority` `user/replay` 4), 0 Validierungs-Drops, keine neuen Message-Typen.
  Die tolerant gelesenen Felder und die internen `Query`-Methoden sind in 0.3.335 weiter untypisiert bzw. vorhanden.
- **`setPermissionMode()` antwortet jetzt** mit `{ mode }` (dem Modus, der danach gilt; `auth-probe`: `{mode:
  'default'}`), typisiert als `SDKControlSetPermissionModeResponse | undefined`. Die einzige nötige Code-Anpassung:
  `SdkQueryHandle.setPermissionMode` liefert `Promise<unknown>`, der Port bleibt `void`; weicht der gemeldete Modus vom
  gewünschten ab, schreibt das SdkBackend eine Warnung ins Protokoll.
- **Context-Fenster per Experiment:** `getContextUsage()` meldet für Haiku (1M) `rawMaxTokens`/`maxTokens` 400 000,
  `autocompactSource: 'experiment'`, neu `autoWindow: 400000` und `toolSearch {enabled, mode, reason}`;
  `autoCompactThreshold` 367 000. Ohne eigene Einstellung senkt die CLI also das Autocompact-Fenster (wie bei
  `autoCompactWindow`, CLI 2.1.333). `modelUsage[model].contextWindow` bleibt 1 000 000; Parallax zeigt weiter das
  Modell-Fenster und die Schwelle aus der Messung (WP-63).
- **`supportedModels()`:** 14 Zeilen wie bisher, die Zeilen nach den ersten fünf tragen neu `overflow: true`
  (vermutlich die Zeilen, die der Modell-Picker der CLI erst weiter unten zeigt). Parallax liest das Feld nicht. `supportedCommands()`-Einträge haben teils neu
  `descriptionEnding` und `menuDescription`.
- **`command_lifecycle`** `cancelled` trägt nach einem Interrupt neu `idle: true` (Capability `lifecycle_idle_v1`; drei
  Fälle in `interrupt` und `permissions`). `system/task_notification` hat bei Shell-Tasks neu `duration_ms`. Im Verlauf
  (`getSessionMessages`) tragen Messages, die die Plan-Datei schreiben, neu `names_plan_file`.
- **`init`:** gleiche Schlüssel und Werkzeuge; Capabilities neu `file_attachments_keep_existing_v1`,
  `lifecycle_idle_v1`, `comment_images_v1`, entfallen `silent_resend_files_v1`. `TodoWrite`/`TaskCreate` fehlen weiter
  (ADR-156). `initializationResult()` und die Context-Kategorien sind unverändert.
- **KI-Titel live** wie in 2.1.333: ein `system/session_title_changed` gleich zu Beginn des ersten Turns, meist mit
  Ordner-Präfix und deutsch.
- **Punkt 5 bestätigt:** Der Plan-Modus mit Haiku plant auf `claude-sonnet-5-5` (0,1514 von 0,2025 USD der Aufnahme).
- **Neu in den Typen, live nicht ausgelöst:** Startgründe `sideload_flags_disabled`, `resume_target_not_found`,
  `consumer_terms_review_in_terminal`, `consumer_terms_accept_on_web` (Parallax: Fallback `CLAUDE_STARTUP_FAILED`),
  Hook-Ereignisse `Interrupt` und `PreSkillShellCommand`, `tool_progress.description`. `mcpServersDelivery` hat jetzt den
  Default `'initialize'`; das gilt nur bei eigenen `mcpServers` – Parallax setzt keine, daher keine Wirkung. Weitere:
  SDK-0.3.335.md §2.7.

| Verbrauch 07.12.2026 | Sessions | `result`s | USD |
|---|---|---|---|
| Aufnahme, `claude-haiku-5-5` | 10 | 28 | 0,0512 |
| Aufnahme, `claude-sonnet-5-5` (Plan-Modus) | – | – | 0,1514 |
| Live-Smoke `live.spec.ts` (6/6) | 1 | – | 0,0096 |
| Live-Smoke `worktree-findings.spec.ts` (1/1) | 1 | – | 0,0063 |
| **Summe** | **12** | | **0,2184** |

## Nachtrag 12.12.2026 (fix/ablehnung-im-agenten, live in einer Arbeits-Session)

- `system/permission_denied` kommt live, wenn der Auto-Modus-Klassifizierer einen Aufruf ablehnt (CLI 2.1.337,
  `decision_reason_type: 'classifier'`). Der Frame trägt `tool_name`, `tool_use_id`, `agent_id` (nur im Subagenten),
  `decision_reason_type`, `decision_reason_code`, `decision_reason` (Klartext-Grund der entscheidenden Stelle) und
  `message` (der Text an das Modell), aber kein `parent_tool_use_id`.
- Bei einem **Hintergrund**-Agenten kommt der Frame nach dem `result` des Turns, der den Agenten gestartet hat. Der
  abgelehnte `tool_use` (mit `parent_tool_use_id`) kommt immer davor.
- Folge: Der Normalizer hängt das Item an den Parent des abgelehnten Aufrufs, nicht an die oberste Ebene (ADR-318).
- Claude Codes eigenes Transkript hält am Fehler-`tool_result` zusätzlich `toolDenialKind: 'automode-blocked'` und
  `permissionDecision {reasonType, classifierCategory}`. Diese Felder kommen nicht über das SDK.

## Nachtrag 13.12.2026 (SDK-0.3.341)

SDK 0.3.335 → **0.3.341**, CLI 2.1.346, Haiku, Abo-Login (`apiKeySource: none`). Details, Kosten und Rückbau:
`docs/wp/SDK-0.3.341.md` §2. Alle Fixtures außer `interrupt-requesting` sind neu aufgezeichnet (`record all`,
10 Sessions); Belege `szenario#seq` aus früheren Nachträgen meinen die älteren Aufnahmen.

- **Keine Normalizer-Lücke:** `unknownCounts` ist in allen Live-, Verlaufs- und Context-Snapshots und im Live-Smoke `{}`,
  `ignoredCounts` unverändert (`queue-priority` `user/replay` 4), 0 Validierungs-Drops, keine neuen Message-Typen.
  Die tolerant gelesenen Felder und die internen `Query`-Methoden sind in 0.3.341 weiter untypisiert bzw. vorhanden.
- **`askWhenAutoModeCannotCheck`** (neu, Parallax setzt es für Sessions): Kann die Sicherheitsprüfung des Auto-Modus
  einen Aufruf nicht beurteilen (Gateway ohne Prüfung, Ausfall), kommt er mit `autoModeUnchecked: true` an
  `canUseTool`, statt den Lauf mit `is_error` zu beenden (so seit 0.3.337). Ein Erlauben gilt nur für diesen Aufruf;
  Regel-Updates dazu verwirft die CLI. Mit Abo-Login prüft der Auto-Modus normal: Aufnahme und Smoke zeigen den Fall nicht.
  `result.permission_denials[]` trägt dafür `auto_mode_unchecked` (`no_check_in_session` | `no_verdict`).
- **Neue Felder, Parallax liest sie nicht:** `rate_limit_event.rate_limit_info.fastWeeklyPace {utilization, resetsAt}`,
  `user.tool_result_meta[].call_ended` (auch im Verlauf), `system/task_started.accepts_messages` und
  `background_tasks_changed.tasks[].accepts_messages`, `system/task_notification.report_message_uuids`;
  `initializationResult()` neu `work_in_flight {busy, background_tasks, session_crons}`, `host_worded_asks`,
  `host_worded_ask_rules`, `stored_login_organization_uuid` (bereinigt als `<ACCOUNT_ID>`).
- **`task_notification`** (0.3.337) trägt bei `reason: 'unfinished_at_resume'` ein `task_type` (`local_agent` |
  `local_workflow`); der Normalizer übernimmt es, wenn die Task sonst keinen Typ hat. Live nicht ausgelöst.
- **Transkripte der CLI** enthalten `api-request-route`-Einträge (3–6 je Session, schon mit 2.1.337); `getSessionMessages`
  liefert sie nie, der Verlaufs-Parser überginge sie ohnehin. Einträge `ai-title` schreibt 2.1.346 nicht mehr ins
  Transkript; `system/session_title_changed` kommt live unverändert.
- **`supportedModels()`:** 14 Zeilen wie bisher; die Zeilen mit voller Modell-ID tragen jetzt dieselben Beschreibungen wie
  die Alias-Zeilen (`For complex work and everyday tasks`, `For your toughest challenges`, `Most efficient for simpler
  tasks`).
- **`init`:** gleiche Schlüssel und 41 Werkzeuge; Capabilities neu `rewind_replaces_restart_v1`,
  `draft_activity_no_model_request_v1`. `TodoWrite`/`TaskCreate` fehlen weiter (ADR-156). `getContextUsage()` wie in
  2.1.337 (Haiku: Fenster 400 000 per Experiment). `plugin_errors` kam nicht vor (keine Plugin-Fehler).
- **`aborted: true`** an einer Assistant-Nachricht (seit 0.3.339 auch nach einem Verbindungsabbruch) erscheint in
  `interrupt` wie bisher nach dem Stopp beim Streamen; der Text bleibt als abgebrochener Text stehen.
- **Punkt 5 bestätigt:** Der Plan-Modus mit Haiku plant auf `claude-sonnet-5-5` (0,1518 von 0,2019 USD der Aufnahme).
- **Neu in den Typen, live nicht ausgelöst:** Startgrund `org_signin_ended` (Parallax: Fallback
  `CLAUDE_STARTUP_FAILED`), `PermissionDecisionClassification` `config`, `rename_session.source` `model`,
  Sandbox `credentials.preset`, Settings `customHeadersHelper` und `lockedEffortLevel`. Weitere: SDK-0.3.341.md §2.7.

| Verbrauch 13.12.2026 | Sessions | `result`s | USD |
|---|---|---|---|
| Aufnahme, `claude-haiku-5-5` | 10 | 28 | 0,0501 |
| Aufnahme, `claude-sonnet-5-5` (Plan-Modus) | – | – | 0,1518 |
| Live-Smoke `live.spec.ts` (6/6) | 1 | – | 0,0093 |
| Live-Smoke `worktree-findings.spec.ts` (1/1) | 1 | – | 0,0068 |
| **Summe** | **12** | | **0,2180** |

## Nachtrag 26.12.2026 (SDK-0.3.355)

SDK 0.3.341 → **0.3.355**, CLI 2.1.358, Haiku, Abo-Login. Kein neuer Message-Typ, `unknownCounts` leer; neue Felder,
Verhalten und Kosten: `docs/wp/SDK-0.3.355.md` §3–5. Ein in der laufenden Session nachgereichter In-Process-MCP-Server
(`setMcpServers`) ist sofort nutzbar, und `permission_policy: 'always_ask'` fragt auch im Auto-Modus nach.
