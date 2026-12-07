# SDK-0.3.335 – Agent SDK 0.3.327 → 0.3.335

> Koordinator, 07.12.2026. Vorhaben `feature/sdk-0.3.335`. Worktree `.worktrees/sdk-0.3.335`, Branch `wp/sdk-0.3.335`
> (von `feature/sdk-0.3.335` = `main` @ `b38d866`). Ablauf: `docs/sdk-upgrade.md` Stufe 2, Schritte 1–7 und
> „Abschluss“; Vorbild `docs/wp/SDK-0.3.327.md`.

## 1. Auftrag

- Ziel **0.3.335**: die neueste Version, die älter als 4 Tage ist (ADR-257, ADR-307; veröffentlicht 02.12.2026
  21:55 UTC). Seit ADR-307 setzt pnpm das Mindestalter selbst durch (`minimumReleaseAge: 5760`, strict), daher
  `pnpm add -E` ohne `--config.minimumReleaseAge…`; der Wert wird nie abgeschwächt. `claudeCodeVersion` 2.1.335.
- Installiertes `claude`: **2.1.337** (Kanal latest, vom Nutzer heute freigegeben aktualisiert; nicht anfassen). Der
  stabile Kanal steht bei 2.1.332. **Entscheidung des Nutzers:** Nutzer mit stabilem Kanal sehen damit die Warnung
  „zu alt“ (Versionsregel C.7 verlangt `>= claudeCodeVersion` = 2.1.335) – festhalten, nicht ändern.
- Peer-Ranges laut Registry unverändert; trotzdem prüfen. Das vorübergehende `overrides: { standardwebhooks: 1.3.0 }`
  in `pnpm-workspace.yaml` (DEPS-2026-12 §5) bleibt stehen.
- **Freigaben (Nutzer, 07.12.2026):** `package.json` (nur die SDK-Version, exakt), `pnpm-lock.yaml`, Versionskommentar bei
  `ignoredOptionalDependencies` in `pnpm-workspace.yaml`, SDK-Version in `CLAUDE.md` („Stack“), `SDK_VERSION` in
  `e2e/support/update-packages.ts`, Versionskommentare und -tests im Code, `FAKE_CLAUDE_VERSION`, Fixtures, Snapshots,
  Tests mit aufgezeichneten Werten, `docs/sdk-findings.md`, `docs/sdk-upgrade.md` (Zeile „Stand“), diese Datei. Kleine,
  tolerante Anpassungen an der SDK-Grenze (`backend/**` ohne `types.ts`/`fixture.ts`, `sessions/normalizer/**`), wenn
  das neue SDK/CLI sie verlangt – jede begründet.
- **Live (Schritte 4 und 7):** Haiku, Abo-Login, kein API-Key, `apiKeySource: none`, **Budget ≤ 0,50 USD gesamt**;
  Aufnahme mit `PARALLAX_RECORD_BUDGET_USD=0.4`, Smoke (`e2e/live`, beide Live-Specs) mit
  `PARALLAX_LIVE_BUDGET_USD=0.1`. Bei Auth-/Billing-Fehlern sofort stoppen und nie wiederholen.
- **Nicht anfassen:** `src/shared/**`, alle `ports.ts`, `backend/{types,fixture}.ts`, `src/server/claude/cli-profile.json`
  und `pnpm cli-check` (macht der Koordinator danach mit `/claude-update`), `docs/progress.md`, `CHANGELOG.md`,
  `docs/decisions.md`, `docs/backlog.md`, `docs/wp/DEPS-*`.
- Neue SDK-Fähigkeiten nur notieren, nicht einbauen. Ende: `pnpm check`, `pnpm build`, `pnpm e2e` grün; Commits
  lokal, nicht pushen, nicht mergen.

## 2. Ergebnis

