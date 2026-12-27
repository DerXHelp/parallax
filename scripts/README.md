# scripts – Werkzeuge (laufen mit tsx, tsconfig `tsconfig.tools.json`)

| Skript            | Befehl              | Owner-WP | Stand                 |
| ----------------- | ------------------- | -------- | --------------------- |
| `build.ts`        | `pnpm build`        | CR-08    | fertig (beide Schritte unter dem Build-Lock, ADR-094) |
| `build-server.ts` | `pnpm build:server` | 00       | fertig (seit WP-85 auch `dist/launcher.js`) |
| `preflight.ts`    | `pnpm preflight`    | 11       | fertig (WP-11)        |
| `record.ts`       | `pnpm record <sz>`  | 01       | fertig (WP-01, Env/Auth seit WP-11 über `src/server/claude`) |
| `cli-check.ts`    | `pnpm cli-check [--accept] [--last] [--profile=<f>]` | 62 | fertig (WP-62, Kurz-Check nach `claude`-Updates; Module in `cli-check/`) |
| `start-chunks.ts` | `pnpm exec tsx --tsconfig tsconfig.tools.json scripts/start-chunks.ts [--lazy]` | ADR-317 | fertig (Unfall-Schutz nach `pnpm build`: zeigt die Start-Chunks, schlägt fehl, wenn ein per `import('…')` geladenes Modul, ein schweres Paket oder ein nicht-englisches Wörterbuch im Start landet; liest `dist/web` mit Source-Maps und `src/web`; ersetzt `bundle-budget.ts`, ADR-314) |
| `screenshots.ts` | `pnpm exec tsx --tsconfig tsconfig.tools.json scripts/screenshots.ts [--only=…] [--theme=…]` | 68 | fertig (README-Bilder `docs/screenshots/`, Playground + headless Chrome) |
| `linux/Dockerfile` | `bash scripts/linux/image.sh -t parallax-linux:24.04` (Aufruf: `linux/README.md`) | 101 | fertig (Linux-Testumgebung für den Ubuntu-Plan WP-100, nie im Release) |

| `public-check.ts` | `pnpm exec tsx --tsconfig tsconfig.tools.json scripts/public-check.ts [--refs <bereich>]` | 84 | fertig (private Daten im öffentlichen Repo; Test `public-check/repo.test.ts` in `pnpm test`) |
| `release-notes.ts` | `pnpm exec tsx --tsconfig tsconfig.tools.json scripts/release-notes.ts --check \| --extract <v> \| --check-tag <tag>` | 85 | fertig (`CHANGELOG.md`; Test `release/changelog.test.ts` in `pnpm test`) |
| `release-pack.ts` | `pnpm exec tsx --tsconfig tsconfig.tools.json scripts/release-pack.ts --out <ordner> [--allow-dirty]` | 85 | fertig (Release-Paket nach `pnpm build`; schwer, Netz) |
| `release/smoke.ts` | `pnpm exec tsx --tsconfig tsconfig.tools.json scripts/release/smoke.ts (--zip\|--archive <archiv> --latest <json> \| --dir <paket>) --work <ordner>` | 85, 108 | fertig (CI-Job `smoke` je Plattform; lokal nur von Hand) |
| `release/sign.ts` | `node scripts/release/sign.ts sign <datei>… \| tarball <ordner> <tar.gz> \| latest …` | 85, 108 | fertig (nur CI-Job `sign`, reines `node`) |
| `release-key.ts` | `pnpm exec tsx --tsconfig tsconfig.tools.json scripts/release-key.ts --out <datei>` | 85 | fertig (**nur der Nutzer**, einmal; Schlüssel nie in einer Claude-Session) |

## Releases (WP-85)

Ablauf und Gründe: `docs/wp/WP-83.md` §4–§7, Umsetzung `docs/wp/WP-85.md`, ADR-214…218.

- `release-notes.ts` liest `CHANGELOG.md` (Parser `release/changelog.ts`): `--check` (Format), `--extract <version>`
  (Notizen; eine Vorabversion ohne eigenen Abschnitt nimmt „Unveröffentlicht“), `--check-tag <tag>` (CI).
