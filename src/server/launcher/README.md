# src/server/launcher – Launcher, Lockfile, Chrome-Fenster, „Server beenden“ (WP-21)

Betrieb nach Plan „Server-Betrieb“, A.8, C.2, C.8, C.9 und architecture §5.1 (h)/(i), ADR-015.
Auftrag, Bedienung und Entscheidungen: `docs/wp/WP-21.md`; Chrome statt Edge: `docs/wp/CHROME.md` (ADR-136).

- **Launcher** (eigener Prozess, läuft per tsx, nicht im Server-Bundle): ein Launcher je Home
  gleichzeitig (Named-Pipe `parallax-launch-…`, ein Doppelklick wartet, R3-04/ADR-062);
  Single-Instance über Lockfile + `GET /api/health` mit Instanz-UUID (nie per PID); läuft Parallax
  schon → Einmal-Code über `POST /api/launcher/code` (Bearer-Token, ohne Origin) und **nur ein
  weiteres Chrome-Fenster** – außer der Server hat ein anderes Backend als angefordert (Health
  `backend`, Fehler `backend_mismatch`, R3-02); sonst `dist` bauen, falls fehlend/veraltet
  (Build-ID; ein Build je Checkout, Pipe `parallax-build-…`), Port prüfen, Server unsichtbar und
  detached starten, auf Lockfile (gleiche PID) + Health warten, Code holen, Chrome öffnen. Exit 5
  bzw. Port belegt durch den Server dieses Homes → bis zur Bereitschaftsfrist auf ihn warten.
- **Nur Chrome** (ADR-136): kein Rückfall auf einen anderen Browser, keine Umschaltung; ohne Chrome
  Fehler `chrome_not_found` (Exit 1, Server läuft weiter, Hinweis auf Chrome-Installation bzw.
  `--print-url`).
- **Chrome-Profil** `<home>\chrome`: nie angemeldet, nie synchronisiert (`--disable-sync`,
  `--allow-browser-signin=false` → `signin.allowed=false`; ein frisches Chrome-Profil meldet sich –
  anders als Edge – auch ohne Schalter nicht implizit an, gemessen mit Chrome 156, ADR-060/136).
  Ohne Autoplay-Sperre (`CHROME_AUTOPLAY_POLICY` = `--autoplay-policy=no-user-gesture-required`,
  ADR-120), damit Töne auch in Fenstern aus Autostart oder Toast-Klick ohne vorherige Interaktion
  klingen. Das Edge-Profil `<home>\edge` früherer Versionen bleibt unangetastet (README).
- **Server-Seite** (für WP-20 in `main.ts`): Lockfile schreiben/freigeben, Exit-Codes,
  Shutdown-Rahmen.
- Jeder Spawn über `lib/process.ts` (`windowsHide`, ohne Shell, nur absolute `.exe`): Server =
  `process.execPath` + absoluter Pfad zu `dist/server.js`, Chrome = `findChrome` (`lib/chrome.ts`).
- **Phase 2 (WP-33):** Port aus `settings.json` (nur lesend, `loadConfig`: Flag > `PARALLAX_PORT` >
  `settings.port` > 4711, ADR-111; Hinweise aus `config.notes` als „Note: …“). `--open <uri>` /
  `--open=<uri>` (Protokoll-Handler `parallax:`, ADR-109): `parseHostSessionProtocolUri` (seit WP-81 auch
  `parallax://session/<hostId>/<entryId>` aus dem Toast eines steuernden Rechners), sonst (WP-161)
  `parseSchedulesProtocolUri` für Plan-Links `parallax://schedules[/<hostId>][/<scheduleId>]`; ungültig →
  Exit 2, nichts gestartet; der Link muss das **letzte** Argument sein (R5: ein präparierter `%1`
  kann keine Optionen anhängen); Fenster-URL `appUrlWithCode(origin, code, {entryId, hostId})` bzw.
  `{schedules}` (`#schedules=<hostId>[:<scheduleId>]`, Dialog „Pläne“) – bei laufendem wie bei neuem Server.
  `--autostart` (Verknüpfung, ADR-110): Server wie immer (Build-Prüfung), Fenster nur bei
  `settings.autostart.openWindow`. `--system-integration=auto|on|off` geht an den Server.