Subagent, 07.12.2026. Schritte 1–7 erledigt, live mit Freigabe (Abo-Login, Haiku, `apiKeySource: none`, keine
Auth-/Billing-Fehler). **Live-Kosten gesamt 0,2184 USD** (Budget ≤ 0,50 USD).

### 2.1 Versionen und Abhängigkeiten (Schritt 1)

| | alt | neu |
|---|---|---|
| `@anthropic-ai/claude-agent-sdk` | 0.3.327 | **0.3.335** (exakt) |
| `claudeCodeVersion` (Manifest) | 2.1.327 | **2.1.335** |
| `claude` installiert / in Fixtures | 2.1.333 / 2.1.333 | 2.1.337 / 2.1.337 |
| `engines.node` des SDK | `>=18.14.0` | unverändert |

- Registry-Zeit bestätigt: 0.3.335 vom 02.12.2026 21:55 UTC (älter als 4 Tage); 0.3.336 vom 03.12.2026 18:12 UTC ist
  am 07.12.2026 vormittags noch jünger als 4 Tage. `pnpm add -E @anthropic-ai/claude-agent-sdk@0.3.335` ohne
  `--config.minimumReleaseAge…` („Lockfile passes supply-chain policies“), danach `pnpm install --frozen-lockfile` ok.
- Lockfile: nur der SDK-Eintrag (Specifier, Version, Integrity); keine neuen transitiven Pakete.
  `overrides: { standardwebhooks: 1.3.0 }` (DEPS-2026-12 §5) unverändert stehen gelassen.
- Peer-Ranges unverändert und erfüllt: `zod ^4.0.0` (4.6.7), `@anthropic-ai/sdk >=0.93.0` (1.16.0),
  `@modelcontextprotocol/sdk ^1.29.0` (1.32.2).
- `optionalDependencies`: dieselben 8 Plattform-Pakete; `ignoredOptionalDependencies` greift, keine
  `claude-agent-sdk-*`-Binaries in `node_modules`.
- `pnpm preflight --home=<Temp>`: `agent sdk … 0.3.335 (expects claude >= 2.1.335)`, Login `claude.ai`/`firstParty`,
  Ergebnis OK (0 Fehler, 1 Warnung: `claude` 2.1.337 ist neuer als das Profil 2.1.333 – erwartet, Kurz-Check macht
  der Koordinator mit `/claude-update`).
- **Stabiler Kanal (Entscheidung des Nutzers, 07.12.2026):** `claude` steht im stabilen Kanal bei 2.1.332, also unter
  `claudeCodeVersion` 2.1.335. Wer den stabilen Kanal nutzt, sieht nach diesem Upgrade die Warnung „zu alt“ (C.7). Der
  Nutzer hat das bewusst so entschieden; nicht geändert.

### 2.2 Typ-Änderungen und Anpassungen (Schritt 2)

- `tsc -b` meldete einen Fehler (zweimal): **`Query.setPermissionMode()` liefert jetzt
  `Promise<SDKControlSetPermissionModeResponse | undefined>`** (`{ mode? }` = der Modus, der danach gilt; „record
  `mode`, not the argument“) statt `Promise<void>`. Damit passte `query()` nicht mehr zu `SdkQueryHandle`.
  **Anpassung an der SDK-Grenze** (`backend/sdkBackend.ts`, nötig, sonst kein Build): `SdkQueryHandle.setPermissionMode`
  gibt `Promise<unknown>` zurück; `SdkSession.setPermissionMode` wartet die Antwort ab, liest `mode` tolerant
  (`appliedPermissionModeOf`, zod) und schreibt nur eine Warnung ins Protokoll, wenn der gemeldete Modus vom gewünschten
  abweicht. Der Port (`AgentSession.setPermissionMode(): Promise<void>`, `backend/types.ts`) bleibt unverändert; Test in
  `sdkBackend.test.ts`. Live (`auth-probe`): Antwort `{mode: 'default'}` (bisher `null`).
