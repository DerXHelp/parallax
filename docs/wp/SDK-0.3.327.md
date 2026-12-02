# SDK-0.3.327 – Agent SDK 0.3.322 → 0.3.327

> Koordinator, 02.12.2026. Teil des Vorhabens `feature/deps-2026-12` (Abhängigkeiten Dezember 2026). Worktree
> `.worktrees/sdk-0.3.327`, Branch `wp/sdk-0.3.327` (von `feature/deps-2026-12` @ `a1b9d15`). Ablauf:
> `docs/sdk-upgrade.md` Stufe 2, Schritte 1–7 und „Abschluss“; Vorbild `docs/wp/SDK-0.3.322.md`.

## 1. Auftrag

- Ziel **0.3.327**: die neueste Version, die älter als 14 Tage ist (ADR-257; veröffentlicht 17.11.2026 20:35 UTC,
  0.3.328 ist vom 18.11.2026 23:13 UTC und damit noch zu jung). `claudeCodeVersion` 2.1.327, installiertes `claude`
  2.1.333. Peer-Ranges laut Koordinator unverändert.
- **Freigaben (Nutzer, 02.12.2026):** `package.json` (nur die SDK-Version, exakt), `pnpm-lock.yaml`, Versionskommentar in
  `pnpm-workspace.yaml`, SDK-Version in `CLAUDE.md` („Stack“), `SDK_VERSION` in `e2e/support/update-packages.ts`,
  Versionskommentare und -tests im Code, Fixtures, Snapshots, Tests mit aufgezeichneten Werten, `docs/sdk-findings.md`,
  `docs/sdk-upgrade.md` (Zeile „Stand“), diese Datei.
- **Live (Schritte 4 und 7):** Haiku, Abo-Login, kein API-Key, **Budget ≤ 1 USD gesamt**; Aufnahme mit
  `PARALLAX_RECORD_BUDGET_USD=0.7`, Smoke mit `PARALLAX_LIVE_BUDGET_USD=0.3`. Bei Auth-/Billing-Fehlern sofort stoppen.
- **Nicht anfassen:** `src/shared/**`, alle `ports.ts`, `backend/{types,fixture}.ts`, `src/server/claude/cli-profile.json`
  und `pnpm cli-check` (macht der Koordinator danach mit `/claude-update`), `docs/progress.md`, `CHANGELOG.md`,
  `docs/decisions.md`, `docs/wp/DEPS-2026-12.md`.
- Ende: `pnpm check`, `pnpm build`, `pnpm e2e` grün; Commits lokal, nicht pushen, nicht mergen.

## 2. Ergebnis

Subagent, 02.12.2026. Schritte 1–7 erledigt, live mit Freigabe (Abo-Login, Haiku, `apiKeySource: none`, keine
Auth-/Billing-Fehler). **Live-Kosten gesamt 0,2086 USD** (Budget ≤ 1 USD).

### 2.1 Versionen und Abhängigkeiten (Schritt 1)

| | alt | neu |
|---|---|---|
| `@anthropic-ai/claude-agent-sdk` | 0.3.322 | **0.3.327** (exakt) |
| `claudeCodeVersion` (Manifest) | 2.1.322 | **2.1.327** |
| `claude` installiert / in Fixtures | 2.1.333 / 2.1.322 | 2.1.333 / 2.1.333 |
| `engines.node` des SDK | `>=18.14.0` | unverändert |

- Registry-Zeit bestätigt: 0.3.327 vom 17.11.2026 20:35 UTC (älter als 14 Tage), 0.3.328 vom 18.11.2026 23:13 UTC
  (noch zu jung). `pnpm add -E … --config.minimumReleaseAge=20160`, danach `pnpm install --frozen-lockfile` ok.
- Lockfile: nur der SDK-Eintrag (Specifier, Version, Integrity); keine neuen transitiven Pakete.
- Peer-Ranges unverändert und erfüllt: `zod ^4.0.0` (4.6.7), `@anthropic-ai/sdk >=0.93.0` (1.10.0),
  `@modelcontextprotocol/sdk ^1.29.0` (1.32.2).
- `optionalDependencies`: dieselben 8 Plattform-Pakete; `ignoredOptionalDependencies` greift, keine
  `claude-agent-sdk-*`-Binaries in `node_modules`.
