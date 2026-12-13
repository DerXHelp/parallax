# SDK-0.3.341 – Agent SDK 0.3.335 → 0.3.341

> Koordinator, 13.12.2026. Vorhaben `feature/wartung-2026-12` (`docs/wp/WARTUNG-2026-12.md`). Worktree
> `.worktrees/sdk-0.3.341`, Branch `wp/sdk-0.3.341` (von `feature/wartung-2026-12`). Ablauf: `docs/sdk-upgrade.md`
> Stufe 2, Schritte 1–7 und „Abschluss“. Vorbild ist `docs/wp/SDK-0.3.335.md`.

## 1. Auftrag

### Zielversion
- Ziel ist **0.3.341**, die Wahl des Nutzers vom 13.12.2026. Veröffentlicht wurde sie am 09.12.2026 um 18:21:44 UTC;
  älter als 4 Tage ist sie ab dem 13.12.2026, 18:21:44 UTC.
- pnpm setzt das Mindestalter selbst durch (`minimumReleaseAge: 5760`, strict). Den Wert nie abschwächen.
- **Vorgezogen (Nutzer 13.12.2026, ADR-322):** Der Nutzer will das Upgrade sofort. Der Koordinator hat genau
  `@anthropic-ai/claude-agent-sdk@0.3.341` unter `minimumReleaseAgeExclude` in `pnpm-workspace.yaml` eingetragen; den
  Eintrag nicht ändern, der Koordinator entfernt ihn nach Ablauf der 4 Tage.
- `claudeCodeVersion` ist 2.1.341.

### `claude`
- Installiert ist **2.1.346**: Kanal latest, am 13.12. mit Freigabe des Nutzers aktualisiert. Nicht anfassen.
- Das CLI-Profil steht schon auf 2.1.346 (`main` @ `08d5135`).
- Der stabile Kanal steht bei 2.1.332. Wer ihn nutzt, sieht „zu alt“ (C.7 verlangt ≥ 2.1.341). Das ist so entschieden:
  festhalten, nicht ändern.

### Freigaben (Nutzer, 13.12.2026)
Wie bei SDK-0.3.335 darf geändert werden:
- `package.json`, nur die SDK-Version, exakt;
- `pnpm-lock.yaml`;
- der Versionskommentar bei `ignoredOptionalDependencies` in `pnpm-workspace.yaml`;
- die SDK-Version in `CLAUDE.md` („Stack“) und `SDK_VERSION` in `e2e/support/update-packages.ts`;
- Versionskommentare und -tests im Code, `FAKE_CLAUDE_VERSION`;
- Fixtures, Snapshots und Tests mit aufgezeichneten Werten;
- `docs/sdk-findings.md`, `docs/sdk-upgrade.md` (Zeile „Stand“) und diese Datei.

Kleine, tolerante Anpassungen an der SDK-Grenze (`backend/**` ohne `types.ts`/`fixture.ts`, `sessions/normalizer/**`)
sind erlaubt, wenn das neue SDK oder die neue CLI sie verlangt. Jede braucht eine Begründung.

### Ausdrücklich gewünscht
- **`askWhenAutoModeCannotCheck: true`** in den SDK-Optionen (`backend/sdkOptions.ts`, mit Test).
  - In Parallax beantwortet immer ein Mensch die Entscheidungen.
  - Seit 0.3.337 endet ein Lauf mit einer Aktion, die der Auto-Modus nicht prüfen konnte, mit `is_error` und wirft.
    Mit der Option kommt sie stattdessen als Entscheidung zu `canUseTool`.
  - Im FakeBackend gibt es keinen eigenen Fall dafür; im Bericht festhalten, ob die Aufnahme ihn zeigt.

### Prüfen und tolerant lesen
Normalizer und Schemas, mit Test, wenn eine Anpassung nötig ist:
- 0.3.337:
  - `task_notification` mit `reason: "unfinished_at_resume"` und `task_type`;
  - `permission_denials[].auto_mode_unchecked`;
  - Einträge `api-request-route` in Transkripten (der Verlaufs-Parser muss sie überspringen).