- Sonst kein Code nötig. `sdk.d.ts`: ≈ 500 geänderte Zeilen, überwiegend Doku-Kommentare und Leerzeilen (entfernte
  interne Felder). Neu exportiert: `InterruptHookInput`, `PreSkillShellCommandHookInput`/`…HookSpecificOutput`,
  `SDKControlSetPermissionModeResponse`.
- Die tolerant gelesenen Felder und internen Methoden sind **weiter untypisiert** bzw. vorhanden (`command_lifecycle`,
  `system/session_title_changed`, `autocompactSource`, `enableRemoteControl`, `generateSessionTitle`,
  `askSideQuestion`, `cancelAsyncMessage`, `getStatus`, `getMemoryDialog`, `getSkillsDialog`, `getHooksListing`,
  `exportConversation`, `getSettings` …). `PermissionUpdate`, `PermissionMode`, `EffortLevel`, `PermissionResult`
  unverändert (`types.test.ts` grün).
- Neue Startgründe `sideload_flags_disabled`, `resume_target_not_found`, `consumer_terms_review_in_terminal`,
  `consumer_terms_accept_on_web`: landen über den Fallback bei `CLAUDE_STARTUP_FAILED` (mit `params.reason`).
- **`mcpServersDelivery`** hat jetzt den Default `'initialize'` (MCP-Server über stdin, braucht CLI ≥ 2.1.326). Im
  Bundle nachgesehen: der Weg über `initialize` greift nur bei `Object.keys(mcpServers).length > 0`. Parallax setzt
  keine `mcpServers` – keine Wirkung, keine Warnung.
- Nachgezogen: Versionskommentare (`sdk-schemas.ts`, `permissionRequest.ts`, `resolveClaude.ts`, `types.test.ts`,
  `fake/defaults.ts`), Manifest-Test `resolveClaude.test.ts` (0.3.335 / 2.1.335), **`FAKE_CLAUDE_VERSION` 2.1.335**,
  `SDK_VERSION` der E2E-Pakete, `CLAUDE.md` „Stack“, der Kommentar in `pnpm-workspace.yaml`, Kopf von
  `test/fixtures/sdk/README.md`.

### 2.3 Aufnahme und Snapshot-Diff (Schritte 3–5)

- **Vor** der Aufnahme mit den alten Fixtures: `pnpm check` grün (618 Testdateien, 9103 Tests, 47 übersprungen),
  `pnpm e2e` 134/134.
- `PARALLAX_LIVE=1 PARALLAX_RECORD_BUDGET_USD=0.4 pnpm record all` (Stamp `20261207-075544`, `.recordings/` im frischen
  Worktree nicht vorhanden, `--stats` vorher 0): 10 Sessions, 28 `result`s, 47 Assistant-Message-IDs, alle ok,
  0 Waisen. 11 Fixtures neu, `interrupt-requesting` bleibt die Aufnahme aus WP-01 (0.3.296 / 2.1.300).
- Stichprobe auf persönliche Daten: kein Nutzername, Rechnername, Benutzerpfad oder E-Mail-Klartext. Platzhalter:
  `<HOME>` 190, `<SCRATCH>` 319, `<EMAIL>`/`<ORG>` je 2, `<SIGNATURE>` 35, `<ACCOUNT_ID>` 84. `fixtures.test.ts` und
  `public-check` (in `pnpm test`) grün.
- **Rohdaten je Fixture** (Message-Typen und Schlüssel, alt gegen neu): **kein neuer Message-Typ.** Neue Schlüssel:
  `getContextUsage` `autoWindow`, `toolSearch`; `supportedModels[]` `overflow`; `supportedCommands[]`
  `descriptionEnding`, `menuDescription`; `command_lifecycle` `idle`; `system/task_notification` `duration_ms`;
  `getSessionMessages[]` `names_plan_file`; Antwort von `setPermissionMode` `{mode}`.
