# Backlog – offene Punkte des ganzen Projekts

Die eine Liste aller offenen Follow-ups, Prüfungen und zurückgestellten Ideen (seit 05.12.2026, WP-148). Sie
ersetzt die verstreuten Abschnitte „Follow-ups“, „Offen“ und „Zurückgestellt“ in `docs/wp/*`. Diese bleiben als
Geschichte stehen, gelten aber nicht mehr als offen.

**Pflege (Koordinator):**
- Ein neuer offener Punkt, etwa aus „FOLLOW-UPS“ im Bericht eines Subagenten oder aus einem Review, kommt hierher. Im
  WP-Dokument genügt dann ein Verweis.
- Erledigte Punkte werden gelöscht; der Nachweis steht im WP-Dokument, im CHANGELOG und in git. Gestrichene Punkte
  bleiben mit Datum und Grund unter „Gestrichen“.
- Jede Zeile nennt die Quelle (WP oder Dokument), damit die Einzelheiten auffindbar bleiben.

## 1. Terminiert
- **`standardwebhooks` 1.4.2 ab 08.12.2026 16:26 UTC:** den Block `overrides` (`standardwebhooks: 1.3.0`) aus
  `pnpm-workspace.yaml` entfernen und `pnpm update` laufen lassen; 1.4.2 kommt ohne `@stablelib/ed25519`
  (GHSA-x3ff-w252-2g7j, mittel, nicht erreichbar). `pnpm audit` muss danach leer bleiben (DEPS-2026-12 §5).
- **ESLint 10:** sobald `eslint-plugin-react` es unterstützt; ESLint 9 bekommt keine Sicherheitsfixes mehr. Ersatz
  prüfen, falls es dauert: `react/jsx-no-literals` trägt die i18n-Regel (DEPS-2026-11 §5).
- **TypeScript 7:** sobald `typescript-eslint` es unterstützt (WP-00, DEPS-2026-11 §5).
- **Nächster Lauf der Abhängigkeiten** nach `docs/wp/DEPS-2026-11.md` §1 (Regel seit ADR-307: nur Versionen älter als
  4 Tage, pnpm prüft selbst).

## 2. Wartet auf den Nutzer (Live- und Sichtprüfungen)
- **Live-Abnahme unter Ubuntu** mit Desktop und im Server-Modus, dazu das CLI-Profil live unter Linux
  (`docs/wp/WP-109.md` §6) – auf Wunsch des Nutzers später.
- **Alte Checklisten, vorsortiert:** `docs/wp/WP-158.md` §1 – 24 Punkte zum Abhaken (davon 3 optional), etwa eine
  Stunde. Ersetzt WP-41 §2.6, `docs/wp/CHROME.md` §4.6 und WP-61 §2.7; Überholtes und per Test Abgedecktes steht dort
  in §2.
- **Alt+Umschalt+Ziffer** (Favoriten) mit mehreren Tastaturlayouts (WP-119).
- **`opusplan` und `modelPicker`** auf dem Rechner, auf dem der Fehler auffiel (WP-73).
- **Im Alltag beobachten, live nicht geprüft:** Titel nach `/clear` (WP-143), Kopfzeile mit Task-Chips (WP-147), Strg+B,
  „Zurückholen“, Seitenfrage während eines Werkzeugs, MCP-Aktionen (WP-69…71), Modell in der Fußzeile (WP-74),
  Übersetzungen von `peer_message_hold` an echten Daten (WP-95); stiller Wächter-Toast mit zwei echten Rechnern
  (WP-150), Profile und Updates eines verwalteten Rechners (WP-149).
- **Startfehler mit Grund** (WP-156 §4): einmal live, ohne Modellaufruf, eine Session mit unbekannter Session-ID
  fortsetzen → `CLAUDE_RESUME_NOT_FOUND` statt „Prozess unerwartet beendet“.
- **Optional:** Elicitation mit einem echten MCP-Server, Formular und URL (WP-112 §4, WP-117); fremder
  `parallax:`-Schlüssel, fremde `Parallax.lnk`, getrenntes Netzlaufwerk im Ordner-Browser (CODE-REVIEW-2-S2); WP61-01
  und WP61-03 erneut (CODE-REVIEW-3-S).

