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

(folgt)