- **Snapshot-Diff:** 28 Datei-Snapshots aktualisiert (`normalizer/__snapshots__/{live,history,context}`,
  `status/__snapshots__`). Strukturvergleich je Fixture (Timeline-Ereignisarten, Signale, Item-Arten, Tool-Name und
  -Status, Turn-Ergebnisse, Detail- und `init`-Schlüssel, `unknownCounts`/`ignoredCounts`, Status-Übergänge,
  Context-Kategorien): **keine Normalizer-Lücke**, Status-Übergänge, Tool-Folgen und Turn-Ergebnisse überall gleich,
  synthetische Snapshots unverändert. Die Unterschiede sind Modellvarianz:
  - `clear-rename`: ein `thinking` mehr (damit ein `assistant`, ein `message_delta` und ein `context_estimate` mehr).
  - `permissions` (live/history): ein `thinking` weniger, eine API-Antwort mehr; Werkzeugfolge gleich (Write, Bash,
    Edit, Bash, PowerShell, Bash, Bash, Bash; kein `Read` vor `Edit`).
  - `plan-mode`: eine API-Antwort mehr beim Planen (Sonnet), zwei `context_estimate` mehr; Plantext jetzt mit
    `# Plan: …`, neue Plan-Datei.
  - Übrige Live-Snapshots, alle Verlaufs-, Context- und Status-Snapshots strukturell gleich (nur IDs, Zeiten, Texte).
  - **Context-Snapshots, inhaltlich neu:** die CLI meldet für Haiku (1M) `rawMaxTokens` 400 000 mit
    `autocompactSource: 'experiment'` und `autoWindow: 400000`, die Schwelle sinkt auf 367 000 (bisher 1 000 000 /
    `model-default` / 967 000). Das ist dieselbe Kappung wie mit der Einstellung `autoCompactWindow` (CLI 2.1.333, WP-63),
    nur ohne Einstellung, offenbar per Experiment der CLI. `modelUsage[model].contextWindow` bleibt 1 000 000; die Engine
    zeigt weiter das Modell-Fenster (3 %) und die Schwelle aus der Messung. Der Context-Snapshot normalisiert ohne
    Modell-Fenster und zeigt deshalb 400 000 / 8 %.
- Testanpassungen nur an aufgezeichneten Werten (Session-/Tool-/Agent-IDs, `seq`-Belege, Message-Anzahl 35 → 34,
  Plan-Datei, Titel, `lastModified`, CLI-Version, Korrelations-ID) in 9 Testdateien: `backend/fake/{history,testing}.test.ts`,
  `backend/fakeBackend.test.ts`, `backend/history/parse.test.ts`, `sessions/{brokerRules,mirror}.test.ts`,
  `sessions/{engine,fixtures}.integration.test.ts`, `sessions/normalizer/context.test.ts`. In `context.test.ts`
  („matches the SDK value after the turn“) vergleicht der Test jetzt wie die Engine mit dem Modell-Fenster der Results
  (`modelWindows`), weil das Fenster der CLI (400 000) nicht mehr das Modell-Fenster ist.
- `FAKE_MODELS` (`fake/defaults.ts`) bildet `supportedModels()` aus `auth-probe#24` exakt nach (`testing.test.ts`):
  neu `overflow: true` an den Zeilen 6–14.
- `init`: gleiche Schlüssel und Werkzeuge (41); Capabilities neu `file_attachments_keep_existing_v1`,
  `lifecycle_idle_v1`, `comment_images_v1`, entfallen `silent_resend_files_v1`. `initializationResult()` und die
  Context-Kategorien sind unverändert; `TodoWrite`/`TaskCreate` fehlen weiter in `init.tools`. KI-Titel live wie in
  2.1.333 (ein `session_title_changed` gleich zu Beginn, Ordner-Präfix, deutsch).

### 2.4 `unknownCounts` und Validierungs-Drops (Schritt 6)