## 3. Zurückgestellt (Entscheidung des Nutzers)
- **OpenCode als zweites Backend** (`docs/wp/MACHBARKEIT-OPENCODE.md`), ganz hinten.
- **„Änderungen zurückdrehen“:** Datei-Checkpoints der CLI (`enableFileCheckpointing`/`rewindFiles`, WP-50 §8).
- **Unbeantwortete Fragen der CLI** (`ask_user_question_unanswered_v1`, braucht eine Contract-Änderung und eine
  Live-Aufnahme, WP-50 §8) und **Dialoge der CLI** (`request_user_dialog`, z. B. beim Refusal-Fallback, WP-95).
- **Karte für `Workflow`:** Das Werkzeug `Workflow` von Claude Code startet ein Skript, das viele Subagenten in Phasen
  laufen lässt (etwa ein Review über mehrere Dimensionen). Heute steht es im Transkript als gewöhnlicher Schritt; die
  Kopfzeile zeigt den laufenden Workflow seit WP-147 als Chip. Eine eigene Karte (Phasen, Agenten, Fortschritt) lohnt
  laut ADR-276 erst, wenn Parallax Workflows auch steuert (WP-129 §7.4, WP-130). Offen: Entscheidung des Nutzers.

## 4. Weitere Notizen (klein, nicht priorisiert)
- SDK 0.3.335: Die WP-61-Fälle und `getSettings()` mit CLI 2.1.337 sind nicht live geprüft (SDK-0.3.335 §2.9).
- Rechnerweite `NPM_CONFIG_*`/`PNPM_HOME` in Sessions erhalten (Firmen-Mirror)? Heute nur über `${env:NAME}` im Profil
  (WP-11).
- `DecisionStore.hasPlan(entryId, version)` (nur `stat`), damit `plan.list` nach einem Neustart keine Plantexte liest
  (CODE-REVIEW-3-S, Contract-Wunsch).
- `regKeyReader` nach `src/server/lib/registry.ts` (CODE-REVIEW-2-S2).
- `ui/dropdown-menu.tsx`: `pointerdown` auf den eigenen Trigger ignorieren, damit „…“ auch während der Exit-Animation
  öffnet; virtua holt evtl. einen Nutzer-Scroll in den ersten ~150 ms zurück (FIX-E2E-EDGE157 §4.5).
- Multi-Host: `link.open` öffnet den Link auf dem Rechner des Hosts – für entfernte Hosts zuerst „Link kopieren“ anbieten;
  ein neuer Ausgabestil erreicht andere Sessions desselben Projekts erst mit ihrem nächsten `init` (WP-70 §3.7).
- Vorschau fremder Nachrichten mit `peer.body` und Absendername; `scheduled-trigger` heißt ebenfalls „Automatische
  Meldung“ (WP-72 §3).
- Entwürfe: Absturz innerhalb der 500 ms Entprellung verliert die letzte Änderung (WP-77 §6).
- Viele schnelle Ops eines fremden Rechners könnten den Client-Store fluten; bisher begrenzt nur der Server die Rate
  (WP-82).
- Update: Schema-Hash-Drift nach einem zod-Update normalisieren (WP-87 §3 Nr. 8); nicht per E2E abgedeckt: abgebrochener
  Download, `UPDATE_INVALID_SIGNATURE`, `UPDATE_DOWNGRADE_BLOCKED`, `UPDATE_NODE_TOO_OLD` (WP-89e §6).
- Elicitation: Server-Text `unsupported` ist Englisch (bräuchte Grund-Codes); Feldschlüssel `__proto__` übersteht
  `z.record` nicht (WP-116 §4).
- Tests, die Punkte aus WP-158 §1 überflüssig machen würden: Wiederherstellen einer gelöschten Datei mit gleichem
  Änderungsdatum (`files/state/file-document.ts`, N13); E2E mit gemessenen Kästen für Pfad-Enden und gekürzte Pfade
  (WP41-02, N16; Muster `e2e/wp147-header.spec.ts`).
- Präsenz ist um 250 ms entprellt: Wer schneller weg- und zurückwechselt, behält „ungelesen“ (WP-117).
- Agent- und Plan-Karten zeigen den Prüfhinweis der CLI nicht (WP-95).
- Kontrast-Wächter als Test (Vitest lädt kein CSS, FIX-R5-F4); `Storage.prototype`-Spies in happy-dom wirkungslos
  nach dem ersten Zugriff – mögliche falsch grüne Tests in `SidePanelHost.test.tsx`, `SidebarFrame.test.tsx`
  (FIX-R5-F4).
- `processInfo`/`childProcesses` mit 20 s Default: unter Last als „kein Prozess“ gelesen (FLAKES, WP-11).
- Ein Turn, den die CLI selbst startet, gilt bis zu seinem ersten neuen Item nicht als laufend (Composer-Knöpfe);
  sauber ginge es mit `StatusFacts.turnActive` (Contract, ADR-159).