- 0.3.339: eine Assistant-Nachricht mit `aborted: true` (halb gestreamter Text nach einem Verbindungsabbruch). Sie wird
  als gewöhnlicher Text gezeigt; zu prüfen ist, dass nichts verworfen wird.
- 0.3.341: `plugin_errors` in der Init-Nachricht listet jetzt auch fehlende verwaltete Plugins.

### Nur notieren
In §2 festhalten:
- 0.3.340: `acceptEdits` deckt `mv` nicht mehr ab; es geht an `canUseTool`.
- 0.3.340: `@modelcontextprotocol/sdk` (MCP SDK v1) ist als Peer veraltet. Eine 0.3.x frühestens 7 Tage nach 0.3.340
  ersetzt ihn durch `@modelcontextprotocol/server` `^2.3.0`. Parallax deklariert `@modelcontextprotocol/sdk`, importiert
  ihn aber nicht. Das wird ein Follow-up für das nächste SDK-Upgrade.
- Übrige neue Fähigkeiten (`customHeadersHelper`, `lockedEffortLevel`, `CLAUDE_CODE_ENABLE_BG_SHELL_PRESSURE_REAP` …).

### Live (Schritte 4 und 7)
- Haiku, Abo-Login, kein API-Key, `apiKeySource: none`, **Budget ≤ 0,50 USD gesamt**.
- Die Aufnahme läuft mit `PARALLAX_RECORD_BUDGET_USD=0.4`, der Smoke (`e2e/live`, beide Live-Specs) mit
  `PARALLAX_LIVE_BUDGET_USD=0.1`.
- Bei Auth- oder Billing-Fehlern sofort stoppen und nie wiederholen.

### Nicht anfassen
- `src/shared/**`, alle `ports.ts`, `backend/{types,fixture}.ts`;
- `src/server/claude/cli-profile.json` und `pnpm cli-check` (macht der Koordinator danach);
- `docs/progress.md`, `CHANGELOG.md`, `docs/decisions.md`, `docs/backlog.md`, `docs/wp/DEPS-*`,
  `docs/wp/WARTUNG-2026-12.md`.

### Ende
- `pnpm check`, `pnpm build` und `pnpm e2e` sind grün.
- Commits bleiben lokal: nicht pushen, nicht mergen.
- Schwere Läufe nacheinander und mit niedriger Priorität (ADR-154).

## 2. Ergebnis

Subagent, 13.12.2026. Schritte 1–7 erledigt, live mit Freigabe (Abo-Login, Haiku, `apiKeySource: none`, keine
Auth-/Billing-Fehler). **Live-Kosten gesamt 0,2180 USD** (Budget ≤ 0,50 USD).

### 2.1 Versionen und Abhängigkeiten (Schritt 1)

| | alt | neu |
|---|---|---|
| `@anthropic-ai/claude-agent-sdk` | 0.3.335 | **0.3.341** (exakt) |
| `claudeCodeVersion` (Manifest) | 2.1.335 | **2.1.341** |
| `claude` installiert / in Fixtures | 2.1.337 / 2.1.337 | 2.1.346 / 2.1.346 |
| `engines.node` des SDK | `>=18.14.0` | unverändert |

- Registry-Zeit bestätigt: 0.3.341 vom 09.12.2026 18:21:44 UTC, am 13.12.2026 tagsüber noch jünger als 4 Tage; zugelassen
  nur über den Eintrag des Koordinators unter `minimumReleaseAgeExclude` (ADR-322, nicht geändert). Neuere Versionen
  0.3.345 (10.12.) und 0.3.346 (11.12.) sind ebenfalls jünger als 4 Tage. `pnpm add -E
  @anthropic-ai/claude-agent-sdk@0.3.341` ohne `--config.minimumReleaseAge…`, danach `pnpm install --frozen-lockfile` ok.
- Lockfile: nur der SDK-Eintrag (Specifier, Version, Integrity); keine neuen transitiven Pakete.
- Peer-Ranges unverändert und erfüllt: `zod ^4.0.0` (4.6.7), `@anthropic-ai/sdk >=0.93.0` (1.18.0),
  `@modelcontextprotocol/sdk ^1.29.0` (1.32.2).