- `unknownCounts` ist in allen Live-, Verlaufs- und Context-Snapshots und im Live-Smoke `{}`; **keine neuen
  Schlüssel**. `ignoredCounts` unverändert (`queue-priority` `user/replay` 4). Das neue Feld `command_lifecycle.idle`
  (bei `cancelled`) zählt nicht, weil der Normalizer unbekannte Felder still übergeht.
- Validierungs-Drops: **0** (beide Live-Specs, `--validate=log`, Server-Logs ohne `warn`/`error`-Zeilen).

### 2.5 Live-Smoke (Schritt 7) und Kosten

- `PARALLAX_LIVE=1 PARALLAX_LIVE_BUDGET_USD=0.1 pnpm e2e e2e/live`: **7/7** in 1,2 min (inkl. Build); `live.spec.ts`
  6/6 (0,0096 USD), `worktree-findings.spec.ts` 1/1 (0,0063 USD). `plan-review`/`plan-workflow` übersprungen (eigene
  Schalter, nicht Teil dieses Laufs).

| Lauf | Sessions | `result`s | USD |
|---|---|---|---|
| Aufnahme, `claude-haiku-5-5` | 10 | 28 | 0,0512 |
| Aufnahme, `claude-sonnet-5-5` (Plan-Modus, bekannt) | – | – | 0,1514 |
| Live-Smoke `live.spec.ts` (6/6) | 1 | – | 0,0096 |
| Live-Smoke `worktree-findings.spec.ts` (1/1) | 1 | – | 0,0063 |
| **Summe** | **12** | | **0,2184** |

### 2.6 Rückbau

Gelöscht wurde nur, was nachweislich aus den eigenen Läufen stammt (Nachweis: `cwd` in den Transkripten, Session-IDs
aus `spike-state.json` bzw. `live-run.json` und dem Transkriptnamen).
- Scratch-Ordner der Aufnahme (nicht im Repo); `%TEMP%\parallax-live-e2e-*` hatten die Specs selbst entfernt.
- `~/.claude/projects/` (12 Ordner): `C--Users-<USER>-AppData-Local-Temp-parallax-spike-20261207-075544-work-{auth-probe,`
  `permissions,permissions-rules,ask-user-question,plan-mode,queue-priority,interrupt,subagent}`,
  `c--Users-<USER>-AppData-Local-Temp-parallax-spike-20261207-075544-work-clear-rename`, die Smoke-Ordner
  `C--Users-<USER>-AppData-Local-Temp-parallax-live-e2e-<id>-01-permission`, `…-<id>-01-worktree` und
  `…-<id>-01-worktree--claude-worktrees-live-wt`.
- `%TEMP%\claude\<hash>` (12 Ordner): je nur eigene Session-IDs (`clear-rename` mit zwei, die Worktree-Session in zwei
  Ordnern).
- **Nicht gelöscht**, nur aufgeführt: die Plan-Datei `~/.claude/plans/plan-how-to-create-proud-ullman.md` (Szenario
  `plan-mode`), zwei Projekteinträge der CLI in `~/.claude.json` (`…/parallax-spike-20261207-075544/work/clear-rename`,
  `…/parallax-live-e2e-<id>/01-worktree`) und fünf ältere fremde Smoke-Ordner unter `~/.claude/projects/`
  (`parallax-live-e2e-*` mit `plan-review`, `plan-workflow`, `permission`).
- `.recordings/20261207-075544/` (Rohdaten) und `spike-state.json` bleiben git-ignoriert im Worktree.
- Prozesse: keine eigenen `claude.exe`, Chrome- oder Server-Prozesse übrig (gleiche `claude`- und `node`-Prozesse wie vor
  den Läufen).

### 2.7 Neue SDK-Fähigkeiten 0.3.328 … 0.3.335 (nur notiert, nicht eingebaut)