- `release-pack.ts` baut `<out>/parallax-<version>/` aus einem fertigen `pnpm build`: Laufzeit-Pakete flach per
  `pnpm install --prod` im Staging, Import-Wächter (`release/imports.ts`), Agent SDK entfernt, Dateien ohne
  Laufzeit-Nutzen entfernt (`release/files.ts`), `THIRD_PARTY_NOTICES.md` mit Lizenz-Allowlist (`release/notices.ts`),
  `release.json` mit SHA-256 jeder Datei, Schema-Hashes und `integrity` des SDK (`release/lockfile.ts`).
- `release/sign.ts` signiert in der CI (`RELEASE_SIGNING_KEY`), zippt nicht selbst; `latest` schreibt `latest.json`
  (mit `minNode` aus der `release.json` des Pakets, ADR-232; oben das Windows-Zip, in `assets` jedes Asset).
  `tarball` packt den signierten Ordner für Linux (WP-108): ustar mit pax für lange Namen, sortiert, uid/gid 0,
  Ordner und die Shell-Skripte `install.sh`/`root/parallax` mit 0755, sonst 0644, Zeit = `createdAt` der
  `release.json`, gzip – reproduzierbar, ohne Projektcode (der Job installiert nichts).
- `release/smoke.ts` prüft ein Archiv bzw. ein Staging wie der spätere Installer und startet es mit FakeBackend;
  unter Linux (`--archive <tar.gz>`) mit `HOME`/`XDG_*` im Arbeitsordner, Start über `<root>/parallax`, Deinstallation
  über den Befehl `~/.local/bin/parallax`.
- `release-key.ts` erzeugt den Signaturschlüssel im Terminal des Nutzers und setzt das Secret der Umgebung `release`.
- Workflows: `.github/workflows/release.yml` (Tag `v*`: build → sign → smoke je Plattform → publish), `ci.yml`
  (WP-108: Ubuntu 24.04 auf dem Runner, 26.04 im Test-Image `scripts/linux/Dockerfile`, je check, build, E2E; dazu
  WP-157: der Schlüsselspeicher des Server-Modus gegen das echte `systemd-creds --user` in 26.04 mit systemd,
  `scripts/linux/creds-check.ts`), `audit.yml` (wöchentlich), `.github/dependabot.yml`.

## `scripts/public-check.ts` (WP-84)

Findet private Daten, bevor sie ins öffentliche Repo gelangen. Die Ausgabe nennt nur Ort und Regel,
nie den gefundenen Text (CI-Logs sind öffentlich). Exit 0 = sauber, 1 = Funde, 2 = Fehler.

- **Ohne Argumente:** alle Dateien von `git ls-files` plus neue, nicht ignorierte Dateien, aus dem
  Arbeitsbaum gelesen. Denselben Scan führt `public-check/repo.test.ts` in `pnpm test` aus; der zweite
  Test dort schlägt fehl, wenn die lokale Liste versioniert ist.
- **`--refs <bereich>`** (wie bei `git rev-list`, z. B. `origin/main..HEAD`, `--all`): was ein Push
  veröffentlicht – Commit-Messages, Autor- und Committer-Adressen (nur die `noreply`-Formen von GitHub),
  Namen der lokalen Branches und Tags, Pfade und der Inhalt jedes Blobs im Bereich.
- `--repo=<ordner>` prüft ein anderes Repo, `--list=<datei>` nimmt eine andere lokale Liste.

Regeln (`public-check/rules.ts`, Tests in `rules.test.ts` mit zur Laufzeit zusammengesetzten Beispielen):
- `user-path`: `C:\Users\<name>` in allen Schreibweisen (auch `C:/…`, `/c/…`, escaped, `C--Users-<name>-`
  aus `~/.claude/projects`); Platzhalter (`<USER>`, `%USERNAME%`, `…`) und erfundene Testnamen stehen in
  einer Allowlist.
- `os-user`, `repo-path`: der Benutzername dieses Rechners als ganzes Wort (nicht bei generischen Namen
  wie `user`) und die absoluten Pfade des Checkouts.
- `email`: Adressen außer `*.example`, `example.com`, `.invalid`/`.test`, `noreply`-Adressen,
  Dateinamen und URL-Benutzerangaben.
- `session-link`: claude.ai-Links mit echter Session-, Chat- oder Share-ID (IDs mit `fake`/`example`
  sind erlaubt).