- „Mehrere Rechner“ (Rolle, Kopplung lösen, Schlüssel erneuern, Protokoll) auf einem verwalteten Rechner bearbeiten:
  der Server erlaubt es bei `manage`, die Einstellungsseite zeigt den Abschnitt dort nicht (WP-148 §3).
- Stufe eines Rechners aus `hello.access` statt `remoteAccess.peer.level` lesen; der Store hält sie bisher nicht
  (WP-107 §5, WP-149).
- `updateSettings` schickt `settings.update` an einen anderen Rechner ohne Prüfung `canSendTo` (WP-149).
- Profil-Entwurf (`profiles/lib/draft.ts`) prüft doppelte Env-Namen und den Hinweis zu `claude.exe` auch für Linux nach
  den Windows-Regeln (seit WP-104, WP-149).
- Ein nach einem Neustart wiederhergestellter Start-Prompt zeigt immer „Setup unterbrochen“, auch wenn das Setup vorher
  schon gescheitert war (`Entry.pendingStart` hält keinen Exit-Code, WP-151s).
- `readTail` mit `MAX_SAFE_INTEGER` (`sessions/external.ts`, `sideQuestions.ts`) liest weiter die ganze Datei; der
  Contract nennt keine engere Grenze (WP-151s).
- Nicht Prettier-sauber, schon vor WP-151: `worktrees/WorktreeNotice.test.tsx`, `lib/activity{,.test}.ts`.
- Plan-Datei-Scan steht im Web (`decisions/lib/plan-file.ts`) und im Server (`detailTracker.ts`) – eine gemeinsame
  Regel bräuchte ein Modul in `src/shared`, Nutzen klein (FIX-R5 §3).
- Englische Texte selten genutzter Features in eigene, nachgeladene Namensräume (Muster WP-67); `de` lädt schon nach.
- Fließtext-Pfade: bekannte Grenzen des Erkenners (Ordner mit „Endung“ vor einem Leerzeichen, relative Pfade mit
  Leerzeichen; FIX-R5-F2); nackte Dateinamen (`README.md`) bleiben bewusst unverlinkt (FIX-R5 §3).
- Fragen im Text: Das Nachlesen des Fensters aus dem Transkript-Log endet nach 2000 Items, ohne dass der Client es
  erfährt (kein Feld `truncated` auf dem Draht); die Marke „schon gemeldet“ wird nicht gespeichert, nach einem
  Server-Neustart kann ein vom Hintergrund-Agenten ausgelöster Turn dieselben Fragen einmal erneut melden (WP-159a).
- Fragen im Text: `duplicateKey` aus `@shared/text-questions` exportieren statt im Tracker nachbauen (Contract-Wunsch);
  ein allgemeiner JSON-Store je Eintrag für Entwurf, Review und Fragen (WP-159a).
- Fragen im Text: Der Sprung von der Karte zur Frage hebt die ganze Transkriptzeile hervor, nicht die einzelne Marke
  (WP-159c).