- `optionalDependencies`: dieselben 8 Plattform-Pakete; `ignoredOptionalDependencies` greift, keine
  `claude-agent-sdk-*`-Binaries in `node_modules`.
- pnpm meldet zwei bekannte Hinweise: `ignoredOptionalDependencies` ist ab pnpm 13 veraltet, `eslint` 9.39.5 ist als
  deprecated markiert. Beides nicht Teil dieses Laufs.
- `pnpm preflight --home=<Temp>`: `agent sdk … 0.3.341 (expects claude >= 2.1.341)`, Login `claude.ai`/`firstParty`,
  Ergebnis OK (0 Fehler, 0 Warnungen; das CLI-Profil steht schon auf 2.1.346).
- **Stabiler Kanal (so entschieden):** `claude` steht im stabilen Kanal bei 2.1.332, also unter `claudeCodeVersion`
  2.1.341. Wer ihn nutzt, sieht nach diesem Upgrade „zu alt“ (C.7). Festgehalten, nicht geändert.

### 2.2 Typ-Änderungen und Anpassungen (Schritt 2)

- `tsc -b` grün ohne Änderung. `sdk.d.ts`: ≈ 250 geänderte Zeilen, überwiegend neue Optionen und Doku-Kommentare.
  `sdk-tools.d.ts`: `ClaudeDesign` entfernt, Bash-Eingabe neu `allowed_domains`.
- Neu in den Typen: `Options.askWhenAutoModeCannotCheck`; `CanUseTool`-Option `autoModeUnchecked`;
  `SDKPermissionDenial.auto_mode_unchecked` (`no_check_in_session` | `no_verdict`); `SDKTaskNotificationMessage.reason`
  (`worker_restart` | `unfinished_at_resume`) mit `task_type`; `PermissionDecisionClassification` `config`; Startgrund
  `org_signin_ended`; `rename_session.source` `model`; Sandbox `credentials.preset`; Settings `customHeadersHelper`,
  `lockedEffortLevel`; `resumes_deferred_tool`; MCP-Server-Status mit `built_in`.
- Die tolerant gelesenen Felder und internen Methoden sind **weiter untypisiert** bzw. vorhanden (`command_lifecycle`,
  `system/session_title_changed`, `autocompactSource`, `enableRemoteControl`, `getSettings` …). `PermissionUpdate`,
  `PermissionMode`, `EffortLevel`, `PermissionResult` unverändert (`types.test.ts` grün).
- **Anpassungen an der SDK-Grenze** (je mit Test):
  1. `backend/sdkOptions.ts`: Sessions setzen **`askWhenAutoModeCannotCheck: true`** (Auftrag). Ein Aufruf, den der
     Auto-Modus nicht prüfen kann, wird damit eine Entscheidung statt eines Fehlers, der den Lauf beendet.
     Plan-Reviews und Logins setzen es nicht (`sdkOptions.test.ts`: fester Wert in den Basis-Optionen, fehlt beim
     Plan-Review).
  2. `backend/permissionRequest.ts`: liest `autoModeUnchecked` tolerant. Ist es gesetzt, bietet die Karte nichts
     Dauerhaftes an (`suggestions: []`, `suppressAlwaysAllowRule: true`), weil die CLI Regel-Updates zu einem solchen
     Erlauben verwirft; „Immer erlauben“ wäre eine leere Zusage. `raw` behält das Flag (`permissionRequest.test.ts`).
  3. `sessions/normalizer/{sdk-schemas,live}.ts`: `task_notification.task_type` (nur bei `unfinished_at_resume`) wird
     gelesen und als Typ übernommen, wenn die Task sonst keinen hat (kein `task_started` nach dem Resume); ein Typ aus
     `task_started` bleibt. Fünf neue Tests in `live.test.ts` (dazu `aborted`, `auto_mode_unchecked`, `plugin_errors`
     ohne `unknownCounts`). `history/parse.test.ts`: `api-request-route` im Transkript wird übersprungen.