- **Permission-Modus:** `setPermissionMode()` meldet den Modus, der danach gilt (siehe 2.2) – Grundlage, die Anzeige
  nach dem tatsächlichen statt dem gewünschten Modus zu setzen.
- **Hooks:** neues Ereignis `Interrupt` (`source` user/session/system, `reason` stop/permission_denied/rewind/other,
  `via`), neues Ereignis `PreSkillShellCommand` (Shell-Befehle aus Skills/Befehlen vor dem Lauf erlauben/ablehnen); MCP-
  Hooks mit `onFailure: 'continue' | 'block'`.
- **Startgründe:** `consumer_terms_review_in_terminal`/`consumer_terms_accept_on_web` (neue Verbraucher-Bedingungen
  nicht beantwortet; Lösung im Terminal bzw. auf claude.ai, URL in `errors`), `resume_target_not_found`,
  `sideload_flags_disabled`.
- **Nutzung:** `utilization_precise` (eine Nachkommastelle) in den Limit-Fenstern der Nutzungsabfrage.
- **Settings:** `resolveSettings({ registryPolicyFingerprint })` (alpha, Windows: weniger `reg.exe`-Starts) mit
  `machinePolicy.registryPolicyDifferedFromFingerprint`; `modelPricing` mit `cacheWrite5m`/`cacheWrite1h`/`longPrompt`;
  `permissions.workingDirectoriesExclude` (nur vom startenden Programm, z. B. `--settings`); `desktopMcpServersListScope`,
  `downloadsMirrorUrl`.
- **Nachrichten:** `system/task_notification.duration_ms` (Laufzeit von Shell-Tasks), `tool_progress.description`,
  `command_lifecycle.idle`, Herkunft `external-event` bei `task-notification`.
- **MCP:** `mcpServersDelivery` Default `'initialize'`; `mcp_call` mit `soft_error_result`.
- **Spare-Prozesse (Prewarm):** weitere Ablehnungsgründe (`fallbackModel`, lokale Settings, Agent aus `.claude/agents`);
  empfohlen wird `projectConfigRoot`.
- **Sonstiges:** `deleteSession` versucht bei Wiederholung den Unterordner erneut; Werkzeug-Typen: `ReportFindings`
  `severity`, `CronCreate` läuft erst nach 30 statt 7 Tagen ab, `NotebookEdit` `old_cell_type`; Bridge `onInterrupt`
  mit `source`.

### 2.8 Checks

- Nach der Neuaufzeichnung, nacheinander mit niedriger Priorität: `pnpm check` grün (typecheck, lint; 618 Testdateien,
  9103 Tests, 47 übersprungen), `pnpm build` grün, `pnpm e2e` (FakeBackend) grün (134 bestanden).
- `src/server/backend/fake/defaults.ts` weicht schon vor diesem Lauf von prettier ab (nicht Teil von `pnpm check`);
  nur die geänderten Zeilen sind angepasst, die übrige Datei bleibt unverändert.

### 2.9 Wünsche an den Koordinator

- `/claude-update` für 2.1.337: Abweichungen bei Capabilities (2.3), `supportedModels` (`overflow`) und den
  Context-Schlüsseln (`autoWindow`, `toolSearch`, `autocompactSource: 'experiment'`) sind erwartet.
- Optional (Contract): eigene Fehlercodes mit Hinweis für `consumer_terms_review_in_terminal` /
  `consumer_terms_accept_on_web` (für Abo-Nutzer der wahrscheinlichste neue Startfehler) und `resume_target_not_found`.
- Optional (Port `backend/types.ts`): `AgentSession.setPermissionMode` liefert den gemeldeten Modus, damit die Engine
  ihn statt des gewünschten speichert.
- Nicht geprüft (kein Teil dieses Laufs): die Punkte „Nach WP-61 bei jedem CLI-Upgrade prüfen“ mit eigenem Live-Fall
  (`@`-Regel, frischer Kontext, `credential expiry`) und die Form von `getSettings()` (WP-73).
