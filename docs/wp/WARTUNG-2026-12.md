# WARTUNG-2026-12 – Wartung und kleine Fehler

Koordinator, 13.12.2026. Vorhaben `feature/wartung-2026-12` von `main`.

## 1. Auftrag

Der Nutzer hat am 13.12.2026 „Wartung + kleine Fehler“ gewählt. Neue Funktionen kommen jetzt nicht; die Ideen bleiben
im Backlog. Entscheidungen:

- Das Agent SDK geht auf **0.3.341**. Das ist die neueste Version, die am Abend des 13.12. älter als 4 Tage ist. Sie
  braucht `claude` ≥ 2.1.341.
- Der Koordinator darf `claude update` ausführen.
- Das SDK-Upgrade darf live laufen: Haiku, Abo-Login, **≤ 0,50 USD**, Aufnahme und Live-Smoke.
- Die Abhängigkeiten laufen nach der 4-Tage-Regel.
- Dazu kommen die kleinen Fehler aus `docs/backlog.md` §4: Rechteprüfung beim Speichern von Einstellungen und die
  Nachzügler aus WP-161.

## 2. `claude` 2.1.337 → 2.1.346

`claude update`, danach der Kurz-Check (`/claude-update`) über `fix/cli-2.1.346` nach `main` (`08d5135`):

- Live-Smoke 6/6, Kosten 0,0113 USD.
- Es gab nur zwei Abweichungen, beide ohne Bedeutung für Parallax:
  - neue Capabilities `draft_activity_no_model_request_v1` und `rewind_replaces_restart_v1`;
  - neue Schlüssel in `initializationResult()`: `host_worded_ask_rules`, `host_worded_asks` und `work_in_flight`.
- Der Rückbau hat nichts stehen lassen.

## 3. Kleine Fehler

- **Einstellungen an einen anderen Rechner** (WP-149): `updateSettings` (`web/state/settings.ts`) prüft jetzt vorher
  `canSendTo`, wie `sendHostCommand` (ADR-208, fail closed).
  - Unterhalb der Stufe `manage` lehnt es mit `REMOTE_NOT_ALLOWED` ab, ohne zu senden.
  - Es ändert dabei nichts, auch nicht lokal. Bisher setzte es den Wert erst optimistisch und nahm ihn nach der
    Ablehnung des anderen Rechners zurück.
- **Meldung „zu spät“ beim Serverstart** (WP-161a): Meldungen geplanter Nachrichten aus der ersten Minute nach dem
  Start warten jetzt wie die Plan-Meldungen auf ein Fenster oder einen Beobachter.
  - Das Halten steckt im gemeinsamen Helfer `sessions/lib/noticeHold.ts`. Ihn nutzen `schedules/notices.ts` und
    `sessions/manager.ts`.
  - Eine Meldung, deren Session inzwischen entfernt wurde, fällt weg.
- **`EngineHarness.close()` hing** (WP-161a): Bei offener Entscheidung und eingereihtem Prompt beendet der Shutdown nur
  den Prozessbaum (CR-06) und wartet auf das Ende des Prozesses.
  - Der `killProcessTree` des Harness hat den Aufruf bisher nur notiert, deshalb endete die Fake-CLI nie.
  - Jetzt beendet er bei `close()` und `restart()` die passende Fake-Session (`FakeSessionHandle.kill()`).
  - Vorher bleiben Kills reine Aufzeichnungen; das erwarten bestehende Tests.
  - Der Test „offene Entscheidung“ in `laterPrompts.integration.test.ts` braucht die Antwort vor dem Ende nicht mehr.
- **Sperre des Dialogs „Pläne“ beim Aufräumen** (WP-161c) ist jetzt getestet: kein ×, Esc und ein Druck außerhalb
  schließen nicht.
  - Dafür darf `onCommand` des FakeHost ein Promise liefern; das Ack geht raus, sobald es erfüllt ist.
  - Die Worktree-Befehle bleiben im FakeHost bewusst `NOT_IMPLEMENTED`. Tests und Playground nehmen wie bisher
    `demoWorktreeCommands`.
- Aus dem Backlog gestrichen: die angeblich nicht Prettier-sauberen Dateien. Sie sind inzwischen sauber.

## 4. Abhängigkeiten

Lauf und Ergebnis: `docs/wp/DEPS-2026-12.md` §6.

## 5. Agent SDK 0.3.335 → 0.3.341

Auftrag und Ergebnis: `docs/wp/SDK-0.3.341.md`.

- Vorgezogen auf Wunsch des Nutzers, wenige Stunden vor Ablauf der 4 Tage. Dafür steht genau diese Version unter
  `minimumReleaseAgeExclude` (ADR-322). Den Eintrag hat der Koordinator am 13.12.2026 um 20:01 UTC entfernt, nach
  Ablauf der 4 Tage; `pnpm install --frozen-lockfile` prüft seitdem wieder jeden Eintrag ohne Ausnahme.
- Der Subagent hat das Upgrade mit Live-Aufnahme und Live-Smoke durchgezogen; Kosten 0,2180 USD.
  `askWhenAutoModeCannotCheck: true` ist eingeschaltet. Eine Aktion, die der Auto-Modus nicht prüfen konnte, kommt
  damit als Entscheidung, ohne dauerhafte Regelvorschläge.
- Danach Kurz-Check mit dem neuen SDK: Live-Smoke 6/6, 0,0074 USD. Einzige Abweichung ist der neue Schlüssel
  `stored_login_organization_uuid` in `initializationResult()`; das Profil ist übernommen.
- Die Demodaten des Composers (`composer/demo/data.ts`) tragen jetzt die Modellbeschreibungen von CLI 2.1.346.
