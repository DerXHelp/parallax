# Entscheidungen (ADRs)

Kurze Architektur-Entscheidungen. **Nur anhängen**, nichts umschreiben. Wird eine Entscheidung
revidiert, kommt ein neuer Eintrag, der auf den alten verweist.

Format: `ADR-NNN – Titel` · Datum · WP · Kontext → Entscheidung → Folgen.

---

## ADR-001 – ESLint 9 statt ESLint 10
- **Datum/WP:** 15.10.2026, WP-00
- **Kontext:** ESLint 10.12 ist `latest`, aber `eslint-plugin-react` 7.37.5 (nötig für
  `react/jsx-no-literals`, „kein UI-String ohne `t()`“) unterstützt laut Peer-Range nur bis
  ESLint `^9.7`. Ein Ersatz mit gleichwertiger Regel existiert nicht.
- **Entscheidung:** `eslint@^9.39.5` und `@eslint/js@^9.39.5` (Dist-Tag `maintenance`), Flat Config
  über `defineConfig` aus `eslint/config`.
- **Folgen:** Kein Peer-Konflikt. Upgrade auf ESLint 10, sobald `eslint-plugin-react` es unterstützt.

## ADR-002 – TypeScript 6.0 statt 7.0
- **Datum/WP:** 15.10.2026, WP-00
- **Kontext:** TypeScript 7.0.2 (native) ist `latest`, `typescript-eslint` 8.71.2 verlangt aber
  `typescript >=4.8.4 <6.1.0`.
- **Entscheidung:** `typescript@~6.0.3`.
- **Folgen:** Upgrade auf TS 7, sobald `typescript-eslint` es unterstützt (Typecheck-Zeiten sinken dann).

## ADR-003 – TS-Projektreferenzen: shared composite, Rest `noEmit` mit `rootDir` als Importgrenze
- **Datum/WP:** 15.10.2026, WP-00
- **Kontext:** „Web darf nie Server-Code importieren“ soll auch der Compiler erzwingen, ohne dass
  Server und Web Deklarationen erzeugen müssen (TS2742-Probleme mit pnpm).
- **Entscheidung:** `src/shared` ist `composite` (`emitDeclarationOnly` nach `.tsbuild/shared`).
  `src/server`, `src/web` und `tsconfig.tools.json` sind `noEmit`, referenzieren `src/shared` und
  setzen `rootDir: "."`. Ein Import über die eigene Grenze hinweg ergibt TS6059. Root-`tsconfig.json`
  ist eine Solution-Datei; `pnpm typecheck` = `tsc -b`. Zusätzlich ESLint `no-restricted-imports`.
- **Folgen:** Skripte (`tsconfig.tools.json`) dürfen Server-Module importieren (z. B. Preflight).
  Aliase: `@shared/*` überall, `@web/*` nur im Web; tsconfig, Vite, Vitest und esbuild konsistent
  (`repo.config.ts`).

## ADR-004 – Server-Bundle mit esbuild, npm-Pakete extern
- **Datum/WP:** 15.10.2026, WP-00
- **Kontext:** `dist/server.js` soll direkt mit `node` startbar sein. pino-Transports (Worker-Threads)
  und das Agent SDK vertragen kein Bundling.
- **Entscheidung:** `scripts/build-server.ts` (esbuild-API): ESM, `platform: node`, `target: node22`,
  `packages: 'external'`, Alias nur `@shared`. Eigener Code und `src/shared` werden gebündelt.
- **Folgen:** `pnpm start` braucht ein installiertes `node_modules` (ist bei `git clone` +
  `pnpm install` gegeben).

## ADR-005 – Vitest-Projekte `node` und `web` mit happy-dom
- **Datum/WP:** 15.10.2026, WP-00
- **Kontext:** Komponenten-Tests (WP-14/15/16) brauchen ein DOM; spätere Pakete dürfen
  `package.json` nicht ändern.
- **Entscheidung:** Vitest 5 mit `test.projects`: `node` (server, shared, scripts, test) und `web`
  (`happy-dom`, `@testing-library/react`, `@testing-library/dom`, `@testing-library/user-event`).
  happy-dom statt jsdom: schlanker, keine Build-Skripte. Keine Vitest-Globals.
  `globalSetup` setzt `PARALLAX_HOME=<tmp>` und `PARALLAX_PORT=0`, falls nicht gesetzt.
- **Folgen:** Falls happy-dom für Radix/virtua nicht reicht, jsdom über den Koordinator nachziehen.

## ADR-006 – Dev-Konventionen: Ports, Home, CLI-Flags
- **Datum/WP:** 15.10.2026, WP-00
- **Kontext:** Dev-Läufe dürfen weder das produktive Parallax (Default-Port 4711) noch
  `%LOCALAPPDATA%\Parallax` berühren (Review A.7).
- **Entscheidung:** `pnpm dev` startet den Server mit `--dev --backend=fake --port=4712
  --home=.parallax-dev` (ignoriert), Vite auf `127.0.0.1:5173` mit Proxy `/api` (HTTP + WS) auf 4712.
  Alle Server-Routen inkl. WebSocket liegen unter `/api/` (z. B. `/api/ws`). Die Flags `--dev`,
  `--backend`, `--port`, `--host`, `--home` sind die Schnittstelle für die Config in WP-10
  (Vorrang: Flags > Env `PARALLAX_*` > Settings > Defaults). Konstanten in `repo.config.ts`.
- **Folgen:** WP-10 übernimmt die Flags in seine zod-validierte Config; im Dev-Modus ist die
  Vite-Origin `http://127.0.0.1:5173` zusätzlich erlaubt.

## ADR-007 – Theme-Tokens nach shadcn-Konvention, Dark per Default
- **Datum/WP:** 15.10.2026, WP-00
- **Kontext:** Dark ist Default, Light und System sind wählbar; shadcn-Komponenten nutzen
  `dark:`-Varianten.
- **Entscheidung:** Light-Tokens in `:root`, Dark-Tokens in `.dark`,
  `@custom-variant dark (&:is(.dark *))`; `index.html` setzt `class="dark"` auf `<html>`.
  Zusätzliche Tokens: `success`, `warning`, `info`, `status-{working,waiting,done,error,idle}`.
  Fonts: Inter Variable (UI) und JetBrains Mono Variable (Code), lokal über @fontsource-variable.
- **Folgen:** WP-14 schaltet nur die Klasse `dark` auf `<html>` um (System über `matchMedia`).

## ADR-008 – `@anthropic-ai/sdk` als direkte Abhängigkeit, `@types/node` auf Node 22
- **Datum/WP:** 15.10.2026, WP-00
- **Kontext:** Das Agent SDK hat die Peers `@anthropic-ai/sdk`, `@modelcontextprotocol/sdk` und
  `zod`. Mit pnpm sind automatisch installierte Peers aus dem eigenen Code nicht importierbar.
  `engines.node` ist `>=22`.
- **Entscheidung:** `@anthropic-ai/sdk` direkt (Typen für den Normalizer, z. B. Content-Blocks);
  `@modelcontextprotocol/sdk` bleibt automatisch installierter Peer. `@types/node@^22`, damit
  der Code auf der Untergrenze läuft (Standard bleibt Node 26).
- **Folgen:** SDK-Upgrades prüfen auch die Peer-Ranges (`docs/sdk-upgrade.md`, später).

## ADR-009 – Markdown ist von Prettier ausgenommen
- **Datum/WP:** 15.10.2026, WP-00
- **Kontext:** `docs/plan.md` muss eine exakte Kopie bleiben; Doku wird von Hand gepflegt.
- **Entscheidung:** `.prettierignore` enthält `**/*.md`, außerdem Fixtures (`*.jsonl`) und Lockfile.
- **Folgen:** Markdown-Formatierung ist Konvention, kein Check.

## ADR-010 – SDK-Fixture-Format v1 (JSONL mit Header und Event-Kinds)
- **Datum/WP:** 15.10.2026, WP-01
- **Kontext:** Normalizer-Snapshots (WP-12) und FakeBackend (WP-13) brauchen echte, abspielbare
  SDK-Streams inklusive Permission-Entscheidungen, Eingaben und Control-Aufrufen – ohne persönliche Daten.
- **Entscheidung:** Eine Datei pro Szenario `test/fixtures/sdk/<szenario>.jsonl`: Zeile 1 Header
  `{fixtureVersion:1, scenario, description, sdkVersion, cliVersion, recordedAt, options}`, danach
  `{seq (1…n lückenlos), tMs, kind, payload}` mit `kind` ∈ `message` (SDKMessage unverändert),
  `canUseTool`, `decision`, `input`, `control`, `call`, `stderr`, `error`, `abort`, `mark`, `spawn`,
  `exit`, `process`. Validierung per zod (`scripts/record/format.ts`). Bereinigung mit Platzhaltern
  (`<HOME>`, `<SCRATCH>`, `<USER>`, `<EMAIL>`, `<ORG>`, `<TOKEN>` …); gestreamte Blöcke werden als Ganzes
  bereinigt und neu auf die Deltas verteilt. Rohaufzeichnungen nur in `.recordings/` (ignoriert).
- **Folgen:** Konsumenten ignorieren unbekannte Kinds/Typen. Formatänderungen erhöhen `fixtureVersion`.
  Details: `docs/sdk-findings.md`, Abschnitt „Fixture-Format“.

## ADR-011 – Recorder-Guards für Live-Läufe
- **Datum/WP:** 15.10.2026, WP-01
- **Kontext:** Live-Aufrufe sind nur mit Freigabe und nur über den Abo-Login erlaubt; andere Subagenten
  dürfen nicht versehentlich Tokens verbrauchen.
- **Entscheidung:** `pnpm record` startet ein Live-`claude` nur mit `PARALLAX_LIVE=1`, nach erfolgreichem
  `claude auth status` (`claude.ai`/`firstParty`) und – außer für `auth-probe` – nur nach einem
  erfolgreichen Auth-Probe. Abbruch und Blockade-Flag (`.recordings/spike-state.json`, Aufhebung nur mit
  `--unblock`) bei `apiKeySource ≠ none`, Auth-/Billing-Fehlern, `credits_required`, `rejected`,
  `startup_failure_reason`; Abbruch bei > 2 USD geschätztem Gesamtverbrauch aller Spike-Läufe.
  Env ohne `ANTHROPIC_API_KEY`/`_AUTH_TOKEN`/`_BASE_URL`. Modell immer `haiku`.
- **Folgen:** Neu-Aufzeichnungen (z. B. nach SDK-Upgrade) laufen mit denselben Guards; das Budget gilt
  pro lokalem `spike-state.json` und muss bei einer neuen Freigabe bewusst zurückgesetzt werden.

## ADR-012 – „Regel merken“: vier Ziele, Default `session`, der Server baut `updatedPermissions`
- **Datum/WP:** 15.10.2026, WP-02 (Entscheidung des Koordinators)
- **Kontext:** Die CLI schlägt in `canUseTool.suggestions` `addRules` (meist Ziel `localSettings`),
  `addDirectories` und fast immer `setMode acceptEdits` vor. Ungefiltert zurückgegeben schaltet das die
  Session in `acceptEdits` und schreibt Regeln ins Repo; Regeln verhindern Rückfragen zudem nicht
  immer (`blockedPath`, F.3). Der Plan („Permission-Karten“) sieht die Ziele session/local/project/user vor.
- **Entscheidung:** Der Contract bildet alle vier Ziele ab (`RULE_DESTINATIONS = ['session',
  'localSettings', 'projectSettings', 'userSettings']`, `permissionOffer.ruleDestinations`,
  `permissionResponse.remember`). UI-Default ist `session`; `projectSettings` (schreibt ins Repo) und
  `userSettings` (global) kennzeichnet die UI deutlich (WP-16). Der Client sendet nur die **Absicht**
  (`remember: <Ziel> | null`, `acceptEdits: boolean`); der Server baut `updatedPermissions` selbst aus
  den gespeicherten `suggestions` (`addRules`/`addDirectories` mit dem gewählten Ziel, `setMode
  acceptEdits` nur bei `acceptEdits: true` und immer mit `destination: 'session'`). Ziel nicht im
  Angebot → `DECISION_OPTION_UNAVAILABLE`. Keine Option verspricht „nie wieder fragen“.
- **Folgen:** XSS oder Fehler im Client können keine Regeln/Modi einschleusen, die die CLI nicht
  vorgeschlagen hat. `cliArg` ist kein wählbares Ziel. Abbildung tabellengetestet in WP-13.

## ADR-013 – Build-ID per `define` in Web- und Server-Bundle
- **Datum/WP:** 15.10.2026, WP-02 (Freigabe des Koordinators für die Root-Configs)
- **Kontext:** Eine neue `buildId` im `hello` soll offene Fenster nach `git pull` neu laden (A.2).
  Web (Vite) und Server (esbuild) werden in getrennten Prozessen gebaut und brauchen denselben Wert.
- **Entscheidung:** `resolveBuildId()` in `repo.config.ts`: `PARALLAX_BUILD_ID` (falls gesetzt), sonst
  `<package.version>+<git-Kurzhash>`, bei unsauberem Arbeitsbaum zusätzlich `.dirty-<8 Hex>` (SHA-256
  über `git status --porcelain` und `git diff HEAD`). Deterministisch, daher in beiden Builds gleich.
  `vite.config.ts` (nur `vite build`) und `scripts/build-server.ts` setzen `define
  __PARALLAX_BUILD_ID__`; `src/shared/build.ts` liest es als `BUILD_ID`, ohne Bundle (Vite-Dev-Server,
  tsx, Vitest) gilt `'dev'`. Das Server-Bundle trägt die ID zusätzlich in der ersten Zeile.
- **Folgen:** Kein Zeitstempel, also kein Reload bei identischem Stand. Unversionierte neue Dateien
  ändern die ID nur über ihren Namen in `git status`. Ohne git: `<version>+nogit`.

## ADR-014 – Design-Schritte über einen General-Purpose-Agenten in Planer-Rolle
- **Datum/WP:** 15.10.2026, Koordinator (WP-02, gilt auch für WP-13)
- **Kontext:** Die Umsetzungsstrategie sieht für die schwierigsten Pakete einen Plan-Subagenten vor
  dem Coden vor. Der Plan-Agent kann keine Dateien schreiben; sein Design landete sonst vollständig
  im Kontext des Koordinators.
- **Entscheidung:** Ein General-Purpose-Agent übernimmt die Planer-Rolle, schreibt ausschließlich
  das Design in `docs/wp/WP-xx.md` (kein Code) und berichtet ≤ 250 Wörter. Ein zweiter Agent setzt
  das Design danach um und füllt den Ergebnisteil.
- **Folgen:** Das Design ist versioniert und für Folge-Pakete nachlesbar; der Koordinator-Kontext
  bleibt klein. Die Trennung Design → Umsetzung bleibt wie im Plan erhalten.

## ADR-015 – HTTP-/Auth-Contract: Launcher-Token im Lockfile, kurzlebige Einmal-Codes
- **Datum/WP:** 15.10.2026, R0-Fixes (Entscheidung des Koordinators zu R0-01)
- **Kontext:** A.8 sieht `#code=` → `POST /api/auth` → Geräte-Cookie vor, B/C.8 ein Lockfile mit
  Health-Ping und Single-Instance. Offen war, wie ein erneuter Start bei laufendem Server einen neuen
  Code bekommt, und wie der Client „nicht angemeldet“ von „nicht erreichbar“ unterscheidet (ein im
  Upgrade abgelehnter WebSocket ist im Browser nur Close 1006). WP-10 (Server) und WP-14 (Client)
  bauen parallel.
- **Entscheidung:** Neues Contract-Modul `src/shared/http.ts` (Pfade, Schemas, `authCookieName(port)`
  = `parallax_<port>`, Fehlerkörper = `ErrorPayload`). Der Server schreibt nach `listen`
  `PARALLAX_HOME/server.lock.json` mit Port, PID, Instanz-UUID und einem zufälligen
  **Launcher-Token** (32 Byte, base64url). Ein erneuter Start liest das Lockfile, prüft per
  `GET /api/health` die Instanz-UUID und holt mit `POST /api/launcher/code`
  (`Authorization: Bearer <launcherToken>`, **ohne** Origin) einen einmal nutzbaren Code mit TTL
  ≤ 60 s. Requests ohne Origin sind nur dort zulässig; alle Browser-Requests behalten die
  Origin-/Host-/`Sec-Fetch-Site`-Pflicht (A.8). Der erste Start erzeugt den Code direkt im
  Server-Prozess. `GET /api/auth/status` antwortet immer 200 (`authenticated`, `serverInstanceId`);
  der Client fragt ihn vor dem WS und nach abnormalem Close. Dev: Origin **und** Host
  `127.0.0.1:5173` zusätzlich erlaubt, eine Dev-URL mit Code (TTL 10 min) wird geloggt. Neuer
  Fehlercode `LAUNCHER_TOKEN_INVALID`.
- **Folgen:** Keine HMAC-Variante, kein Code im Log außer im Dev-Modus, kein Code in URLs außer
  im Fragment. Ownership: Server WP-10 (`http/auth.ts`, `http/origin.ts`), Client WP-14
  (`state/auth.ts`), Launcher und Lockfile WP-21. Details: `docs/architecture.md` §5.1.

## ADR-016 – Anzeige-Status `needs-resume` für unterbrochene Sessions mit abgelaufenen Karten
- **Datum/WP:** 15.10.2026, R0-Fixes (Entscheidung des Koordinators zu R0-14)
- **Kontext:** Nach einem Serverneustart mit offener Entscheidung ist die Session `interrupted`
  und die Karte read-only „abgelaufen“ (A.10). Ohne den Nutzer geht es nicht weiter („Fortsetzen &
  Plan freigeben“), `needsAttention` war aber `false`.
- **Entscheidung:** Neue Zeile 3 in `deriveDisplayStatus`: `runState = interrupted` und
  `decisions.expired > 0` → `kind: 'needs-resume'`, `needsAttention: true`, `sortBucket: 0`. Sie
  zählt zu „Wartet auf dich (n)“ und hat ein eigenes Icon/i18n-Schlüssel (`status.needs-resume`),
  unterscheidbar von aktiven Entscheidungen. `notificationFor` meldet dafür nichts (der Zustand
  entsteht nur beim Serverstart). Kein neuer `runState`, keine neuen Fakten.
- **Folgen:** `DISPLAY_STATUS_KINDS` hat 14 Werte; WP-14 braucht Icon und Übersetzung. `canSleep`
  bleibt unverändert (`interrupted` schläft nie). Tabelle: `docs/architecture.md` §7.

## ADR-017 – Eine Pfadregel-Implementierung in `@shared/paths`, Feature-Slots statt Querimporte
- **Datum/WP:** 15.10.2026, R0-Fixes (Koordinator-Vorgabe zu R0-02/R0-03)
- **Kontext:** WP-10 und WP-11 laufen parallel und brauchen beide den sicherheitskritischen
  UNC-/Device-/ADS-Filter (C.10); Owner des Pfad-Helfers ist WP-10. WP-15 rendert die Plan-Karte von
  WP-16, WP-16 braucht Markdown und Diff-Vorschau von WP-15 – beide laufen parallel in Welle 1b.
- **Entscheidung:** Die reinen Pfadregeln (`windowsPathIssue`, `windowsPathKey`, …) liegen getestet
  und eingefroren in `src/shared/paths.ts`. `src/server/lib/paths.ts` (WP-10) ergänzt nur
  Dateisystem-Prüfungen (`assertSafePath`, `checkCwd`); WP-11 und das Web importieren
  `@shared/paths` direkt, niemand dupliziert die Regeln. `lib/process.ts` gehört WP-11. Im Web
  liefert WP-14 `src/web/shell/slots.tsx` (`FeatureSlots`: Shell-Slots plus `DecisionCard`,
  `Markdown`, `ToolInputPreview`); Features importieren einander nie, WP-20 setzt die echten
  Komponenten in `App.tsx` ein. i18n-Wörterbücher je Feature in `features/<f>/i18n/` (Stubs von
  WP-14, statisch registriert), Playground per `import.meta.glob`, `src/web/{ui,lib,state,i18n}` in
  Welle 1b read-only.
- **Folgen:** Datei-genaue Ownership in `CLAUDE.md` und `docs/architecture.md` §2.1; keine
  gemeinsam bearbeitete Datei zwischen WP-10/11/12/14 bzw. WP-13/15/16.

## ADR-018 – Request-Guard nach gematchter Route, Default-deny, zweite Linie in der WS-Route
- **Datum/WP:** 15.10.2026, R1-Fixes Server (R1-01, BLOCKER)
- **Kontext:** Der Guard verglich den **rohen** URL-Pfad mit `API_PATHS`, der Router (find-my-way)
  dekodiert dagegen Prozent-Kodierung und reduziert die Absolute-Form vor dem Matching. `/%61pi/ws`
  oder `GET http://127.0.0.1:P/api/blob/<id>` galten als „statisch“ – WS und Blobs waren ohne Cookie
  und sogar von jeder Website aus erreichbar (Cross-Site-WebSocket, nach WP-13/20 Codeausführung).
- **Entscheidung:** Klassifiziert wird nach dem Muster der **gematchten Route**
  (`request.routeOptions.url`) plus Methode (`http/origin.ts`, Tabelle §5.1); nicht gelistete
  Routen/Methoden sind `mutation` (Origin + same-origin + Cookie, auch für GET), GET/HEAD ohne Route
  (404) wie `public-get`. Vor der Tabelle: Host-Prüfung, Request-Target nur in Origin-Form, auf
  API-Routen nur kanonische Rohpfade (`/api/<seg>/…`, Segmente `[A-Za-z0-9_-]`) → sonst 400
  `VALIDATION_FAILED {reason:'request_target'}`; WebSocket-Upgrades nur auf `/api/ws` → sonst 400
  `INVALID_MESSAGE {reason:'upgrade_not_allowed'}` (`@fastify/websocket` schlösse sonst auf jeder
  GET-Route den Handshake ab). Die WS-Route prüft das Upgrade zusätzlich selbst
  (`attach(app, {authorizeUpgrade})`: `preValidation` mit HTTP-Fehlerantwort, im WS-Handler
  `terminate()` als letzte Linie). Kein Contract-Typ betroffen.
- **Folgen:** Neue Routen (z. B. `/api/file`) sind ohne Änderung am Guard geschützt; die
  Static-Route ist `STATIC_ROUTE = '/*'` (Default-Prefix von `@fastify/static`). Regressionstests
  über rohe Sockets (kodiert, doppelt kodiert, Absolute-Form, Groß-/Kleinschreibung, Trailing
  Slash, `..`, `;`, HEAD) für HTTP, Blob und WS, mit und ohne Web-UI.

## ADR-019 – WS-Upgrade: `Sec-Fetch-Site` nur prüfen, wenn vorhanden
- **Datum/WP:** 15.10.2026, R1-Fixes Server (V1-01, BLOCKER; Entscheidung des Koordinators)
- **Kontext:** Chrome/Edge senden beim WebSocket-Handshake kein `Sec-Fetch-Site` (bei `fetch`
  schon). Die Contract-Zeile verlangte `same-origin` – jeder echte Browser bekam 403, die App
  verband nie. Die Integrationstests sahen es nicht, weil `connectWs` den Header immer mitschickte.
- **Entscheidung:** Für den WS-Upgrade sind passender `Origin` (∈ `allowedOrigins`), `Host` und ein
  gültiges Geräte-Cookie Pflicht; `Sec-Fetch-Site` wird nur geprüft, wenn vorhanden, und muss dann
  `same-origin` sein (`cross-site`, `same-site`, `none` → 403). Für Nicht-GET-HTTP-Requests bleibt
  `Sec-Fetch-Site: same-origin` Pflicht. Der Test-Client `connectWs` sendet standardmäßig kein
  `Sec-Fetch-Site` mehr (wie Edge/Chrome).
- **Folgen:** Browser senden beim Handshake immer `Origin`; fremde Seiten (auch andere Ports auf
  127.0.0.1, „same-site“) scheitern an der Origin-Prüfung, Nicht-Browser am Cookie. architecture §5,
  §5.1, Diagramme (a)/(h) angepasst. Der Vite-Proxy (Dev) reicht die Header nur durch – unverändert.

## ADR-020 – Store-Datei mit neuerer `schemaVersion`: Start-Abbruch, Datei bleibt unverändert
- **Datum/WP:** 15.10.2026, R1-Fixes Server (R1-06; Entscheidung des Koordinators)
- **Kontext:** Eine neuere `schemaVersion` (neuerer Build auf demselben `PARALLAX_HOME`, z. B. ein
  zweiter Checkout) landete in der Quarantäne, danach auch die `.bak`, und es wurden Defaults
  geschrieben – ein Downgrade leerte `sessions.json` ohne Rückweg.
- **Entscheidung:** `JsonStore.load()` verwirft bei neuerer Version (Hauptdatei oder `.bak`) mit
  `StoreVersionTooNewError` (neuer Fehlercode `STORE_VERSION_TOO_NEW {file, version, supported}`,
  englische Meldung „… update Parallax. The file was left unchanged …“). Die Datei wird weder
  verschoben noch migriert noch überschrieben; der Store bleibt gesperrt (`get`/`set` werfen,
  `flush` schreibt nichts), und es wird grundsätzlich erst geschrieben, nachdem die Datei gelesen
  wurde (auch nach einem `set()` vor `load()`). Gilt für alle JsonStores (`sessions.json`,
  `settings.json`, `auth-secret.json`, `decisions.json`, künftig `processes.json`). Der Server
  bricht den Start ab (WP-20: Meldung auf stderr + Log, Exit-Code
  `STORE_VERSION_TOO_NEW_EXIT_CODE` = 3). Korrupte Dateien bleiben bei Quarantäne.
- **Folgen:** Kein Nur-Lese-Betrieb (einfacher, kein halber Zustand); der Launcher (WP-21) kann
  Exit-Code 3 als „Parallax aktualisieren“ anzeigen. Die WP-14-Übersetzung des Codes kam im selben
  Schritt (errors.en/de.ts, siehe R1.md „Umsetzung Server“).

## ADR-021 – `buildEnv`: persistente Umgebungsvariablen (Nexus) und Session-Marker
- **Datum/WP:** 15.10.2026, R1-Fixes Server (R1-03, R1-09; Entscheidung des Koordinators)
- **Kontext:** C.2 entfernt `npm_*`/`PNPM_*`/`NODE_OPTIONS` pauschal (Laufzustand von `pnpm run`) –
  das traf auch rechnerweit gesetzte Variablen wie `NPM_CONFIG_REGISTRY` (Firmen-Nexus) in den
  Sessions. Zugleich ließ die Liste `AI_AGENT` (`claude-code_<version>_agent`) der aufrufenden
  Claude-Session durch.
- **Entscheidung:** Drei Klassen (`envRemovalReason`): `session` – `CLAUDECODE`, `CLAUDE_CODE_*`
  (außer Allowlist), `CLAUDE_AGENT_SDK_*`, `CLAUDE_PID`, `CLAUDE_EFFORT`, `AI_AGENT`,
  `CLAUDE_PROJECT_DIR`, `CLAUDE_ENV_FILE`, `CLAUDE_PLUGIN_ROOT`, `CLAUDE_PLUGIN_DATA`, geerbte
  `PARALLAX`/`PARALLAX_ENTRY_ID`; `run_state` – `INIT_CWD`, `npm_lifecycle_*`, `npm_package_*`,
  `npm_execpath`, `npm_node_execpath`, `npm_command`, `npm_config_user_agent`, `npm_config_node_gyp`,
  `PNPM_SCRIPT_SRC_DIR`, `PNPM_PACKAGE_NAME`, `pnpm_config_verify_deps_before_run` (beobachtet mit
  pnpm 12.8); `machine_overridable` – übrige `NPM_*`/`PNPM_*`, `NODE_OPTIONS`, `NODE_ENV`. Nur die
  letzte Klasse bleibt erhalten, wenn derselbe Name dauerhaft in `HKCU\Environment` oder
  `HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Environment` steht **und** der Wert exakt
  dem Prozess-Env entspricht (REG_EXPAND_SZ expandiert). `session`/`run_state` werden immer entfernt,
  auch wenn sie persistent gesetzt wären. Registry-Lesen: `reg.exe query` per System32-Pfad ohne
  Shell (`lib/registry.ts readPersistentEnvironment`), einmal je `ClaudeIntegration` gecacht,
  Fehler → keine Ausnahme (fail closed), injizierbar (`persistentEnv`). Zusätzlich Option
  `target: 'terminal'` (Phase 2): stammt das Basis-Env aus einer Claude-Session, werden deren
  Tool-Shell-Variablen (`GIT_EDITOR`, `GIT_TERMINAL_PROMPT`, `GIT_ASKPASS`, `GCM_INTERACTIVE`,
  `COREPACK_ENABLE_AUTO_PIN`, `NO_COLOR`, `PYTHONIOENCODING`, `PSExecutionPolicyPreference`) mit
  derselben Persistenz-Ausnahme entfernt; `NoDefaultCurrentDirectoryInExePath` bleibt.
- **Folgen:** Kein Profil-Workaround `${env:NPM_CONFIG_REGISTRY}` mehr nötig; `buildEnvReport`
  meldet `keptPersistent`. Werte landen nie im Repo/Log (Tests mit Platzhaltern). OEM-Codepage der
  `reg.exe`-Ausgabe kann Nicht-ASCII-Werte verfälschen → kein Treffer (fail closed).

## ADR-022 – Spawns nur mit absolutem `.exe`-Pfad
- **Datum/WP:** 15.10.2026, R1-Fixes Server (R1-04)
- **Kontext:** libuv sucht einen Programmnamen ohne Pfad zuerst im `cwd` des Kindes (außer
  `NoDefaultCurrentDirectoryInExePath` steht im übergebenen Env). Ein geklontes Repo mit `git.exe`
  im Wurzelordner würde beim Git-Branch-Abruf (WP-13) oder „Im Explorer zeigen“ (WP-21) ausgeführt.
- **Entscheidung:** `assertSpawnableFile` (in `runFile`, `spawnHidden`, taskkill-Pfad) verlangt
  einen absoluten, sicheren Windows-Pfad (`@shared/paths`) mit Endung `.exe` – nackte Namen,
  relative/Laufwerks-relative, UNC-, Device- und ADS-Pfade sowie `.cmd`/`.bat`/`.ps1`/`.com` werfen
  `TypeError`. Aufrufer lösen Namen mit `resolveExecutable(name, env)` (lib/windows.ts, PATH ohne
  cwd, npm-Shims) oder `systemTool(name)` (System32) auf. Der Recorder nutzt `runFile` mit
  System32-Pfaden.
- **Folgen:** WP-13 (Git-Branch je Turn) und WP-21 (Edge, Explorer) müssen vorab auflösen; Hinweis
  in R1.md „Umsetzung Server“.

## ADR-023 – Bind-Adresse fest `127.0.0.1`
- **Datum/WP:** 15.10.2026, R1-Fixes Server (R1-05)
- **Kontext:** `--host`/`PARALLAX_HOST` erlaubten jede IP (`0.0.0.0` öffnete den Server ins Netz;
  ein Nicht-Browser setzt `Host` beliebig). Andere Loopback-Adressen sind mit `allowedHosts` ohnehin
  unbenutzbar. Plan „Sicherheit“/A.8: nur `127.0.0.1`.
- **Entscheidung:** `loadConfig` akzeptiert Flag und Env weiter (ADR-006), lehnt aber jeden Wert
  außer `127.0.0.1` mit `ConfigError` ab; `ServerConfig.host` ist der Literal-Typ `'127.0.0.1'`.
- **Folgen:** WP-20 übergibt `config.host` an `listen`; der WP-00-Stub `main.ts` wird dabei ersetzt.

## ADR-024 – Windows-Helfer in `src/server/lib/` (PATH-Suche, npm-Shims, Registry, Edge)
- **Datum/WP:** 15.10.2026, R1-Fixes Server (R1-08; Freigabe des Koordinators, erweitert)
- **Kontext:** `searchPath`, `resolveCmdShim` (claude/resolveClaude.ts) und `findEdge`,
  `regQuery`, `parseRegDefaultValue` (claude/preflight.ts) sind generisch; WP-21 darf `claude/`
  nicht ändern, R1-04 braucht die PATH-Suche im Prozess-Kontext.
- **Entscheidung:** Verschiebung ohne Logikänderung nach `lib/windows.ts` (`FsProbe`,
  `nodeFsProbe`, `createMemoryFs`, `getEnvVar`, `searchPath`, `resolveCmdShim`, neu
  `resolveExecutable`), `lib/registry.ts` (`regQuery`, `regKeyQuery`, `parseRegDefaultValue`,
  `parseRegValues`, `readPersistentEnvironment`) und `lib/edge.ts` (`findEdge`); Owner WP-11.
  `RunFileFn` liegt in `lib/process.ts`. `claude/*` importiert von dort, keine Alias-Exporte.
- **Folgen:** `ClaudeFsDeps`/`nodeFsDeps` heißen jetzt `FsProbe`/`nodeFsProbe`; architecture §2.1,
  §2.2 und `lib/README.md` ergänzt.

## ADR-025 – Auto-Retry nur nach Absturz im Leerlauf
- **Datum/WP:** 15.10.2026, R1-Fixes Server (Koordinator-Entscheidung zu WP-13 §3.5.12/§7)
- **Kontext:** A.10 „Auto-Retry nur aus idle“ ließ offen, ob ein im Leerlauf abgestürzter Prozess
  neu gestartet oder bis zum nächsten Prompt ruhend gelassen wird.
- **Entscheidung:** Auto-Retry **nur** nach einem Absturz im Leerlauf (`expected: false`, Code
  `CLAUDE_PROCESS_CRASHED`, vorher `runState idle`, leere Queue, keine offene Entscheidung):
  Neustart wie `session.resume` ohne Prompt, höchstens 3 in Folge, Backoff 2 s / 10 s / 30 s, Zähler
  zurück nach erfolgreichem Turn oder 5 min Laufzeit; Nutzerbefehle, die starten oder schließen,
  brechen den Timer ab. Absturz während der Arbeit oder mit offener Entscheidung → `error` + „Neu
  starten“, nie automatisch (keine Wiederholung von Seiteneffekten). Festgehalten in architecture §9.
- **Folgen:** WP-13b setzt `retry.ts` so um (Design §3.5.12); `options.autoRetry: false` bleibt als
  Schalter.

## ADR-026 – Seiten-CSP mit `style-src 'self' 'unsafe-inline'`
- **Datum/WP:** 15.10.2026, R1-Fixes Server (R1-10, Nachtrag zu WP-10 Abweichung Nr. 2)
- **Kontext:** Radix/shadcn fügen `<style>`-Elemente ein (z. B. ScrollArea); C.10 nennt nur
  `'self'`.
- **Entscheidung:** `style-src 'self' 'unsafe-inline'` bleibt; `script-src 'self'` strikt, `img-src`,
  `font-src` (über `default-src`) und `connect-src` nur `'self'` (+ eigener WS) – injiziertes CSS kann
  nichts nach außen leiten. Restrisiko: CSS-Injection für UI-Redressing.
- **Folgen:** Später enger (`style-src-elem 'self' 'sha256-…'`, `style-src-attr 'unsafe-inline'`),
  sobald WP-15/16 die tatsächlich injizierten Styles kennen; `require-trusted-types-for 'script'`
  prüfen (Follow-up).

## ADR-030 – Watcher-Ignores an der Wurzel verankert, Dev-Port je Worktree per Env
- **Datum/WP:** 15.10.2026, R1-Fixes Web (R1W-01, R1W-23)
- **Kontext:** Vite und Vitest geben `server.watch.ignored` an chokidar, das **absolute** Pfade
  prüft. Das relative Muster `**/.worktrees/**` traf in einem Checkout unter `.worktrees/<wp>`
  jede Datei: kein HMR, `vitest watch` reagierte nicht – genau dort arbeiten WP-15/16. Außerdem
  belegten alle Worktrees denselben festen Port 5173 (`strictPort`).
- **Entscheidung:** `repo.config.ts` liefert `watchIgnores(repoRoot)` – Matcher-Funktionen
  (`insideDir`, `path.relative`, unter Windows case-insensitiv) für `.worktrees`,
  `.claude/worktrees`, `dist`, `.tsbuild`, `coverage` **dieses** Checkouts; `vite.config.ts` und
  `vitest.config.ts` nutzen sie. `worktreeGlobs` bleibt nur für Vitest `test.exclude`
  (wurzelrelativ). ESLint-`globalIgnores`, tsconfig-`exclude` und `tsx watch --exclude` sind relativ
  zur Config bzw. `cwd` und blieben unverändert. Der Vite-Port kommt aus `devWebPort()`:
  `PARALLAX_DEV_WEB_PORT` (zod-geprüft, 1024–65535), sonst `DEV_WEB_PORT` aus dem neuen,
  importfreien `src/shared/devPorts.ts` (von `@shared/http` re-exportiert – keine Warnungen des
  Vite-Config-Loaders mehr).
- **Folgen:** HMR und `vitest watch` funktionieren in jedem Worktree (manuell geprüft). Ein
  abweichender Port taugt nur für den Playground: der Dev-Server erlaubt mit `--dev` nur die Origin
  `127.0.0.1:5173` (`allowedOrigins`); `pnpm dev` mit Server läuft weiter auf 5173/4712.

## ADR-031 – `DecisionCard`: eine bedienbare Instanz in der Leiste, Endzustand im Transkript
- **Datum/WP:** 15.10.2026, R1-Fixes Web (R1W-03, Koordinator-Entscheidung Variante A)
- **Kontext:** WP-15 rendert die Plan-Karte über den Slot im Transkript, WP-16 dieselbe offene
  Entscheidung in der Leiste. Offen war, wer nach `decision.resolved` rendert (die Karte bekommt
  `null`), ob zwei bedienbare Kopien entstehen und wie abgelaufene Pläne aussehen.
- **Entscheidung:** Variante A (architecture §2.3e): `DecisionCard` rendert offene und abgelaufene
  Entscheidungen und gibt nach der Auflösung `null` zurück. `placement: 'bar'` ist die einzige
  bedienbare Instanz; `placement: 'transcript'` zeigt Plantext, Status und „Zur Entscheidung“, das
  `focusDecision(sessionKey, decisionId)` (`src/web/shell/decision-focus.ts`) aufruft – die Leiste
  registriert dafür `useDecisionFocusHandler`, sonst fokussiert der Helfer die Karte bzw. die
  Leistenregion `[data-decision-bar]` des Panes. Den Endzustand zeichnet WP-15 aus
  `tool_call.decision.outcome` und `tool_call.input`. Kein zusätzliches Slot-Prop.
- **Folgen:** Keine doppelten Kürzel/Fokus-Konflikte; WP-16 liefert keine „aufgelöst“-Darstellung.
  Der FakeHost schreibt das Outcome bei `decision.respond` in den `tool_call` (Demos zeigen den
  Endzustand).

## ADR-032 – Abgeleitete Session-Selektoren statt Store-Form, Render-Isolation in der Shell
- **Datum/WP:** 15.10.2026, R1-Fixes Web (R1W-02, R1W-04, R1W-05, R1W-10)
- **Kontext:** `useSessionView`/`useSessionState` ändern sich mit jedem Delta-Frame; für die
  gruppierte, virtualisierte Liste (Subagent-Items unter der Agent-Karte) und Meta wie `hasEarlier`
  gab es keinen stabilen Hook, und `SessionPane`/Sidebar renderten bei jedem Delta bzw. jeder
  Summary alle Slots/Zeilen neu.
- **Entscheidung:** Hooks `useSessionSelector(key, select, fallback)` und
  `useSummarySelector(key, select, fallback)` (shallow verglichen), `useSessionMeta(key)`,
  `useTopLevelItemIds(key)`/`useChildItemIds(key, toolUseId)` über `selectItemTree` (je
  `view.items` per WeakMap gecacht; Items ohne geladenen Eltern-Tool-Call stehen oben).
  `SessionPane` liest nur Titel + Meta und rendert die Slots über `memo`-Wrapper, `SessionHeader`
  liest seine Summary selbst, Sidebar-Zeilen bekommen primitive Props. `useNowUntil` rendert nur
  noch an Deadlines.
- **Folgen:** Features koppeln sich nie an `state.sessions[key].view`; WP-14 kann die Store-Form
  ändern. Render-Zähler-Tests sichern die Isolation (`shell/render-isolation.test.tsx`).

## ADR-033 – Lokale Hinweise über `state/notices.ts`
- **Datum/WP:** 15.10.2026, R1-Fixes Web (R1W-07, R1W-19)
- **Kontext:** WP-15/16 brauchen kurzlebige Hinweise (Kopieren, Prompt nicht gesendet,
  `DECISION_ALREADY_RESOLVED` aus einem anderen Fenster); ohne API baut jedes Feature eine eigene
  Live-Region. `SettingsMenu` verschluckte Speicherfehler.
- **Entscheidung:** `showNotice({ text, params? } | { error }, { tone?, sessionKey?, durationMs?,
  id? })` (+ `showTextNotice`, `showErrorNotice`, `dismissNotice`, `useNotices`) im Client-Store
  (`ClientState.notices`, max. 5, gleiche `id` ersetzt). Anzeige in der dauerhaft gemounteten Region
  des `NotificationCenter` neben den Server-`notify`; Übersetzung beim Rendern; Fehler
  `role="alert"`. Timer der In-App-Benachrichtigungen werden beim Unmount gelöscht.
- **Folgen:** Eine Hinweisregion je Fenster; die spätere Benachrichtigungs-Arbeit (Phase 2) baut
  darauf auf. Feature-Demos ohne `AppShell` binden `NotificationCenter` selbst ein.

## ADR-034 – Importgrenzen der Features und von `src/shared` per ESLint
- **Datum/WP:** 15.10.2026, R1-Fixes Web (R1W-08, R0-22)
- **Kontext:** „Features importieren einander nie“, „Radix nur in `src/web/ui`“, „nur `state/*`
  schreibt den Store“ waren Konvention; WP-15 und WP-16 laufen parallel. `import fs from 'fs'` in
  `src/shared` meldete nur einen Folgefehler mit falscher Meldung.
- **Entscheidung:** `no-restricted-imports`-Blöcke je Bereich (spätere Blöcke ersetzen die Optionen,
  daher wiederholen sie die Basis-Muster): Feature-Grenze transcript ↔ decisions/composer, keine
  Feature-Importe in shell/state/lib/ui/playground, in i18n nur `features/<f>/i18n/{en,de}`, Radix
  nur in `ui/`, keine Store-Schreiber in Feature-Code (Tests ausgenommen), Node-Builtins mit und
  ohne `node:` in Web und Shared mit eigenen Meldungen.
- **Folgen:** Querimporte fallen beim Lint auf, nicht erst in R2. `App.tsx`/`main.tsx` bleiben frei
  (WP-20 verdrahtet dort). Relative Pfade wie `../decisions` aus einem Unterordner namens
  `decisions` innerhalb von `features/transcript` würden fälschlich gemeldet – dort `./…` nutzen.

## ADR-035 – Bundle: Start-Chunks, Lazy-Regel, Fonts als Dateien, zod ohne JIT
- **Datum/WP:** 15.10.2026, R1-Fixes Web (R1W-09, V1-02, V1-09, V1-06)
- **Kontext:** Ein Chunk mit 569 kB (Warnung), WP-15 bringt Markdown/Shiki/Diff. Vite inlinte die
  kleinste Font-Untermenge als `data:`-URI (CSP `default-src 'self'` blockiert sie); zod 4 prüft per
  `new Function('')`, ob JIT erlaubt ist (CSP-Verletzung bei jedem Start); `/favicon.ico` fehlte.
- **Entscheidung:** `rolldownOptions.output.codeSplitting.groups` `react` (react, react-dom,
  scheduler) und `vendor` (übriges `node_modules`), beide nur `tags: ['$initial']` – dynamische
  Importe behalten eigene Chunks; Warnschwelle bleibt 500 kB. `build.assetsInlineLimit: 0`.
  `src/web/lib/zod-jitless.ts` (`z.config({ jitless: true })`) als erster Import in `main.tsx`
  (zod entscheidet beim Erzeugen eines Objekt-Schemas). Lokales `public/favicon.svg`.
- **Folgen:** Start-Bundle `index` ≈ 121 kB, `react` ≈ 219 kB, `vendor` ≈ 236 kB, keine
  Chunk-Warnung; Build-Konsole ohne CSP-Meldung (geprüft mit der Seiten-CSP). WP-15 lädt
  Markdown/Shiki (JS-Regex-Engine)/Diff per `import()`.

## ADR-036 – Build-ID nur aus Build-Eingaben
- **Datum/WP:** 15.10.2026, R1-Fixes Web (V1-14; ergänzt ADR-013)
- **Kontext:** `resolveBuildId()` wertete `git status`/`git diff` des ganzen Baums aus; eine
  unversionierte Doku-Datei machte die Build-ID „dirty“ und erzwang Reloads ohne Code-Änderung.
- **Entscheidung:** Status und Diff nur über `BUILD_INPUT_PATHSPECS` (`src`, `scripts`,
  `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `*.config.ts`, `tsconfig*.json`).
- **Folgen:** Doku-Änderungen ändern die Build-ID nicht mehr; neue Build-Eingaben außerhalb dieser
  Pfade müssen in die Liste aufgenommen werden.

## ADR-040 – Composer: Ziel-Sperre für Enter bei offener Entscheidung
- **Datum/WP:** 15.10.2026, R2-Fixes Web (R2W-01, Koordinator-Entscheidung Variante B)
- **Kontext:** Enter im Composer beantwortete die gerade angezeigte offene Entscheidung – auch eine,
  die erst während des Tippens erschien (auch von Subagenten): nie eine Freigabe, aber eine
  ungewollte Ablehnung bzw. Plan-Überarbeitung mit dem Text der eigentlich nächsten Anweisung.
- **Entscheidung:** Das Enter-Ziel wird beim ersten Zeichen des Entwurfs fixiert (`'' → nicht
  leer`): nur die Entscheidung, die die Leiste dann zeigt, sofern sie vom Haupt-Agent stammt und
  mindestens `ARM_DELAY_MS` (600 ms, wie die Karten) angezeigt war. „Weiter planen“ in der Leiste
  setzt das Ziel explizit (`requestComposerFocus(sessionKey, decisionId)`). Ohne passendes Ziel
  (Entscheidung erschien beim Tippen, anderes Ziel gewählt, Subagent, aus localStorage
  wiederhergestellter Entwurf) sendet Enter normal (`next`); die Hinweiszeile sagt das, „Als
  Antwort senden“ bzw. „Weiter planen mit Feedback“ ist dann ein expliziter Knopf links der
  Sende-Knöpfe (verschiebt sie nicht; ebenfalls mit Arm-Verzögerung). Ein leeres Feld zeigt die
  Antwort-Darstellung für Haupt-Agent-Entscheidungen, weil das erste Zeichen sie fixieren wird.
  Schlägt eine Antwort fehl, kommen Text und Ziel zurück.
- **Folgen:** Kein Zielwechsel unter den Händen des Nutzers; ein `next`-Prompt wartet dann hinter
  der Entscheidung (gewollt, der Nutzer schrieb eine Anweisung). Tests mit Gegenprobe in
  `composer/Composer.test.tsx`. Das Ziel lebt im Composer (Remount = kein Ziel).

## ADR-041 – Warteschlange nur im Transkript und als Zähler in der Kopfzeile
- **Datum/WP:** 15.10.2026, R2-Fixes Web (R2W-04, Koordinator-Entscheidung)
- **Kontext:** Eingereihte Prompts erschienen dreifach: graue Zeilen im Transkript (WP-15), Liste
  im Composer (WP-16), Badge „n eingereiht“ im Kopf (WP-14).
- **Entscheidung:** Kanonisch ist das Transkript (Plan „Chat-Ansicht“: grau, bis verarbeitet),
  dazu das Kopfzeilen-Badge mit Anzahl. Die Composer-Liste (`QueueList`) entfällt ohne Ersatz-Chip
  (der empfohlene Chip mit „Zu neuesten“ bräuchte eine Querverbindung Composer → Transkript); die
  Zeit bis zum `ack` zeigt der Spinner am Senden-Knopf.
- **Folgen:** Keine Text-Deduplizierung `pending` ↔ `detail.queue` mehr im Composer.

## ADR-042 – Modus/Modell: Picker im Composer, Kopfzeile nur Status
- **Datum/WP:** 15.10.2026, R2-Fixes Web (R2W-03, Koordinator-Entscheidung)
- **Kontext:** Plan „Kopfleiste“ sah die Picker im Kopf vor, WP-16 baute sie in den Composer; Kopf
  und Composer zeigten beide Modus und Modell.
- **Entscheidung:** Bedienbar sind Modus-, Modell- und Kontext-Picker nur im Composer (wie die
  VS-Code-Extension, direkt am Eingabefeld). Die Kopfzeile zeigt Modell und tatsächlichen Modus als
  kompakten, nicht bedienbaren Status (Badge/Text, unverändert); ein Sprung zum Picker per Klick
  ist erlaubt, aber nicht umgesetzt.
- **Folgen:** Keine Shell-Änderung nötig; WP-20 verdrahtet nur die Slots.

## ADR-043 – Eine Quelle für Modus-Bezeichnungen: `shell.permissionMode.*`
- **Datum/WP:** 15.10.2026, R2-Fixes Web (R2W-03, Plan C.3)
- **Kontext:** Drei Varianten für dieselben Modi („Fragen“ im Kopf, „Manuell“ im Picker, „Einzeln
  freigeben“ im Umsetzen-Knopf; de „Änderungen annehmen“ neben „Edits automatisch“).
- **Entscheidung:** `shell.permissionMode.*` ist die einzige Bezeichnung: en „Manual“, „Accept
  edits“, „Plan“, „Auto“; de „Manuell“, „Edits automatisch“, „Plan“, „Auto“. ModePicker,
  Umsetzen-Knopf („Implement · Manual“) und der Endzustand im Transkript nutzen sie;
  `composer.mode.modes` und `decisions.plan.modesShort` entfallen. Die Menüeinträge des
  Umsetzen-Menüs bleiben beschreibend, beginnen aber mit dem Label („Manual – approve each change“).
- **Folgen:** Neue Modi brauchen nur einen Eintrag in `shell.permissionMode`.

## ADR-044 – WP-14-Wünsche aus WP-15/16: `Disclosure` nach `ui/`, Rest bleibt
- **Datum/WP:** 15.10.2026, R2-Fixes Web (R2W-08 … R2W-11)
- **Entscheidung:** `Disclosure` (kontrolliert/unkontrolliert, echter `<button>` mit
  `aria-expanded`, `actions` neben dem Knopf) liegt in `src/web/ui/disclosure.tsx`; das Transkript
  behält einen dünnen Wrapper mit `useExpanded`, die Permission-Karte nutzt das Primitive direkt.
  `CodeBlock`/`DiffView` bleiben im Transkript (Shiki/State-Abhängigkeiten, ein Nutzer),
  `ChoiceMenu` in `decisions`. Der virtua-Layout-Stub wird nicht global in `test/setup`
  installiert (er patcht `ResizeObserver`/`offsetParent` für alle Web-Tests); WP-20 nimmt ihn bei
  Bedarf direkt aus `@web/features/transcript/testing`. Die FakeHost-Queue bleibt zurückgestellt
  (WP-20 testet gegen den echten Server). Die Shortcut-Hilfe markiert `allowInInputs`-Kürzel mit
  „auch in Textfeldern“ und nennt die Mod+Enter-Ausnahme der Entscheidungsleiste.
- **Folgen:** Weitere Primitive-Kandidaten erst, wenn ein zweites Feature sie braucht.

## ADR-045 – Grenzen der Entscheidungs-Antworten als `LIMITS`
- **Datum/WP:** 15.10.2026, R2-Fixes Web (R2W-12, Contract-Wunsch freigegeben, additiv)
- **Kontext:** `deny.message`/`decline.message` (10 000) und `revise.feedback` (50 000) standen als
  Literale im Schema und dupliziert im Web.
- **Entscheidung:** `LIMITS.decisionMessageChars = 10_000` und `LIMITS.planFeedbackChars = 50_000`
  in `@shared/common`; die Antwort-Schemas in `model.ts` (über `decisionResponseSchema` auch
  `protocol.ts` `decision.respond`) nutzen sie – Werte unverändert, der Server-Contract war schon
  begrenzt, daher keine Verschärfung. Kommentar am Schema: `autoCompactThreshold` ist eine
  Token-Zahl. Das Web nutzt die Konstanten für `maxLength`, Validierung und den Zeichenzähler des
  Composers (ab 80 % des Limits).
- **Folgen:** `PROTOCOL_VERSION`/Schema-Versionen bleiben 1; Eintrag im Contract-Changelog macht
  der Koordinator (`docs/progress.md`).

## ADR-050 – Lockfile unter gleichzeitigem Lesen: Retry auf beiden Seiten, Leser tolerant
- **Datum/WP:** 15.10.2026, R2-Fixes Server (R2-01, Koordinator-Entscheidung)
- **Kontext:** Der Launcher liest `server.lock.json` alle 150 ms, während der neue Server die Datei
  per Temp-Datei + Rename ersetzt. Unter Windows scheitert `MoveFileEx` über eine gerade geöffnete
  Datei mit `EPERM` (Probe: 483 von 608 Renames gegen einen Leser in enger Schleife). Der
  Fake-Server des Integrationstests renamte ohne Retry und starb daran – `pnpm check` wurde
  sporadisch rot. Der Produktivcode hatte schon den Store-Retry (≈ 1,6 s).
- **Entscheidung:** Fake-Server: synchroner Retry bei `EPERM`/`EBUSY`/`EACCES` mit Backoff (10 ms …
  400 ms, bis 10 s) vor „listening“. Produktiv: `writeServerLock` mit eigenem, längerem Plan
  `LOCK_RETRY_DELAYS_MS` (Store-Default + 3 × 1 s ≈ 4,6 s) und `fs`-Naht; `readServerLock`
  wiederholt transiente Lesefehler und meldet alles Unlesbare als `missing`/`invalid`, nie als
  Ausnahme. Leser sehen nie eine halbe Datei (atomarer Rename).
- **Folgen:** Tests mit Naht (Rename-/Lese-`EPERM`, Aufgeben nach dem Plan ohne Temp-Rest) und ein
  Windows-Test mit einem zweiten Prozess, der die Datei alle 20 ms liest, während sie in Schleife
  ersetzt wird (keine zerrissenen Lesevorgänge, jedes Schreiben gelingt). Ein Leser in enger
  Schleife ohne Pause könnte den Schreiber weiter aushungern – kein realer Fall (Launcher 150 ms).

## ADR-051 – Prozessabfragen dreiwertig und gebündelt; Waisen-Start wartet sichtbar
- **Datum/WP:** 15.10.2026, R2-Fixes Server (R2-02, Koordinator-Entscheidung)
- **Kontext:** `processInfo`/`childProcesses` lieferten `null`/`[]` sowohl für „gibt es nicht“ als
  auch für Timeout, Policy-Sperre (AppLocker, Constrained Language Mode) oder unlesbare Ausgabe –
  ein laufender `claude.exe` wurde als „weg“ verbucht und sein Record gelöscht. Je Record liefen
  zwei PowerShell-Aufrufe (20 s Timeout, unter Last ≈ 23 s), und der Start eines Eintrags wartete
  unsichtbar bis ≈ 40 s.
- **Entscheidung:** `lib/process.ts` `queryProcesses({pids, parentPids})` → `{kind:'ok', processes}`
  oder `{kind:'unknown', reason: timeout|failed|output|unsupported, detail}`: **eine** CIM-Abfrage
  (`ProcessId = a OR …`, höchstens 100 Klauseln je Aufruf), `-ErrorAction Stop` + `exit 3` statt
  leerer Liste, Default-Timeout `PROCESS_QUERY_TIMEOUT_MS` 60 s; `processInfo` → `found`/`missing`/
  `unknown`, `childProcesses` dreiwertig. Waisen beim Start: `isProcessAlive` als Sofort-Vorfilter
  (tote PIDs → Record weg, keine PowerShell), die lebenden in einer Abfrage im Hintergrund;
  `unknown` und ein gescheitertes `taskkill` behalten den Record (`warn`), beim nächsten Start
  erneut. Nur Einträge mit lebendem Record warten; ihr Start setzt vorher `process_starting`
  (sichtbar „starting“), Obergrenze = Abfrage-Timeout.
- **Folgen:** Normalfall (kein Record oder Prozess tot) kostet keine PowerShell. `ProcDeps` ist
  jetzt `{isProcessAlive, queryProcesses, killProcessTree}`; der Shutdown-Sweep beendet bei
  `unknown` nichts. Ein dauerhaft gesperrtes PowerShell lässt Records liegen (klein, nur für lebende
  PIDs).

## ADR-052 – Waisen: nur der verifizierte `claude.exe`-Wurzelprozess bis nach WP-22
- **Datum/WP:** 15.10.2026, R2-Fixes Server (R2-03, Koordinator-Entscheidung; ersetzt den
  R1-Hinweis „Kinder eines toten `claude.exe` beenden“)
- **Kontext:** War der aufgezeichnete `claude.exe` tot, wurden direkte Kinder mit Start zwischen
  `recordedAt − 5 s` und dem Start dieses Servers beendet – nach oben offen bis zum Neustart; eine
  inzwischen wiederverwendete PID hätte fremde Prozessbäume treffen können.
- **Entscheidung:** Der Kinder-Pfad ist entfernt: beendet wird nur ein Prozess mit der
  aufgezeichneten PID, demselben Image (case-insensitiv) **und** derselben Startzeit (± 5 s), per
  `taskkill /T /F` (samt seinem Baum). Kein `aliveAt`-Herzschlag jetzt.
- **Folgen:** Überleben nach einem harten Abbruch nur Kinder eines toten `claude.exe` (Bash, MCP),
  bleiben sie bis zur Abnahme stehen. Follow-up nach WP-22: Herzschlag `aliveAt` je Record (Feld
  mit Default) als Obergrenze, Kinder nur mit `startedAt ≤ aliveAt + Toleranz`, gemeinsamer Helfer
  mit `launcher/shutdown.ts`.

## ADR-053 – Bereitschaft: eigenes Timeout, zweiter Versuch, sonst `error`
- **Datum/WP:** 15.10.2026, R2-Fixes Server (R2-04, Koordinator-Entscheidung)
- **Kontext:** Ein ohne Prompt gestarteter Prozess (Resume, Auto-Retry) verlässt `starting` nur
  über `supportedModels()` (Ende des `initialize`-Handshakes). Das hing am 15-s-Steuer-Timeout ohne
  zweiten Versuch; ein Kaltstart ließ die Session dauerhaft `starting`.
- **Entscheidung:** SdkBackend `SdkTimeouts.readyMs` = 60 s für `supportedModels` (auch vor den
  C.1-Flag-Settings). Die Runtime versucht es zweimal (`READY_ATTEMPTS`); scheitern beide und kam
  weder ein `session_state` noch ein Prompt, schließt die Engine den Prozess (`closeRuntime(…,
  'not_ready')`) und der Eintrag endet in `error` mit `CLAUDE_CONTROL_FAILED {method:
  'supportedModels'}` (px-Item, `lastError`, kein Auto-Retry). Kam ein Prompt bzw. Status, bestimmen
  dessen Signale den Zustand (nur Log). Ein Absturz während des Wartens behält seinen eigenen Fehler.
- **Folgen:** Nie mehr dauerhaft `starting`; „Neu starten“ ist der Ausweg. Höchstens ≈ 2 min bis
  zum Fehler – im Live-Test (WP-22) mit einem Kaltstart prüfen.

## ADR-054 – Exklusiver Home-Lock per Named Pipe (Exit 5)
- **Datum/WP:** 15.10.2026, R2-Fixes Server (R2-05, Koordinator-Entscheidung)
- **Kontext:** Zwei gleichzeitig gestartete Server (Doppelklick, zweiter `--port`, `pnpm dev:live`
  mit `--home` auf das echte Home) öffneten beide die Stores und liefen durch Recovery und
  Waisen-Bereinigung, bevor der Verlierer am `listen` scheiterte – oder liefen dauerhaft als zweiter
  Writer. Das Lockfile schützt nur den Launcher-Pfad und erst nach `listen`.
- **Entscheidung:** `src/server/lib/homeLock.ts`: `acquireHomeLock(home)` legt das Home an und
  nimmt `\\.\pipe\parallax-home-<16 hex von sha256(windowsPathKey(realpath(home)))>` per
  `net.createServer().listen` (libuv: erste Pipe-Instanz exklusiv → zweites `listen` =
  `EADDRINUSE`, auch aus anderen Prozessen/Sitzungen). Ergebnis `{kind:'acquired', lock}` oder
  `{kind:'busy', pipe}`; die Pipe verschwindet mit dem Prozess (kein Stale-Zustand), Verbindungen
  werden sofort geschlossen, der Server ist `unref()`. `busy` → Exit-Code
  `SERVER_EXIT_CODES.alreadyRunning` (5, schon vorhanden; der Launcher sucht dann den Gewinner).
  Verdrahtung vor dem ersten Store in `main.ts` macht WP-20c (Anleitung in `docs/wp/R2.md`).
- **Folgen:** Kein zweiter Writer je Home, unabhängig vom Port; Schreibweisen (Groß/klein, `/`,
  abschließendes `\`, Junctions/`subst`) ergeben denselben Schlüssel. Ohne Windows keine
  Exklusivität (`exclusive: false`, nur Tests).

## ADR-055 – `lib/async.ts` und `lib/fs.ts` statt verstreuter Kopien
- **Datum/WP:** 15.10.2026, R2-Fixes Server (R2-10, Koordinator-Zuschnitt)
- **Kontext:** `toError` dreimal plus Inline-Kopien, `realSetImmediate` in vier Modulen, eigene
  `sleep`-Kopien, eine eigene UUID-Regex im SdkBackend; `withFsRetry`/`writeFileAtomic` lagen in
  `store/jsonStore.ts` (WP-10) und wurden vom Launcher importiert.
- **Entscheidung:** `lib/async.ts` (`toError`, `sleep`, `realSetImmediate`, `nextMacrotask`),
  `lib/fs.ts` (`withFsRetry`, `isTransientFsError`, `DEFAULT_RETRY_DELAYS_MS`, `writeFileAtomic`,
  `FsOps`/`nodeFsOps`) – unverändert aus `jsonStore.ts` verschoben, dort als `StoreFs`/`nodeStoreFs`
  usw. re-exportiert (Store-Aufrufer unverändert). Alle Kopien in `backend/`, `sessions/`,
  `launcher/`, `lib/process.ts` nutzen die Module; die UUID-Prüfung nutzt `messageUuidSchema`.
- **Folgen:** Neue kleine Helfer gehören dorthin. Der gemeinsame Kinder-Kill-Helfer entfällt
  vorerst (ADR-052: kein zweiter Nutzer mehr), er kommt mit dem Herzschlag-Follow-up.

## ADR-056 – `PARALLAX_HOME`-Rechte: nur warnen
- **Datum/WP:** 15.10.2026, R2-Fixes Server (R2-13, Koordinator-Entscheidung)
- **Kontext:** Das Home enthält Launcher-Token und Cookie-Secret. Unter `%LOCALAPPDATA%` erbt es
  Nutzer-only-ACLs, mit `--home` auf einem anderen Laufwerk oft „Authentifizierte Benutzer: Ändern“;
  auf Mehrbenutzer-/RDP-Rechnern ist `127.0.0.1` aus allen Sitzungen erreichbar.
- **Entscheidung:** Keine ACL-Änderung. `lib/homeAccess.ts` `checkHomeAccess(home)` liest die DACL
  als SDDL (`Get-Acl`, Pfad nur über eine Umgebungsvariable) und die eigene SID (`whoami /user`),
  sprachunabhängig über SIDs: Allow-Einträge mit Lesezugriff für breite Benutzergruppen (Jeder,
  Authentifizierte Benutzer, Benutzer, …) oder andere Konten (`S-1-5-21-…`) → `shared`; SYSTEM,
  Administratoren, Ersteller-Besitzer, Dienste, App-Container zählen nicht. `pnpm preflight` zeigt
  `warn` mit `icacls`-Vorschlag (Home wie der Server: `--home`/`PARALLAX_HOME`/Default), der Server
  loggt beim Start `logHomeAccess` als Warnung (Verdrahtung WP-20c).
- **Folgen:** `unknown` (kein Windows, PowerShell gesperrt) ist nur `info`. Deny-Einträge werden
  ignoriert – die Warnung kann zu vorsichtig sein, nie zu nachsichtig.

## ADR-070 – Versionsanzeige: CLI je Session in der Kopfzeile, Server-Fakten im Einstellungsmenü
- **Datum/WP:** 15.10.2026, R3-Fixes Web (R3-01 BLOCKER, R3-02 UI-Teil; Plan „Claude-Auflösung →
  Versions-Hinweis“, C.7)
- **Kontext:** Die UI zeigte die `claude`-Version nirgends; WP-22 muss „angezeigte Version =
  `claude --version`“ abnehmen. Die Daten liefert der Server schon: `SessionSummary.cliVersion`
  (aus `init.claude_code_version`, persistiert in `Entry.cliVersion`), `HostState.{serverVersion,
  sdkVersion, sdkClaudeCodeVersion, dataDirLabel, backend}`, `profiles[].claude.{version, path,
  versionStatus}`.
- **Entscheidung:** (a) Kopfzeile: nicht bedienbarer Eintrag „CLI ‹version›“
  (`data-slot="header-cli-version"`, `data-version-status`), ab `xl` sichtbar; älter als
  `sdkClaudeCodeVersion` → rotes Badge, immer sichtbar, Grund im Tooltip und als `sr-only`-Text.
  Ohne `init` (nie gestartet) kein Eintrag. (b) Sidebar-Tooltip: Zeile „Claude Code ‹version›“
  (rot bei zu alt). (c) Einstellungsmenü: beschriftete Gruppe „Über diesen Server“
  (`data-slot="host-info"`, Einträge `data-info="claude|sdk|parallax|data|backend"`) – Claude Code
  des Standardprofils mit Pfad (Prüfung: „wird geprüft…“, „nicht gefunden“), SDK mit erwarteter
  CLI, Parallax-Version, Datenordner, „FakeBackend – kein echtes Claude Code“; keine Menüeinträge.
  (d) Badge „Fake“ neben dem Produktnamen bei `backend === 'fake'`. Die Versionsregel C.7 rechnet
  das Web je Session selbst (`src/web/lib/version.ts`, gleiche Semantik wie
  `server/claude/resolveClaude.ts` `cliVersionStatus`), weil der Contract nur die Host-Version
  bewertet; leere Versionen (`''` vom Normalizer ohne Feld) gelten als unbekannt.
- **Folgen:** Kein Contract-Eingriff. Wunsch an den Koordinator: `compareVersions`/
  `cliVersionStatus` nach `@shared` (eine Quelle für Server und Web). E2E-Assert „Version sichtbar“
  (R3-07 f) über die genannten `data-*`-Attribute.

## ADR-071 – Prüf-Zustand statt Setup-Warnung, solange „Profil testen“ läuft
- **Datum/WP:** 15.10.2026, R3-Fixes Web (R3-03)
- **Kontext:** Bis zum Ende der ersten Profil-Prüfung meldet der Server `claude.state: 'checking'`
  und `setupRequired: true` – das frisch geöffnete Fenster zeigte kurz die Warnung „Claude Code
  needs attention“.
- **Entscheidung:** Client-Fix: bei `claude.state === 'checking'` zeigt `SetupHint` einen neutralen
  Hinweis (Ton `info`, „Claude Code wird geprüft…“, `data-state="checking"`), unabhängig von
  `setupRequired`; danach gilt das Ergebnis der Prüfung (`required` bzw. `too-old`). Auch das
  Einstellungsmenü sagt „wird geprüft…“.
- **Folgen:** Funktioniert mit und ohne die optionale Server-Änderung (`setupRequired` erst nach der
  ersten Prüfung `true`). Playground-Szenario `shell-checking`.

## ADR-072 – Mod+Enter auf einer Option der Frage-Karte: Capture-Phase der Karte, keine Registry-Ausnahme
- **Datum/WP:** 15.10.2026, R3-Fixes Web (V2-02)
- **Kontext:** Radix ruft auf Radio-/Checkbox-Items für Enter `preventDefault()` auf (WAI-ARIA),
  auch für Strg+Enter; die Shortcut-Registry überspringt vorbelegte Ereignisse – der
  `decisions.respond`-Handler lief auf einer fokussierten Option nie.
- **Entscheidung:** `DecisionCardShell` behandelt genau diesen Fall im `onKeyDownCapture` der Karte
  (vor Radix): Mod+Enter (`matchesShortcut` mit `RESPOND_KEYS`) auf `[role=radio|checkbox]` im
  eigenen DOM der Karte (nicht in Portalen) → dieselbe Logik wie das Registry-Kürzel
  (Hauptaktion), dann `preventDefault`, damit die Registry nicht ein zweites Mal antwortet. Eine
  generelle Registry-Ausnahme für `allowInInputs`-Kürzel mit Modifier wurde verworfen: in offenen
  Radix-Menüs löst Strg+Enter den Menüpunkt aus (der `preventDefault` setzt) – die Ausnahme hätte
  dort zusätzlich geantwortet („Menüs wählen nur“).
- **Folgen:** Enter/Leertaste auf Optionen antworten weiterhin nie; Tests mit Gegenprobe in
  `QuestionCard.test.tsx`, im Browser nachgeprüft (Keydown weiter `defaultPrevented`, Antwort kommt).

## ADR-073 – „Server beenden“ aus dem veralteten Fenster über einen kurzlebigen Socket
- **Datum/WP:** 15.10.2026, R3-Fixes Web (V2-04; V2-03 bleibt beim Koordinator/WP-21)
- **Kontext:** „Parallax wurde aktualisiert“ ohne frühere Verbindung bot nur „Neu laden“; ist der
  Server der ältere Build (ein Build ersetzte `dist/` unter ihm), führt das Neuladen wieder dorthin.
  Die Verbindung ist in dieser Phase geschlossen; eine HTTP-Route zum Beenden gibt es nicht (und
  soll es nicht geben).
- **Entscheidung:** `ManagedHostConnection.shutdownServer(timeoutMs = 15 s)`: offen → normales
  `server.shutdown`; in `version-mismatch` ein eigener, kurzlebiger Socket (`createTransport()`),
  der den Handshake mit derselben `protocolVersion` macht (der Hub prüft die `buildId` des Clients
  nicht), nur `server.shutdown` sendet (keine Abos) und mit `ack` oder Close 4503 endet → Phase
  `server-stopped`. Andere Protokollversion (`PROTOCOL_VERSION_MISMATCH`), Ablehnung, Abbruch oder
  Zeitüberschreitung → `ClientCommandError`, die Ansicht bleibt bedienbar. `HostGate` zeigt „Neu
  laden“ + „Server beenden…“ mit Inline-Rückfrage (Fokus auf „Abbrechen“), bei Fehler den
  übersetzten Grund + Hinweis auf Task-Manager/`parallax.cmd`.
- **Folgen:** Kein Server-/Contract-Eingriff; funktioniert, solange die Protokollversion gleich ist
  (Build-Wechsel ohne Protokollwechsel ist der V2-03-Fall). Playground `shell-outdated`.

## ADR-074 – Shell-Modul `transcript-follow`: eigene Nachricht holt das Transkript ans Ende
- **Datum/WP:** 15.10.2026, R3-Fixes Web (V2-06)
- **Kontext:** Hochgescrollt und gesendet → Nachricht und Antwort erschienen außerhalb des
  sichtbaren Bereichs. Composer (WP-16) und Transkript (WP-15) dürfen einander nicht importieren.
- **Entscheidung:** `src/web/shell/transcript-follow.ts` nach dem Muster von `decision-focus`:
  der Composer ruft nach jedem eigenen Senden (Prompt oder Antwort per Text) `followTranscript
  (sessionKey)`, das Transkript registriert `useTranscriptFollowHandler` und klebt wieder am Ende
  (wie „Zum Neuesten“). Nachrichten aus anderen Fenstern verschieben die Ansicht nicht.
- **Folgen:** Nur Nutzeraktionen dieses Fensters; weitere Features können denselben Weg nutzen.
## ADR-060 – Edge-App-Profil: nie angemeldet, nie synchronisiert (nur Kommandozeilenschalter)
- **Datum/WP:** 15.10.2026, R3-Fixes Server (V2-01, Koordinator-Entscheidung: Datenschutz, höchste Priorität)
- **Kontext:** Ein frisches Profil `--user-data-dir=<home>\edge` meldete sich beim ersten Start
  implizit mit dem Microsoft-Konto des Windows-Nutzers an, richtete Sync ein (Verlauf, getippte URLs
  mit `#code=`, Tabs, Kennwörter) und zeigte modal „Wir synchronisieren …“ über der App.
  `--no-first-run` verhindert das nicht. Richtlinien/Registry wären global und scheiden aus.
- **Entscheidung:** `edgeAppArgs` startet Edge zusätzlich mit `--disable-sync`,
  `--allow-browser-signin=false` und `--disable-features=msImplicitSignin,msEdgeFirstSyncOnFirstRun,
  msWebUISyncConfirmationDialog,msForceBrowserSignIn,msSeamlessWebToBrowserSignIn,
  msEnableWebToBrowserSignIn,msEnableAADWebToBrowserSignIn,msQuickAuthToBrowserSignIn` (Namen aus
  `msedge.dll` 155). Gemessen (Edge 155.0.4283.45, Temp-Profile, CDP `edge://signin-internals`,
  Profildateien; `docs/wp/V2.md` „Umsetzung Server“): nur `--disable-sync` → implizit angemeldet
  („Signed In, Consented for Sync“), Sync aus; `msImplicitSignin` aus → „Not Signed In“, auch beim
  zweiten Start; `--allow-browser-signin=false` und vorab geschriebene Prefs (`signin.allowed`,
  `profiles.edge_implicit_sign_in_enabled`) allein verhindern die implizite Anmeldung **nicht** –
  daher keine Prefs-Datei. Ein schon angemeldetes Profil (ältere Version) bekommt im Launcher einen
  Hinweis (`edgeProfileSignedIn`, nur lesend); `pnpm preflight` warnt bei Edge-Richtlinien, die das
  übersteuern können.
- **Folgen:** Kein Konto, kein Sync, kein Sync-Dialog im App-Fenster; die Seite „Profile“ bietet nur
  noch eine (nicht ausgeführte) Anmeldung an. Richtlinien gehen Schaltern vor:
  `BrowserSignin=2`, `ForceSync`, `ImplicitSignInEnabled=1`, `ConfigureOnPremisesAccountAutoSignIn`,
  `UserDataDir` und `FeatureFlagOverridesControl=0` (ignoriert `--disable-features`) – auf einem
  verwalteten Rechner vor WP-22 prüfen (`pnpm preflight`, `edge://policy`). Ein neuer
  Edge-Feature-Name bei einem späteren Edge-Update wäre unwirksam, nicht schädlich (unbekannte
  Namen werden ignoriert) – Nachprüfung in WP-22 per `edge://signin-internals`.

## ADR-061 – FakeBackend nie auf dem echten Datenordner; Health meldet das Backend
- **Datum/WP:** 15.10.2026, R3-Fixes Server (R3-02, Koordinator-Entscheidung „hart verbieten“)
- **Kontext:** `--backend=fake` bzw. ein stehengebliebenes `PARALLAX_BACKEND=fake` startete das
  FakeBackend auf `%LOCALAPPDATA%\Parallax` (Fake-Antworten in echten Transkripten, Fake-Session-IDs,
  Fake-PIDs in `processes.json`); spätere Starts öffneten still ein Fenster zu diesem Server.
- **Entscheidung:** `loadConfig`: `backend === 'fake'` und Home gleich oder unterhalb des echten
  Datenordners → `ConfigError` (Server Exit 1, Launcher „Invalid option“, Exit 2). `GET /api/health`
  trägt additiv `backend?: 'sdk' | 'fake'` (`backendKindSchema` in `@shared/http`, optional für ältere
  Server). Der Launcher vergleicht es mit dem angeforderten Backend und bricht mit
  `backend_mismatch` (Exit 1, Hinweis `parallax --backend=<laufendes>` → „Server beenden“) ab, statt
  ein Fenster zu öffnen; ohne `backend` im Health (älterer Server) keine Prüfung.
- **Folgen:** Dev (`.parallax-dev`) und E2E (Temp-Homes) unverändert. Die Kennzeichnung „Fake“ in der
  UI liest `host.state.backend` (Web-Fixes, R3-01/R3-02).

## ADR-062 – Ein Launcher je Datenordner, ein Build je Checkout (Named-Pipe-Locks)
- **Datum/WP:** 15.10.2026, R3-Fixes Server (R3-04)
- **Kontext:** Ein Doppelklick startete zwei Launcher; der zweite gab nach einem einzigen
  `findRunningServer` mit „start Parallax again in a moment“ auf oder meldete im Port-Pfad einen
  fremden Server. Zwei Launcher verschiedener Datenordner konnten gleichzeitig denselben Checkout
  bauen.
- **Entscheidung:** `lib/homeLock.ts` verallgemeinert den Home-Lock zu `acquireDirectoryLock(kind,
  dir)` (`\\.\pipe\parallax-<kind>-<16 hex>`, gleicher Schlüssel wie der Home-Lock). Der Launcher
  nimmt `launch` je Home für seinen ganzen Lauf (belegt → „waiting for it“, Poll bis
  `lockWaitMs`, Default 25 min) und `build` je Checkout um den Build (nach dem Warten wird der Build
  erneut geprüft). Zusätzlich: Exit 5/Port belegt → `findRunningServer` bis zur Bereitschaftsfrist
  pollen; Port belegt durch einen Server **dieses** Homes → dessen Fenster.
- **Folgen:** Doppelklick = ein Server, zwei Fenster (Integrationstest mit zwei echten Launchern).
  Die Pipe verschwindet mit dem Prozess (kein Stale-Zustand). `e2e/global-setup.ts` baut ohne
  Build-Lock (Follow-up, nicht im Besitz).

## ADR-063 – Validierung ausgehender Daten explizit, Default `log` auch im Prod-Betrieb
- **Datum/WP:** 15.10.2026, R3-Fixes Server (R3-05, Koordinator-Entscheidung „dauerhaft log“)
- **Kontext:** Prod lief mit `off`: Contract-Abweichungen echter SDK-Daten verwarf erst der Client,
  still (möglicher Resync-Kreis); der Testmodus hing am generischen `NODE_ENV=test`.
- **Entscheidung:** `--validate=off|log|throw` / `PARALLAX_VALIDATE` (zod) in `loadConfig`, Default:
  Flag > Env > `throw` unter Vitest bzw. `NODE_ENV=test` (E2E) > `log`. `compose.ts` übergibt den Wert
  an Hub und Transkript-Store; der Launcher reicht ihn mit `--validate=` weiter. `log` verwirft den
  Wert (ein Op bekommt keine Seq → keine Lücke), zählt ihn (`hub.stats().invalidOutgoing`,
  `transcripts.stats().invalidLines`) und loggt mit laufender Zahl die ersten 20, dann jeden 100.
  (`shouldLogRepeated`, `lib/logger.ts`).
- **Folgen:** Ein Contract-Bruch in WP-22 erscheint als `error`-Zeile im Server-Log. Der Host-State hat
  keinen Zähler (Contract unverändert) – nur Log und Server-Statistik. `NODE_ENV=test` bleibt als
  Test-Erkennung, bis die E2E `PARALLAX_VALIDATE=throw` setzt (Follow-up).

## ADR-064 – Globale Fehler-Handler und Waisen-Ergebnisse nach dem Shutdown
- **Datum/WP:** 15.10.2026, R3-Fixes Server (R3-06)
- **Kontext:** Ein spätes Ergebnis der Waisen-Prüfung nach `stores.close()` rief `processes.remove`
  → `set()` warf → unbehandelte Rejection → Exit 1 mit Stacktrace; allgemein beendete jede
  unbehandelte Rejection/Exception den Server ohne Log-Zeile, ohne 4503, ohne Aufräumen.
- **Entscheidung:** Manager: jedes Waisen-Ergebnis mit `.catch` (Log), `shutdown()` wartet höchstens
  `orphanShutdownWaitMs` (2 s) auf die laufende Prüfung, Ergebnisse nach dem Flush werden ignoriert
  (Record bleibt, der nächste Start prüft erneut). `app/crash.ts`: `unhandledRejection`/
  `uncaughtException` → `logger.fatal` + `shutdown.stop('error', 1)`; vor dem Shutdown-Rahmen
  (Startphase) Log schließen und Exit 1; ein zweiter Fehler während des Fehler-Shutdowns → sofort
  Exit 1; während eines regulären Shutdowns nur Log.
- **Folgen:** Exit-Code 1 bedeutet jetzt auch „geordnet nach unerwartetem Fehler beendet“ (Ursache im
  pino-Log als `fatal`). `ShutdownReason 'error'` ist damit genutzt (R3-11).

## ADR-065 – Build-ID aus dem letzten Commit der Build-Eingaben (ergänzt ADR-013/ADR-036)
- **Datum/WP:** 15.10.2026, R3-Fixes Server (R3-13, V2-03)
- **Kontext:** `<version>+<HEAD-Hash>`: jeder Doku-Commit änderte die Build-ID → Neubau durch Launcher
  und `pnpm e2e`, laufende Server galten als „older build“.
- **Entscheidung:** `resolveBuildId` nimmt `git log -1 --format=%H -- <BUILD_INPUT_PATHSPECS>` (auf
  12 Zeichen gekürzt; ohne Treffer HEAD, ohne git `nogit`), weiter mit `.dirty-<Digest>` für
  uncommittete Build-Eingaben. Die Pfadliste schließt jetzt `**/*.md` (auch READMEs in `src/`),
  `**/*.test.ts(x)` und `**/__snapshots__/**` aus. Gits Standard-History-Simplification sorgt dafür,
  dass die Build-Eingaben dieses Commits denen von HEAD gleichen (auch nach Merges).
- **Folgen:** Doku-, Fortschritts- und Test-Commits erzwingen keinen Neubau mehr (Test mit
  Temp-Repo in `repo.config.test.ts`). Gleicher Inhalt auf zwei Zweigen kann verschiedene IDs haben
  (nur ein überflüssiger Neubau). `resolveBuildId(repoRoot, env?)` nimmt die Env als Parameter.

## ADR-066 – Der Server liefert eine beim Start fixierte UI-Kopie aus; Web-Build trägt seine ID
- **Datum/WP:** 15.10.2026, R3-Fixes Server (V2-03, Koordinator: robusteste Lösung laut V2.md)
- **Kontext:** `pnpm build`, `pnpm e2e` oder der Launcher eines anderen Datenordners bauten `dist/`
  unter einem laufenden Server neu; dessen neue/neu geladene Fenster hingen dann dauerhaft in
  „Parallax wurde aktualisiert“ (V2-04), und offene Dateien konnten `vite build` stören. Ein
  „Build verweigert sich, solange ein Server läuft“ bräuchte eine Prozess-Erkennung je `dist` mit
  Wettläufen; ein E2E-eigenes `dist` schützt nicht vor `pnpm build` und dem Launcher.
- **Entscheidung:** Vite schreibt `dist/web/build.json` (`{"buildId"}`, gleiche ID wie
  `dist/server.js`). `app/webSnapshot.ts`: Beim Start kopiert der Server `dist/web` nach
  `PARALLAX_HOME/ui/<buildId>` (Temp-Ordner + Rename, Wiederverwendung je Build, ältere Kopien
  gelöscht – der Home-Lock schließt Wettläufe aus) und liefert nur noch daraus aus. Passt die ID von
  `build.json` nicht (halber/fremder Build) oder läuft ein unbundled `dev`-Build, wird `dist/web`
  direkt ausgeliefert (Warnung). `checkBuild` verlangt jetzt `build.json` mit derselben ID wie der
  Server-Bundle (halber Build → `stale`).
- **Folgen:** Ein laufender Server ist von späteren Builds unabhängig; der Launcher-Hinweis „older
  build“ bleibt der Weg zum Update. Kosten: einmal ≈ 8 MiB kopieren je Build und Datenordner (E2E:
  je Server). Die erste Prüfung nach dem Update baut einmal neu (alte Builds ohne `build.json`).

## ADR-067 – CSP-Direktiven zentral in `@shared/http`
- **Datum/WP:** 15.10.2026, R3-Fixes Server (R3-14, Contract-Wunsch aus R1W-23, additiv)
- **Kontext:** Die Seiten-CSP lebte nur in `src/server/http/app.ts`; ein Dev-Server konnte sie nicht
  ohne Kopie übernehmen.
- **Entscheidung:** `@shared/http` exportiert `pageCspDirectives(port)`, `BLOB_CSP_DIRECTIVES`,
  `cspHeaderValue`, `pageCsp(port)` und `BLOB_CSP` (Werte unverändert, ADR-026); der Server nutzt sie.
- **Folgen:** Die Vite-Dev-CSP (`server.headers` + `html.cspNonce`, R1W-23 „optional“) bleibt ein
  Folgeauftrag für `vite.config.ts` (Nonce + HMR-WebSocket `ws://127.0.0.1:5173` ergänzen);
  bis dahin README: `pnpm dev:live` nur in einem eigenen Edge-Profil.

## ADR-080 – Kein eigener Permission-Modus für neue Sessions (Plan C.3 bewusst beibehalten nach WP-22)
- **Datum/WP:** 16.10.2026, WP-22-Fixes (WP22-04, Nutzer-Entscheidung)
- **Kontext:** In der Live-Abnahme wechselte der Default der CLI 2.1.300 für dasselbe Konto von
  `default` auf `auto` (neue **und** fortgesetzte Sessions); im Auto-Modus legte Claude eine Datei
  ohne Karte an. Vorschlag aus WP-22: das Standardprofil setzt `default` explizit.
- **Entscheidung:** Parallax setzt **keinen** eigenen Modus. Es bleibt bei C.3: ohne Wahl entscheidet
  die CLI bzw. der `defaultMode` des Nutzers (`settings.json`), bei Resume der zuletzt tatsächliche
  Modus der Session (`Entry.permissionMode`); der Nutzer kann ihn je Session im Composer vor dem
  ersten Prompt und jederzeit danach umstellen. Kein Code-Umbau.
- **Begründung:** Der Modus ist eine Einstellung des Nutzers und seines Kontos; ein von Parallax
  erzwungener Modus wiche still vom Verhalten der CLI im Terminal ab und überschriebe eine bewusste
  `defaultMode`-Wahl. Der **tatsächliche** Modus ist immer sichtbar: Kopfzeile (`header-mode`) und
  Composer-Picker folgen `init.permissionMode` und jeder `system/status`-Nachricht mit
  `permissionMode` (auch ein Wechsel durch die CLI mitten im Turn, z. B. nach der Plan-Freigabe –
  Engine-Test „permission mode set by the CLI (WP22-04)“; Picker-Test „label follows the server“).
- **Folgen:** Wer „Parallax fragt immer“ will, stellt `defaultMode` der CLI bzw. den Modus der
  Session auf „Manual“. Der Live-Smoke wählt „Manual“ vor dem ersten Prompt. Findings Punkt 2
  („ohne `permissionMode` startet die Session in `default`“) gilt nicht mehr allgemein.

## ADR-081 – Waisen: Herzschlag-Schnappschuss der Prozessbäume, exakte Verifikation (ersetzt ADR-052)
- **Datum/WP:** 16.10.2026, WP-22-Fixes (WP22-06, R2-03-Follow-up)
- **Kontext:** Nach einem harten Server-Abbruch beendet sich `claude.exe` selbst (stdin zu), seine
  Tool-Prozesse (`powershell.exe` → `PING.EXE`, ein Dev-Server …) laufen weiter; ADR-052 beendete
  nur die verifizierte Wurzel. Ein Kinder-Pfad über `ParentProcessId` allein ist gegen
  PID-Wiederverwendung nicht sicher, und Enkel eines toten Zwischenprozesses hängen an einer
  fremden ParentProcessId.
- **Entscheidung:** Herzschlag in der Engine: 10 s nach einem Spawn, danach alle 30 s
  (`processSnapshotMs`, nur solange Prozesse laufen) **eine** CIM-Prozessliste
  (`lib/process.ts` `listProcesses`) für alle Sessions; je Record die Nachkommen der `claude.exe`
  (`descendantsOf`: über alle Ebenen, ein „Kind“ älter als sein Elternprozess zählt nicht) mit PID,
  Image und **exakter** CIM-Startzeit als `children` plus `aliveAt` in `processes.json` (Felder mit
  Default, kein Versionssprung, höchstens 200 Einträge). Beim nächsten Start: Lebend-Vorfilter über
  Wurzel **und** Schnappschuss, eine gebündelte Abfrage; beendet (`taskkill /T /F`) werden die
  verifizierte Wurzel (PID + Image + Start ± 5 s, wie bisher) und jeder Prozess des Schnappschusses,
  der noch mit **genau** derselben PID, demselben Image und derselben Startzeit läuft. `unknown`
  beendet nie etwas und behält den Record, ein gescheitertes `taskkill` ebenso.
- **Folgen:** Prozesse, die nach dem letzten Schnappschuss starteten (≤ 30 s Fenster), bleiben
  unbekannt und unberührt. Kosten: eine PowerShell alle 30 s, solange Sessions laufen (≈ 1–3 s,
  ≈ 35 KB JSON bei ≈ 370 Prozessen). Live geprüft (WP-22.md „Umsetzung“): nach `taskkill` des
  Servers überlebten `powershell.exe` + `PING.EXE`, der Neustart beendete genau diese. Das
  verwaiste Lockfile erkennt der Launcher wie bisher („stale lock file“) und ersetzt es.

## ADR-082 – Benachrichtigungen: Origin im eigenen Edge-Profil erlauben, sonst nativer Windows-Toast
- **Datum/WP:** 16.10.2026, WP-22-Fixes (WP22-03, WP22-15; Plan A.9)
- **Kontext:** Edge zeigt `Notification.requestPermission()` im App-Fenster als Chip in der fehlenden
  Adressleiste – die Anfrage gilt als „ignoriert“. Zusätzlich erschien in WP-22 trotz Berechtigung
  kein sichtbarer Toast. Nachmessung (Edge 155, Temp-Profile): eine vorab in
  `Default\Preferences` geschriebene Ausnahme `profile.content_settings.exceptions.notifications
  ["http://127.0.0.1:<port>,*"] = {setting: 1}` wird akzeptiert (frisches und bestehendes Profil);
  die Web Notification erscheint dann als **Edge-eigenes Popup** (kein Windows-Toast, darum kein
  Eintrag in `wpndatabase.db`), auch bei minimiertem Fenster – bei eingeschaltetem Bildschirm.
  WP22-15 lag sehr wahrscheinlich am ausgeschalteten Bildschirm (Windows zeigt dann keine Banner,
  Edge-Popups verschwinden ungesehen).
- **Entscheidung:** (a) Der Launcher erlaubt vor jedem Öffnen eines Fensters Benachrichtigungen für
  den eigenen Origin im eigenen Profil (`grantEdgeNotifications`: zusammenführen, atomar schreiben,
  unlesbare Prefs unangetastet; keine Policy, keine Registry). (b) Der Server zeigt einen
  **nativen Windows-Toast** (`lib/toast.ts`, PowerShell 5.1 + WinRT, Skript konstant per
  `-EncodedCommand`, Titel/Text/Tag nur über Umgebungsvariablen, XML per DOM – keine Shell-, Skript-
  oder XML-Injektion), wenn kein Fenster offen ist oder das gewählte Fenster keine Web
  Notifications zeigen darf (Präsenz `systemNotifications: false`; das Fenster bekommt dann den
  In-App-Hinweis). Absender „Parallax“ über den Anzeigenamen unter
  `HKCU\Software\Classes\AppUserModelId\Parallax.App` (dokumentierter Weg für nicht paketierte
  Apps; ohne ihn behält Windows den Toast nur im Verlauf). Texte en/de nach `settings.language`,
  ein PowerShell-Aufruf nach dem anderen, `notify.clear` entfernt den Toast (`History.Remove`).
  Der erste Fehler (CLM/AppLocker, WinRT fehlt) schaltet den Kanal für den Serverlauf ab.
  `--toasts=native|off`/`PARALLAX_TOASTS`, unter Vitest/`NODE_ENV=test` aus. Contract additiv:
  `PresenceState.systemNotifications?`, `HostState.nativeNotifications` (Default `false`); das
  Banner „Benachrichtigungen aktivieren“ entfällt, solange native Toasts verfügbar sind.
- **Folgen:** Ein Klick auf den nativen Toast schließt ihn nur – das Öffnen der Session über den
  optionalen HKCU-Protokoll-Handler `parallax:` bleibt Opt-in in Phase 2 (Plan A.9). Der eine
  HKCU-Schlüssel ist die einzige Änderung außerhalb des Datenordners (README „Benachrichtigungen“).
  Windows-Einstellungen („Nicht stören“, Absender deaktiviert, Bildschirm aus) können Banner
  unterdrücken; Windows-Toasts bleiben dann im Benachrichtigungscenter.

## ADR-083 – Keine `PARALLAX_*` der Server-Umgebung in `claude`; Tests nie auf geerbtem Home
- **Datum/WP:** 16.10.2026, WP-22-Fixes (WP22-07, höchste Priorität)
- **Kontext:** `buildEnv` entfernte nur `PARALLAX`/`PARALLAX_ENTRY_ID`; `PARALLAX_HOME` (und
  `PARALLAX_PORT`, `_BACKEND`, `_VALIDATE`, `_LIVE` …) des Servers erreichten jedes Tool einer
  Session. Ein `pnpm test`/`pnpm start` in einer Parallax-Session griff damit auf das Home des
  laufenden Servers zu (`test/setup` setzte `PARALLAX_HOME` nur „falls nicht gesetzt“).
- **Entscheidung:** `buildEnv` behandelt `PARALLAX` und jedes `PARALLAX_*` als Session-Marker
  (immer entfernt, auch wenn dauerhaft gesetzt) und setzt danach nur `PARALLAX=1` und
  `PARALLAX_ENTRY_ID`; eine Profil-Variable mit `PARALLAX_*`-Namen bleibt (bewusst gesetzt).
  Defense in depth: die globalSetups von Vitest und Playwright nehmen **immer** ein frisches
  Temp-Home (`parallax-test-*` direkt im OS-Temp), Worker behalten nur dieses; jedes andere geerbte
  Home (echtes Datenverzeichnis, darin, nicht temporär, Temp-Home eines Live-Servers) wird ersetzt
  (Hinweis auf stderr). `PARALLAX_PORT` ist in Tests immer `0`, geerbte Server-Steuervariablen
  (`PARALLAX_BACKEND`, `_DEV`, `_HOST`, `_LOG_LEVEL`, `_VALIDATE`, `_TOASTS`, `PARALLAX`,
  `PARALLAX_ENTRY_ID`) werden entfernt; `PARALLAX_LIVE*`/`PARALLAX_E2E_SKIP_BUILD` bleiben (Schalter
  der Werkzeuge).
- **Folgen:** Live geprüft: das PowerShell-Tool einer Session sieht nur `PARALLAX,PARALLAX_ENTRY_ID`,
  obwohl der Server mit `PARALLAX_HOME` lief. CLAUDE.md/`test/README.md` („falls nicht gesetzt“)
  sollten nachgezogen werden (Koordinator).

## ADR-084 – „Server beenden“ < 5 s: wartende Sessions erst unterbrechen, nach 2,5 s beenden
- **Datum/WP:** 16.10.2026, WP-22-Fixes (WP22-05)
- **Kontext:** Eine Session mit offener Permission-Karte endete nach `input.end()`/`Query.close()`
  nicht (die CLI wartet auf die Antwort; die SDK bricht das `canUseTool`-Signal ab, bevor sie
  antworten kann) – erst `closeGraceMs` 5 s + `taskkill` + 1,5 s Rest = 8,0 s.
- **Entscheidung:** `manager.shutdown()`: Sessions mit offener Entscheidung bekommen vor `close()`
  ein `interrupt()` (höchstens 1 s; der eingefrorene Broker hält die Records offen → nach dem
  Neustart `expired`/`needs-resume`, A.10). Was nach `shutdownKillAfterMs` (2,5 s) noch läuft, beendet
  die Engine parallel per `taskkill /T /F` (statt auf die 5-s-Regel des Backends und den Sweep des
  Shutdown-Rahmens zu warten); die Obergrenze 15 s bleibt. Während des Shutdowns keine
  Benachrichtigungen, KI-Titel-, Context- oder Git-Abfragen. Die Schlusszeile „shutdown: done“
  nennt `totalMs` und die Dauer je Schritt.
- **Folgen:** Live: arbeitende + wartende Session → 3,7 s bis zum Prozessende (die wartende endete
  nach dem Interrupt nach 1,3 s, die arbeitende mit laufendem `ping` wurde nach 2,5 s beendet).
  Exit-Code 1 der beendeten `claude.exe` ist erwartet (nur `info`-Log).

## ADR-085 – KI-Titel: `customTitle` der SDK ist kein Beweis für einen eigenen Titel
- **Datum/WP:** 16.10.2026, WP-22-Fixes (WP22-02)
- **Kontext:** SDK 0.3.296 füllt `getSessionInfo().customTitle` mit `custom-title` ‖ Sidecar
  `custom-title.json` der CLI ‖ `aiTitle`; eine nie umbenannte Session meldet ihren KI-Titel dort.
  `aiTitleFrom` verwarf jeden Titel mit `customTitle !== null`.
- **Entscheidung:** Eigene Titel erkennt nur der Server (`titleSource 'custom'` nach `/rename`,
  `session.rename` oder Titel beim Anlegen) – die werden nie ersetzt. Kandidat ist `customTitle`
  bzw. (ältere SDKs) `summary`; ein Text gleich dem ersten Prompt bleibt ausgeschlossen. Der
  FakeHistoryStore bildet das Feldbild der SDK nach.
- **Folgen:** Live: „PARALLAX-Umgebungsvariablen in PowerShell“ (`titleSource: ai`). Ein in der
  Konsole per `/rename` gesetzter Titel einer Parallax-Session gilt als KI-Titel (darf ersetzt
  werden) – selten, unschädlich.

## ADR-086 – Modellwahl vor dem ersten Start: CLI-Aliase als Katalog
- **Datum/WP:** 16.10.2026, WP-22-Fixes (WP22-01, WP22-12)
- **Kontext:** Vor dem ersten Start eines Profils gab es keinen `supportedModels()`-Katalog; der
  Picker zeigte „Die Modellliste gibt es, solange die Session läuft“, der erste Turn lief immer mit
  dem Nutzer-Default (hier Opus/xhigh). „Default (recommended) · Opus 5.5“ stand im Picker, obwohl
  Haiku antwortete (`ANTHROPIC_MODEL`).
- **Entscheidung:** Ohne Katalog liefern Snapshot und `session.refreshModels` die CLI-Aliase
  `default`/`opus`/`sonnet`/`haiku` (`FALLBACK_MODEL_CATALOG`); `session.setModel` auf einer
  ruhenden Session gilt schon für den ersten Start. Nach dem ersten Prozess ersetzt der echte
  Katalog (je Profil im Speicher) die Aliase. Ist „Default“ gewählt, nennen Label und Zeile das
  tatsächlich gesehene Modell („Default … · claude-haiku-5-5“).
- **Folgen:** Effort-Stufen gibt es erst mit dem echten Katalog. Ein persistierter Katalog je
  Profil (über Serverneustarts) ist Phase 2.

## ADR-087 – Kleinere WP-22-Befunde: Diagnosen, Kosten, Übersetzung, Preflight, Context-Quelle
- **Datum/WP:** 16.10.2026, WP-22-Fixes (WP22-08, -09, -10, -11, -13, -14)
- **Entscheidung:**
  - WP22-08: `result.errors`-Einträge der Form `[…diagnostic] …` (z. B. `[ede_diagnostic]` nach jedem
    Stop) sind interne CLI-Diagnosen – sie fehlen im `turn_result` (keine rote Fußzeile, kein
    `unknownCounts`-Schlüssel); im CLI-Transkript bleiben sie.
  - WP22-09: `<html translate="no">` + `<meta name="google" content="notranslate">`.
  - WP22-10: `conversation.costUsd` summiert die Query-Segmente (CLI 2.1.300 beginnt
    `total_cost_usd` nach einem Resume bei 0; ein `/clear` im selben Prozess beginnt beim aktuellen
    Stand). Findings F.14 ist veraltet.
  - WP22-11: `pnpm preflight` meldet ohne relevante Richtlinie `OK edge policies none`.
  - WP22-13: Gewollt verschieden: nach Stop läuft der Prozess weiter und ist bereit → `Idle`; nach
    einem Server-Abbruch ist der Turn abgeschnitten und kein Prozess da → `Interrupted`.
  - WP22-14: Der Gauge-Dialog nennt die Quelle der Kategorien (Agent SDK; Summe wie `/context`,
    Aufteilung kann abweichen).
- **Folgen:** Kein Contract-Eingriff außer dem Kommentar zu `conversation.costUsd`.

## ADR-090 – „Server beenden“ nach C.8: 5 s je `close()`; wartende Sessions mit Arbeit in der Queue sofort beenden (ersetzt ADR-084)
- **Datum/WP:** 16.10.2026, Code-Review-Fixes (CR-02, CR-06; Koordinator-Vorgabe: Plan C.8,
  Transkript-Integrität vor Geschwindigkeit)
- **Kontext:** ADR-084 beendete jeden `claude.exe`-Baum, dessen `close()` nach 2,5 s nicht fertig
  war (SessionEnd-Hooks und Transkript-Schreiben brauchen bis 3–4 s, CR-02), und schickte jeder
  Session mit offener Entscheidung ein `interrupt()` – nach einem abgebrochenen Turn startet die
  Drain-Schleife der CLI aber sofort den nächsten gequeueten Prompt (SDK-Doku zu `still_queued`,
  CR-06). **Live-Messung dieser Fix-Runde** (CLI 2.1.300, Haiku, drei Sessions): auch `close()`
  allein hilft dort nicht – eine wartende CLI quittiert stdin-EOF mit „Tool permission request
  failed: AbortError: Tool permission stream closed“, setzt den Turn fort und beantwortete den
  bereits gefalteten Queue-Prompt (Modellaufruf 0,3 s nach dem Shutdown, Exit 0 nach 2,5 s). Ohne
  Queue endet die wartende Session nach `interrupt` + `close()` sauber („[Request interrupted by
  user for tool use]“, kein Modellaufruf, 1,1 s). Ein Abbrechen der Queue (`cancel_queued`) bietet
  `Query.interrupt()` in SDK 0.3.296 nicht an.
- **Entscheidung:** `manager.shutdown()` je Session parallel:
  - **wartet auf eine Entscheidung, Queue leer, keine Hintergrund-Tasks** (`shutdownCanEndTurn`):
    `interrupt()` (≤ 1 s), dann wie unten;
  - **wartet und hat gequeuete Prompts oder Hintergrund-Tasks:** weder `interrupt` noch `close()`
    (beides startet weitere Arbeit: Modell, Tools, neue Permission-Requests in den eingefrorenen
    Broker), sondern sofort `taskkill /T /F`. Die CLI blockiert dort auf der Antwort und schreibt
    nichts; nach dem Ende bekommt jeder nie gestartete Prompt ein px-Item `PROMPT_NOT_DELIVERED`
    (wie nach einem Absturz), der Record der Entscheidung bleibt offen (→ `expired`, A.10);
  - **sonst** `close()`, bis zu `shutdownKillAfterMs` **5 s ab diesem `close()`** auf das Ende
    warten, erst dann `taskkill /T /F` (C.8). Obergrenze des Schritts 15 s (dann `error`-Log und
    Kill der Reste). Der Sweep des Shutdown-Rahmens (`killChildProcessTrees`) läuft erst nach
    `SHUTDOWN_SWEEP_GRACE_MS` (1 + 5 + 2 = 8 s) als Rückfallebene.
- **Folgen:** „Server beenden“ mit einer arbeitenden Session dauert jetzt ≈ 5 s + Dauer des
  `taskkill` (live 6,6 s: wartende Session per Interrupt nach 1,1 s, die mit Queue-Prompt –
  damals noch per `close()` – nach 2,5 s, die arbeitende mit laufendem `ping` nach 5,0 s beendet,
  Prozessende 6,55 s, `totalMs 6597`); das WP-22-Ziel „< 5 s“ gilt für das parallele Warten. Eine
  gequeuete Nachricht einer wartenden Session wird beim Beenden nicht mehr bearbeitet, sondern als
  nicht zugestellt angezeigt. Eine arbeitende Session mit Queue kann ihren Turn in den 5 s noch
  beenden und den nächsten Prompt beginnen (C.8-Kompromiss, Kill nach 5 s). Engine-Tests mit
  virtueller Uhr: 4-s-`close()` wird nicht abgeschnitten, Kill erst bei 5 s, kein Interrupt/kein
  `close()` bei Queue bzw. Hintergrund-Task.

## ADR-091 – Native Toasts: nur deterministische Fehler schalten ab, sonst zählen und pausieren (ergänzt ADR-082)
- **Datum/WP:** 16.10.2026, Code-Review-Fixes (CR-05, CR-03)
- **Kontext:** Jeder `failed`-Toast – auch ein Timeout unter Last oder ein gescheitertes
  `History.Remove` – schaltete den Kanal für den ganzen Serverlauf ab (CR-05). `toastText` nutzte
  den Titel als Ersetzungsstring (`$&`, `$'` … wurden ausgewertet, CR-03).
- **Entscheidung:** `lib/toast.ts` liefert `failed.permanent`: das Skript prüft zuerst den
  Sprachmodus (`$ExecutionContext.SessionState.LanguageMode` ≠ `FullLanguage` → Exit 4) und meldet
  Fehler der Einrichtung (Registry, WinRT-Typen) mit Exit 4, Fehler der Aktion (`Show`,
  `History.Remove`) mit Exit 3. Dauerhaft sind: kein Windows, Exit 4, PowerShell nicht startbar
  (außer `EMFILE`/`ENFILE`/`EAGAIN`/`ENOMEM`/`EBUSY`). Nur diese schalten den Kanal ab
  (`onUnavailable`, Host-State `nativeNotifications: false`). Alle anderen werden gezählt; ab dem
  dritten in Folge pausiert der Kanal (`TOAST_BACKOFF_MS` 1 min, je weiterem Fehler verdoppelt,
  höchstens 15 min) und versucht es danach erneut; ein Erfolg setzt Zähler und Pause zurück.
  `available()` bleibt in der Pause `true`. `toastText` ersetzt `{title}` per Funktion.
- **Folgen:** Kurze Lastspitzen kosten höchstens die Toasts der Pause, nicht alle bis zum Neustart.
  Live geprüft: das geänderte Skript läuft (`removeToast` → `removed`). CLM selbst ist nur per
  Unit-Test geprüft (F6 bleibt für einen verwalteten Rechner offen).

## ADR-092 – Build-Lock im gemeinsamen Build-Weg; Checkout auf UNC-Pfad baut (ergänzt ADR-062)
- **Datum/WP:** 16.10.2026, Code-Review-Fixes (CR-08, CR-04)
- **Kontext:** Den Build-Lock (R3-04) nahm nur der Launcher; `pnpm e2e` und `pnpm build` bauten
  ohne ihn (CR-08). `acquireDirectoryLock('build', repoRoot)` warf für Pfade, die die
  Datenordner-Regeln ablehnen (UNC, …), einen `TypeError` – ein Checkout auf `\\nas\…` mit veraltetem
  `dist/` stürzte ab (CR-04).
- **Entscheidung:** `launcher/build.ts` besitzt den Lock: `acquireBuildLock(repoRoot)` (Named Pipe
  `parallax-build-<16 Hex>` wie bisher), `pollLock` (Warten mit einer Meldung, auch vom Launcher
  genutzt), `buildLockKey` – echter Pfad für Laufwerkspfade (gleicher Pipe-Name wie bisher), für
  einen von `@shared/paths` abgelehnten Pfad dessen aufgelöste Schreibweise **ohne** weiteren
  Dateizugriff (es ist der Checkout, aus dem der Prozess läuft). `lib/homeLock.ts` bekommt dafür
  `acquireKeyLock(kind, key)` (der Pipe-Teil ohne Pfadprüfung); `acquireDirectoryLock` bleibt
  streng. Nutzer: Launcher (`ensureBuild`), `e2e/global-setup.ts` (prüft und baut unter dem Lock,
  wartet auf einen laufenden Build und prüft danach neu) und `scripts/build-server.ts`
  (`pnpm build:server`). `runBuild` erwartet den Lock beim Aufrufer und setzt für seine Schritte
  `PARALLAX_BUILD_LOCK_HELD=1`, damit `build-server.ts` nicht auf den eigenen Aufrufer wartet.
- **Folgen:** Launcher und E2E-Setup bauen einen Checkout nie gleichzeitig (manuell geprüft:
  `pnpm build:server` wartete auf einen gehaltenen Lock und baute danach). **Offen:** Der
  Vite-Schritt von `pnpm build` (`build:web`) läuft weiter ohne Lock – dafür müsste
  `package.json` `build` auf ein Skript zeigen, das `runBuild` unter dem Lock ausführt (oder
  `vite.config.ts` den Lock nehmen); beides liegt außerhalb dieser Fix-Runde (Anfrage im Bericht).
  Zwei Schreibweisen desselben UNC-Checkouts teilen sich keinen Lock.

## ADR-093 – Waisen: nach dem Kill der Wurzel nichts weiter; jeder Kill nach frischer Prüfung (ergänzt ADR-081)
- **Datum/WP:** 16.10.2026, Code-Review-Fixes (CR-01, Koordinator-Vorgabe)
- **Kontext:** `checkRecord` beendete nach dem `taskkill /T` einer noch laufenden Wurzel zusätzlich
  jeden Prozess des Schnappschusses mit den Prozessinfos von **vor** diesem Kill. Die PIDs des eben
  beendeten Baums kann Windows sofort neu vergeben – ein fremder Prozess(baum) wäre hart beendet
  worden, dazu bis zu 200 unnötige `taskkill`-Starts je Record; ebenso nutzten spätere Records die
  Antwort von vor den Kills früherer Records.
- **Entscheidung:** Wurde die verifizierte Wurzel erfolgreich beendet, endet der Record dort
  (`killed`; ihr `/T` hat den Baum mitgenommen). Sonst wird jeder Prozess des Schnappschusses (und
  jede Wurzel eines späteren Records) **unmittelbar vor seinem Kill** frisch geprüft: tot →
  übersprungen (ohne PowerShell); lebt er und lief seit der letzten Antwort ein `taskkill`, dann
  eine neue gebündelte Abfrage (diese PID plus alle noch nicht geprüften, lebenden PIDs der
  Records). Beendet wird nur bei exakt gleicher PID, Image und Startzeit. Eine `unknown`-Antwort
  beendet nichts mehr und behält den Record.
- **Folgen:** Je Kill höchstens eine zusätzliche CIM-Abfrage, im Normalfall keine (nach dem Kill
  eines Elternprozesses sind seine Kinder tot). Ein Prozess, der nach einem erfolgreichen
  Wurzel-Kill außerhalb ihres Baums weiterläuft (Zwischenprozess vor dem Abbruch beendet), bleibt
  unberührt – wie Prozesse nach dem letzten Schnappschuss.

## ADR-094 – `pnpm build` vollständig unter dem Build-Lock (schließt den offenen Punkt von ADR-092)
- **Datum/WP:** 16.10.2026, Code-Review-Fix CR-08 (Koordinator-Freigabe: nur das Script `build`
  in `package.json`, keine Abhängigkeiten, Lockfile unverändert)
- **Kontext:** Nach ADR-092 lief der Vite-Schritt von `pnpm build`
  (`pnpm run build:web && pnpm run build:server`) ohne Lock; ein `pnpm build` parallel zu einem
  Launcher- oder E2E-Build konnte `dist/web` leeren, während der andere schrieb.
- **Entscheidung:** `package.json` `build` → `tsx --tsconfig tsconfig.tools.json scripts/build.ts`.
  Das Skript ruft `buildUnderLock` (`launcher/build.ts`): Build-Lock des Checkouts nehmen (belegt →
  Meldung „another build of this checkout is running - waiting for it …“, Poll wie der Launcher),
  dann `runBuild` mit genau den Schritten `build:web` + `build:server` (unverändert in
  `package.json`, vom Pin-Test geprüft), Lock danach freigeben – auch bei einem Fehler. Hält der
  Aufrufer den Lock schon (`PARALLAX_BUILD_LOCK_HELD=1`), baut es sofort. `build:web`/`build:server`
  bleiben einzeln aufrufbar (`build:server` nimmt den Lock selbst, `build:web` nicht).
- **Folgen:** Launcher, E2E-Setup und `pnpm build` bauen einen Checkout nie gleichzeitig. Nachweis:
  zwei gleichzeitige `pnpm build` – der zweite wartete, bis der erste fertig war, und baute dann;
  `dist/server.js` und `dist/web/build.json` tragen dieselbe Build-ID; Regressionstests mit
  echtem Lock (zwei `buildUnderLock` nacheinander statt verschränkt). Die Ausgabe von Vite/esbuild
  erscheint bei `pnpm build` nur noch im Fehlerfall (Schrittnamen und Build-ID immer).
  `pnpm install --frozen-lockfile` bleibt grün.

---

Phase 2 (Mission Control): Design `docs/wp/WP-30.md`. Nummern ab ADR-100 (Zehnerblöcke wie in
Phase 1; ADR-095 … 099 bleiben für Phase-1-Nachträge frei).

## ADR-100 – Phase-2-Contracts: Host-Funktionen über WS-Befehle, Protokoll v2
- **Datum/WP:** 16.10.2026, WP-30 (Phase-2-Design, Contracts v2)
- **Kontext:** Profile, Ordner-Browser und Einstellungen brauchen Server-Funktionen; der Plan nennt
  `GET/PUT /api/profiles`. Multi-Host (Backlog) verbindet ein Fenster per WS mit mehreren Hosts; HTTP
  an einen fremden Origin bräuchte CORS (verboten, A.8).
- **Entscheidung:** Alles Zustandsbezogene als `cmd`/`ack` (zod, Idempotenz, Auth wie WS); HTTP nur
  für Binärdaten (`/api/blob`, `/api/attachments`). `PROTOCOL_VERSION` 2: neue Fehlercodes, das
  System-Event `handoff` und neue Befehle sind für v1-Clients unlesbar; bei mehreren Hosts sind
  Build-IDs legitim verschieden, die Protokollversion ist der Kompatibilitätsschlüssel.
- **Folgen:** Offene Fenster laden nach dem Update einmal neu. Profil-Env-Werte gehen nur in der
  `ack` an das anfragende Fenster (der Hub loggt nur Befehlsnamen).

## ADR-101 – Host-Befehle: die Engine routet an `HostCommandHandler`
- **Datum/WP:** 16.10.2026, WP-30
- **Entscheidung:** `HOST_COMMAND_NAMES` (`@shared/protocol`: `profile.*`, `fs.listDirectory`) gehen
  nicht an Eintrags-Logik, sondern an Handler aus `SessionManagerDeps.hostCommands` (Port in
  `sync/ports.ts`); WP-32 liefert `profile.*`, WP-33 `fs.listDirectory`, WP-40 verdrahtet. Ohne Handler
  → `NOT_IMPLEMENTED`.
- **Begründung:** Parallele Pakete ohne gemeinsame Datei; die Engine bleibt der einzige Einstieg des
  Hubs.

## ADR-102 – Profil-Store: `profiles.json` mit allen Profilen, „Standard“ bearbeitbar, nie löschbar
- **Datum/WP:** 16.10.2026, WP-30
- **Entscheidung:** `PARALLAX_HOME/profiles.json` (`JsonStore`, `profilesFileSchema` v1) enthält alle
  Profile; fehlt die Datei, gilt `[STANDARD_PROFILE]` (geschrieben erst beim ersten Speichern).
  „Standard“ (`builtin`) ist voll bearbeitbar, nicht löschbar und wird ergänzt, falls er fehlt. Genau
  ein Default; Löschen des Defaults macht „Standard“ zum Default. Befunde (`ProfileIssue`) mit
  `level: 'error'` (Args gesperrt/nicht erlaubt/ungültig, ungültiger executable-/configDir-Pfad)
  verhindern Speichern, Default-Setzen und Start; Warnungen (u. a. `${env:NAME}` nicht gesetzt)
  nicht. Der Löschschutz zählt auch archivierte Einträge; die configDir-Warnung zeigt der Client
  (`entryCount > 0`).
- **Folgen:** Caches (Auflösung, Modelle) werden bei Profiländerung je Profil verworfen;
  `HostState.profiles` wird neu veröffentlicht.

## ADR-103 – Bild-Anhänge: roher Upload, inhaltsadressiert, ohne Eintragsbindung
- **Datum/WP:** 16.10.2026, WP-30
- **Entscheidung:** `POST /api/attachments` mit Rohbytes (`Content-Type` Bildtyp, keine
  Multipart-Abhängigkeit), Magic-Byte-Prüfung, ≤ 3,75 MB (`LIMITS.imageBytes`); der Client
  verkleinert vorher (lange Kante 1568 px, PNG, sonst JPEG mit sinkender Qualität). Ein Prompt darf
  jedes Bild-Blob dieses Hosts referenzieren (existiert, Bildtyp, Größe) – die Regel „nur eigene
  Uploads dieses Eintrags“ (§5.2) entfällt für Bilder: jeder Blob ist dem angemeldeten Nutzer ohnehin
  lesbar, eine Bindung schützt nichts. Datei-Anhänge mit Eintragsordner (`additionalDirectories`,
  C.11) bleiben Phase 3.
- **Folgen:** Bilder gehen als base64 in der User-Message; das Transkript zeigt die `BlobRef`s.

## ADR-104 – Externe Konsole: PowerShell `Start-Process`, Rückkehr mit Verlaufsimport
- **Datum/WP:** 16.10.2026, WP-30
- **Kontext:** Node/libuv setzt beim Spawn immer eigene Std-Handles (`STARTF_USESTDHANDLES`); ein direkt
  gestartetes `claude.exe` hätte NUL statt einer Konsole (kein TUI), `detached` heißt unter Windows
  `DETACHED_PROCESS` (gar keine Konsole). `cmd /c start` ist verboten (C.10).
- **Entscheidung:** `system/console.ts` (WP-33): `powershell.exe` (absoluter System32-Pfad, versteckt,
  ohne Shell) mit konstantem Skript per `-EncodedCommand`; Daten nur in Umgebungsvariablen
  (`PARALLAX_CONSOLE_EXE`, `_ARGS` – Kommandozeile nach CommandLineToArgvW-Regeln –, `_CWD`), die das
  Skript vor `Start-Process -PassThru` aus seiner Umgebung entfernt; die übrige Umgebung =
  `consoleLaunchFor().env`. Ausgabe PID + Startzeit. Die Engine (WP-34) schließt vorher die SDK-Query
  (nie beide gleichzeitig), setzt `external`, prüft alle 5 s den Prozess; endet er, holt sie die
  Session automatisch zurück: Verlauf per `readHistory`, Nachrichten ab `since − 5 s` normalisiert
  und angehängt, Item `handoff/returned`, Zustand `sleeping`. „Zurückholen“ löst dasselbe sofort aus
  (Fehler, solange die Konsole läuft). Ein offener Handoff überlebt einen Serverneustart.
  „Konsolenbefehl kopieren“ liefert eine PowerShell-Zeile als Rückfall.
- **Folgen:** Ein `/clear` in der Konsole beginnt dort eine neue CLI-Session, die Parallax nicht kennt
  (zurück kommt die ursprüngliche). AppLocker kann PowerShell sperren → `EXTERNAL_CONSOLE_FAILED` +
  Kopierbefehl. Live zu prüfen (WP-41).

## ADR-105 – Leerlauf-Schlaf aus den Einstellungen
- **Datum/WP:** 16.10.2026, WP-30
- **Entscheidung:** `settings.idleSleep` (Default an, 30 min, 5–1440). Schlaf nur, wenn `canSleep`
  gilt und kein fokussiertes, sichtbares Fenster die Session zeigt; die Zeit läuft ab dem Moment, ab
  dem beides gilt; Fakten-, Präsenz- und Settings-Änderungen planen neu. Schlafen =
  `closeRuntime(…, 'sleep')` → `sleeping`.
- **Folgen:** Speicher je Session (R1-15) bleibt auf die Wachzeit begrenzt.

## ADR-106 – Archiv: nur ohne Arbeit, Prozess endet, Lesemodus
- **Datum/WP:** 16.10.2026, WP-30
- **Entscheidung:** Archivieren nur ohne laufende Arbeit, offene Entscheidungen, Queue und
  Hintergrund-Tasks (sonst `SESSION_BUSY`); es schließt den Prozess, entfernt Benachrichtigungen und
  ein geplantes Fortsetzen. Archivierte Einträge sind schreibgeschützt (`SESSION_ARCHIVED`) bis
  „Wiederherstellen“. Kein endgültiges Löschen in Phase 2 (Backlog).

## ADR-107 – Frühere Unterhaltungen: Wechsel im selben Eintrag, Registry v2
- **Datum/WP:** 16.10.2026, WP-30
- **Entscheidung:** `session.switchConversation` macht eine frühere Unterhaltung wieder aktuell: die
  bisherige endet mit `switched`, die Ziel-Unterhaltung rückt ans Ende von `conversations` (die Regel
  „die letzte ist die aktuelle“ bleibt; die UI sortiert nach `startedAt`). Der nächste Prompt setzt
  deren Claude-Session fort. Sicht: `conversation.reset{hasEarlier}` + Log-Ende als `item.upsert`.
  Der neue Enum-Wert erhöht `REGISTRY_SCHEMA_VERSION` auf 2 (Migration = Identität), damit ein älterer
  Build sauber abbricht (ADR-020) statt die Datei in Quarantäne zu legen.
- **Begründung:** Entspricht `/resume` der CLI im selben Fenster; kein zweiter Eintrag mit derselben
  Claude-Session (zwei Schreiber).

## ADR-108 – Slash-Befehle: nativ im Client, sonst durchreichen; Katalog je Eintrag
- **Datum/WP:** 16.10.2026, WP-30
- **Entscheidung:** Der Composer (WP-37) behandelt `/model`, `/effort`, `/fast`, `/plan`, `/rename`,
  `/status`, `/help`, `/resume` nativ; `/clear` geht durch (die Engine kennt es). Terminal-Befehle =
  `init.terminalSlashCommands` ∪ statische Liste → Hinweis „In externer Konsole öffnen“. Alles andere
  wird als Prompt `/name args` gesendet. Die Engine ruft `supportedCommands()` bei Bereitschaft,
  schreibt `detail.commands` und cached die Liste je Eintrag (`entries/<id>/commands.json`);
  `commands_changed` (Normalizer) ersetzt sie ebenfalls (zwei Schreiber, die letzte Liste gewinnt).

## ADR-109 – Benachrichtigungen: Server filtert, Client klingt, Klick über `parallax:`
- **Datum/WP:** 16.10.2026, WP-30
- **Entscheidung:** Der Server wendet „Nicht stören“, `events[kind].toast` (false → nur In-App),
  `focusedElsewhere` und `doneMinSeconds` an (reine Funktion in `notifier.ts`). Töne spielt der Client
  per Web Audio (synthetisiert, keine Dateien, kein Netz), wenn `sound` an und nicht „Nicht stören“;
  eigene Web Notifications sind dann `silent`. Der native Toast ist stumm, wenn `sound` aus ist. Klick
  auf den nativen Toast: mit `openOnClick` registriert der Server `HKCU\Software\Classes\parallax` →
  Launcher `--open "%1"` → neues App-Fenster mit `#session=` (ein bestehendes Fenster nach vorn zu holen
  ist unter Windows nicht verlässlich). URI streng geprüft (`parseSessionProtocolUri`), Aufruf ohne
  `cmd`.
- **Folgen:** Viele Klicks → viele Fenster (akzeptiert). Live zu prüfen (WP-41).

## ADR-110 – Autostart als Verknüpfung; Systemintegration nur auf dem produktiven Server
- **Datum/WP:** 16.10.2026, WP-30
- **Entscheidung:** `Parallax.lnk` im Benutzer-Autostart, erzeugt per PowerShell/`WScript.Shell`
  (Skript konstant, Daten per Env), Ziel = `realpath(process.execPath)` (fnm/nvm-Multishell-Pfade sind
  temporär), Argumente = tsx-CLI, `--tsconfig`, `src/server/launcher/main.ts`, `--autostart`; Fenster
  minimiert. Abgleich beim Serverstart und bei jeder Änderung. Autostart und Protokoll-Handler nur,
  wenn der Server auf dem Standard-Datenordner mit SDK-Backend ohne `--dev` läuft
  (`HostState.systemIntegration`); `--system-integration=on` erzwingt es (Live-Abnahme auf einem
  Temp-Home, die registrierten Befehle tragen dann `--home=<home>`), Tests nie.
- **Folgen:** Beim Anmelden erscheint kurz ein minimiertes Konsolenfenster des Launchers.

## ADR-111 – Port aus den Einstellungen
- **Datum/WP:** 16.10.2026, WP-30
- **Entscheidung:** Rangfolge Flag > `PARALLAX_PORT` > `settings.port` > 4711; `loadConfig` liest
  `settings.json` nur lesend (ungültig/neuer → ignorieren + Hinweis im Log), damit Launcher und Server
  denselben Port wählen. Wirkung nach Neustart; `HostState.port` zeigt den tatsächlichen.

## ADR-112 – Rate-Limit: „Fortsetzen um HH:MM“ über `wakeupAt`
- **Datum/WP:** 16.10.2026, WP-30
- **Entscheidung:** `session.continueAfterLimit(true)` plant `continue` zu `rateLimitedUntil`
  (`Entry.continueAt`, Status-Event `wakeup` → `StatusFacts.wakeupAt`); fällig → ggf. Resume, Prompt
  `continue`. Ein eigener Prompt oder Archivieren löscht den Plan. Nach einem Serverneustart wird ein
  höchstens 1 h überfälliger Plan nachgeholt, ältere verworfen.

## ADR-113 – Git-Branch: Start, Turn-Ende, sichtbare Sessions alle 60 s, persistent
- **Datum/WP:** 16.10.2026, WP-30
- **Entscheidung:** Lesen beim Start/Resume, am Turn-Ende, alle 60 s für Einträge, die ein sichtbares
  Fenster zeigt (auch ruhend – nur `cwd` nötig), und bei Fokus-Wechsel; `Entry.gitBranch` persistiert.

## ADR-114 – Kataloge persistent: Modelle je Profil, Slash-Befehle je Eintrag, Abo-Limits
- **Datum/WP:** 16.10.2026, WP-30
- **Entscheidung:** `PARALLAX_HOME/model-catalogs.json`, `entries/<id>/commands.json` und
  `account-limits.json` (nur Sessions mit `apiKeySource 'none'`) – Server-interne Schemas (kein
  Contract) mit `schemaVersion`; eine neuere Version bricht den Start ab wie ADR-020.

## ADR-115 – Phase-2-Gerüst und Ownership
- **Datum/WP:** 16.10.2026, WP-30
- **Entscheidung:** WP-30 legt Contracts v2, Ports (inkl. neuem `system/ports.ts`), die Slots
  `SettingsPage`/`ProfilesSettings`, den Anfragekanal `src/web/shell/requests.ts`, i18n-Namensräume je
  Bereich (`navigation`, `newSession`, `profiles`, `preferences`) und die ESLint-Blöcke der neuen
  Features an; danach bearbeitet jedes Paket nur eigene Dateien (Tabelle in `CLAUDE.md`). Gemeinsame
  Verdrahtung (`compose.ts`, `App.tsx`) nur WP-40.

## ADR-116 – Neue Fenster per `window.open(…, 'popup,noopener')`
- **Datum/WP:** 16.10.2026, WP-30 (R3-15)
- **Entscheidung:** „In neuem Fenster öffnen“ öffnet `/#session=<entryId>` als Popup **ohne** Opener:
  das neue Fenster bekommt eine eigene `clientId` (kein doppelter Toast für Fenster-Zwillinge); das
  Cookie gilt (gleiches Profil). Live zu prüfen im Edge-App-Fenster (WP-41).

## ADR-117 – Prompt-Vorschläge: Setting (Default aus) und Ghost-Text schon in Phase 2
- **Datum/WP:** 16.10.2026, WP-30
- **Entscheidung:** `settings.promptSuggestions` (Default `false`, B: Mehrkosten je Turn) steuert die
  SDK-Option beim nächsten Prozessstart. Der Composer zeigt `detail.promptSuggestion` als Ghost-Text
  (Tab übernimmt) – aus Phase 3 vorgezogen, weil ein Schalter ohne sichtbare Wirkung verwirrt.
- **Folgen:** Die Editor-Einstellung kommt dagegen erst mit „Im Editor öffnen“ in Phase 3
  (Nutzerentscheidung 16.10.2026); in Phase 2 gibt es kein `editor`-Feld.

## ADR-118 – Tastatur Phase 2
- **Datum/WP:** 16.10.2026, WP-30
- **Entscheidung:** Strg+K Quick-Switcher, Alt+1..9 (sichtbare Reihenfolge), Alt+N nächste wartende
  Session (zyklisch, wie der Knopf „Wartet auf dich (n)“), F2 Umbenennen (Fokus nicht in einem
  Eingabefeld). Keine Strg+Alt-Kürzel (AltGr). Belegung im Edge-App-Fenster per E2E prüfen.

## ADR-119 – Ordner-Browser
- **Datum/WP:** 16.10.2026, WP-30 (R1-17)
- **Entscheidung:** `fs.listDirectory`: Wurzeln = vorhandene Laufwerke (je `stat` mit 1,5 s Timeout)
  + Benutzerordner; nur Ordner und Links auf Ordner; versteckt = Punkt-Name oder bekannte
  Systemordner (Node kennt kein Hidden-Attribut). Vor jedem Zugriff `windowsPathIssue` und je Segment
  `lstat`/`readlink` (kein Link auf UNC/Device). Zugeordnete Netzlaufwerke sind erlaubt (vom Nutzer
  eingerichtet, nicht aus Claudes Text).

## ADR-120 – Parallax-Edge-Fenster ohne Autoplay-Sperre
- **Datum/WP:** 18.10.2026, Koordinator nach WP-38 (umgesetzt in WP-40)
- **Entscheidung:** Der Launcher startet Edge zusätzlich mit `--autoplay-policy=no-user-gesture-required`.
  Das eigene Edge-Profil lädt nur den Parallax-Origin auf `127.0.0.1` (nichts aus dem Internet), daher
  betrifft die Lockerung nur unsere synthetisierten Töne (ADR-109). Ohne das Flag bleibt ein Fenster
  aus Autostart oder Toast-Klick bis zur ersten Interaktion stumm. Der Hinweis „Töne aktivieren“
  (WP-38) bleibt als Rückfall für Fenster, die nicht über den Launcher geöffnet wurden.

## ADR-121 – Leerlauf-Schlaf nur ohne geplante Turns
- **Datum/WP:** 18.10.2026, Koordinator nach R4 (R4-02, architecture §10 / R0-27)
- **Entscheidung:** Die Engine erkennt geplante Turns und lässt solche Sessions nie einschlafen: ein
  `tool_use` `ScheduleWakeup` oder `CronCreate` im laufenden Prozess sowie ein gesendeter Prompt, der mit
  `/loop` beginnt, markieren die Runtime als „geplant“; `sleepEligible` schließt sie aus, bis der Prozess
  endet (konservativ: `CronDelete` hebt die Markierung nicht auf). Rein Engine-intern, kein Contract.
  Der Default `DEFAULT_IDLE_SLEEP` (an, 30 min) bleibt. WP-41 prüft live „`/loop` bleibt wach“.

## ADR-122 – Nativer Toast stumm, wenn ein Fenster selbst klingt
- **Datum/WP:** 18.10.2026, Koordinator nach R4 (R4W-07), ergänzt ADR-109
- **Entscheidung:** Bekommt bei einer Benachrichtigung zusätzlich zum nativen Toast ein Fenster das
  `notify` (Fall ohne Web-Notification-Recht, ADR-082), ist der Toast `silent` – das Fenster spielt den Ton
  per Web Audio (seit ADR-120 auch ohne vorherige Interaktion). Ohne Fenster klingt der Toast wie bisher
  nach `events[kind].sound`. Kein Doppelton.

## ADR-123 – Konsolenbefehl ohne Secret-Werte
- **Datum/WP:** 18.10.2026, Koordinator nach R4 (R4W-08), schränkt ADR-104 ein
- **Entscheidung:** `session.consoleCommand` schreibt Werte geheimer Variablen (`isSecretEnvKey`,
  ADR-124) nicht mehr in die Kopierzeile, sondern eine verdeckte Abfrage in der Konsole, z. B.
  `$env:NAME=[Net.NetworkCredential]::new('', (Read-Host 'NAME' -AsSecureString)).Password` (PowerShell
  5.1 und 7). Übrige Werte bleiben im Befehl. Der Hinweistext beim Kopieren sagt, dass geheime Werte
  abgefragt werden. Die von Parallax selbst geöffnete Konsole (ADR-104) übergibt Secrets weiter über die
  Prozess-Umgebung, nie über die Zwischenablage.

## ADR-124 – Eine Secret-Regel in `@shared/secrets`
- **Datum/WP:** 18.10.2026, Koordinator nach R4 (R4-07, R4W-09; Contract-Änderung, additiv)
- **Entscheidung:** `isSecretEnvKey(name)` liegt in `src/shared/secrets.ts` und wird von Server
  (Redaction, `registerSecret`, Konsole) und Web (Maskierung im Profil-Editor) importiert; Kopien
  entfallen. Regel: ein Namensteil (durch `_` getrennt, case-insensitiv) ist `KEY`, `APIKEY`, `TOKEN`,
  `SECRET`, `PASSWORD`, `PASSWD`, `CREDENTIAL` oder `CREDENTIALS` (z. B. `AWS_BEARER_TOKEN_BEDROCK`,
  `GH_TOKEN_CI`), dazu ausdrücklich `ANTHROPIC_CUSTOM_HEADERS`; nicht `KEYBOARD_LAYOUT`,
  `TOKENIZER_PATH`. Aufgelöste Werte von Secret-Namen (auch `${env:…}`) registriert der Server bei jedem
  Bau einer Launch-Spec (`launchSpecFor`, `checkProfile`, `consoleLaunchFor`), nicht nur für die Konsole.

## ADR-125 – Summengrenze für Bild-Anhänge je Prompt
- **Datum/WP:** 18.10.2026, Koordinator nach R4 (R4-16; Contract-Änderung, additiv)
- **Entscheidung:** Neben der Einzelgrenze `LIMITS.imageBytes` gilt `LIMITS.attachmentsTotalBytes`
  = 20 000 000 Byte roh je Prompt (base64 ≈ 26,7 MB, unter der Request-Grenze der Messages-API).
  Server: `resolveAttachments` lehnt die Summe mit `PAYLOAD_TOO_LARGE` ab (Params im bestehenden Schema,
  `bytes` = Summe, `max` = Grenze); Client: der Composer prüft vor dem Senden und zeigt den Fehler am Chip.

## ADR-126 – Web-Regeln nach R4: Feature → Shell, Fehler aus Dialogen, Hinweise über Modals
- **Datum/WP:** 18.10.2026, Koordinator nach R4 (R4W-05, R4W-22)
- **Entscheidung:** (1) Features dürfen Shell-Bausteine (Komponenten, Kanäle, Helfer) importieren, die
  Shell nie Features (ESLint erzwingt die Gegenrichtung); reine Helfer gehören nach `src/web/lib`.
  (2) Fehler einer Aktion aus einem offenen Dialog zeigt der Dialog selbst (`Alert role="alert"`), nicht
  die Hinweis-Region. (3) Die Hinweis-Region liegt über modalen Dialogen und bleibt für Screenreader
  erreichbar; ein Hinweis kann eine Aktion tragen (`ClientNotice.action?`), z. B. „Töne aktivieren“.

## ADR-127 – Nachträge aus der Fix-Runde R4
- **Datum/WP:** 18.10.2026, Koordinator nach FIX-R4 (Quellen: `docs/wp/FIX-R4-F1.md` … `FIX-R4-F4.md`).
  Ergänzt ADR-102, ADR-104, ADR-110, ADR-114 und ADR-124; deren Text bleibt unverändert (nur anhängen).
- **ADR-102 (Profil-Store; Quelle FIX-R4-F1, R4-06):** Ändert ein Speichern `executable`, `env` oder
  `configDir` (`profileResolutionKey`, derselbe Schlüssel wie der Auflösungs-Cache), fällt der Prüfstatus
  auf „wird geprüft“ zurück und die Komposition prüft das Profil neu; Name, Farbe, Args und Vorgaben
  behalten ihn (Args ändern weder Version noch Anmeldung).
- **ADR-104 (externe Konsole; Quelle FIX-R4-F1, R4-01/-03/-04/-05):** (a) Die Gates `SESSION_EXTERNAL`/
  `SESSION_ARCHIVED` gelten beim Eingang **und** erneut im Lifecycle-Lock (`assertEntryGate`); ein zweites
  `openExternal`, das auf den Lock wartete, antwortet `SESSION_EXTERNAL` (nicht idempotent),
  `startRuntime` lehnt externe Einträge ab – nie ein zweiter Schreiber, nie eine zweite Konsole.
  (b) Der Shutdown wartet ab Beginn, parallel zu den Closes, höchstens `lifecycleShutdownWaitMs` (10 s) auf
  laufende Lifecycle-Operationen, damit ein gerade geöffneter Handoff gespeichert wird; nach
  Shutdown-Beginn öffnet `openExternal` nichts mehr (`SERVER_SHUTTING_DOWN`). (c) PowerShell startet
  ohne `-ExecutionPolicy Bypass`; das Skript setzt `PSModulePath` und `PSExecutionPolicyPreference` vor
  `Start-Process` auf die Werte der Spec bzw. entfernt sie (Träger `PARALLAX_CONSOLE_PSMODULEPATH`/
  `_PSPOLICY`) – die Konsole erbt keine Lockerung von Parallax. (d) Die 5-s-Prüfung fragt die Startzeit per
  CIM nur beim ersten Blick und dann alle 60 s (`CONSOLE_RECHECK_MS`), dazwischen nur `isProcessAlive`.
- **ADR-110 (Autostart; Quelle FIX-R4-F1, R4-11/-12):** „Autostart aus“ entfernt eine vorhandene
  `Parallax.lnk` nur, wenn ihre Argumente `launcher\main.ts` enthalten; eine fremde Verknüpfung bleibt
  (`foreign`, kein Fehler – wie beim fremden Protokoll-Handler). Auf einem anderen Datenordner tragen
  Verknüpfung und Protokoll-Befehl `--home=<home> --system-integration=on`, damit der so gestartete Server
  wieder integriert ist.
- **ADR-114 (Kataloge; Quelle FIX-R4-F1, R4-15):** Der Startabbruch bei neuerer `schemaVersion` gilt für
  `model-catalogs.json` und `account-limits.json`. `entries/<id>/commands.json` ist nur Cache: unlesbar,
  ungültig oder neuer heißt „kein Cache“, die Datei wird mit dem nächsten Katalog überschrieben (WP-31
  bewusst, harmlos).
- **ADR-124 (Secret-Regel; Quelle FIX-R4-F1, R4-07):** Registriert werden die aufgelösten Werte der
  Secret-Namen **des Profils** (`registerProfileSecrets` in `launchSpecFor`, `checkProfile` vor dem
  CLI-Aufruf und `consoleLaunchFor`), nicht jedes Secret der Server-Umgebung (Pfade in `*_KEY_PATH`-Variablen
  würden Logs unlesbar machen). Die Freitextmuster des Loggers folgen denselben Namensteilen.

## ADR-128 – `PSExecutionPolicyPreference` der aufrufenden Claude-Session auch für SDK-Spawns entfernen
- **Datum/WP:** 18.10.2026, Koordinator nach WP-41 (Befund WP41-08). Ergänzt ADR-021 (dessen Text bleibt).
- **Kontext:** ADR-021 entfernt die Tool-Shell-Variablen einer aufrufenden Claude-Session
  (`TERMINAL_TOOL_SHELL_VARS`) nur für `target: 'terminal'`, weil das gestartete `claude` sie für seine
  eigenen Tools ohnehin setzt. Live (WP-41) bekamen die SDK-`claude`-Prozesse eines aus einer
  Claude-Code-Shell gestarteten Servers `PSExecutionPolicyPreference=Bypass`; darüber erben auch die von
  `claude` gestarteten Hooks und MCP-Server die gelockerte Ausführungsrichtlinie. Für die Konsole hat
  R4-04 dieselbe Lockerung bereits beseitigt (ADR-127 zu ADR-104 (c)).
- **Entscheidung:** Stammt das Basis-Env aus einer Claude-Session (`CLAUDECODE` gesetzt), entfernt
  `buildEnv` `PSExecutionPolicyPreference` (case-insensitiv) für **jedes** Ziel, also auch SDK-Session,
  „Profil testen“ und Preflight – mit derselben Persistenz-Ausnahme (bleibt, wenn persistent mit gleichem
  Wert gesetzt) und demselben Report-Grund `tool_shell`. Die übrigen Tool-Shell-Variablen bleiben für SDK
  erhalten (harmlos, ADR-021).
- **Folgen:** Normaler Start (Launcher, Autostart, `parallax.cmd`) ist unverändert, weil ohne aufrufende
  Session nichts greift. Umsetzung und Tests: FIX-41 F1 (`src/server/claude/env.ts`, `env.test.ts`).

## ADR-129 – Ziel einer Benachrichtigung bei Fokus-Gleichstand; Fokus übersteht Reconnects
- **Datum/WP:** 18.10.2026, Koordinator nach FIX-41 F1 (Befund WP41-04). Ergänzt ADR-109 (Text bleibt).
- **Kontext:** Ohne fokussiertes sichtbares Fenster geht eine Benachrichtigung an den zuletzt fokussierten
  Client; bei Gleichstand bzw. „nie fokussiert“ an den zuletzt verbundenen. Der Hub setzte `lastFocusAt`
  je Verbindung und beim Hello eines unfokussierten Fensters auf `null`. Live (WP-41) waren dadurch das
  App-Fenster und unsichtbare Hilfsclients gleichauf, und das `notify` ging an einen unsichtbaren Client –
  kein Popup.
- **Entscheidung:** (1) Stufen der Zielwahl ohne fokussiertes sichtbares Fenster: jüngstes `lastFocusAt`;
  bei Gleichstand Clients mit `systemNotifications !== false` vor solchen ohne, dann sichtbare vor
  unsichtbaren, dann zuletzt verbunden. Die Stufe „anderes fokussiertes sichtbares Fenster“ bleibt.
  (2) Der Hub merkt sich `lastFocusAt` je `clientId` (begrenzt) und übernimmt den Wert beim Hello eines
  bekannten, unfokussierten Fensters, statt ihn auf `null` zu setzen. (3) Je Benachrichtigung eine
  `debug`-Zeile `notification route` mit Kanal, Ziel, Grund und Präsenz-Zusammenfassung, ohne Titel/Texte.
- **Folgen:** Ein Fenster nach Server-Neustart oder Verbindungsabbruch behält seinen Fokus-Rang. Umsetzung
  und Tests: FIX-41 F1 (`sessions/notifier.ts`, `sessions/manager.ts`, `sync/hub.ts`).

## ADR-130 – Externe Konsole: geplantes Weiter und Auto-Retry erst nach geöffneter Konsole verwerfen
- **Datum/WP:** 19.10.2026, Code-Review Phase 2, Fix-Paket S1 (CR2-02). Ergänzt ADR-104 und ADR-112 (Texte
  bleiben).
- **Kontext:** `session.openExternal` verwarf ein geplantes „Weiter nach Rate-Limit“ (`continueAt`,
  `wakeupAt`) und einen anstehenden Auto-Retry, bevor die Konsolen-Spec gebaut und die Konsole geöffnet war.
  Scheiterte einer dieser Schritte (`PROFILE_INVALID`, `CLAUDE_NOT_FOUND`, AppLocker →
  `EXTERNAL_CONSOLE_FAILED`), blieb der Eintrag in Parallax, aber zur Reset-Zeit setzte nichts fort.
- **Entscheidung:** Reihenfolge im Lock: Gates, Vorbedingungen, `checkCwd`, **Konsolen-Spec**
  (`consoleLaunchFor`), Query schließen, Waisenprüfung abwarten, `launcher.open`. Plan und Retry werden erst
  bei `result.kind === 'opened'` verworfen. Ein Profilfehler ändert nichts (die Query läuft weiter); scheitert
  `open()`, ruht der Eintrag mit erhaltenem Plan/Retry.
- **Folgen:** Ein während `open()` fälliger Timer wartet auf den Lock; nach geöffneter Konsole lehnt
  `startRuntime` ihn ab (R4-01). Umsetzung und Tests: `sessions/external.ts`,
  `external.integration.test.ts` „CR2-02: …“.

## ADR-131 – Wirkungen eines Prompts erst, wenn er angenommen ist
- **Datum/WP:** 19.10.2026, Code-Review Phase 2, Fix-Paket S1 (CR2-04, CR2-09). Ergänzt ADR-112, ADR-121 und
  R4-01.
- **Kontext:** Ein reiner Text-Prompt verwarf Plan und Retry und setzte den Prompt-Titel vor dem
  Lifecycle-Lock; wies die zweite Gate-Prüfung im Lock ihn ab (`SESSION_EXTERNAL`, `SESSION_ARCHIVED`), blieben
  Titel und `promptTitle` geändert. `deliverPrompt` markierte einen `/loop`-Prozess als geplant, bevor
  `send()` den Prompt angenommen hatte; ein abgelehnter Prompt ließ den Prozess nie mehr schlafen.
- **Entscheidung:** `session.sendPrompt` ändert Retry, Plan und Prompt-Titel – für Text- und Anhang-Prompts
  gleich – erst im Lock nach `assertEntryGate` und der Anhangprüfung. `deliverPrompt` markiert einen
  `/loop`-Prozess erst nach erfolgreichem `send()` als geplant.
- **Folgen:** Hinter einer anderen Lifecycle-Operation erscheint der Prompt-Titel erst mit dem Lock; vor dem
  eigenen Start (Waisenprüfung) weiterhin sofort. Umsetzung und Tests: `sessions/commands.ts`,
  `sessions/runtime.ts`, `external.integration.test.ts` „CR2-04: …“, `phase2.integration.test.ts` „CR2-09: …“.

## ADR-132 – Persistierte Modellkataloge tragen den Profil-Schlüssel
- **Datum/WP:** 19.10.2026, Code-Review Phase 2, Fix-Paket S1 (CR2-05). Ergänzt ADR-102 und ADR-114.
- **Kontext:** `model-catalogs.json` speicherte Kataloge und Alias-Auflösungen nur je Profil-ID; der Manager
  säte `profileKeys` aus den Profilen beim Start. Wurde `profiles.json` bei gestopptem Parallax geändert oder
  aus `.bak` geholt (andere `.exe`, anderes `CLAUDE_CONFIG_DIR` = anderes Konto), lieferte der Cache Modelle
  und Aliasse des alten Kontos, und `onProfileChanged` verwarf nie.
- **Entscheidung:** Jeder gespeicherte Katalog trägt `profileKey` (`profileCacheKey` des Profils, unter dem
  der Cache steht; Feld mit Default `null`, `schemaVersion` bleibt 1). Beim Start übernimmt der Manager nur
  Kataloge, deren Schlüssel zum Profil jetzt passt; andere – auch ältere Dateien ohne Schlüssel und Kataloge
  gelöschter Profile – werden aus Datei und Cache entfernt und beim nächsten Start neu geholt.
- **Folgen:** Nach einem Update auf diese Version fehlen die Kataloge einmalig bis zum ersten Start je Profil
  (Rückfall auf die CLI-Aliasse, WP22-01). Abo-Limits unverändert. Umsetzung und Tests:
  `sessions/catalogStore.ts`, `sessions/manager.ts`, `phase2b.integration.test.ts` und `catalogStore.test.ts`
  „CR2-05: …“.

## ADR-133 – Windows-Integration: fremde Einträge nie ersetzen, fehlgeschlagene Abfrage heißt nicht „frei“
- **Datum/WP:** 19.10.2026, Code-Review Phase 2, Fix-Paket S2 (CR2-01, CR2-03). Ergänzt ADR-109, ADR-110
  und R4-11.
- **Kontext:** Der Protokoll-Handler las jeden `reg.exe`-Fehler (Timeout, Startfehler, Exit ≠ 0) als
  „kein Handler“ und überschrieb dann `HKCU\Software\Classes\parallax` per `reg add /f`, auch den
  Schlüssel einer anderen App ohne `shell\open\command`. Die Autostart-Verknüpfung ließ eine fremde
  `Parallax.lnk` beim Entfernen stehen (R4-11), ersetzte sie aber beim Anlegen still; das spätere
  Ausschalten löschte dann den Ersatz, und die Verknüpfung des Nutzers war weg.
- **Entscheidung:** (1) Registry-Abfragen des Protokoll-Handlers werten den Exit-Code von
  `reg query <key> /ve` aus: 0 = vorhanden (auch ohne Standardwert), 1 = fehlt, sonst
  fehlgeschlagen. Eine fehlgeschlagene Abfrage schreibt und löscht nichts und wird zur Warnung
  `PROTOCOL_HANDLER_FAILED {reason}`. (2) Fremd ist ein `parallax`-Schlüssel, dessen
  `shell\open\command` `launcher\main.ts` nicht enthält oder der keinen solchen Befehl hat. Der eigene
  Befehl wird zuerst geschrieben. (3) Das Autostart-Skript liest eine vorhandene `Parallax.lnk` vor
  **beiden** Aktionen. Ohne Marker bleibt sie: Entfernen meldet `ok`, Anlegen lehnt mit
  `AUTOSTART_FAILED {reason: 'foreign'}` ab. (4) Die Einstellungen erklären `reason: 'foreign'` mit
  einem Hinweis, was zu tun ist.
- **Folgen:** Ein fremder Eintrag oder ein Abfragefehler bleibt eine Warnung. Jeder weitere Abgleich
  versucht es erneut, bis der Nutzer den fremden Eintrag umbenennt oder entfernt. `reg.exe` meldet auch
  „Zugriff verweigert“ mit Exit 1 (gilt als „fehlt“); der folgende `reg add` scheitert dann ebenso. Ein
  halb geschriebener Schlüssel aus der alten Schreibreihenfolge (ohne Befehl) gilt als fremd. Umsetzung:
  `system/protocol.ts` (`regKeyReader`), `system/autostart.ts`,
  `features/preferences/components/HostWarnings.tsx`.

## ADR-134 – Bild-Upload: der erkannte Bildtyp gilt, die Meta des Uploads gewinnt
- **Datum/WP:** 19.10.2026, Code-Review Phase 2, Fix-Paket S2 (CR2-07, CR2-08). Ergänzt ADR-103.
- **Kontext:** Der Browser leitet `file.type` aus der Endung ab. Ein umbenanntes Bild (`photo.png`,
  das ein JPEG ist) scheiterte mit 415, obwohl die Magic Bytes einen gültigen Bildtyp zeigen. Der
  inhaltsadressierte BlobStore behielt die erste Meta eines Inhalts. Lagen die Bytes schon mit
  anderem Typ im Store (Normalizer, z. B. `application/octet-stream`), lieferte der Upload die alte
  Ref, oder nach einem Neustart blieb die alte Meta-Datei. Der Prompt scheiterte dann mit
  `UNSUPPORTED_MEDIA_TYPE`.
- **Entscheidung:** (1) Der Upload speichert den per Magic Bytes erkannten Typ, solange er ein Bildtyp
  der API ist. Ohne erkannten Bildtyp bleibt es bei 415 (R7: der gespeicherte und ausgelieferte Typ
  stammt immer aus den Bytes). (2) `BlobStore.put` ersetzt die Meta eines Inhalts nur durch eine
  bessere: den bestätigten Bildtyp statt eines anderen gespeicherten Typs, oder als Upload (das
  einzige `put` mit Pixelgröße) einen anderen Namen bzw. eine andere Größe dieses Typs, dann gewinnt
  der letzte Upload. Ein `put` ohne beides (Normalizer) ersetzt nie. Die Regel gilt im Speicher und
  gegen die Meta-Datei; Schreibvorgänge eines Inhalts laufen nacheinander.
- **Folgen:** Kein Port geändert. Transkript-Items behalten ihre eingebettete Ref. Nur `GET
  /api/blob` und spätere Refs sehen die neue Meta. Der Dateiname behält die Endung des Nutzers. Ein
  Upload ohne `width`/`height` korrigiert nur den Typ. Umsetzung: `http/app.ts`, `store/blobs.ts`.

## ADR-135 – Ordner-Browser: höchstens zwei Laufwerksproben, wartende behalten die letzte Antwort
- **Datum/WP:** 19.10.2026, Code-Review Phase 2, Fix-Paket S2 (CR2-06). Ergänzt ADR-119 und R8.
- **Kontext:** Die Wurzelliste startete 26 `stat('X:\')` gleichzeitig auf dem libuv-Pool (vier
  Threads). Hängende Netzlaufwerke (≈ 20 s) belegten den Pool und blockierten jeden anderen
  fs-Zugriff des Servers. Echte Laufwerke fielen nach 1,5 s aus der Liste.
- **Entscheidung:** Höchstens zwei Laufwerks-`stat`s gleichzeitig, in Laufwerksreihenfolge, je
  Laufwerk höchstens eines. Ein Platz wird erst frei, wenn sein `stat` wirklich endet, auch nach
  dem Timeout und über Aufrufe hinweg. Eine Probe, die beim Timeout (1,5 s ab der Anfrage) noch auf
  einen Platz wartet, behält die Antwort ihres letzten beendeten `stat`. Ein laufendes `stat`, das
  zu lange braucht, gilt als langsam (entfällt).
- **Folgen:** Mindestens zwei Pool-Threads bleiben für den Server frei. Ein nie gesehenes Laufwerk
  hinter zwei hängenden fehlt, bis es geprüft ist. Ein entferntes Laufwerk kann in dieser Zeit noch
  erscheinen (Öffnen → `CWD_NOT_FOUND`). Umsetzung: `host/fsCommands.ts`.
## ADR-136 – App-Fenster nur noch in Google Chrome (ersetzt Edge)
- **Datum/WP:** 11.11.2026, Nutzer-Entscheidung, Umsetzung `docs/wp/CHROME.md`. Ersetzt die
  Edge-spezifischen Teile von ADR-060, ADR-082 und ADR-120 (Profil, Anmelde-Sperren, Fundort);
  deren Chromium-generische Mechanik (eigenes `--user-data-dir`, Benachrichtigungs-Freigabe über die
  Profil-Prefs, `--autoplay-policy=no-user-gesture-required`, `--disable-sync`) gilt für Chrome weiter.
- **Kontext:** Edge wurde gewählt, weil es auf jedem Windows vorinstalliert ist. Der Nutzer hat
  Chrome auf jedem Rechner, auf dem er Parallax nutzt, und bevorzugt es.
- **Entscheidung:** Der Launcher öffnet das App-Fenster ausschließlich in Chrome (eigenes Profil
  `<home>\chrome`). Keine Umschaltung (keine Startoption, keine Einstellung), kein Rückfall auf Edge:
  ohne Chrome meldet der Launcher einen Fehler (`--print-url` bleibt als Ausweg). `pnpm preflight`
  prüft Chrome und dessen Richtlinien. E2E-Tests laufen in Chrome (Playwright `channel: 'chrome'`).
  Das alte Profil `<home>\edge` wird nicht automatisch gelöscht.
- **Folgen:** Chrome ist Voraussetzung. Benachrichtigungen kommen voraussichtlich über das
  Windows-Benachrichtigungssystem statt als Edge-eigene Popups (live zu prüfen, Nutzer-Checkliste).
  Firmen-Richtlinien für Chrome (`Policies\Google\Chrome`) können Schalter übersteuern.
- **Nachtrag 11.11.2026 (Ergebnis `docs/wp/CHROME.md` §4):** Fundreihenfolge `App Paths\chrome.exe`
  HKCU → HKLM (64/32 Bit), dann `%ProgramFiles%`, `%ProgramFiles(x86)%`, `%LOCALAPPDATA%`
  (`…\Google\Chrome\Application\chrome.exe`; nur absolute, existierende `.exe`, nie PATH/cwd;
  `lib/chrome.ts`). Schalter: `--user-data-dir=<home>\chrome`, `--no-first-run`,
  `--no-default-browser-check`, `--disable-sync`, `--allow-browser-signin=false`,
  `--autoplay-policy=no-user-gesture-required`, `--app=<url>` (`launcher/chromeWindow.ts`). Gemessen
  (Chrome 156, headless, Temp-Profile): ein frisches Profil meldet sich auch ohne Schalter nicht
  implizit an; mit `--allow-browser-signin=false` gilt `signin.allowed=false`, „Account Consistency:
  None“; die vorab geschriebene Benachrichtigungs-Freigabe wirkt. Damit entfallen aus ADR-060 die
  `ms*`-Features und der Hinweis `edgeProfileSignedIn` ersatzlos. `pnpm preflight` liest die
  Chrome-Version aus der Versionsressource (ohne Start) und warnt bei Richtlinien, die das App-Fenster
  stören: erzwungene Anmeldung, `UserDataDir`, Gast-/Inkognito-Zwang, erzwungene Profilauswahl,
  blockierte Benachrichtigungen, `AutoplayAllowed=0`, `URLBlocklist` mit `127.0.0.1`. Live-Prüfung
  (Benachrichtigung + Klick, Autostart, `parallax:`) durch den Nutzer: Checkliste `CHROME.md` §4.6.

## ADR-140 – Phase-3-Contracts: Protokoll v3, Datei-Befehle als eintragsgebundene Host-Befehle
- **Datum/WP:** 11.11.2026, WP-50 (Phase-3-Design, Contracts v3); angenommen (11.11.2026)
- **Kontext:** Viewer, Dateien-Panel, @-Picker und „Öffnen in …“ brauchen Metadaten, Inhalte und
  Programmstarts – auch für archivierte, ruhende oder extern geöffnete Einträge (Lesen ist dort
  harmlos). Die Lebenszyklus-Sperre der Engine (architecture §5.2) würde sie blockieren. Neue
  Fehlercodes in der geschlossenen Union machen v2-Clients blind (R0-16).
- **Entscheidung:** `file.stat`, `file.statMany`, `file.open`, `files.session`, `files.project` und
  `editor.detect` stehen in `HOST_COMMAND_NAMES`; alle außer `editor.detect` tragen eine `entryId`,
  die der Datei-Dienst selbst prüft (`ENTRY_NOT_FOUND`). Die Engine routet sie an
  `FileService.commands` (neuer Port `src/server/files/ports.ts`, Muster ADR-101). Inhalte kommen per
  `GET /api/file` (ADR-100: HTTP nur für Binärdaten). `session.stopTask`, `plan.list` und `plan.read`
  sind normale Eintragsbefehle der Engine. `PROTOCOL_VERSION` 3 (zehn neue Fehlercodes, neun
  Befehle); neu `SESSION_FILES_SCHEMA_VERSION` 1, alle übrigen Schemas unverändert (neue Felder mit
  Default).
- **Begründung:** Kein neuer Weg durch den Hub; der Datei-Dienst ist ein eigenes Paket (WP-53) ohne
  Engine-Dateien.
- **Folgen:** Offene Fenster laden nach dem Update einmal neu. `memorySource`/`fake-host` antworten
  bis zur Umsetzung `NOT_IMPLEMENTED`.

## ADR-141 – Dateizugriff: Wurzeln und Session-Dateien, Prüfkette vor jedem fs-Zugriff
- **Datum/WP:** 11.11.2026, WP-50; angenommen (11.11.2026, Nutzerentscheidung F1 = A)
- **Kontext:** Assistant-Text kann beliebige Pfade nennen – UNC (`\\host\share` → NTLM-Hash, C.10),
  Gerätepfade, getrennte Netzlaufwerke, fremde Profile. Zugleich soll alles klickbar sein, was Claude
  in dieser Session bearbeitet hat, auch die Plan-Datei im `configDir` (`<HOME>\.claude\plans\…`,
  plan-mode#40) und Task-Ausgaben unter `%TEMP%\claude\…` (subagent#30).
- **Entscheidung:** Ein Pfad ist für `file.*`, `GET /api/file` und „Öffnen in …“ nur erlaubt, wenn er
  (a) unter einer **Wurzel** liegt – `cwd`, `additionalDirectories` des Profils (`--add-dir`),
  Anhangordner des Eintrags – oder (b) im **Datei-Index** des Eintrags steht (ADR-145: ein Tool-Call
  dieser Session hat ihn gelesen/geschrieben, Plan-Datei, Task-Ausgabe). Prüfkette: Stringfilter
  `windowsPathIssue` → Vorprüfung der Richtlinie am String (noch **kein** fs-Zugriff) →
  `lstat`/`readlink` je Segment unterhalb der Wurzel (Link auf UNC/Device → `PATH_REJECTED`) →
  `realpath` → Stringfilter und Richtlinie auf dem Ziel. Wurzeln werden beim ersten Gebrauch je
  Eintrag selbst per `realpath` normalisiert (Cache bis zur Profiländerung). Jeder fs-Aufruf hat 3 s
  Timeout (getrennte Netzlaufwerke). Zugeordnete Laufwerksbuchstaben gelten als lokale Pfade (wie
  ADR-119). `resolveAllowedPath` (`lib/paths.ts`) wird die eine Implementierung (WP-53 ergänzt Index
  und Timeout).
- **Begründung:** Der Viewer zeigt nie mehr, als Claude in dieser Session lesen durfte oder gelesen
  hat; der lokale Server wird kein beliebiger Dateileser (ein gestohlenes Cookie öffnete sonst das
  ganze Profil). Verworfen: (B) jede im Text genannte Datei (Risiko Netzlaufwerke/fremde Profile),
  (C) nur der Projektordner (Plan-Dateien wären nicht klickbar).
- **Folgen:** Eine Datei außerhalb der Wurzeln, die Claude nur per Bash angefasst hat, bleibt Text
  (Tooltip „nicht freigegeben“).

## ADR-142 – Datei-Inhalte: `GET /api/file`, Grenzen, Typ per Magic-Bytes, CSP je Typ
- **Datum/WP:** 11.11.2026, WP-50; angenommen (11.11.2026, F2: Viewer nur lesend)
- **Entscheidung:** `GET`/`HEAD /api/file?entryId&path` (Prüfung wie ADR-141) liefert
  Text ≤ 2 MiB (Kodierung: BOM, sonst gültiges UTF-8, sonst windows-1252; Antwort immer
  `text/plain; charset=utf-8`, auch für Markdown, HTML und SVG-Quelltext; größere Dateien am
  Zeilenende gekürzt, `truncated`), Bilder (png, jpeg, gif, webp, bmp, ico per Magic-Bytes; svg per
  Endung als `image/svg+xml`) und PDFs (`%PDF-`) als Stream ≤ 50 MB. Header: `Cache-Control: no-store`,
  `nosniff`, `Cross-Origin-Resource-Policy: same-origin`, `Content-Disposition: inline`. CSP: alles wie
  Blobs (`sandbox; default-src 'none'`, `X-Frame-Options: DENY`) – außer PDFs: `FILE_PDF_CSP`
  (`default-src 'none'; object-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action
  'none'`, ohne `sandbox`, weil Chromes PDF-Viewer in Sandbox-Dokumenten nicht startet) und
  `X-Frame-Options: SAMEORIGIN`, damit das Seitenpanel es per `<iframe>` zeigt. PDF-Blobs (Anhänge)
  bekommen dieselbe Variante. Guard-Klasse `file`: Cookie, `Sec-Fetch-Site` **Pflicht** `same-origin`,
  `Origin` falls vorhanden erlaubt. Der Viewer liest nur; bearbeitet wird im Editor (ADR-144).
- **Begründung:** PDF und Bilder ohne neue Bibliothek (pdf.js wäre groß; ADR-136 erlaubt
  Chrome-Funktionen); Dateipfade sind anders als Blob-Hashes erratbar, `same-site` ließe andere
  Dienste auf 127.0.0.1 herein (gleiches Cookie, andere Ports). Ein schreibender Viewer wäre ein
  zweiter Schreiber neben Claude.
- **Folgen:** SVG wird nur per `<img>` angezeigt (keine Skripte). Chrome-Richtlinie
  `AlwaysOpenPdfExternally` → Download statt Anzeige; Rückfall-Knöpfe (L10). Gekürzter Text: Hinweis
  „gekürzt – im Editor öffnen“.

## ADR-143 – Live-Aktualisierung ohne `fs.watch`
- **Datum/WP:** 11.11.2026, WP-50; angenommen (11.11.2026)
- **Kontext:** `fs.watch` unter Windows hält Ordner-Handles offen (Umbenennen/Löschen durch Claude oder
  den Editor scheitert dann mit `EBUSY`/`EPERM`), ist auf Netzlaufwerken unzuverlässig und rekursiv
  teuer; für Git wurde schon darauf verzichtet (C.14, ADR-113).
- **Entscheidung:** Der Viewer fragt alle 2 s `file.stat`, solange sein Tab sichtbar und
  `document.visibilityState === 'visible'` ist, und lädt bei geänderter `mtimeMs`/`bytes` nach
  (Scrollposition bleibt). Zusätzlich lädt er sofort nach jedem fertigen `tool_call`
  (`Write`/`Edit`/`MultiEdit`/`NotebookEdit`) auf dieselbe Datei (`windowsPathsEqual`). Die
  Plan-Ansicht zeigt den gestreamten Write-Input schon während des Schreibens (ADR-148).
- **Folgen:** Höchstens 0,5 `stat`/s je sichtbarem Viewer; Fremdänderungen erscheinen ≤ 2 s später.

## ADR-144 – Externe Programme: Editor-Presets, Explorer, Standardprogramm; GUI-Start
- **Datum/WP:** 11.11.2026, WP-50; angenommen (11.11.2026, F3 wie vorgeschlagen; Ausnahme von der
  Windows-Regel vom Nutzer freigegeben)
- **Kontext:** WP-30 F1 (Editor-Einstellung in Phase 3, Default Notepad++). CLAUDE.md verlangt für jeden
  Spawn `windowsHide: true`; libuv setzt damit `SW_HIDE` im `STARTUPINFO`, und ein GUI-Programm, das
  beim ersten `ShowWindow` den Startwert übernimmt, bleibt unsichtbar. `cmd /c start` ist verboten,
  `explorer.exe` liegt in `%SystemRoot%` (nicht System32).
- **Entscheidung:** `settings.editor` = `notepadpp` (Default) | `vscode` | `custom` (eigene `.exe` +
  Argumentvorlage mit `{file}`, `{line}`, `{col}`) | `system` (Standardprogramm). Auflösung: Override-Pfad
  → App Paths (HKCU, dann HKLM) bzw. Uninstall-`InstallLocation` → Standardpfade (`%ProgramFiles%`,
  `%ProgramFiles(x86)%`, `%LOCALAPPDATA%\Programs`). Start nur über den neuen Helfer `spawnGui`
  (`lib/process.ts`): absolute `.exe`, Basisname ∉ `EDITOR_BLOCKED_EXECUTABLES`, PE-Subsystem
  „Windows GUI“ (2) geprüft (Konsolenprogramm → `OPEN_FAILED{reason:'not_gui'}`), `shell: false`,
  Argument-Array, `windowsHide: false`, `detached: true`, `stdio: 'ignore'`, `unref()`, Arbeitsordner =
  Ordner der Datei, Umgebung ohne `PARALLAX*` und ohne Claude-Session-Variablen (vorhandenen Filter
  aus `claude/env.ts` nutzen). Explorer: `%SystemRoot%\explorer.exe /select,"<p>"`
  (`windowsVerbatimArguments`; `"` kann im Pfad nicht vorkommen) bzw. `explorer.exe "<ordner>"`; Exit-Code
  wird ignoriert (Explorer meldet 1 auch bei Erfolg). Standardprogramm: `explorer.exe "<datei>"` nur für
  `DEFAULT_PROGRAM_EXTENSIONS` (angefragter **und** aufgelöster Name). Nur Pfade, die ADR-141 erlaubt;
  nur auf dem lokalen Host.
- **Begründung:** Einzige Ausnahme von `windowsHide: true`, eng gefasst (nur `spawnGui`, nur
  GUI-Subsystem, nur nach Nutzerklick); `explorer.exe <datei>` ersetzt `ShellExecute` ohne Shell und
  ohne PowerShell; die Endungsliste verhindert, dass ein Klick Skripte oder Programme ausführt.
- **Folgen:** Die Windows-Regel in CLAUDE.md nennt die Ausnahme (WP-50 Teil 2). Mit FakeBackend (Dev,
  E2E, Verifier) startet der Server nie Programme, sondern protokolliert nur (aufzeichnender
  Fake-Spawn, WP-53/60). AppLocker kann eigene `.exe` sperren → `OPEN_FAILED`. L11/L12 prüft der
  Nutzer per Checkliste (keine Desktop-Bedienung durch Agenten, Nutzer-Regel 18.10.2026).

## ADR-145 – Datei-Index je Eintrag (`files.json`)
- **Datum/WP:** 11.11.2026, WP-50; angenommen (11.11.2026)
- **Entscheidung:** Der Datei-Dienst liest jede Op, bevor der Hub sie veröffentlicht
  (`FileService.observeOps`, Abgriff in der Komposition, WP-60). Erfasst werden `item.upsert` von
  `tool_call`s mit Status `done` – `Read` → `read`, `Write` → `written`, `Edit`/`MultiEdit`/
  `NotebookEdit` → `edited` (Felder `file_path` bzw. `notebook_path`), `ExitPlanMode`-Input
  `planFilePath` → `plan` – sowie `task.outputFile` → `output`; auch Unteragenten (Items mit
  `parentToolUseId`). Nur absolute Pfade, die den Stringfilter bestehen; `Grep`/`Glob`/`Bash` bewusst
  nicht. Ablage `entries/<id>/files.json` (`sessionFilesFileSchema`, atomar, 2 s entprellt, `flush`
  beim Beenden), höchstens 1000 Einträge (älteste `lastAt` fliegen). `files.session` ergänzt die
  Dateien im Anhangordner als `attached` (ein `readdir`, zwei Ebenen). Fehlt `files.json`, baut der
  erste Zugriff den Index einmal aus den Transkript-Logs aller Unterhaltungen (`backfilled: true`).
- **Begründung:** Ein Index an einer Stelle statt Client-Suche über das Transkript (Pagination,
  mehrere Fenster); er ist zugleich die Zugriffsliste von ADR-141.
- **Folgen:** Was Claude per Bash schreibt, fehlt (dokumentiert). Neuer Contract
  `SESSION_FILES_SCHEMA_VERSION` 1.

## ADR-146 – Anhänge: PDF als `document`, andere Dateien im Eintragsordner, Pastes als `inline_pastes`
- **Datum/WP:** 11.11.2026, WP-50; angenommen (11.11.2026). Ergänzt ADR-103.
- **Kontext:** C.11 sieht einen Eintragsordner als `additionalDirectory` vor; ADR-103 bindet Uploads
  nicht an Einträge. PDFs kann Claude direkt als Dokument lesen; das Backend kann `document`-Blöcke
  schon senden. Große Text-Pastes fluten das Eingabefeld; das SDK kennt `inline_pastes`
  (sdk.d.ts:6775).
- **Entscheidung:** Upload wie ADR-103 (roh, Typ per Magic-Bytes): Bild wie bisher, `%PDF-` →
  `application/pdf` (≤ 10 MB), sonst `application/octet-stream` (≤ 10 MB, `name` Pflicht). Beim Senden
  (Engine): Bild → `image`-Block; PDF → `document`-Block (base64, Titel = Name); andere Datei →
  `AttachmentFileStore.materialize` kopiert nach `<home>\entries\<id>\attachments\<blob16>\<name>`
  (Name bereinigt, idempotent), und an den **gesendeten** Text wird ein fester englischer Block
  `Attached files:` mit den absoluten Pfaden gehängt; das `user_message`-Item zeigt den getippten Text
  plus Chips. Der Ordner ist bei jedem Start `additionalDirectory` (C.11, L9). Pastes: der Composer
  zeigt eingefügte Texte ab 2 000 Zeichen oder 30 Zeilen als Chip; gesendet steht der Text an seiner
  Stelle im Prompt, `pastes` listet ihn (Server prüft „kommt vor“) → `inline_pastes`.
  **Aufräumen:** Die Kopien gehören zum Eintrag und gehen mit ihm (endgültiges Löschen = Backlog);
  Blobs bleiben inhaltsadressiert (Blob-Aufräumen = Backlog). Gleicher Inhalt unter anderem Namen
  behält den ersten Namen (Blob-Meta „erste gewinnt“).
- **Begründung:** Kein Multipart, keine Eintragsbindung beim Upload (Anhänge schon im Dialog „Neue
  Session“); Pfade statt Inhalt halten den Prompt klein, Claude liest mit eigenen Werkzeugen.
- **Folgen:** Der CLI-Verlauf (Konsole, Import) zeigt den Pfadblock als Text. Ordner-Drops werden
  abgelehnt (Hinweis: per `@` einfügen). Live L6, L7, L9.

## ADR-147 – „Mit frischem Kontext umsetzen“: neue CLI-Session im selben Eintrag
- **Datum/WP:** 11.11.2026, WP-50; angenommen (11.11.2026). Ersetzt C.4 (`/clear`-Emulation).
- **Kontext:** Das SDK hat keine Freigabe-Option „Kontext leeren“ (`PermissionResult`, sdk.d.ts:2622);
  `showClearContextOnPlanAccept` betrifft nur den CLI-Dialog; `conversation_reset.trigger`
  `fresh_session` (:5460) ist nur eine Meldung. C.4 sah eine `/clear`-Emulation vor (zwei Turns,
  Warten auf den Reset, abhängig vom Slash-Dispatch).
- **Entscheidung (WP-51):** Prüfung (architecture §5.2) → offene `canUseTool`-Anfrage mit `deny`
  beantworten (fester Text „The user chose to implement the plan in a fresh session.“,
  `interrupt: true`) → Laufzeit schließen, die Unterhaltung endet mit `fresh_session` → neue
  Unterhaltung **ohne Resume** mit `permissionMode` = Wahl (Bypass nur mit Profilfreigabe), gleichem
  Profil, Modell und Effort → erster Prompt: fester englischer Rahmen („Implement the following
  approved plan. Plan file: <pfad>“) plus Plan-Text bzw. `editedPlan`, **ohne** `client_composed`
  (sonst fehlen CLAUDE.md, Regeln und Skills im ersten Turn, sdk.d.ts:6749). Outcome
  `plan_approved{…, freshContext: true}`, Op `conversation.reset{trigger:'fresh_session',
  hasEarlier:true}`. Ist die Entscheidung abgelaufen (Prozess weg), entfällt das `deny`. Startfehler:
  Fehler im Transkript, die alte Unterhaltung bleibt über „Frühere Unterhaltungen“ erreichbar
  (ADR-107).
- **Begründung:** Deterministisch und aus vorhandenen Bausteinen (Start, Unterhaltungswechsel); Plan
  bleibt als Datei und Version erhalten.
- **Folgen:** Die UI hebt die Option ab 60 % Context hervor (WP-56). Live L2.

## ADR-148 – Plan-Versionen und Plan-Datei live
- **Datum/WP:** 11.11.2026, WP-50; angenommen (11.11.2026)
- **Entscheidung:** `plan.list` (Records mit `planVersion` aus `decisions.json`) und `plan.read`
  (`plans/v<N>.md`); `latestPlanVersion` im Detail (Engine). `planFile` (Engine): der letzte fertige
  `Write`/`Edit` auf (a) den `planFilePath` der jüngsten Plan-Entscheidung oder (b) – solange
  `permissionMode === 'plan'` – eine `.md`-Datei (der Plan-Modus erlaubt ohne Rückfrage nur die
  Plan-Datei, plan-mode#40). Live-Vorschau (WP-56): solange der passende `Write` läuft, liest das
  Plan-Panel `content` tolerant aus dem gestreamten `inputPartial` (Teil-JSON) und rendert Markdown;
  danach lädt es die Datei per `GET /api/file`. Diff v(n−1) ↔ v(n) über `plan.read` und
  `web/lib/diff.ts`.
- **Folgen:** Der Plan-Tab bleibt nach der Freigabe nutzbar; „Plan“ in der Kopfzeile erscheint, sobald
  `latestPlanVersion` oder `planFile` gesetzt ist. Live L1.

## ADR-149 – Hintergrund-Tasks: Stop je Task, Task-Panel, Aufgabenleiste
- **Datum/WP:** 11.11.2026, WP-50; angenommen (11.11.2026, F4 ja, F5 beide an)
- **Entscheidung:** `perTaskStopAffordance: true` (WP-52): Stop im Composer (Interrupt) beendet nur
  den Turn, laufende Hintergrund-Agents und -Workflows laufen weiter (sdk.d.ts:1872–1890).
  `session.stopTask` → `AgentSession.stopTask`, Wirkung als `task_notification` `stopped`. Task-Panel
  (Feature `tasks`): `detail.backgroundTasks` plus laufende `tool_call.task` mit Laufzeit, Tokens,
  Zusammenfassung (`agentProgressSummaries: true`), Ausgabe-Datei (`FileLink`), Stop je Zeile und
  „Alle stoppen“ (nacheinander). Aufgabenleiste: `detail.todos` aus dem letzten `TodoWrite` bzw. der
  `TaskCreate`/`TaskUpdate`-Folge (Engine), angepinnt über dem Composer, einklappbar;
  `todoFeatureEnabled: true` als Flag-Setting (L5). Beide Flags sind standardmäßig an, ohne eigene
  Einstellung. „Ohne Arbeit“ zählt laufende Hintergrund-Tasks weiter als Arbeit (Archiv, Schlaf,
  frischer Kontext gesperrt).
- **Begründung:** Verhalten wie das Terminal mit Task-Liste; der Mehrverbrauch der Zusammenfassungen
  (ein kurzer Zusatzaufruf etwa alle 30 s je laufendem Subagent) ist gering.
- **Folgen:** Stop für Hintergrund-Bash nur, wenn L4 bestätigt; sonst nur für Agents. Scheitert L3,
  gilt das bisherige Verhalten (Stop beendet alles). Eine Einstellung für die Flags folgt nur, wenn
  die Abo-Nutzung spürbar steigt (WP-61 beobachtet).

## ADR-150 – Seitenpanel-Host, Phase-3-Gerüst und Ownership
- **Datum/WP:** 11.11.2026, WP-50; angenommen (11.11.2026). Ergänzt ADR-126.
- **Entscheidung:** Die Shell besitzt einen Panel-Host (`shell/side-panel/`) mit den Tabs Plan · Datei ·
  Dateien · Aufgaben, Splitter (Breite je Fenster in `localStorage`, 320 px … 70 %), Esc schließt;
  Inhalte kommen über Slots: `PlanPanel` (decisions), `FilePanel`/`FilesPanel` (files), `TasksPanel`
  (tasks). `FileLink` ist ein Slot (files), den Transkript, Plan-Karte und Task-Panel rendern;
  `TaskStrip` (tasks) rendert die Shell über dem Composer. Querverbindungen über die Anfragen
  `openFile`, `sidePanel`, `attachFiles`. Unter 1100 px Fensterbreite liegt das Panel als Überlagerung
  über dem Transkript (V3-14). Teil 2 legt Slots, Anfragen, i18n-Namensräume, ESLint-Gruppen und den
  Stub-Host an; danach bearbeitet jedes Paket nur eigene Dateien (CLAUDE.md, WP-50 §6).
- **Begründung:** ADR-126 (Features importieren einander nie); Panels ohne Kopplung an Entscheidungen.

## ADR-151 – @-Datei-Picker
- **Datum/WP:** 11.11.2026, WP-50; angenommen (11.11.2026)
- **Entscheidung:** `@` am Wortanfang öffnet im Composer eine Liste (Muster Slash-Menü:
  `ui/command-list`, Tastatur, `aria-activedescendant`). Quelle `files.project` (je Öffnen, Server-Cache
  30 s): `git -c core.fsmonitor=false -c core.quotepath=off ls-files -z --cached --others
  --exclude-standard` (fsmonitor aus: ein Repo kann darüber Programme starten), sonst begrenzter Walk
  (keine Links/Junctions, Ignore-Liste `node_modules`, `.git`, `dist`, `build`, `.venv`, `target` …,
  Tiefe ≤ 12, 3 s, ≤ 20 000 Pfade). Gefiltert wird im Client (`lib/fuzzy.ts`); die Auswahl fügt
  `@<relativer Pfad>` ein (mit Leerzeichen `@"<pfad>"`). Die CLI erweitert `@pfad` wie im Terminal (L8).
- **Folgen:** Ordner erscheinen nicht (nur Dateien); große Repos werden gekürzt (`truncated`, Hinweis
  „weiter tippen“).

## ADR-152 – Task-Meldungen nur mit Herkunft der CLI
- **Datum/WP:** 12.11.2026, FIX-R5 (Befund R5-01); angenommen (12.11.2026, Koordinator)
- **Entscheidung:** Der Normalizer wertet eine Nutzernachricht nur dann als Task-Meldung
  (`task_notification`, `outputFile`, Überschreiben des Tool-Calls zu `<tool-use-id>`), wenn sie von
  der CLI stammt: `origin.kind === 'task-notification'` und Hauptagent (`parentToolUseId === null`) –
  live (`u.origin`) wie im Verlauf (`HistoryMessage.origin`). Text in derselben Form ohne diese
  Herkunft bleibt ein normaler Prompt bzw. wird bei Subagenten verworfen; ältere Transkripte ohne
  `origin` zeigen die Meldung höchstens an, übernehmen aber kein `outputFile`. Tiefenverteidigung im
  Datei-Index: `output`-Einträge entstehen nur aus Task-Daten der CLI (Systemevents bzw. so geprüfte
  Meldungen), nie aus freiem Text.
- **Begründung:** Die Zugriffsliste (ADR-141/145) darf nur aus fertigen Tool-Calls und Daten der CLI
  wachsen. Die reine Textform kann der Nutzer (Einfügen eines Transkript-Ausschnitts) oder Claude
  selbst (Agent-`prompt` im mitgeladenen Verlauf der Subagenten) erzeugen; R5 hat damit eine Datei
  außerhalb aller Wurzeln lesbar gemacht.
- **Folgen:** Normalizer- und Index-Tests mit der R5-Probe P1 als Negativfall; WP-61 bestätigt live,
  dass CLI 2.1.322 echte Meldungen mit `origin.kind: 'task-notification'` liefert.

## ADR-153 – Deutsche Wörterbücher als Lazy-Chunk
- **Datum/WP:** 12.11.2026, FIX-R5 (Befund R5W-01, Bundle-Budget WP-50/WP-60); angenommen
  (12.11.2026, Koordinator)
- **Entscheidung:** Statisch im Start-Chunk bleiben nur die englischen Wörterbücher (Standard und
  Rückfall). Alle `de`-Wörterbücher (Kern, Fehler, Feature- und Shell-Namensräume) lädt
  `src/web/i18n` per `import()` als einen Chunk; `setLanguage('de')` schaltet erst um, wenn er
  geladen ist (bis dahin Englisch – wie heute bis zum Eintreffen der Einstellungen, Start ist immer
  Englisch). Optional wird der Chunk beim Start vorgeladen, wenn die zuletzt genutzte Sprache Deutsch
  war (`localStorage`, `try/catch`). Schlägt das Laden fehl, bleibt Englisch und die Shell meldet es
  einmal. Das Budget wird künftig als Summe aller Start-Chunks (gzip, inkl. modulepreload) gemessen.
- **Begründung:** Die `de`-Wörterbücher sind mit ≈ 62 kB raw der größte lazy-fähige Block im Start-Chunk
  (R5-web); allein bringen sie `index` etwa auf den Stand vor Phase 3. Englisch ist Standard.
- **Folgen:** `i18n.test.tsx` („registers the feature namespaces statically“) prüft die Registrierung
  beider Sprachen neu; der Schlüssel-Abgleich en/de bleibt statisch im Test.

## ADR-154 – Test- und Build-Läufe bremsen nie den Rechner
- **Datum/WP:** 12.11.2026, Koordinator (Nutzerregel nach der Fix-Runde FIX-R5); angenommen
  (12.11.2026, Koordinator auf Vorgabe des Nutzers: „Das darf auf gar keinen Fall passieren“)
- **Anlass:** Während der Fix-Runde fror der ganze Rechner des Nutzers mehrfach für 10–15 s ein und
  lief nach dem Abbruch der Arbeit sofort wieder. Gleichzeitig liefen mehrere Agenten mit eigenem
  `pnpm check`, künstliche Lastläufe (`docs/wp/FLAKES.md`: drei `vitest run` gleichzeitig, dazu ein
  CPU-Last-Skript) und zuletzt ein E2E-Lauf „unter Last“ (Playwright mit drei Chrome neben einem
  vollen `vitest run`). Vitest startete je Lauf bis zu 18 Worker (19 logische CPUs, Standard „alle bis
  auf eine“), alles mit normaler Priorität.
- **Entscheidung:**
  1. Vitest, Playwright und `pnpm build` setzen ihren Prozess beim Laden der Konfiguration auf
     „niedriger als normal“ (`lowerProcessPriority` aus `repo.config.ts`, nur absenken). Unter Windows
     erben alle danach gestarteten Kindprozesse diese Prioritätsklasse (Worker, Testserver, Chrome,
     Vite/esbuild). Der Build des Launchers (produktive Instanz) bleibt unverändert.
  2. Vitest nutzt höchstens die Hälfte der logischen CPUs (`TEST_MAX_WORKERS = '50%'`).
  3. Keine künstliche Last mehr: keine gleichzeitigen Testläufe, keine CPU-Last-Skripte, kein
     „E2E unter Last“. Flake-Suche nur durch wiederholte Läufe nacheinander.
  4. Höchstens ein schwerer Lauf (`pnpm check`/`test`/`build`/`e2e`/`install`, voller `vitest run`)
     gleichzeitig auf der Maschine. Parallele Agenten laufen nur, wenn sie keine schweren Läufe
     starten (nur gezielt `vitest run <eigene Pfade>`); volle Checks macht dann der Koordinator
     beim Merge, nacheinander.
- **Begründung:** Eine einzelne begrenzte Testsuite mit niedriger Priorität lässt dem Desktop Luft;
  die Abstürze entstanden erst durch die Summe gleichzeitiger Läufe. Die Lastrobustheit der Tests
  (großzügige Limits, Ereignisse statt Wanduhr) bleibt – sie schützt jetzt gegen die Arbeit des
  Nutzers am selben Rechner statt gegen künstliche Last.
- **Folgen:** `repo.config.test.ts` prüft, dass die Test-Worker die Priorität erben; CLAUDE.md
  „Ressourcen“; `docs/wp/FLAKES.md` (Lastprotokoll L1/L2 abgeschafft); Läufe dauern etwas länger.

## ADR-157 – Datei-Dienst: Upload-Typ nach Absicht, exakte Kürzungsanzeige, Inhalte mit genauer Länge, Backfill seitenweise
- **Datum/WP:** 12.11.2026, Fix-Runde CR3 Paket D; angenommen (12.11.2026, Koordinator beim Merge). Ergänzt ADR-134, ADR-142, ADR-145 und
  ADR-146.
- **Kontext:** Das `/code-review` Phase 3 fand vier Fehler (CR3-03, CR3-04, CR3-05, CR3-10):
  - ein octet-stream-Upload mit Bild-Bytes wurde zum unskalierten Bild mit Bild-Grenze;
  - `truncated` übersah die Kürzung von UTF-16- und windows-1252-Texten;
  - `Content-Length` kam aus einer veralteten `stat`-Größe;
  - der Index-Backfill hielt ganze Unterhaltungen im Speicher.
- **Entscheidung:**
  1. **Upload:**
     - Ein Bild entsteht nur aus einem als Bild deklarierten Upload; nur diesen hat der Client
       vorbereitet.
     - `application/octet-stream` ist immer eine Datei, auch mit Bild-Bytes: `fileAttachmentBytes`,
       `name` Pflicht, Anhangordner.
     - `%PDF-` bleibt bei `application/pdf` und octet-stream ein PDF (ADR-146).
  2. **`FileInfo.truncated`** sagt genau, was `GET /api/file` kürzt: die Quelle oder ihre UTF-8-Form ist
     größer als `fileTextBytes`.
     - Gelesen wird nur, wenn die Obergrenze aus Größe und Kodierung offen lässt, ob die Grenze
       überschritten wird.
     - Das Ergebnis merkt sich der Dienst je Dateiversion (Pfad, Größe, `mtime`; LRU 256).
     - `GET /api/file` braucht das Flag nicht.
  3. **Bilder und PDFs** liest `GET /api/file` über ein Handle ganz (≤ `fileBinaryBytes`) und sendet sie
     mit genauer Länge.
     - `Content-Length` weicht nie vom Körper ab.
     - Eine zwischendurch ersetzte Datei kommt vollständig.
     - Das Lesen läuft wie zuvor der Stream ohne 3-s-Wächter.
  4. **Der Index-Backfill** liest seitenweise rückwärts (neueste Unterhaltung und Seite zuerst) und hält
     höchstens eine Seite.
     - Gezählt wird nur ein Datensatz außerhalb der bekannten Zeitspanne einer Datei.
     - `ops` bleiben in der Reihenfolge des ersten Auftretens.
- **Begründung:**
  - Der Client kennt die Absicht: Datei oder vorbereitetes Bild.
  - Die Anzeige „gekürzt“ muss zum gesendeten Text passen. Die Kosten bleiben beim Pollen gering, weil
    nur eine geänderte Dateiversion gelesen wird – und dann lädt der Viewer den Inhalt ohnehin.
  - Eine Länge, die nicht aus den gesendeten Bytes stammt, kann nie garantiert stimmen.
  - Seiten statt ganzer Unterhaltungen begrenzen die Speicherspitze nach einem Upgrade.
- **Folgen:**
  - Bild-Bytes ohne Browser-Typ liest Claude per `Read` aus dem Anhangordner statt als Bild-Block.
  - Je gleichzeitiger Bild/PDF-Antwort bis 50 MB Speicher.
  - `HEAD /api/file` liest die Datei ganz; die UI nutzt `HEAD` nicht, und der Port kennt die Methode
    nicht.
  - Verworfen wurden „Länge vom Handle + Stream“ und „ohne feste Länge“ (siehe
    `docs/wp/CODE-REVIEW-3-D.md`).

## ADR-158 – Ein Task-Modell für Panel und Kopfzeile
- **Datum/WP:** 12.11.2026, Fix-Runde CR3 Paket W (CR3-02, CR3-07, WP61-06); angenommen (12.11.2026, Koordinator beim Merge)
- **Entscheidung:** Das Zeilenmodell der Tasks (`buildTaskRows`, `TaskRow`, `runningTaskCount`,
  `countRunningTasks`, `selectTaskSources`) liegt in `src/web/lib/task-rows.ts`. Task-Panel und der Zähler
  des Knopfs „Aufgaben“ in der Kopfzeile zählen laufende Tasks nur über diese Funktion. Laufend (und damit
  stoppbar) ist nur, was `session.stopTask` des Servers annimmt: ein nicht-ambienter Eintrag der
  Hintergrundliste oder ein Tool-Call im Status `running`/`background` (`pending` nicht). Ambient-Tasks
  und Vordergrund-Shells von Subagenten (`local_bash`, `isBackgrounded: false`, `parentToolUseId` gesetzt)
  sind keine eigenen Zeilen, solange keine Quelle sie als Hintergrund meldet.
- **Begründung:** Die Shell importiert keine Features (ADR-126); zwei Zählungen liefen auseinander
  (Kopfzeile 1, Panel 2 – WP-61). Ein Stop-Knopf, den der Server mit `TASK_NOT_FOUND` beantwortet, ist
  wirkungslos (CR3-07).
- **Folgen:** Das Modul liegt im Start-Chunk (Budget prüfen). Die Kopfzeile zählt auch laufende
  Tool-Call-Tasks ohne Listeneintrag. Die Agent-Karte im Transkript nutzt dieselbe Regel
  (`isToolCallTaskLive`).

## ADR-159 – Composer ohne Turn bei reinen Hintergrund-Tasks
- **Datum/WP:** 12.11.2026, Fix-Runde CR3 Paket W (B18, Entscheidung des Koordinators nach WP-61 §2.3); angenommen (12.11.2026, Koordinator beim Merge)
- **Entscheidung:** Arbeitet die CLI (`runState: 'working'`) nur für Hintergrund-Tasks
  (`backgroundTasks > 0`, nichts eingereiht, kein Kompaktieren/Retry) und ist der letzte Austausch des
  Haupt-Agents im Transkript ein `turn_result` (Prompts, Antworten, Tool-Calls und `task_notification`
  zählen als Austausch; Subagent-Items nicht), zeigt der Composer den Ruhe-Modus: normales „Senden“
  (`priority: 'next'`), kein Stop, kein „Jetzt senden“, Esc stoppt nicht. Gestoppt wird im Task-Panel.
  Im Zweifel gilt der Einreihen-Modus wie bisher. Abgeleitet nur aus vorhandenen Contracts
  (`StatusFacts`, `TranscriptItem`, `detail.queue`) in `features/composer/lib/turn.ts`.
- **Begründung:** Ohne Turn beantwortet die CLI „Einreihen“ und „Jetzt senden“ gleich und sofort; ein
  Interrupt bewirkt nichts (WP-61 §2.3). Die Reihenfolge der Items ist eindeutig, Zeitstempel sind es
  nicht (eingereihte Prompts tragen ihre Sendezeit).
- **Folgen:** Lücke bei einem von der CLI selbst gestarteten Turn ohne neues Item bis zur ersten Ausgabe.
  Optionale spätere Contract-Erweiterung: Fakt „Turn läuft“ (z. B. `StatusFacts.turnActive` mit Default
  `false`, gesetzt vom Engine-Zustand zwischen Prompt-Start und `result`).

## ADR-155 – Frischer Kontext: Annahme vor Wirkung, `@` neutralisiert, Planungs-Turn mit Kosten
- **Datum/WP:** 12.11.2026, Code-Review Phase 3, Fix-Paket S (CR3-08, CR3-09, WP61-01, WP61-03); angenommen (12.11.2026, Koordinator beim Merge). Ergänzt
  ADR-147, ADR-148 und ADR-131 (Texte bleiben).
- **Kontext:** „Mit frischem Kontext umsetzen“ brach einen geplanten Auto-Retry schon vor den Prüfungen im
  Lock ab (CR3-08). Die CLI expandiert `@pfad` in jedem Prompt, auch ohne `client_composed`; ein Plantext mit
  `@README.md` erzeugte im ersten Prompt des frischen Kontexts ein Datei-Attachment samt Read (B19). Der
  Prozess wurde direkt nach `deny + interrupt` geschlossen, das `result` des Planungs-Turns kam nie an –
  Kosten und Usage der Planung fehlten (B2/B3, ≈ 0,12 USD). `plan.list` las für `stored` jede Planversion
  voll (CR3-09).
- **Entscheidung:** (1) `cancelRetry` erst im Lock nach Gate, Broker-Prüfung und „ohne Arbeit“. (2) Plantext,
  den Parallax an die CLI schickt (erster Prompt des frischen Kontexts, A.10-Freigabe mit Plan im Text),
  bekommt vor jedes `@`, das die CLI expandieren würde (Textanfang, nach Whitespace oder nach 。、？！), ein
  U+200B (`neutralizeAtMentions`, `sessions/summary.ts`); Plan-Datei und `plans/v<N>.md` bleiben im
  Original. (3) Nach `deny + interrupt` wartet die Engine höchstens `freshContextResultMs` (Default 3000) auf
  das `result` des abgewiesenen Turns, dann schließt sie den Prozess. (4) `plan.list` kennt gespeicherte und
  gelesene Versionen je Serverlauf (`withPlanIndex`) und liest jede höchstens einmal.
- **Folgen:** Die alte Unterhaltung trägt die Kosten der Planung, sofern die CLI das `result` innerhalb der
  Frist liefert (live zu bestätigen). Der erste Prompt enthält unsichtbare U+200B vor geschützten `@`; wer
  ihn aus dem Transkript kopiert, kopiert sie mit. Die CLI-Regel für `@` wird bei jedem CLI-Upgrade geprüft
  (`docs/sdk-upgrade.md`). Umsetzung und Tests: `sessions/{freshContext,summary,runtime,planIndex,commands}.ts`,
  `sessions/lib/timers.ts`, `phase3.integration.test.ts` „CR3-08/CR3-09/WP61-01/WP61-03: …“,
  `summary.test.ts`, `planIndex.test.ts`.

## ADR-156 – Backend nach WP-61: kein `todoFeatureEnabled`, Task-Name nicht aus `task_progress`, Anmeldeablauf im Debug-Log
- **Datum/WP:** 12.11.2026, Code-Review Phase 3, Fix-Paket S (WP61-02, WP61-04, WP61-07); angenommen (12.11.2026, Koordinator beim Merge). Ersetzt in ADR-149
  den Satz „`todoFeatureEnabled: true` als Flag-Setting (L5)“; ergänzt WP-50 §11 (B15).
- **Kontext:** Mit CLI 2.1.322 bewirkt `todoFeatureEnabled` nichts – weder `TodoWrite` noch `TaskCreate` stehen
  in `init.tools` (auch nicht deferred), mit und ohne Settings-Datei (B7, B25). Mit Settings-Datei löste das
  Flag allein ein `applyFlagSettings` nach dem Start aus. `task_progress.description` ist die aktuelle
  Tätigkeit der CLI („Running …“), nicht der Task-Name, und überschrieb ihn bis nach dem Ende (WP61-07).
  `credential_expires_at` landete nirgends, B15 war nicht ablesbar (WP61-04).
- **Entscheidung:** (1) Parallax sendet `todoFeatureEnabled` nicht mehr; Flag-Settings nur noch
  `autoCompactWindow` (C.1) und `fastMode` (Phase 2), ohne Wert gar keine `settings`-Option bzw. kein
  `applyFlagSettings`. Die Aufgabenleiste bleibt und zeigt `TodoWrite`/`TaskCreate`, sobald die CLI sie
  anbietet. (2) Der Live-Normalizer übernimmt aus `task_progress` nur `summary`, Usage und
  `subagent_type`, nie `description`. (3) Das SdkBackend schreibt beim ersten `result` je Prozess eine
  `debug`-Zeile mit nur `credentialExpiresAt` (ISO-String oder `null`).
- **Folgen:** Beim nächsten CLI-Upgrade `init.tools` auf `TodoWrite`/`TaskCreate` prüfen und das Flag ggf.
  wieder aufnehmen (`docs/sdk-upgrade.md`). Die Tätigkeit aus `task_progress` wird nicht angezeigt (dafür
  bräuchte es ein Contract-Feld). Umsetzung und Tests: `backend/sdkOptions.ts`, `backend/sdkBackend.ts`,
  `sessions/normalizer/live.ts`, `backend/fake/{dsl,phase3}.ts` und die zugehörigen Tests „WP61-0x: …“.

## ADR-160 – `claude`-Updates: CLI-Profil im Repo, Kurz-Check, Hinweis „neuer als geprüft“
- **Datum/WP:** 12.11.2026, WP-62; angenommen (12.11.2026, Koordinator beim Merge).
- **Kontext:** `claude` erscheint oft mehrmals pro Woche und aktualisiert sich selbst (Nutzer: „Parallax muss
  immer aktuell gehalten werden“). Die Änderungen der CLI 2.1.322 (ADR-155/156) fielen erst in der großen
  Live-Abnahme WP-61 auf, nicht im Live-Smoke. Dauerfreigaben des Nutzers vom 12.11.2026 (`progress.md`).
- **Entscheidung:** Die zuletzt geprüfte CLI steht als Profil `src/server/claude/cli-profile.json` im Repo
  (Schema v1, zod, sortierte Listen, ohne MCP-Werkzeuge und Kontowerte) und kommt per JSON-Import ins
  Server-Bundle; der Server meldet `ClaudeInstallStatus.testedVersion`. Ist die installierte Version neuer,
  zeigt die UI einen Info-Hinweis (kein Fehler, blockiert nichts), `pnpm preflight` warnt. `pnpm cli-check`
  (Stufe 1): Vorprüfung ohne Kosten, isolierte Haiku-Probe über die echten Startpfade (`settingSources: []`,
  keine MCP-Server, Werkzeuge verweigert), Live-Smoke `e2e/live`, Vergleich, Bericht, Rückbau nur
  nachweislich eigener Daten; Budget 0,05 USD; Exit 0/1/2; nur `--accept` schreibt Profil und Protokoll
  (`docs/cli-updates.md`). Abweichungen: Werkzeuge, Init-/`initializationResult`-Schlüssel, Capabilities,
  Modelle, Kontext-Kategorien, `permissionMode`, Smoke-Fehler, `unknownCounts`, Drops; nur Notiz:
  Slash-Commands, Agents, Skills, Modell-ID, Versionen. Ablauf als Projekt-Skill `/claude-update`.
- **Folgen:** Ein neues Profil ändert die Build-ID → die produktive Instanz baut nach `git pull` neu, erst
  dann verschwindet der Hinweis. `pnpm e2e` leert `test-results/` samt Check-Bericht (`--last --accept`
  vorher). Stufe 2 (SDK-Upgrade, Neuaufzeichnung) bleibt `docs/sdk-upgrade.md`. Umsetzung:
  `src/server/claude/cliProfile.ts`, `scripts/cli-check/**`, `.claude/skills/claude-update/SKILL.md`.

## ADR-161 – `session.remove` vergisst nur
- **Datum/WP:** 12.11.2026, WP-63; angenommen (12.11.2026, Koordinator beim Merge).
- **Kontext:** Nutzer-Feedback 1: Sessions endgültig aus Parallax entfernen, das Archiv aufräumen.
- **Entscheidung:** Entfernen löscht keine Datei (claude-Transkript, `entries/<id>/`, Blobs bleiben), beendet einen
  laufenden Prozess wie `session.close` (offene Entscheidungen `cancelled/process_exit`) und ist auch für archivierte
  und externe Einträge erlaubt; danach `ENTRY_NOT_FOUND` für jeden Befehl (auch im Lock wartende) und kein Start
  mehr. Kein Rückgängig; Wiederaufnahme nur über `claude --resume`. Keine neuen Fehlercodes.
- **Folgen:** Kein Start-Aufräumlauf löscht die Dateien (`src/server/sessions/README.md`, `docs/architecture.md` §8).
  Remote Control (WP-64) schaltet die Bridge vor dem Entfernen ab.

## ADR-162 – Context-Anzeige: Füllstand bis Autocompact, Farbe nach Modellfenster
- **Datum/WP:** 12.11.2026, WP-63; angenommen (12.11.2026, Koordinator beim Merge).
- **Kontext:** Die Anzeige maß bisher am Modellfenster; Autocompact greift aber vorher.
- **Entscheidung:** Füllstand = verbrauchte Tokens / Autocompact-Schwelle (nur bei `isAutoCompactEnabled === true`
  und Schwelle < Fenster, sonst / Fenster); Farbe nach Anteil am Modellfenster (≥ 50 % Warnung, ≥ 80 % Gefahr);
  „Autocompact bald“ ab 90 % der Schwelle als eigenes Symbol, nie nur als Farbe. Regel nur in
  `@web/lib/context-display`.
- **Folgen:** Gilt für Kopfzeile und Seitenleiste; die Composer-Gauge (70/85) zieht in WP-65 nach.

## ADR-163 – Kompaktes Transkript
- **Datum/WP:** 12.11.2026, WP-63; angenommen (12.11.2026, Koordinator beim Merge).
- **Kontext:** Lange Turns mit vielen Werkzeugaufrufen machten das Transkript unübersichtlich.
- **Entscheidung:** Rollen sichtbar/Schritt/versteckt wie in `features/transcript/README.md`; Gruppe ab 2 Schritten,
  Schlüssel = erste Item-ID, Auf-Zustand nur im Fenster (nicht persistiert); Bilder einer Gruppe immer als Galerie
  sichtbar; Agent-Karten werden nicht gruppiert; `rate_limit` allowed/allowed_warning erscheint nicht im Transkript
  (nur in der Limit-Leiste, die jedes gemeldete Fenster zeigt). Standard „Kompakt“, umschaltbar auf „Alle Schritte“.
- **Folgen:** Gruppierung als reine Funktionen (`features/transcript/lib/grouping.ts`, O(n)).

## ADR-164 – Transkript-Ansicht vorerst in `localStorage`
- **Datum/WP:** 12.11.2026, WP-63; angenommen als Übergang (12.11.2026, Koordinator beim Merge).
- **Kontext:** Für ein Server-Setting fehlte die Contract-Freigabe.
- **Entscheidung:** Die Wahl liegt je Browserprofil in `parallax.transcript.view`; Features lesen/schreiben nur über
  `@web/state/transcript-view`.
- **Folgen:** `settings.transcriptView` ist freigegeben (12.11.2026); WP-65 zieht die Wahl dorthin um (einmalige
  Übernahme aus `localStorage`) und löst diesen ADR damit ab.

## ADR-166 – Remote Control: Wunsch je Session, Live-Zustand je Prozess, Bridge je Unterhaltung
- **Datum/WP:** 12.11.2026, WP-64; angenommen (12.11.2026, Koordinator beim Merge).
- **Kontext:** `remoteControlAtStartup` wertet nur die TUI aus; headless Hosts schalten per `enableRemoteControl`
  (intern) ein (`docs/wp/MACHBARKEIT-REMOTE-CONTROL.md`, Spike).
- **Entscheidung:** `Entry.remoteControlWanted` wird persistiert; der Live-Zustand kommt nur aus `system/bridge_state`;
  `bridgeSessionId`/`sessionUrl` hängen an der Unterhaltung. Immer `keepSessionOnExit` + `reattachSessionId` (ein
  gescheitertes Reattach einmal ohne); `/clear` und frischer Kontext erben die Bridge, Aus/Archiv/Entfernen vergessen
  sie. Neue Sessions folgen `settings.remoteControl.newSessions` (Default „wie Claude-Einstellung“).
- **Folgen:** Schließen, Schlaf, Absturz und Serverneustart behalten denselben Link. Ruhende archivierte/entfernte
  Sessions können die Bridge nicht abschalten (kein Prozess) – der Eintrag bleibt in der App.

## ADR-167 – Kein Leerlauf-Schlaf bei aktiver Bridge
- **Datum/WP:** 12.11.2026, WP-64 (Nutzerentscheidung); angenommen (12.11.2026, Koordinator beim Merge).
- **Entscheidung:** Ergänzt ADR-105: Sessions mit Remote-Control-Zustand `connecting`/`connected`/`reconnecting`
  schlafen nie (`isRemoteControlActive` in `@shared/model`); `failed`/`off` → normale Regel.
- **Folgen:** Verbundene Sessions halten ihren Prozess; der Nutzer kann sie jederzeit vom Handy aus erreichen.

## ADR-168 – `--replay-user-messages` immer an, Echo-Filter über die uuid
- **Datum/WP:** 12.11.2026, WP-64; angenommen (12.11.2026, Koordinator beim Merge).
- **Kontext:** Remote Control ist zur Laufzeit schaltbar; Prompts aus der App erkennt Parallax nur über Replays.
- **Entscheidung:** Das Flag ist immer gesetzt. Eigene Prompts (auch mit `origin human`, das Parallax selbst sendet)
  verwirft der Normalizer über die registrierte uuid; fremde Replays mit `origin human` werden `user_message` mit
  `source: 'remote'` (Hinweis „Aus der Claude-App“).
- **Folgen:** Queue, „grau bis verarbeitet“ und `command_lifecycle` bleiben unverändert; aus dem Verlauf importierte
  Turns tragen keine Herkunft.

## ADR-169 – `answered_elsewhere` als Heuristik
- **Datum/WP:** 12.11.2026, WP-64; angenommen (12.11.2026, Koordinator beim Merge).
- **Entscheidung:** Endet `canUseTool` per Signal, während die Bridge `connected`/`reconnecting` ist und lokal keine
  Antwort kam, ist der Ausgang `answered_elsewhere`; sonst wie bisher `cancelled`. Was entschieden wurde, zeigt erst
  das folgende `tool_result`.
- **Folgen:** In seltenen Fällen (Abbruch aus anderem Grund bei verbundener Bridge) steht „in der Claude-App
  beantwortet“, obwohl es ein Abbruch war; Live-Abnahme prüft das.

## ADR-170 – Remote-Control-Fehler sind Zustand, kein Befehlsfehler
- **Datum/WP:** 12.11.2026, WP-64; angenommen (12.11.2026, Koordinator beim Merge).
- **Entscheidung:** `session.setRemoteControl` gelingt; Fehler erscheinen als
  `summary.remoteControl { state: 'failed', error }`. Die internen SDK-Methoden werden zur Laufzeit geprüft
  (`REMOTE_CONTROL_UNAVAILABLE`); `pnpm cli-check` prüft Remote Control als Frühwarnung (Profilfeld `remoteControl`
  nullable, `null` = nicht geprüft). Session-Links nur `https://claude.ai/…` (`isClaudeSessionUrl`).
- **Folgen:** Muster für die weiteren internen Methoden (WP-65 bis WP-67): Laufzeitprüfung, tolerantes Parsen,
  Probe im Kurz-Check.

## ADR-171 – Live-Satz und Turn-Fazit
- **Datum/WP:** 12.11.2026, WP-65; angenommen (13.11.2026, Koordinator beim Merge).
- **Kontext:** Nutzerwunsch: auf einen Blick sehen, was jede Session tut bzw. getan hat (`SDK-MOEGLICHKEITEN.md` 2+3).
- **Entscheidung:** Quelle ist das CLI (`task_summary`/`post_turn_summary`, nur mit Remote Control) vor dem
  Parallax-Rückfall (laufendes Werkzeug mit Ziel bzw. erste Zeile der Antwort). Fazit nur für den letzten Turn,
  persistiert; Live-Satz nur Laufzeit, höchstens alle 2 s; „braucht dich“ nie nur über Farbe.
- **Folgen:** Zweite Zeile in der Seitenleiste und Kopfzeile (ab `lg`); CLI-Texte bleiben Englisch.

## ADR-172 – `lastSeenAt`
- **Datum/WP:** 12.11.2026, WP-65; angenommen (13.11.2026, Koordinator beim Merge).
- **Entscheidung:** `lastSeenAt` = Ende der Sichtbarkeit in einem sichtbaren Fenster bzw. Prompt/Freigabe aus der
  Claude-App; nie rückwärts. Die Karte „Seit du zuletzt hier warst“ rechnet der Client, es gilt der Wert beim Öffnen.
- **Folgen:** Reines Mitlesen in der Claude-App zählt (noch) nicht als gesehen – Ausbaustufe.

## ADR-173 – Generierte Titel
- **Datum/WP:** 12.11.2026, WP-65; angenommen (13.11.2026, Koordinator beim Merge).
- **Entscheidung:** `generateSessionTitle(persist: true)` nach dem ersten echten Turn je Unterhaltung; ein eigener Titel
  gewinnt immer. „Titel neu erzeugen“ mit `persist: false` + `/rename` (Quelle `ai`, auch über einem eigenen Titel). Die
  AI-Titel-Abfrage über `getSessionInfo` bleibt Rückfall.
- **Folgen:** Mit Bridge und nach „Titel neu erzeugen“ erscheint eine `/rename`-Zeile im Transkript. Nach `/clear` kann
  das CLI den alten Titel liefern (F.7, Live-Abnahme).

## ADR-174 – Nutzungsabfrage als zweite Quelle der Abo-Limits
- **Datum/WP:** 12.11.2026, WP-65; angenommen (13.11.2026, Koordinator beim Merge).
- **Entscheidung:** Experimentelle Nutzungsabfrage alle 5 min (erste 10 s nach einem Spawn) über eine Abo-Session je
  Profil; Anteil 0–1 wie `rate_limit_event`; `mergeUsage` behält Status/Typ des letzten Ereignisses (ADR-114). Keine
  Zeilenzahlen (Nutzer). Fehler oder fehlende Methode → ausblenden wie bisher.
- **Folgen:** Probe in `pnpm cli-check` (`usageQuery`), weil die Schnittstelle als instabil markiert ist.

## ADR-175 – Externe Links im Standardbrowser
- **Datum/WP:** 12.11.2026, WP-65 (Follow-up WP-64); angenommen (13.11.2026, Koordinator beim Merge).
- **Kontext:** Links öffneten im Chrome-App-Profil von Parallax, in dem der Nutzer nirgends angemeldet ist.
- **Entscheidung:** Host-Befehl `link.open` (nur http(s) ohne Leerraum): Registry (`UserChoice` → ProgId →
  `shell\open\command`) → absolute `.exe` → `spawnGui` (ADR-144). Rückfall `window.open` ohne Opener/Referrer mit
  Hinweis; nur schlichte Primärklicks. Mit dem FakeBackend zeichnet `link.open` nur auf.
- **Folgen:** Gilt für Markdown-Links und „In der Claude-App öffnen“.

## ADR-176 – Transkript-Ansicht in den Server-Einstellungen
- **Datum/WP:** 12.11.2026, WP-65; angenommen (13.11.2026, Koordinator beim Merge).
- **Entscheidung:** `settings.transcriptView` (Default `compact`) mit einmaliger Übernahme des `localStorage`-Werts aus
  WP-63. Löst ADR-164 ab.

## ADR-177 – Seltene Composer-Teile als Lazy-Chunks
- **Datum/WP:** 12.11.2026, WP-65; angenommen (13.11.2026, Koordinator beim Merge).
- **Entscheidung:** „Alles in den Hintergrund“ (leise `SlotBoundary`, vorgeladen) und der `/help`-Dialog (ab dem ersten
  Öffnen montiert) sind Lazy-Chunks – Ausgleich für das Start-Chunk-Budget.
- **Folgen:** Das Budget gegen `7ae00c0` ist danach fast ausgeschöpft (`index` +9 031 B von 10 000); WP-66/67 müssen neue
  UI von Anfang an lazy bauen oder an anderer Stelle ausgleichen.

## ADR-178 – Seitenfragen sind Engine-Items
- **Datum/WP:** 13.11.2026, WP-66; angenommen (13.11.2026, Koordinator beim Merge).
- **Kontext:** `askSideQuestion` (intern) antwortet ohne Werkzeuge aus dem Gesprächsstand, schreibt nichts ins
  claude-Transkript (Live-Probe 12.11.2026).
- **Entscheidung:** `side_question` gehört der Engine, nie dem Normalizer: ID `px:<conversationId>:<order>` mit
  `LiveNormalizer.claimOrder()`, persistiert im Parallax-Log (kein Import aus dem claude-Transkript). Faden = ID der
  ersten Frage, `history` aus den beantworteten Fragen (höchstens 10). Prozessende/Server-Stopp → `failed`; eine offene
  Frage hält den Prozess wach; kein Einfluss auf `unread`, Status oder Benachrichtigungen. Port-Ergebnis als Union
  (`SideQuestionResult`), nie Ablehnung.
- **Folgen:** Ein nach einem Absturz noch `pending` geloggtes Item weiter oben im Log bleibt als „fragt…“ stehen
  (nur der geladene Spiegel wird repariert) – Follow-up.

## ADR-179 – Seitenfragen-Modus für eine Frage, `/btw` als Parallax-Befehl
- **Datum/WP:** 13.11.2026, WP-66; angenommen (13.11.2026, Koordinator beim Merge).
- **Entscheidung:** Umschalter neben Senden und `/btw` (allein → Modus, mit Frage → sofort); der Modus gilt für genau
  eine Frage, danach normaler Composer (ein dauerhafter Modus hätte leicht einen echten Prompt verschluckt). Anhänge
  bleiben für die nächste Nachricht. Karte im kompakten Transkript sichtbar, nie in einer Schrittgruppe; weitere Fragen
  des Fadens in derselben Karte; „Kurz fragen…“ als Popover aus der Seitenleiste.

## ADR-180 – Wartende Nachricht zurückholen über die Shell-Anfrage `composerText`
- **Datum/WP:** 13.11.2026, WP-66; angenommen (13.11.2026, Koordinator beim Merge).
- **Entscheidung:** „Zurückholen“ sitzt an den grauen Zeilen im Transkript (die Queue zeigt seit ADR-041 das
  Transkript) und ruft `cancelAsyncMessage` (intern) über `session.withdrawQueued`. Der Text geht über die
  Shell-Anfrage `composerText` ins Eingabefeld (leer: ersetzen, sonst als neuer Absatz), ohne geöffneten Composer in
  die Zwischenablage; nur Text, keine Anhänge. Das Transkript importiert den Composer nicht.

## ADR-181 – `zod-jitless` im Chunk `vendor`
- **Datum/WP:** 13.11.2026, WP-66; angenommen (13.11.2026, Koordinator beim Merge).
- **Kontext:** Rolldown legte die Shared-Verträge in eigene Start-Chunks, die vor dem Rumpf von `index` laufen; zods
  `Function('')`-Probe lief dadurch vor der JIT-Abschaltung → CSP-Verletzung (V1-09).
- **Entscheidung:** `src/web/lib/zod-jitless.ts` liegt in der Chunk-Gruppe `vendor` (`vite.config.ts`); jeder Chunk mit
  Schemas importiert zod aus `vendor`, der Schalter läuft also immer zuerst – unabhängig vom Chunking. Selten gebrauchte
  Composer-Teile (`AttachmentChips`, `SlashMenu`, `RateLimitBanner`, `lib/native`) sind Lazy-Chunks.
- **Folgen:** Der Start besteht seit WP-66 aus 8 statt 4 Dateien; Ursache ungeklärt, Summe im Budget.

## ADR-182 – Session-Info über interne Query-Methoden, nur auf Anfrage
- **Datum/WP:** 13.11.2026, WP-67; angenommen (13.11.2026, Koordinator beim Merge).
- **Entscheidung:** Die Reiter der Session-Info lesen die Dialog-Daten der laufenden CLI (`get_status`,
  `get_memory_dialog`, `get_skills_dialog`, `get_hooks_listing`, `list_permission_rules`, `mcpServerStatus`,
  `export_conversation`) nur beim Öffnen/Aktualisieren, ohne Cache und ohne automatisches Wecken. Laufzeitprüfung je
  Methode; fehlt sie oder meldet die CLI „not available“ → `available: false` ohne Fehler. Antworten werden nie
  geloggt, gespeichert oder ins CLI-Profil übernommen; Lesefehler tragen keinen CLI-Text (könnte Kontodaten
  enthalten). Rohkonfiguration (MCP-`config` außer `type`, Hook-`editable`) verlässt das Backend nie.
- **Folgen:** Antwortformen aus `claude` 2.1.323 abgeleitet (keine Live-Probe); Abgleich im ersten Live-`cli-check`.

## ADR-183 – Lazy-Namensräume für Texte eines Lazy-Chunks
- **Datum/WP:** 13.11.2026, WP-67; angenommen (13.11.2026, Koordinator beim Merge).
- **Entscheidung:** Texte, die nur ein Lazy-Chunk braucht, dürfen ein eigenes Wörterbuchpaar haben, das nur dieser
  Chunk importiert (`translateFrom`, eigener Hook); sie stehen weder in `dictionaries.ts` noch in `dictionary.de.ts`.
  `bundle.test.ts` führt sie in `LAZY_NAMESPACES` und prüft: nicht im Start-Graphen, nicht in `dictionary.de`, vom
  Chunk erreicht; Paritäts-/Nutzungs-Tests wie jeder Namensraum.
- **Folgen:** Ergänzt ADR-153; Mittel gegen das enge Start-Budget.

## ADR-184 – Export als Browser-Download
- **Datum/WP:** 13.11.2026, WP-67; angenommen (13.11.2026, Koordinator beim Merge).
- **Entscheidung:** Der Server liefert Text + vorgeschlagenen Dateinamen; gespeichert wird per Blob-Download im
  Browser (`lib/download`), der Server schreibt nichts in Nutzerpfade. E2E prüfen „Kopieren“ nur gegen eine in der
  Seite ersetzte Zwischenablage.

## ADR-185 – Subagent-Verlauf nur auf Anfrage, inkrementell gelesen
- **Datum/WP:** 13.11.2026, WP-69; angenommen (13.11.2026, Koordinator beim Merge).
- **Entscheidung:** Der Verlauf eines Subagenten (`agent-<id>.jsonl`) wird weder gepusht noch persistiert. Der Client
  pollt `session.subagentTranscript` alle 1,5 s, nur solange der Tab „Agent“ offen, das Fenster sichtbar und der Agent
  live ist. Der Server hält je (Eintrag, Claude-Session, Agent) einen inkrementellen Akkumulator (LRU 8, 5 min) und
  lässt den Verlaufs-Worker nur neue Nachrichten schneiden (`subagentSlice`); passt die uuid vor dem Stück nicht, wird
  neu aufgebaut. Lesend, eine eigene Item-Liste, nie in der Unterhaltung der Session.
- **Begründung:** Die Dateien sind groß (≈ 200 kB bei 12 Nachrichten) und wachsen live; volles Neulesen je Abfrage
  widerspräche ADR-154. Nutzerentscheidung SDK-Punkt 22 („Verlauf lesend reicht“).

## ADR-186 – Hook-Läufe: Rollen-Code unabhängig von der Einstellung
- **Datum/WP:** 13.11.2026, WP-69; angenommen (13.11.2026, Koordinator beim Merge).
- **Entscheidung:** `includeHookEvents` ist immer an. `classifyItem` vergibt für Hook-Items feste Codes (`k` ok, `f`
  fehlgeschlagen, `F` immer sichtbar), erst `buildRows` löst sie nach `settings.hookDisplay` (`all`/`failed`/`off`,
  Default `failed`) auf; Hook-Zeilen prüfen die Einstellung selbst. Fehlgeschlagene SessionStart/Setup-Hooks sind
  immer sichtbar. `exitCode` kommt nur aus dem Live-Stream (`getSessionMessages` liefert keine Hook-Läufe).
- **Begründung:** Ein Wechsel der Einstellung soll keine Neuklassifizierung des Transkripts brauchen; ein blockierender
  Hook (Exit 2) muss im Standard sichtbar sein, erfolgreiche Läufe nicht. Nutzerentscheidung SDK-Punkt 27.

## ADR-187 – Items außerhalb des Stores
- **Datum/WP:** 13.11.2026, WP-69; angenommen (13.11.2026, Koordinator beim Merge).
- **Entscheidung:** Item-Listen, die nicht zur Unterhaltung einer Session gehören (zuerst der Subagent-Verlauf),
  rendern über `TranscriptItemView`/`StepGroupLine` mit denselben Komponenten wie das Transkript;
  `TranscriptSettings.readOnly` blendet Session-Aktionen (Entscheiden, Zurückholen, Verlauf öffnen …) aus. Kein
  zweiter Renderer.
- **Begründung:** Gleiches Aussehen und gleiche Pflege wie im Hauptverlauf, ohne die Liste in den Session-Store zu
  mischen.

## ADR-188 – Anmelden in einem eigenen, kurzlebigen Prozess je Profil
- **Datum/WP:** 13.11.2026, WP-70; angenommen (13.11.2026, Koordinator beim Merge).
- **Entscheidung:** „Anmelden“ startet je Profil einen eigenen `claude`-Prozess (Env über `buildEnv`, neutrales `cwd`
  im Parallax-Home, `settingSources: []`, kein Prompt, kein Transkript), der nur den OAuth-Ablauf
  (`claudeAuthenticate`/`claudeOAuthCallback`/`claudeOAuthWaitForCompletion`, interne Methoden mit Laufzeitprüfung)
  führt und nach Erfolg, Abbruch oder 10 min schließt. Nicht im Prozess einer laufenden Session.
- **Begründung:** Die Anmeldung wird gerade dann gebraucht, wenn keine Session läuft (Neue Session, Profiltest, Banner)
  oder die Session wegen des Fehlers steht; der Prozess einer Session trägt Projekt-Settings und Hooks und ist im Turn
  beschäftigt. Die Anmeldung gilt je `CLAUDE_CONFIG_DIR`, also für alle Sessions des Profils. Nutzerentscheidung
  SDK-Punkt 25.

## ADR-189 – Anmeldeablauf als Profilzustand, Befehle antworten sofort
- **Datum/WP:** 13.11.2026, WP-70; angenommen (13.11.2026, Koordinator beim Merge).
- **Entscheidung:** `profile.login`/`profile.loginCode`/`profile.loginCancel` antworten sofort `{}`; der Ablauf ist
  Zustand `ProfileSummary.login` (`idle`/`starting`/`waiting`/`verifying`/`done`/`failed` mit Fehlercode, nur zur Laufzeit) und
  erreicht alle Clients (Muster ADR-170). Der Dialog ist nur eine Ansicht, Schließen beendet nichts; ein Fehler-Item
  blendet seinen Knopf über `login.at` aus.
- **Begründung:** Mehrere Fenster sehen denselben Stand, kein eigener Client-Zustand, kein hängender Befehl während
  der Nutzer im Browser ist.

## ADR-190 – Kontodaten verlassen das Backend nie
- **Datum/WP:** 13.11.2026, WP-70; angenommen (13.11.2026, Koordinator beim Merge).
- **Entscheidung:** Das zod-Schema der Abschluss-Antwort kennt nur `account.subscriptionType`; E-Mail, Organisation
  und Token-Quelle werden verworfen, bevor sie Code außerhalb von `backend/login.ts` erreichen. CLI-Fehlertexte werden
  dort zu `reason`-Codes klassifiziert und nie geloggt; stderr des Anmelde-Prozesses nur als Länge; weder URL (mit
  `state`) noch eingefügter Code im Log.
- **Begründung:** Datenschutz des Nutzers; Logs und WS-Nachrichten sollen keine Kontodaten tragen können.

## ADR-191 – Ausgabestil über `updateSettings('localSettings')` im Prozess der Session
- **Datum/WP:** 13.11.2026, WP-70; angenommen (13.11.2026, Koordinator beim Merge).
- **Entscheidung:** „Ausgabestil“ ruft `updateSettings('localSettings', {outputStyle})` im Prozess der Session auf
  (schlafend: Start ohne Turn); Parallax schreibt `.claude\settings.local.json` nie selbst und nichts außer
  `outputStyle`. Der Stil gilt je Projekt ab dem nächsten Turn; andere laufende Sessions desselben Projekts zeigen ihn
  erst mit ihrem nächsten `init`. Effort bleibt nur in Parallax.
- **Begründung:** Das CLI besitzt Format, Merge und Schlüsselprüfung der Datei. Nutzerentscheidung SDK-Punkt 28.

## ADR-192 – Nicht-modaler Anmelde-Dialog, modal nur aus modalen Dialogen
- **Datum/WP:** 13.11.2026, WP-70; angenommen (13.11.2026, Koordinator beim Merge).
- **Entscheidung:** Der Anmelde-Dialog ist nicht-modal (Arbeiten in Parallax geht weiter, während der Nutzer im Browser
  ist); geöffnet aus einem modalen Dialog (Neue Session, Profile) ist er modal.
- **Begründung:** Eine nicht-modale Radix-Ebene außerhalb des React-Baums eines modalen Dialogs zählt dort als Klick
  „außerhalb“ und würde den modalen Dialog schließen.

## ADR-193 – Neue Basis für das Start-Budget (Stand nach WP-70)
- **Datum/WP:** 13.11.2026, Koordinator (vor WP-71).
- **Entscheidung:** `scripts/bundle-budget.ts` misst ab jetzt gegen den Merge von WP-70 (`5d85e44`: `index` 323 111 B,
  Start-Chunks 889 270 B roh, 9 Dateien) statt gegen WP-60 (`7ae00c0`); erlaubtes Wachstum bleibt +10 kB roh für
  `index` und für die Summe der Start-Chunks. Eine neue Basis gibt es nur per ADR.
- **Begründung:** Die +10 kB gegen `7ae00c0` sind nach WP-63 bis WP-70 verbraucht (Start +9 315 B), obwohl `index`
  durch konsequentes Nachladen um rund 60 kB geschrumpft ist – das Budget hat seinen Zweck erfüllt (jede Zunahme war
  bewusst, alles nach einem Klick lädt lazy). WP-71 braucht sichtbare Teile in der Sidebar (Zähler, Puls), die im
  Start-Chunk liegen müssen. Für eine lokal ausgelieferte App ist die Ladezeit dieser Größe unkritisch; die Regel
  „nur das Nötigste in den Start-Chunk“ gilt weiter.

## ADR-194 – Ein Task-Zählmodell für Server und Web (`@shared/tasks`)
- **Datum/WP:** 13.11.2026, WP-71; angenommen (13.11.2026, Koordinator beim Merge).
- **Entscheidung:** Das reine Task-Zeilen- und Zählmodell (`buildTaskRows`, `runningTaskCounts`,
  `summarizeRunningTasks` …) liegt in `@shared/tasks` (vorher `web/lib/task-rows.ts`, ADR-158 erweitert).
  Task-Panel, Kopfzeile und Übersicht (`SessionSummary.runningTasks`, nur Laufzeit) zählen damit gleich. Der Server
  rechnet nur bei Task-Ops, gedrosselt auf 2 s, und sendet nur Änderungen; die Sidebar liest nur die Summary.
- **Begründung:** Die Sidebar muss für jede Session wissen, was läuft, ohne deren Detail zu abonnieren; eine zweite
  Zählregel würde auseinanderlaufen. Nutzerwunsch „was läuft wo“ (13.11.2026).

## ADR-195 – Puls statt Drehen in dichten Listen
- **Datum/WP:** 13.11.2026, WP-71; angenommen (13.11.2026, Koordinator beim Merge).
- **Entscheidung:** In Sidebar-Zeile und Rail zeigt eine arbeitende Session einen pulsierenden Punkt in
  `status-working` (Blau, Nutzerentscheidung) statt des drehenden Symbols: arbeitend/startend kräftig (1,6 s),
  nur Hintergrund-Tasks sanft (3 s). Nur `motion-safe`, eine CSS-Animation je Zeile, kein JS-Timer; Kopfzeile und
  Karten drehen weiter. Grün bleibt „fertig“.
- **Begründung:** Bei vielen Sessions fällt ein kleines drehendes Symbol kaum auf; der Puls ist auf einen Blick
  sichtbar, ohne Rechenlast (ADR-154).

## ADR-196 – Wartendes Werkzeug bleibt die Tätigkeit
- **Datum/WP:** 13.11.2026, WP-71; angenommen (13.11.2026, Koordinator beim Merge).
- **Entscheidung:** Ein Werkzeug in `awaiting_decision` zählt im `ActivityTracker` und hat Vorrang; die Live-Zeile
  zeigt es (z. B. „Bash: pnpm test“) statt „Denkt nach…“. Keine eigene `SessionActivity`-Variante – „braucht dich“
  kommt aus dem Status.
- **Begründung:** Rest aus WP-68; der Nutzer soll sehen, worauf die Session wartet.

## ADR-197 – Hintergrundliste endet mit dem Prozess
- **Datum/WP:** 13.11.2026, WP-71; angenommen (13.11.2026, Koordinator beim Merge).
- **Entscheidung:** Der Normalizer (einziger Schreiber von `detail.backgroundTasks`) leert eine gemeldete Liste beim
  `process_exit`, ohne Status-Signal.
- **Begründung:** Sonst zeigten Sidebar-Zähler und Status „Hintergrund“ nach dem Prozessende noch Tasks, die mit dem
  Prozess beendet sind.

## ADR-198 – Fremde Nachrichten als zugeklappte Zeile mit Herkunft
- **Datum/WP:** 16.11.2026, WP-72; angenommen (16.11.2026, Nutzer und Koordinator).
- **Entscheidung:** Eine Nutzer-Nachricht, die nicht der Nutzer getippt hat (`origin: 'other'`), trägt die
  Herkunftsart des SDK als freien String `user_message.originKind` (`'peer'`, `'coordinator'`,
  `'task-notification'`, `'channel'` …; `null` bei eigenen Nachrichten, ohne `origin` und bei alten Items; Server
  kürzt auf 64 Zeichen). Das Transkript zeigt sie nicht als Sprechblase, sondern als leise, zugeklappte Einzeilen-Zeile
  mit Symbol, Herkunft („Nachricht einer anderen Session“, „Nachricht des Koordinators“, „Automatische Meldung“,
  „Nachricht aus einem Kanal“, sonst „Nicht von dir getippt“) und Vorschau (`foreignPreview`: überspringt
  Einleitung, Tag-Zeilen und `[…]`-Banner). In der kompakten Ansicht bleibt sie eine eigene Zeile (Code `v`).
- **Begründung:** Nachrichten anderer Sessions, des Koordinators und automatische Meldungen sahen wie eigene Eingaben
  aus und störten (Nutzer-Feedback 16.11.2026). Ein freier String statt Enum bleibt tolerant gegenüber neuen
  SDK-Arten; die UI benennt nur die bekannten. Als eigene Zeile bleibt sichtbar, was Claudes nächste Antwort ausgelöst
  hat; in einer Schrittgruppe wäre die Antwort scheinbar grundlos.

## ADR-199 – „Default“ folgt Claudes Einstellungen
- **Datum/WP:** 16.11.2026, WP-73; angenommen (16.11.2026, Nutzer per Plan-Freigabe, Koordinator).
- **Entscheidung:** `modelSetting: null` („Default“) heißt in Parallax „wie Claude ohne `--model`“: das
  Profil-`--model`, sonst `ANTHROPIC_MODEL` (Settings-`env` vor Start-Env), sonst Settings-`model` (z. B.
  `opusplan`). Der Server liest das nach jeder Bereitschaft und bei `session.refreshModels` und führt es als
  `Entry.claudeModel` (auch in der Summary). `session.setModel(null)` bei laufendem Prozess liest frisch und
  sendet `setModel(claudeModel)`; ohne Settings-Modell bleibt es `setModel(null)`. `modelSetting` bleibt `null`,
  der nächste Start folgt also wieder den Settings. Die UI nennt bei Default das Settings-Modell („Folgt deinen
  Claude-Einstellungen: Opus Plan“); Aufwand, Fast- und Auto-Modus folgen dessen Zeile.
- **Begründung:** Die CLI wendet bei `set_model` ohne Modell ihr **eingebautes** Default-Modell an (`T=Ed()`), nicht
  das Settings-Modell. Eine opusplan-Session sprang nach „Default“ auf Opus und kehrte erst beim nächsten Start
  zurück. Der Start (ohne `--model`) war schon richtig, nur der Wechsel zurück nicht.

## ADR-200 – Eigene Modelle als Gruppe, die Tail-Zeile bleibt
- **Datum/WP:** 16.11.2026, WP-73; angenommen (16.11.2026, Koordinator).
- **Entscheidung:**
  - `ModelOption.curated` (Default `false`) markiert die Zeilen, deren `value` Claudes `modelPicker` nennt. Wie in
    der CLI zählt nur policy > flag > user, die höchste Quelle ganz; ohne `sources` gilt der effektive Wert.
  - Der Picker zeigt sie als „Deine Modelle“ zwischen den Aliasen und „Weitere Modelle“, in Listenreihenfolge.
  - Der Katalog je Profil behält beim Ersetzen die Zeile von `modelSetting`/`claudeModel` des lesenden Eintrags
    aus dem vorigen Katalog (samt `resolved`), wenn die neue Liste sie nicht hat.
  - Unbekannte Settings (Lesefehler) übernehmen die Flags des vorigen Katalogs.
  - `detail.models` wird nur bei einer Änderung gepatcht.
  - Jedes Öffnen des Pickers lädt die Liste neu; eine vorhandene Liste bleibt dabei stehen.
- **Begründung:** `ModelInfo` hat kein Flag für kuratierte Zeilen, also bleibt nur der Abgleich über die Werte. Die
  CLI listet „Opus Plan“ nur für eine Session, die gerade darauf läuft. Ohne die Tail-Regel überschrieb eine Session
  mit festem Modell die Zeile der anderen. Durch das Neuladen beim Öffnen erscheint ein geändertes `settings.json`
  ohne Neustart.

## ADR-201 – Ein Settings-Lesen je Bereitschaft
- **Datum/WP:** 16.11.2026, WP-73; angenommen (16.11.2026, Koordinator).
- **Entscheidung:** Der Port `AgentSession.readClaudeSettings(): Promise<ClaudeSettings | null>` (rejected nie)
  ersetzt `readRemoteControlDefault`. Er liefert `remoteControlAtStartup`, `model` und `modelPicker` aus einem
  `getSettings`-Aufruf: `backend/claudeSettings.ts`, tolerant per zod, Namen per `modelNameSchema`, höchstens
  100 Picker-Zeilen. `remoteControlAfterReady` bekommt den Wert von der Bereitschaft.
- **Begründung:** ein Control-Request statt zwei je Start und eine Stelle für die Form der internen SDK-Antwort
  (`docs/sdk-upgrade.md` prüft sie).

## ADR-202 – Modell-IDs in der Turn-Fußzeile statt Badge an jeder Antwort
- **Datum/WP:** 16.11.2026, WP-74; angenommen (16.11.2026, Nutzer).
- **Entscheidung:**
  - Antworten, Gedanken, Tool-Aufrufe, Plan- und Agent-Karten zeigen kein Modell-Badge mehr (`ModelBadge` entfällt,
    ebenso `TranscriptSettings.sessionModel`).
  - Die leise Turn-Fußzeile nennt als ersten Teil die Modelle, die im Turn geantwortet haben: die verschiedenen
    `model`-Werte der Haupt-Agent-Items (`assistant_text`, `thinking`, `tool_call`) seit dem vorigen `turn_result`,
    in der Reihenfolge ihres ersten Auftretens, verbunden mit „→“, in Monospace, gekürzt mit vollem Text im `title`.
  - Gezeigt werden die IDs, die die API meldet (`claude-opus-5-5`), keine Kurzformen wie „Opus“. Subagenten
    (`parentToolUseId`), lokale Befehle (`<synthetic>`) und leere Werte zählen nicht. Die Agent-Karte behält ihre
    Meta-Zeile mit dem Modell des Subagenten.
- **Begründung:** Das Badge erschien bei jeder Abweichung vom Session-Modell, verglichen als reiner String. Mit
  `opusplan` oder `[1m]`-Namen traf das fast jede Antwort; der Nutzer fand es zu präsent. Das Modell wechselt selten,
  einmal je Turn reicht. Hinter Aliasen und Slots stecken je Rechner andere Modelle; deshalb die echte ID
  (Nutzer 16.11.2026).

## ADR-203 – Verlauf aus der Aufgabenzeile, Datei- und Agent-Tab schließbar
- **Datum/WP:** 16.11.2026, WP-74; angenommen (16.11.2026, Nutzer).
- **Entscheidung:**
  - Agent-Zeilen im Aufgaben-Panel haben den Knopf „Verlauf“: Shell-Anfrage `openSubagent` mit der Task-ID als
    Agent-ID (WP-69), wie „Verlauf“ an der Agent-Karte. Der Link auf die rohe Ausgabedatei (JSON des Verlaufs)
    entfällt bei Agenten; Shells und andere Tasks behalten ihn.
  - Datei- und Agent-Tab haben ein × neben dem Trigger (Geschwister, kein Knopf im Tab-Knopf). Es schließt die
    Datei samt Zurück-Verlauf bzw. den Agent. Zeigt der Tab gerade, geht das Panel zu dem Tab zurück, von dem aus er
    geöffnet wurde (`rememberSidePanelReturn` in den Handlern `openFile`/`openSubagent`). War das Panel zu, schließt
    es wieder. Ein × an einem nicht gezeigten Tab lässt die Ansicht stehen.
  - Die Tab-Leiste scrollt nie senkrecht (`overflow-y-hidden`), ihr waagrechter Scrollbalken ist unsichtbar, der
    aktive Tab scrollt in den Blick; Dateinamen höchstens `max-w-32`.
- **Begründung:** Der Verlauf eines Subagenten war nur über die Karte im Transkript erreichbar, nicht dort, wo man
  laufende Agenten sieht. Eine geöffnete Datei ließ sich nicht schließen, und die Tabs (`-mb-px` in `h-9`) erzeugten
  in einer breiten Leiste einen senkrechten Scrollbalken (Nutzer-Feedback 16.11.2026).

## ADR-204 – Plan-Freigabe immer mit Auto vorausgewählt
- **Datum/WP:** 16.11.2026, WP-74; angenommen (16.11.2026, Nutzer).
- **Entscheidung:** `defaultApproveMode(approveModes)` wählt `auto`, sonst `acceptEdits`, sonst den ersten
  angebotenen Modus außer Bypass. Die Umsetzen-Wahl wird nicht mehr gemerkt: eine andere Wahl im ▾-Menü gilt nur für
  diesen Plan. Gemerkt bleibt nur der Umschalter „Mit frischem Kontext“ (`parallax.decisions.approveFresh`); der alte
  Schlüssel `parallax.decisions.approveMode` wird beim ersten Lesen gelöscht. Gilt auch für die abgelaufene Karte
  und die Entscheidungsleiste. Bietet der Server kein `auto` an (Modell ohne Auto-Modus), gilt `acceptEdits`.
- **Begründung:** Gemerkt wurde bei jeder Freigabe, also blieb vorausgewählt, was man einmal genommen hatte, meist
  `acceptEdits`. Der Nutzer will Auto als Standard (16.11.2026). Ersetzt `plan.md` „Split-Button, merkt sich die
  letzte Wahl“.

## ADR-205 – Vermittler im lokalen Server, Fernzugang als einzige Ausnahme vom Loopback
- **Datum/WP:** 18.11.2026, WP-76 (Plan WP-75 §2, Spezifikation WP-76 §B.6); angenommen mit dem Auftrag des Nutzers
  „setze das feature um“ (18.11.2026).
- **Entscheidung:**
  - Der Browser verbindet sich nie mit einem anderen Rechner. Der lokale Server des steuernden Rechners reicht je
    Fenster eine WebSocket-Verbindung 1 : 1 durch (`/api/hosts/:hostId/ws`) und Inhalte streamend
    (`blob`, `file`, `attachments`). Dabei gelten dieselben Cookie-, Host- und Origin-Prüfungen wie für lokale Routen.
    Antwort-Header setzt er selbst.
  - Der freigebende Rechner lauscht dafür auf einem zweiten Port im Netz (Default 4713). Das ist die einzige Ausnahme
    von „der Server lauscht nur auf `127.0.0.1`“ (R1-05). Der Port ist ab Werk zu und nur mit der Rolle „Freigeben“
    offen.
- **Begründung:** Das Sicherheitsmodell des Browsers (ADR-023) bleibt unverändert; Protokoll und Server bleiben
  host-agnostisch, Synchronität und Präsenz ergeben sich aus dem vorhandenen Mehrfenster-Modell.

## ADR-206 – Fernzugang: TLS 1.3 auf CNSA-2.0-Niveau, gegenseitige Pins, Verbindungsbeweis
- **Datum/WP:** 18.11.2026, WP-76 §B.3–B.6, B.9 (nach unabhängigem Review).
- **Entscheidung:**
  - Nur TLS 1.3 mit `TLS_AES_256_GCM_SHA384`, Schlüsseltausch `SecP384r1MLKEM1024`, Signaturen `mldsa87`. Jeder
    Parameter hat genau einen Wert; es gibt keine Resumption.
  - Selbstsignierte ML-DSA-87-Zertifikate; mTLS mit gegenseitig gepinnten Schlüsseln (SHA-384 über SPKI). Der
    steuernde Rechner pinnt das ganze Zertifikat als `ca`. Kein Bearer-Token.
  - Zusätzlich beweist jede Verbindung vor dem ersten HTTP-Byte das bei der Kopplung vereinbarte Geheimnis `kAuth`
    (HMAC über einen TLS-Exporter und beide SPKI). Damit ist die Anmeldung hybrid.
  - Der Listener ist `tls.createServer`. Sockets werden vor jedem HTTP-Parser klassifiziert und an getrennte
    `http.Server` übergeben (Kopplung bzw. gekoppelter Rechner); alles andere wird zerstört.
  - Private Schlüssel und `kAuth` liegen DPAPI-geschützt auf der Platte; ohne DPAPI gibt es keinen Fernzugang.
  - Über den Fernzugang ist nur eine Allowlist von Befehlen erreichbar (`REMOTE_ALLOWED_COMMANDS`).
- **Begründung:** Wer eine freigegebene Session steuert, führt Code auf dem freigebenden Rechner aus. Der Nutzer
  verlangt das höchste kryptografische Niveau. Der Verbindungsbeweis macht einen Fehler in ML-DSA allein unschädlich
  (BSI/ANSSI: PQ-Signaturen nur hybrid). Die Klassifizierung vor dem Parser schließt die im Review gezeigte Lücke von
  `https.createServer`.

## ADR-207 – Kopplung per Code mit Kanalbindung
- **Datum/WP:** 18.11.2026, WP-76 §B.7.
- **Entscheidung:**
  - Der Code hat 128 Bit, Crockford-Base32 mit zwei Prüfzeichen (mod 1021), 28 Zeichen. Er gilt 10 min, einmalig, mit
    höchstens 3 Fehlversuchen.
  - Er wird nur auf dem freigebenden Rechner lokal erzeugt und angezeigt und nie über den Fernzugang gesendet.
  - Der steuernde Rechner beweist zuerst (`macA`), der freigebende antwortet (`macB`). Beide sind HMAC-SHA-384 über
    einen TLS-Exporter und beide SPKI, mit Rollen-Labels.
  - Danach pinnen beide Seiten und leiten `kAuth` ab.
- **Begründung:** Ein Code zum Abtippen ist bequemer als ein langer Kopplungstext und braucht keine gemeinsame
  Zwischenablage. Kanalbindung und Exporter verhindern Mann in der Mitte und Wiederholung. Die Kopplung hängt nicht an
  ML-DSA; ein Tippfehler kostet keinen Fehlversuch.

## ADR-208 – Inhalte anderer Rechner lösen keine lokalen Aktionen aus
- **Datum/WP:** 18.11.2026, WP-76 (§C.3).
- **Entscheidung:**
  - Links öffnet der lokale Server. Pfade des anderen Rechners werden nie lokal verwendet.
  - Editor, Explorer und „Öffnen mit“ sind für freigegebene Sessions aus. Die Header-Politik ist lokal.
  - Umgekehrt nimmt der freigebende Rechner über den Fernzugang nur die Befehle der Sessions an, nicht seine
    Einstellungen, Profile, Updates, seine Rolle oder sichtbare Programme (fail closed, `REMOTE_NOT_ALLOWED`).
- **Begründung:** Kein Rechner soll durch Inhalte oder Befehle des anderen mehr tun, als der Nutzer dort selbst sehen
  und bestätigen kann.

## ADR-209 – Nur gleiche Versionen arbeiten zusammen, kein Update aus der Ferne
- **Datum/WP:** 18.11.2026, WP-76 §B (Plan WP-75 §4.7).
- **Entscheidung:**
  - Gleiche Parallax- und Protokollversion (Header bei jeder Anfrage, Health). Sonst gilt der Rechner als
    `incompatible`, ohne Reload und ohne Schleife.
  - Jeder Rechner aktualisiert sich selbst über „Jetzt aktualisieren“.
  - Ersetzt den Entwurf „nur die Protokollversion zählt“ (16.11.2026).
- **Begründung:** Gemischte Versionen über zwei Rechner wären nicht testbar. Ein Update aus der Ferne würde den
  freigebenden Rechner ohne Aufsicht umbauen.

## ADR-210 – Entwürfe im Server, letzter Schreiber gewinnt
- **Datum/WP:** 18.11.2026, WP-76/77.
- **Entscheidung:**
  - Der Composer-Entwurf liegt je Eintrag im Server (`entries/<id>/draft.json`) und geht als `detail.patch` an alle
    Fenster, auch an die eines anderen Rechners.
  - Der letzte Schreiber gewinnt, in der Reihenfolge der Annahme. Senden löscht den Entwurf überall.
  - `localStorage` bleibt Zwischenspeicher; ungesendete Anhänge wandern nicht mit.
- **Begründung:** Wer den Rechner wechselt, soll weiterschreiben können; das nützt auch mit nur einem Rechner und
  mehreren Fenstern.

## ADR-211 – Benachrichtigungen folgen dem Nutzer über Rechner
- **Datum/WP:** 18.11.2026, WP-76 (Umsetzung WP-81).
- **Entscheidung:**
  - Der steuernde Server hält je freigebendem Rechner eine Wächter-Verbindung (`clientHello.kind: 'relay'`).
  - Wo der freigebende Rechner nativ toasten würde und der Nutzer zuletzt am steuernden Rechner war, geht die Meldung
    an den Wächter. Der steuernde Rechner toastet dann mit seinen eigenen Filtern („Nicht stören“).
  - Der Protokoll-Link trägt den Rechner: `parallax://session/<hostId>/<entryId>`.
- **Begründung:** Meldungen sollen dort erscheinen, wo der Nutzer arbeitet, nicht unbemerkt auf dem anderen Rechner.

## ADR-212 – Öffentliches Repo ist neutral, `public-check` prüft
- **Datum/WP:** 17.11.2026, WP-84; angenommen (17.11.2026, Nutzer: „los“ für WP-84 nach dem Plan WP-83 §3).
- **Entscheidung:**
  - Das Repo `DerXHelp/parallax` ist öffentlich. Code, Doku, Testdaten, Commit-Messages und Branch-Namen enthalten
    keine privaten Pfade (Benutzerordner, Pfad des Entwicklungs-Repos, Scratch-Ordner), keine privaten
    E-Mail-Adressen, keine Firmen-, Netz- oder Kontodetails und keine echten Session-Links. Der Klarname des Nutzers
    darf stehen (`LICENSE`, Commit-Autor). Commits tragen die `noreply`-Adresse von GitHub und keine
    `Co-Authored-By`/`Claude-Session`-Zeilen.
  - `scripts/public-check.ts` prüft mit allgemeinen Regeln (Benutzerpfade ohne Platzhalter, E-Mail-Adressen,
    Session-Links, Schlüssel), mit Benutzername und Checkout-Pfad des Rechners und mit einer lokalen Liste privater
    Begriffe in `<git-common-dir>/public-check.local`. Die Liste ist nie versioniert; weder ihre Begriffe noch eine
    Regel, die sie nennt, stehen im Repo. Ausgabe nur mit Ort und Regel.
  - Der Dateiscan läuft als Test in `pnpm test`/`pnpm check`. `--refs <bereich>` prüft vor jedem Push, was der Push
    veröffentlicht (Messages, Adressen, Branch- und Dateinamen, alle Blobs).
  - Der Verlauf wurde einmal umgeschrieben (Inhalte, Commit-Messages, Autor-Adressen) und per Force-Push ersetzt,
    vor dem ersten Release (WP-84, `docs/wp/WP-84.md`).
- **Begründung:** Das Repo war schon öffentlich, enthielt aber Benutzerpfade, den Pfad des Entwicklungs-Repos,
  Beschreibungen der Arbeitsumgebung und die private Adresse in den Commit-Metadaten. Ab dem ersten Release
  verweisen Release-Seite und Paket auf das Repo. Eine Prüfung in `pnpm check` verhindert Rückfälle; die lokale
  Liste deckt private Begriffe ab, ohne sie preiszugeben.

## ADR-213 – Lizenz MIT
- **Datum/WP:** 17.11.2026, WP-84; angenommen (17.11.2026, Nutzer).
- **Entscheidung:** Parallax steht unter MIT (`LICENSE`, Rechteinhaber der Nutzer mit Klarnamen). README
  „Rechtliches“: unabhängig von Anthropic, „Claude“ und „Claude Code“ sind Marken von Anthropic; Parallax steuert das
  installierte, unveränderte Claude Code und fasst keine Zugangsdaten an; für Claude Code und das Agent SDK gelten
  Anthropics Bedingungen, das SDK ist nicht Teil des Repos.
- **Begründung:** Ohne Lizenz dürften andere den Code nicht verwenden. Copyleft passt nicht zu einer proprietären
  Laufzeit-Abhängigkeit (Agent SDK), Apache-2.0 bringt hier nur Pflichten. MIT ist kurz, verbreitet und passt zu den
  Laufzeit-Abhängigkeiten (WP-83 §3.5).

## ADR-214 – Agent SDK wird nicht weitergegeben
- **Datum/WP:** 17.11.2026, WP-85; angenommen mit dem Plan WP-83 (Nutzer 17.11.2026).
- **Entscheidung:** Das Release-Paket enthält `@anthropic-ai/claude-agent-sdk` nicht (proprietär, „All rights
  reserved“). `release.json` nennt Version und `integrity` aus dem Lockfile; Installer und Updater holen den Tarball aus
  der Registry (bevorzugt `npm pack` neben Node, sonst eigener Download) und prüfen ihn gegen die `integrity`.
  `THIRD_PARTY_NOTICES.md` liegt jedem Paket bei: Lizenzen und NOTICE-Dateien aller enthaltenen Pakete (Server und
  Web), nur Lizenzen aus einer Allowlist, dazu ein Abschnitt zum nicht enthaltenen SDK.
- **Begründung:** Die Lizenz des SDK erlaubt keine Weitergabe. Die `integrity` macht jede Registry (auch eine
  Firmen-Registry) gleich vertrauenswürdig. Die Allowlist verhindert, dass eine unpassende Lizenz unbemerkt ins Paket
  kommt.

## ADR-215 – Releases per Tag, bewusst ausgelöst
- **Datum/WP:** 17.11.2026, WP-85; angenommen mit dem Plan WP-83.
- **Entscheidung:** SemVer aus `package.json` `version`, erste Version 1.0.0, Vorabversionen `X.Y.Z-rc.N` als
  GitHub-Pre-release. Ein Tag `vX.Y.Z` entsteht nur auf Wunsch des Nutzers („mach ein Release“, Dauerfreigabe in
  `CLAUDE.md` für Release-Commit, Tag und Push); Release-Commit und Tag gehen direkt auf `main`. Der Tag löst
  `.github/workflows/release.yml` aus; schlägt die CI fehl, bleibt höchstens ein Entwurf, und dieselbe Version wird
  nach dem Fix neu getaggt.
- **Begründung:** `main` ist schon der geprüfte Stand; ein Release ist eine bewusste Entscheidung des Nutzers, kein
  Nebeneffekt eines Merges.

## ADR-216 – `CHANGELOG.md` als einzige Quelle der Release-Notizen
- **Datum/WP:** 17.11.2026, WP-85; angenommen mit dem Plan WP-83.
- **Entscheidung:** `CHANGELOG.md` (deutsch, „Keep a Changelog“, Gruppen Neu/Geändert/Behoben/Entfernt/Sicherheit/
  Hinweise zum Update) wird beim Merge nach `main` unter „Unveröffentlicht“ gepflegt; beim Release wird der Abschnitt
  umbenannt. Release-Seite, `latest.json` und App lesen daraus (`scripts/release-notes.ts --extract`); aus Commits
  wird nichts erzeugt. Das Format prüft ein Test in `pnpm check`. Eine Vorabversion ohne eigenen Abschnitt nimmt die
  Notizen aus „Unveröffentlicht“.
- **Begründung:** Commit-Messages sind WP-Protokolle, keine Texte für Nutzer. Eine Datei im Repo ist versioniert,
  signiert (im Paket) und offline lesbar.

## ADR-217 – Paket = vorgebautes Zip, Node vorausgesetzt
- **Datum/WP:** 17.11.2026, WP-85; angenommen mit dem Plan WP-83.
- **Entscheidung:** `parallax-X.Y.Z-win.zip` enthält `dist/` (Server, gebündelter Launcher, Web mit Source-Maps), die
  Laufzeit-Pakete flach (`node-linker=hoisted`, kopiert, ohne Typen, Source-Maps, TS-Quellen und Markdown, Lizenzen
  bleiben), ein gekürztes `package.json`, `CHANGELOG.md`, `LICENSE`, `THIRD_PARTY_NOTICES.md` und `release.json`.
  Gebaut wird nur in der CI. `release.json` neben `dist/` schaltet den Paket-Modus ein: kein Build, keine Prüfung per
  git, Build-ID aus `release.json`. `dependencies` ist die Laufzeit des Servers (mit `@modelcontextprotocol/sdk`),
  Web-Pakete stehen in `devDependencies`. Ein Import-Wächter prüft beim Packen, dass jeder Import der Bundles und des
  SDK auflöst. Node-Mindestversion 24.5.0 (`--use-system-ca`, `--use-env-proxy`).
- **Begründung:** Zielrechner brauchen weder git noch pnpm noch einen Build. Ein fehlendes Paket bricht das Release ab
  und nicht den Server beim Nutzer.

## ADR-218 – Ed25519-Signatur für Releases
- **Datum/WP:** 17.11.2026, WP-85; angenommen mit dem Plan WP-83.
- **Entscheidung:** `release.json` (Hash jeder Datei, `integrity` des SDK, Schema-Hashes) und `latest.json` (Version,
  URL, Größe, SHA-256 des Zips und des Changelogs, Notizen) werden mit Ed25519 signiert (`node:crypto`, Signatur
  base64 in `.sig`). Der öffentliche Schlüssel steht im Code (`RELEASE_PUBLIC_KEYS`, JWK `x`). Der private Schlüssel
  ist das Secret der CI-Umgebung `release` (nur Tags `v*`); er entsteht mit `scripts/release-key.ts` im Terminal des
  Nutzers und kommt in keine Claude-Session. Signiert wird in einem eigenen Job, der nichts installiert und nur
  `scripts/release/sign.ts` ausführt. Geprüft wird immer mit dem Code der installierten Version.
- **Begründung:** Ohne Code-Signing-Zertifikat schützt die eigene Signatur Asset und Update-Weg; die Trennung von Bau
  und Signatur hält fremde Install-Skripte vom Schlüssel fern.

## ADR-221 – Abhängigkeiten prüfen und aktualisieren
- **Datum/WP:** 17.11.2026, WP-85; angenommen (Nutzer 17.11.2026).
- **Entscheidung:** Neue Versionen nur, wenn sie älter als 14 Tage sind (npm und GitHub Actions; Agent SDK und
  `claude` über `/claude-update`). `pnpm audit` wöchentlich (`audit.yml`) und im Release-Job (`--prod --audit-level
  high`), weil die Dependabot-Alerts den Lockfile von pnpm 12 nicht vollständig sehen. Dependabot version updates
  monatlich, gebündelt, mit `cooldown` 14 Tage, ohne Agent SDK; die PRs werden nie auf GitHub gemergt, sondern in den
  laufenden Feature-Branch übernommen. Sicherheits-Fixes mit Schwere hoch oder kritisch vor Ablauf der 14 Tage nur
  nach Entscheidung des Nutzers im Einzelfall, sonst warten sie.
- **Begründung:** Frische Versionen sind das häufigste Einfallstor für Angriffe auf die Lieferkette; die Wartezeit gibt
  der Registry und der Community Zeit. Für ernste Lücken entscheidet der Nutzer bewusst.

## ADR-219 – Installationsordner mit Versionsordnern
- **Datum/WP:** 17.11.2026, WP-86; angenommen mit dem Plan WP-83.
- **Entscheidung:** Parallax wird je Nutzer nach `%LOCALAPPDATA%\Programs\Parallax` installiert (anderer Ordner:
  `--dir`), getrennt vom Datenordner `%LOCALAPPDATA%\Parallax`. Jede Version liegt entpackt samt Agent SDK in
  `versions\<version>`; `current.json` nennt die aktuelle und die vorige Version. Das stabile `start.mjs` im
  Stammordner liest `current.json` und lädt den Launcher der aktuellen Version mit `--install-root`; `parallax.cmd`,
  Autostart, Protokoll-Handler und Startmenü-Eintrag (mit `parallax.ico`) zeigen darauf, Arbeitsordner ist immer der
  Stammordner. Der Installer prüft Signatur, jede Datei und das SDK; gibt es schon eine Installation, prüft und
  installiert deren Version (Übergabe an `start.mjs --install`). Aufgeräumt werden Versionen, die weder aktuell noch
  vorig sind und nicht laufen. Beim ersten Start einer neuen Build-ID sichert der Launcher die Stores
  (`<home>\backups`, die drei jüngsten bleiben), im Paket und im Klon. Ein Klon lässt Einträge einer Installation in
  Ruhe. `--uninstall` entfernt Programm und Einträge, die Daten bleiben.
- **Begründung:** Versionsordner erlauben ein Update ohne Neustart und einen Rückweg ohne Download; ein stabiler
  Einstieg hält die Einträge im System unverändert, und die Prüfung durch die installierte Version macht ein
  manipuliertes Paket wirkungslos.

## ADR-220 – Update in der App
- **Datum/WP:** 17.11.2026, WP-87…89; angenommen mit dem Plan WP-83 (§9), Entwurf `docs/wp/WP-87.md`.
- **Entscheidung:** Der Server prüft neue Versionen über die Download-URLs von GitHub
  (`releases/latest/download/latest.json` + `.sig`, kein API-Limit; nur Vollversionen, 404 = kein Update), 60 s nach dem
  Start und dann alle 12 h, abschaltbar (`settings.updates.check`). Angeboten wird nur eine signierte, neuere Version
  mit genau der erwarteten Asset-URL. „Vorbereiten“ lädt das Zip im Hintergrund (Größe, SHA-256 aus `latest.json`),
  entpackt es mit `tar.exe` nach Prüfung der Liste und übergibt an `stageVersion` (Signatur von `release.json`, jede
  Datei, `minNode`, SDK) – unter derselben Sperre wie der Installer. „Aus Datei“ nimmt ein hochgeladenes Zip an,
  geprüft mit Code und Schlüsseln der laufenden Version. „Neu starten“ beendet den Server mit Close-Code
  `SERVER_RESTARTING` (4504); das Fenster verbindet sich 5 min lang selbst wieder. „Zurück zu <vorige>“ nutzt den
  vorhandenen Versionsordner; weichen die Store-Schemas ab, wird die Sicherung des Wechsels eingespielt (mit
  Bestätigung, ohne Sicherung gesperrt). Die Netzzugriffe macht nur der Server; Test-Endpunkte gibt es nur im
  Test-Bundle (`__PARALLAX_UPDATE_TEST__`).
- **Begründung:** Ein Klick statt Zip/`install.cmd`, ohne dass ein laufender Server seine eigenen Dateien ersetzt; die
  Prüfung bleibt dieselbe wie beim Installer, und ein Fehler beim Wechsel darf nie ohne lauffähige Version enden.

## ADR-222 – Versionswechsel durch die alte Version, Marker, Kompatibilitätsregeln
- **Datum/WP:** 17.11.2026, WP-87 (E1–E4, §1.7).
- **Entscheidung:** Den Wechsel orchestriert der Launcher der **alten** Version (`launcher.js --apply-update=<v>
  --wait-pid=<server>`): Sperren `launch`/`install`, Prüfung vor dem Handschlag (`PARALLAX-APPLY-READY` /
  `PARALLAX-APPLY-FAILED <grund>` auf stdout), dann endet der alte Server; der Orchestrator wartet auf ihn (Kill nur,
  wenn die Startzeit der PID vor dem Lockfile liegt), prüft `versions\<v>` vollständig, sichert die Daten (im
  Restore-Modus danach Einspielen), schreibt den Marker `update-result.json` (`pending`), schaltet `current.json` um
  und startet die neue Version über `launchLocked`. Wird sie nicht gesund, geht er zurück: Daten aus der Sicherung,
  `current.json` wie vorher, Marker `failed`, alte Version starten; scheitert auch das, eine Benachrichtigung mit dem
  Protokoll. Der Server liest den Marker beim Start (`justUpdated`/`failedUpdate`). Formate über Versionsgrenzen
  (`current.json`, `release.json`, `update-result.json`, Flags, Handschlag) ändern sich nur additiv; ein Bruch
  braucht eine neue MAJOR-Version.
- **Begründung:** Die alte Version ist geprüft und läuft bereits – sie kann den Rückweg garantieren, auch wenn die
  neue gar nicht startet. Der Handschlag hält den alten Server am Leben, bis feststeht, dass der Wechsel beginnen
  kann; der Marker bringt das Ergebnis über den Neustart ins Fenster.

## ADR-223 – Neue Basis für das Start-Budget (Stand nach WP-87…89)
- **Datum/WP:** 17.11.2026, Koordinator (WP-89).
- **Entscheidung:** `scripts/bundle-budget.ts` misst ab jetzt gegen den Merge von WP-89e (`755f607`: `index` 259 488 B,
  Start-Chunks 908 621 B roh, 11 Dateien) statt gegen WP-70 (`5d85e44`, ADR-193); erlaubtes Wachstum bleibt +10 kB roh
  für `index` und für die Summe der Start-Chunks. Eine neue Basis gibt es weiter nur per ADR.
- **Begründung:** Gegen `5d85e44` stand der Start nach WP-71…86 bei +4 515 B (gemessen am installierten Build von
  `1.0.0-rc.2`); das Update in der App bringt weitere +14 836 B. Alle Update-Komponenten (Hinweis, Banner,
  Einstellungen, Dialoge) laden lazy und erst bei einem Update. Im Start liegen nur das englische Wörterbuch
  `updates` (wie bei jedem Feature, ADR-153), die Update-Contracts in `@shared/http`/`model` und die Neustart-Phase
  der Verbindung (WP-88b). `index` selbst ist gegen die alte Basis um rund 64 kB geschrumpft (Wörterbücher im eigenen
  Start-Chunk `i18n`). Für eine lokal ausgelieferte App ist die Ladezeit dieser Größe unkritisch; die Regel „nur das
  Nötigste in den Start-Chunk“ gilt weiter.

## ADR-224 – Rollen exklusiv, 1 : n
- **Datum/WP:** 18.11.2026, WP-76 (Plan WP-75 §4.1; Nutzer 18.11.2026).
- **Entscheidung:**
  - Ein Rechner ist aus (Default), freigebend oder steuernd, nie beides zugleich.
  - Ein freigebender Rechner hat genau eine Kopplung; „Kopplung aufheben“ genügt. Ein steuernder Rechner hat beliebig
    viele (höchstens 16).
  - Die Rolle steht in `multi-host.json` und wird nur über `multiHost.configure` gewechselt. Ein Wechsel zwischen
    „Freigeben“ und „Andere steuern“ geht erst, wenn die alte Rolle keine Kopplung mehr hat
    (`REMOTE_ROLE_CONFLICT`).
- **Begründung:** Kein Weiterreichen über mehrere Stufen; einfaches Vertrauens- und Benachrichtigungsmodell. Der
  generische `settings.update` kann diese Prüfungen und Wirkungen nicht tragen.

## ADR-225 – Verbindungsprotokoll mit abgelehnten Versuchen
- **Datum/WP:** 18.11.2026, WP-76 (Plan WP-75 §3.7; Nutzer 18.11.2026).
- **Entscheidung:**
  - Der freigebende Rechner protokolliert jeden Verbindungsversuch mit Adresse und Art (`remote/events.json`):
    Kopplung ok, fehlgeschlagen oder gebremst, unbekannter oder aufgehobener Schlüssel, falsches Zertifikat,
    falscher Verbindungsbeweis, TLS-Abbruch, Rate-Limit, Browser, Version, verbunden und getrennt.
  - Gleiche Ereignisse einer Adresse innerhalb einer Minute werden zusammengefasst. Es gibt höchstens 500 Einträge,
    30 Tage lang, ohne Reverse-DNS.
  - Neue abgelehnte Versuche zeigt die Kopfzeile, bis der Nutzer das Protokoll angesehen hat.
- **Begründung:** Der Nutzer will sehen, wer es versucht hat. Zusammenfassen verhindert, dass ein Angreifer das
  Protokoll flutet.

## ADR-226 – Seitenleiste: Gruppierung wählbar, Gruppen einklappbar
- **Datum/WP:** 18.11.2026, WP-76 (Plan WP-75 §4.4; Umsetzung WP-80).
- **Entscheidung:**
  - Das Menü „Gruppieren nach“ hat die Häkchen Rechner und Verzeichnis. Mit beiden liegen die Verzeichnisse in der
    Rechner-Gruppe.
  - „Rechner“ erscheint nur, wenn Rechner eingebunden sind. Die Rechner stehen in fester Reihenfolge, dieser Rechner
    zuerst.
  - Beide Ebenen sind einklappbar; der Zustand gilt je Fenster.
  - Ersetzt den Umschalter `flat | grouped` (WP-35).
- **Begründung:** Mit mehreren Rechnern will der Nutzer wählen, wonach er ordnet. Einklappen hält lange Listen
  übersichtlich.

## ADR-227 – Härtung nach den Security-Reviews von „Mehrere Rechner“
- **Datum/WP:** 18.11.2026, WP-82 (Spezifikation `docs/wp/WP-76.md` §B.7, §B.10).
- **Entscheidung:**
  - `kAuth` mischt den Kopplungscode ein: `ikm = ekm_auth ‖ kMix` mit
    `kMix = HKDF-SHA-384(code, 'parallax-pair-v1', 'auth-mix')`. Ergänzt ADR-207.
  - Fehlversuche beim Koppeln zählen je Adresse (3) und insgesamt (20).
  - Harte Fristen auf beiden Seiten: Kopplungs-Sockets 30 s, erste Anfrage eines bewiesenen Sockets 30 s,
    Warteschlange des Clients 40 s, Weiterleitungen des Vermittlers (Header 30 s bzw. 120 s, danach Mindestdurchsatz,
    16 offen je Rechner).
  - Scheitert beim Aufheben das Schreiben von `peer.json`, wird die Datei gelöscht; ohne schreibbare `peer.json`
    lauscht der freigebende Rechner nicht.
  - Der Vermittler reicht nur Medientypen einer festen Menge durch, alles andere als Download.
  - Je Kopplung getrennte Agents für HTTP und WebSockets (gemeinsame Handshake-Schranke); der Wächter gilt erst mit
    `host.state` als verbunden, der Backoff beginnt erst nach stabiler Verbindung neu, „widerrufen“ erst nach einer
    zweiten Probe nach 70 s; stille Fenster-Verbindungen enden nach 75 s.
  - Fernverbindungen sehen die Links einer laufenden Profil-Anmeldung nicht (`profiles[].login.url`/`manualUrl`).
- **Begründung:** Beide Reviews fanden nichts Kritisches oder Hohes. Diese Punkte schließen Wege, die ein fremdes Gerät
  im Netz oder ein langsamer Rechner für Störungen nutzen könnte. Dazu kommt Tiefenverteidigung für den Fall, dass der
  TLS-Schlüsseltausch je gebrochen wird. Der Code wird nie übertragen; ein `macA` als Orakel reicht bei 128 Bit nicht.

## ADR-228 – Schlüsselspeicher über `node:ffi`, keine Firewall-Prüfung
- **Datum/WP:** 18.11.2026, WP-82 (Spezifikation `docs/wp/WP-76.md` §B.5, §B.11).
- **Entscheidung:**
  - DPAPI (`CryptProtectData`/`CryptUnprotectData`, CurrentUser, Entropie je Zweck) wird direkt im Serverprozess
    über das eingebaute `node:ffi` aufgerufen. Es gibt keinen Kindprozess und kein Skript; der Weg über
    PowerShell entfällt.
  - Ohne `node:ffi` (Node < 26.9 – 26.1 bis 26.8 nur mit `--experimental-ffi` –, `--no-experimental-ffi`) ist der Schlüsselspeicher nicht verfügbar. Dann gibt es
    weder Freigeben noch Koppeln, und eine unverschlüsselte Ablage gibt es nie. `engines` bleibt bei 24.5, denn
    nur „Mehrere Rechner“ braucht 26.9.
  - Parallax prüft die Windows-Firewall nicht mehr (`REMOTE_ACCESS_CHECK_IDS` ohne `firewall`). Der Abschnitt
    „Freigeben“ zeigt einen Hinweis, solange kein Rechner gekoppelt ist. `pnpm preflight` erinnert nur daran.
- **Begründung:**
  - Verhaltensbasierte Sicherheitssoftware hielt den gebauten Server an, sobald er PowerShell für DPAPI startete.
    Ein Prozess, der PowerShell für DPAPI startet, ähnelt einem Passwort-Dieb. Parallax darf nie eine
    Sicherheitswarnung auslösen (Nutzer).
  - Der Aufruf über FFI ist der Weg, den auch andere Desktop-Programme gehen, und ist mit etwa 1 ms statt 260 ms
    viel schneller.
  - Die Firewall richtet der Nutzer selbst ein. Die Prüfung startete PowerShell und gehört nicht zu Parallax.
- **Alternative:** Schutz nur über die Dateirechte des Profils, ohne DPAPI. Verworfen, solange FFI keine Warnung
  auslöst, weil der Schutz geringer ist (Sicherung oder Kopie des Datenordners).
## ADR-229 – Keine Systemabfragen, die Sicherheitssoftware auslösen
- **Datum/WP:** 18.11.2026, `fix/quiet-system-calls` (Nutzer: „Auf gar keinen Fall Sicherheitssoftware anschlagen“).
  Die Nummern 224–228 belegt der Branch `feature/multi-host`.
- **Entscheidung:**
  - `pnpm preflight` fragt nicht mehr ab, welche Virenscanner installiert sind (`root/SecurityCenter2`). Der
    README-Abschnitt zum Web-Traffic-Scan bleibt.
  - Die Prüfung der Ordnerrechte (`whoami` + `Get-Acl`, bei jedem Serverstart und im Preflight) entfällt samt
    `lib/homeAccess.ts`. Der Preflight nennt nur noch einen Datenordner außerhalb von `%LOCALAPPDATA%` als Hinweis.
    Ersetzt ADR-056 in diesem Punkt.
  - Autostart-Verknüpfung, Protokoll-Handler und Startmenü-Verknüpfung werden nur noch geschrieben, wenn sich etwas
    ändert. Der erreichte Stand steht als Fingerabdruck in `<home>/system-integration.json` (`system/memo.ts`): der
    gewünschte Zustand, der Startbefehl samt `node.exe` und Größe und Zeit der Verknüpfung. Ein unveränderter Start
    ruft weder PowerShell noch `reg.exe`. Die Registry wird dabei nicht nachgelesen; ein von Hand geänderter Eintrag
    wird beim nächsten Wechsel der Einstellung repariert.
  - Prozessabfragen (Waisen-Bereinigung, Herzschlag-Schnappschuss alle 30 s, Shutdown-Sweep) laufen über `node:ffi`
    im Serverprozess: `CreateToolhelp32Snapshot` und `GetProcessTimes` (`lib/processNative.ts`, `lib/ffi.ts`), in
    etwa 10–30 ms statt 1–3 s. Prozesse, deren Startzeit sich nicht lesen lässt (andere Benutzer, geschützte
    Prozesse), fehlen in der Liste wie Zeilen ohne `CreationDate` bei CIM. Nur ein Node ohne `node:ffi` (< 26.9)
    fragt weiter PowerShell + CIM.
  - Bleiben: Windows-Toasts (PowerShell, nur auf Wunsch je Meldung), Konsole, Editor und Explorer nach einem Klick,
    `taskkill`, `reg query` für Chrome und Editoren, `git`.
- **Begründung:** Verhaltensbasierte Sicherheitssoftware hielt einen Parallax-Server an, der PowerShell startete
  (ADR-228 auf `feature/multi-host`). Erkunden der installierten Sicherheitssoftware, `whoami`, regelmäßige
  Prozessabfragen per Skript und das Schreiben von Autostart- und Registry-Einträgen bei jedem Start sind typische
  Muster von Schadsoftware. Die Prüfungen brachten wenig, die Wiederholungen nichts.

## ADR-230 – Tastenkürzel für Modus und Seitenleiste, Breite der Seitenleiste
- **Datum/WP:** 19.11.2026, WP-90/91 (GitHub #4, #2), abgestimmt mit dem Nutzer.
- **Entscheidung:**
  - **Shift+Tab** schaltet den Berechtigungsmodus weiter, aber nur mit dem Fokus im Nachrichtenfeld und ohne offenes
    Slash- oder @-Menü (`composer.cycleMode`). Reihenfolge wie die Auswahl (Manuell → Edits annehmen → Plan → Auto →
    Bypass), nicht verfügbare Modi fehlen; Bypass nur mit Freigabe des Profils. Das Ziel ist sofort sichtbar und wird
    nach 300 ms Ruhe einmal gesendet. Überall sonst bleibt Shift+Tab die Fokus-Navigation rückwärts.
  - **Alt+B** klappt die Seitenleiste ein und aus (schmales Fenster: Überlagerung). Ctrl+B gehört seit WP-65
    „alle in den Hintergrund“; Ctrl+\\ braucht auf deutschen Tastaturen AltGr; Ctrl+Shift+B ist Chromes Lesezeichenleiste.
  - **Breite der Seitenleiste:** 224–480 px und höchstens 40 % des Fensters, Standard 288 px (bisher fest `w-72`, die
    README-Bilder bleiben gleich); je Fenster und als Vorgabe neuer Fenster im Browser-Speicher wie das Einklappen,
    nicht in den Server-Einstellungen. Unter dem Minimum losgelassen klappt sie ein; die Breite bleibt erhalten.
- **Begründung:** Shift+Tab wie im Claude-Code-CLI, ohne die Fokus-Navigation außerhalb des Nachrichtenfelds zu
  verlieren; der bewusste Preis ist, dass Anhang-Chips und Entscheidungsleiste aus dem Feld heraus nur noch mit Tab
  vorwärts oder der Maus erreichbar sind. Fensterbezogene Layout-Werte gehören wie Seitenpanel-Breite und Einklappen
  zum Fenster.

## ADR-231 – Node.js 26.9 als Mindestversion, Prozessabfragen nur noch nativ
- **Datum/WP:** 19.11.2026, `feature/node-26-9` (Nutzer: Mindestversion anheben). Ersetzt die Node-Mindestversion
  24.5.0 aus WP-85 §1.2, in ADR-228 den Satz „`engines` bleibt bei 24.5“ und in ADR-229 den PowerShell-Weg der
  Prozessabfragen.
- **Entscheidung:**
  - `engines.node` ist `>=26.9`, `NODE_MIN_VERSION` in `pnpm preflight` `26.9.0`; damit trägt jedes Release-Paket
    `minNode` 26.9.0 (Installer, `start.mjs`, Update). Die Release-CI prüft das Paket unter 26.9.0 und dem neuesten 26.
    `.node-version` bleibt `26`.
  - `@types/node` folgt der Mindestversion: 26.6.6 statt ^24.19.2 (DEPS-2026-11 §9).
  - Prozessabfragen (`lib/process.ts`) laufen nur noch über `node:ffi`. Der Weg über PowerShell + CIM entfällt samt
    WQL-Filtern, Timeout und den Optionen `run`/`timeoutMs`. Ohne `node:ffi` (abgeschaltet, Berechtigungsmodell, nicht
    Windows x64) antworten sie `unknown` mit `unsupported`: Waisen-Records bleiben, nichts wird beendet (R2-02).
  - Die Startzeit einer offenen Konsole (`system/console.ts`) kommt ebenfalls nativ. Sie lief bisher immer über CIM,
    auch mit `node:ffi`, weil der Konsolen-Starter seinen Runner an die Abfrage weitergab.
  - Ein installiertes Parallax auf älterem Node lehnt das Update ab (`UPDATE_NODE_TOO_OLD`, nach dem Download, vor dem
    Wechsel); `install.cmd` bricht vor jeder Änderung ab.
- **Begründung:** Erst ab 26.9 ist `node:ffi` ohne Schalter an. Darunter fehlte „Mehrere Rechner“, und die
  Prozessabfragen starteten regelmäßig PowerShell – genau das, was Sicherheitssoftware meldet (ADR-229). Eine
  Mindestversion statt zweier Wege spart Code und Tests; 26 ist ohnehin die Standardversion.
- **Folgen:** Wer Node 24 oder 26.0–26.8 hat, muss Node vor dem nächsten Update aktualisieren. `minNode` in
  `latest.json` (WP-87 §12) würde das schon vor dem Download melden – offen.

## ADR-232 – `minNode` in `latest.json`: zu altes Node vor dem Download ablehnen
- **Datum/WP:** 19.11.2026, `feature/latest-min-node` (Nutzer: „Ja, mach“; Folgearbeit aus WP-87 §12 und ADR-231).
- **Entscheidung:**
  - `latest.json` bekommt das Feld `minNode` (`x.y.z`). `scripts/release/sign.ts latest` liest es mit `--release` aus
    der `release.json` des Pakets; ohne gültiges `minNode` schreibt es kein `latest.json`. `schemaVersion` bleibt 1.
  - Das Update (`prepareRelease`) vergleicht es vor der Sperre und vor jedem Download mit dem laufenden Node und lehnt
    mit `UPDATE_NODE_TOO_OLD {required, actual}` ab. Die Prüfung der signierten `release.json` nach dem Entpacken
    bleibt; sie entscheidet weiterhin, denn `latest.json` sagt nur früher dasselbe.
  - Lesen: `minNode` ist nullable mit Default `null` (ein `latest.json` von 1.0.0/1.0.1 hat es nicht). Der Release-Smoke
    verlangt das Feld und prüft, dass es mit `release.json` übereinstimmt.
- **Begründung:** Wer ein zu altes Node hat, soll nicht erst das ganze Paket laden, um dann abgelehnt zu werden. Die
  Meldung mit der nötigen und der installierten Version gibt es schon (`UPDATE_NODE_TOO_OLD`); sie kommt jetzt sofort.
- **Folgen:** Wirkt erst ab der Version nach 1.0.1: 1.0.0/1.0.1 kennen das Feld nicht (unbekannte Felder werden
  verworfen), laden das Paket und lehnen es nach dem Entpacken ab wie bisher. Kein Eingriff in `src/shared`, keine
  Änderung der UI.

## ADR-233 – Zoom als Einstellung: Root-Schriftgröße, Strg+Mausrad steuert die Einstellung
- **Datum/WP:** 19.11.2026, WP-92 (`feature/zoom`), abgestimmt mit dem Nutzer (Tasten koppeln, gilt für alle Fenster).
- **Entscheidung:**
  - `settings.zoom` (ganze Prozent 50–200, Default 100, Stufen wie Chrome) gilt für jedes Fenster dieses Rechners, auch
    für die Sessions anderer Rechner (Anzeige-Einstellung wie die Transkript-Ansicht).
  - Umsetzung über die **Schriftgröße von `<html>`** (`font-size: <zoom>%`): Die UI ist in rem gebaut, Text, Abstände,
    Icons und Dialoge wachsen mit. Kein CSS-`zoom` (Popover-Position, Zeigerwege und `innerWidth` lägen in anderen
    Koordinaten), kein Chrome-Zoom (eine Seite kann ihn nicht setzen).
  - JS-Layout rechnet in **Layout-px** (CSS-px bei 100 %): gemessene Breiten (`innerWidth`, ResizeObserver) werden durch
    den Zoom geteilt, gezeichnete Breiten (Seitenleiste, Seitenpanel) mit ihm multipliziert, der Splitter teilt den
    Zeigerweg (`scale`). Gespeicherte Breiten bleiben Layout-px und wachsen mit dem Zoom wie bei Chrome.
  - **Strg+Mausrad, Strg+Plus/Minus** ändern die Einstellung statt Chromes Zoom (überall, auch in Dialogen und
    Textfeldern; eigener Listener, nicht die Registry). Mausrad: eine Stufe je 100 px gesammelter Bewegung (Touchpad-
    Pinch). **Strg+0** setzt auf 100 % und lässt das Ereignis durch, damit Chrome einen alten eigenen Zoom ebenfalls
    zurücksetzt. Sofort angewendet, gespeichert einmal nach 300 ms Ruhe; bis dahin überschreibt die gespeicherte
    Einstellung das Fenster nicht.
- **Begründung:** Eine Einstellung, die zeigt, was Strg+Mausrad tut, statt zweier übereinander wirkender Zooms. Die
  Root-Schriftgröße trifft fast alles ohne Koordinatenumrechnung in Radix/Floating UI und virtua.
- **Folgen:** Tailwind-Breakpoints (`sm:`/`md:`, wenige Stellen) und einzelne px-Werte (Radien, Rahmen) wachsen nicht
  mit. Ein vor WP-92 gesetzter Chrome-Zoom bleibt im Profil, bis Strg+0 ihn zurücksetzt.

## ADR-234 – Pläne kommentieren: Anmerkungen an der Plan-Entscheidung, Feedback mit Ort und Zitat
- **Datum/WP:** 20.11.2026, WP-93 (`feature/plan-kommentare`), abgestimmt mit dem Nutzer am 19.11.2026 (Kommentare
  und Streichen, Tab „Plan“, nur Pläne, nur „Weiter planen“).
- **Entscheidung:**
  - Die Anmerkungen gehören der **offenen Plan-Entscheidung** (`PlanDecision.annotations`), nicht dem Fenster:
    `decision.annotatePlan` ersetzt die ganze Liste, der Server speichert sie und verteilt sie mit `decision.upsert` an
    jedes Fenster und jeden steuernden Rechner. Der letzte Schreiber gewinnt. Nach der Antwort bleiben sie im Record nur
    bei `plan_revised`, damit `plan.read` zur nächsten Version zeigen kann, was mitgeschickt wurde.
  - **Anker als Textzitat** (Block, Zitat, je 32 Zeichen Umfeld) über den gerenderten Text eines Blocks. Plan-Versionen
    sind unveränderlich, eine Neuverankerung ist nicht nötig.
  - Markierungen über die **CSS Custom Highlight API** statt eingefügter Elemente: Das Markdown bleibt unberührt,
    Ranges werden nach jedem Rendern neu berechnet.
  - **Feedback = Deny-Nachricht von `ExitPlanMode`** wie bisher. Claude liest die Plan-Datei nicht neu, darum nennt jeder
    Eintrag Abschnitt (Überschriften) und Zeile und zitiert die Stelle. Danach folgt der Text des Nachrichtenfelds als
    „Allgemein“. Die Sprache folgt der UI.
- **Begründung:**
  - Am Server bleiben die Anmerkungen über Reloads, Fenster und Rechner erhalten. Die nächste Version kann zeigen, was
    zur vorigen gesagt wurde.
  - Der Weg über die Deny-Nachricht braucht keine neue Antwortart und funktioniert mit jedem `claude`.
- **Folgen:** Keine `PROTOCOL_VERSION`-Erhöhung: Es kommen nur ein Befehl und Felder mit Default hinzu. Zwei Fenster, die
  gleichzeitig ändern, überschreiben einander; beide sehen danach dieselbe Liste.

## ADR-235 – Ordner-Browser: Auswahl getrennt vom geöffneten Ordner, neuer Ordner per Host-Befehl
- **Datum/WP:** 20.11.2026, WP-94 (`feature/neuer-ordner`), Auftrag des Nutzers.
- **Entscheidung:**
  - Der Ordner-Browser unterscheidet den **geöffneten** Ordner (Auflistung) und eine **ausgewählte** Zeile. „Diesen
    Ordner wählen“ übernimmt die Auswahl, ohne sie gibt es den geöffneten Ordner. Klick und Tastaturbewegung wählen
    aus, Leertaste und ein Klick auf die freie Fläche heben auf, Doppelklick/Enter öffnen wie bisher. Jede neue
    Auflistung beginnt ohne Auswahl; die Fußzeile zeigt immer das Ziel. Gilt auch für den Profil-Editor
    (`configDir`).
  - Neuer Host-Befehl `fs.createDirectory {parent, folderName}` → `{path}`: genau **ein** Ordner, nie rekursiv. Der
    Elternordner durchläuft dieselben Prüfungen wie `fs.listDirectory` (C.10, R1-17). Der Name ist ein Segment ohne
    Trennzeichen (`windowsNameIssue` in `@shared/paths`, gleiche Regeln in Server und Web). Neue Fehlercodes
    `FOLDER_EXISTS`, `FOLDER_NOT_WRITABLE`.
  - Erlaubt auch über den Fernzugriff (`REMOTE_ALLOWED_COMMANDS`). Ein steuernder Rechner darf in jedem Ordner eine
    Session starten, deren `claude` dort ohnehin Ordner anlegen kann.
- **Begründung:** Wie im Explorer-Ordnerdialog lässt sich so ein Unterordner übernehmen, ohne ihn zu öffnen, und wie
  bisher der geöffnete Ordner. Das Anlegen bleibt eine sichtbare Handlung im Browser: Ein Tippfehler im Feld
  „Projektordner“ legt keinen Ordner an.
- **Folgen:** Keine `PROTOCOL_VERSION`-Erhöhung (nur ein Befehl und zwei Fehlercodes). Ein Rechner mit älterer Version
  lehnt `fs.createDirectory` als unbekannten Befehl ab (`VALIDATION_FAILED`); der Browser zeigt den Fehler im
  Namensfeld.

## ADR-236 – Interne CLI-Nachrichten: zeigen, was den Nutzer betrifft, den Rest bewusst ignorieren
- **Datum/WP:** 20.11.2026, WP-95 (`feature/cli-nachrichten`), Auftrag des Nutzers.
- **Entscheidung:**
  - `claude` 2.1.323 schickt im SDK-Modus Systemnachrichten, die als `@internal` außerhalb der öffentlichen
    `SDKMessage`-Union stehen. Parallax zeigte sie als „Unknown event …“. Jetzt gilt je Nachricht genau eine Regel:
    anzeigen, als Signal nutzen oder bewusst ignorieren (`ignoredCounts`). Grundlage sind die Schema-Beschreibungen im
    `claude`-Binary und die Zähler der produktiven Instanz.
  - **Anzeigen:** `permission_check_status` als Feld `ToolCallItem.permissionCheck` (die Tool-Zeile sagt
    „Berechtigung wird geprüft …“, solange der Auto-Mode-Classifier die Ausführung länger als ~4 s aufhält);
    `model_fallback`/`model_consent_fallback` als vorhandenes Item `system/model_fallback`; neu
    `system/attachments_missing` (Dateien einer Nachricht aus der Claude-App kamen nicht an) und
    `system/peer_message_hold` (Nachricht einer anderen Session zurückgehalten; ein Item je Nachricht, `upsert`
    bis `released`/`dropped`).
  - **Signal:** `vcs_state_changed` → Status-Signal `vcs_changed`; die Engine liest den Git-Branch neu.
  - **Ignorieren:** `dev_intent`, `instruction_size_warning` (nur für Claude Desktop), `feedback_draft_queued`,
    `code_change_published` (die URL steht schon in der Tool-Ausgabe), `per_turn_effort_changed` und die
    Cloud-Worker-Interna (`session_metadata`, `cloud_session_delta`, `inherited_asks_settled`,
    `turn_handoff_available`, `upgrade_relay_marker`).
  - **Weiter „unbekannt“:** Nachrichten, die Parallax ohne Opt-in nie bekommt (`turn_preempted` braucht eine
    Initialize-Angabe) oder die nur im REPL entstehen (`turn_duration`, `stop_hook_summary`, `agents_killed` …).
    Kommen sie doch, bleibt die ruhige Zeile der Hinweis, dass sich etwas geändert hat.
  - Das Echo eines `/rename`, das Parallax selbst schickt (Titel an die CLI und an Remote Control), zeigt das
    Transkript als ruhige Zeile „Titel an Claude Code übergeben“ statt als Sprechblase des Nutzers; die lokale
    Antwort „Session renamed to …“ ist versteckt (live und im Verlauf).
- **Begründung:** Eine Pause, die wie ein hängendes Tool aussieht, verlorene Dateien oder eine zurückgehaltene
  Nachricht betreffen den Nutzer direkt. Alles andere ist für andere Hosts gedacht; eine Zeile „Unknown event“
  dafür ist nur Rauschen.
- **Folgen:** `PROTOCOL_VERSION` 5 → 6 (zwei neue Mitglieder der geschlossenen Union `systemItemSchema`, die ein
  älterer Client nicht parsen kann). Rechner mit unterschiedlicher Version verbinden sich erst nach dem Update
  (`PROTOCOL_VERSION_MISMATCH`). Das neue Feld `permissionCheck` hat einen Default. Fake-Szenario
  `fake:cli-notices`.

## ADR-237 – Grundgröße der Oberfläche 110 %: die Zoom-Einstellung bleibt relativ
- **Datum/WP:** 20.11.2026, WP-96 (`feature/groessere-oberflaeche`), Wunsch des Nutzers („standardmäßig so, als hätte
  ich 110 % eingestellt“).
- **Entscheidung:**
  - Die Grundgröße des Designs ist 110 % der Browser-Schrift (`BASE_ZOOM` in `src/web/lib/zoom.ts`). Die Einstellung
    `settings.zoom` bleibt relativ dazu: 100 % = neue Grundgröße (`font-size: 110%`), 125 % = `137.5%` usw. Contract
    (`DEFAULT_ZOOM`, `ZOOM_LEVELS`, Schema), Server und Einstellungs-UI bleiben unverändert.
  - Der Faktor steckt an genau zwei Stellen: `zoomFactor`/`toLayoutPx`/`toScreenPx` (Layout-px = CSS-px bei 16-px-Root,
    ganzzahlig gerechnet, damit 320 → 352 statt 352,00000000000006 ergibt) und `rootFontSize`, das `applyZoom` jetzt
    immer inline setzt (auch bei 100 %). Alle Verbraucher (Seitenleiste, Seitenpanel, Splitter, Schwellen 900/1100/560,
    virtua-Zeilenhöhen) rechnen schon über diese Helfer.
  - Keine Migration: ein gespeichertes 100 und ein gespeichertes 110 lassen sich nicht nach Absicht unterscheiden. Wer
    bisher mit 110 % gearbeitet hat – als Einstellung (WP-92) oder als Chrome-Zoom im Profil (vor WP-92) – drückt
    einmal Strg+0; das setzt beide zurück (ADR-233).
- **Begründung:** Das Ergebnis ist pixelgleich mit dem bisherigen Bild bei 110 % – auch dort, wo ADR-233 nicht
  mitskaliert (Tailwind-Breakpoints, px-Rahmen und -Radien, Scroll-Schwellen). Verworfen: `DEFAULT_ZOOM = 110`
  (Contract-Änderung, „110 %“ als Standard, Installationen mit gespeichertem 100 merkten nichts); CSS-`zoom` und
  Chrome-Zoom (ADR-233; `--force-device-scale-factor` ersetzt zudem die Windows-Skalierung und wirkt nur im
  Launcher-Fenster); Tokens einzeln vergrößern (verschiebt Proportionen, Tailwind-Standardgrößen blieben klein).
- **Folgen:** Bei gleicher Fenstergröße zeigt die UI rund 10 % weniger Inhalt; das schmale Layout greift bei
  990 statt 900 px Fensterbreite, das Overlay-Panel bei 1210 statt 1100 px Sitzungsfläche. Tests rechnen mit dem
  Faktor 1,1.

## ADR-238 – Shell im Projektordner: über die externe Konsole, neutrale Umgebung, nur auf diesem Rechner
- **Datum/WP:** 20.11.2026, WP-97 (`feature/konsole`), Auftrag und Entscheidungen des Nutzers.
- **Entscheidung:**
  - Neuer Host-Befehl `session.openShell {entryId, shell: 'cmd' | 'powershell' | 'gitbash'}` → `{pid}`. Er öffnet
    die Shell als **sichtbares Fenster** im gespeicherten `cwd` der Session. Ohne Lebenszyklus-Gate (auch ruhende,
    archivierte und externe Sessions haben einen Ordner); danach wird nichts verfolgt.
  - Das Fenster öffnet über den `ConsoleLauncher` der externen Konsole (ADR-104: versteckte PowerShell, konstantes
    Skript, `Start-Process -WorkingDirectory`, Daten nur in Umgebungsvariablen). `spawnGui` bleibt GUI-Programmen
    vorbehalten (Blockliste mit Shells, ADR-144).
  - **Umgebung neutral** (Wahl des Nutzers): die des Servers ohne Claude-Session-Variablen, `PARALLAX*` und den
    `pnpm run`-Zustand (`guiEnvironment`), PATH ohne `node_modules\.bin`. Keine Profil-Env, kein
    `CLAUDE_CONFIG_DIR`.
  - **Git Bash:** Standard ist mintty (`git-bash.exe "--cd=<cwd>"`, wie „Open Git Bash here“). Wahlweise
    `bin\bash.exe --login -i` mit `CHERE_INVOKING=1` im Standard-Terminal von Windows. Git for Windows wird gesucht:
    Einstellung, Standardordner, `git.exe` auf PATH, zuletzt Uninstall-Key `Git_is1`. `shell.detect` meldet den
    Ordner für die Einstellungen.
  - Einstellungen `console {defaultShell: 'cmd', gitBashWindow: 'mintty', gitDir: null}` (Abschnitt „Konsole“).
    Neue Fehlercodes `SHELL_NOT_FOUND {shell}` und `SHELL_OPEN_FAILED {reason}`.
  - **Nur auf diesem Rechner:** Beide Befehle stehen in `REMOTE_DENIED_COMMANDS`. Die UI lässt Menüpunkt und
    Kopfzeilen-Knopf bei Sessions eines anderen Rechners weg (`sessionAllows`).
  - **UI:** Untermenü „Shell im Ordner öffnen“ in Seitenleisten- und Kopfzeilenmenü, Split-Knopf in der Kopfzeile
    (Klick = Standard-Shell, Pfeil = Auswahl und Einstellungen), Alt+K für die gewählte Session.
- **Begründung:** Die externe Konsole ist der erprobte Weg zu einem sichtbaren Konsolenfenster (Windows Terminal als
  Standard-Terminal, Verhaltensüberwachung, ADR-228/229). Libuv gibt einem direkt gestarteten Konsolenprogramm keine
  Konsole, und `cmd /c start` ist verboten. Die neutrale Umgebung entspricht einem frischen Terminal: Ein dort
  getipptes `claude` erbt weder die Marker der Session noch deren Profil. Eine Shell auf dem Desktop eines anderen
  Rechners zu öffnen, wäre Fernsteuerung, kein Session-Befehl.
- **Folgen:** Keine `PROTOCOL_VERSION`-Erhöhung (zwei Befehle, zwei Fehlercodes, ein Settings-Feld mit Default).
  Mit dem FakeBackend öffnet sich nichts, der Befehl wird nur geloggt (E2E). Das eingebettete Terminal (WP-99) nutzt
  dieselbe Auflösung im Modus `embedded`.

## ADR-239 – Eingebettetes Terminal: ConPTY über `node:ffi`, eigene WS-Route, nie für andere Rechner
- **Datum/WP:** 20.11.2026, WP-98 (Spike) und WP-99 (`feature/konsole`), Entscheidungen des Nutzers: eigene
  ConPTY-Anbindung statt node-pty, Tab im Seitenpanel.
- **Entscheidung:**
  - **Pseudokonsole:** `CreatePseudoConsole` und `CreateProcessW` aus kernel32 über `node:ffi`
    (`src/server/terminal/conpty.ts`), ohne native Abhängigkeit und ohne Hilfsprozess.
    - Lesen nur nach `PeekNamedPipe`, also nie blockierend, über einen gemeinsamen Timer: 16 ms bei Ausgabe, sonst
      100 ms, höchstens 64 KiB je Terminal und 256 KiB je Tick.
    - Schließen: zuerst die Ausgabe-Pipe, dann `ClosePseudoConsole`. Das beendet die angehängten Prozesse.
      `killProcessTree` bleibt nur der Rückfall.
    - Vor dem ersten Start `SetConsoleCtrlHandler(NULL, FALSE)`. Sonst erbt die Shell vom detached Server „Ctrl+C
      ignorieren“ (WP-98).
  - **Umgebung und Start** wie in Stufe 1 (ADR-238): neutral, `resolveShellLaunch(…, 'embedded')`. Git Bash läuft
    als `bin\bash.exe --login -i`.
  - **Eigene WS-Route** `API_PATHS.terminalWs` mit Protokoll v1 (`src/shared/terminal.ts`):
    - JSON für Steuerung und Eingabe, Binär-Frames `[channel u8][UTF-8]` für die Ausgabe.
    - Ein Socket je eingehängtem Panel, gebunden an einen Eintrag.
    - Wächter-Klasse `ws` (Origin, Cookie, zweite Prüfung beim Upgrade).
    - Nicht in `HOST_API_PATHS`; der Peer-Server lehnt jede fremde Route ab. Der Sync-Hub bleibt unberührt.
  - **Grenzen:** 4 Terminals je Eintrag, 16 auf dem Rechner. Pro Terminal bleiben 256 KiB Verlauf für das Replay.
    Beim Anhängen kommen der Verlauf und ein Resize-Schubs, nach dem conhost den Bildschirm neu zeichnet.
  - **Gegendruck:** Ab 1 MiB `bufferedAmount` ruht das Lesen, unter 256 KiB geht es weiter. Ab 8 MiB oder nach
    30 s Stau wird der Socket mit 1013 geschlossen. Ein- und Ausgabe werden nie protokolliert.
  - **Lebenszyklus:** Die Shells laufen weiter, wenn das Panel schließt. Archivieren und Entfernen eines Eintrags
    beenden seine Terminals, das Server-Ende (auch der Neustart für ein Update) beendet alle.
  - **Oberfläche:** xterm.js 6 (DOM-Renderer, ohne WebGL) nur im lazy Chunk `features/terminal`.
    - Tab „Terminal“ nur bei Sessions dieses Rechners mit `HostState.terminalAvailable`.
    - Alt+T öffnet ihn bzw. führt aus dem Terminal zurück ins Eingabefeld.
    - Esc bleibt im Terminal.
    - Farben aus den Tokens `--terminal-*`.
- **Begründung:**
  - node-pty bräuchte native Builds je Node-Version und eine Ausnahme von `strictDepBuilds`. `node:ffi` ist schon
    der Weg für Windows-APIs (ADR-229/231).
  - Der Spike bestätigt die Annahmen:
    - Schließen unter 1 ms, auch bei einer Flut.
    - 0,3 % CPU bei 16 Konsolen.
    - Neuzeichnen nach einem Resize-Schubs.
    - Keine Meldung der Sicherheitssoftware (WP-98).
  - Eine eigene Route hält Terminal-Daten aus dem Sync-Protokoll heraus (kein Op-Log, kein Replay an alle Fenster)
    und macht die Remote-Sperre strukturell.
- **Folgen:**
  - `PROTOCOL_VERSION` bleibt unverändert, Protokoll und Route sind neu. Neue Fehlercodes `TERMINAL_*`.
  - Ohne `node:ffi` (oder außerhalb von Windows x64) gilt `terminalAvailable = false`: Der Tab bleibt verborgen.
  - Das FakeBackend nutzt eine Echo-Shell (`fakePty.ts`) für Dev und E2E.
  - Vollbild-Programme können nach einem Replay kurz verstümmelt wirken, bis conhost neu zeichnet; Ausweg später
    `@xterm/headless` auf dem Server.
  - Der spätere Handoff von `claude`-Befehlen ins Terminal (Phase 4) kann auf dem `TerminalService` aufbauen.

## ADR-240 – Seitenpanel liegt erst bei sehr schmaler Session-Fläche über dem Transkript
- **Datum/WP:** 20.11.2026, Nutzertest zu WP-99 (`feature/konsole`).
- **Kontext:** Seit V3-14 bzw. WP-54 lag das Seitenpanel unter 1100 px Session-Fläche als Überlagerung über dem
  Transkript. In jedem nicht maximierten Fenster blieb das Transkript deshalb hinter dem Panel voll breit. Inhalte wie
  „Noch keine Nachrichten.“ blieben beim Verschieben des Splitters stehen, statt in der Mitte des sichtbaren Teils zu
  bleiben. Der Nutzer hielt das für einen Fehler beim Ändern der Größe.
- **Entscheidung:**
  - Neben dem Transkript ist das Panel höchstens so breit, dass dem Transkript `TRANSCRIPT_MIN_WIDTH` (360 px) bleiben.
    Dazu gilt weiter die Obergrenze von 70 %.
  - Als Überlagerung liegt es erst, wenn neben der Mindestbreite des Panels (320 px) keine 360 px Transkript mehr
    passen, also unter 680 px Session-Fläche (`SIDE_PANEL_OVERLAY_BELOW`).
- **Folgen:** Im üblichen Fenster schrumpft das Transkript mit dem Panel und zentriert seinen Inhalt im sichtbaren Teil.
  Nur sehr schmale Fenster nutzen die Überlagerung. Die übrigen Regeln aus ADR-150 bleiben: Breite je Fenster,
  320 px Minimum, „Breit“ aus WP-93.

## ADR-241 – Linux als zweite Plattform: Pfad-Regelsätze je Host, ein Build, zwei Pakete
- **Datum/WP:** 20.–21.11.2026, WP-100 (Plan), WP-101 (Spikes), WP-102 (Contracts), `feature/linux`. Auftrag des
  Nutzers: Ubuntu mit und ohne Desktop, alle Features, zwei Release-Artefakte zulässig.
- **Kontext:** Server, Web, Agent SDK und Sync-Protokoll waren portabel, die Systemschicht nicht: Pfadregeln nur für
  Windows (`X:\…`, groß/klein gleich), `.exe`-Pflicht, PowerShell/Registry/DPAPI, ConPTY. Ein Fenster muss außerdem
  Rechner beider Plattformen steuern können (Mehrere Rechner).
- **Entscheidung:**
  - **Regeln gehören dem Host, nicht dem Browser:** `@shared/paths` hat zwei Regelsätze (`WIN32_PATHS`,
    `POSIX_PATHS`) hinter `PathRules`; der Server nimmt `HOST_PATH_RULES`, das Web die Regeln aus
    `HostState.platform` des jeweiligen Rechners. Die `windows*`-Funktionen bleiben unverändert als Windows-Satz.
  - **POSIX-Regeln:** absolut, keine Steuerzeichen, keine `.`/`..`-Segmente, Länge in UTF-8-Bytes (4095/255),
    groß/klein unterscheidend; `/proc`, `/sys`, `/dev` gesperrt (`pseudo_fs`); unter Linux erlaubte Zeichen und Namen
    (`:` `*` `?`, `CON`, Punkt am Ende) sind erlaubt.
  - **Gemeinsame Schemas nach Pfadform:** Einstellungen auf dem Draht und auf der Platte prüfen einen Pfad nach seiner
    eigenen Form (`pathFlavorOfShape`), der Host prüft beim Speichern zusätzlich mit seinen Regeln.
  - **Fähigkeiten statt Plattformprüfung im Web:** `HostState.capabilities` (Desktop, externe Konsole, Shell-Fenster,
    Editor, Dateimanager, Autostart, Protokoll-Handler); ältere Server melden den Windows-Satz.
  - **Ein JavaScript-Build, zwei Pakete** (`win.zip`, `linux-x64.tar.gz`), gleiche Signatur; Ablage unter Linux nach
    XDG (`~/.local/share/parallax`, `~/.local/lib/parallax`, `~/.local/bin/parallax`).
  - Native Anbindung wie unter Windows über `node:ffi` (libc, libsecret) statt nativer Abhängigkeiten.
  - `PROTOCOL_VERSION` 7 (neue Shell-Arten auf dem Draht).
- **Begründung:** Gespeicherte Windows-Daten bleiben unberührt (keine Migration), Windows-Verhalten bleibt exakt; der
  Regelsatz je Host ist die einzige Lösung, die gemischte Rechnerverbünde korrekt prüft.
- **Folgen:** Jede Pfadprüfung im Server läuft über `HOST_PATH_RULES`, im Web über den Regelsatz des Hosts. Tests mit
  Windows-Semantik übergeben `WIN32_PATHS` ausdrücklich oder laufen nur unter Windows; CI prüft Linux (`ci.yml`).
  WSL ist kein eigenes Ziel (verhält sich wie der Server-Modus).

## ADR-242 – Schlüsselspeicher unter Linux: Secret Service, systemd-creds, Datei nur per Opt-in
- **Datum/WP:** 20.11.2026, WP-100 E1, WP-101 §3 (Nachentscheidung des Nutzers), Spezifikation WP-76 §B.14.
- **Entscheidung:** Mit Desktop GNOME Keyring über libsecret (`node:ffi`, im Worker mit Frist); ohne Desktop ab
  Ubuntu 26.04 `systemd-creds --user`, sobald die CI es bestätigt; unter 24.04 (und bis dahin 26.04) eine Datei mit
  Rechten 0600 nur ausdrücklich (`--key-store=file`) und mit Warnung. Ohne Verfahren kein Freigeben und kein Koppeln.
- **Begründung:** `systemd-creds --user` fehlt in systemd 255 (24.04); ein Systemdienst (Root-Schlüssel) hätte jedes
  Erneuern an `sudo` gebunden und damit die Verwaltung aus der Ferne (ADR-243) verhindert.
- **Folgen:** Der Datei-Weg schützt nicht gegen Diebstahl des Datenordners (Ausnahme von WP-76 §B.5, dokumentiert in
  §B.14). Ein Wechsel des Verfahrens verlangt neues Koppeln.

## ADR-243 – Verwaltung aus der Ferne: Kopplungsstufe „Verwalten“ und Kommandozeile
- **Datum/WP:** 20.11.2026, WP-100 E2, Spezifikation WP-76 §B.13, Contracts WP-102c.
- **Kontext:** Ein Rechner ohne Desktop hat kein lokales Fenster; Einstellungen, Profile, Updates und die Kopplung
  waren bisher nur lokal erreichbar.
- **Entscheidung:** Die eine Kopplung eines freigebenden Rechners hat eine Stufe `control` (wie bisher) oder `manage`
  (zusätzlich `REMOTE_MANAGE_COMMANDS`). Die Stufe wählt der Nutzer vor Ort beim Öffnen des Kopplungsfensters (Fenster
  oder `parallax remote pair --level manage` über `POST /api/launcher/remote`); hinauf nie aus der Ferne, jede Änderung
  trennt alle Verbindungen der Kopplung. Ein Kopplungsfenster, sichtbare Programme, der Konsolenbefehl und die
  Rechnerliste bleiben für jede Stufe gesperrt.
- **Folgen:** Neue Ereignisse `level_changed`, `manage_command`; `hello.access` steuert nur die Anzeige, geprüft wird im
  Hub des freigebenden Rechners. Empfehlung in der UI: `manage` nur für Rechner ohne Desktop.

## ADR-244 – Eingebettetes Terminal auch für gekoppelte Rechner (Nachtrag zu ADR-239)
- **Datum/WP:** 20.11.2026, WP-100 E3 (Entscheidung des Nutzers „Ja, immer“), Spezifikation WP-76 §B.13.
- **Entscheidung:** Ersetzt in ADR-239 „nie für andere Rechner“: Ein gekoppelter Rechner öffnet das Terminal über den
  Vermittler (`HOST_API_PATHS.terminalWs` → `REMOTE_PATHS.terminalWs`), jede Stufe, ohne Schalter. Grenzen und
  Gegendruck wie lokal, nie Ein- oder Ausgabe im Log, fern gestartete Terminals enden mit der Kopplung, lokale Fenster
  sehen sie live. `shell.detect` ist aus der Ferne erlaubt, `session.openShell` (sichtbares Fenster) nicht.
- **Begründung:** Ohne Terminal fehlt einem Server ohne Desktop die externe Konsole ganz; „In Terminal fortsetzen“
  ersetzt sie.
- **Folgen:** Jede Kopplung hat eine interaktive Shell ohne die Rückfragen von `claude` (Restrisiko in WP-76 §B.13).
  Unter Linux liefert `terminal/unixPty.ts` (`/dev/ptmx`, `setsid -c`) die Pseudokonsole.

## ADR-245 – Linux-Testumgebung: Docker-Container unter Windows, CI auf Ubuntu
- **Datum/WP:** 20.–21.11.2026, WP-100 E8, WP-101, `scripts/linux/`.
- **Entscheidung:** Entwickelt und geprüft wird unter Windows; Linux-Läufe in einem Ubuntu-Image
  (`scripts/linux/Dockerfile`, Node 26 offiziell, pnpm, Chrome) über `scripts/linux/run.sh` (kopiert den Arbeitsstand,
  eigene `node_modules`, Store im Volume, Grenzen für CPU und Speicher). systemd-Tests (26.04) in der CI, weil Docker
  Desktop lokal cgroup v1 nutzt; der Desktop wird live auf echtem Ubuntu mit dem Nutzer abgenommen.
- **Folgen:** Auch Container-Läufe zählen zur Ressourcenregel (ADR-154): ein schwerer Lauf zur Zeit.

## ADR-246 – Linux-Desktop: Pseudoterminal über `node:ffi`, Terminal-Emulator und XDG-Einträge
- **Datum/WP:** 21.11.2026, WP-100 E5, WP-101 §1.3, WP-105, WP-106.
- **Entscheidung:**
  - **Pseudoterminal** (`terminal/unixPty.ts`): `/dev/ptmx`, `unlockpt`, `ptsname_r` und `ioctl(TIOCSWINSZ)` über
    `node:ffi` (libc), Start mit `setsid -c <programm>` ohne Shell; lesen und schreiben nie blockierend, Schließen
    beendet die ganze Sitzung (`killProcessTree`). `TERM=xterm-256color`/`COLORTERM=truecolor` immer, Variablen des
    äußeren Terminals entfernt. Keine Abhängigkeit (`node-pty` bleibt der Rückweg).
  - **Konsolenfenster** (externe Konsole, Shell-Fenster): ein Terminal-Emulator – Einstellung
    `console.terminalEmulator`, sonst `xdg-terminal-exec`, `x-terminal-emulator`, bekannte Emulatoren auf `PATH` – mit
    der Syntax des Emulators, Befehl als Argumente. Die Konsole wird über `/proc` gefunden (`PARALLAX_ENTRY_ID`,
    `argv[0]`, Startzeit), weil viele Emulatoren das Fenster an einen laufenden Serverprozess abgeben.
  - **Systemintegration:** `.desktop`-Einträge für Autostart (`$XDG_CONFIG_HOME/autostart`), `parallax:`
    (`xdg-mime default`, ein fremder Standard bleibt) und das Programmmenü (nur für eine Installation);
    Benachrichtigungen über `notify-send`, Rückfall D-Bus über `gdbus`; Editor/Standardprogramm über `xdg-open`,
    „Im Dateimanager zeigen“ über `org.freedesktop.FileManager1`.
  - **Fähigkeiten** (`linuxDesktopCapabilities`): einmal beim Start ermittelt, nur Werkzeuge aus `/usr/bin`/`/bin`
    und Emulatoren aus absoluten `PATH`-Einträgen.
- **Folgen:** Ein geänderter Terminal-Emulator wirkt beim nächsten Klick; die Fähigkeiten („externe Konsole“) erst
  nach dem nächsten Serverstart. Echter Desktop (Fenster, Benachrichtigung mit Klick, Autostart beim Login) wird live
  abgenommen (ADR-245).

## ADR-247 – Server-Modus ohne Desktop: `parallax --server`, `--desktop=off`, Benutzerdienst
- **Datum/WP:** 21.11.2026, WP-100 §5.8, WP-107, WP-109.
- **Entscheidung:** `parallax --server` startet den Server im Vordergrund ohne Chrome (Ausgabe auf der Konsole,
  Signale weitergereicht) und gibt ihm `--desktop=off` mit (auch nach einem Update über `serverArgsFor`). Ein Server
  mit `--desktop=off` meldet keine Desktop-Fähigkeit, hat kein Konsolenfenster (`EXTERNAL_CONSOLE_FAILED
  {reason: 'unavailable'}`, `SHELL_OPEN_FAILED`) und keine nativen Benachrichtigungen; gesteuert wird er über
  „Mehrere Rechner“ (ADR-243, ADR-244). `parallax service install|uninstall|status` richtet einen systemd-Benutzerdienst
  ein (`ExecStart=… --server`, Hinweis auf `loginctl enable-linger`). Der Datenordner ist unter POSIX 0700,
  Schlüssel-, Kopplungs- und Lock-Dateien 0600.
- **Begründung:** Ohne Desktop würde jede Desktop-Aktion scheitern oder hängen; ein ausdrücklicher Modus statt einer
  Vermutung aus `DISPLAY` hält auch eine SSH-Sitzung mit X-Weiterleitung sauber.
- **Folgen:** `--desktop=auto` (Standard) entscheidet weiter nach der grafischen Sitzung. Der Preflight warnt unter
  Linux nur, wenn kein Chrome/Chromium da ist.

## ADR-248 – Release je Plattform: ein signierter Ordner, zwei Archive
- **Datum/WP:** 21.11.2026, WP-100 §5.10, WP-108 (Ergänzung zu ADR-215/220).
- **Entscheidung:** Der signierte Paketordner ist für beide Plattformen derselbe; daraus entstehen
  `parallax-<v>-win.zip` (`tar.exe`) und `parallax-<v>-linux-x64.tar.gz` (von `scripts/release/sign.ts` selbst
  geschrieben: ustar/pax, sortiert, uid/gid 0, feste Zeit, Ausführbit nur für die Shell-Skripte). `latest.json` behält
  den Windows-Kopf und bekommt optional `assets` je Plattform; ein Linux-Host ohne passendes Asset meldet „kein Update“.
  Unter Linux entpackt `/usr/bin/tar` nach Prüfung der Liste (nur Dateien und Ordner unter `parallax-<v>/`); danach gilt
  wie unter Windows die signierte Dateiliste. Smoke je Plattform in `release.yml`, Linux-Gate `ci.yml` (24.04, 26.04).
- **Folgen:** Ältere Windows-Installationen lesen `latest.json` unverändert. arm64 käme als weiteres Asset dazu.

## ADR-249 – Server-Modus: der Launcher bleibt Hauptprozess des Dienstes
- **Datum/WP:** 21.11.2026, WP-109 (Code-Review; Ergänzung zu ADR-247).
- **Entscheidung:** Die Unit hat `KillMode=mixed`: SIGTERM erreicht nur den Launcher, der es an den Server weitergibt;
  systemd tötet den Rest erst nach dessen Ende. Der Launcher nimmt Signale vom Start an an. Unter POSIX übernimmt
  `--server` einen schon laufenden Server des Datenordners (PID beobachten, Identität PID + Startzeit, Stopp-Signale
  weitergeben), statt mit 1 zu enden. Endet der Server von selbst mit 0, während die Startsperre des Datenordners belegt
  ist, war es die Übergabe an den Update-Orchestrator: der Launcher wartet höchstens 30 Minuten und übernimmt den neuen
  Server; läuft danach keiner, endet er mit 1 (`Restart=on-failure`).
- **Begründung:** Mit dem Ende des Launchers beendet systemd die Unit und tötet alle Prozesse der Gruppe – beim Update
  den Orchestrator mitten im Wechsel. Ein fremder laufender Server hätte eine Neustart-Schleife ausgelöst.
- **Folgen:** Die Ausgabe eines übernommenen Servers steht nicht im Journal, sondern im Ordner `logs` des Datenordners.
  Unter Windows ohne Dienstverwaltung bleibt es beim eigenen Server.

## ADR-250 – Worktree je Session: optional, Ort wie Claude Code, Aufräumen mit Prüfung
- **Datum/WP:** 21.11.2026, WP-110 §3.2 (Contracts v5), WP-111, WP-114.
- **Entscheidung:** Eine Session kann in einem eigenen Git-Worktree laufen (`session.create.worktree`, `mode: 'new'`
  mit Branch und Basis oder `mode: 'existing'` mit einem Pfad aus `worktree.list`). Standard aus; ohne Einrichtung
  ändert sich nichts. Neue Worktrees liegen wie bei `claude --worktree` unter `<repoRoot>/.claude/worktrees/<name>`;
  ist der Ordner nicht ignoriert, trägt Parallax ihn in `.git/info/exclude` ein. `.worktreeinclude` kopiert passende
  ignorierte Dateien. Der Eintrag trägt `worktree {repoRoot, path, branch, baseRef, baseSha, portBase}` und
  `cwd = worktree.path` (exakter String); die Seitenleiste gruppiert unter `repoRoot`. Archivieren oder Entfernen fragt
  über die Shell-Anfrage `worktree.cleanup`: `worktree.inspect` meldet ungesicherte Dateien, nicht gepushte Commits und
  ob der Branch gemergt ist; `worktree.remove {deleteBranch, force, skipTeardown}` räumt auf (`WORKTREE_DIRTY` ohne
  `force`).
- **Begründung:** Derselbe Ort wie bei Claude Code lässt „Im Terminal fortsetzen“ und Claudes eigene Werkzeuge
  denselben Ordner sehen; `.git/info/exclude` ändert keine Datei im Repo. Ohne Prüfung ginge beim Aufräumen Arbeit
  verloren.
- **Folgen:** Alte Einträge haben `worktree: null`. `-w/--worktree` bleibt in den Profil-Argumenten gesperrt; Worktrees
  legt nur Parallax an. `core.longpaths` wird nur gelesen.

## ADR-251 – Setup und Teardown im sichtbaren Terminal, Portblock je Worktree
- **Datum/WP:** 21.11.2026, WP-110 §3.3, WP-111, WP-114 (Ausnahme zu „nie über eine Shell“, Ergänzung zu ADR-083).
- **Entscheidung:** Je Projekt (Schlüssel = Repo-Wurzel, `settings.projects`, Default `{}`) gibt es optional einen
  Setup- und einen Teardown-Befehl, ihre Shell (`null` = Shell aus „Konsole“), einen Portblock und den Worktree-Standard
  für „Neue Session“. Die Befehle laufen **sichtbar** in einem Terminal der Session (`TerminalService.runScript`, Shell
  mit `cmd /d /s /c`, `powershell -Command` bzw. `bash -lc`), abbrechbar, mit Exit-Code. Ein Start-Prompt wartet auf
  Exit 0 (`SessionSummary.worktreeSetup`). Mit Portblock bekommt jeder Worktree 10 Ports ab 41000 (Schritt 10, bis
  49990); `PARALLAX_WORKTREE_PORT=<basis>` setzt `buildEnv` für `claude`, Setup, Teardown und die Terminals der Session.
- **Begründung:** Der Befehl kommt nur vom Nutzer (nie aus dem Repo), ist im Pseudoterminal sichtbar und abbrechbar –
  das Risiko einer Shell ist damit dasselbe wie im eingebetteten Terminal. Feste Blöcke verhindern Port-Kollisionen
  paralleler Dev-Server.
- **Folgen:** Leere Felder bedeuten: nichts passiert. Für einen anderen Rechner gelten seine Einstellungen (Abschnitt
  „Projekte“ auch bei der Stufe „Verwalten“). Das Projekt muss die Variable selbst nutzen.

## ADR-252 – Git-Dienst des Servers
- **Datum/WP:** 21.11.2026, WP-110 §3.1, WP-111.
- **Entscheidung:** Alle Git-Aufrufe laufen in `src/server/git/**` über `runFile` mit dem absoluten `git` aus
  `resolveExecutable` (PATH der Session), Argument-Arrays, Pfade nach `--`, `GIT_TERMINAL_PROMPT=0`. Lesende Aufrufe
  (`status`, `diff`, `log`, `rev-parse`, `worktree list`) mit `-c core.fsmonitor=false` und `GIT_OPTIONAL_LOCKS=0`;
  schreibende (Commit) führen die Hooks des Repos aus wie im Terminal. Zeitgrenzen lesend 10 s, `worktree add` und
  `push` 120 s; Grenzen aus `LIMITS` (`gitPatchBytes` je Datei, `gitFilesMax`). Die Befehle `git.*` und `worktree.*`
  sind Host-Befehle (ohne Lebenszyklus-Sperre, auch für archivierte und externe Sessions lesbar); Fehler
  `GIT_NOT_FOUND`, `NOT_A_GIT_REPO`, `GIT_FAILED {op}`, `GIT_PUSH_FAILED {reason}`, `BRANCH_EXISTS`,
  `WORKTREE_EXISTS`. Scheitert Push an der Anmeldung (`reason: 'auth'`), bietet die UI „Im Terminal pushen“.
- **Begründung:** `core.fsmonitor` aus der Konfiguration eines fremden Repos könnte beim bloßen Lesen ein Programm
  starten; ein Prompt ohne Terminal würde hängen.
- **Folgen:** Ob ein Rechner den Dienst hat, meldet `HostState.features.git`; ältere Gegenstellen (Default `false`)
  bekommen die Befehle nicht angeboten.

## ADR-253 – Basis des Session-Diffs
- **Datum/WP:** 21.11.2026, WP-110 §3.4, WP-111, WP-113.
- **Entscheidung:** `git.diff {scope: 'session'}` vergleicht den Arbeitsstand (inklusive ungetrackter Dateien) mit der
  Basis der Session: bei einer Worktree-Session die Merge-Base mit `worktree.baseRef`, sonst `Entry.baseSha` (`HEAD`
  beim Anlegen; alte Einträge ohne Wert: der aktuelle `HEAD`). Weitere Bereiche: `uncommitted` und `staged`
  (`GIT_DIFF_SCOPES`). Ohne Worktree ist „nur Dateien dieser Session“ (`onlySessionFiles`, aus `files.json`) Standard.
- **Begründung:** Ohne feste Basis würde jeder Commit der Session ihren Diff leeren; mehrere Sessions im selben Ordner
  schreiben mit, daher der Filter.
- **Folgen:** Die Antwort nennt die verwendete Basis (`base`), damit die UI sie anzeigen kann.

## ADR-254 – Review-Kommentare: Server-Store, Sync über Ops, Senden als Paste-Chip
- **Datum/WP:** 21.11.2026, WP-110 §3.4, WP-111, WP-113.
- **Entscheidung:** Kommentare zu Diff-Zeilen speichert der Server je Eintrag (`entries/<id>/review.json`,
  `ReviewStore`, `schemaVersion` 1, höchstens `LIMITS.reviewCommentsMax`). Sie stehen in `SessionDetail.review` und
  ändern sich nur über die Ops `review.upsert` und `review.remove` (nicht über `detail.patch`). Befehle
  `review.add` (Server vergibt die ID `rc_…`), `review.update` (Text, Anker, Zustand `open`/`stale`), `review.remove`,
  `review.markSent`. Verankert über Pfad, Seite, Zeile(n) und Zitat; verschiebt sich der Diff, sucht `text-anchor` das
  Zitat neu, sonst wird der Kommentar `stale` (bleibt sichtbar). „An Claude senden“ baut eine nummerierte Liste wie
  `plan-feedback.ts` und legt sie als Paste-Chip in den Composer; danach `markSent`.
- **Begründung:** Gespeichert auf dem Server sind die Kommentare in allen Fenstern und über „Mehrere Rechner“ gleich;
  Ops statt Patch vermeiden, dass ein Fenster die ganze Liste überschreibt. Der Paste-Chip braucht keinen neuen
  Contract und lässt den Nutzer ergänzen.
- **Folgen:** Ein Gesprächswechsel (`conversation.reset`) behält die Kommentare.

## ADR-255 – Volltextsuche ohne Index
- **Datum/WP:** 21.11.2026, WP-110 §3.6, WP-112, WP-115.
- **Entscheidung:** `search.query {text, includeArchived, includeToolOutput}` scannt in einem Worker-Thread die eigenen
  Transkript-Logs, Titel, Turn-Fazits und Pläne dieses Rechners; Groß-/Kleinschreibung egal, höchstens
  `LIMITS.searchHitsMax` Treffer, neueste zuerst, Ausschnitt mit Fundstellen. Die Antwort kommt im Ack (kein
  Ergebnis-Push, kein `search.cancel`): eine neuere Anfrage desselben Fensters beendet die ältere mit
  `SEARCH_FAILED {reason: 'superseded'}`. Ein Treffer lädt die Einträge um sich herum über `transcript.loadAround`
  (`TranscriptStore.readAround`). Sessions anderer Rechner fragt das Fenster bei jedem verbundenen Rechner mit
  `HostState.features.search`.
- **Begründung:** Ein Index kostet Platz, Pflege und Migration; für die erwartete Menge reicht ein Scan mit Grenze und
  Abbruch. Antwort im Ack hält das Protokoll klein.
- **Folgen:** Bei sehr vielen Logs langsamer; ein Index bleibt ein späterer Schritt.

## ADR-256 – Elicitation als Entscheidung
- **Datum/WP:** 21.11.2026, WP-110 §3.8, WP-112, WP-116.
- **Entscheidung:** Das SdkBackend setzt `onElicitation`; jede Anfrage wird eine Entscheidung der Art `elicitation`
  (nicht-modal wie Freigaben, Status `needs-answer`, eigener Zähler `decisionCounts.elicitation`, Benachrichtigung wie
  eine Frage). Formular-Modus: nur die MCP-Teilmenge (`string` mit `enum`/Format, `number`, `integer`, `boolean`,
  Pflichtfelder, Titel, Beschreibung), geprüft mit zod; sonst `unsupported` und die Karte bietet nur „Ablehnen“
  (`ELICITATION_UNSUPPORTED`). URL-Modus: nur http(s), geöffnet über den bestehenden Link-Weg. Antworten `accept`
  (mit Inhalt), `decline`, `cancel` → Ausgang `answered`, `declined`, `cancelled {reason: 'user'}`. Stop bricht offene
  Anfragen ab. Der Composer beantwortet nie eine Elicitation.
- **Begründung:** Ohne `onElicitation` lehnt das SDK jede Anfrage still ab; eine eigene Art hält Freigaben und Fragen
  unverändert.
- **Folgen:** Bis WP-116 zeigt die Entscheidungsleiste für diese Art nichts; FakeBackend-Fixtures (`elicitation`,
  `elicitationResult`) decken beide Modi ab.

## ADR-257 – 14-Tage-Regel auch für das Agent SDK
- **Datum/WP:** 26.11.2026, Nutzer; ergänzt ADR-221.
- **Entscheidung:** `@anthropic-ai/claude-agent-sdk` wird nur auf Versionen angehoben, die älter als 14 Tage sind;
  Ziel eines Upgrades ist die neueste solche Version (`docs/sdk-upgrade.md` Schritt 1). Die Ausnahme für das SDK aus
  ADR-221 entfällt, die Ausnahme für Sicherheits-Fixes (Nutzer entscheidet im Einzelfall) gilt auch hier. Die Regel gilt
  nur für Parallax: das installierte `claude` aktualisiert sich weiter selbst, und der Kurz-Check `/claude-update`
  übernimmt das CLI-Profil weiter für die installierte Version. Dependabot lässt das SDK weiter aus.
- **Begründung:** Das SDK bringt Parallax selbst mit (Installer und Update laden genau die gepinnte Version), es gehört
  damit zur Lieferkette wie jede andere Abhängigkeit. Das CLI-Profil hält dagegen nur fest, dass das ohnehin laufende
  `claude` passt, und bringt keinen fremden Code mit.
- **Folgen:** Parallax liegt beim SDK mindestens 14 Tage hinter der neuesten Version; das installierte `claude` ist
  meist neuer als `claudeCodeVersion` des SDK (die Versionsregel C.7 verlangt nur `>=`).

## ADR-258 – Favoriten: eigene Liste in den Einstellungen, Sofortstart mit Wiederverwenden
- **Datum/WP:** 01.12.2026, WP-119 (Plan vom Nutzer freigegeben).
- **Entscheidung:** Häufig genutzte Verzeichnisse sind Favoriten: `settings.favorites` (geordnet, höchstens 30) mit Ordner,
  Name, Symbol (Slug) oder 1–2 Buchstaben, Farbe (`PROFILE_COLORS`) und optional Profil, gespeichert auf dem Rechner des
  Ordners. Ein Klick startet sofort eine Session; eine noch unbenutzte Session des Ordners mit demselben Profil wird
  stattdessen wieder gezeigt, wenn sie ist wie eine neue (Modus, Modell, Aufwand, Fast Mode, Remote Control); ist etwas
  zu entscheiden (Worktree-Standard des Projekts laut git, Profil nicht nutzbar), öffnet sich „Neue Session“ vorausgefüllt. Icon und Name ersetzen Ordnersymbol und Pfad an der Gruppe; die Sortierung bleibt.
  `HostState.features.favorites` sagt, ob ein Rechner das Feld kennt; Ändern auf einem anderen Rechner braucht die Stufe
  „Verwalten“. Kein neuer Befehl, `PROTOCOL_VERSION` bleibt 8.
- **Begründung:** Ein eigenes Feld statt `settings.projects`: Dort stehen nur Git-Wurzeln, es gibt keine Reihenfolge, und
  ein älterer steuernder Rechner würde beim Speichern der Projekte die neuen Felder löschen. Das Symbol ist ein Slug
  statt eines Enums, damit ein unbekanntes Symbol einer neueren Version zum Ordner wird und `settings.json` gültig bleibt.
  Wiederverwenden statt Nachfragen: Der Sofortstart soll ein Klick bleiben, und Fehlklicks sollen nichts anhäufen.
- **Folgen:** Eine ältere Version verliert die Favoriten beim nächsten Speichern der Einstellungen. Alt+Umschalt+Ziffer
  gehört der App, auch im Terminal-Tab – aber nur, soweit es an dem Platz einen Favoriten gibt.

## ADR-259 – Kopplungen laufen ab
- **Datum/WP:** 01.12.2026, WP-120 (Nutzer), normativ WP-76 §B.15.1.
- **Entscheidung:** Eine Kopplung gilt höchstens 90 Tage ab dem Koppeln und endet nach 30 Tagen ohne Verbindung. Nutzung
  verlängert nur die 30 Tage. Der freigebende Rechner setzt das durch, beide warnen 7 Tage vorher. Keine Rotation, nicht
  einstellbar; die Werte stehen nur in `LIMITS`.
- **Begründung:** Ein Ablauf begrenzt den Schaden unbemerkt kopierter Schlüssel. Eine Rotation verlängert sie dagegen für
  den, der sie kopiert hat, und braucht einen Ablauf zum Wechsel beider Seiten ohne Aussperren.
- **Folgen:** Spätestens alle 90 Tage ist ein neuer Code nötig, vor Ort am freigebenden Rechner.

## ADR-260 – Jedes Kopplungsfenster erzeugt einen neuen Identitätsschlüssel
- **Datum/WP:** 01.12.2026, WP-120 (Nutzer), normativ WP-76 §B.15.2; ergänzt §B.8.
- **Entscheidung:** `remoteAccess.pair` hebt eine bestehende Kopplung auf (nur mit `replace`, die UI fragt nach) und erneuert die
  Identität des freigebenden Rechners, bevor sich das Fenster öffnet. Der steuernde Rechner erzeugt seinen Schlüssel schon
  bisher je Kopplung.
- **Begründung:** So hat jede Kopplung auf beiden Seiten frische Schlüssel. Bei Ablauf und Missbrauch sofort zu erneuern,
  würde einem gerade abwesenden steuernden Rechner „aufgehoben“ als „fremder Schlüssel“ zeigen.
- **Folgen:** Schon das Öffnen eines Fensters beendet die bestehende Kopplung (bisher erst der Erfolg). Der Abgleich „gleicher
  Pin = derselbe Rechner“ beim Hinzufügen greift nicht mehr; gleiche Adresse und Port verweisen auf „Neu koppeln“.

## ADR-261 – Klon-Erkennung je Prozess statt Bindung an die Adresse
- **Datum/WP:** 01.12.2026, WP-120 (Nutzer), normativ WP-76 §B.15.5.
- **Entscheidung:** Jeder Prozess des steuernden Rechners hat je Kopplung eine zufällige Kennung, die nur im Speicher steht; der
  Hash ist vor der ersten Verbindung gespeichert. Der freigebende Rechner führt die Hashes geordnet: eine neue Kennung löst
  die vorige ab; meldet sich eine abgelöste auf einer neuen Verbindung, leben zwei Prozesse. Der steuernde Rechner erkennt
  fremde Kennungen in der Liste der Gegenseite. Keine Bindung an IP-Adressen; Wechsel werden protokolliert und gezeigt.
- **Begründung:** Steuernde Rechner wechseln ihre Adresse. Die Kennung erkennt eine Kopie der Schlüsseldateien unabhängig vom
  Netz, gleichzeitig und nachträglich, ohne den Verbindungsbeweis zu ändern. Ein Ping an die ältere Verbindung bräuchte Fristen
  und Sonderfälle; die Ablösung braucht keine.
- **Folgen:** Eine Kopie hat bei verbundenem steuerndem Rechner etwa 2 s Zugriff. Eine zurückgespielte Sicherung des steuernden
  Rechners gilt als Kopie.

## ADR-262 – Missbrauch löscht sofort, Not-Aus beendet die Arbeit
- **Datum/WP:** 01.12.2026, WP-120 (Nutzer), normativ WP-76 §B.15.3 und §B.15.6.
- **Entscheidung:** Falsches Geheimnis mit richtigem Schlüssel, zwei lebende Kennungen und eine vom steuernden Rechner gemeldete
  fremde Kennung heben die Kopplung sofort auf und beenden alle Claude-Prozesse (`stopWork`). Beim Aufheben von Hand ist der
  Not-Aus eine Option. Anonyme Versuche, Zeitüberschreitungen und Schreibfehler löschen nie.
- **Begründung:** Ein Zähler je Adresse ließe jeden, der den Port erreicht, die Kopplung löschen. Wer den Schlüssel hat und das
  Geheimnis nicht, ist nie der Nutzer. Prozesse werden beendet statt geschlossen: die CLI arbeitet nach einem sanften
  Schließen wartende Prompts noch ab.
- **Folgen:** Wer den privaten Schlüssel des steuernden Rechners hat, kann die Kopplung löschen (fail closed).

## ADR-263 – Eigene Sicherheitsdateien, Entfernen wird nachgeholt
- **Datum/WP:** 01.12.2026, WP-120 (Nutzer), normativ WP-76 §B.15.4 und §B.15.7.
- **Entscheidung:** Sicherheitsereignisse (180 Tage), Kennungen und Hinweise liegen auf dem freigebenden Rechner in
  `remote/security.json`; bekannte Kennungen, Hinweise und offene Entfernungen auf dem steuernden in `hosts-security.json`. Ein
  nicht bestätigtes „Entfernen“ behält Schlüssel und Pin nur dafür und wird nachgeholt, bis es gelingt, verworfen wird oder
  die Kopplung ohnehin abgelaufen ist.
- **Begründung:** Fremde können so keine wichtigen Einträge verdrängen, und eine ältere Version streicht beim Speichern
  keine neuen Felder.
- **Folgen:** Bis zum Nachholen blockiert ein offenes Entfernen den Wechsel der Rolle (ADR-224).

## ADR-264 – Stufe „Verwalten“ bleibt aus der Ferne uneingeschränkt
- **Datum/WP:** 02.12.2026, WP-120 §5 (Nutzer), betrifft WP-76 §B.13 und §B.15.8.
- **Entscheidung:** Die Stufe „Verwalten“ darf weiter Port und Adresse des freigebenden Rechners ändern und eine ältere
  signierte Version einspielen. Nichts davon wird für den Fernzugang gesperrt.
- **Begründung:** Ein Rechner ohne Desktop lässt sich nur so verwalten, und eine Shell auf dem Rechner, die es auf jeder Stufe
  gibt, kann dasselbe.
- **Folgen:** Eine Kopie mit dieser Stufe kann sich der Erkennung durch den steuernden Rechner entziehen; das steht als
  Restrisiko in §B.15.8. Wer das nicht will, koppelt mit „Steuern“.

## ADR-265 – Neue Basis für das Start-Budget (Stand Dezember 2026)
- **Datum/WP:** 02.12.2026, Nutzer (Liste der offenen Punkte, „wir können die Basis anheben, ich möchte nichts
  nachladen“), Koordinator.
- **Entscheidung:** `scripts/bundle-budget.ts` misst ab jetzt gegen `ea27dc4` (Abhängigkeiten Dezember 2026: `index`
  378 876 B, Start-Chunks 1 162 208 B roh bzw. 353 097 B gzip, 25 Dateien) statt gegen `755f607` (ADR-223). Das erlaubte
  Wachstum bleibt +10 kB roh für `index` und für die Summe der Start-Chunks. Teile der Oberfläche werden dafür nicht
  nachträglich lazy geladen.
- **Begründung:** Gegen `755f607` lag der Start nach Ausbau 1, Favoriten und der Kopplungssicherheit bei +253 587 B roh
  (+77 368 B gzip), `index` bei +119 388 B. Die App lädt vom eigenen Rechner; diese Größe ist für die Ladezeit
  unkritisch, und der Nutzer will keine Teile nachladen. Die Regel „nur das Nötigste in den Start-Chunk“ gilt weiter für
  neue Features.
- **Folgen:** Das Budget ist ab hier wieder eine Bremse für Wachstum; eine weitere Basis gibt es nur per ADR.

## ADR-266 – Context in Prozent bis zum Autocompact, Farbe nach Modellfenster und Autocompact
- **Datum/WP:** 02.12.2026, WP-126 §2, Nutzerwunsch („% bis zum Autocompact … 90 % vom Compact-Fenster eher gelb,
  90 % vom gesamten Contextfenster rot“; kombinierte Regel gewählt, Zahlen vom Koordinator geprüft und vorgeschlagen).
- **Entscheidung:** Seitenleiste, Kopfzeile und Composer zeigen den Context als Prozent bis zum Autocompact (ohne
  bekannten Autocompact: Prozent des Modellfensters), die Tooltips weiter die Tokens. Farbe: rot ab 90 % des
  Modellfensters, gelb ab 50 % des Modellfensters oder ab 85 % bis zum Autocompact, sonst neutral. Das Symbol
  „Autocompact bald“ gilt ab 85 %. Ersetzt die Farbregel aus WP-63 §1.4 (50/80 % des Fensters, Autocompact nur als
  Symbol).
- **Begründung:** Die Tokens sagen in der Übersicht wenig; wie nah der Autocompact ist, sagt der Prozentwert. Die Farbe
  soll trotzdem wiedergeben, wie voll das Modellfenster ist, und Rot muss nach Gelb kommen – auch beim
  Standard-Autocompact (967K von 1M). Die Schwellen samt Rechnung stehen in WP-126 §2.
- **Folgen:** Ein kleines Compact-Fenster (Profil) färbt kurz vor dem Autocompact gelb, rot wird es dort nie; beim
  Standard-Autocompact ist eine Session ab der Hälfte des Fensters gelb.

## ADR-267 – Seitenleiste: Context als Linie, „Wartet“ springt, Textfilter auf Abruf
- **Datum/WP:** 02.12.2026, WP-126 §6, Nutzerwunsch („Seitenleiste noch nicht aufgeräumt … Context-Balken rechts …
  Effort mal da, mal nicht da“; aus drei Mocks Variante C gewählt).
- **Entscheidung:** In der Session-Zeile steht der Context-Wert rechtsbündig an fester Stelle, der Füllstand ist eine
  feine Linie am unteren Rand der Session; der Aufwand steht nur noch im Tooltip und in der Kopfzeile; der Platz des
  Ungelesen-Punkts ist immer frei. „Wartet auf dich (n)“ geht im Filterknopf „Wartet“ auf (Wartefarbe, Zahl, jeder Klick
  filtert und springt zur nächsten wartenden Session). Das Textfeld des Filters erscheint nur über die Lupe oder beim
  Lostippen in der Liste. Anzahl und „+“ der Gruppenköpfe erscheinen beim Überfahren. Die Abo-Limits stehen in einer
  Zeile je Konto, die Reset-Zeiten im Tooltip.
- **Begründung:** Werte an fester Stelle lassen sich untereinander vergleichen; ein Merkmal, das nur manchmal erscheint,
  wirkt zufällig. Weniger Leisten über der ersten Session und ruhige Köpfe lassen mehr Platz für die Sessions; nichts
  geht verloren, weil alles Entfallene im Tooltip, über Alt+N oder beim Überfahren erreichbar bleibt.
- **Folgen:** Wer auf „Wartet“ klickt, sieht danach nur noch Wartende, bis er „Alle“ wählt; eine beantwortete Session
  verschwindet aus dieser Ansicht. Die Reset-Zeit der Limits sieht man erst im Tooltip.

## ADR-268 – cross-spawn-Lücke bis 12.12.2026 von der Audit-Prüfung ausgenommen
- **Datum/WP:** 02.12.2026, Release 2.2.0, `docs/wp/DEPS-2026-12.md` §3; Entscheidung des Nutzers („Ausnahme bis 12.12.“).
- **Entscheidung:** `pnpm-workspace.yaml` führt GHSA-ghv9-86vm-4v8m (`cross-spawn` 7.0.x, kritisch) unter
  `auditConfig.ignoreGhsas`. Das gilt für die Release-CI, den wöchentlichen Audit und `pnpm audit` vor dem Release –
  nur für diese eine Lücke. Am 12.12.2026 wird `cross-spawn` nach der 14-Tage-Regel aktualisiert und der Eintrag entfernt.
- **Begründung:** Die Lücke ist in Parallax nicht erreichbar (im MCP-SDK lädt nur `client/stdio.js` `cross-spawn`, weder
  das Agent SDK noch Parallax laden es). Der Fix ist erst wenige Tage alt (ADR-257: 14 Tage); 2.1.0 enthält dieselbe
  Version, ein Release mit ihr verschlechtert also nichts. Ein Fix vor Ablauf der 14 Tage wurde abgelehnt.
- **Folgen:** Bis zum 12.12. meldet `pnpm audit` diese Lücke nicht; GitHub (Dependabot #14) zeigt sie weiter. Jede neue
  Lücke hält Release und Audit weiter auf.

## ADR-269 – Ordner-Icons ohne Favorit und eigene Bilder als Blobs
- **Datum/WP:** 02.12.2026, WP-128, Nutzerwunsch („Icons aus Dateien … nur eine fixe Liste reicht nicht“; „für ein
  Verzeichnis ein Icon und Farbe, auch wenn es kein Favorit ist … Rechtsklick“). Ändert den Ausschluss eigener Bilder
  aus ADR-258.
- **Entscheidung:** Ein Ordner-Icon ist ein Favorit ohne Kachel: eigene Liste `settings.folderIcons` (Favorit ohne
  Profil, höchstens 100) neben `settings.favorites`; ein Ordner steht in höchstens einer der beiden. Angelegt wird es
  über „Ordner-Icon…“ im Menü des Gruppenkopfs, der Session und der Kopfzeile; der Dialog ist derselbe wie für
  Favoriten, ein Schalter „In der Favoritenleiste“ wechselt zwischen beiden. Ein eigenes Bild (`favorite.image`) ist
  eine Blob-ID auf dem Rechner des Ordners: Der Browser rechnet die Datei auf höchstens 128 px in ein PNG (kleine Icons
  ganzzahlig ohne Glättung vergrößert, große Ergebnisse als WebP, höchstens 256 KB) und lädt es über den vorhandenen
  Anhang-Weg hoch; angezeigt wird es über `/api/blob/:id`. Das Bild ersetzt Symbol bzw. Buchstaben und die Farbe; lädt
  es nicht, gelten diese.
- **Begründung:** Eine eigene Liste statt eines Merkmals am Favoriten lässt die Obergrenze und die Bedeutung von
  `favorites` (Leiste, Alt+Umschalt+1…9) unverändert; eine ältere Version auf einem gekoppelten Rechner bekommt keine
  Einträge ohne Kachel in ihre Leiste. Ein Dialog für beides, weil das Aussehen dasselbe ist und der Weg vom
  Ordner-Icon zum Favoriten ein Schalter sein soll. Blobs statt Daten-URLs in den Einstellungen, weil `host.state` jede
  Änderung an alle Fenster schickt; der Blob-Speicher, das Hochladen samt Prüfung und der Vermittler zu anderen Rechnern
  sind schon da (kein neuer Befehl, keine neue Route). Rastern im Browser, weil dort jedes Format dekodiert werden kann,
  das er anzeigt (auch ICO und SVG), und der Server nur geprüfte Bildtypen speichert.
- **Folgen:** Bilder bleiben im Blob-Speicher liegen, wenn das Icon wechselt (wie Anhänge; klein). Eine ältere Version
  verliert `folderIcons` und Bilder beim nächsten Speichern der Einstellungen; ein älterer Client mit „Verwalten“
  schickt Favoriten ohne Bild zurück. Ein Ordner-Icon startet nichts; wer den Sofortstart will, legt den Schalter um.

## ADR-270 – Context-Anzeige: Modellfenster aus `modelUsage`, nicht aus `rawMaxTokens`
- **Datum/WP:** 02.12.2026, fix/kontext-modellfenster, Nutzerbefund („312.7K of 367K until autocompact · model 400K“
  bei Opus 5.5 mit 1M; Claude-Einstellung `modelSettings[…].autoCompactWindow: 400000`).
- **Entscheidung:** `ContextGauge.maxTokens` ist das Fenster des Modells: das Profilfenster (C.1) gewinnt, sonst
  `modelUsage[model].contextWindow` der Ergebnisse, sonst wie bisher `rawMaxTokens` von `getContextUsage`. Der Normalizer
  gibt die Fenster jedes `result` als `turn_result.contextWindows` weiter; die Engine sammelt sie je Eintrag (über alle
  Prozesse) und reicht sie an Messung und Schätzung. Gesucht wird das Modell der Messung bzw. Schätzung: genauer
  Schlüssel, sonst ohne Groß-/Kleinschreibung und ohne `[1m]`-Endung. Ein Modellfenster unter `rawMaxTokens` gilt nicht
  (die CLI kappt ihr Fenster nur nach unten). Die Kategorien der Aufschlüsselung bleiben, wie die CLI sie zählt.
- **Begründung:** CLI 2.1.333 setzt `maxTokens = rawMaxTokens = min(Modellfenster, autoCompactWindow)` und die
  Autocompact-Schwelle darunter (400K → 367K); `modelUsage[model].contextWindow` bleibt das Fenster des Modells. Die
  Anzeige „Modell …“ und die Farbe (ADR-266: Gefahr ab 90 % des Modellfensters) brauchen das echte Fenster, die Leiste
  läuft weiter bis zur Schwelle der CLI. Ohne gemeldetes Fenster (älteres CLI, Gateway-Modell, noch kein Ergebnis im
  Prozess) bleibt der bisherige Wert der Rückfall.
- **Folgen:** Bis zum ersten Ergebnis eines Modells zeigt die Anzeige das Fenster der CLI. Das FakeBackend meldet in
  seinen Ergebnissen das Fenster seiner Messung (200K), wie ein CLI ohne `autoCompactWindow`.

## ADR-271 – HTML im Viewer als Seite: Sandbox mit eigenem Ursprung, nichts aus dem Netz
- **Datum/WP:** 03.12.2026, WP-129, Nutzerbefund (HTML aus `SendUserFile` lässt sich in der Claude-App ansehen, in
  Parallax nicht). Ergänzt ADR-142 (Text immer als `text/plain`).
- **Entscheidung:** `/api/file` liefert eine `.html`/`.htm`-Textdatei mit `view=html` als `text/html; charset=utf-8`
  aus, ganz (bis `LIMITS.fileBinaryBytes`), mit `FILE_HTML_CSP` (`sandbox allow-scripts`, `default-src 'none'`,
  Skripte/Styles/Bilder/Schriften/Medien nur inline, `data:` und `blob:`, kein `connect-src`, `frame-ancestors 'self'`,
  `form-action 'none'`, `base-uri 'none'`) und `X-Frame-Options: SAMEORIGIN`. Der Viewer zeigt die Seite in einem
  `<iframe sandbox="allow-scripts">` als Ansicht „Gerendert“ neben „Quelltext“. Nennt die Seite Inhalte aus dem
  Internet, sagt ein Hinweis, dass Teile fehlen können. Der Vermittler reicht `view` weiter und lässt `text/html` nur
  für `view=html` durch. Die Zugriffsliste (ADR-141) gilt unverändert.
- **Begründung:** Claude schickt HTML gerade für Berichte, Diagramme und kleine Werkzeuge; als Quelltext sind sie
  wertlos. Skripte müssen laufen, sonst fehlen Diagramme und Interaktion. Ohne `allow-same-origin` (im Attribut und in
  der CSP, damit es auch im eigenen Tab gilt) hat die Seite einen undurchsichtigen Ursprung: kein Zugriff auf das DOM
  von Parallax, das Cookie, den Speicher oder die API. Ohne Netz kann eine Seite nichts nachladen und nichts
  hinausschicken; das ist die strengere Wahl gegenüber der Claude-App, passt aber zur Regel „nichts aus dem Internet
  laden“.
- **Folgen:** Seiten mit CDN-Skripten oder Webfonts sehen unvollständig aus (Hinweis). Eine CSP verbietet dem Rahmen
  nicht, sich selbst wegzunavigieren (Link, `location = …`, Meta-Refresh), und das neue Dokument trüge sie nicht: Der
  Viewer zählt deshalb die Ladevorgänge des Rahmens, ab dem zweiten verschwindet er und ein Hinweis bietet „Seite neu
  laden“. Die Anfrage der Navigation selbst geht dabei noch hinaus (sie verrät nur, dass die Seite geöffnet wurde);
  Pop-ups und die Navigation des App-Fensters sperrt die Sandbox. „Mit Standardprogramm öffnen“ bleibt für HTML aus
  (ADR-144).

## ADR-272 – Gesendete Dateien im Session-Index (`sent`) und als eigene Karte
- **Datum/WP:** 03.12.2026, WP-129.
- **Entscheidung:** `SendUserFile` und `Artifact` mit Aktion `publish` tragen ihre Dateien mit der neuen Art `sent` in
  den Session-Index ein (Pfade aus der Eingabe und aus dem Ergebnis der CLI, `<Pfad> → file_uuid: …`). Im Transkript
  sind beide eine eigene Karte, auch in der kompakten Ansicht nie in einer Schrittgruppe; ebenso `PushNotification`.
  Ein Renderer kann seine eigene Zeile mit `rowFor(item)` auf passende Aufrufe beschränken.
- **Begründung:** Die Dateien liegen oft außerhalb des Projekts (Scratch-Ordner der CLI); ohne Eintrag im Index lehnte
  der Viewer sie ab (ADR-141). Was Claude ausdrücklich dem Nutzer gibt, ist ein Ergebnis und kein Arbeitsschritt.
  Das Ergebnis der CLI nennt die absoluten Pfade auch dann, wenn die Eingabe relativ war.
- **Folgen:** `SESSION_FILES_SCHEMA_VERSION` 1 → 2: Die Migration setzt `backfilled: false`, damit der Index die
  Transkripte bestehender Sessions einmal neu liest und früher gesendete Dateien findet (bekannte Einträge zählen nicht
  doppelt). Eine ältere Version hält eine Datei v2 für neuer und führt den Index nur im Speicher, statt sie in
  Quarantäne zu legen. Die Freigabe ist so eng wie bei gelesenen Dateien: genau die gesendeten Pfade.

## ADR-273 – HTML im Standardprogramm
- **Datum/WP:** 03.12.2026, WP-130, Entscheidung des Nutzers (Folgefrage WP-129 §7.1). Ändert die Liste aus ADR-144
  und den letzten Satz von ADR-271.
- **Entscheidung:** `DEFAULT_PROGRAM_EXTENSIONS` um `html` und `htm`. „Mit Standardprogramm öffnen“ steht damit im Kopf
  des Viewers, im Kontextmenü eines Verweises, im Hinweis auf Internet-Inhalte und im Hinweis „Seite wollte eine andere
  Adresse öffnen“ der HTML-Vorschau (ADR-271).
- **Begründung:** Die Vorschau lädt nichts aus dem Netz und öffnet keine Links; wer die ganze Seite sehen will, braucht
  den Browser. Der Start bleibt ein Nutzerklick über `spawnGui`/`explorer.exe` mit Prüfung der Endung am angefragten
  und am aufgelösten Pfad.
- **Folgen:** Die Seite läuft im Browser als lokale Datei mit dessen Regeln (Netz erlaubt, Zugriff auf andere Dateien je
  nach Browser gesperrt). `.hta`, `.xhtml`, `.svg` und Skriptdateien bleiben ausgeschlossen.

## ADR-274 – Nachrichten von Claude als Benachrichtigung (`message`)
- **Datum/WP:** 03.12.2026, WP-130, Entscheidung des Nutzers (Folgefrage WP-129 §7.2).
- **Entscheidung:** Neue Benachrichtigungsart `message` („Nachricht von Claude“) mit eigenem Schalter für Toast und Ton
  (Standard: an, Klang `ping`). Sie entsteht, wenn ein `PushNotification`-Aufruf oder ein `SendUserFile` mit
  `status: 'proactive'` des Hauptagenten ohne Fehler fertig ist – einmal je Aufruf. `notify.notification.body` trägt
  den Text als zweite Zeile (höchstens `LIMITS.notificationBodyChars` = 300 Zeichen, eine Zeile): bei `PushNotification`
  die Nachricht, bei einer Datei die erste Zeile der Beschriftung, sonst die Dateinamen. Kanal, Filter („Nicht stören“,
  Schalter, stummgeschaltete Projekte) und der Wächter des steuernden Rechners gelten wie bei Statuswechseln
  (`routeMessageNotification`).
- **Begründung:** Beide Werkzeuge sind Claudes ausdrücklicher Weg, den Nutzer zu erreichen, wenn er weg ist; die CLI
  zeigt unter dem SDK keine eigene Meldung. Ein `SendUserFile` mit `status: 'normal'` antwortet auf eine Bitte – das
  Ende des Zuges meldet sich ohnehin.
- **Folgen:** Das Urteil der CLI im Ergebnis („nicht gesendet: der Nutzer ist am Terminal“) zählt nicht; in Parallax
  entscheidet die Präsenz der Fenster (zeigt ein fokussiertes Fenster die Session, kommt nichts). Wurde die Nachricht
  ohne Filter zugestellt, entfällt das „fertig“ desselben Zuges: es trüge denselben Tag und ersetzte sie in Windows und
  Chrome, obwohl die Nachricht mehr sagt. Ist `message` abgeschaltet, kommt „fertig“ wie bisher. Der Text kommt von
  Claude: der Windows-Toast setzt ihn nur als Textknoten, unter Linux maskiert `lib/toast.ts` das Markup des
  Benachrichtigungsdienstes (`&`, `<`, `>`), die Web-UI nimmt ihn als `t()`-Parameter. Die 300 Zeichen zählen wie das
  Schema in UTF-16-Einheiten, gekürzt wird nie mitten in einem Ersatzpaar. Ein älteres Fenster ohne `message` im Patch
  der Einstellungen bekommt den Standard.

## ADR-275 – Parallax folgt dem Arbeitsordner der CLI (`Entry.workDir`)
- **Datum/WP:** 03.12.2026, WP-130, Entscheidung des Nutzers (Folgefrage WP-129 §7.3).
- **Entscheidung:** `Entry.workDir` (und `SessionSummary.workDir`) hält den Worktree, in den die CLI mit `EnterWorktree`
  gewechselt ist; null = `cwd`. Quelle ist das Live-Ergebnis von `EnterWorktree` (`worktreePath`); `ExitWorktree`
  setzt null. `system/init` jedes Zuges bestätigt: meldet die CLI wieder `cwd` (Resume im Worktree verweigert,
  Worktree weg), endet `workDir`; ein anderer Ordner dort ändert nichts (ein `cd` in Bash ist kein Wechsel). Es folgen
  dem Arbeitsordner (`effectiveCwd`): Dateizugriff und `files.project` (der Worktree ist die Wurzel `cwd`, der
  Startordner bleibt zusätzliche Wurzel), Git (Status, Diff, Commit; Diff-Basis = Merge-Basis von `Entry.baseSha` und
  `HEAD`, nie gespeichert), Branch und HEAD-Wache, neue Shells im Terminal und „Shell im Ordner öffnen“, relative
  Verweise im Transkript und im Dateien-Panel. Die Kopfzeile zeigt den Worktree neben dem Startordner.
- **Begründung:** Arbeitet Claude in einem Worktree, zeigten Änderungen, Branch und Dateien sonst den Startordner.
  Start, Resume, externe Konsole, Claude im Terminal und Worktree-Skripte bleiben auf `Entry.cwd`: die CLI betritt den
  Worktree beim Resume selbst und verweigert einen Start aus ihm heraus. Gruppierung, Favoriten, Projekte und
  Stummschaltung hängen weiter an `cwd`/`worktree`.
- **Folgen:** Ein `ExitWorktree` in Arbeit lässt die HEAD-Wache los, damit Windows den Ordner löschen kann – vom ersten
  Stand des Aufrufs bis zu seinem Ergebnis, dem Ende des Zuges oder des Prozesses. Ist der Worktree verschwunden (außerhalb
  eines Zuges entfernt, `git worktree remove` in Bash), fällt die nächste Branch-Abfrage auf `cwd` zurück, sobald
  `checkCwd` ihn eindeutig verwirft (fehlt, kein Ordner, unsicherer Pfad); andere Fehler lassen `workDir` stehen. Eine Shell,
  die der Nutzer im Worktree offen hat, kann das Löschen durch die CLI verhindern. Relative Pfade älterer Einträge
  lösen sich nach dem Wechsel im Worktree auf. Live bestätigt (03.12.2026, CLI 2.1.333, WP-131): `init.cwd` meldet
  nach `EnterWorktree` den Worktree, nach `ExitWorktree` den Startordner; `ExitWorktree remove` löscht den Ordner, während
  Parallax ihn beobachtet.

## ADR-276 – Befunde eines Reviews als Karte (`ReportFindings`)
- **Datum/WP:** 03.12.2026, WP-131, Entscheidung des Nutzers (Folgefrage WP-129 §7.4).
- **Entscheidung:** `ReportFindings` bekommt eine eigene Karte im Transkript, immer sichtbar (nie in einer
  Schrittgruppe, auch in der kompakten Ansicht): Titel mit Anzahl („Review: 2 Befunde“, „keine Befunde“), Aufwand
  (`level`) und bei einer Meldung nach Korrekturen die Ergebnisse („Behoben 2 · Übersprungen 1“); je Befund Schwere,
  Ergebnis und Urteil als Badges, die Kurzfassung als Überschrift, die Datei als Chip an der Zeile (relativ zum
  Arbeitsordner der Session, ADR-275), die volle Aussage und der Fehlerfall. Über sieben Befunde zeigt die Karte die
  ersten fünf und einen Knopf für alle. Quelle ist die Eingabe (im Verlauf fehlt das strukturierte Ergebnis, A.3); jedes
  Feld tolerant, unbekannte Werte erscheinen wörtlich. `Workflow` bleibt ein gewöhnlicher Schritt.
- **Begründung:** Die Beschreibung des Werkzeugs verlangt von Claude, die Befunde nicht zusätzlich als Text zu schreiben
  – ohne Karte stünden sie nur im eingeklappten Schritt. `Workflow` startet viele Subagenten und hat eigene Phasen;
  eine Karte dafür lohnt erst, wenn Parallax Workflows auch steuert.
- **Folgen:** Rein in der Web-UI (`features/transcript`), kein Contract. Die Live-Form (Ergebnis `1 finding reported.`,
  aufgeschobenes Werkzeug) steht in `docs/sdk-findings.md`, Nachtrag 03.12.2026.

## ADR-290 – Plan sicher freigeben: Nachfrage bei Ungesendetem, „Umsetzen mit Hinweisen“ als `editedPlan`
- **Datum/WP:** 03.12.2026, WP-140 §1 (`feature/plan-workflow`), abgestimmt mit dem Nutzer am 03.12.2026. Hebt die
  Ausnahme „keine Freigabe mit Anmerkungen“ aus WP-93 auf und ergänzt ADR-234.
- **Entscheidung:**
  - „Umsetzen“ der Live-Karte (Hauptknopf, `Mod+Enter`, Modus aus dem Menü, frischer Kontext) fragt nach, wenn beim
    Klick Anmerkungen der offenen Version oder Text im Nachrichtenfeld dieses Fensters vorliegen: ein **nicht modales
    Popover am Knopf** mit „Weiter planen mit N Anmerkungen“ (Fokus), „Umsetzen mit Hinweisen“ und „Verwerfen und
    umsetzen“. Ohne Ungesendetes antwortet der Knopf wie bisher sofort. Die abgelaufene Karte fragt nicht.
  - **„Umsetzen mit Hinweisen“** schickt `editedPlan` = Plan unverändert + `---` + Abschnitt „Hinweise zur Umsetzung“
    (Einleitung: bei Widerspruch gehen die Hinweise vor; Einträge wie im Feedback, Streichen als „Diese Stelle
    weglassen“; „Allgemein“ mit dem Nachrichtenfeld). Grenze `LIMITS.planChars`; Texte in `common.planHints`.
  - Der Server behält die Anmerkungen im Record bei `plan_revised` **und** bei `plan_approved` mit `edited: true`;
    der Versionsstatus heißt dann „Freigegeben mit Hinweisen“ und zeigt sie lesend. Keine Schemaänderung.
  - Das Feedback von „Weiter planen“ bittet mit Anmerkungen, nur die betroffenen Stellen zu ändern und vor dem neuen
    Plan je Nummer zu melden. Der Plan-Tab zeigt den genauen Text vorab („Rückmeldung ansehen“, auch „Als Hinweise“)
    und kopiert den Markdown der angezeigten Version.
- **Begründung:**
  - Ein Klick auf „Umsetzen“ verwarf bisher still, was der Nutzer angemerkt oder getippt hatte. Eine Nachfrage nur in
    diesem Fall hält den schnellen Weg ohne Anmerkungen unverändert und macht den Verlust zur bewussten Wahl.
  - `editedPlan` ist der vorhandene Weg, auf dem die CLI einen geänderten Plan übernimmt (`updatedInput.plan`; beim
    frischen Kontext der erste Prompt) – kein neuer Befehl, kein neues Feld. Der Plan bleibt als Präfix unverändert, die
    Hinweise stehen sichtbar dahinter, und die Einleitung löst Widersprüche eindeutig auf.
  - Popover statt Dialog: Die Leiste bleibt bedienbar (nicht modale Entscheidungen), Escape und ein Klick daneben
    schließen ohne Antwort. Das Popover öffnet nur nach einem bewussten Klick bzw. `Mod+Enter` auf der scharfen Karte,
    darum lösen darin auch Enter und Leertaste aus (Tastatur); gesperrt ist es wie die Karte beim Senden und offline.
  - Die Anmerkungen im Record bei `edited` zeigen später, mit welchen Hinweisen umgesetzt wurde; ohne Änderung des Plans
    wurde nichts mitgeschickt, sie fallen weg wie bisher.
- **Folgen:** Der Plan-Tab hat weiter keinen eigenen Knopf „Umsetzen“; die Anmerkungen aus Tab, inline und Karte
  liegen in einer Liste je Entscheidung, darum fragt die Karte für alle Orte. „Fortsetzen und umsetzen“ der abgelaufenen
  Karte übernimmt weiterhin kein `editedPlan`. Ob Claude die Rückmeldung je Nummer und die Hinweise befolgt, klärt die
  Live-Prüfung des Koordinators.
- **Nachtrag (Review, 03.12.2026):**
  - „Weiter planen“ und „Umsetzen mit Hinweisen“ warten, bis keine Änderung der Anmerkungen dieses Fensters mehr
    unterwegs ist (`whenPlanAnnotationsSaved`, höchstens 10 s, sonst `COMMAND_TIMEOUT` im Popover bzw. als Notice). Der
    Client baut Feedback und Hinweise aus seiner Überlagerung, der Server speichert seine Liste im Record – so stimmen
    beide überein; eine abgelehnte Änderung fällt vor dem Senden weg.
  - Scheitert der Start des frischen Kontexts erst nach dem Auflösen (ein Startfehler, keine der Prüfungen davor, kein
    Verbindungsfehler), sind die Hinweise mitgegangen: Das Nachrichtenfeld wird auch dann geleert.
  - **Importe aus `features/composer` sind eine bewusste Ausnahme** von „Features importieren einander nie“:
    `lib/{approve,revise}.ts` und `components/{ApproveConfirm,FeedbackPreview,PlanCard}.tsx` lesen bzw. leeren den
    Entwurf (`composer/state/drafts`) und fokussieren das Nachrichtenfeld (`composer/state/focus`). `decisions` und
    `composer` sind seit WP-16 ein Paar (gemeinsamer Besitzer, Leiste über dem Composer, Feedback mit dem
    Nachrichtentext); `eslint.config.js` erlaubt genau diese Richtung und sperrt jede andere Feature-Grenze (ADR-034).
    Ein Umzug des Entwurfsspeichers nach `src/web/state` hätte Paste-Chips (`composer/lib/pastes`), den Abgleich mit dem
    Server (WP-77, `draft-sync.ts`) und alle Composer-Tests mitgenommen – viel Risiko ohne Gewinn für Nutzer.
- **Nachtrag (Live-Prüfung, 03.12.2026):** Die Rückmeldung je Nummer ist **ein Abschnitt des überarbeiteten Plans**
  („## Zu deinen Anmerkungen“ bzw. „## On your annotations“, direkt unter dem Titel), keine Textantwort vor dem Plan.
  Zwei Läufe mit „vor dem neuen Plan melden“ bzw. „sichtbar antworten, nicht nur in Gedanken“ brachten im Plan-Modus
  keinen Text zwischen Feedback und neuem Plan; der Abschnitt im Plan wurde befolgt und steht dort, wo der Nutzer v2
  ohnehin liest (Karte, Plan-Tab, Änderungen). Titel und Zusammenfassung der Karte überspringen den Abschnitt
  (`isAnnotationStatusHeading`), auch wenn Claude ihn vor den Titel setzt.

## ADR-291 – Änderungen einer Planversion: Blockabgleich im lesbaren Plan, Status alter Anmerkungen
- **Datum/WP:** 03.12.2026, WP-140 §2 (`feature/plan-workflow`), abgestimmt mit dem Nutzer am 03.12.2026. Ergänzt
  ADR-148 (Plan-Tab, Zeilen-Diff) und ADR-234 (Anmerkungen).
- **Entscheidung:**
  - **Umfang:** „+N −M zu v(n−1)“ (Zeilen, jsdiff wie der Zeilen-Diff, derselbe Cache) an der Karte in der Leiste und
    im Kopf des Plan-Tabs, dort dazu „N Zeilen“. Immer zu v(n−1), auch wenn „Änderungen“ eine andere Basis zeigt.
  - **Lesbarer Plan:** Jede Version ab v2 wird blockweise mit v(n−1) abgeglichen (`web/lib/plan-compare.ts`, rein):
    LCS über normalisierte Blocktexte = „gleich“ (Nummern einer Liste zählen nicht), danach in jeder Lücke die Paare
    mit der besten Summe der Wort-Ähnlichkeit (Dice ≥ 0,5; Überschriften auch, wenn ein Titel den anderen enthält) in
    Reihenfolge = „geändert“, gleicher Text an anderer Stelle = „verschoben“, Rest neu bzw. entfernt. Randbalken mit
    Text (geändert gelb, neu grün, verschoben blau), entfernte Blöcke zugeklappt an ihrer Stelle.
  - **„Änderungen hervorheben“** (je Fenster, nicht gespeichert): neue Wörter geänderter Blöcke als Custom Highlight
    `plan-inserted`, entfallene als Zeile „Entfernt: …“ unter dem Block, Unverändertes abgeblendet. Der Wortdiff
    läuft über den Klartext der Blöcke (`blockPlainText`); die Spannen werden Wort für Wort auf den Text des DOM
    übertragen (`mapSpans`), damit Zusätze des Renderers (Sprachlabel eines Codeblocks) nie markiert werden.
  - **Alte Anmerkungen:** Über dem Plan (und wie bisher über dem Zeilen-Diff) stehen die Anmerkungen zu v(n−1) mit
    Status „unverändert“ (Warnfarbe, vermutlich übergangen), „geändert“ oder „entfernt“, „In vN zeigen“ und – solange
    die Version offen ist – „Übernehmen“: eine neue Anmerkung über `decision.annotatePlan` an der Gegenstelle, mit dem
    Zitat, solange der neue Block es enthält, sonst für die ganze Stelle.
  - **Vergleichsbasis:** „Änderungen“ vergleicht mit v(n−1) oder jeder älteren gespeicherten Version (`plan.read`).
- **Begründung:**
  - Blöcke statt Zeilen: Der Plan-Tab rendert und kommentiert Blöcke; ein Block ist auch die Einheit, an der eine
    Anmerkung hängt. So lassen sich der Status einer alten Anmerkung und „Übernehmen“ ohne neue Anker bestimmen.
  - Ähnliche Paare nur innerhalb der Lücken zwischen gleichen Blöcken und in Reihenfolge: keine Fehlpaarungen über
    den ganzen Plan, und die Kosten bleiben klein. Für sehr lange Pläne sind die Tabellen begrenzt (danach gierig); der
    Abgleich läuft einmal je Textpaar (Cache).
  - Kein Contract: alles entsteht im Client aus den Texten, die `plan.read`/die Entscheidung schon liefern.
- **Folgen:** Eine beantwortete Version mit Vorgänger zeigt ihren Plan jetzt immer blockweise (auch ohne
  Anmerkungen), dafür liest der Tab v(n−1) einmal mit (`plan.read`, Cache). Ein Block, der zugleich verschoben und
  geändert wurde, erscheint als neu und entfernt.

## ADR-292 – Das Wichtige zuerst: Prüfpunkte nur aus Überschriften, Antwort als Anmerkung, Gliederung mit Einklappen
- **Datum/WP:** 03.12.2026, WP-140 §3 (`feature/plan-workflow`), abgestimmt mit dem Nutzer am 03.12.2026. Ergänzt
  ADR-234 (Anmerkungen) und ADR-291 (Änderungen einer Planversion).
- **Entscheidung:**
  - **Prüfpunkte** („Zu entscheiden“, „Offene Fragen“, „Risiken“) erkennt der Client rein aus dem Plantext
    (`web/lib/plan-checkpoints.ts`): nur an **Überschriften** jeder Ebene, deren normalisierter Name (ohne Nummer,
    Emoji, Doppelpunkt, Klammerzusatz, case-insensitiv) **genau** in einer festen Namensliste (DE/EN) steht. Einträge
    sind die Listenpunkte der obersten Ebene (sonst die Absätze) bis zur nächsten Überschrift gleicher oder höherer
    Ebene; „Keine.“ zählt nicht.
  - Der Plan-Tab zeigt oben den Block „Prüfpunkte“ (zuklappbar je Fenster), die Karte statt der Zusammenfassung
    „1 Entscheidung · 2 offene Fragen · 1 Risiko“. Eine **Antwort** auf eine offene Frage ist eine gewöhnliche
    Kommentar-Anmerkung „Antwort: …“ am Block der Frage (`decision.annotatePlan`); jede Kommentar-Anmerkung dort gilt
    als Antwort. Die Freigabe bleibt frei.
  - **Gliederung** (`web/lib/plan-outline.ts`): ab drei Überschriften Sprungmarken in der klebenden Anmerkungszeile,
    bei „Breit“ mit genug Platz als Seitenleiste; zwei Ebenen ab der obersten, eine einzelne oberste Überschrift ist
    der Titel. Abschnitte klappen an ihrer Überschrift ein (Zustand der Komponente, nicht gespeichert) und zeigen dann,
    wie viele Stellen und Anmerkungen sie verbergen.
  - Die **Plan-Vorlage** (`docs/plan-vorlage.md`) ist reine Doku: ein Baustein für `~/.claude/CLAUDE.md` mit den vier
    festen Ergebnis-Abschnitten. Parallax schreibt ihn nie selbst in Claudes Einstellungen.
- **Begründung:**
  - Nur Überschriften und nur genaue Namen: Ein Wort wie „Risiken“ im Fließtext oder „Risikoanalyse“ als Titel darf
    nie einen Prüfpunkt erzeugen. Die Toleranz liegt in der Normalisierung (Nummern, Emoji, Satzzeichen, „und“/„&“),
    nicht in einer unscharfen Suche. Was nicht erkannt wird, bleibt normaler Plan – nichts geht verloren.
  - Antwort als Anmerkung statt eigenem Feld: kein Contract, und die Antwort geht auf den vorhandenen Wegen an Claude
    (Feedback von „Weiter planen“, „Umsetzen mit Hinweisen“), samt Zitat und Abschnitt der Frage.
  - Die Vorlage macht die Erkennung verlässlich, ohne Claudes Ablauf vorzugeben; Claudes Einstellungen bleiben beim
    Nutzer.
  - Prüfpunkte und Gliederung laufen einmal je Plantext (Cache), auch bei langen Plänen.
- **Folgen:** Pläne ohne passende Überschriften zeigen weder Block noch Zählung (die Karte behält die Zusammenfassung).
  Eine beantwortete Version mit Prüfpunkten oder Gliederung rendert blockweise. Das FakeBackend hat dafür
  `fake:plan-checkpoints`; ob Claude mit der Vorlage die Abschnitte zuverlässig schreibt, klärt die Live-Prüfung des
  Koordinators.

## ADR-293 – Schneller kommentieren: „Ersetzen“ als Anmerkungsart, Etiketten als vorbelegter Kommentar, Kürzel im Plan-Tab
- **Datum/WP:** 03.12.2026, WP-140 §4 (`feature/plan-workflow`), Contract vom Koordinator freigegeben. Ergänzt
  ADR-234 (Anmerkungen), ADR-290 (Hinweise) und ADR-292 (Gliederung).
- **Entscheidung:**
  - **Ersetzen** ist eine dritte Anmerkungsart (`PLAN_ANNOTATION_KINDS` + `replace`) mit eigenem Feld
    `planAnnotationSchema.replacement` (Default `''`, additiv, `PROTOCOL_VERSION` bleibt 9); `comment` ist bei `replace`
    der optionale Grund. Nur an einer Markierung, nie an einer ganzen Stelle. Der Ersatz ist Pflicht und muss sich vom
    Zitat unterscheiden; Feedback und Hinweise schreiben „Ersetze durch: „…““ (mit Grund dahinter).
  - **Etiketten** („Tests fehlen“, „Nicht im Umfang“, „Annahme prüfen“, „Beispiel nennen“, „Einfacher machen“) sind
    kein Contract: Sie öffnen den Kommentar-Editor mit vorbelegtem, bearbeitbarem Text (en/de).
  - **Ganzen Abschnitt streichen** ist keine neue Art: Das Streichen einer ganzen Überschrift mit Inhalt gilt als
    Streichen ihres Abschnitts (Ende aus der Gliederung, `struckSectionEnd`); das „+“ am Rand ist dafür ein Menü
    („Kommentieren“, „Stelle/Abschnitt streichen“, „Etikett ▸“).
  - **Kürzel** des Plan-Tabs (`J`/`K`, `C`, `D`, `?`) laufen über die Registry `shell/shortcuts` mit dem Element des
    Tabs als `scopeRef`: nur mit dem Fokus im Tab und nie in Eingabefeldern; das `?` des Tabs zeigt dessen Übersicht und
    verlinkt die Hilfe des Fensters.
- **Begründung:**
  - Ein eigenes Feld statt „Ersatz im Kommentar“: Der Ersatz bleibt für Anzeige („→ …“), Feedback und Übernahme in die
    nächste Version eindeutig, und ein Grund ist trotzdem möglich. Additiv mit Default, weil ältere Fenster neu laden,
    gekoppelte Rechner gleiche Versionen verlangen und ein Downgrade über den Schema-Hash der Stores abgesichert ist.
  - Etiketten als Text: Claude liest sie wie jeden Kommentar, der Nutzer kann sie ergänzen, und es braucht keinen
    Contract.
  - Abschnitt über die Überschrift: Gespeichert bleibt eine einzige Anmerkung; die Bedeutung ergibt sich aus dem
    unveränderlichen Plantext der Version, Feedback und Anzeige berechnen das Ende gleich.
  - Ein Bereich statt globaler Tasten: `J`, `K`, `D` kollidieren so mit keinem globalen Kürzel und nie mit Tippen.
- **Folgen:** Ein älterer Stand liest Datensätze mit `replace` nicht (Downgrade nur mit dem Backup von vor dem Update).
  Neue Etiketten sind reine Texte in `lib/plan-labels.ts` und den Wörterbüchern.
- **Nachtrag (Review, 03.12.2026):**
  - Neues Host-Flag `HostState.features.planReplace` (Default `false`, additiv, `PROTOCOL_VERSION` bleibt 9): Der
    Server meldet es; die Web-UI bietet „Ersetzen …“ und das Übernehmen einer Ersetzen-Anmerkung nur an, wenn der
    Rechner der Session es meldet – ein älterer Rechner würde `replace` als unbekannten Wert ablehnen. Vorhandene
    Ersetzen-Anmerkungen werden weiter angezeigt.
  - „Übernehmen“ weitet nie aus: Streichen und Ersetzen nur, wenn ihr Zitat im neuen Block wiedergefunden wird; nur ein
    Kommentar fällt auf die ganze Stelle zurück; ein Ersetzen wird nie zum Ersetzen einer ganzen Stelle.
  - Der Titel des Plans (einzige oberste Überschrift, wie die Gliederung sie bestimmt) ist kein Abschnitt: Streichen am
    Titel betrifft nur die Titelzeile, nie den ganzen Plan.

## ADR-294 – Gegenprüfung eines Plans: frischer, nur lesender `claude`, Befunde als Vorschläge
- **Datum/WP:** 03.12.2026, WP-141 (`feature/plan-gegenpruefung`), abgestimmt mit dem Nutzer am 03.12.2026.
- **Entscheidung:**
  - „Gegenprüfen“ (nur auf Knopfdruck, keine Automatik) startet je offener Plan-Entscheidung einen eigenen, kurzlebigen
    `claude` über `AgentBackend.reviewPlan`: Profil, Programm und Konfigurationsordner der Session, Ordner der Session,
    **kein** Verlauf (kein Resume, `persistSession: false`), keine MCP-Server, nur Read/Grep/Glob, jede
    Berechtigungsanfrage abgelehnt; Antwort als JSON nach festem Schema (`outputFormat`); Grenzen 2,00 USD, 40 Züge,
    10 min. Modell = Modell der Session, je Prüfung wählbar.
  - Der Zustand liegt als `PlanDecision.review` an der Entscheidung (eine Prüfung je Entscheidung, eine neue ersetzt
    die alte) und geht wie die Anmerkungen als `decision.upsert` an jedes Fenster; gespeichert wird er mit der offenen
    Entscheidung. Nach der Antwort behält der Record wie bisher nur die Anmerkungen – übernommene Befunde sind darunter;
    `plan.read` liefert keine Prüfung. Antworten, Zurückziehen oder Ende der Session brechen einen laufenden Lauf ab.
  - Befunde (höchstens sechs erbeten, Schwere hoch/mittel/niedrig, wörtliches Zitat aus dem Plan, Begründung) sind
    **Vorschläge**: „Übernehmen“ legt im Fenster eine normale Anmerkung an der Fundstelle an, „Verwerfen“ blendet aus;
    beides merkt der Server je Befund. Offene Befunde zählen nicht als Ungesendetes beim Umsetzen.
  - Neue Befehle `decision.reviewPlan`, `decision.cancelPlanReview`, `decision.resolvePlanFinding`, Fehlercodes
    `PLAN_REVIEW_BUSY` und `PLAN_REVIEW_FAILED {reason}`, Flag `hostFeatures.planReview`.
- **Begründung:**
  - Die Recherche nennt Übervertrauen in plausible Pläne als eigentliche Gefahr. Ein Prüfer ohne den Verlauf der
    Session übernimmt deren Annahmen nicht und prüft den Plan gegen den Code, nicht gegen das Gespräch.
  - Ein eigener Prozess statt eines Subagenten der Session: Ein Subagent bekäme den Auftrag aus dem Mund der Session
    (deren Sicht), seine Befunde flössen ungefiltert in den Plan, und die offene Plan-Entscheidung blockiert die Session
    ohnehin. Der eigene Prozess braucht keine Antwort an die Session und kein neues Protokoll zur CLI.
  - Vorschläge statt direkter Anmerkungen, weil „a reviewer that's asked to find problems will always find something“
    (Claude-Code-Doku): Der Nutzer entscheidet je Befund; die Anweisung erlaubt ausdrücklich „keine Befunde“.
  - Nur lesen und alle Anfragen ablehnen hält die Prüfung folgenlos für das Projekt; ohne `allowedTools` braucht Lesen
    außerhalb des Ordners eine Erlaubnis, und die wird abgelehnt. Die Einstellungen des Nutzers gelten wie in der Session
    (Login, Proxy, Regeln): Erlauben seine Regeln oder `additionalDirectories` mehr, liest auch der Prüfer dort; seine
    Hooks laufen – bewusst, denn Schutz-Hooks (etwa gegen das Lesen von Geheimnissen) sollen auch hier greifen. Die
    `additionalDirectories` des Profils gehen nicht mit.
- **Folgen:** Eine Prüfung kostet Tokens des Abos bzw. Kontos, sichtbar an der Prüfung (nicht in der Kostenanzeige der
  Session). Der Prüf-Prozess steht wie der Login-Prozess nicht in `processes.json`: Nach einem harten Absturz des
  Servers räumt `cleanupOrphans` ihn nicht weg; er endet dann mit seiner Antwort oder an Budget und Zügen (die Wanduhr
  von 10 min gilt nur, solange der Server läuft). Ein älterer Rechner (ohne Flag) bietet den Knopf nicht an. Live-Prüfung des Koordinators: findet der Prüfer
  einen absichtlichen Fehler, und bleibt er bei einem guten Plan ruhig?

## ADR-295 – `/exit` im Eingabefeld: archivieren und zur nächsten Session
- **Datum/WP:** 04.12.2026, WP-142 (`feature/exit-befehl`), abgestimmt mit dem Nutzer am 04.12.2026.
- **Entscheidung:**
  - `/exit` und `/quit` sind Befehle von Parallax (nicht mehr „nur im Terminal“). Sie archivieren die Session wie
    „Archivieren“ im Menü; eine Worktree-Session fragt vorher den Aufräum-Dialog.
  - Danach wählt das Fenster die Session unter ihr in der sichtbaren Seitenleiste (nach der letzten die darüber, sonst
    die Startansicht) und fokussiert deren Feld. Eine neue Session öffnet sich nicht.
  - Während eines Turns lehnt der Composer ab (Hinweis unter dem Feld); er stoppt nichts.
  - `/clear` bleibt eine neue Unterhaltung im selben Eintrag; kein automatisches Archivieren nach einer Wartezeit.
  - Umsetzung nur im Web: Shell-Anfrage `session.exit` (die Seitenleiste nimmt sie), `worktree.cleanup.onDone`; kein
    neuer Befehl, `session.setArchived` gibt es.
- **Begründung:**
  - Der Nutzer arbeitet wie in der Konsole: eine Session je Aufgabe, danach `/exit`, Rückkehr kaum. Archivieren hält die
    Seitenleiste bei dem, was läuft oder wartet, und kostet nichts: Das Archiv bleibt durchsuchbar und lässt sich
    wiederherstellen. Nur schlafen legen ließe die Liste weiter wachsen, Entfernen nähme den Rückweg.
  - Eine neue Session nach `/exit` wäre ein Kreislauf ohne Ende (Einwand des Nutzers). Der Nachbar entspricht dem
    Schließen eines Tabs; die Startansicht bleibt, wenn nichts mehr da ist.
  - Kein Abbruch eines laufenden Turns durch einen getippten Befehl – wie „Schlafen legen“ nur ohne Arbeit; der Server
    lehnt ohnehin mit `SESSION_BUSY` ab.
- **Folgen:** `/exit` nach `/clear` archiviert beide Aufgaben eines Eintrags zusammen (Titel der ersten). Ohne
  Seitenleiste (Playground ohne Navigation) sagt der Composer „/exit ist hier nicht verfügbar.“

## ADR-296 – Titel nach `/clear`: mitgenommene Titel nie automatisch übernehmen
- **Datum/WP:** 04.12.2026, WP-143 (`feature/clear-titel`), Nutzerwunsch vom 04.12.2026.
- **Entscheidung:**
  - Ein erzeugter Titel wird bei `/clear` geleert (wie bisher); ein eigener bleibt.
  - Titel der Unterhaltungen, denen die aktuelle durch Resets im selben CLI-Prozess folgt (`clear`, `plan_mode_exit`,
    `unknown`), übernimmt Parallax nie automatisch: weder aus `session_title_changed` noch aus der Session-Info
    (`customTitle`). Die Liste wird aus den gespeicherten Unterhaltungen abgeleitet, ohne neues Feld.
  - Antwortet `generateSessionTitle(persist: true)` einen solchen Titel, fragt Parallax einmal mit `persist: false` nach
    einem neuen. Ein `/rename` an das CLI geht nur mit aktiver Bridge (wie bisher beim Auto-Titel).
- **Begründung:** Das CLI übernimmt seinen Session-Titel in die neue Session (F.7, `customTitle`); ohne Filter kam der
  Titel der vorigen Aufgabe nach dem ersten oder zweiten Turn zurück. Der Vergleich mit den Titeln der Kette braucht
  keinen Live-Zustand und hält über Neustarts. Kein `/rename` nach jedem `/clear`, weil es eine Zeile im Transkript
  hinterlässt.
- **Folgen:** Bekommt eine neue Aufgabe zufällig denselben Titel wie eine frühere der Kette, bleibt sie beim
  Prompt-Titel, sofern nicht auch der zweite Versuch etwas anderes liefert. Das CLI behält ohne Bridge den alten Titel
  (`claude --resume`). Nach `/exit` hat ein Eintrag mit mehreren Aufgaben den Titel der letzten (ergänzt ADR-295,
  Folgen).

## ADR-297 – Benachrichtigungen des App-Fensters zeigt Chrome unter Windows selbst
- **Datum/WP:** 04.12.2026, WP-144 (`fix/benachrichtigung-klick` verworfen, `fix/benachrichtigung-chrome`), Fehlermeldung
  des Nutzers vom 04.12.2026; präzisiert ADR-136 (Folgen) und ADR-082.
- **Entscheidung:** Unter Windows startet der Launcher das App-Fenster mit `--disable-features=SystemNotifications`.
  Chrome zeigt die Web Notifications des Parallax-Profils dann als eigene Popups statt über das Windows-Info-Center; ihr
  Klick geht an die Seite, die ihr Fenster nach vorn holt und die Session wählt. Linux behält die
  Desktop-Benachrichtigungen. Ohne offenes Fenster gilt weiter der native Toast des Servers (ADR-082, ADR-109).
- **Begründung:**
  - Ein Klick auf Chromes Windows-Toast startet `chrome.exe` über `notification_helper.exe` ohne `--user-data-dir`; er
    landete im normalen Chrome-Profil, das die Seite ohne Anmeldung öffnete („Nicht angemeldet“). Ein bekannter,
    nicht behobener Chrome-Fehler.
  - Chromes eigener Rückfall (Message Center) ist ein Fenster des laufenden Chrome-Prozesses: Der Klick kommt im
    richtigen Profil an, und Chrome darf sein Fenster nach vorn holen. Nur ein Startschalter für das eigene Profil –
    keine Registry, kein Hilfsprozess.
  - Verworfen: das offene Fenster aus dem per `parallax:` gestarteten Launcher nach vorn holen. Windows verweigert den
    Vordergrund (live), und die Umgehungen (versteckte Konsole, vorgetäuschte Eingabe) lösen Virenscanner aus.
    Ebenso verworfen: Parallax als installierte Web-App mit `launch_handler` (viel Umbau für denselben Effekt).
- **Folgen:** Die Popups liegen nicht im Info-Center und verschwinden nach einigen Sekunden; Windows' „Nicht stören“
  gilt für sie nicht (das von Parallax schon). Der Schalter wirkt ab dem nächsten Start des Chrome-Prozesses des
  Profils. Eine Firmen-Richtlinie kann ihn überstimmen.


## ADR-298 – Viele Benachrichtigungen: ein Ton, Wichtiges zuerst
- **Datum/WP:** 04.12.2026, WP-145 (`fix/mehrere-benachrichtigungen`), Frage des Nutzers vom 04.12.2026; ergänzt ADR-109
  und ADR-297.
- **Entscheidung:**
  - Tonwünsche, die innerhalb von 120 ms eintreffen, ergeben einen Ton: den wichtigsten (Freigabe, Frage, Plan vor
    Fehler und Limit vor Fertig und Nachricht). Danach spielt 1,5 s lang nur ein wichtigerer.
  - Sind drei Popups dieses Fensters offen, schließt das Fenster vor einem neuen die unwichtigsten darunter, die
    ältesten zuerst. Die Benachrichtigung bleibt, die Session bleibt markiert.
- **Begründung:**
  - Gleichzeitige Töne summierten sich zu einem lauten, verzerrten Geräusch. 120 ms Verzögerung hört man nicht.
  - Chrome zeigt höchstens drei Popups und reiht die übrigen nach Alter ein, ohne Vorrang für Web Notifications
    (`kMaxVisiblePopupNotifications`). Drei „Fertig“-Popups ließen eine Freigabe bis zu 25 s warten.
  - Offen zählt ein Popup bis zu seinem `close`-Ereignis oder 25 s (Chromes Ablaufzeit für Web Notifications).
  - Nicht gewählt: Freigabe-Popups mit `requireInteraction` stehen lassen (Nutzerwahl).
- **Folgen:** Mehr als drei gleich wichtige Anfragen warten weiter in Chromes Schlange. Der `silent`-Wert eines Popups
  braucht die Autoplay-Antwort vor dem Ton: `primeAudio` fragt sie ab, ohne zu spielen (WP41-01).

## ADR-299 – Server einrichten per Datei, einmal je Datenordner
- **Datum/WP:** 05.12.2026, WP-146 (`feature/server-einrichtung`), Wunsch des Nutzers vom 05.12.2026; ergänzt
  ADR-264 (Stufe „Verwalten“) und WP-107 (Server-Modus).
- **Entscheidung:**
  - `parallax setup <datei.json>` setzt Profile, Projekte, Favoriten, Ordner-Symbole, die Einstellungen für den
    Serverbetrieb und die Freigabe. Der Launcher schickt die Datei an den laufenden Server
    (`POST /api/launcher/setup`, Launcher-Token). Der Server wendet sie mit denselben Befehlen an wie die
    Einstellungsseite vor Ort.
  - Einmal je Datenordner: Der Marker `setup.json` hält den Lauf fest, spätere Läufe ändern nichts. `--force` wendet
    die Datei erneut an; dann ersetzen ihre Listen die vorhandenen ganz. Profile löscht die Einrichtung nie.
  - Erst die ganze Datei prüfen, dann ändern: Ein Fehler der Prüfung ändert nichts. Das Format ist überall streng, ein
    unbekannter Schlüssel ist ein Fehler. Beim Anwenden kommt die Freigabe zuerst, weil nur sie an Ursachen scheitern
    kann, die keine Prüfung sieht (Schlüsselspeicher, belegter Port, fremde Adresse); sie nimmt sich dann selbst
    zurück. Scheitert ein späterer Schritt, bleibt das Bisherige, und es gibt keinen Marker.
  - Projekte gleicht die Einrichtung nach den Pfadregeln des Rechners ab, und eine vorhandene Schreibweise gewinnt –
    wie die Einstellungsseite.
  - Bilder in den Formaten der App (Dekodieren: ADR-300). Der Launcher bringt sie auf die gespeicherte Größe, wie
    die App im Browser (`folderImageSize`, jetzt in `@shared/model`): Größere verkleinert er mit Lanczos-3 im
    linearen Licht auf vormultipliziertem Alpha, kleine Icons vergrößert er ganzzahlig ohne Glättung. Geschrieben
    wird PNG mit dem eigenen Codec (`node:zlib`).
  - Gespeicherte Ordner-Bilder haben höchstens 256 × 256 px und 512 KB statt 128 px und 256 KB (ändert ADR-269), auch
    beim Hochladen in der App.
- **Begründung:**
  - Konfigurationswerkzeuge wie `ansible-pull` rufen bei jedem Lauf denselben Befehl auf. Einmal je Datenordner
    überschreibt keine Änderung, die danach in der App entstand; Ansible muss nichts vergleichen.
  - Der Weg über den laufenden Server statt direkt in die Dateien: Die Stores bleiben die einzige Stelle, die
    schreibt; Prüfung, Migration und Live-Aktualisierung der Fenster gelten unverändert.
  - Standard-Shell und Freigabe kann ein gekoppelter Rechner nicht setzen. Auf einem Server ohne Desktop bleibt dafür
    sonst nur der Weg über das Terminal.
  - Ein strenges Format fängt Tippfehler in Konfigurationsdateien ab, die sonst still ohne Wirkung blieben.
  - Nicht gewählt:
    - jeder Lauf gleicht ab: überschreibt Änderungen aus der App und braucht Regeln zum Löschen;
    - Bilder nur prüfen, nicht skalieren (erster Entwurf): Wunsch des Nutzers, größere Bilder anzugeben.
    - nur PNG (erster Stand, bis 2048 px): eine Sonderregel gegenüber der App (Nutzer); ersetzt durch ADR-300.
    - 128 px wie bisher: zu wenig für hohe Zoomstufen und Pixeldichten (Nutzer).
- **Folgen:**
  - Nach dem ersten Lauf wirkt eine geänderte Einrichtungsdatei erst mit `--force`.
  - Fenster-Einstellungen (Sprache, Design, Benachrichtigungen, Editor) und der Server-Port gehören nicht in die Datei.
  - Dazu für Skripte: `parallax --version`, `parallax status [--wait]`, `--wait` für `setup`/`remote`,
    `remote enable --port/--bind`. `service install` wartet auf seinen Server.

## ADR-300 – Bilder der Einrichtung in allen Formaten der App, dekodiert per WebAssembly
- **Datum/WP:** 05.12.2026, WP-146 (`feature/server-einrichtung`), Wunsch des Nutzers vom 05.12.2026 („exakt so wie
  in der GUI mit allen Formaten“); ergänzt ADR-299.
- **Entscheidung:**
  - `parallax setup` nimmt jedes Bildformat, das die App im Browser nimmt: PNG, JPEG, GIF, WebP, AVIF, BMP, ICO/CUR
    und SVG, bis 25 MB (`FOLDER_IMAGE_INPUT_MAX_BYTES`, jetzt in `@shared/model`, dieselbe Grenze wie die App). Das
    Format zählt nach den Bytes, nie nach dem Dateinamen.
  - PNG, GIF, BMP und ICO dekodiert eigener Code (`server/lib/{png,gif,bmp,ico}.ts`); JPEG, WebP und AVIF die
    WebAssembly-Builds von mozjpeg, libwebp und libavif/libaom aus `@jsquash/{jpeg,webp,avif}`; SVG `@resvg/resvg-wasm`
    (`server/lib/{imageDecode,imageFormats,wasmCodecs}.ts`). Die Decoder ruft Parallax über ihre Emscripten-Fabriken
    auf, jedes Bild in einer frischen Instanz: Die C-Bibliotheken beenden eine kaputte Datei mit `exit()`, danach ist
    eine Instanz unbrauchbar (wiederverwendet, lehnt sie gültige Dateien ab und hängt schließlich).
  - Wie der Browser: das erste Bild einer Animation (bei WebP baut Parallax es als Einzelbild nach, weil der einfache
    Decoder von libwebp Animationen ablehnt), JPEG nach seiner EXIF-Drehung, ein SVG lädt nichts von außen;
    für Text bekommt es eine Systemschrift (`lib/systemFonts.ts`: Segoe UI/Arial bzw. DejaVu, Liberation, Noto,
    Ubuntu). Ein SVG zeichnet resvg gleich in der Zielgröße von `folderImageSize` – scharf wie in der App.
  - Grenzen vor dem Dekodieren aus dem Kopf jedes Formats: höchstens 16 384 px je Kante und 50 Megapixel; nach dem
    Dekodieren noch einmal am Ergebnis.
  - Die WebAssembly-Module lädt der Launcher erst beim ersten Bild ihres Formats aus den Dateien der Pakete
    (`createRequire`, `WebAssembly.compile`), nie beim Start. Ein Modul, das nicht lädt, meldet die Einrichtung je
    Bild als „cannot be decoded here“, nicht als kaputtes Bild.
  - Release: die Encoder der jSquash-Pakete bleiben draußen (`scripts/release/files.ts`, rund 8 MB); `release-pack`
    prüft, dass die vier `.wasm`-Dateien im Paket liegen. MPL-2.0 ist für `@resvg/resvg-wasm` allein erlaubt
    (`PACKAGE_NOTICES` in `scripts/release/notices.ts`); `THIRD_PARTY_NOTICES.md` nennt, was die WebAssembly-Dateien
    enthalten, mit Lizenztexten und Quellen.
- **Begründung:**
  - Die App nimmt jedes Format des Browsers. Eine Einrichtungsdatei, die nur PNG nimmt, wäre eine Sonderregel, und
    man müsste Bilder vorher umwandeln (Nutzer).
  - WebAssembly statt nativer Bibliotheken: dieselben Dateien unter Windows und Linux, keine Binaries je Plattform,
    kein Compiler bei der Installation. Die Codecs sind die bewährten C- bzw. Rust-Bibliotheken.
  - GIF, BMP und ICO sind einfach genug für eigenen Code; ein Paket je Format brächte mehr Abhängigkeiten als
    Nutzen.
  - MPL-2.0 ist eine schwache Copyleft-Lizenz je Datei: Parallax liefert resvg-wasm unverändert aus, der Quelltext
    ist öffentlich, die Hinweise nennen ihn.
  - Nicht gewählt:
    - nur PNG (erster Stand): Sonderregel gegenüber der App;
    - `sharp` (libvips): native Binaries je Plattform, deutlich größer, Lizenz LGPL für libvips;
    - Chrome headless zum Dekodieren: ein Server ohne Desktop hat oft kein Chrome;
    - Formate per Paket aus reinem JavaScript (`jpeg-js`, `omggif` …): kein AVIF, mehr Pakete, langsamer.
- **Folgen:**
  - Vier neue Laufzeit-Abhängigkeiten (`@jsquash/avif`, `@jsquash/jpeg`, `@jsquash/webp`, `@resvg/resvg-wasm`, dazu
    `wasm-feature-detect`), rund 4 MB mehr im Release-Paket.
  - Ein SVG mit Text sieht je nach vorhandener Systemschrift etwas anders aus; ohne passende Schrift bleibt der Text
    weg, der Rest wird gezeichnet.
  - AVIF mit Drehung im Container (`irot`/`imir`) wird nicht gedreht; Chrome dreht es.
  - JPEG im CMYK-Farbraum lehnt die Einrichtung mit einem Hinweis ab (libjpeg liefert dafür kein RGB); die App nimmt
    es.


## ADR-301 – Kopfzeile: Tasks als Chips, feste Breiten, Container-Queries
- **Datum/WP:** 05.12.2026, WP-147 (`feature/kopfzeile`), Entscheidung des Nutzers nach Mockups; ergänzt ADR-042 und
  WP-71.
- **Entscheidung:**
  - Die laufenden und fehlgeschlagenen Tasks einer Session stehen als Chips in der Kopfzeile: Art-Symbol, Name,
    Laufzeit. Hover oder Fokus zeigt Details mit dem aktuellen Schritt (`TaskInfo.activity` aus
    `task_progress.description`), ein Klick zeigt den Task im Task-Panel.
    - Was nicht passt, liegt hinter „+N“. Passt kein Chip, steht eine Zähler-Pille da.
    - Fehlgeschlagene stehen rot vorn, bis das Task-Panel sie gezeigt hat, höchstens eine Stunde.
  - Der Knopf „Aufgaben“ zählt nur offene To-dos.
  - Keine Zahl der Kopfzeile ändert ihre Breite mit einer neuen Ziffer (reservierte Breiten).
  - Der Titel gibt zuletzt nach: erst die Pfade, dann die Chips („+N“, Pille), dann der Titel (gestaffeltes
    `flex-shrink` 10^8 / 10^5 / 1).
  - Modell und Effort stehen nur im Composer, der Modus in der Kopfzeile nur bei Abweichung vom normalen, die
    CLI-Version nur, wenn sie zu alt ist.
  - Was erscheint, richtet sich nach der Breite der Leiste (Container-Queries), nicht nach der des Fensters.
- **Begründung:**
  - Was im Hintergrund läuft und wie weit es ist, ist für den Nutzer die wichtigste Information der Kopfzeile. Ein
    Zähler je Art sagte nicht, welcher Agent was tut und wie lange schon.
  - Springende Nachbarn bei 9 → 10 sind Unruhe ohne Information.
  - Modell und Modus standen dreimal auf dem Bildschirm.
  - Die Breite der Leiste hängt vom Seitenpanel und der Seitenleiste ab, nicht nur vom Fenster.
  - Chips sind Knöpfe in der Statuszeile: ADR-042 hält die Picker aus dem Kopf. Ein Chip ist ein Status mit Sprung
    zum Task-Panel, kein Picker.
  - Nicht gewählt:
    - eine eigene Zeile unter der Kopfzeile (kostet in jeder Session Höhe, auch ohne Tasks);
    - nur die Pille (sagt nicht, welcher Agent was tut);
    - „hängt“ nach einer Pause (ein langer Werkzeugaufruf meldet nichts – darum „Seit … keine Aktivität“).
- **Folgen:**
  - Contract additiv: `TaskInfo.activity`/`activityAt` (Default `null`), `TASK_ACTIVITY_MAX`. `PROTOCOL_VERSION`
    bleibt 9, keine Migration.
  - Neue Bausteine: `src/web/shell/header-tasks/`, `@web/lib/{header-tasks,elapsed}`, `@web/state/task-seen`,
    `@web/ui/hover-card`.
  - Fokus-Anfrage des Task-Tabs in `shell/side-panel/state.ts`.
  - Das Task-Panel zeigt Fehler zuerst und eine Stunde lang.
  - Tests und E2E, die Modell, Effort, CLI-Version oder die Task-Zähler in der Kopfzeile prüften, prüfen jetzt den
    Composer bzw. die Chips.

## ADR-302 – Wächter-Toast still, wenn ein Fenster die Meldung schon hat; eine Liste offener Punkte
- **Datum/WP:** 05.12.2026, WP-148/WP-150 (`feature/backlog`), Entscheidung des Nutzers; ergänzt ADR-122 und ADR-211.
- **Entscheidung:**
  - Schickt der freigebende Rechner eine Benachrichtigung an ein Fenster und dieselbe an den Wächter des steuernden
    Rechners, trägt die Kopie an den Wächter `windowNotified: true`. Der steuernde Rechner zeigt den Toast dann still;
    den Ton spielt das Fenster (wie ADR-122 für den eigenen Rechner).
  - Offene Follow-ups, Prüfungen und zurückgestellte Ideen stehen nur noch in `docs/backlog.md`; Erledigtes wird dort
    gelöscht, Gestrichenes bleibt mit Datum und Grund.
- **Begründung:**
  - Ein Fenster ohne Erlaubnis für Web-Benachrichtigungen bekommt den Hinweis im Fenster mit Ton, und der Wächter-Toast
    spielte denselben Ton noch einmal (WP-81, Randfall). Der steuernde Server sieht nicht, was seine Fenster bekommen –
    nur der freigebende Server weiß es, also trägt die Meldung die Angabe.
  - Die Follow-up-Abschnitte von rund 80 WP-Dokumenten waren nicht mehr zu überblicken, einige längst erledigt.
- **Folgen:**
  - Contract additiv (`notify.notification.windowNotified`, Default `false`); das Web wertet das Feld nicht aus.
  - Weitere additive Felder für WP-149…152 in `docs/wp/WP-148.md` §4.
  - Die Abschnitte in `docs/wp/*` bleiben als Geschichte; offen ist, was in `docs/backlog.md` steht.

## ADR-303 – cross-spawn 7.1.2 vor Ablauf der 14 Tage
- **Datum/WP:** 06.12.2026, Release 2.4.0, `docs/wp/DEPS-2026-12.md` §3. Entscheidung des Nutzers nach der Regel für
  Sicherheits-Fixes (ADR-257): „cross-spawn jetzt vorziehen“. Löst ADR-268 ab.
- **Entscheidung:** `cross-spawn` geht von 7.0.6 auf 7.1.2 (vom 29.11.2026). Damit sind drei Lücken behoben:
  GHSA-ghv9-86vm-4v8m (kritisch), GHSA-m6qr-m48x-3xhh und GHSA-w3gc-668g-rf8f (beide hoch). Die Audit-Ausnahme aus
  ADR-268 entfällt, `pnpm-workspace.yaml` hat kein `auditConfig` mehr.
- **Begründung:**
  - Alle drei Lücken stecken im Release-Paket, sind in Parallax aber nicht erreichbar.
  - Die Release-CI (`pnpm audit --prod --audit-level high`) hielt 2.4.0 an den zwei hohen Lücken auf. Zur Wahl standen
    eine erweiterte Ausnahme, ein Release erst am 13.12. und das vorgezogene Update. Der Nutzer wählte das Update.
  - Der Fix war 8 Tage alt, und 7.1.2 bringt kein neues Paket mit.
- **Folgen:**
  - Die Release-CI ist ohne Ausnahme grün. Der wöchentliche Audit bleibt bis zum Update von `minimatch` (ab 15.12.2026,
    niedrig) rot.
  - Die 14-Tage-Regel gilt sonst unverändert.

## ADR-304 – Terminal im Seitenpanel ist der Hauptweg der Konsole (Nachtrag zu ADR-238/239)
- **Datum/WP:** 06.12.2026, WP-153 (`feature/terminal-zugang`), Wunsch und Entscheidungen des Nutzers.
- **Entscheidung:**
  - Der Konsolen-Knopf der Kopfzeile schaltet mit seinem Hauptklick den Terminal-Tab des Seitenpanels ein und aus
    (`aria-pressed` wie die Panel-Knöpfe). Ohne Terminal startet das Panel die Standard-Shell.
  - Sein Pfeil-Menü bietet „Neues Terminal im Panel“ mit jeder Shell, „Als Fenster öffnen ▸“ (Fenster wie in ADR-238)
    und die Konsolen-Einstellungen.
  - Der Knopf erscheint, sobald ein Terminal oder ein Shell-Fenster möglich ist. Fehlt beides, gibt es keinen Knopf.
    Ohne Pseudokonsole öffnet der Hauptklick wie bisher ein Fenster.
  - Alt+T öffnet das Terminal und fokussiert es wie bisher, aus dem Terminal führt es zurück ins Eingabefeld. Neu: Im
    Leerzustand startet Alt+T die Standard-Shell.
  - Neu ist Alt+Umschalt+T: Es öffnet immer ein weiteres Terminal mit der Standard-Shell. Alt+K öffnet weiter ein
    Fenster.
  - „+“ der Terminal-Leiste ist ein Split-Knopf: Der Klick startet die Standard-Shell, der Pfeil bietet die übrigen
    Shells an.
  - In den Session-Menüs steht „Terminal im Panel“ vor „Shell als Fenster öffnen“ (vorher „Shell im Ordner öffnen“).
- **Begründung:**
  - Der Hauptklick auf das Fenster stammt aus der Zeit vor dem eingebetteten Terminal. Der Nutzer arbeitet meist im
    Terminal-Tab.
  - Andere Werkzeuge (VS Code, JetBrains, Zed, Cursor 3, Werkzeuge für parallele Agenten) trennen „zeigen/ausblenden“
    von „neues Terminal“ und bieten „+“ als Split-Knopf an. Cursor 3 hat beides vermischt und musste es wieder trennen.
- **Folgen:**
  - Keine Contract-Änderung. Die Anfrage an das Panel läuft im Web über einen Store in
    `shell/navigation/session-actions.tsx` (`requestTerminalOpen`). Eine Anfrage vor der ersten Terminal-Liste ersetzt
    das automatische erste Terminal.
  - Ein Zähler laufender Shells am Knopf ist zurückgestellt; er bräuchte die Anzahl in der Session-Übersicht.

## ADR-305 – Aufgaben-Übersicht: nur echte Tasks, die ganze Unterhaltung, Filter (Nachtrag zu ADR-149/150, ADR-158, ADR-301)
- **Datum/WP:** 06.12.2026, WP-154 (`feature/tasks-uebersicht`), Wunsch und Entscheidungen des Nutzers.
- **Entscheidung:**
  - Vordergrund-Shells (`local_bash`, `isBackgrounded: false`) sind keine Tasks, auch nicht die des Haupt-Agenten und
    auch nicht, solange sie laufen. Erst wenn eine Quelle sie in den Hintergrund legt (Task-Update, Tool-Call
    `background`, Hintergrundliste des Servers), werden sie zur Zeile. Das gilt für das eine Modell `@shared/tasks`,
    also für Panel, Chips der Kopfzeile und `SessionSummary.runningTasks`.
  - Das Panel behält jeden Task der Unterhaltung; die Zeitfenster (beendete 10 Minuten, fehlgeschlagene eine Stunde
    zuerst) entfallen. Oben „Läuft“, darunter „Beendet“ (neueste zuerst, einklappbar). Fehlgeschlagene stehen in der
    Zeitfolge, rot markiert.
  - Filter-Chips nach Status (Alle · Laufend · Fehler · Fertig) und Art (ab zwei Arten), mit Anzahl, je Session.
  - Jede Karte zeigt ihren Platz im Transkript („Im Transkript zeigen“) und bei Shells den Befehl. Eine Zusammenfassung,
    die nur die Beschreibung wiederholt, fällt weg.
  - Die roten Chips der Kopfzeile bleiben wie in ADR-301: bis der Nutzer den Task im Panel gesehen hat, höchstens eine
    Stunde.
- **Begründung:**
  - Die CLI meldet jeden Bash- und PowerShell-Aufruf als Task. Sie liefert dafür weder Ausgabedatei noch Exit-Code und
    als Zusammenfassung die Beschreibung. Ein Exit-Code ungleich 0 hieß „fehlgeschlagen“ und stand eine Stunde rot oben.
  - Zeitfenster ohne Anzeige wirken wie zufälliges Verschwinden.
- **Folgen:**
  - `TaskRow` hat neu `itemId` und `command` (berechnet, nicht auf dem Draht, kein Persistenz-Schema).
  - Einen hängenden Vordergrund-Befehl beendet nur der Stopp des Turns oder „In den Hintergrund“. Danach hat er einen
    eigenen Stopp im Panel.

## ADR-306 – Einen Task stoppt man nur über „…“ im Task-Panel (Nachtrag zu ADR-149, ADR-301, ADR-305)
- **Datum/WP:** 06.12.2026, WP-155 (`feature/task-stop-menu`), Wunsch des Nutzers.
- **Entscheidung:**
  - „Stoppen“ für einen einzelnen Task gibt es nur noch im Menü „…“ seiner Karte im Task-Panel.
  - Auf der Karte selbst, in der Detailkarte eines Chips der Kopfzeile und in der Agent-Karte des Transkripts gibt es
    keinen Stopp-Knopf mehr.
  - „Alle stoppen“ (mit Rückfrage) und der Stopp des Turns im Eingabefeld bleiben.
- **Begründung:** Der Nutzer stoppt einzelne Tasks praktisch nie. Ein direkter Knopf, zumal auf einer Karte, die schon
  beim Überfahren öffnet, lädt zum Fehlklick ein, und ein gestoppter Agent ist verloren.
- **Folgen:** Stoppen braucht zwei gezielte Klicks. Die Stopp-Logik (`stopTask` aus `@web/state/tasks`) nutzen nur noch
  das Panel und „Alle stoppen“.

## ADR-307 – Mindestalter 4 statt 14 Tage, von pnpm durchgesetzt (ändert ADR-221 und ADR-257)
- **Datum/WP:** 07.12.2026, Entscheidung des Nutzers.
- **Entscheidung:**
  - Neue Versionen von Abhängigkeiten (npm, GitHub Actions, Agent SDK) nur, wenn sie älter als **4 Tage** sind.
  - `pnpm-workspace.yaml` setzt `minimumReleaseAge: 5760` ausdrücklich. Damit ist `minimumReleaseAgeStrict` an: pnpm
    verweigert jüngere Versionen bei `add`/`update`, statt sie still unter `minimumReleaseAgeExclude` einzutragen, und
    jeder `pnpm install` (auch `--frozen-lockfile` in CI und Release) prüft alle Einträge im Lockfile
    (`ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`). Der Zusatz `--config.minimumReleaseAge=20160` und die Gegenprobe des
    Lockfiles per Skript entfallen.
  - Dependabot: `cooldown` 4 Tage für npm und Actions.
  - Sicherheits-Fixes mit Schwere hoch oder kritisch vor Ablauf der 4 Tage weiter nur nach Entscheidung des Nutzers im
    Einzelfall; ein freigegebener Fix steht als `name@version` unter `minimumReleaseAgeExclude` (mit ADR) und wird nach
    Ablauf der 4 Tage wieder entfernt.
  - Ausgenommen bleiben wie bisher das installierte `claude` und das CLI-Profil (`/claude-update`).
- **Begründung:**
  - Die Regel schützt vor frisch veröffentlichten, verseuchten Versionen (gekaperte Konten, sich selbst verbreitende
    Würmer). Solche Versionen wurden bisher binnen Stunden bis etwa zwei Tagen entdeckt und zurückgezogen. 4 Tage decken
    das samt dem 72-Stunden-Fenster ab, in dem npm-Pakete zurückgezogen werden können, und schließen auch über ein
    Wochenende mindestens zwei Arbeitstage ein.
  - Darüber hinaus bringt jeder Tag kaum mehr Schutz: Was länger unentdeckt bleibt, bleibt meist viel länger unentdeckt.
    Die Kosten wachsen dagegen mit: wartende Sicherheits-Fixes und Audit-Ausnahmen (ADR-268, ADR-303), ein Agent SDK weit
    hinter dem `claude`, das sich selbst aktualisiert.
  - Gegen die Verbreitung über Install-Skripte schützen weiter `allowBuilds` (nur esbuild) und `strictDepBuilds`, dazu
    `blockExoticSubdeps`, der feste Lockfile und Actions per Commit-SHA.
  - Fest in der Konfiguration greift die Regel bei jedem Befehl und jedem Install, nicht nur bei einem Lauf mit dem
    richtigen Zusatz. WP-00 hatte `minimumReleaseAge` bewusst nicht gesetzt, weil das die Strenge einschaltet; genau die
    ist hier gewollt, und der bisherige Zusatz auf der Befehlszeile schaltete sie ebenfalls ein.
- **Folgen:**
  - Ein `pnpm install` braucht für die Prüfung die Registry (bei Offline-Betrieb die zwischengespeicherten Metadaten).
  - Ein Dependabot-PR mit einer zu jungen transitiven Version fällt in der CI auf, statt erst beim Übernehmen.
  - minimatch 11.0.10 (30.11.2026) ist damit schon zulässig (Backlog).

## ADR-308 – Startfehler mit Grund, wirksamer Berechtigungsmodus (Nachtrag zu C.5)
- **Datum/WP:** 07.12.2026, WP-156 (Koordinator, vom Nutzer beauftragt).
- **Entscheidung:**
  - `buildEnv` setzt für jeden Start `CLAUDE_CODE_STARTUP_FAILURE_RESULTS=1`. Damit endet jeder bekannte Startfehler mit
    einem Ergebnis samt `startup_failure_reason`, nicht nur mit stderr.
  - Neue Fehlercodes `CLAUDE_TERMS_PENDING` (beide `consumer_terms_*`, Link auf claude.ai als `params.url`) und
    `CLAUDE_RESUME_NOT_FOUND`; `sideload_flags_disabled` → `CLAUDE_ORG_POLICY`. Weitere Gründe bekommen eigene Texte über
    `errorReasons.CLAUDE_STARTUP_FAILED`, keinen eigenen Code.
  - Der Link kommt nur aus dem Text der CLI und nur, wenn er https auf `claude.ai` (oder einer Subdomain) zeigt; die UI
    öffnet ihn über den einen Weg für externe Links.
  - Port: `AgentSession.setPermissionMode` liefert den wirksamen Modus (`PermissionMode | null`). Der Eintrag zeigt ihn
    statt des gewünschten.
- **Begründung:**
  - Ohne die Variable griff die Zuordnung der Startgründe zu Codes fast nie; der Nutzer sah „Prozess unerwartet beendet“
    statt der Abhilfe.
  - Ein eigener Code lohnt nur, wo die Abhilfe eine eigene Handlung ist (Bedingungen annehmen, Unterhaltung fehlt). Für
    seltene Gründe reicht ein Text je Grund.
  - Zeigt die UI einen Modus, der nicht gilt, entscheidet der Nutzer auf falscher Grundlage, etwa bei „Berechtigungen
    umgehen“ gegen eine Richtlinie.

## ADR-309 – `systemd-creds --user` auf Ubuntu 26.04 bestätigt, CI-Job als Gate (Nachtrag zu ADR-242)
- **Datum/WP:** 07.12.2026, WP-157 (Koordinator, vom Nutzer beauftragt).
- **Entscheidung:**
  - Ubuntu 26.04 ohne Desktop nutzt für „Mehrere Rechner“ `systemd-creds --user`. Die Bedingung aus ADR-242 („sobald die
    CI es bestätigt“) ist erfüllt: systemd 259, Ver- und Entschlüsseln als Benutzer ohne Rechte.
  - Der Datei-Rückfall `--key-store=file` bleibt nur für 24.04 ohne Desktop.
  - Der CI-Job `systemd-creds` ist ein Gate (ohne `continue-on-error`). Er prüft Parallax' eigenen Speicher und die
    Auswahl des Plattform-Speichers gegen das echte Werkzeug (`scripts/linux/creds-check.ts`).
- **Begründung:**
  - Der Code wählte `systemd-creds` schon vorher automatisch. Es fehlte nur der Nachweis, dass er auf 26.04 mit genau
    den Aufrufen von Parallax funktioniert.
  - Ein Gate meldet sofort, wenn eine neue systemd-Version oder ein neues Image das Verhalten ändert.


## ADR-310 – Prompt-Vorschläge standardmäßig an (ändert ADR-117)
- **Datum/WP:** 09.12.2026, Koordinator (vom Nutzer gewünscht).
- **Entscheidung:**
  - `settings.promptSuggestions` hat den Default `true`. Neue Installationen zeigen nach jedem Turn den Vorschlag als
    grauen Text im Eingabefeld (Tab übernimmt), wie die Konsole von Claude Code.
  - Keine Migration: Ein gespeicherter Wert bleibt. Wer die Einstellungen schon einmal gespeichert hat, hat dort
    `false` stehen und schaltet die Vorschläge unter Einstellungen → Sessions selbst ein.
  - Der Hinweis unter dem Schalter nennt weiter den zusätzlichen Request je Turn.
- **Begründung:**
  - Der Nutzer will die Vorschläge ohne Umweg über die Einstellungen; die Mehrkosten nimmt er in Kauf.
  - Ein gespeichertes `false` lässt sich nicht von einer bewussten Abwahl unterscheiden. Eine Migration würde eine
    Abwahl überschreiben.


## ADR-311 – Fragen im Text erkennen (WP-159 Teil A)
- **Datum/WP:** 10.12.2026, WP-159 (Koordinator, vom Nutzer beauftragt).
- **Entscheidung:**
  - Parallax erkennt Fragen in Claudes Text mit festen Regeln (`@shared/text-questions` auf den nach `@shared/markdown`
    umgezogenen Helfern), ohne Modellaufruf: Sätze mit „?“ überall, Punkte unter Fragen-Überschriften; nicht in Code,
    Zitaten, Links. Jede erkannte Frage zählt, egal wo sie steht (Nutzer 10.12.2026), auch in Zwischentexten und
    Folge-Turns.
  - Der Server ist Quelle der Liste (`text-questions.json` je Eintrag, Cache im Registry-Eintrag): Status,
    Benachrichtigung, fremde Rechner und Fenster über 150 Items sehen dieselbe Liste. Nummern vergibt der Server je
    Fenster und verwendet sie nicht wieder.
  - Neuer Zustand `needs-text-reply` („Fragen im Text“): zählt als wartend, bleibt bis zur eigenen Nachricht oder zum
    Ausblenden; Anschauen beendet ihn nicht. Benachrichtigung als „Frage“ nur aus „Arbeitet“/„Im Hintergrund“, mit dem
    Tor von „Fertig“ und nur bei neuen Fragen.
- **Begründung:**
  - Ein Turn, der mit Fragen im Text endet, stand bisher als „Fertig“ da und wartete unbemerkt.
  - Feste Regeln sind kostenlos, sofort und nachvollziehbar; Fehlalarme sind mit einem Klick weg und abschaltbar.

## ADR-312 – Antworten auf Fragen im Text, getrennt von Claudes Fragen (WP-159 Teil A)
- **Datum/WP:** 10.12.2026, WP-159 (Koordinator, vom Nutzer beauftragt).
- **Entscheidung:**
  - „Fragen im Text“ ist ein Aufsatz von Parallax, klar getrennt von Claudes Fragen-Werkzeug (`AskUserQuestion`):
    eigener Name, eigenes Symbol (Textsuche), eigene Farbe (Türkis statt Warnfarbe), Parallax-Kennung, Unterzeile
    „Claude wartet nicht darauf“, Knopf „Als Nachricht senden“, eigener Benachrichtigungstext. Die Karte sitzt am
    Eingabefeld (Feature `composer`), nie in der Entscheidungsleiste und nie in `card-shell`.
  - Eine Karte statt Felder im Transkript; Marken im Transkript führen zur Karte. Antworten liegen beim Server; gesendet
    wird ein Block mit Zitat je Frage als normale Nachricht. Befehle kommen nie in den Block. Vor jedem Senden und vor
    `/exit` fragt Parallax nach, wenn Fragen offen sind. Markierte Stellen decken alles ohne „?“ ab.
- **Begründung:**
  - Der Nutzer will deutlich sehen, dass das nichts Claude-Internes ist: Claude hält bei seinem Werkzeug an, hier ist der
    Turn beendet und die Antwort ist eine gewöhnliche Nachricht.
  - Transkriptzeilen werden außerhalb des Sichtbereichs abgebaut; eine Karte hält Fokus, Eingabe und alle Antworten an
    einem Ort.

## ADR-313 – Durchgehen: eine Runde durch alles Wartende (WP-159 Teil B)
- **Datum/WP:** 10.12.2026, WP-159 (Koordinator, vom Nutzer beauftragt).
- **Entscheidung:**
  - Die Runde lebt nur im Fenster (`sessionStorage`); einzige Contract-Änderung ist `decisions.oldestAt`. Reihenfolge:
    erst alle Wartenden nach Wartezeit, danach Ungelesene, die nicht laufen (abschaltbar).
  - Automatisch weiter nur nach einer eigenen Aktion (`shell/own-actions.ts`), ohne Resttext im Eingabefeld und ohne
    weitere offene Entscheidung; „Weiter“ stellt eine Session zurück, bis sich bei ihr etwas ändert.
- **Begründung:**
  - Der Nutzer will einmal durch alles, ohne die nächste Session zu suchen; die Runde gehört zum Fenster, nicht zum
    Server, und braucht keinen neuen Befehl.

## ADR-314 – Neue Basis für das Start-Budget (Merge von WP-159)
- **Datum/WP:** 10.12.2026, WP-159i, Nutzer (Auswahl „Basis anheben“), Koordinator.
- **Entscheidung:** `scripts/bundle-budget.ts` misst ab jetzt gegen den Stand des Merges von WP-159 nach `main`
  (`index` 499 440 B roh / 144 449 B gzip, Start-Chunks 1 326 475 B roh / 400 729 B gzip, 26 Dateien) statt gegen
  `ea27dc4` (ADR-265). Das erlaubte Wachstum bleibt +10 kB roh für `index` und für die Summe der Start-Chunks.
- **Begründung:** Schon `main` vor WP-159 lag um 130 921 B roh (Start) bzw. 98 840 B (`index`) über `ea27dc4`; die
  Merges seit dem 02.12.2026 hatten das Budget nicht nachgezogen. WP-159 bringt weitere 33 346 B roh (Start, davon
  21 724 B `index`: Durchgehen in der Seitenleiste, Zustand der Karte, Erkennung, Texte). Wie bei ADR-265 ist die
  Größe für eine App vom eigenen Rechner unkritisch, und Teile der Oberfläche werden nicht nachträglich lazy geladen.
- **Folgen:** Das Budget ist wieder eine Bremse für Wachstum; der Koordinator prüft es bei jedem Merge nach `main`
  (nach `pnpm build`). Eine weitere Basis gibt es nur per ADR.

## ADR-315 – Geplante Sessions (WP-160)
- **Datum/WP:** 10.12.2026, WP-160 (Koordinator, vom Nutzer beauftragt; Entscheidungen des Nutzers in
  `docs/wp/WP-160.md` §10).
- **Entscheidung:**
  - Ein Plan gehört dem Rechner seines Ordners; dessen Server speichert ihn (`schedules.json`) und führt ihn aus, auch
    im Server-Modus ohne steuernden Rechner.
  - Ein Takt alle 30 s gegen die Wanduhr statt langer Timer. Die reinen Zeitregeln (`@shared/schedules`) bekommen die
    IANA-Zeitzone als Parameter: Eine Uhrzeit, die es wegen der Sommerzeit nicht gibt, verschiebt sich wie eine Uhr;
    eine doppelte läuft einmal.
  - Läufe sind normale Sessions über den Kern von `session.create`. Titel = Name des Plans, Abzeichen „Geplant“,
    mit Worktree-Option ein neuer Zweig `scheduled/<slug>-<JJJJMMTT-HHMM>`.
  - Der Modus kommt aus dem Plan, Auto ist vorbelegt. Das ist eine ausdrückliche Wahl des Nutzers je Plan, kein
    Widerspruch zu ADR-080. Parallax beantwortet nie Freigaben: Ein Lauf, der fragt, wartet wie jede Session.
  - Rechte für fremde Rechner: ansehen, ausführen, gelesen markieren ab `control`; anlegen, ändern, löschen, pausieren
    ab `manage`. Ein so angelegter Plan läuft nach dem Entkoppeln weiter; der Notaus pausiert ihn.
- **Begründung:** Der Nutzer will wiederkehrende Aufgaben ohne eigenes Zutun starten, ohne neue Sorte Session und ohne
  dass ein schlafender Rechner oder eine Zeitumstellung Termine verschiebt.

## ADR-316 – Termine, die nicht laufen (WP-160)
- **Datum/WP:** 10.12.2026, WP-160 (Koordinator; Frist 5 min und „nie nachholen“ vom Nutzer gewählt).
- **Entscheidung:**
  - Frist 5 min. Danach gilt ein Termin als verpasst und wird nie nachgeholt; je Plan und Lücke gibt es einen Eintrag
    mit Anzahl und Zeitraum, je Lücke eine Meldung für alle Pläne.
  - Write-ahead: Ein fälliger Start wird als Lauf `queued` gespeichert, bevor er beginnt. Nach einem Absturz wird so
    weder ein Lauf verloren noch doppelt gestartet.
  - Ist irgendein nicht archivierter Lauf des Plans noch aktiv (nach den echten Fakten der Session), wird der Termin
    ausgelassen.
  - Ein bekanntes Limit (abgelehnt, Reset in der Zukunft, Auslastung des eigenen Fensters ≥ 1 oder unbekannt)
    verschiebt den Start bis kurz nach dem Reset, wenn das vor dem nächsten Termin liegt, sonst wird ausgelassen.
  - Gerät ein Lauf ins Limit, setzt Parallax ihn höchstens dreimal fort. Vor jedem Fortsetzen prüft es, ob die
    Session noch im Limit steht und nichts anderes wartet.
  - Der Notaus pausiert alle Pläne.
  - Jeder Termin steht im Verlauf. Jede Abweichung kommt als eigene Nachricht `notify.schedule` (keine Session
    dahinter): verpasst gesammelt, ausgelassen nur das erste Mal je Ursache. Ton und Toast folgen der Einstellung
    „Fehler“.
  - Neue Enum-Werte (`outcome`, `reason`, Meldungsarten) nur mit Rückfall für ältere Webs oder hinter einem
    Feature-Flag (R0-16).
- **Begründung:** Termine, die nicht laufen, dürfen weder stapeln noch unbemerkt fehlen. Ein Takt gegen die Wanduhr
  erkennt den Ruhezustand. Die Fakten der Session sind die einzige verlässliche Quelle, ob ein Lauf noch aktiv ist.

## ADR-317 – Unfall-Schutz statt Wachstumsgrenze für die Start-Chunks (ersetzt ADR-314)
- **Datum/WP:** 11.12.2026, WP-160i, Nutzer (Auswahl „Durch Unfall-Schutz ersetzen“), Koordinator.
- **Entscheidung:** `scripts/bundle-budget.ts` (+10 kB roh gegen eine feste Basis, FIX-R5-F6) entfällt;
  `scripts/start-chunks.ts` zeigt die Größe der Start-Chunks nur noch an und schlägt fehl, wenn ein Start-Chunk etwas
  enthält, das lazy laden soll: ein Modul, das der Web-Code per `import('…')` lädt (aus `src/web` abgeleitet, ohne
  Tests und Playground), ein schweres Paket (Shiki, xterm, Markdown-Stapel, diff, Bild-Decoder – `HEAVY_PACKAGES` –
  oder ein per `import('paket')` geladenes) oder ein nicht-englisches Wörterbuch (ADR-153). Die Module eines Chunks
  kommen aus seiner Source-Map. Der Koordinator lässt das Skript bei jedem Merge nach `main` nach `pnpm build` laufen.
- **Begründung:** Die Basis wurde fünfmal angehoben (ADR-193, ADR-223, ADR-265, ADR-314, zuletzt für WP-160 mit
  +16 933 B roh): Jedes größere Feature bringt zu Recht Code in den Start (Contracts, Seitenleiste, Texte), die Grenze
  war damit ein Ritual. Teuer sind die Unfälle – ein statischer Import, der einen Dialog, Shiki oder xterm in den Start
  zieht (Vite warnt nur); genau die erkennt der neue Schutz ohne Pflege, weil jeder neue Lazy-Import automatisch zählt.
- **Folgen:** Keine Basis mehr, keine ADR je Feature. Was bewusst in den Start soll, bleibt ein statischer Import; was
  lazy geladen wird, darf nirgends statisch importiert werden. Neue schwere Bibliotheken kommen in `HEAVY_PACKAGES`.

## ADR-318 – Abgelehnte Aufrufe mit Kontext, die eines Subagenten in seiner Agent-Karte
- **Datum/WP:** 12.12.2026, fix/ablehnung-im-agenten, Nutzer (Auswahl „Im Agenten + Marker“), Koordinator.
- **Entscheidung:**
  - Ein `permission_denied`-Item hängt am Parent des abgelehnten Aufrufs. Die Ablehnung eines Subagenten steht also
    in seiner Agent-Karte beim Aufruf, auch wenn sie nach dem Turn-Ende kommt.
  - Der Kopf der Karte zeigt rot „N blockiert“. Ein Klick öffnet die Schritte und scrollt zur ersten Ablehnung.
  - Die Zeile nennt, wer entschieden hat (Auto-Modus, Regel, Modus …), die Uhrzeit, die Zusammenfassung des
    Aufrufs und den Grund (neues Contract-Feld `reason` = `decision_reason`, Default `null`).
  - Den Text der CLI an Claude zeigt sie nur zugeklappt („Nachricht an Claude“).
  - Alte Einträge oben nennen den Subagenten ihres Aufrufs. Es gibt keine Migration.
- **Begründung:** Ein Hintergrund-Agent arbeitet nach dem `result` weiter. Seine Ablehnung landete bisher lose unter
  dem Turn-Fuß. Sie zeigte nur „Blocked: Bash“ und den Text an das Modell, ohne Absender, Zeit oder Befehl. Alles
  andere, was ein Subagent tut, steht in seiner Karte. Der Marker hält die Ablehnung trotzdem sichtbar, wenn die
  Schritte zu sind.
- **Folgen:** Unter dem Turn-Fuß erscheinen keine Ablehnungen von Subagenten mehr. Die Zeile der Haupt-Session
  bleibt an ihrer Stelle direkt nach dem Aufruf.

## ADR-319 – Geplante Sessions, Stufe 2: einmalig, Limit-Reset, später senden, höchste Laufzeit
- **Datum/WP:** 12.12.2026, WP-161, Nutzer (Auftrag „Alles planen“, vier Entscheidungen), Koordinator.
- **Entscheidung:**
  - **Einmalige Termine** (1 min bis 365 Tage voraus) sind ein eigener Rhythmus. Nach dem Lauf ist der Plan erledigt und
    bleibt stehen, bis der Nutzer ihn löscht. Ein verpasster Termin wird nur gemeldet, nie nachgeholt.
  - **„Nach dem Limit-Reset“** ist eine Kurzwahl (Reset + 2 min), zum Termin prüft der Server neu.
  - **Extra-Nutzung:** Für geplante Läufe gilt jedes Fenster mit Auslastung ≥ 100 % und künftigem Reset als erreichtes
    Limit. Pläne starten also nie in bezahlte Extra-Nutzung. Gibt es ein Fenster `overage`, nennt der Verlauf das.
    Eigene Aktionen des Nutzers blockiert das nie.
  - **Schwelle 5-h-Fenster:** Option je Plan (50–95 %), Standard aus. Ein unbekannter oder abgelaufener Wert lässt
    starten.
  - **Nachricht später senden:** bis zu 5 je Session in `entries/<id>/later-prompts.json`, Text, Anhänge und Pastes.
    Zum Termin sendet Parallax wie „Senden“, bis 1 h zu spät. Danach, nach einem Notaus oder bei einem Fehler wird sie
    angehalten und gemeldet. Archivieren verwirft sie. Planen braucht die Stufe `manage`.
  - **Höchste Laufzeit** je Plan, Standard aus. Sie gilt nur für unbeaufsichtigte Läufe und zählt ab dem ersten
    Arbeiten; Limit-Wartezeit verschiebt sie, `/loop`-Schlaf zählt mit. Überschritten: Notaus für diese eine Session;
    die Session bleibt.
  - Dazu: Klickziel `parallax://schedules…`, Profil-Hinweis, Aufräumen der Lauf-Worktrees nur von Hand,
    `git.branches {cwd}`.
- **Begründung:**
  - Stufe 1 deckte nur Wiederkehrendes ab; die häufigsten Wünsche danach waren „einmal später“ und „wenn das Limit
    wieder frei ist“.
  - Ein hängender Lauf (`/loop`) ließ alle folgenden Termine aus. Die Grenze greift nur ohne Zutun des Nutzers, damit
    Parallax nie Arbeit abbricht, die jemand begleitet.
  - Bezahlte Extra-Nutzung soll nie ohne Absicht entstehen.
- **Folgen:** Der Planer rechnet nur über `nextDueOf`. Ein Plan-Lauf trägt `attended`, `workStartedAt`, `deadlineAt`
  und `stopped`. Geplante Nachrichten überstehen Neustarts. Ältere Webs und Rechner: ADR-320.

## ADR-320 – Stufe 2 verträglich mit älteren Webs und Rechnern
- **Datum/WP:** 12.12.2026, WP-161, Koordinator (Review K1–K3).
- **Entscheidung:**
  - Stufe 2 ergänzt nur Felder mit Default und neue Befehle. Kein bestehendes Enum wächst, außer `notify.schedule.kind`
    (`stopped`); ein älteres Web verwirft nur diese Meldung. Meldungen zu geplanten Nachrichten kommen als
    `notify.notification` (Art `error`, Feld `laterPrompt`).
  - Ein Einmal-Plan trägt zusätzlich einen Rückfall-Rhythmus in `recurrence` (wöchentlich am Wochentag zur Uhrzeit).
    Der Server liest ihn nie; er hält nur das Schema älterer Webs gültig.
  - Das Web bietet die neuen Eingaben nur an, wenn der Rechner `HostFeatures.schedulesV2` meldet.
  - Neue Eingabefelder sind `.optional()`; `save` übernimmt fehlende Felder vom bestehenden Plan.
  - Keine Schema-Migration, kein Backup.
- **Begründung:** Ein älteres Web verwirft jede Nachricht mit unbekanntem Enum-Wert. Ein neuer Rhythmus-Typ hätte dort
  den ganzen `HostState` blockiert (R0-16). Ohne Flag machte ein älterer Rechner aus „einmalig“ still „wöchentlich“;
  ohne Übernahme in `save` löschte ein älteres Web beim Bearbeiten Termin, Laufzeit und Schwelle.
- **Folgen:**
  - Ein älteres Web zeigt einen Einmal-Plan als „wöchentlich“ und einen erledigten als „kein Termin“. Das ist tragbar.
  - Rollback auf Stufe 1: Die neuen Felder werden beim Lesen verworfen. Einmal-Pläne gelten dann als wöchentlich
    (Rückfall-Rhythmus), bis der Nutzer sie löscht oder pausiert. `later-prompts.json` bleibt liegen und wird ignoriert.

## ADR-321 – ESLint mit 8 GB Heap
- **Datum/WP:** 13.12.2026, WP-161i, Koordinator.
- **Entscheidung:** `pnpm lint` startet ESLint über `node --max-old-space-size=8192 node_modules/eslint/bin/eslint.js`.
- **Begründung:** Der volle Lauf mit Typinformationen (`projectService`) brauchte vor WP-161d schon knapp 4,4 GB und
  scheiterte danach an der Standardgrenze von Node (rund 4 GB Heap) mit „heap out of memory“ – lokal und genauso in der
  CI, die `pnpm check` laufen lässt. Kein einzelner Datei-Ausreißer: jede Datei für sich lintet schnell.
- **Folgen:** Der Lauf nutzt bei Bedarf mehr Speicher (Rechner 64 GB, CI-Runner 16 GB); höchstens ein schwerer Lauf
  gleichzeitig (ADR-154) bleibt die Regel. Wächst der Bedarf weiter, ESLint in Teilläufe je Projekt teilen.

## ADR-322 – Agent SDK 0.3.341 einige Stunden vor Ablauf der 4 Tage
- **Datum/WP:** 13.12.2026, WARTUNG-2026-12 / SDK-0.3.341, Koordinator.
- **Entscheidung:** Der Nutzer lässt `@anthropic-ai/claude-agent-sdk@0.3.341` (veröffentlicht 09.12.2026 18:21 UTC)
  am 13.12.2026 nachmittags zu, rund drei Stunden bevor es 4 Tage alt ist („auf die paar Stunden kommt es nicht an“).
  `pnpm-workspace.yaml` führt dafür genau diese Version unter `minimumReleaseAgeExclude`; `minimumReleaseAge` bleibt
  unverändert, nie per `--config` abgeschwächt.
- **Begründung:** Der Weg aus ADR-307 für vorgezogene Versionen ist der Eintrag `name@version` mit ADR. Er gilt nur für
  dieses Paket in dieser Version; seine Abhängigkeiten prüft pnpm weiter gegen das Mindestalter.
- **Folgen:** Der Eintrag wird entfernt, sobald 0.3.341 4 Tage alt ist (13.12.2026 nach 18:22 UTC), danach
  `pnpm install --frozen-lockfile` als Gegenprobe.

## ADR-323 – Frage-Karte: Zeilen, „Weiter“ als Hauptknopf, Ziffern wählen
- **Datum/WP:** 14.12.2026, WP-162, Koordinator (Entwurf A + B vom Nutzer gewählt).
- **Entscheidung:** Die Optionen einer Frage sind ganze Zeilen (`@web/ui/option-row`); Ziffern 1–9 wählen eine Option
  der angezeigten Frage, solange der Fokus in der Karte und nicht in einem Textfeld liegt (`card-shell`:
  `onCardKeyDown`). Der Hauptknopf heißt „Weiter: <Frage>“, solange die angezeigte Frage beantwortet und eine andere
  offen ist, sonst „Antworten“ (gesperrt, bis alles beantwortet ist). „(Recommended)“ am Labelende ist nur Anzeige.
- **Begründung:** Wie Claude Code im Terminal (nummerierte Optionen) und ohne ausgegrauten Knopf mit Hinweistext. Die
  Schutzregel „Tippen kann nie antworten“ bleibt: Ziffern ändern nur den Entwurf, antworten tut weiter nur Klick oder
  Strg+Enter. „Weiter“ ist keine Antwort-Schaltfläche; Strg+Enter darauf tut nichts. Nach „Weiter“ steht der Fokus auf
  einer offenen Frage, „Antworten“ ist dort gesperrt – ein Doppelklick kann nicht antworten.
- **Folgen:** `QuestionDraft`/`buildQuestionAnswer` liegen in `lib/question.ts`; das Antwortformat bleibt gleich.

## ADR-324 – Abo-Limits je Anmeldung: Fingerabdruck statt E-Mail, eigener Name
- **Datum/WP:** 14.12.2026, WP-163, Koordinator (Entwurf B, Erkennung und Benennung vom Nutzer gewählt).
- **Entscheidung:** Jeder Rechner bildet aus E-Mail und Organisation von `claude auth status` je Profil einen
  Fingerabdruck (`auth.accountId`: SHA-256 über festen Kontext, E-Mail klein geschrieben und Organisation, 16
  Hex-Ziffern; nur angemeldet). Die Limit-Anzeige fasst Abo-Profile mit gleichem Fingerabdruck – auf jedem Rechner – oder
  gleichem Konfigurationsordner auf einem Rechner zu einer Anmeldung zusammen und zeigt je Anmeldung eine Zeile mit dem
  vollsten Fenster. Eine Anmeldung heißt wie ihr erstes Profil oder wie der Nutzer sie nennt (`settings.accountNames`).
- **Begründung:** Profile teilen oft eine Anmeldung (gleicher Ordner) oder dieselbe Anmeldung läuft auf mehreren Rechnern;
  ohne Kennung erschiene sie mehrfach. Gleiche Reset-Zeiten als Merkmal sind unsicher (veraltete Werte), eine Zuordnung von
  Hand ist Arbeit je Profil und Rechner, die E-Mail im Browser hebt F.17 auf. Der Fingerabdruck verrät die Adresse nicht
  und bleibt innerhalb der eigenen Parallax-Instanzen; wer die Adresse schon kennt, könnte sie bestätigen – hingenommen.
- **Folgen:** E-Mail und Organisation verlassen `authStatus.ts` weiter nie, auch nicht im Log. Ältere Server senden
  `accountId: null` – ihre Profile zählen dann nur über den Ordner. Profile, deren neueste Session ein `apiKeySource`
  außer `none` meldet, gelten als ohne Abo-Limit (alte Balken verschwinden sofort). Die Tooltips je Balken (WP-65 §1.4,
  WP-127) entfallen; Details zeigt das Panel per Klick.

## ADR-325 – Präsentationsmodus: Sperrliste je Projekt, entfernen statt verschleiern
- **Datum/WP:** 14.12.2026, WP-164, Koordinator (Sperrliste und Trennung von der Limit-Anzeige vom Nutzer gewählt).
- **Entscheidung:** `settings.presentation {active, hiddenProjects: [{hostId, path}]}` in den Einstellungen dieses
  Rechners. Markiert werden Projekte (Ordnergruppe `worktree.repoRoot ?? cwd`, auch anderer Rechner); solange der Modus an
  ist, fallen ihre Sessions aus `selectSummaryEntries` und damit aus jeder Liste und jedem Zähler, Favoriten und Pläne in
  einem markierten Ordner oder darunter ebenso; eine offene Session zeigt einen neutralen Platzhalter. Der Server behandelt
  markierte Projekte dieses Rechners wie stummgeschaltete; das Web verschluckt Meldungen ausgeblendeter Sessions und Pläne,
  und Vermittler-Toasts anderer Rechner sind während des Modus neutral. Die Abo-Limits bleiben unberührt.
- **Begründung:** Unschärfe verrät Anzahl, Länge und Status und lässt sich per Hover aufdecken; Entfernen ist sicher. Eine
  Sperrliste ist weniger Arbeit als eine Freigabeliste vor jeder Präsentation. Native Toasts kommen vom Server und tragen
  Titel bzw. Ordner – deshalb liegen die Marken auf dem Server dieses Rechners statt im Browser, und alle Fenster folgen.
  Vermittler-Toasts haben keinen Projektpfad, daher pauschal neutral.
- **Folgen:** Ausblenden und Stummschalten teilen den Filter `muted` (`isProjectSilenced`). Einstellungen → Allgemein
  zeigt die Liste der Marken nur bei ausgeschaltetem Modus. Andere Rechner zeigen auf ihrem eigenen Bildschirm weiter alles.

## ADR-326 – Keine Muster, die Virenscanner als Downloader werten
- **Datum/WP:** 19.12.2026, `fix/ohne-powershell-skripte` (Nutzer: keine Ausnahme im Virenscanner, keine Meldung eines
  Fehlalarms, sondern den Code ändern; Erkennung nie durch Verschleiern umgehen). Ergänzt ADR-229.
- **Kontext:** Ein nächtlicher Scan eines Virenscanners stufte `dist/server.js` und `dist/install.js` installierter
  Versionen heuristisch als Skript-Downloader ein und entfernte sie; Parallax startete nach dem Neustart nicht mehr. Die
  Dateien waren seit Tagen unverändert, ausgelöst hat eine neue Regel. Die Heuristik bewertet die Summe der Merkmale eines
  ganzen Bundles: Herunterladen und Entpacken (Agent SDK aus der npm-Registry, Update-Archiv) zusammen mit weiteren
  Mustern. `launcher.js` ohne diese Teile blieb unauffällig. Ein Scan, der nur meldet, auf Kopien mit entfernten Modulen
  zeigte die Bausteine, die den Ausschlag gaben.
- **Entscheidung:**
  - **Verknüpfungen** (Autostart, Startmenü) schreibt und liest der Prozess selbst im dokumentierten Shell-Link-Format
    (`lib/shellLink.ts`; die Item-ID-Liste des Ziels kommt aus shell32 `ILCreateFromPathW`). Bisher steuerte eine
    versteckte Windows PowerShell mit `-EncodedCommand` das `WScript.Shell`-Objekt. Inhalt der Verknüpfung, Marker-Regeln
    (eigene, zurückgestellte, fremde) und Fingerabdruck (ADR-229) bleiben; Dateizugriff über die Naht `ShortcutFs`.
  - **Konsolenfenster** (`claude --resume`, „Shell im Ordner öffnen“) öffnet `CreateProcessW` mit `CREATE_NEW_CONSOLE`
    über `node:ffi` (`lib/consoleWindow.ts`), mit genau der Umgebung der Spec, statt `Start-Process` in einer versteckten
    PowerShell. Ausnahme von „jeder Spawn über `spawnHidden`/`runFile`“ wie `spawnGui` (ADR-144): sichtbares Fenster
    nach einem Nutzerklick, absoluter Programmpfad, keine Shell.
  - **Start-Skripte** (`start.mjs`, `parallax.cmd`, `parallax`) erzeugt nur noch `scripts/release-pack.ts` beim Packen
    (`install/templates.ts`); sie liegen signiert unter `root/` im Paket. Installer und Update kopieren sie nur noch; eine
    Version ohne diese Dateien wird abgelehnt, bevor etwas geschrieben wird (jedes Paket seit 2.0.0 hat sie). Ein Skript,
    das Batch- und Shell-Dateien als Text mitbringt und auf die Platte schreibt, ist das Muster eines Droppers.
  - **Worker laufen als Dateien, nie aus einem String:** Der Secret-Service-Worker (libsecret über `node:ffi`) ist
    `secure/secretServiceWorker.mjs`; `scripts/build-server.ts` kopiert ihn neben die Bundles. Bisher lag er als Text im
    Bundle und startete per `eval` – eingebetteter Code, der native Bibliotheken lädt und Zeiger schreibt.
  - Nicht geändert, weil die Bundles ohne sie unauffällig sind: Windows-Toasts (PowerShell, nur auf Wunsch je Meldung),
    Entpacken mit `tar.exe`, die Blockliste der Editor-Programme und die übrigen Worker (Verlauf, Suche).
  - Vor jedem Release prüft der Koordinator die Bundles (`dist/*.js`, `dist/*.mjs`) mit einem lokal installierten
    Virenscanner, der nur meldet. Ein Fund verhindert den Release, bis das Verhalten geändert ist.
- **Begründung:** Eine Ausnahme im Virenscanner hilft nur auf einem Rechner und verdeckt das Problem für alle anderen.
  Strings zu zerlegen oder zu verschleiern wäre genau das Verhalten, das Scanner zu Recht als bösartig werten. Die
  gewählten Wege sind die, die Windows bzw. Node dafür vorsehen, und jeder ist für sich besser: kein Skript-Host, keine
  erzeugten Skripte zur Laufzeit, kein Code aus Strings.
- **Folgen:** Keine PowerShell mehr für Verknüpfungen und Konsole; `lib/powershell.ts` bleibt für Toasts und die
  Shell-Erkennung. Der Konsole fehlt die Sonderbehandlung von `PSModulePath`/`PSExecutionPolicyPreference` (R4-04),
  weil keine PowerShell mehr dazwischen steht. Ein Klon braucht nach dem Update einen neuen Build (`pnpm start` baut
  selbst), damit der Worker neben `dist/server.js` liegt.

## ADR-327 – Claude startet Parallax-Sessions über ein eigenes Werkzeug
- **Datum/WP:** 25.12.2026, WP-165 (Nutzerwunsch, Plan freigegeben). Hebt die Ablehnung von Punkt 21 in
  `docs/wp/SDK-MOEGLICHKEITEN.md` (13.11.2026, „kein Anwendungsfall“) für genau diesen Zweck auf.
- **Kontext:** Unterwegs ist nur die Claude-App da. „Starte eine neue Session“ führte zu einem `claude` in der Shell, das
  weder in Parallax noch zuverlässig in der App erscheint.
- **Entscheidung:**
  - In-Process-MCP-Server `parallax` (`createSdkMcpServer`, öffentlich) mit `list_projects` und `start_session`. Kein
    fester Projektordner: Claude leitet den Ort aus den bekannten Projekten und ihren Oberordnern ab.
  - **Nur Sessions mit Remote Control** (`Entry.remoteControlWanted`), nie Läufe eines Plans. Beim Einschalten in einer
    laufenden Session nachgereicht (`setMcpServers`); nach dem Ausschalten abgelehnt, weg ab dem nächsten Prozessstart.
  - **Rückfrage bei jedem Aufruf:** `permission_policy: always_ask` und `destructiveHint` (sonst entscheidet im Auto-Modus
    der Klassifizierer). `list_projects` liest nur und fragt nicht. Die neue Session erbt nur das Profil, nie `bypassPermissions`; höchstens 5 Starts je 10 Minuten.
  - Die neue Session hat immer Remote Control und startet auch ohne erste Nachricht einen Prozess.
- **Begründung:** Ein CLI-Befehl (`parallax new`) müsste über die Shell laufen, mit unklarer Rückfrage und Zugriff auf das
  Launcher-Token; `claude remote-control` als Dienst startet Sessions an Parallax vorbei.
- **Folgen:** `start_session` steht mit `alwaysLoad` im Prompt dieser Sessions (einige hundert Token). Ist keine
  Parallax-Session per Remote Control erreichbar, geht es von unterwegs nicht.

## ADR-328 – Fragen im Text: ein Senden-Weg, keine Nachfrage bei offenen Fragen
- **Datum/WP:** 25.12.2026, WP-166 (Nutzer: Karte klobig, Enter schickt nicht ab, eine andere Antwort muss bestätigt
  werden). Ersetzt in ADR-312 „Vor jedem Senden und vor `/exit` fragt Parallax nach, wenn Fragen offen sind“ und den
  eigenen Knopf „Als Nachricht senden“; die Trennung von Claudes Fragen-Werkzeug bleibt.
- **Entscheidung:**
  - Offene Fragen halten nie etwas auf. Geschriebene Antworten gehen mit der nächsten Nachricht mit, der Senden-Knopf sagt
    es („Mit 2 Antworten senden“).
  - Nachgefragt wird nur, wenn geschriebene Antworten verloren gingen: Slash-Befehl, `/plan <text>`, `/exit`, zusammen zu
    lang.
  - Enter führt durch die offenen Fragen und sendet, sobald jede beantwortet oder (leer) übersprungen ist. So geht nie eine
    ungesehene Frage unter, auch wenn man in der Mitte anfängt.
  - Die Karte zeigt eine Zeile je Frage, nur die aktuelle ist offen. Seltenes steht in einem Menü.
- **Begründung:** Die Karte steht mit allen Fragen direkt über dem Eingabefeld, der Status „Fragen im Text“ zeigt sie
  auch in der Seitenleiste. Wer trotzdem etwas anderes schreibt, hat sich entschieden. Eine Nachfrage bei jeder Nachricht
  schützt vor nichts und wird weggeklickt.
- **Folgen:** Eine Nachricht ohne Antworten schließt die Fragen wie bisher still ab.

## ADR-329 – Fokus folgt der Arbeit, Knöpfe tun, was sie sagen
- **Datum/WP:** 25.12.2026, WP-167 (Gesamt-Review, vom Nutzer beauftragt).
- **Entscheidung:**
  - **Fokus:** Nach einer abgeschlossenen Handlung (Session gewählt, Entscheidung beantwortet, Modus oder Modell gewählt)
    liegt der Fokus auf der offenen Entscheidung, sonst im Eingabefeld. Die Naht ist `@web/shell/composer-focus`. Mit den
    Pfeiltasten in der Seitenleiste bleibt er in der Liste; nur dann filtert Lostippen.
  - **Kürzel:** Alt+C „Neue Session“, Alt+I „Zum Eingabefeld“.
  - **Commit:** umfasst genau die sichtbaren bzw. gewählten Dateien; die Web-UI schickt immer die Liste, der Server
    ergänzt nur den alten Pfad einer Umbenennung. Schrumpft die Auswahl, fragt Parallax nach, statt „alle“ zu nehmen.
  - **Entwürfe von Entscheidungen** überleben den Wechsel von Session und Tab; geheime Felder nur im Speicher.
  - **Unlesbar ist nicht leer:** Lässt sich eine Datei je Session nicht lesen, schreibt der Server nichts hinein, bis das
    Lesen gelingt. Ein Not-Stopp in dieser Zeit steht als `laterPromptAt: null` im Registry-Eintrag.
  - **Rückweg auf eine ältere Version** führt ein Journal; der nächste Start vollendet ihn oder nimmt ihn zurück. Der
    Installer geht nur mit `--allow-downgrade` auf eine Version zurück, die die Daten nicht lesen kann.
  - **Zeitpläne** heißen in der Oberfläche so, „Plan“ meint nur noch Claudes Plan.
- **Begründung:** Das Review fand diese Stellen im Alltag am störendsten: Tippen landete im Nichts oder im Filter, und ein
  Commit nahm Dateien anderer Sessions mit.
- **Folgen:** Neue Stores je Session brauchen `backupAdded: true` in `STORE_SCHEMAS`, damit ältere Versionen die Sicherung
  weiter lesen.

## ADR-330 – Artifacts in Sessions eingeschaltet, kein Ausgeben als Terminal
- **Datum/WP:** 27.12.2026, WP-169 (Nutzerbefund).
- **Entscheidung:** Parallax setzt für Sessions `CLAUDE_CODE_ARTIFACT=1`, wenn weder Profil noch Rechner einen Wert
  vorgeben. Die Abschalter des Nutzers reicht `buildEnv` durch. `CLAUDE_CODE_ENTRYPOINT` bleibt, wie das SDK es setzt.
- **Begründung:** Claude Code lässt Artifacts in SDK-Sessions weg; Parallax ist aber eine Oberfläche für interaktive
  Arbeit. Die Variable nennt die CLI selbst. Sich als Terminal auszugeben, würde eine bewusste Unterscheidung umgehen.
- **Folgen:** Die Variable steht nicht in der offiziellen Doku und kann sich ändern: bei CLI-Upgrades prüfen
  (`docs/sdk-upgrade.md`). Funktionen ohne Schalter fehlen weiter (`docs/wp/WP-169.md` §1).

## ADR-331 – Die Konsole ist der Maßstab: jede Lücke fällt beim CLI-Check auf
- **Datum/WP:** 27.12.2026, WP-169 (Vorgabe des Nutzers: Parallax ersetzt das Konsolenfenster).
- **Entscheidung:** `pnpm cli-check` startet zusätzlich eine echte Konsolen-Session und vergleicht Befehle, Werkzeuge,
  Server, Agents und Skills mit einer Parallax-Session. Eine Lücke ohne begründeten Eintrag (`CONSOLE_COMMANDS`,
  `KNOWN_GAPS`) lässt den Check scheitern, `--accept` übernimmt sie nicht; auch ein ausgefallener Vergleich zählt als
  Abweichung. Konsolenbefehle blendet das Slash-Menü nicht mehr aus, sie führen ins Terminal.
- **Begründung:** Bisher verglich der Check Parallax nur mit dem eigenen früheren Stand, isoliert von Einstellungen und
  Servern des Nutzers. Was nur die Konsole hat, konnte so nie auffallen; die Liste der Terminal-Befehle war von Hand
  gepflegt und unvollständig.
- **Folgen:** Der Check kostet etwa 0,01–0,02 USD mehr und liest Menü und Transkript der CLI, deren Format sich ändern
  kann. Er läuft bei `claude`-Updates, nicht dauernd in der App.