- `secret`: Anthropic-Schlüssel, PEM-Blöcke mit privatem Schlüssel, GitHub- und npm-Tokens.
- `private-term`: Begriffe der lokalen Liste `<git-common-dir>/public-check.local` (eine Zeile je
  Begriff, `#` = Kommentar; ganze Wörter, Groß- und Kleinschreibung egal). Ohne Liste (CI, frischer
  Klon) gelten nur die allgemeinen Regeln.
- `attribution` (nur Commit-Messages): `Co-Authored-By: Claude …`, `Claude-Session: …`.
- `identity` (nur `--refs`): Autor- oder Committer-Adresse, die keine `noreply`-Adresse von GitHub ist.

## `scripts/screenshots.ts` (WP-68)

Erzeugt die README-Bilder `docs/screenshots/{overview,plan,review,files,search,questions,schedules}-{light,dark}.png` aus den
Showcase-Demos des Playgrounds (`src/web/playground/showcase/`, erfundene Daten). Kein
Parallax-Server, kein `claude`: Das Skript startet Vite programmatisch mit der Repo-Konfiguration
auf einem freien Port (ohne Watcher und HMR) und öffnet `#playground=<demo>&bare` in **headless**
Chrome über Playwright (`channel: 'chrome'`, nie ein sichtbares Fenster). Viewport 1440×900,
`deviceScaleFactor` 2, Deutsch (`de-DE`, Europe/Berlin), feste Uhr (`SHOWCASE_NOW`, muss zu
`showcase/clock.ts` passen), Hell/Dunkel per `emulateMedia` (die Showcase-Einstellung ist „System“).
Vor jedem Bild wartet es auf die Bereit-Markierung der Demo, Schriften, ruhiges Netz (Lazy-Chunks,
Wörterbuch), fertige Shiki-Hervorhebung und eine kurze Ruhezeit; Animationen sind eingefroren.
Konsolenfehler der Seite werden gemeldet; am Ende stehen die Dateigrößen (Ziel: je ≤ ≈ 1 MB).

Schwerer Lauf (ADR-154): niedrige Priorität vorab (`lowerProcessPriority`, vererbt an Vite und Chrome),
nie parallel zu `pnpm check`/`build`/`e2e`; Chrome und Vite werden immer beendet. Optionen:
`--only=overview,plan`, `--theme=light|dark`, `--base-url=http://127.0.0.1:<port>` (laufendes
`pnpm dev:web` wiederverwenden), `--demo=<playground-id>` (beliebige Demo, Dateiname = ID) und
`--out=<ordner>`.

## `pnpm preflight` (WP-11)

Umgebungscheck mit englischer Ausgabe; ruft nur `claude --version` und `claude auth status --json`
auf (kein Modell-Aufruf, keine Tokens). Geprüft werden: Node (Fehler unter 22, Warnung ≠ 26), pnpm
(≥ 12.8), Registry (`pnpm config get registry`, ohne Zugangsdaten angezeigt), Agent SDK, für jedes
Profil (Phase 1: „Standard“) der aufgelöste `claude`-Pfad mit Version (rot, wenn älter als
`claudeCodeVersion` des SDK) und der Login (Methode, Provider, Abo – nie E-Mail/Organisation),
Google Chrome (App Paths bzw. Program Files/%LOCALAPPDATA%, mit Version aus der Versionsressource
von `chrome.exe` – Chrome wird dafür nicht gestartet; ADR-136) und – seit den R1-Fixes – registrierte Virenscanner
(Windows-Sicherheitscenter per CIM, ohne Admin-Rechte): Warnung bei Produkten mit Web-Traffic-Scan
(Kaspersky, ESET, Bitdefender, Avast, AVG; README „Virenscanner mit Web-Traffic-Scan“), sonst Info;
ist das Sicherheitscenter nicht lesbar (z. B. Windows Server), entfällt die Zeile. Seit WP-82 folgt
„Several computers“ (`src/server/remote/preflight.ts`, dieselben Bausteine wie die Prüfungen in der App):
Rolle aus `multi-host.json` (nur gelesen, nie in Quarantäne), TLS-Selbsttest (ML-KEM, ML-DSA) und
Windows-Schlüsselspeicher (DPAPI) – Fehler nur mit Rolle, sonst Warnung –, bei „Freigeben“ zusätzlich Port,
Adressen und Firewall (nur lesen). Es entstehen keine Schlüssel und keine Dateien. Seit WP-108 auf beiden Plattformen
das Archivprogramm der Updates (`tar.exe` bzw. `/usr/bin/tar`), unter Linux zusätzlich das OpenSSL dieses Node
(„Mehrere Rechner“ braucht 3.5); den Linux-Schlüsselspeicher bringt der Server-Modus (WP-107).