- Neuer Startgrund `org_signin_ended` landet über den Fallback bei `CLAUDE_STARTUP_FAILED` (mit `params.reason`).
- Nachgezogen: Versionskommentare (`sdk-schemas.ts`, `permissionRequest.ts`, `resolveClaude.ts`, `types.test.ts`,
  `fake/defaults.ts`), Manifest-Test `resolveClaude.test.ts` (0.3.341 / 2.1.341), **`FAKE_CLAUDE_VERSION` 2.1.341**,
  `SDK_VERSION` der E2E-Pakete, `CLAUDE.md` „Stack“, der Kommentar in `pnpm-workspace.yaml`, Kopf von
  `test/fixtures/sdk/README.md`.

### 2.3 Aufnahme und Snapshot-Diff (Schritte 3–5)

- **Vor** der Aufnahme mit den alten Fixtures: `pnpm check` grün (671 Testdateien, 9968 Tests, 47 übersprungen).
- `PARALLAX_LIVE=1 PARALLAX_RECORD_BUDGET_USD=0.4 pnpm record all` (Stamp `20261213-162759`, `--stats` vorher 0):
  10 Sessions, 28 `result`s, 55 `num_turns`, 49 Assistant-Message-IDs, alle ok, 0 Waisen. 11 Fixtures neu,
  `interrupt-requesting` bleibt die Aufnahme aus WP-01 (0.3.296 / 2.1.300).
- Stichprobe auf persönliche Daten: kein Nutzername, Rechnername, Benutzerpfad oder E-Mail-Klartext. Platzhalter:
  `<HOME>` 182, `<SCRATCH>` 301, `<EMAIL>`/`<ORG>` je 2, `<SIGNATURE>` 34, `<ACCOUNT_ID>` 79. `fixtures.test.ts` und
  `public-check` (in `pnpm test`) grün.
- **Rohdaten je Fixture** (Message-Typen und Schlüssel, alt gegen neu): **kein neuer Message-Typ.** Neue Schlüssel:
  `rate_limit_event.rate_limit_info.fastWeeklyPace`; `user.tool_result_meta[].call_ended`; `wire_tool_inputs.*.timeout`;
  `system/task_started.accepts_messages`, `background_tasks_changed.tasks[].accepts_messages`;
  `system/task_notification.report_message_uuids`; `initializationResult()` `work_in_flight`, `host_worded_asks`,
  `host_worded_ask_rules`, `stored_login_organization_uuid` (bereinigt als `<ACCOUNT_ID>`). Einträge `ai-title` fehlen
  jetzt im Transkript (live kommt `session_title_changed` unverändert); `api-request-route` steht in den Transkripten
  (12×, schon mit 2.1.337). Im Resume ist `init.mcp_servers` leer (Zeitpunkt, kein Fehler). `autoModeUnchecked`,
  `plugin_errors` und `unfinished_at_resume` kamen nicht vor; `aborted` einmal in `interrupt` (wie bisher).
- **Snapshot-Diff:** 28 Datei-Snapshots aktualisiert (`normalizer/__snapshots__/{live,history,context}`,
  `status/__snapshots__`). Strukturvergleich je Fixture (Timeline-Ereignisarten, Signale, Item-Arten, Tool-Name und
  -Status, Turn-Ergebnisse, Detail- und `init`-Schlüssel, `unknownCounts`/`ignoredCounts`, Status-Übergänge,
  Context-Kategorien): **keine Normalizer-Lücke**, Status-Übergänge und Turn-Ergebnisse überall gleich, synthetische
  Snapshots unverändert. Die Unterschiede sind Modellvarianz:
  - `interrupt`, `permissions-rules`: je ein `thinking` weniger.
  - `permissions` (live/history): ein `thinking` mehr, ein `Read` vor dem `Edit`; die erneute Nachfrage nach „Immer
    erlauben (Session)“ wie bisher (Findings Punkt 3).
  - `plan-mode`: eine API-Antwort mehr beim Planen (Sonnet), zwei `context_estimate` mehr; neue Plan-Datei.
  - Übrige Live-Snapshots, alle Verlaufs-, Context- und Status-Snapshots strukturell gleich (nur IDs, Zeiten, Texte).
    Context für Haiku weiter 400 000 / `autocompactSource: 'experiment'` (wie 2.1.337).
