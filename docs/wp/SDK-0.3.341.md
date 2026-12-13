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

(folgt)