Der Recorder (`scripts/record/processes.ts`) startet PowerShell und `taskkill` nur noch über
`runFile` mit absolutem System32-Pfad (R1-04/R1-16).

Exit-Code: `0` = ok (Warnungen erlaubt), `1` = mindestens ein Fehler, `2` = der Check selbst ist
abgestürzt. Logik: `src/server/claude/preflight.ts`.

## `pnpm cli-check` (WP-62)

Kurz-Check nach einem `claude`-Update (Stufe 1, `docs/sdk-upgrade.md`; Ablauf für den Koordinator:
Skill `/claude-update`). **Live**, aber billig: Haiku, Abo-Login, höchstens 0,05 USD je Check
(Dauerfreigabe des Nutzers 12.11.2026). Schwerer Lauf (Playwright): niedrige Priorität, nie parallel
zu `pnpm check`/`build`/`e2e` (ADR-154). Dauer ≈ 1,5–3 min, Kosten ≈ 0,01 USD.

1. Vorprüfung ohne Kosten (`cli-check/precheck.ts`): echte Profilprüfung „Standard“ (`claude --version`,
   `auth status` über `buildEnv`), Login `claude.ai`/`firstParty`, keine `ANTHROPIC_API_KEY`/
   `_AUTH_TOKEN`/`_BASE_URL`, Versionsregel C.7. Fehlschlag → Exit 2 ohne Live-Aufruf.
2. Probe (`cli-check/probe.ts`): eine SDK-Session wie ein Parallax-Start (`launchSpecFor`,
   `buildQueryOptions`, `createSpawner`), aber isoliert (`settingSources: []`, keine MCP-Server, alle
   Werkzeuge verweigert), Temp-Scratch `%TEMP%\parallax-cli-check-<zeit>-*` mit Temp-Home, eine
   Haiku-Runde („Reply with exactly: OK“). Sammelt `system/init`, `initializationResult()` (nur
   Schlüssel), `supportedModels()`, `getContextUsage()` (Kategorie-`id`s). Guards wie der Recorder
   (ADR-011). WP-64 (`cli-check/remoteControl.ts`): danach `enableRemoteControl(true, 'Parallax cli-check')`,
   Antwort gegen `remoteControlAnswerSchema` (claude.ai-`session_url`), `bridge_state connected` in
   15 s, dann immer `enableRemoteControl(false)` – Ergebnis `remoteControl: true/false` im Profil, ein
   Fehlschlag bricht nie ab (er ist der Befund); kein Modell-Turn, keine Kosten. WP-65
   (`cli-check/overview.ts`): danach ein `generateSessionTitle(<feste Beschreibung>, { persist: false })`
   (kleine Haiku-Nebenanfrage, Antwort über `titleOf`), die Nutzungsabfrage
   `usage_EXPERIMENTAL_…({ skipBehaviors: true })` (Schema: `rate_limits` mit `utilization`/`resets_at`,
   über `usageLimitsOf`) und nur die Existenz von `backgroundTasks` (nie aufgerufen) – Ergebnis
   `sessionTitle`/`usageQuery`/`backgroundTasks: true/false` im Profil; Fehlschläge sind Befunde.
   `system/task_summary`/`post_turn_summary` werden bei laufender Remote Control nur gezählt (Bericht,
   informativ: die Probe-Runde läuft vor Remote Control, 0 ist normal). WP-66
   (`cli-check/sideQuestion.ts`): danach eine Seitenfrage `askSideQuestion('Antworte nur mit: OK')`
   (Haiku-Nebenanfrage ohne `result`, ihre Kosten stehen daher nicht in `total_cost_usd` – Bruchteil eines
   Cents), Schema `{response: string, synthetic: boolean}`, eine synthetische Antwort oder ein
   `canUseTool`-Aufruf während der Frage gilt als nicht verfügbar; `cancelAsyncMessage` nur auf Existenz
   geprüft (nie aufgerufen) – Ergebnis `sideQuestion`/`withdrawQueued: true/false` im Profil. WP-67
   (`cli-check/sessionInfo.ts`): danach jede Lese-Methode der Session-Info einmal (`getStatus`,
   `getMemoryDialog`, `getSkillsDialog`, `getHooksListing`, `listPermissionRules`, `mcpServerStatus`,
   `exportConversation`; kein Modell, keine Kosten), geparst mit dem Server-Parser
   (`backend/sessionInfo.ts`); die Aktionen (`reconnectMcpServer`, `toggleMcpServer`, `reloadSkills`,
   `reloadPlugins`) nur auf Existenz geprüft, nie aufgerufen. Gespeichert werden nur Verfügbarkeit,
   Grund, Zeilenzahl und Namen unbekannter Felder – nie Werte (Status-Zeilen enthalten Kontodaten) –,
   Ergebnis `sessionInfo: {status, memory, skills, hooks, permissions, mcp, export, mcpActions, reload}`
   im Profil. WP-70: die Anmelde-Methoden (`claudeAuthenticate`, `claudeOAuthCallback`,
   `claudeOAuthWaitForCompletion`) nur auf Existenz geprüft, **nie aufgerufen** (Profilfeld `login`);
   Ausgabestil-Rundlauf in einer zweiten Session mit `settingSources ['local']` im Probe-Projekt
   (`updateSettings('localSettings', {outputStyle})`, Datei und `getSettings` geprüft, Datei danach
   zurückgebaut; Profilfeld `outputStyleSetting`).