- Testanpassungen nur an aufgezeichneten Werten (Session-/Tool-/Agent-IDs, `seq`-Belege, Message-Anzahl, Plan-Datei,
  Titel, `lastModified`, CLI-Version, Korrelations-ID) in 8 Testdateien: `backend/fake/{history,testing}.test.ts`,
  `backend/fakeBackend.test.ts`, `backend/history/parse.test.ts`, `sessions/{brokerRules,mirror}.test.ts`,
  `sessions/{engine,fixtures}.integration.test.ts`.
- `FAKE_MODELS` (`fake/defaults.ts`) bildet `supportedModels()` aus `auth-probe` exakt nach (`testing.test.ts`): die
  Zeilen mit voller Modell-ID tragen jetzt dieselben Beschreibungen wie die Alias-Zeilen (neu als Konstanten
  `EVERYDAY`, `HARDEST`, `SIMPLER`).
- `init`: gleiche Schlüssel und Werkzeuge (41); Capabilities neu `rewind_replaces_restart_v1`,
  `draft_activity_no_model_request_v1`; Slash-Command `anthropic-skills:artifact-emulator` entfällt. `TodoWrite`/`TaskCreate` fehlen weiter in `init.tools`.

### 2.4 `unknownCounts` und Validierungs-Drops (Schritt 6)

- `unknownCounts` ist in allen Live-, Verlaufs- und Context-Snapshots und im Live-Smoke `{}`; **keine neuen
  Schlüssel**. `ignoredCounts` unverändert (`queue-priority` `user/replay` 4). Neue Felder (2.3) zählen nicht, weil der
  Normalizer unbekannte Felder still übergeht.
- Validierungs-Drops: **0** (beide Live-Specs, `--validate=log`, Server-Logs ohne `warn`/`error`-Zeilen).

### 2.5 Live-Smoke (Schritt 7) und Kosten

- `PARALLAX_LIVE=1 PARALLAX_LIVE_BUDGET_USD=0.1 pnpm e2e e2e/live`: **7/7** in 1,2 min (inkl. Build); `live.spec.ts`
  6/6, `worktree-findings.spec.ts` 1/1. `plan-review`/`plan-workflow` übersprungen (eigene Schalter).

| Lauf | Sessions | `result`s | USD |
|---|---|---|---|
| Aufnahme, `claude-haiku-5-5` | 10 | 28 | 0,0501 |
| Aufnahme, `claude-sonnet-5-5` (Plan-Modus, bekannt) | – | – | 0,1518 |
| Live-Smoke `live.spec.ts` (6/6) | 1 | – | 0,0093 |
| Live-Smoke `worktree-findings.spec.ts` (1/1) | 1 | – | 0,0068 |
| **Summe** | **12** | | **0,2180** |

### 2.6 Rückbau

Gelöscht wurde nur, was nachweislich aus den eigenen Läufen stammt (Nachweis: `cwd` in den Transkripten, Session-IDs
aus `spike-state.json` bzw. `live-run.json` und dem Transkriptnamen).
- Scratch-Ordner der Aufnahme (nicht im Repo); `%TEMP%\parallax-live-e2e-*` hatten die Specs selbst entfernt.
- `~/.claude/projects/` (12 Ordner): die 9 Szenario-Ordner `…-parallax-spike-20261213-162759-work-*` und die
  Smoke-Ordner `…-parallax-live-e2e-<id>-01-permission`, `…-<id>-01-worktree`, `…-<id>-01-worktree--claude-worktrees-live-wt`.
- `%TEMP%\claude\<hash>` (12 Ordner): je nur eigene Session-IDs.
- **Nicht gelöscht**, nur aufgeführt: die Plan-Datei `~/.claude/plans/plan-how-to-create-streamed-pelican.md` (Szenario
  `plan-mode`) und zwei Projekteinträge der CLI in `~/.claude.json` (`…/parallax-spike-20261213-162759/work/clear-rename`,
  `…/parallax-live-e2e-<id>/01-worktree`).