## 5. Ideen aus der Recherche (09.12.2026, noch nicht entschieden)
Vergleich mit Konkurrenzprodukten (Claude Code Agent View und Desktop, Codex-App, Conductor, cmux, Emdash, Paradev,
Nimbalyst u. a.) und Beschwerden über Claude Code. Gefiltert nach der Regel des Nutzers: Es bleibt nur, was mehrere
Sessions betrifft oder nur Parallax kann (Seitenleiste, Benachrichtigungen, Prozesse, dauerhaft laufender Server).
- **Geplante Sessions** (Favorit des Nutzers; Stufe 1 „wiederkehrend“ geplant in `docs/wp/WP-160.md`): Favorit/Ordner, Profil, Prompt, optional Worktree/Modell/Modus und ein
  Zeitpunkt (einmalig, auch „nach dem Limit-Reset“, oder wiederkehrend); der Server legt dann eine neue Session an.
  Dazu „Nachricht später senden“ für eine bestehende Session. Abgrenzung: `/loop`/`CronCreate` leben nur in einer
  laufenden Session, `/schedule` läuft in der Cloud ohne lokale Dateien; Claude Desktop hat lokale „Scheduled tasks“
  (eigene Seite, Verlauf, ein Nachhol-Lauf, Wachhalten). Parallax bietet darüber hinaus: Start nach dem Limit-Reset
  (in keinem Werkzeug gefunden), „Später senden“, Läufe als normale Sessions (Seitenleiste, „Wartet“, Durchgehen,
  Profil, Worktree-Setup), Ausführung auf einem dauerhaft laufenden Rechner im Server-Modus.
  - **Entscheidungen des Nutzers (10.12.2026):** wiederkehrende Pläne zuerst, einmalige Termine, „nach dem Reset“ und
    „Später senden“ danach. Verpasste Termine (Rechner aus, Ruhezustand, abgemeldet) nie nachholen, nur melden (mit
    „Jetzt ausführen“). Freigabe-Modus je Plan, vorbelegt mit Auto (sonst Profil-Standard); fragt ein Lauf, wartet er
    mit Benachrichtigung, Parallax antwortet nie selbst. Kein Wachhalten des Rechners.
  - **Vorschläge aus der Analyse (noch nicht entschieden):** der Plan liegt auf dem Rechner des Ordners und dessen
    Server führt ihn aus; läuft der vorige Lauf noch (Status der echten Session), wird der neue ausgelassen; jeder
    Termin mit Verlaufseintrag (gestartet, ausgelassen mit Grund, verpasst), nie still ausfallen; Limit zum Termin →
    bis zum Reset verschieben, auslassen, wenn der nächste Termin vorher käme; Limit im Lauf → „Fortsetzen nach dem
    Reset“ automatisch, höchstens 3-mal; höchstens stündlich; optional Schwelle für das 5-h-Fenster; „Jetzt testen“
    (gemerkte Regeln gelten für spätere Läufe); Worktree je Lauf als Option. Anlegen im Dialog „Neue Session“
    („Später starten“), am Favoriten („Planen…“) und im Composer („Später senden…“); Übersicht als Zeile
    „Geplant (n) · nächster …“ oben in der Seitenleiste mit Verwaltungsansicht; Läufe mit Abzeichen „Geplant: <Name>“,
    kein Auto-Archiv. Prüfen: erkennt Parallax, dass ein Lauf bezahlte Extra-Nutzung verbrauchen würde?
  - **Nach Stufe 1 (aus dem Review von WP-160):** höchste Laufzeit je Plan (ein hängender Lauf lässt sonst alle
    folgenden Termine aus); Warnung im Profil-Editor, wenn Pläne das Profil nutzen; Klickziel `parallax://` für
    Plan-Meldungen; Aufräumen alter Worktrees geplanter Läufe.
- **Unterhaltungen aus dem Terminal übernehmen:** außerhalb von Parallax entstandene Unterhaltungen eines Ordners
  (`~/.claude/projects`) auflisten und als Session fortsetzen. Nachrangig.
- **Antworten direkt aus der Benachrichtigung** („Einmal erlauben“/„Ablehnen“), als Ausbau des Durchgehens;
  Sicherheitsabwägung nötig.
- **Zwei Sessions nebeneinander** in einem Fenster (Split), später.
- **Verworfen, weil mit Hook, Skill oder fertigem Werkzeug lösbar:** Warteschlange für schwere Befehle (PreToolUse-Hook
  mit Semaphor), niedrige Priorität für `claude` (Parallax selbst niedrig starten), RAM je Session/Neustart (Claude Code
  warnt selbst, Schlafen legen gibt frei), Übergabe statt Autocompact (Skill + `/clear`), Belege am Turn-Ende und
  Gegenprüfen (Stop-Hook, `/code-review`), Verbrauch je Session (`ccusage`), PR/CI in der Git-Leiste (`gh` in der
  Session), Vorschau-Knopf. Ebenfalls nicht: Best-of-N, Kanban.

## Erledigt beim Aufräumen der Liste (05.12.2026)
Diese Punkte standen noch als offen in WP-Dokumenten, sind aber umgesetzt: Composer bei reinen Hintergrund-Agenten
(ADR-159), Live-Zeile nennt das wartende Werkzeug (WP-71), `minNode` in `latest.json` (ADR-232), deutsche Wörterbücher
nachgeladen (FIX-R5), `.tar.gz` bei „Aus Datei“ unter Linux, Anhänge für Sessions anderer Rechner, `isTaskOpen`
entfernt, volle Modell-ID in der Kopfzeile (WP-147). Stiller Toast für Folgemeldungen: WP-150.

## Gestrichen
- **Electron-Hülle statt Chrome-Fenster** (WP-110 Anhang A) – Nutzer 05.12.2026: erst einmal nicht.
- **Neustart nach einem Update, sobald nichts mehr läuft** (WP-83 §14) – Nutzer 05.12.2026.