3. Live-Smoke `e2e/live/live.spec.ts` mit dem Restbudget (`cli-check/smoke.ts`, `SMOKE_SPEC`; JSON-Reporter, eigener
   Playwright-Ausgabeordner `test-results/cli-check/<zeit>-smoke/` – Playwright leert ihn beim Start,
   frühere Berichte bleiben –, `live-run.json` mit Kosten und Temp-Wurzel).
4. Parität mit der Konsole (WP-169, `cli-check/{parity,paritySessions}.ts`): im selben leeren Ordner eine echte
   Konsolen-Session im Pseudo-Terminal (vollständiges Slash-Menü, eine Haiku-Runde) und eine Parallax-Session mit
   unveränderten Startoptionen und den Einstellungen des Nutzers (Remote Control an, zwei Runden). Verglichen werden
   Befehle, Werkzeuge, Server, Agents und Skills. Jede Lücke ohne Eintrag in `CONSOLE_COMMANDS`
   (`src/shared/consoleCommands.ts`) bzw. `KNOWN_GAPS` (`parity.ts`) ist eine Abweichung, ein nicht zustande gekommener
   Vergleich ebenso; `--accept` übernimmt beides nicht.
   Dann der Vergleich mit `src/server/claude/cli-profile.json` (`cli-check/compare.ts`): Werkzeuge
   (Kern-Werkzeuge, `TodoWrite`/`TaskCreate` → ADR-156), Init-Schlüssel, `initializationResult`-Schlüssel,
   Capabilities, Modelle, Kontext-Kategorien, `permissionMode`-Default, deferred Werkzeuge (falls die CLI
   sie meldet), Remote Control (`true` ↔ `false`, WP-64), Titel/Nutzungsabfrage/`backgroundTasks` (WP-65), Seitenfrage/`cancelAsyncMessage` (WP-66), je Session-Info-Reiter und die Aktionen (WP-67, Bereich `sessionInfo.<reiter>`); Smoke-Fehler, `unknownCounts`, Validierungs-Drops. Nur Notizen: Slash-Commands, Agents,
   Skills, Modell-ID, Versionen.
5. Bericht `test-results/cli-check/<zeit>.md` (Englisch, je Abweichung die betroffene Stelle) plus
   `last-run.json`; Konsolen-Zusammenfassung. Exit 0 = grün, 1 = Abweichungen, 2 = Abbruch/Fehler.
   Achtung: `pnpm e2e` leert `test-results/` – auch diese Dateien (vorher lesen bzw. übernehmen).