- `pnpm preflight --home=<Temp>`: `agent sdk … 0.3.327 (expects claude >= 2.1.327)`, Login `claude.ai`/`firstParty`,
  Ergebnis OK (0 Fehler, 1 Warnung: `claude` 2.1.333 ist neuer als das Profil 2.1.323 – erwartet, Kurz-Check macht
  der Koordinator mit `/claude-update`).

### 2.2 Typ-Änderungen und Anpassungen (Schritt 2)

- `tsc -b` ohne Fehler; an der SDK-Grenze (`sdkBackend.ts`, `sdkOptions.ts`, `sdk-schemas.ts`) war **kein** Code nötig.
  `sdk.d.ts`: ≈ 500 Zeilen neu, ≈ 200 entfallen, überwiegend Doku-Kommentare; `SandboxSettingsSchema` heißt jetzt
  `PublishedSandboxSettingsSchema` (gleicher Inhalt).
- Die tolerant gelesenen Felder und internen Methoden sind **weiter untypisiert** bzw. vorhanden (`command_lifecycle`,
  `system/session_title_changed`, `autocompactSource`, `enableRemoteControl`, `generateSessionTitle`,
  `askSideQuestion`, `cancelAsyncMessage`, `getStatus`, `getMemoryDialog`, `getSkillsDialog`, `getHooksListing`,
  `exportConversation` …). `PermissionUpdate`, `PermissionMode`, `EffortLevel`, `PermissionResult` unverändert.
- Nachgezogen: Versionskommentare (`sdk-schemas.ts`, `permissionRequest.ts`, `resolveClaude.ts`, `types.test.ts`,
  `fake/defaults.ts`), Manifest-Test `resolveClaude.test.ts` (0.3.327 / 2.1.327), **`FAKE_CLAUDE_VERSION` 2.1.327**
  (`fake/integration.test.ts` prüft sie gegen das Manifest), `SDK_VERSION` der E2E-Pakete, `CLAUDE.md` „Stack“ und der
  Kommentar in `pnpm-workspace.yaml`.
- Neue Startgründe `managed_settings_not_delivered` und `initialize_fields_not_delivered`: landen über den Fallback
  bei `CLAUDE_STARTUP_FAILED` (mit `params.reason`).
- **`mcpServersDelivery`** (neu, Default `'argv'`): Das SDK warnt einmal je Prozess (`DeprecationWarning`
  `CLAUDE_SDK_MCP_SERVERS_ARGV_DEPRECATED`), wenn ein eigenes `claude` (`pathToClaudeCodeExecutable`) **und**
  `mcpServers` mit stdio/SSE/HTTP-Servern übergeben werden. Parallax setzt keine `mcpServers` – keine Warnung
  (im Bundle nachgesehen: Bedingung `Object.keys(mcpServers).length > 0`).

### 2.3 Aufnahme und Snapshot-Diff (Schritte 3–5)

- **Vor** der Aufnahme mit den alten Fixtures: `pnpm check` grün (567 Testdateien, 8397 Tests), `pnpm e2e` 119/119.
- `PARALLAX_LIVE=1 PARALLAX_RECORD_BUDGET_USD=0.7 pnpm record all` (Stamp `20261202-122013`, `spike-state.json` im
  frischen Worktree leer): 10 Sessions, 28 `result`s, 45 Assistant-Message-IDs, alle ok, 0 Waisen. 11 Fixtures neu,
  `interrupt-requesting` bleibt die Aufnahme aus WP-01 (0.3.296 / 2.1.300).
- Stichprobe auf persönliche Daten: kein Nutzername, Rechnername, E-Mail-Klartext oder Benutzerpfad. Platzhalter:
  `<HOME>` 182, `<SCRATCH>` 297, `<EMAIL>`/`<ORG>` je 2, `<SIGNATURE>` 36. `fixtures.test.ts` grün.
