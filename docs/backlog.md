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
- **cross-spawn ≥ 7.1.1 ab 13.12.2026:** Update, Audit-Ausnahme (ADR-268) entfernen, danach Release. Erst damit kommen
  WP-143 bis WP-147 auf die produktiven Instanzen.
- **ESLint 10:** sobald `eslint-plugin-react` es unterstützt; ESLint 9 bekommt keine Sicherheitsfixes mehr. Ersatz
  prüfen, falls es dauert: `react/jsx-no-literals` trägt die i18n-Regel (DEPS-2026-11 §5).
- **TypeScript 7:** sobald `typescript-eslint` es unterstützt (WP-00, DEPS-2026-11 §5).
- **Nächster Lauf der Abhängigkeiten** nach `docs/wp/DEPS-2026-11.md` §1 (Regel: nur Versionen älter als 14 Tage).
- **Ubuntu 26.04, `systemd-creds --user`:** ein kleiner CI-Job prüft es in einem 26.04-Container mit systemd; bis dahin
  gilt der Datei-Rückfall `--key-store=file` (WP-101 §3, ADR-246 ff.).

## 2. Wartet auf den Nutzer (Live- und Sichtprüfungen)
- **Live-Abnahme unter Ubuntu** mit Desktop und im Server-Modus, dazu das CLI-Profil live unter Linux
  (`docs/wp/WP-109.md` §6) – auf Wunsch des Nutzers später.
- **Alte Checklisten**, formal offen, vieles überholt (Edge → Chrome, Benachrichtigungen seit WP-144 neu): WP-41 §2.6,
  `docs/wp/CHROME.md` §4.6, WP-61 §2.7 (N1–N28; N18 nach CR3 erneut). Beim Durchgehen ausmisten.
- **Alt+Umschalt+Ziffer** (Favoriten) mit mehreren Tastaturlayouts (WP-119).
- **`opusplan` und `modelPicker`** auf dem Rechner, auf dem der Fehler auffiel (WP-73).
- **Im Alltag beobachten, live nicht geprüft:** Titel nach `/clear` (WP-143), Kopfzeile mit Task-Chips (WP-147), Strg+B,
  „Zurückholen“, Seitenfrage während eines Werkzeugs, MCP-Aktionen (WP-69…71), Modell in der Fußzeile (WP-74),
  Übersetzungen von `peer_message_hold` an echten Daten (WP-95).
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

## 4. In Arbeit (`feature/backlog`, Plan `docs/wp/WP-148.md`)
- **Profile und Einstellungen eines anderen Rechners bearbeiten** (WP-75 §8, A5; WP-107 §5) – WP-149.
- **Kleine Lücken** – WP-151:
  - Suche: Projektfilter; Plan-Treffer öffnen das Plan-Panel bei ihrer Version (WP-115 §5).
  - Branch-Auswahl über einen Befehl `git.branches` (WP-113 §5, WP-117).
  - Ports eines Worktrees in Kopfzeile und Terminal, nicht nur im Setup-Banner (WP-114 §5).
  - Ein gehaltener Start-Prompt übersteht einen Neustart des Servers mitten im Worktree-Setup (WP-111 §6, WP-117).
  - Live-Zeile bei offener Entscheidung: „Wartet auf Freigabe: …“ statt des Werkzeug-Verbs (Rest von WP-68 §3.5; das
    Werkzeug nennt die Zeile seit WP-71).
- **Aufräumen** – WP-152:
  - Zustand je Session aufräumen, wenn eine Session verschwindet (R5W-08, FIX-R5 §3).
  - Doppelte Helfer: `stopTask` (dreimal), eigener `/api/file`-Leser in `decisions` (FIX-R5 §3, FIX-R5-F4).
  - „ResizeObserver loop completed with undelivered notifications“ beim Öffnen des Seitenpanels (WP-147).
  - Importkosten der Web-Tests, Default-Timeout im Projekt `web` (FLAKES).
  - Transkript-Enden ohne Volllesen (CR2-10, CODE-REVIEW-2-S1).

## 5. Weitere Notizen (klein, nicht priorisiert)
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
- Plan-Datei-Scan steht im Web (`decisions/lib/plan-file.ts`) und im Server (`detailTracker.ts`) – eine gemeinsame
  Regel bräuchte ein Modul in `src/shared`, Nutzen klein (FIX-R5 §3).
- Englische Texte selten genutzter Features in eigene, nachgeladene Namensräume (Muster WP-67); `de` lädt schon nach.
- Fließtext-Pfade: bekannte Grenzen des Erkenners (Ordner mit „Endung“ vor einem Leerzeichen, relative Pfade mit
  Leerzeichen; FIX-R5-F2); nackte Dateinamen (`README.md`) bleiben bewusst unverlinkt (FIX-R5 §3).

## Erledigt beim Aufräumen der Liste (05.12.2026)
Diese Punkte standen noch als offen in WP-Dokumenten, sind aber umgesetzt: Composer bei reinen Hintergrund-Agenten
(ADR-159), Live-Zeile nennt das wartende Werkzeug (WP-71), `minNode` in `latest.json` (ADR-232), deutsche Wörterbücher
nachgeladen (FIX-R5), `.tar.gz` bei „Aus Datei“ unter Linux, Anhänge für Sessions anderer Rechner, `isTaskOpen`
entfernt, volle Modell-ID in der Kopfzeile (WP-147). Stiller Toast für Folgemeldungen: WP-150.

## Gestrichen
- **Electron-Hülle statt Chrome-Fenster** (WP-110 Anhang A) – Nutzer 05.12.2026: erst einmal nicht.
- **Neustart nach einem Update, sobald nichts mehr läuft** (WP-83 §14) – Nutzer 05.12.2026.