6. Budget: alle Live-Schritte zusammen ≤ 0,05 USD (der Smoke prüft `PARALLAX_LIVE_BUDGET_USD` vor jedem Prompt).
7. Rückbau (`cli-check/cleanup.ts`): Scratch-Ordner, CLI-Transkriptordner unter `~/.claude/projects` der
   eigenen Temp-Wurzeln (nur wenn jede `cwd`-Zeile darin liegt), CLI-Task-Ordner
   `%TEMP%\claude\<hash>\<session-id>` der eigenen Sessions; Plan-Dateien und `~/.claude.json` nur
   gemeldet.

`--accept` schreibt danach das Profil (und eine Zeile in `docs/cli-updates.md`) und endet mit 0, außer bei einer
ungeklärten Lücke zur Konsole (Exit 1, kein Profil);
`--last` vergleicht den letzten Lauf erneut ohne Live-Aufruf (`--last --accept` übernimmt ihn);
`--profile=<datei>` vergleicht mit einer anderen Profildatei (und schreibt beim Übernehmen keine
Protokollzeile). Testdaten der Module: `cli-check/samples.ts`; Tests ohne Live-Aufruf.

## `pnpm record` (WP-01)

Fixture-Recorder gegen das echte `claude` (nur mit `PARALLAX_LIVE=1` und WP-Freigabe):
`pnpm record --list | --stats | --resanitize [szenario…]`, `PARALLAX_LIVE=1 pnpm record <szenario…|all>`.
Guards und Fixture-Format: `docs/sdk-findings.md` („Recorder“, „Fixture-Format“), ADR-010/011.
Seit WP-11 nutzt der Recorder `buildEnvReport()` und `parseAuthStatus()` aus `src/server/claude`;
spike-eigen bleiben nur das Entfernen von `ANTHROPIC_API_KEY`/`ANTHROPIC_AUTH_TOKEN`/
`ANTHROPIC_BASE_URL`, der `PARALLAX_LIVE`-Guard und `PARALLAX_ENTRY_ID=spike`.

Der Launcher für `pnpm start` (unsichtbarer Server, Chrome-App-Fenster) liegt in
`src/server/launcher/` (WP-21, README dort).

## `pnpm build:server` und die Build-ID

`build-server.ts` bündelt `src/server/main.ts` nach `dist/server.js` und seit WP-85 `src/server/launcher/main.ts` nach
`dist/launcher.js` (esbuild, ADR-004; das Launcher-Bundle startet ein Release-Paket) und trägt die
Build-ID (`resolveBuildId()` aus `repo.config.ts`) per `define` und in der ersten Zeile ein; Vite
schreibt dieselbe ID nach `dist/web/build.json`. Die ID ist `<version>+<letzter Commit, der eine
Build-Eingabe geändert hat>[.dirty-<Digest>]` (ADR-065): ein reiner Doku- oder Test-Commit ändert sie
nicht und erzwingt keinen Neubau. Ein laufender Server liefert seine beim Start fixierte UI-Kopie
aus (`PARALLAX_HOME/ui/<buildId>`, ADR-066) – ein späteres `pnpm build`/`pnpm e2e` stört ihn nicht.
Das Bündeln läuft unter dem Build-Lock des Checkouts (ADR-092; wartet auf einen Build des
Launchers oder der E2E); hält der Aufrufer ihn schon (`runBuild`, `PARALLAX_BUILD_LOCK_HELD=1`),
wird er nicht erneut genommen. `pnpm build` (`build.ts` → `buildUnderLock`) nimmt den Lock einmal
für beide Schritte (`build:web` + `build:server`); ein zweiter Build desselben Checkouts wartet
(ADR-094). Die Ausgabe der Schritte zeigt es nur bei einem Fehler.

`pnpm preflight` meldet seit ADR-136 Chrome-Richtlinien (HKLM/HKCU
`SOFTWARE\Policies\Google\Chrome`, dazu die Listen `URLBlocklist` und `NotificationsBlockedForUrls`),
die das App-Fenster übersteuern (`warn`: Anmeldung erzwungen, `UserDataDir`, Gast-/Inkognito-Zwang,
erzwungene Profilauswahl, blockierte Benachrichtigungen, `AutoplayAllowed=0`, gesperrte
`127.0.0.1`), bzw. übrige Sign-in/Sync-Richtlinien (`info`); ohne relevante Richtlinie
`OK chrome policies none`.