- **Snapshot-Diff:** 28 Datei-Snapshots aktualisiert (`normalizer/__snapshots__/{live,history,context}`,
  `status/__snapshots__`). Strukturvergleich je Fixture (Item-Arten, Tool-Status, Signale, Message-Typen,
  `unknownCounts`/`ignoredCounts`, Turn-Ergebnisse, Status-Übergänge): **keine Normalizer-Lücke, kein neuer
  Message-Typ**, Status-Übergänge überall gleich (nur `lastTurn.endedAt`/`durationMs`). Context- und synthetische
  Snapshots strukturell gleich.
  - **Neu in allen 10 Live-Szenarien: `system/session_title_changed` ohne `/rename`** – die CLI sendet ihren KI-Titel
    jetzt live (Signal `title_changed`, 1–2 je Session; in `clear-rename` 4 statt 3). Der erste kommt gleich zu
    Beginn des ersten Turns, noch vor `system/init`. Im Transkript stehen dazu `custom-title`- und
    `agent-name`-Einträge (bisher nur bei `/rename`), `getSessionInfo` liefert den Titel als `summary` und
    `customTitle`. Die Titel tragen meist den Ordnernamen als Präfix (`permissions: …`) und waren hier deutsch,
    obwohl die Prompts englisch sind. Die Startargumente des SDK sind gleich geblieben – die Änderung kommt aus der
    CLI (2.1.322 → 2.1.333). Folge in Parallax (Regel R0-05e): `titleSource` wird `ai`, sofern kein eigener Titel
    gesetzt ist; `auth-probe` zeigt jetzt „OK“ statt des Prompt-Titels (Test angepasst).
  - `clear-rename`: ein `thinking` weniger (Modellvarianz), ein `context_estimate` weniger (Dedup bei
    `message_delta` wie in SDK-0.3.322 §5.4); das `init` nach `/rename` ändert das Detail nicht mehr (kein
    `detail.patch`).
  - `permissions` (live/history): kein `Read` vor `Edit` mehr, ein `thinking` mehr – Modellvarianz (beim letzten
    Lauf genau umgekehrt).
  - `plan-mode`: eine API-Antwort weniger beim Planen (Sonnet), Plantext ohne `# Plan`-Überschrift, neue Plan-Datei.
  - `ask-user-question`, `auth-probe`, `interrupt`, `permissions-rules`, `queue-priority`, `resume`, `subagent`:
    bis auf den Titel strukturell gleich.
- Testanpassungen nur an aufgezeichneten Werten (Session-/Tool-IDs, `seq`-Belege, Message-Anzahl 36 → 35,
  Plan-Datei, Titel, `lastModified`, Agent-ID) in 8 Testdateien: `backend/fake/{history,testing}.test.ts`,
  `backend/fakeBackend.test.ts`, `backend/history/parse.test.ts`, `sessions/{brokerRules,mirror}.test.ts`,
  `sessions/{engine,fixtures}.integration.test.ts`.
- Neu in `init` (`auth-probe`): `sandbox_enabled`, `served_by_anthropic`, `written_at`; in
  `initializationResult()`: `hooks_when_unanswered_kept`, `sandbox_enabled`. Neue Capabilities:
  `mcp_call_soft_error_result_v1`, `voice_call_talk_line_v1`, `withdrawn_files_note_v2`, `withdrawn_tools_v1`,
  `ui_pane_widget_v1`, `reload_plugins_refuse_if_busy_v1`, `get_usage_detached_v1`, `silent_resend_files_v1`. Neues
  Werkzeug `McpTaskCheck`. `supportedModels()` (14 Einträge) und die Context-Kategorien sind unverändert;
  `TodoWrite`/`TaskCreate` fehlen weiter in `init.tools`.

### 2.4 `unknownCounts` und Validierungs-Drops (Schritt 6)

- `unknownCounts` ist in allen Live-, Verlaufs- und Context-Snapshots und im Live-Smoke `{}`; **keine neuen
  Schlüssel**. `ignoredCounts` unverändert (`queue-priority` `user/replay` 4).
- Validierungs-Drops: **0** (Live-Smoke, `--validate=log`, Server-Log ohne `warn`/`error`-Zeilen).

### 2.5 Live-Smoke (Schritt 7) und Kosten

- `PARALLAX_LIVE=1 PARALLAX_LIVE_BUDGET_USD=0.3 pnpm e2e e2e/live`: **6/6** in 37,6 s (inkl. Build), 1 Session,
  0,0094 USD.

| Lauf | Sessions | `result`s | USD |
|---|---|---|---|
| Aufnahme, `claude-haiku-5-5` | 10 | 28 | 0,0496 |
| Aufnahme, `claude-sonnet-5-5` (Plan-Modus, bekannt) | – | – | 0,1496 |
| Live-Smoke `e2e/live` (6/6) | 1 | – | 0,0094 |
| **Summe** | **11** | | **0,2086** |

### 2.6 Rückbau

