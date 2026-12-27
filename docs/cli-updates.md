# `claude`-Updates – Protokoll

Eine Zeile je `pnpm cli-check --accept` (WP-62; Ablauf: Skill `/claude-update`, `docs/sdk-upgrade.md`
„Stufe 1: Kurz-Check“). Die Zeilen schreibt das Skript, das Profil steht in
`src/server/claude/cli-profile.json`.

| Datum | `claude` alt → neu | SDK | Ergebnis | Kosten (USD) |
|---|---|---|---|---|
| 2026-11-12 | – → 2.1.322 | 0.3.322 | erstes Profil (WP-62) | 0,0107 |
| 2026-11-13 | 2.1.322 → 2.1.323 | 0.3.322 | 1 Abweichung, akzeptiert | 0,0107 |
| 2026-11-13 | 2.1.323 → 2.1.323 | 0.3.322 | grün, 15 neue Proben aus WP-64…67 erstmals live (`feature/ux-feedback`) | 0,0075 |
| 2026-11-13 | 2.1.323 → 2.1.323 | 0.3.322 | grün, Proben aus WP-70 (Anmelde-Methoden nur Existenz, Ausgabestil-Rundlauf) erstmals live (`feature/ux-feedback`) | 0,0106 |
| 2026-12-02 | 2.1.323 → 2.1.333 | 0.3.327 | 4 Abweichungen, akzeptiert | 0,0073 |
| 2026-12-07 | 2.1.333 → 2.1.337 | 0.3.335 | 1 Abweichung, akzeptiert | 0,0075 |
| 2026-12-13 | 2.1.337 → 2.1.346 | 0.3.335 | 2 Abweichungen, akzeptiert | 0,0113 |
| 2026-12-13 | 2.1.346 → 2.1.346 | 0.3.341 | 1 Abweichung, akzeptiert | 0,0074 |
| 2026-12-26 | 2.1.346 → 2.1.358 | 0.3.355 | 3 Abweichungen, akzeptiert | 0,0078 |
| 2026-12-27 | 2.1.358 → 2.1.358 | 0.3.355 | 3 Abweichungen, akzeptiert | 0,0281 |
