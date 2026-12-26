# SDK-0.3.355 – Agent SDK 0.3.341 → 0.3.355

**Auftrag (Nutzer 26.12.2026):** Abhängigkeiten heben (`docs/wp/DEPS-2026-12.md` §7) und das Agent SDK auf 0.3.355, dafür
echte Läufe bis 0,50 USD. Branch `feature/deps-2026-12-3`, Koordinator. Ablauf: `docs/sdk-upgrade.md` Stufe 2.

## 1 Versionen
- 0.3.355 (22.12.2026) war 4,2 Tage alt, die neueste Version nach der 4-Tage-Regel. `claudeCodeVersion` ist 2.1.355,
  installiert ist 2.1.358. Der stabile Kanal steht bei 2.1.352: Wer ihn nutzt, sieht „zu alt“ (so entschieden).
- Peer-Bereiche unverändert (`@modelcontextprotocol/sdk ^1.29.0`; der Wechsel auf `@modelcontextprotocol/server` kam noch
  nicht). Keine Plattform-Binaries in `node_modules`.

## 2 Änderungen
- **An der SDK-Grenze keine:** Typecheck und die Tests mit den alten Aufnahmen waren ohne Anpassung grün.
- `FAKE_MODELS` nach der neuen Aufnahme: `opus` und `sonnet` sind 5.6, die 5.5-Zeilen stehen dahinter, Sonnet 4.6 entfällt.
- `hosts/service.ts`: `hosts.remove` wartet, bis eine gerade bestätigte Meldung an den anderen Rechner fertig verbucht ist.
  Vorher konnte das Entfernen in diesen Millisekunden „nicht benachrichtigt“ melden (Test in `hosts/coupling.test.ts`
  gelegentlich rot: mit `ws` 8.23.4 in 3 von 20 Läufen; danach 14 von 14 grün).
- Zwei Tests ohne feste Zeiten: `secure/identityStore.test.ts`, `hosts/coupling.test.ts` („in the middle of their set-up“).
- `e2e/live/live.spec.ts`: Ein Turn gilt auch als beendet, wenn Haiku ihn mit einer Frage im Text schließt (WP-159).

## 3 Aufnahme und Vergleich
- `record all`: 10 Sessions, 11 Fixtures neu, keine privaten Daten. **Kein neuer Message-Typ**, `unknownCounts` leer.
- Neue Felder, alle still übergangen: `rate_limit_info.usageScopes` (statt `fastWeeklyPace`), `wakes_on_message` an Tasks,
  `tool_calls` am Ergebnis, `tool_result_meta[].parts` und `.write_kind`, `commands[].source`; im Transkript die Einträge
  `call-started` und `declined-call`.
- Snapshots: nur Modellvarianz (Anzahl `thinking` und `context_estimate`; im Plan-Modus ein `Edit` statt eines `Write`).

## 4 Verhalten von `claude`, das Nutzer merken
- „Änderungen annehmen“ fragt bei Bash-Befehlen mit `$`, Klammern, Kommentaren, Zuweisungen oder Zeilenumbrüchen nach
  (0.3.347).
- Befehle mit langem `sleep` laufen und wandern beim Zeitlimit in den Hintergrund (0.3.349).
- `settingsDelivery` ohne Wert ist veraltet, künftig gilt `'initialize'`. Heute bleibt es bei `argv` (Backlog).

## 5 Live geprüft
| Lauf | Ergebnis | USD |
|---|---|---|
| Aufnahme | 10/10 | 0,2083 |
| Live-Smoke, erster Lauf | 1 Fall rot (Test, §2), Worktree-Fall grün | 0,0097 + Worktree-Fall (nicht ausgelesen, zuletzt 0,007) |
| `cli-check` mit Live-Smoke 6/6 | 3 Abweichungen, nur neue und entfallene Namen; Profil übernommen | 0,0078 |
| Werkzeug „Session starten“ nachgereicht (`setMcpServers`) | kommt an, fragt auch im Auto-Modus nach | 0,0057 |

Zusammen etwa 0,24 USD. Eigene Transkripte, Task- und Scratch-Ordner sind gelöscht. Geblieben: die Plan-Datei
`plan-how-to-create-delightful-pond.md` unter `~/.claude/plans/` und Projekteinträge der CLI in `~/.claude.json`.