- `.recordings/20261213-162759/` (Rohdaten) und `spike-state.json` bleiben git-ignoriert im Worktree.
- Prozesse: keine eigenen `claude.exe`, Chrome- oder Server-Prozesse übrig.

### 2.7 Neue SDK-Fähigkeiten 0.3.336 … 0.3.341 (nur notiert, nicht eingebaut)

- **Auto-Modus ohne Prüfung:** `askWhenAutoModeCannotCheck` ist eingebaut (2.2); offen bleibt, der Karte zu zeigen, dass
  die Sicherheitsprüfung fehlte (`autoModeUnchecked` steht nur in `raw`), und `permission_denials[].auto_mode_unchecked`
  anzuzeigen.
- **`acceptEdits` deckt `mv` nicht mehr ab** (0.3.340): der Aufruf geht an `canUseTool` und erscheint in Parallax als
  normale Entscheidung. Keine Code-Änderung nötig; Nutzer sehen im Modus „Änderungen annehmen“ künftig Karten für `mv`.
- **MCP-Peer** (0.3.340): `@modelcontextprotocol/sdk` ist als Peer veraltet und soll durch `@modelcontextprotocol/server
  ^2.3.0` ersetzt werden; die Range ist in 0.3.341 noch `^1.29.0`. Parallax deklariert das Paket, importiert es aber nicht.
- **Tasks:** `task_notification.reason` `worker_restart` (Worker neu gestartet) und `unfinished_at_resume` (beim Resume
  unfertig); `accepts_messages` an Tasks, `report_message_uuids` an Benachrichtigungen.
- **Abbruch:** `aborted: true` an Assistant-Nachrichten jetzt auch nach einem Verbindungsabbruch (0.3.339).
- **Plugins:** `system/init.plugin_errors` mit `managed_lock` und `path`.
- **Entscheidungen:** `PermissionDecisionClassification` `config`; `resumes_deferred_tool`.
- **Settings/Umgebung:** `customHeadersHelper`, `lockedEffortLevel`, Sandbox `credentials.preset`,
  `CLAUDE_CODE_ENABLE_BG_SHELL_PRESSURE_REAP` (Hintergrund-Shells unter Speicherdruck beenden).
- **Sonstiges:** Startgrund `org_signin_ended`; `rename_session.source` `model`; MCP-Server `built_in`;
  `initializationResult().work_in_flight`; Nutzungsfenster `fastWeeklyPace`; Bash `allowed_domains`.

### 2.8 Checks

- Nach der Neuaufzeichnung, nacheinander mit niedriger Priorität: `pnpm check` grün (typecheck, lint; 671 Testdateien,
  9968 Tests, 47 übersprungen), `pnpm build` grün, `pnpm e2e` (FakeBackend) grün (146 bestanden, 8,5 min).

### 2.9 Wünsche an den Koordinator

- `/claude-update`: das Profil nennt die SDK-Version; erwartete Abweichungen gegen 2.1.346 bei Capabilities (2.3),
  den Beschreibungen in `supportedModels` und den neuen Schlüsseln in `initializationResult()`.
- Optional (Contract): `autoModeUnchecked` bis zur Entscheidungskarte führen (Hinweis „nicht geprüft“).
- Optional (Contract): eigener Fehlercode mit Hinweis für `org_signin_ended` (oder Zuordnung zu `CLAUDE_AUTH_FAILED`).
- Optional: Plan-Review mit `decisionClassification: 'config'` melden.
- Follow-ups für `docs/backlog.md`: MCP-Peer beim nächsten Upgrade prüfen (2.7); `ignoredOptionalDependencies` vor pnpm
  13 umstellen; den Eintrag unter `minimumReleaseAgeExclude` nach dem 13.12.2026, 18:21:44 UTC entfernen; die Demodaten
  in `src/web/features/composer/demo/data.ts` tragen noch die alten Modellbeschreibungen (fremder Besitz, nicht geändert).
- Nicht geprüft (kein Teil dieses Laufs): die Punkte „Nach WP-61 bei jedem CLI-Upgrade prüfen“ mit eigenem Live-Fall und
  die Form von `getSettings()` (WP-73).