Gelöscht wurde nur, was nachweislich aus den eigenen Läufen stammt (Nachweis: `cwd` in den Transkripten, Session-IDs
aus `spike-state.json` bzw. `live-run.json` und dem Transkriptnamen).
- Scratch-Ordner der Aufnahme (nicht im Repo); `%TEMP%\parallax-live-e2e-*` hatte der Smoke selbst entfernt.
- `~/.claude/projects/` (10 Ordner): `C--Users-<USER>-AppData-Local-Temp-parallax-spike-20261202-122013-work-{auth-probe,`
  `permissions,permissions-rules,ask-user-question,plan-mode,queue-priority,interrupt,subagent}`,
  `c--Users-<USER>-AppData-Local-Temp-parallax-spike-20261202-122013-work-clear-rename` und der Ordner des Smokes
  `C--Users-<USER>-AppData-Local-Temp-parallax-live-e2e-<id>-01-permission`.
- `%TEMP%\claude\<hash>` (10 Ordner): je nur eigene Session-IDs (`clear-rename` mit zwei).
- **Nicht gelöscht**, nur aufgeführt: die Plan-Datei `~/.claude/plans/plan-how-to-create-concurrent-lollipop.md`
  (Szenario `plan-mode`), die Projekteinträge der CLI in `~/.claude.json` und ein älterer fremder Smoke-Ordner vom
  12.11.2026 unter `~/.claude/projects/`.
- `.recordings/20261202-122013/` (Rohdaten) und `spike-state.json` bleiben git-ignoriert im Worktree.
- Prozesse: keine eigenen `claude.exe`, Chrome- oder Server-Prozesse übrig (gleiche `claude`-Prozesse wie vor den
  Läufen).

### 2.7 Neue SDK-Fähigkeiten 0.3.323 … 0.3.327 (nur notiert, nicht eingebaut)

- **Sessions archivieren:** `archiveSession`/`unarchiveSession`, `SDKSessionInfo.archived`; `getSessionInfo` auch aus
  `./core`.
- **Modell-Sperren:** `matchDeniedModels(models, deniedModels)` (alpha) prüft `deniedModels` ohne CLI-Start.
- **MCP:** Option `mcpServersDelivery` (siehe 2.2); `setMcpServers` ersetzt jetzt auch die In-Process-Server; Initialize
  meldet `mcp_servers_applied`.
- **Plugins:** `reloadPlugins({ refuseIfBusy })` mit Fehler `reload_plugins_busy` (Capability
  `reload_plugins_refuse_if_busy_v1`).
- **Settings:** `resolveSettings().machinePolicy.didNotLoad`; `applyFlagSettings` lehnt ab, wenn ein Wert die ganze
  Flag-Schicht verwerfen würde (Parallax fängt die Ablehnung schon ab, `applyAfterReady`).
- **Fehlerdetails:** `result.invalid_config_file {path, is_global, backup_searched, backup_path}` bei
  `config_file_invalid` – Grundlage für einen Hinweis mit Pfad.
- **Regeln:** `listPermissionRules()` mit `withheld` (gekürzte Antwort in Cloud-Sessions).
- **`supersedes`** gilt jetzt auch nach einer nicht lesbaren Tool-Antwort und kann User-Messages nennen.
- **Agents:** `observer` als Liste (bis vier), `mcpServers` je Agent mit `createSdkMcpServer` veraltet; Umgebungsvariable
  `CLAUDE_CODE_DISABLE_AGENT_PROGRESS_SUMMARIES`.

### 2.8 Checks

- Nach der Neuaufzeichnung, nacheinander mit niedriger Priorität: `pnpm check` grün (typecheck, lint, 567 Testdateien,
  8397 Tests, 47 übersprungen), `pnpm build` grün, `pnpm e2e` (FakeBackend) **119/119**.
- Prettier meldet in 5 berührten Dateien Formatabweichungen, die schon auf `a1b9d15` bestanden (nicht Teil von
  `pnpm check`); nicht angefasst.

### 2.9 Wünsche an den Koordinator

- `/claude-update` für 2.1.333: Abweichungen bei `initKeys`/Capabilities (2.3) sind erwartet.
- Follow-up (eigenes WP): Live-KI-Titel der CLI mit dem eigenen KI-Titel von Parallax (WP-65) abgleichen –
  Ordner-Präfix und Sprache der CLI-Titel, Reihenfolge beider Titel nach dem ersten Turn.
- Optional (Contract): eigene Fehlercodes für die neuen Startgründe; Hinweis mit Pfad über `invalid_config_file`.