- **`--print-url` in Skripten (V3-15 a, Lücke WP-20a):** Der detached Server erbt – wie bei libuv
  unter Windows üblich – alle vererbbaren Handles des Launchers, also auch eine **Pipe** auf seine
  Ausgabe. Wer die Ausgabe über eine Pipe liest (PowerShell `$x = pnpm start -- --print-url`,
  `| Out-File`, `*>`, Node `spawn` mit `stdio: 'pipe'`), bekommt das Ende der Ausgabe erst mit dem
  Serverende – der Einmal-Code ist dann abgelaufen. Stattdessen nur auf das **Ende des
  Launchers** warten (Exit-Code) und die Ausgabe in eine **Datei** umleiten, deren Handle der
  Aufrufer selbst öffnet: Node `spawn(…, {stdio: ['ignore', fd, fd]})` wie `e2e/launcher.spec.ts`;
  PowerShell `$p = Start-Process … -RedirectStandardOutput <datei> -PassThru; $p.WaitForExit()`
  (nicht `-Wait` – das wartet auch auf alle Nachfahren, also auf den Server). Die Vererbung
  abschalten geht in Node ohne native Hilfe nicht (kein `SetHandleInformation`).

| Datei | Exporte | Inhalt |
| --- | --- | --- |
| `main.ts` | – (Einstieg) | verdrahtet `process` mit `cli.ts` (`parallax.cmd`/`parallax.ps1`, Autostart-Verknüpfung, Protokoll-Handler) |
| `cli.ts` | `runLauncherCli(argv, deps)`, `LauncherCliDeps` | Ablauf der Kommandozeile: Argumente → `loadConfig` → `runLauncher` → Meldungen, Exit 0/1/2/3; `--open`-Prüfung vor jedem Start, `--autostart` liest `settings.autostart.openWindow`; WP-146: `--version`, `status [--wait]` (Exit 0/3), `setup <datei>` (`setupLines`), `--wait` für `setup`/`remote` |
| `args.ts` | `parseLauncherArgs`, `serverArgsFor`, `portRequested`, `LAUNCHER_USAGE` | eigene Flags (`--print-url`, `--no-build`, `--help`, `--autostart`, `--open`, `--version`, `--wait`; `problem` bei Fehlern), Befehle `service`, `remote`, `status`, `setup`, Rest an `loadConfig`; an den Server explizit `--home/--port/--backend/--log-level/--validate/--toasts/--system-integration` (CR-11); Port-Hinweis nur bei ausdrücklichem `--port`/`PARALLAX_PORT` (V2-13; in `cli.ts` zählt auch `settings.port`) |
| `launcher.ts` | `runLauncher(options, deps)`, `createNodeLauncherDeps`, `LauncherError` (`reason`, `exitCode`), `LauncherDeps`, `LauncherOptions` (u. a. `backend`, `portExplicit`, `lockWaitMs`, `entryId`, WP-161 `schedules`, `openWindow`), `LauncherResult` (`window`), `LockAttempt`, `DEFAULT_LOCK_WAIT_MS` | Ablauf mit injizierten Abhängigkeiten (`locateChrome`, `openChrome`, `allowNotifications` …), englische Meldungen; Gründe auch `chrome_not_found`, `chrome_failed`, `backend_mismatch`, `launch_busy`, `build_busy`; Ergebnis `chromePid` |
| `client.ts` | `checkHealth`, `requestLauncherCode`, `requestLauncherSetup`, `findRunningServer`, `nodeHttpJson`, `HttpJson` | HTTP auf 127.0.0.1 (`node:http`, kein Proxy, kein Keep-Alive, kein Origin); Antworten mit Größengrenze (`maxResponseBytes`) |
| `lockFile.ts` | `writeServerLock` → `ServerLockHandle` (`release()`), `readServerLock`, `serverLockPath`, `LOCK_RETRY_DELAYS_MS` | `PARALLAX_HOME/server.lock.json` atomar, `serverLockFileSchema`; Rename mit ≈ 4,6 s Retry gegen den lesenden Launcher (R2-01), Leser tolerant (`missing`/`invalid`, nie geworfen) |
| `build.ts` | `checkBuild`, `runBuild`, `BUILD_STEPS`, `readBundleBuildId`, `readWebBundleBuildId`, `resolveCheckoutBuildId`, `resolvePackageBin`, `WEB_BUILD_INFO`; Build-Lock `acquireBuildLock`, `pollLock`, `buildLockKey`, `buildUnderLock` (`pnpm build`, ADR-094), `LockAttempt`, `LockedBuildResult`, `BUILD_LOCK_HELD_ENV`, `BUILD_LOCK_WAIT_MS`, `BUILD_LOCK_POLL_MS` | Build-ID-Vergleich `dist/server.js` ↔ `dist/web/build.json` ↔ `resolveBuildId()` (repo.config.ts; letzter Commit der Build-Eingaben, ADR-065); Build = `build:web` + `build:server` mit node; ein Build je Checkout für Launcher, E2E-Setup und `pnpm build:server`, auch auf UNC (ADR-092) |
| `serverProcess.ts` | `startServerProcess`, `probePort`, `readServerOutput`, `serverOutLogPath`, `logsDir` | detached + hidden, stdout/stderr → `logs/server.out.log` (Rotation > 1 MiB), `unref()`; WP-107 `startServerForeground` (`--server`: Ausgabe auf der Konsole, Signale weitergereicht) |
| `systemdService.ts` | `parallax service install\|uninstall\|status` | WP-107: Benutzerdienst `~/.config/systemd/user/parallax.service` (`ExecStart=… --server`, Werte gequotet), `daemon-reload`, `enable --now`, Hinweis auf `loginctl enable-linger`; `install` wartet bis zu 60 s auf den Server (WP-146); nur Linux |
| `setupFile.ts` | `loadSetupFile`, `readLimited`, `issuePath`, `SETUP_FILE_MAX_BYTES` | WP-146: liest die Einrichtungsdatei von `parallax setup` (höchstens 4 MB, nur reguläre Dateien, BOM erlaubt), prüft sie mit `setupDocumentSchema` (Fundstellen wie `favorites[1].profile`) und lädt die Bilder relativ zur Datei als base64 |
| `chromeWindow.ts` | `chromeAppArgs`, `CHROME_AUTOPLAY_POLICY`, `CHROME_WINDOWS_NOTIFICATIONS`, `openChromeWindow`, `locateChrome`, `chromeProfileDir`, `grantChromeNotifications`, `chromePreferencesFile`, `chromiumTime`, `NotificationGrant`, `SpawnFn`, `SpawnedChild` | `--user-data-dir=<home>\chrome --no-first-run --no-default-browser-check --disable-sync --allow-browser-signin=false --autoplay-policy=no-user-gesture-required --app=<url>`; vor dem Öffnen Web Notifications für den eigenen Origin im eigenen Profil erlauben (`Default\Preferences`, WP22-03, ADR-082); WP-144 (ADR-297): unter Windows zusätzlich `--disable-features=SystemNotifications` – Chrome zeigt die Benachrichtigungen selbst, ihr Klick erreicht das Fenster (Chromes Windows-Toast öffnete beim Klick das normale Profil ohne Anmeldung) |
| `exitCodes.ts` | `SERVER_EXIT_CODES` | 3 = `STORE_VERSION_TOO_NEW`, 4 = Port belegt, 5 = Home belegt (`acquireHomeLock` → `busy`, R2-05) |
| `shutdown.ts` | `createServerShutdown` → `ServerShutdown` (`stop`, `stopping`, `installSignalHandlers`), `killChildProcessTrees` | Rahmen „Server beenden“: Engine-Hook → nach 5 s `taskkill /T /F` → Schritte mit Timeout → Exit (Dauer je Schritt in „shutdown: done“, WP22-05); Kinderliste dreiwertig (`unknown` → nichts beendet) |
| `launcher.ts` (Ergänzung) | `CODE_RETRY_DELAYS_MS` | Einmal-Code bei `failed` bis zu 3× mit Backoff erneut (R2-14), nie bei `token_invalid` |
| `release.ts` (WP-85) | `releaseInfoSchema`, `readReleaseInfo`, `ReleaseInfoError`, `verifyReleaseSignature`, `RELEASE_PUBLIC_KEYS`, `RELEASE_FILE`, `RELEASE_SIGNATURE_FILE`, `AGENT_SDK_PACKAGE` | `release.json` eines Release-Pakets (unsigniert von `scripts/release-pack.ts`, signiert in der CI); Ed25519 über die genauen Bytes, öffentlicher Schlüssel als JWK `x` |
| `packageFiles.ts` (WP-85) | `walkPackage`, `hashFiles`, `sha256File`, `comparePackageFiles` | nur normale Dateien (keine Links, Junctions, Hardlinks, Datenströme, Namen nur in Groß-/Kleinschreibung verschieden), SHA-256 je Datei; Vergleich mit der Liste in `release.json` (auch für den Installer, WP-86) |
| `applyUpdate.ts` (WP-87b) | `runApplyUpdate(request, deps)`, `ApplyUpdateDeps`, `ApplyUpdateRequest`, `createNodeApplyUpdateDeps`, `openUpdateLog`, `failureNotification`, `restartFailedReason`, `PRE_HANDSHAKE_BUDGET_MS`, `UPDATE_LOGS_KEPT` | Orchestrator eines Versionswechsels (`--apply-update`, läuft als Code der alten Version): Sperren `launch`/`install`, Prüfen vor dem Handschlag, `PARALLAX-APPLY-READY`/`-FAILED <reason>` als einzige stdout-Zeile, Warten auf das Ende des alten Servers (Kill nur bei passender Startzeit), volle Prüfung, Sicherung (Restore-Modus), Marker `pending`, Umschalten, Start per `launchLocked`, automatischer Rückweg, Benachrichtigung; Protokoll `<home>\logs\update-<zeit>.log` (fünf bleiben) |
| `restoreJournal.ts` (WP-167) | `resolveRestoreJournal`, `restoreData`, `saveTranscriptTails` | Journal des Wiederherstellens, siehe unten |
| `backupStep.ts` (WP-86/87b) | `backupBeforeStart(home, buildId, {now?, installedVersion?})`, `versionOfBuildId` | Sicherung bei neuer Build-ID; im Paket-Modus schreibt eine gespeicherte Sicherung den Marker `installed` (`update-result.json`) |

**Wiederherstellen mit Journal (WP-167, `restoreJournal.ts`):** Vor dem Zurückspielen einer Sicherung schreibt der
Orchestrator `<home>\restore-journal.json` (zod-geprüft, nur Namen von Sicherungen) und sichert die Enden der Transkripte
(`<sicherung>\tails\`). Reihenfolge des Rückwegs: Journal → `current.json` → Daten → `last-version.json` → Journal
löschen. Findet der nächste Start ein Journal, vollendet er den Vorgang oder nimmt ihn zurück, bevor er selbst sichert;
geht das nicht, startet kein Server (`blocked` → `server_start_failed`).

**Geöffnete Konsolenfenster (WP-167):** Vom Nutzer geöffnete Fenster sind seit ADR-326 direkte Kinder des Servers.
`lib/process.ts` merkt sie als PID + Startzeit; „Server beenden“ und `killOldServer` verschonen sie. An den Orchestrator
gehen sie als `--spare=<pid>:<startzeit>,…`; ohne passende Startzeit schützt der Eintrag nichts.

**Update in der App (WP-87b, `docs/wp/WP-87b.md`):** `--apply-update=<v> --wait-pid=<pid> [--restore] [--spare=…]` (nur mit
`--install-root`, nicht mit `--open`/`--autostart`/`--print-url`) verzweigt in `cli.ts` vor dem Start in den
Orchestrator. `launchLocked` ist der Start ohne eigene Start-Sperre (die hält der Orchestrator), `tryDirectoryLock`
ein einzelner Sperrversuch. `createServerShutdown({sparePids})` und `killChildProcessTrees({except})` verschonen den
Orchestrator beim Abräumen der Kindprozesse.

**Paket-Modus (WP-85, ADR-217):** Im Release-Paket läuft der Launcher als `dist/launcher.js` (gebündelt von
`scripts/build-server.ts`). Liegt `release.json` neben `dist/`, kommt die erwartete Build-ID aus ihr, gebaut wird nie;
ein unpassendes `dist/` ist `package_damaged`, die Meldung zu Exit 3 nennt kein git. `--install-root <ordner>` ist das
Arbeitsverzeichnis von Server und Chrome (nie ein Versionsordner); Autostart, Protokoll und Startmenü auf den
Stammordner folgen mit WP-86.

Tests: Unit-Tests je Modul mit Fakes (Uhr, Spawn, HTTP, fs), `client.test.ts` gegen den echten
WP-10-Server (`startTestServer`), `launcher.integration.test.ts` mit einem Fake-Server-Skript im
Temp-Ordner (echte Prozesse, Port 0, Temp-`PARALLAX_HOME`, Chrome ersetzt; auch zwei Launcher
gleichzeitig → ein Server, zwei Fenster).
