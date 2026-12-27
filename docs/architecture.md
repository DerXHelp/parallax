# Architektur

Stand Phase 2: Contracts v2 (WP-30, `docs/wp/WP-30.md` §4, ADR-100 … ADR-119; Protokoll v2, Registry
v2) sind eingetragen in §2, §4, §5, §5.1, §5.2, §6, §8 – die Phase-2-Module beschreiben die Pakete
WP-31 … WP-40 in ihren Ergebnissen. Davor: WP-02 (Contracts v1, eingefroren) plus R0-Fixes (HTTP-/Auth-Contract, Datei-Ownership,
Statusregeln; `docs/wp/R0.md`, Abschnitt „Umsetzung“), nachgezogen bis R1/R2-Fixes, WP-20a und die
R3-Fixes Server (`docs/wp/R1.md`, `docs/wp/R2.md`, `docs/wp/R3.md`, ADR-018 … ADR-067; Server-,
Launcher- und Build-Abschnitte §2.2, §3.3, §5.1, §8, §9, §11) und die WP-22-Fixes (`docs/wp/WP-22.md`
„Umsetzung der Befunde“, ADR-080 … ADR-087: Benachrichtigungen, Waisen, Shutdown, Env). Code-Wahrheit
sind die zod-Schemas in `src/shared` und die Port-Dateien in `src/server`.

**Rangfolge bei Widersprüchen (R0-10):** Contracts (`src/shared`, Ports) > dieses Dokument und die
ADRs (`docs/decisions.md`) > Designs/Aufträge in `docs/wp/` > `docs/sdk-findings.md` > `docs/plan.md`
(dort „Änderungen nach kritischem Review“ vor älteren Abschnitten). Regeln mit „normativ“ gelten für
die genannten Pakete und werden dort tabellengetestet.

---

## 1. Überblick

Parallax ist ein lokaler Node-Server (nur `127.0.0.1`) mit Web-UI. **Sessions leben im Server**:
Jede Session ist ein `claude`-Prozess, den der Server über das Agent SDK steuert. Fenster (Chrome im
App-Modus, ADR-136) sind austauschbare Ansichten; ein Reload, ein zweites Fenster oder ein Reconnect ändern an
der Session nichts.

```mermaid
flowchart LR
  subgraph Browser["Browser (Chrome App-Modus, n Fenster)"]
    UI["Features: Transkript, Entscheidungen, Composer"]
    ST["State: ConnectionManager, Stores, Reducer (@shared/sync)"]
    UI --- ST
  end
  subgraph Server["Node-Server 127.0.0.1"]
    HUB["SyncHub (WP-10): WS, Seq, Ringpuffer, Idempotenz"]
    HTTP["HTTP (WP-10): /api/auth, /api/auth/status, /api/launcher/code, /api/blob, /api/health"]
    ENG["Engine (WP-13): SessionManager"]
    BRK["PermissionBroker (WP-13)"]
    NRM["Normalizer + Status (WP-12)"]
    STO["Stores (WP-10): Registry, Transkript-Log, Blobs, Decisions, Settings"]
    CI["ClaudeIntegration (WP-11): resolveClaude, buildEnv, Profile"]
    BE["AgentBackend (WP-13): SdkBackend | FakeBackend"]
    HUB <--> ENG
    ENG <--> NRM
    ENG <--> BRK
    ENG --> STO
    ENG --> CI
    ENG <--> BE
    HTTP --> STO
  end
  ST <-->|"WS /api/ws (JSON, @shared/protocol)"| HUB
  ST -->|"HTTP (@shared/http): Auth, Blobs, Uploads"| HTTP
  LA["Launcher (WP-21)"] -->|"Lockfile, /api/health, /api/launcher/code"| HTTP
  BE <-->|"Agent SDK (stream-json)"| CLI["claude.exe je Session"]
```

## 2. Module und Ownership

| Paket | liefert (Modul → Export) | nutzt | testet ohne die anderen über |
|---|---|---|---|
| WP-02 | `src/shared/{common,errors,status,model,protocol,sync,build,samples}.ts`; Ports `src/server/backend/types.ts`, `src/server/backend/fixture.ts`, `src/server/sessions/ports.ts`, `src/server/sync/ports.ts`, `src/server/claude/ports.ts` | – | zod-Roundtrips, Typ-Tests, Fixture-Tests |
| WP-10 | `sync/hub.ts` → `SessionPublisher`; `store/*` → `TranscriptStore`, `BlobStore`, `RegistryStore`, `DecisionStore`, `SettingsStore`; `http/{app,auth,origin}.ts` (HTTP-/Auth-Contract §5.1); `config.ts`; `lib/{logger,ids,paths}.ts` | `SessionSource` (Port), Shared | `createMemorySessionSource()`, echter `ws`-Client, Port 0, Temp-Home |
| WP-11 | `claude/integration.ts` → `ClaudeIntegration`; `resolveClaude`, `buildEnv`, `parseProfileArgs`, `parseAuthStatus`, Profil „Standard“; `lib/process.ts`, `lib/{windows,registry}.ts`, Edge-Suche `lib/edge.ts` (R1-08; seit ADR-136 `lib/chrome.ts`); `scripts/preflight.ts` | Shared (`@shared/paths`) | Fake-Dateisystem/`where`-Stub, `.cmd`-Shim-Fixture |
| WP-12 | `sessions/normalizer/*` → `createLiveNormalizer`, `normalizeHistory`, `normalizeContextUsage`; `sessions/status/machine.ts` → `reduceStatus` | Shared, `backend/fixture.ts`, Ports §9.4 | Fixture-Snapshots, synthetische Streams (§2.5) |
| WP-14 | `web/state/*` (Transport, ConnectionManager, Hooks, `auth.ts`), `web/i18n/*`, `web/ui/*`, `web/shell/*` (Shell + Slots), `web/playground/*`, Theme | Shared (`protocol`, `sync`, `status`, `errors`, `http`, `samples`) | In-Memory-Transport |
| WP-13 | `backend/{sdk,fake}Backend.ts` → `AgentBackend`; `sessions/manager.ts` → `SessionSource`; `sessions/broker.ts` | alle Server-Ports, `lib/{ids,paths,process}.ts` | FakeBackend + Memory-Publisher |
| WP-15 | `web/features/transcript/*` (`TranscriptView`, Renderer-Registry, Slots `Markdown`, `ToolInputPreview`) | WP-14-State, Slot `DecisionCard` | Playground + Komponenten-Tests |
| WP-16 | `web/features/{decisions,composer}/*` (`DecisionBar`, `DecisionCard`, `Composer`, `ContextGauge`, `ModelPicker`, `ModePicker`) | WP-14-State, Slots `Markdown`, `ToolInputPreview` | Playground + Komponenten-Tests |
| WP-20 | `main.ts` (Config, Logging, Exit-Codes) + `app/compose.ts` (`startServer`: Stores, `createApp` + `createSyncHub` + `createSessionManager` + Backend nach `--backend`, Shutdown-Rahmen, Lockfile; §3.3); `App.tsx`: Slots mit den echten Komponenten füllen | alles | E2E |
| WP-21 | `src/server/launcher/**`: Lockfile schreiben/lesen, Health-Ping, Launcher-Code, Browser-Start (Edge; seit ADR-136 Chrome), „Server beenden“ | `@shared/http`, `lib/process.ts` | Temp-Home, Port 0 |
| Koordinator (R2-Fixes) | `lib/async.ts`, `lib/fs.ts` (ADR-055), `lib/homeLock.ts` (ADR-054); `lib/homeAccess.ts` (ADR-056) entfernt mit ADR-229; Exporte §2.2 | Shared (`@shared/paths`), `lib/{logger,paths,process}.ts` | Nähte (`FsOps`, `run`, `platform`), Temp-Ordner, zwei Prozesse (Home-Lock) |

**Phase 2 (Mission Control, Design `docs/wp/WP-30.md`, ADR-100 … ADR-119):** Contracts v2 und Gerüst
(WP-30), dann je Paket: WP-31/34 Engine (`sessions/**`, `backend/**`: Leerlauf-Schlaf, Archiv,
Unterhaltungswechsel, Kataloge, Einstellungs-Wirkung, Host-Befehls-Routing; externe Konsole,
Rate-Limit-Fortsetzen, Bild-Anhänge), WP-32 Profile (`claude/**`: `profiles.json`, `profile.*`,
`consoleLaunchFor`), WP-33 Host-Dienste und Windows-Integration (`http`, `store`, `host`, `system`,
`lib`, `launcher`, `config.ts`: Upload, `fs.listDirectory`, Konsole, Autostart, Protokoll-Handler),
WP-35 … 38 Web (Navigation; Neue Session + Profil-Editor; Composer + Transkript; Einstellungen +
Töne), WP-40 Verdrahtung + E2E. Dateigenaue Ownership: `CLAUDE.md` bzw. WP-30 §6 (ersetzt §2.1 für
Phase 2). Neue Querverbindungen ohne Importe: Host-Befehle über `HostCommandHandler`
(`sync/ports.ts`, ADR-101), Windows-Integration über `system/ports.ts`, im Web der Anfragekanal
`src/web/shell/requests.ts` und die Slots `SettingsPage`/`ProfilesSettings`.

**Phase 3 (Dateien & Plan-Komfort, Design `docs/wp/WP-50.md`, ADR-140 … ADR-151):** Contracts v3 und
Gerüst (WP-50 Teil 2), dann je Paket: WP-51 Engine (`sessions/**` ohne Normalizer: frischer Kontext,
Plan-Versionen, Stop je Task, Detail-Felder `todos`/`planFile`/`latestPlanVersion`, PDF-/Datei-Anhänge,
Pastes), WP-52 Normalizer und Backends (`sessions/normalizer/**`, `backend/**`: `outputFile`,
`session_writes_lost`, Context-`id`, SDK-Optionen, Fake-Szenarien), WP-53 Datei-Dienst
(`src/server/files/**` hinter dem Port `files/ports.ts`, dazu `http`, `store`, `lib`: `/api/file`,
Uploads, `AttachmentFileStore`, `spawnGui`), WP-54 … 58 Web (Feature `files` mit `FileLink`, Viewer und
Dateien-Panel + Panel-Host `shell/side-panel/` + Fake-Host; Transkript-Verweise + Feature `tasks`;
Plan-Komfort in `decisions`; Composer; Shell und Einstellungen), WP-60 Verdrahtung + E2E. Dateigenaue
Ownership: `CLAUDE.md` bzw. WP-50 §6. Neue Querverbindungen ohne Importe: Datei-Befehle als
Host-Befehle an `FileService.commands` (ADR-140), Abgriff `FileService.observeOps` vor
`publishOps` (Komposition, ADR-145), im Web die Slots `PlanPanel`, `FilePanel`, `FilesPanel`,
`TasksPanel`, `TaskStrip`, `FileLink` und die Anfragen `openFile`, `sidePanel`, `attachFiles` (§2.3 m).

**Import-Grenzen (ADR-003):** `src/shared` ist ein Blatt (nur `zod` und relative Shared-Module, keine
Node-/DOM-APIs, keine SDK-Typen). Web ↛ Server, Server ↛ Web (tsconfig `rootDir` + ESLint
`no-restricted-imports`). Server-Dateien dürfen SDK-Typen importieren; rohe SDK-Messages existieren
nur hinter `AgentBackend` (`BackendEvent.message: unknown`). Skripte dürfen Server-Module importieren
(z. B. `scripts/record/format.ts` → `src/server/backend/fixture.ts`).

**Contract-Module (eingefroren):**

| Datei | Inhalt |
|---|---|
| `src/shared/common.ts` | IDs (`en_`/`cv_`/`dc_`/`cl_`/`pf_` + 32 Hex), `sessionKey`-Helfer, Zeit, JSON, SDK-Enums, `LIMITS` |
| `src/shared/errors.ts` | Fehlercode-Katalog, `ErrorPayload`, Mapper für `startup_failure_reason`/`assistant.error` |
| `src/shared/status.ts` | `StatusFacts`, `deriveDisplayStatus`, `canSleep`, `notificationFor` |
| `src/shared/model.ts` (Re-Export von `model/*.ts`, WP-167) | Profile, Settings, Einträge/Unterhaltungen, Items, Entscheidungen, Host, Summary, Detail |
| `src/shared/protocol.ts` | alle WS-Nachrichten, Befehle, Ack-Ergebnisse, Parse-Helfer |
| `src/shared/sync.ts` | reine Reducer `applySessionOp`, `applySeqOps`, `mergeItems`, `trimItems` |
| `src/shared/build.ts` | `BUILD_ID` (per `define` eingebettet, sonst `'dev'`) |
| `src/shared/http.ts` | HTTP-/Auth-Contract (R0-01): `API_PATHS`, Request/Response-Schemas, `authCookieName(port)`, Einmal-Code/Launcher-Token, `takeAuthCodeFromHash`, Lockfile-Schema |
| `src/shared/paths.ts` | reine Windows-Pfadregeln (C.10, R0-02): `windowsPathIssue`, `windowsPathKey`, `windowsPathsEqual`, `isWindowsPathInside`; Phase 3: `fromGitBashPath`, `resolveWindowsPath`, `windowsPathExtension`, `windowsBaseName` |
| `src/shared/samples.ts` | gültige Beispielobjekte für Tests und Playground |
| `src/shared/version.ts` | Versionsregel C.7 (`compareVersions`, `cliVersionStatus`) – Phase 2, einzige Implementierung |
| `src/server/system/ports.ts` | Phase 2: `ConsoleLauncher`, `SystemIntegration` (Windows-Integration ↔ Engine/Komposition) |
| `src/server/backend/types.ts` | Port `AgentBackend`, `AgentSession`, `BackendEvent`, `PermissionRequest` |
| `src/server/backend/fixture.ts` | Fixture-Format v1 (einzige Quelle), Laden, Payload-Views |
| `src/server/sessions/ports.ts` | Normalizer/Status ↔ Engine (`LiveNormalizer`, `StatusSignal`, `ReduceStatus`) |
| `src/server/sync/ports.ts` | Hub/Stores ↔ Engine (`SessionPublisher`, `SessionSource`, Stores, `CommandError`, Transkript-Log); Phase 3: `AttachmentFileStore` (ADR-146) |
| `src/server/files/ports.ts` | Phase 3 (ADR-140): Datei-Dienst ↔ HTTP/Komposition (`FileService`, `FileContentProvider`, `FileContent`, `FileEntryLookup`, `FileEntryInfo`) |
| `src/server/claude/ports.ts` | Claude-Integration ↔ Engine (`LaunchSpec`, `ClaudeIntegration`, `ProfileStore`, `ParseProfileArgs`) |

### 2.1 Datei-Ownership gemeinsamer Ordner (normativ, R0-02/R0-03)

> Phase 2: Die Tabelle unten beschreibt Phase 1. Für Phase 2 gilt die Ownership-Tabelle in
> `CLAUDE.md` (= `docs/wp/WP-30.md` §6); die Regeln dieses Abschnitts (keine Datei in zwei Paketen,
> READMEs mehrfach besetzter Ordner beim Koordinator) gelten weiter. Phase 3: `CLAUDE.md` =
> `docs/wp/WP-50.md` §6.

Ziel: Welle 1a (WP-10, 11, 12, 14) und Welle 1b (WP-13, 15, 16) bearbeiten **keine Datei
gemeinsam**. Pakete legen in fremden Ordnern nichts an. `README.md` eines Ordners ändert nur sein
Owner; bei Ordnern mit mehreren Ownern (`src/server`, `src/server/lib`, `src/server/sessions`,
`src/server/backend`, `src/web`, `src/web/features`) nur der Koordinator (Pakete melden Änderungen
im Bericht).

| Datei/Pfad | Owner | Bemerkung |
|---|---|---|
| `src/shared/**`, `src/server/**/ports.ts`, `src/server/backend/{types,fixture}.ts` (+ Tests) | Koordinator (eingefroren) | Änderung nur per Contract-Änderung |
| `src/server/lib/logger.ts`, `lib/ids.ts`, `lib/paths.ts` | WP-10 | Exporte §2.2 |
| `src/server/lib/process.ts` | WP-11 | Exporte §2.2; WP-13/21 nutzen nur; seit WP-167 Re-Export von `process{Base,Spawn,Query,Tree,Gui}.ts` |
| `src/server/lib/windows.ts`, `lib/registry.ts`, `lib/chrome.ts` | WP-11 (`chrome.ts`: CHROME, ersetzt `edge.ts`, ADR-136) | Exporte §2.2 (aus `claude/` verschoben, R1-08, ADR-024); WP-13/21 nutzen nur |
| `src/server/lib/async.ts`, `lib/fs.ts`, `lib/homeLock.ts`, `lib/ffi.ts` | Koordinator (R2-Fixes, ADR-229) | Exporte §2.2 (ADR-054, ADR-055, ADR-229); alle Pakete nutzen nur, Erweiterungen im Bericht anfragen |
| `src/server/lib/toast.ts` | WP-22-Fixes | nativer Windows-Toast (ADR-082, ADR-091); Exporte §2.2; Nutzer `sessions/nativeToasts.ts` |
| `src/server/config.ts`, `src/server/{http,sync,store}/**` | WP-10 | |
| `src/server/claude/**` | WP-11 | kein eigener Pfad-Helfer, Pfadregeln nur `@shared/paths` |
| `src/server/sessions/normalizer/**`, `sessions/status/**` | WP-12 | |
| übrige Dateien in `src/server/sessions/` und `src/server/backend/` | WP-13 | |
| `src/server/main.ts`, `src/server/app/**` | WP-20 | Kompositionswurzel `app/compose.ts` (§3.3); `bootstrap.ts` gelöscht (WP-20a) |
| `src/server/launcher/**` | WP-21 | |
| `src/web/{App,main}.tsx`, `index.html`, `index.css` | WP-14 | WP-20 füllt in `App.tsx` die Slots |
| `src/web/{shell,ui,lib,state,i18n,playground}/**` | WP-14 | in Welle 1b **nur lesen** |
| `src/web/features/transcript/**` | WP-15 | `i18n/{en,de}.ts` legt WP-14 als Stub an |
| `src/web/features/{decisions,composer}/**` | WP-16 | dito |
| `scripts/preflight.ts` | WP-11 | `scripts/record/**`: WP-01 (fertig) |
| `e2e/**` | WP-20 | |

### 2.2 Server-Helfer (normativ; „Helfer nur in `*/lib`“)

Es gibt **einen** Satz Pfadregeln: `@shared/paths` (rein, ohne Node-APIs, getestet). Der
Pfad-Helfer `src/server/lib/paths.ts` (WP-10) baut darauf auf und ergänzt nur Dateisystem-Prüfungen;
WP-11 und das Web importieren `@shared/paths` direkt. Niemand implementiert die Regeln ein zweites
Mal (auch kein „Minimal-Helfer“ in `claude/`).

```ts
// @shared/paths (R0-Fix, eingefroren)
windowsPathIssue(path): PathIssue | null   // C.10: UNC, Device, ADS, reservierte Namen, Punkt/Leerzeichen am Ende …
isSafeWindowsPath(path): boolean
windowsPathKey(path): string               // Vergleichsschlüssel (case-insensitiv, / → \), nie als Pfad speichern
windowsPathsEqual(a, b): boolean
isWindowsPathInside(child, parent): boolean
// Phase 3 (WP-50 §4.7)
fromGitBashPath(path): string | null       // /c/Users/x → C:\Users\x
resolveWindowsPath(base, relative): string | null  // relativ gegen sichere Basis; Ergebnis muss C.10 bestehen
windowsPathExtension(path): string         // Endung klein, ohne Punkt ('' ohne)
windowsBaseName(path): string              // letztes Segment

// src/server/lib/paths.ts (WP-10; WP-13 nutzt; Phase 2 WP-33: Links, R1-17 erledigt)
assertSafePath(path: string): void         // windowsPathIssue ≠ null → throw CommandError(PATH_REJECTED, {reason})
checkCwd(cwd, fs?: LinkFs): Promise<void>  // assertSafePath + assertNoUnsafeLink + stat: CWD_NOT_FOUND | CWD_NOT_DIRECTORY; cwd bleibt exakt
resolveAllowedPath(path, roots, fs?): Promise<string>  // assertNoUnsafeLink, dann realpath + Allowlist → PATH_NOT_ALLOWED
fsErrorCode(error): string | null
assertNoUnsafeLink(path, fs?: LinkFs): Promise<void>
  // lstat je Segment (ohne Laufwerkswurzel); Junction/Symlink → readlink, Ziel (resolveLinkTarget) wie ein Pfad
  // geprüft und rekursiv weiter, höchstens MAX_LINK_HOPS = 16; unsicher/unlesbar → PATH_REJECTED {reason:'link_target'}
  // (linkTargetRejected()) – bevor irgendein Aufruf dem Link folgt (Symlink auf \\server\share, C.10)
interface LinkFs { lstat; readlink }; nodeLinkFs     // Test-Naht (ein UNC-Symlink braucht sonst Admin-Rechte)

// src/server/lib/ids.ts (WP-10): newId(prefix), newUuid(), newToken() (32 Byte base64url)
// src/server/lib/logger.ts (WP-10): logger, createLogger, initLogging, registerSecret, unregisterSecret, redactText

// src/server/lib/process.ts (WP-11; WP-13, WP-21 nutzen) – immer shell:false, windowsHide:true,
// nur ABSOLUTE .exe-Pfade (R1-04, ADR-022: ein nackter Name würde zuerst im cwd des Kindes gesucht)
interface RunFileOptions { cwd?: string; env?: Record<string, string>; timeoutMs: number; maxOutputBytes?: number; signal?: AbortSignal }
  // signal (V3-15 b): Abbruch beendet den Baum wie der Timeout (timedOut: true); schon abgebrochen → nichts gestartet
interface RunFileResult { exitCode: number | null; signal: string | null; stdout: string; stderr: string; timedOut: boolean }
type RunFileFn = typeof runFile
runFile(file, args: readonly string[], options: RunFileOptions): Promise<RunFileResult>  // spawn, wirft nicht bei Exit ≠ 0, Timeout → Baum-Kill
spawnHidden(file, args, options: SpawnHiddenOptions): ChildProcess  // SpawnOptions ohne shell/windowsHide + onStderr; stderr wird immer gelesen (F.16)
killProcessTree(pid: number): Promise<void>  // taskkill /PID <pid> /T /F; „nicht gefunden“ ist kein Fehler
assertSpawnableFile(file): void             // TypeError für nackte Namen, relative/UNC/Device/ADS-Pfade, Nicht-.exe
// Phase 3 (WP-53, ADR-144): spawnGui – EINZIGE Ausnahme von windowsHide:true: sichtbare GUI-Programme nach
//   Nutzerklick (Editor, Explorer, Standardprogramm); absolute .exe, Basisname ∉ EDITOR_BLOCKED_EXECUTABLES,
//   PE-Subsystem GUI geprüft, shell:false, Argument-Array, detached + unref, Env ohne PARALLAX*/Claude-Variablen
systemTool(name): string                    // %SystemRoot%\System32\<name>
isProcessAlive(pid): boolean                // process.kill(pid, 0), EPERM = lebt; Sofort-Vorfilter der Waisen-Bereinigung
errnoCode(error): string | undefined
// Prozessabfragen DREIWERTIG (R2-02, ADR-051): nur nativ über node:ffi (lib/processNative.ts, Toolhelp +
// GetProcessTimes, ≈ 10–30 ms, ADR-229), nie PowerShell (ADR-231); ohne node:ffi → unknown 'unsupported'
interface ProcessInfo { pid: number; name: string; parentPid: number | null; startedAt: Date }
type ProcessQueryResult = { kind: 'ok'; processes: ProcessInfo[] }
  | { kind: 'unknown'; reason: 'failed' | 'unsupported'; detail: string }  // nie „weg“
queryProcesses({ pids?, parentPids? }, { platform?, native? }?): Promise<ProcessQueryResult>
  // EIN Schnappschuss für viele PIDs und ihre Kinder; leerer Filter → ok [] ohne Schnappschuss
processInfo(pid, options?): Promise<{ kind: 'found'; info } | { kind: 'missing' } | { kind: 'unknown'; reason; detail }>
childProcesses(pid, options?): Promise<ProcessQueryResult>  // direkte Kinder; Nutzer: Shutdown-Sweep (launcher/shutdown.ts)
listProcesses(options?): Promise<ProcessQueryResult>        // ALLE Prozesse, ein Toolhelp-Schnappschuss (Herzschlag-Schnappschuss, ADR-081)
descendantsOf(processes, root): ProcessInfo[]               // rein; Nachkommen über alle Ebenen, Kind älter als Elter = PID-Wiederverwendung
processStartTime(pid, options?): Promise<Date | null>       // null = missing ODER unknown (unterscheiden: processInfo)

// src/server/lib/windows.ts (WP-11, R1-08) – Dateizugriffe nur über FsProbe (geprüft mit @shared/paths)
interface FsProbe { isFile(path): Promise<boolean>; readText(path): Promise<string | null> }
nodeFsProbe; createMemoryFs(files)         // echt / Fake für Tests (touched-Protokoll)
getEnvVar(env, name)                       // case-insensitiv
searchPath(name, env, fs): Promise<string[]>   // where im Prozess (PATH × PATHEXT), nie das cwd, keine UNC/relativen Einträge
resolveCmdShim(shimPath, fs, exeName?)     // npm-Shim (.cmd/.ps1) → .exe, nie node.exe
resolveExecutable(name, env, fs?): Promise<string | null>  // nackter Name → absolute .exe (vor runFile/spawnHidden)

// src/server/lib/registry.ts (WP-11) – reg.exe mit System32-Pfad, ohne Shell; Fehler → null/leer
regQuery(run?)(key, view) / regKeyQuery(run?)(key, view); parseRegDefaultValue, parseRegValues, expandRegValue
readPersistentEnvironment({ query?, env }): Promise<Map<NAME, value>>  // HKCU\Environment + HKLM\…\Session Manager\Environment (ADR-021)
regAddValue(run?)(key, name | null, data, view?) / regDeleteKey(run?)(key, view?): Promise<RegWriteResult>
  // Phase 2 (WP-33, Protokoll-Handler): nur unter HKCU\…, nie die Wurzel, keine Steuerzeichen; {ok:false, reason} statt Exception

// src/server/lib/cmdline.ts (WP-33) – EINE Befehlszeile, die CommandLineToArgvW exakt in args zurückteilt
windowsCommandLine(args): string; quoteWindowsArg(arg): string
  // CreateProcessW (Konsole, programCommandLine), Argumente der .lnk (Autostart), shell\open\command – nie für cmd.exe
quotedArgBody(arg): string                 // Inneres eines gequoteten Arguments; Basis auch des Konsolen-Kopierbefehls (R4-14)

// src/server/lib/powershell.ts (WP-33) – konstante Skripte, Daten nur per Env
powerShellPath(env?): string               // %SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe
encodePowerShell(script): string           // -EncodedCommand (UTF-16LE base64)
POWERSHELL_UTC_ISO_FORMAT                  // kulturunabhängiges ISO-UTC-Format für DateTime.ToString
  // powerShellPath und POWERSHELL_UTC_ISO_FORMAT sind in lib/process.ts definiert und hier re-exportiert (R4-14)

// src/server/lib/images.ts (WP-33, ADR-103): sniffImageType(bytes): AttachmentMediaType | null  // Magic Bytes PNG/JPEG/GIF/WebP

// src/server/lib/chrome.ts (CHROME, ADR-136; ersetzt lib/edge.ts): App Paths chrome.exe HKCU → HKLM 64/32,
//   dann Program Files, Program Files (x86), %LOCALAPPDATA% – nur absolute, existierende .exe
findChrome({ regQuery, fs, env }): Promise<string | null>   // Preflight, Launcher (WP-21)
exeProductVersion(bytes): string | null                     // Produktversion hinter VS_VERSION_INFO
readExeVersion(file): Promise<string | null>                // Preflight: Chrome-Version, ohne chrome.exe zu starten

// src/server/lib/toast.ts (WP-22-Fixes, ADR-082, ADR-091) – nativer Windows-Toast, wirft nie
showToast({ title, body, tag }, options?): Promise<{kind:'shown'} | {kind:'failed', reason, permanent}>
removeToast(tag, options?): Promise<{kind:'removed'} | {kind:'failed', reason, permanent}>
  // PowerShell 5.1 + WinRT per -EncodedCommand, Daten nur über Umgebungsvariablen, XML per DOM;
  // Absender TOAST_APP_ID 'Parallax.App' (Anzeigename in HKCU\Software\Classes\AppUserModelId), Gruppe 'parallax'
  // permanent (CR-05): kein Windows, PowerShell nicht startbar, Exit 4 (Sprachmodus ≠ FullLanguage,
  // Registry/WinRT-Typen); vorübergehend: Timeout, Exit 3 (Show/History.Remove), Unerwartetes
  // Phase 2 (WP-33, ADR-109): ToastRequest.launchUri? ('parallax://session/<entryId>', ungültig → ignoriert)
  // und silent?; toastTemplateXml({launch, silent}) – XML-Gerüst nur aus Booleans (PARALLAX_TOAST_XML)

// src/server/lib/async.ts (Koordinator, R2-10, ADR-055) – ohne I/O, ohne Logging
toError(error): Error; sleep(ms): Promise<void>      // sleep über das globale setTimeout (Fake-Timer greifen)
realSetImmediate; nextMacrotask(): Promise<void>     // echtes setImmediate, beim Import gesichert (Fake-Timer greifen nicht)
settleWithin(work, ms): Promise<{outcome:'done'} | {outcome:'failed', error} | {outcome:'timeout'}>  // nie ein Reject (R3-10)
// src/server/lib/logger.ts zusätzlich: shouldLogRepeated(count) – die ersten 20, dann jeder 100. (R3-05)

// src/server/lib/fs.ts (Koordinator, R2-10, ADR-055) – unverändert aus store/jsonStore.ts verschoben, dort re-exportiert
interface FsOps { readFile; writeFile (mit fsync); rename; copyFile; unlink; mkdir }; nodeFsOps  // Test-Naht
isTransientFsError(error): boolean                   // EPERM/EBUSY/EACCES (Scanner, Indexer, gleichzeitiger Leser)
DEFAULT_RETRY_DELAYS_MS = [10, 25, 50, 100, 200, 400, 800]  // ≈ 1,6 s
withFsRetry(op, delaysMs?): Promise<T>
writeFileAtomic(file, data, { fs?, backup?, retryDelaysMs? }?): Promise<void>
  // <file>.<pid>.<n>.tmp (fsync) → optional <file>.bak → Rename mit Retry; Temp-Datei bei Fehler entfernt

// src/server/lib/homeLock.ts (Koordinator, R2-05, ADR-054, ADR-062) – Mutex je PARALLAX_HOME, §8; verdrahtet in main.ts
acquireHomeLock(home, { platform? }?): Promise<{ kind: 'acquired'; lock: HomeLock }
  | { kind: 'busy'; pipe: string; reason: 'in_use' | 'access_denied' }>   // access_denied: Pipe eines anderen Benutzers (R3-16)
  // legt das Home an; unsicherer Pfad → TypeError; busy → Exit 5 (SERVER_EXIT_CODES.alreadyRunning)
acquireDirectoryLock(kind: 'home' | 'launch' | 'build', dir, options?)  // dasselbe für andere Mutexe (Launcher, R3-04)
acquireKeyLock(kind, key, options?)                  // nur der Pipe-Teil, ohne Pfadprüfung/Dateizugriff (Build-Lock, ADR-092)
interface HomeLock { pipe: string | null; exclusive: boolean; release(): Promise<void> }  // release idempotent
homeLockKey(home): Promise<string>                   // windowsPathKey(realpath(home))
homeLockPipeName(key): string                        // \\.\pipe\parallax-home-<16 Hex von sha256(key)>
directoryLockPipeName(kind, key): string             // \\.\pipe\parallax-<kind>-<16 Hex>

// src/server/lib/ffi.ts (Koordinator, ADR-229) – die eine Stelle, die node:ffi lädt
loadFfi(): FfiModule | null                          // null ohne node:ffi oder außerhalb Windows x64; ExperimentalWarning still
openLibrary(path, definitions): Record<K, FfiFunction> | null   // alle Symbole oder null
pointerValue(value): bigint
```

Neue kleine, generische Helfer (Fehler, Warten, Datei-Retry) gehören nach `lib/async.ts` bzw.
`lib/fs.ts` (ADR-055); `store/jsonStore.ts` re-exportiert `withFsRetry`, `writeFileAtomic`,
`DEFAULT_RETRY_DELAYS_MS` und `StoreFs`/`nodeStoreFs` (= `FsOps`/`nodeFsOps`) unverändert für die
Store-Aufrufer.

**Server-Module Phase 2, Welle 1 (WP-31 … 33; Exporte in den Ordner-READMEs, Verdrahtung WP-40 in
`app/compose.ts`):**

| Bereich | Module und Verhalten |
|---|---|
| Windows-Integration (WP-33) | `system/index.ts` `createSystemIntegration({available, repoRoot, home, …})` → Port `SystemIntegration` (`system/ports.ts`): Autostart-Verknüpfung (`system/autostart.ts`, ADR-110) und Protokoll-Handler `parallax:` (`system/protocol.ts`, HKCU, fremder Handler nie überschrieben, ADR-109) nach den Settings abgeglichen – nacheinander, nie werfend; Fehler als Host-Warnungen `AUTOSTART_FAILED`/`PROTOCOL_HANDLER_FAILED`; `toastLaunchUri(entryId)` nur bei registriertem Handler. Externe Konsole `system/console.ts` `createConsoleLauncher()` (`CreateProcessW` mit neuer Konsole über `node:ffi`, ADR-104, ADR-326) bzw. `system/fakeConsole.ts` `createFakeConsoleLauncher()` (Fake-Backend/E2E) → Port `ConsoleLauncher`. Nur der produktive Server ändert HKCU/Autostart (`systemIntegrationAvailable(config)`); `system/run.ts` verweigert in Testläufen jeden Aufruf ohne injiziertes `run` (Verknüpfungen: ohne injiziertes `ShortcutFs`; Konsole: ohne injizierten Fenster-Öffner). Verknüpfungen schreibt der Prozess selbst als Shell-Link-Datei (`lib/shellLink.ts`, ADR-326). |
| Upload (WP-33) | `POST /api/attachments` in `http/app.ts` (ADR-103): nur `ATTACHMENT_MEDIA_TYPES`, ≤ `LIMITS.imageBytes`, Query `attachmentUploadQuerySchema` (400), Magic Bytes per `sniffImageType` entscheiden (der erkannte Bildtyp wird gespeichert, ohne erkannten Bildtyp 415, ADR-134); `store/blobs.ts` `put(data, mediaType, name?, size?)` speichert `width`/`height`, eine bessere Meta (bestätigter Bildtyp, späterer Upload) ersetzt die alte (ADR-134). |
| Ordner-Browser (WP-33) | `host/fsCommands.ts` `createFsCommands()` → `HostCommandHandler` für `fs.listDirectory` (ADR-119): Wurzeln = Benutzerordner + Laufwerke (`stat` mit 1,5 s Timeout, höchstens eines je Laufwerk und zwei insgesamt gleichzeitig, eine wartende Probe behält die letzte Antwort, ADR-135), sonst `windowsPathIssue` → `assertNoUnsafeLink` → `readdir`; nur Ordner und sichere Links auf Ordner, `truncated` ab `LIMITS.fsListMax`. WP-94: `fs.createDirectory` legt genau einen Ordner an (ADR-235). |
| Config/Launcher (WP-33) | Port Flag > `PARALLAX_PORT` > `settings.port` > 4711 (`readSettingsFile`, nur lesend, ADR-111), `ServerConfig.{systemIntegration, notes}`, `resolveSystemIntegrationMode`; Launcher `--open <uri>` (letztes Argument), `--autostart`, reicht `--system-integration` durch (`launcher/{args,cli}.ts`). |
| Profile (WP-32) | `claude/profileStore.ts` `openProfileStore` → `PersistentProfileStore` über `profiles.json` (ADR-102: Invarianten in `normalizeProfiles`, `onChange`, `issuesOf`); `claude/profileIssues.ts` (Befunde Fehler → Warnungen → Infos; Fehler verhindern den Start); `claude/profileCommands.ts` `createProfileCommands` → `HostCommandHandler` für `profile.*` (ADR-101); `ClaudeIntegration.consoleLaunchFor` + `claude/consoleCommand.ts` `consoleCommandText` (Konsole und Kopierbefehl, ADR-104); `pnpm preflight` prüft jedes Profil nur lesend. |
| Kataloge (WP-31) | `sessions/catalogStore.ts` `openCatalogStore` (`model-catalogs.json` mit `resolved` und `profileKey` (ADR-132), `account-limits.json`, je Profil, ADR-114) und `sessions/commandCatalog.ts` `createCommandCatalogStore` (Slash-Befehle je Eintrag in `entries/<id>/commands.json`, ADR-108); beide mit Speicher-Variante (`createMemory…`) für Harness und Tests. |

### 2.3 Web-Erweiterungspunkte (normativ für WP-14; WP-15/16 nutzen; WP-20 verdrahtet)

**(a) i18n mit Namespaces je Feature (B „i18n-Dateien pro Feature-Bereich“).** WP-14 besitzt
`src/web/i18n/**`: `index.ts` (`t`, `tError`, `useT`, Sprache), `en.ts`/`de.ts` (Namespaces der
Shell: `common`, `shell`, `status` – `status.<DisplayStatusKind>` inkl. `needs-resume` –, `auth`,
`connection`, `settings`), `errors.en.ts`/`errors.de.ts` (`Record<ErrorCode, string>`), `format.ts`
(Datum, relative Zeit, Zahlen über `Intl`). Feature-Wörterbücher liegen **im Feature-Ordner**:
`src/web/features/<f>/i18n/en.ts` (`export const en = { … }`) und `de.ts`
(`export const de: typeof en = { … }`), Namespace = Ordnername (`transcript`, `decisions`,
`composer`). WP-14 legt diese drei Stub-Paare (leere Objekte) an und registriert sie **statisch**
in `i18n/index.ts` (typisierte Schlüssel `t('transcript.toolCall.running')`); WP-15/16 füllen nur
ihre eigenen Dateien. Ein neuer Namespace (späteres Feature) wird vom Koordinator registriert.
Seit FIX-R5 (ADR-153): englisch statisch in `i18n/dictionaries.ts`, deutsch als **ein** Lazy-Chunk in
`i18n/dictionary.de.ts` (geladen vor `setLanguage('de')`, gemerkte Sprache und Vorladen in
`state/language.ts`); ein neuer Namespace wird in **beiden** Dateien registriert – `bundle.test.ts`
und der Schlüssel-Abgleich in `i18n.test.tsx` fangen Lücken.

**(b) `src/web/ui` (Primitives).** WP-14 liefert für Welle 1b mindestens: Button, Badge, Card,
Tooltip, DropdownMenu, Popover, Dialog, Select, Collapsible, ScrollArea, Separator, Input, Textarea,
ToggleGroup, RadioGroup, Checkbox, Tabs, Kbd, Progress, Skeleton, Spinner, Alert/Banner und
`StatusIcon` (`DisplayStatusKind` → Icon + `t('status.<kind>')`, nie nur Farbe); seit den
R2-Fixes auch `Disclosure` (ADR-044). Kein Barrel
(`index.ts`). In Welle 1b ist `src/web/ui` read-only; fehlt etwas, bauen WP-15/16 eine Komposition
aus vorhandenen Primitives im eigenen Feature-Ordner (`features/<f>/components/`) und melden den
Wunsch im Bericht (Verschieben nach `ui/` macht später der Koordinator). Direkte `radix-ui`-Importe
nur in `src/web/ui`.

**(c) Playground.** `src/web/playground/**` (WP-14), Route `#playground`, nur bei
`import.meta.env.DEV`. Demos werden per `import.meta.glob('../features/*/playground.tsx', { eager:
true })` gefunden – keine zentrale Liste. Jede `features/<f>/playground.tsx` exportiert
`demos: PlaygroundDemo[]` (`{ id, title, render(): ReactNode }`, Typ aus
`src/web/playground/types.ts`); Titel sind englischer Entwicklertext ohne `t()`, Daten aus
`@shared/samples`.

**(d) Slots statt Querimporte.** `src/web/shell/slots.tsx` (WP-14) exportiert:
```ts
export interface FeatureSlots {
  // Shell-Slots (AppShell rendert sie für die gewählte Session)
  Transcript: ComponentType<{ sessionKey: string }>;   // WP-15 TranscriptView
  DecisionBar: ComponentType<{ sessionKey: string }>;  // WP-16
  Composer: ComponentType<{ sessionKey: string }>;     // WP-16
  PlanPanel: ComponentType<{ sessionKey: string }>;    // Phase 3 (ADR-150, vorher `SidePanel`): Inhalt des Plan-Tabs im Panel-Host (decisions)
  // Feature-Slots (ein Feature nutzt eine Komponente eines anderen, ohne es zu importieren)
  DecisionCard: ComponentType<{ sessionKey: string; decisionId: DecisionId; placement: 'transcript' | 'bar' }>; // WP-16 → WP-15 (Plan-Karte über tool_call.decision)
  Markdown: ComponentType<{ text: string; sessionKey?: string; baseDir?: string }>;               // WP-15 → WP-16 (Plantext, Options-Previews); Phase 3: baseDir für relative Ziele einer .md-Datei
  ToolInputPreview: ComponentType<{ toolName: string; input: JsonValue; sessionKey?: string }>;   // WP-15 → WP-16 (Diff-Vorschau in Permission-Karten)
  // Phase 2: SettingsPage (preferences), ProfilesSettings (profiles)
  // Phase 3 (ADR-150): FilePanel {sessionKey, path, line, col}, FilesPanel, TasksPanel, TaskStrip (je {sessionKey}),
  //   FileLink: ComponentType<FileLinkSlotProps> (files → transcript, decisions, tasks; §2.3 m)
  // WP-69: SubagentPanel {sessionKey, agentId, title, subagentType} (transcript, Lazy-Chunk; Inhalt des Tabs „Agent“, §3.8)
}
export function FeatureSlotsProvider(props: { slots: Partial<FeatureSlots>; children: ReactNode }): ReactNode;
export function useFeatureSlots(): FeatureSlots;  // nicht gesetzte Slots = neutrale Platzhalter von WP-14 (mit t())
```
WP-15 importiert nie aus `features/decisions`, WP-16 nie aus `features/transcript` (ESLint erzwingt
es, (h)). WP-20 setzt in `App.tsx` einen `FeatureSlotsProvider` mit den echten Komponenten;
Playgrounds setzen eigene. `sessionKey` an `Markdown`/`ToolInputPreview` (optional, R1W-20) wählt
den Host für Blob-Links (`/api/blob/:id` je Host); WP-16 reicht ihn immer durch.

**(e) Regel für `DecisionCard` (normativ, R1W-03, ADR-031 – Variante A).**
- `DecisionCard` rendert **offene und abgelaufene** Entscheidungen (`useDecision(key, id) ≠ null`,
  `state: 'open' | 'expired'`) und gibt nach der Auflösung (`decision.resolved`) **`null`** zurück.
- `placement: 'bar'` ist die **einzige bedienbare** Instanz (Antworten, Kürzel mit `scopeRef` der
  eigenen Leiste, Fokus nur durch Nutzeraktion, nie `autoFocus`, nie `role="dialog"`).
- `placement: 'transcript'` ist lesend: Plantext (über den Slot `Markdown`), Status (offen/abgelaufen
  „Fortsetzen & Plan freigeben“) und die Schaltfläche **„Zur Entscheidung“**, die
  `focusDecision(sessionKey, decisionId)` (`src/web/shell/decision-focus.ts`) aufruft – kein
  eigener Fokus-Diebstahl, keine zweite bedienbare Kopie.
- Die Leiste (WP-16) registriert dafür `useDecisionFocusHandler(sessionKey, (id) => …)`: Karte
  zeigen (z. B. umschalten) und fokussieren, `true` zurückgeben. Ohne Handler fokussiert
  `focusDecision` die Karte `[data-decision-id="<id>"]` in der Leistenregion
  `[data-decision-bar="<sessionKey>"]` (rendert `SessionPane`, `tabIndex=-1`) bzw. die Region.
- **Nach der Auflösung** zeichnet WP-15 den Endzustand selbst aus `tool_call.decision.outcome`
  (`plan_approved` mit Modus, `plan_revised`, `allowed`/`denied` …) und `tool_call.input`
  (`input.plan` über den eigenen Markdown-Renderer). WP-16 hat dafür nichts zu liefern.

**(f) Auth-Client.** `src/web/state/auth.ts` (WP-14) setzt den Client-Ablauf aus §5.1 um.

**(g) Abgeleitete Selektoren und Render-Isolation (normativ, R1W-02/04/05, ADR-032).** Features
lesen Session-Daten nur über die Hooks in `src/web/state/hooks.ts`, nie über `clientStore` oder die
Store-Form. Listen: `useTopLevelItemIds(key)` (Top-Level-Zeilen; Items mit `parentToolUseId`, deren
Tool-Call fehlt, erscheinen oben) + `useItem` je Zeile, Kinder einer Agent-Karte
`useChildItemIds(key, toolUseId)`; Meta `useSessionMeta(key)` (`hasView`, `loading`,
`unavailable`, `hasEarlier`, `conversationId`); eigene Ableitungen `useSessionSelector(key,
select, fallback)` bzw. `useSummarySelector(key, select, fallback)` (shallow verglichen, `select`
rein, teure Ergebnisse je `view.items` per WeakMap cachen). `useSessionView`/`useSessionState`
ändern sich mit **jedem** Delta – nur für Werkzeuge/Tests. Die Shell rendert die Slots über
memoisierte Wrapper; `SessionPane` liest nur Titel + Meta, Sidebar-Zeilen bekommen primitive Props.

**(h) Importgrenzen per ESLint (normativ, R1W-08, R0-22, ADR-034).** `eslint.config.js` sperrt:
Querimporte zwischen `features/transcript` und `features/{decisions,composer}` (relativ und über
`@web/features/…`), Feature-Importe in `src/web/{shell,state,lib,ui,playground}` (Features hängen
nur über Slots bzw. `import.meta.glob`), in `src/web/i18n` alles außer `features/<f>/i18n/{en,de}`,
`radix-ui` außerhalb `src/web/ui`, Store-Schreiber (`clientStore`, `updateHost`, `updateSession`,
`removeSessions`, `resetClientStore`) in Feature-Code (Tests ausgenommen), Node-Builtins mit und
ohne `node:` in `src/web` und `src/shared`. `App.tsx`/`main.tsx` dürfen Features importieren (WP-20).
Die Gegenrichtung ist erlaubt: Features dürfen Shell-Bausteine (Komponenten, Kanäle) importieren, z. B.
`features/profiles` → `shell/new-session/FolderBrowser`; reine Helfer gehören nach `src/web/lib`
(ADR-126).

**(i) Lokale Hinweise (normativ, R1W-07, ADR-033).** Kurzlebige Hinweise eines Fensters („kopiert“,
„Prompt nicht gesendet“, `DECISION_ALREADY_RESOLVED` aus einem anderen Fenster, Einstellung nicht
gespeichert) nur über `showNotice`/`showTextNotice`/`showErrorNotice` aus `src/web/state/notices.ts`;
die Shell zeigt sie in der Region des `NotificationCenter` (Fehler `role="alert"`, sonst
`role="status"`, Übersetzung beim Rendern). Keine eigenen Toast-Regionen in Features;
Validierungsfehler direkt am Eingabefeld bleiben inline. Phase 2 (ADR-126): Fehler einer Aktion aus
einem offenen Dialog zeigt der Dialog selbst (`Alert role="alert"`); die Hinweis-Region liegt über
modalen Dialogen und bleibt für Screenreader erreichbar; ein Hinweis kann eine Aktion tragen
(`NoticeOptions.action` → `ClientNotice.action?` = `{label, run}`, ein Knopf in der Karte, z. B. „Töne
aktivieren“). Technik (FIX-R4 F2): die Region hat `z-[60]` (über dem Overlay `z-50`) und
`aria-live="off"` – Radix' `hideOthers` lässt `[aria-live]`-Knoten aus, die Karten (`status`/`alert`) sind
die eigentlichen Live-Regionen; ein `pointerdown` bleibt in der Region, damit die Bedienung eines
Hinweises nicht als Klick neben den Dialog zählt.

**(j) Bundle (normativ, R1W-09, V1-02, V1-09, ADR-035).** Start-Bundle in Chunks `react`, `vendor`
(nur `$initial`-Module aus `node_modules`) und `index`; die Warnschwelle 500 kB bleibt Wächter.
Schwere, spät gebrauchte Teile (Markdown-Renderer, Shiki, Diff) lädt WP-15 per `import()`/
`React.lazy` – sie landen automatisch in eigenen Chunks. Phase 2 (R4W-19): `App.tsx` lädt die Slots
`SettingsPage` (ohne Fallback) und `ProfilesSettings` (mit Skelett) per `React.lazy` – Chunks
`preferences` und `profiles`, der Profil-Chunk wird mit der Seite vorgeladen; `PREFERENCES_SLOTS`
enthält nur `SettingsPage` (Wächter-Test in `App.test.tsx`). Shiki nur mit der JavaScript-Regex-Engine
(`shiki/core` + `shiki/engine/javascript`, keine Oniguruma-WASM – CSP ohne `'wasm-unsafe-eval'`).
Assets werden nie als `data:` inlined (`build.assetsInlineLimit: 0`); zod läuft im Web `jitless`
(`src/web/lib/zod-jitless.ts`, erster Import in `main.tsx`), damit kein `eval`-Probe gegen die CSP
läuft.

**(k) Composer und offene Entscheidungen (normativ, R2W-01/03/04, ADR-040 … ADR-043).**
- **Ziel-Sperre:** Enter im Composer beantwortet eine offene Entscheidung nur, wenn sie beim
  ersten Zeichen des aktuellen Entwurfs schon angezeigt war (≥ `ARM_DELAY_MS`), vom Haupt-Agent
  stammt oder per „Weiter planen“ (`requestComposerFocus(sessionKey, decisionId)`) gewählt wurde.
  Sonst sendet Enter normal; „Als Antwort senden“ ist dann ein expliziter Knopf. Nie eine Freigabe:
  Permission = deny + message, eine Frage = `answer` mit dem Text als „Andere“, mehrere Fragen =
  decline + message, Plan = revise.
- **Warteschlange:** gequeuete Prompts zeigt nur das Transkript (grau) plus das Kopfzeilen-Badge
  mit Anzahl; der Composer hat keine eigene Liste.
- **Modus/Modell:** bedienbar nur im Composer (Picker). Die Kopfzeile zeigt seit WP-147 (ADR-301) kein Modell
  und den Modus nur, wenn er vom normalen abweicht (Vorgabe des Profils, sonst „Manuell“; „Berechtigungen umgehen“
  immer).
  Bezeichnungen der Modi überall aus `shell.permissionMode.*` („Manual“/„Manuell“ für `default`).
- Gemeinsame Primitives aus Feature-Wünschen: `Disclosure` liegt in `src/web/ui` (ADR-044).

**(l) Versionen, Prüf-Zustand, veraltetes Fenster (normativ, R3-Fixes Web, ADR-070 … ADR-074).**
- **Versionen:** Die CLI-Version gilt je Session (`SessionSummary.cliVersion`, C.7) und steht als
  nicht bedienbarer Eintrag in der Kopfzeile (`header-cli-version`, seit WP-147 nur, wenn älter als
  `HostState.sdkClaudeCodeVersion` – dann rot), in der Session-Info und im Sidebar-Tooltip; Claude Code des Standardprofils (Version,
  Pfad), SDK, Parallax, Datenordner und FakeBackend stehen im Einstellungsmenü („Über diesen
  Server“, `host-info`). Versionsvergleich im Web nur über `src/web/lib/version.ts`.
- **Prüf-Zustand:** `claude.state === 'checking'` ist nie eine Warnung, sondern ein neutraler
  Hinweis (`setup-hint[data-state=checking]`).
- **Veraltetes Fenster:** In `version-mismatch` ohne frühere Verbindung bietet `HostGate` „Neu
  laden“ und „Server beenden“; letzteres über `shutdownServer()` (kurzlebiger Socket nur für
  `server.shutdown`, Timeout, nie hängend).
- **Querverbindungen ohne Feature-Importe** laufen über Shell-Module: `decision-focus.ts` („Zur
  Entscheidung“) und `transcript-follow.ts` (eigenes Senden → Transkript ans Ende).
- **Anzeigetitel:** Sidebar, Kopfzeile, Pane-Label, „Server beenden“-Liste und Benachrichtigungen
  nutzen `sessionTitle(summary)` (leerer Titel → Ordnername).
- **Layout:** einspaltige Grids im Transkript und in Karten mit `grid-cols-[minmax(0,1fr)]`, damit
  breite Inhalte (Codeblöcke) innen scrollen statt die Zeile zu verbreitern.
- **Kopfzeile und Sidebar (Phase 2, WP-35):** `SessionHeader` rendert die Leiste
  `data-slot="session-bar"` mit der Statuszeile `[data-slot="session-header"]` (ADR-042: nur Status;
  bedienbar ist dort nur der Titel – Inline-Umbenennen per Doppelklick, F2 oder `/rename`) und rechts
  **daneben, nicht darin,** dem „…“-Menü (`data-slot="session-menu"`: Frühere Unterhaltungen,
  Session-Info, externe Konsole …). WP-147 (ADR-301): die Task-Chips (`shell/header-tasks/`) sind Knöpfe in der
  Statuszeile – Status mit Sprung zum Task-Panel, keine Picker; die Leiste ist ein Container (`@container/bar`),
  Statustext, Session-Zeile und Context blenden nach ihrer Breite aus, nicht nach der des Fensters. Die Sidebar ist standardmäßig 288 px (`w-72`) breit (zweizeilige
  Einträge), per Griff 224–480 px (WP-90, je Fenster gemerkt); der
  „…“-Knopf je Zeile erscheint nur bei Hover oder Fokus, die Liste bleibt ein Tab-Stopp
  (Roving-Tabindex).

**(m) Seitenpanel, Dateiverweise, Anfragen Phase 3 (normativ, WP-50 §4.14 C, ADR-150).**
- **Panel-Host** `src/web/shell/side-panel/` (`SidePanelHost`, Zustand je `sessionKey`): Rahmen
  (`aside`, Breite, Titelzeile mit Tabs Plan · Datei · Dateien · Aufgaben, Schließen, Esc im Panel,
  Fokus-Rückgabe an den Auslöser); Inhalte nur über die Slots `PlanPanel`, `FilePanel`, `FilesPanel`,
  `TasksPanel`. `SessionPane` rendert den Host neben dem Transkript und den Slot `TaskStrip` direkt
  über dem Composer. Splitter und Überlagerung liefert WP-54; seit ADR-240 liegt das Panel erst unter 680 px
  Session-Fläche über dem Transkript (vorher 1100 px), daneben bleiben dem Transkript mindestens 360 px.
- **`FileLink`** (`FileLinkSlotProps`: `sessionKey`, absoluter Windows-`path`, `line?`, `col?`,
  `verify?` – Link erst nach erfolgreichem `file.statMany`, für Textverweise –, `variant?`
  `'inline' | 'chip' | 'menu'`, `children?`). Aufrufer lösen relative Pfade mit
  `resolveWindowsPath` gegen das `cwd` auf; Pfade, die `windowsPathIssue` nicht bestehen, bleiben
  Text und gehen nie an den Server (C.10, ADR-141).
- **Anfragen** (`src/web/shell/requests.ts`): `openFile {sessionKey, path, line?, col?}` (Datei-Tab),
  `sidePanel {sessionKey, tab: SidePanelTab | null}` (`SIDE_PANEL_TABS` = `plan`, `file`, `files`,
  `tasks`, WP-69 `subagent`; `null` schließt), `openSubagent {sessionKey, agentId, title, subagentType?}`
  (WP-69: Agent-Karte → Tab „Agent“ mit diesem Subagenten, §3.8), `attachFiles {sessionKey, files}` (Drop-Zone der Shell → Composer),
  `composerText {sessionKey, text}` (WP-66: „Zurückholen“ einer wartenden Nachricht → Text ins Feld bzw.
  als neuer Absatz an den Entwurf; ohne Composer `false`, dann Zwischenablage), WP-70 `login {profileId,
  hostId?, modal?}` (Anmelde-Dialog des Profils, §3.9) und `outputStyle {sessionKey}` (Ausgabestil-Dialog).
  `SETTINGS_SECTIONS` enthält `files` (Editor-Einstellung, ADR-144).
- **i18n/ESLint:** neue Namensräume `files` (`features/files/i18n`), `tasks` (`features/tasks/i18n`),
  `sidePanel` (`shell/side-panel/i18n`); `FEATURES` in `eslint.config.js` um `files` und `tasks`
  erweitert (keine Querimporte), `shell/side-panel` gehört zum Kern-Block (importiert keine Features).
- **Gemeinsame Code-Bausteine** (WP-15-Follow-up): `ui/{code-block,diff-view,copy-button}.tsx`,
  `ui/use-highlight.ts` und `lib/{highlight,languages,diff,sized-cache}.ts`; Texte (Kopieren, „mehr
  Zeilen“) kommen als Props.

### 2.4 Weitere Regeln für Pakete der Welle 1
- Feature-eigener State (z. B. Composer-Entwürfe) liegt in `features/<f>/state/`, Feature-Helfer in
  `features/<f>/lib/` – nie in `src/web/{state,lib}` (Welle 1b).
- Server-Pakete legen Helfer nur in ihrer `lib`-Datei laut §2.1 ab; fehlt etwas in einer fremden
  `lib`-Datei, wird es im Bericht angefragt (kein Duplikat).

### 2.5 Synthetische Test-Streams (R0-06)
Für SDK-Typen ohne aufgezeichnetes Fixture (`compact_boundary`, `api_retry`, `hook_*`,
`permission_denied`, `memory_recall`, `notification`, `informational`, `local_command_output`,
`tool_progress`, `task_progress`, `prompt_suggestion`, Modell-Fallback …) gibt es **`.ts`-Module**
im Fixture-Format v1: WP-12 `src/server/sessions/normalizer/synthetic/<name>.ts`, WP-13
`src/server/backend/fake/<name>.ts`, jeweils `export const events: FixtureEvent[]`, ein Test prüft
jedes Event mit `fixtureEventSchema`. Keine `.jsonl` außerhalb `test/fixtures/sdk/` – die sind
git-ignoriert und fehlen nach dem Merge.

## 3. Datenfluss

### 3.1 Server (Laufzeit)
```
AgentBackend.events ──▶ Engine(WP-13) ──push()──▶ LiveNormalizer(WP-12) ──▶ {ops, signals}
                          │                                               │
                          │◀──────────────── signals ─────────────────────┘
                          ├─ reduceStatus(facts, signal) → StatusFacts → SessionSummary
                          ├─ TranscriptStore.append(nicht-streamende upserts/removes)
                          ├─ SessionPublisher.publishOps(ops) / publishSummary(summary, urgent)
                          └─ Broker: canUseTool → Decision → decision.upsert / attachDecision
Client cmd ──▶ SyncHub(WP-10): parse, Idempotenz, ack ──▶ SessionSource.handleCommand
```
Der Hub hält pro abonniertem Eintrag einen materialisierten `SessionViewState` (dieselben Reducer wie
der Client, `applySessionOp` + `trimItems(LIMITS.snapshotItems)`) und baut daraus `session.snapshot`.

### 3.2 Client
```
Transport (WS | Memory) ──▶ ConnectionManager je Host ──parseServerMessage──▶
  host.state / summaries.*  ──▶ Host-Store (Summaries je sessionKey)
  session.snapshot / .ops   ──▶ viewStateFromSnapshot / applySeqOps (@shared/sync) ──▶ Session-Store
  ack                       ──▶ offene Befehle (cmdId) → parseCommandResult
Zustand-Selektoren je Session (useSummary, useDisplayStatus = deriveDisplayStatus, useSessionMeta,
useSessionSelector, useTopLevelItemIds, useItem, useDecisions; §2.3g) ──▶ Features (Transkript,
Entscheidungen, Composer); lokale Hinweise über state/notices.ts (§2.3i)
Features ──useCommand──▶ ConnectionManager.send(cmd) → {type:'cmd', cmdId, cmd}
```
`sessionKey = hostId:entryId` existiert nur im Client (`makeSessionKey`); auf dem Draht steht nur
`entryId`. Phase 1 hat genau den Host `local`.

### 3.3 Komposition und Start-Reihenfolge (WP-20a, `src/server/main.ts` + `src/server/app/compose.ts`)
`main.ts` lädt nur Config und Logging und ruft `startServer()`; alles andere setzt die
Kompositionswurzel `app/compose.ts` zusammen (einziger Ort, der alle Module kennt). Start:

| # | Schritt | Fehler → Exit-Code (`launcher/exitCodes.ts`) |
|---|---|---|
| 1 | `loadConfig()` (Flags > `PARALLAX_*` > Defaults; Host immer `127.0.0.1`; FakeBackend auf/unter dem echten Datenordner verboten, R3-02; `validation` `--validate`/`PARALLAX_VALIDATE`, Default `log`, Tests `throw`, R3-05; `toasts` `--toasts=native\|off`/`PARALLAX_TOASTS`, Default `native` unter Windows, `off` unter Vitest bzw. `NODE_ENV=test`, ADR-082) | ungültig → 1 |
| 1a | Home-Lock `acquireHomeLock(home)` (`main.ts`, vor Log und erstem Store, ADR-054) | `busy` → 5 (Text nennt bei `access_denied` einen anderen Windows-Benutzer) |
| 2 | `initLogging({home, dev, level, console: dev oder TTY})` – Datei `logs/parallax.*.log` immer; vom Launcher gestartet (stdout = `server.out.log`) ohne Konsole; danach Crash-Handler (`app/crash.ts`: `unhandledRejection`/`uncaughtException` → `fatal` + geordneter Shutdown, Exit 1; ADR-064); Phase 2: `config.notes` (WP-33, z. B. verworfener Port aus den Settings) als `warn` | 1 |
| 3 | Single-Instance: `findRunningServer({home})` (Lockfile + Health; neben dem Home-Lock nur noch für Server älterer Builds ohne Pipe) | Server läuft für dieses Home → 5 |
| 4 | `createServerInstance()`, Stores in fester Reihenfolge: Registry, Settings, `processes.json`, Profile (`openProfileStore`, `profiles.json`, WP-32), Kataloge (`openCatalogStore`: `model-catalogs.json`, `account-limits.json`; `createCommandCatalogStore`, WP-31), Auth-Secret (lesen vor jedem Schreiben), Blobs/Decisions/Transkripte (lazy; Transkript-Validierung `config.validation`) – eine `createStoreWarnings()`-Instanz für alle | `StoreVersionTooNewError` → 3 (Datei unverändert), sonst 1 |
| 5 | Backend nach `config.backend`: `fake` = `createFakeBackend({speed: 1})` (interaktives Szenario) + `createFakeClaudeIntegration({store})` (kein `claude`-Prozess) + `createFakeConsoleLauncher({runMs: 1500, onRun → simulateConsoleTurn})`; `sdk` = `createSdkBackend()` per dynamischem Import + `createClaudeIntegration({appVersion, profiles: store})` (`resolveClaude` je Profil) + `createConsoleLauncher()` (ADR-104). Systemintegration (WP-33): `createSystemIntegration({available, repoRoot, home})`, `available` nur mit `repoRoot` (aus `main.ts`) und `systemIntegrationAvailable(config)` (`sdk`, kein Dev, echtes Home – bzw. `systemIntegration: 'on'`) | 1 |
| 6 | `createSessionManager({backend, claude, stores (inkl. catalogs, commandCatalogs), consoleLauncher, systemIntegration, toasts: createNativeToasts({enabled: config.toasts === 'native', …}), host: {Versionen aus readSdkManifest(), dataDirLabel, dev, port: () => tatsächlicher Port, systemIntegration: available}, hostCommands: [createProfileCommands(…), createFsCommands()], onSettingsChanged → system.apply, extraWarnings → system.warnings, onShutdownRequested})` (mit `fake` ohne Herzschlag, `processSnapshotMs: 0`) → `createSyncHub({source: manager, instance, validation: config.validation})` → `manager.attachPublisher(hub)` → `warnings.onChange`/`system.onChange → publishHostState`, `profileStore.onChange → manager.onProfileChanged()` (ADR-102) → `await manager.start()` (Recovery, Fortsetzen-Pläne und externe Konsolen wiederherstellen; Waisen im Hintergrund). Phase 3 (WP-60, ADR-140 … 146): vor dem Manager `createFileService({home, entries: Registry + Profil, transcripts, settings, launcher, warnings})` – `launcher` mit `fake` immer der aufzeichnende Opener (`file.open (fake): …` im Log, kein Prozess), sonst der echte; `fileService.commands` in `hostCommands`; Anhang-Store `createAttachmentFileStore` als `stores.attachments`; der Publisher ist `observedPublisher(hub, fileService.observeOps)` – der Datei-Index sieht jeden Op-Batch vor dem Hub, Fehler dort nur Log | 1 |
| 7 | UI-Snapshot `prepareWebRoot` (`dist/web` → `PARALLAX_HOME/ui/<buildId>`, nur bei passender `dist/web/build.json`, ADR-066) → `createApp({config, instance, auth, blobs, hub, webRoot, files})` (Phase 3: `files` = Datei-Dienst für `GET`/`HEAD /api/file`) – die App ruft `hub.attach` selbst auf; `webRoot` = der Snapshot (bzw. `dist/web` neben `dist/server.js`), im Dev-Modus keiner (Vite); `/api/health` meldet `config.backend` | 1 |
| 8 | `createServerShutdown(…)` + `installSignalHandlers()` – **vor** `listen`, damit Signal und `server.shutdown` den Rahmen immer finden; `onShutdownFrame(shutdown)` gibt ihn an `main.ts` (Crash-Handler schon während des Starts, CR-10) | – |
| 9 | `app.listen({host: 127.0.0.1, port})` (Port 0 = frei) | `EADDRINUSE` → 4 (Meldung enthält „EADDRINUSE“), sonst 1 |
| 10 | `writeServerLock({home, port: tatsächlicher Port, instance, launcherToken})` – erst jetzt gilt der Server für den Launcher als bereit; danach `publishHostState()` (jetzt mit `HostState.port`) | 1 |
| 11 | Hintergrund: „Profil testen“ für jedes ungeprüfte Profil (`checkedAt === null`), Default zuerst, nacheinander, auch nach jeder Profiländerung für neue Profile, nie während des Beendens (WP-40) → `publishHostState` (echtes `claude` nur mit `sdk`); erstes `system.apply(settings)` (Protokoll-Handler, Autostart) | nur Log |

Schlägt ein Schritt ab 5 fehl, läuft dieselbe Aufräumfolge wie beim Beenden (ohne `exit`), dann
schreibt `main.ts` die Ursache ins Log und als **letzte** Zeile auf stderr (der Launcher zeigt sie
aus `server.out.log`) und beendet sich mit dem Code. Läuft zu dem Zeitpunkt schon ein Shutdown
(Crash-Handler oder Signal ab Schritt 8), wartet der Fehlerpfad auf ihn statt doppelt aufzuräumen.
Ein unerwarteter Fehler ab Schritt 8 beendet den Server geordnet (Lockfile weg, Stores geflusht),
davor nur Log schließen und Exit 1 (CR-10).

**Beenden** (`server.shutdown` – die Engine antwortet zuerst und ruft `onShutdownRequested` →
`shutdown.stop('command')` –, SIGINT/SIGTERM/SIGBREAK/SIGHUP → `stop('signal')`, zweites Signal →
sofort 130; unerwarteter Fehler → `stop('error', 1)`, ADR-064): `manager.shutdown()` (Befehle →
`SERVER_SHUTTING_DOWN`; Herzschlag und Timer aus, Broker eingefroren – offene Entscheidungen bleiben
als Records offen und sind nach dem Neustart `expired`; keine Benachrichtigungen und keine
KI-Titel-, Context- oder Git-Abfragen mehr; je Session parallel (C.8, ADR-090): wartet sie auf
eine Entscheidung und ist ihre Queue leer, ohne Hintergrund-Task, erst `interrupt()` (≤ 1 s);
wartet sie mit gequeueten Prompts oder Hintergrund-Tasks, weder `interrupt` noch `close()` (beides
startet weitere Arbeit), sondern sofort `taskkill /T /F` und danach `PROMPT_NOT_DELIVERED` je nie
gestartetem Prompt; sonst `close()` und bis zu `shutdownKillAfterMs` **5 s ab diesem `close()`**
warten, erst dann `taskkill /T /F`; nach insgesamt 15 s Kill der Reste (`error`-Log); ≤ 2 s auf
eine laufende Waisen-Prüfung warten – spätere Ergebnisse ignoriert –, Stores flushen,
`backend.dispose()`). Der Shutdown-Rahmen (`launcher/shutdown.ts`) begrenzt diesen Schritt auf 20 s
und beendet, falls er nach `SHUTDOWN_SWEEP_GRACE_MS` (8 s, nach dem C.8-Fenster der Engine) noch
läuft, zusätzlich die direkten Kindprozessbäume des Servers (`killChildProcessTrees`). Danach,
jeder Schritt mit Timeout (5 s, Stores 10 s): `app.close()` (WS-Close 4503, Hub entsorgt) → auf ein
laufendes `system.apply` warten (kein `reg.exe` überlebt den Server, Phase 2) → auf eine laufende
Profilprüfung warten (R4-13) → Session-Dateiindex flushen (`files.flush()`, `entries/<id>/files.json`,
Phase 3, ADR-145) → alle Stores
schließen (inkl. Profile und Kataloge, umgekehrte Reihenfolge) → Lockfile freigeben (nur das eigene) → Home-Lock freigeben → Logzeile
„shutdown: done“ mit `totalMs` und Dauer je Schritt (`stepsMs`) → Log-Datei schließen (im
`exit`-Wrapper) → `exit(code)`. Live (Code-Review-Fixes): wartende + arbeitende Session → 6,6 s
bis zum Prozessende (5 s Fenster + `taskkill` des Baums mit laufendem `ping`).

| Start | Backend | Claude-Integration | Home |
|---|---|---|---|
| `pnpm dev` (`--dev --backend=fake --port=4712`) | Fake | Fake | `.parallax-dev` |
| `pnpm dev:live` | SDK | echt | `.parallax-dev` |
| `pnpm start` / `parallax.cmd` | SDK (Default ohne `--dev`) | echt | `%LOCALAPPDATA%\Parallax` |
| `pnpm start` mit `PARALLAX_BACKEND=fake` bzw. `--backend=fake` (Smoke/E2E des echten Startpfads) | Fake | Fake | `PARALLAX_HOME` |

Der Launcher löst Backend, Home, Port, Validierung und Toasts mit derselben `loadConfig` auf und
übergibt sie explizit (`serverArgsFor`, `--toasts` seit CR-11). Validierung ausgehender Werte (Hub, Transkripte, R3-05/ADR-063):
`--validate`/`PARALLAX_VALIDATE`, sonst unter Vitest bzw. `NODE_ENV=test` (E2E) `throw`, in Dev und
Prod `log` (verwerfen, zählen, gedrosselt loggen). Das FakeBackend auf (oder unter)
`%LOCALAPPDATA%\Parallax` verweigert `loadConfig` (R3-02, ADR-061).

**Launcher (WP-21, R3-04/ADR-062):** ein Launcher je Datenordner gleichzeitig (Pipe
`parallax-launch-…`; ein zweiter wartet und öffnet dann ein Fenster des Servers), ein Build je
Checkout (`parallax-build-…`); läuft ein Server mit anderem Backend als angefordert (Health
`backend`), bricht er mit `backend_mismatch` ab. Das Fenster ist **nur Chrome** (ADR-136; kein
Rückfall, keine Umschaltung; ohne Chrome `chrome_not_found`, Exit 1, der Server läuft weiter,
`--print-url` als Ausweg). Chrome startet mit eigenem Profil `<home>\chrome` ohne Anmeldung und Sync
(`--disable-sync`, `--allow-browser-signin=false` → `signin.allowed=false`; ein frisches Chrome-Profil
meldet sich auch ohne Schalter nicht implizit an, gemessen mit Chrome 156; ADR-060/136), mit
`--no-first-run`, `--no-default-browser-check` und ohne Autoplay-Sperre
(`--autoplay-policy=no-user-gesture-required`, nur der eigene Origin, ADR-120). Vor jedem Fenster
erlaubt der Launcher Web Notifications für den eigenen Origin in diesem Profil
(`grantChromeNotifications`, `<home>\chrome\Default\Preferences`: `profile.content_settings.exceptions.
notifications["http://127.0.0.1:<port>,*"] = {setting: 1}`, zusammengeführt und atomar; unlesbare
Prefs bleiben unangetastet → Hinweis „Parallax uses Windows notifications instead“; ADR-082).
Das Edge-Profil `<home>\edge` älterer Versionen bleibt liegen (README „Chrome-Profil“).

### 3.4 Remote Control (WP-64)

Remote Control verbindet das installierte `claude` einer Session mit claude.ai bzw. der Claude-App
(interne SDK-Methode `query.enableRemoteControl`, SDK 0.3.322; Spike 12.11.2026).
- **SDK-Grenze** (`backend/remoteControl.ts`, `AgentSession.setRemoteControl`; Claudes Standard über
  `readClaudeSettings`, WP-73/ADR-201):
  Laufzeit-Prüfung der internen Methoden (fehlen → `REMOTE_CONTROL_UNAVAILABLE`), Antwort per zod (Link
  nur `https://claude.ai`, `isClaudeSessionUrl`), Control-Fehler → `REMOTE_CONTROL_AUTH`/
  `POLICY_DISABLED`/`FAILED {reason}`; das Ergebnis ist eine Union, wirft nie. `--replay-user-messages`
  ist immer gesetzt (Remote Control lässt sich zur Laufzeit schalten).
- **Zustand:** Wunsch `Entry.remoteControlWanted` (persistiert), Bridge je Unterhaltung
  (`Conversation.bridgeSessionId`/`sessionUrl`), Live-Zustand nur mit Prozess aus `system/bridge_state`
  (`EntryState.remote`: off → connecting → connected, nicht-terminaler Fehler → reconnecting, terminal/
  Richtlinie → failed). Die Summary trägt `remoteControl {state, sessionUrl, error, wanted}`;
  `HostState.remoteControlDefault` zeigt Claudes eigene Einstellung (Standardprofil).
- **Fremde Turns:** ein Prompt aus der App kommt als Replay mit fremder uuid → `user_message`
  `source: 'remote'`; Status, Queue (ignoriert fremde uuids) und Kosten laufen wie bei eigenen Turns.
  Eine Entscheidung, die die CLI abbricht, während die Bridge steht, endet `answered_elsewhere`.
- **UI:** Telefon-Symbol in der Sidebar-Zeile (Zustand ≠ off) und in der Kopfzeile (auch nur gewünscht)
  mit Menü (Ein/Aus, „In der Claude-App öffnen“, Link kopieren; geöffnet werden nur claude.ai-Links),
  Hinweis „Aus der Claude-App“ am Prompt, Einstellung „Remote Control für neue Sessions“.
- **Erweiterung (WP-65):** weitere Bridge-Messages sind je ein Eintrag in `normalizer/bridge.ts`
  (`task_summary`/`post_turn_summary` speisen seit WP-65 Live-Satz und Turn-Fazit, §3.5).

### 3.5 Übersicht (WP-65)

Was eine Session gerade tut und getan hat, ohne sie zu öffnen; dazu Titel, Limits, Hintergrund, Links.
- **Live-Satz und Turn-Fazit:** `SessionSummary.activity` (nur während eines Turns; CLI-Satz aus
  `system/task_summary` – nur mit Remote Control –, sonst das neueste laufende Haupt-Tool mit Ziel, sonst
  „thinking“; gedrosselt auf 2 s, `sessions/overview.ts` `ActivityTracker`) und `turnSummary` (CLI-Fazit
  `system/post_turn_summary` des letzten Turns, sonst Rückfall: erste Zeile der Antwort ohne Markdown;
  persistiert). Die Web-UI zeigt beides als zweite Zeile unter dem Namen und in der Kopfzeile
  (`@web/lib/activity` `sessionLine`, Parallax-Wörter je Werkzeug, „braucht dich“ mit Symbol).
- **„Seit du zuletzt hier warst“:** `SessionSummary.lastSeenAt` (Server: Präsenz eines sichtbaren
  Fensters endet, Prompt/Freigabe aus der Claude-App; nie rückwärts). Die Karte rechnet der Client aus den
  geladenen Items (`features/transcript/lib/since.ts`); der Wert beim Öffnen gilt.
- **Auto-Titel:** nach dem ersten echten Turn je Unterhaltung `generateSessionTitle(…, {persist: true})`
  (SDK intern, `backend/overview.ts`), nur solange kein eigener Titel gesetzt ist; „Titel neu erzeugen“
  (`session.regenerateTitle`, `persist: false`, danach `/rename` an die CLI). Fehlt die Methode, bleibt die
  bisherige AI-Titel-Abfrage.
- **Limits:** die experimentelle Nutzungsabfrage (`readUsage`, alle 5 min solange ein Prozess läuft, die
  erste 10 s nach einem Spawn; je Profil eine Abo-Session) mischt ihre Fenster in die Abo-Limits des Profils
  (`mergeUsage`, ADR-114); `rate_limit`-Ereignisse wirken weiter sofort.
- **Hintergrund:** `session.backgroundTasks {toolUseId|null}` → `query.backgroundTasks()` (Ctrl+B des
  Terminals); UI an laufendem Bash/Agent, „Alles in den Hintergrund“ und Strg+B im Composer.
- **Externe Links:** Host-Befehl `link.open {url}` öffnet http(s)-Links im Standardbrowser
  (`host/linkCommands.ts`: Registry → `spawnGui`); kann der Host nicht, öffnet die Web-UI den Link selbst
  (`window.open`, Hinweis). Mit dem FakeBackend wird nur aufgezeichnet.
- **Transkript-Ansicht:** `Settings.transcriptView` (`compact`/`all`) statt `localStorage`; der alte Wert
  wird einmal übernommen.

### 3.6 Seitenfragen und Zurückholen (WP-66)

Eine **Seitenfrage** (`/btw`) beantwortet das installierte `claude` aus der laufenden Unterhaltung, ohne sie
zu verändern (interne SDK-Methode `query.askSideQuestion`, SDK 0.3.322; nichts davon steht im
claude-Transkript, Resume und Kontext bleiben unberührt).
- **SDK-Grenze** (`backend/sideQuestion.ts`, `AgentSession.askSideQuestion(question, {history, signal,
  onRetry?})`): Laufzeit-Prüfung der Methode, Antwort per zod (`response` String, `synthetic` Boolean optional,
  `refusalFallback.fallbackModel` optional; andere Form = nicht verfügbar), Ergebnis als Union `SideQuestionResult` (wirft nie): `ok` (Antwort oder
  `null`), `unavailable`, `busy` (`side_question_busy`), `cancelled`, `failed`.
  `system/control_request_progress` `api_retry` geht an die einzige offene Seitenfrage (`onRetry`), sonst
  wird es nur gezählt (`ignoredCounts`).
- **Engine** (`sessions/sideQuestions.ts`): die Engine besitzt die Items `side_question` (der Normalizer sieht
  sie nie) – `pending` sofort in der aktuellen Unterhaltung (`order` per `LiveNormalizer.claimOrder()`, ID
  `px:<conversationId>:<order>`), dann ein `item.upsert` mit Antwort bzw. Fehler; persistiert im Item-Log wie
  jedes andere Item. **Faden:** `threadId` = ID der ersten Frage, Nachfragen schicken die beantworteten
  Fragen des Fadens als `history` (älteste zuerst, höchstens 10). Abbrechen über `AbortSignal` (sofort
  `cancelled`, eine späte Antwort fällt weg); Prozessende oder Server-Stopp → offene Fragen `failed`
  (`SESSION_NOT_RUNNING`), ein nach einem Absturz noch `pending` geloggtes Item wird beim Laden repariert.
  Löschen entfernt den ganzen Faden (`item.remove`). Seitenfragen ändern weder `unread`, Benachrichtigungen,
  Status noch `lastActivityAt`; eine offene hält den Prozess aber wach (Leerlauf-Schlaf wartet).
- **Zurückholen** einer wartenden Nachricht: `session.withdrawQueued` → `query.cancelAsyncMessage(uuid)`
  (`AgentSession.withdrawQueued`); `true` = aus der CLI-Warteschlange entfernt (Queue-Eintrag weg, das folgende
  `command_lifecycle cancelled` ändert nichts mehr), `false` = schon übernommen (nichts ändert sich). Noch nicht
  quittierte Einträge (`sending`) verlassen die Queue immer.
- **UI:** Karte im Transkript an der Stelle der frühesten geladenen Frage des Fadens (eigener Chunk, Token
  `--side-question`/`--side-question-surface`, Rolle „sichtbar“, nie in einer Schrittgruppe), Seitenfragen-
  Modus im Composer (Umschalter, `/btw`), „Kurz fragen…“ im Sidebar-Kontextmenü (Popover an der Zeile; zu,
  bevor die Antwort kam → Hinweis der Session), „Zurückholen“ an wartenden Nachrichten (Shell-Anfrage
  `composerText`, §2.3). Keine Kosten je Karte (sie stecken in den Session-Kosten).
- **FakeBackend:** Antwort nach 600 ms mit Frage, Nachfrage-Nummer und Turn-Zustand; Hebel per Option
  (`sideQuestions`) oder Schlüsselwort in der Frage (`fake:busy`, `fake:unavailable`, `fake:fail`,
  `fake:none`, `fake:synthetic`, `fake:fallback`, `fake:retry`, `fake:slow`); eine wartende Nachricht mit
  `fake:taken` gilt als schon übernommen.

### 3.7 Session-Info mit Reitern (WP-67)

Der Dialog „Session-Info“ zeigt außer der Übersicht (`detail.init`, letzter Start) sieben Reiter, die der
**laufende** `claude`-Prozess beantwortet – nur auf Anfrage (Reiter öffnen, „Aktualisieren“), kein Polling, kein
Cache.
- **SDK-Grenze** (`backend/sessionInfo.ts`, `AgentSession.readInfo(section)`/`mcpAction(server, action)`/
  `reload(what)`): interne Query-Methoden des SDK 0.3.322 (`getStatus`, `getMemoryDialog`, `getSkillsDialog`,
  `getHooksListing`, `listPermissionRules`, `mcpServerStatus`, `exportConversation`; Aktionen
  `reconnectMcpServer`, `toggleMcpServer`, `reloadSkills`, `reloadPlugins`), zur Laufzeit geprüft
  (`SESSION_INFO_METHODS`). Fehlt eine Methode oder meldet die CLI „is not available in this build/on this
  connection/in a cloud-hosted session“ → `null` (= nicht verfügbar, einmal geloggt, kein Fehler-Toast). Parser je
  Reiter tolerant (zod), Listen gekappt (`SESSION_INFO_LIMITS`), unbekannte Felder nur gezählt bzw. skalare als
  Zeilen (`extra`); MCP-Konfiguration (außer `type`) und Hook-`editable` werden nie weitergegeben. Zeitlimits
  `infoMs` 30 s, `infoActionMs` 60 s.
- **Engine** (`sessions/sessionInfo.ts`): ein Start im Lifecycle-Lock wird abgewartet, ohne laufenden Prozess
  `SESSION_NOT_RUNNING` (kein Auto-Wake – der Reiter bietet „Session starten“ = `session.resume`). Archiviert/extern
  über die Entry-Gates. Antworten werden nie geloggt oder gespeichert (Status-Zeilen tragen Kontodaten).
- **UI** (`web/shell/navigation/session-info/`): jeder Live-Reiter ein eigener Lazy-Chunk; Texte als
  **Lazy-Namensraum** (`translateFrom`, nicht im Start-Chunk, nicht in `dictionary.de`); schmales Fenster → Select;
  letzter Reiter je Fenster (sessionStorage, localStorage als Vorgabe neuer Fenster). Export: Text + Dateiname vom Server, Download im Browser (`lib/download`).
- **FakeBackend/FakeHost:** alle Reiter ohne Kontodaten, MCP-Zustandsautomat (`fake-search` failed → Neu verbinden →
  connected), `fresh-skill` nach „Skills neu laden“; Hebel `unavailable`, fehlschlagende Aktionen, lange Listen
  (Option `sessionInfo` bzw. Schlüsselwörter `fake:info-*`; Web: `host.info`).
- **`pnpm cli-check`** (Schritt 2e): jede Lese-Methode einmal, Schema geprüft; Profilfeld `sessionInfo` (neun
  Booleans), eine Abweichung ist ein Befund.

### 3.8 Subagent-Verlauf und Hook-Läufe (WP-69)

**Subagent-Verlauf** – lesend, nur auf Anfrage, nichts gespeichert.
- **Quelle:** die CLI schreibt den ganzen Verlauf eines Subagenten nach
  `<projekt>/<sessionId>/subagents/agent-<agentId>.jsonl` (Prompt, Thinking, Texte, Werkzeuge); der Live-Stream
  trägt davon nur die Werkzeugaufrufe. Agent-ID = `task_started.task_id` (`tool_call.task.taskId`); nach einem
  History-Import ohne Task steht sie im Agent-Ergebnis (`agentId` strukturiert bzw. Zeile `agentId: …` im Text,
  Web `features/transcript/lib/agent-id.ts`), geprüft mit `subagentIdSchema` (keine Pfadzeichen).
- **Backend** (`AgentBackend.readSubagentHistory {sessionId, cwd, launch, agentId, from}`): Worker-Pool-Op
  `subagentSlice` im History-Worker des Profils (`CLAUDE_CONFIG_DIR`) – `getSubagentMessages`, aber nur die
  Nachrichten ab `from` gehen über die Thread-Grenze, dazu `total`, `previousUuid` (Nachricht `from-1`) und
  `lastUuid`. Datei fehlt → `total: 0`.
- **Engine** (`sessions/subagentTranscript.ts`, Befehl `session.subagentTranscript`, §5.2): je (Eintrag,
  Claude-Session, Agent) ein inkrementeller History-Akkumulator (`createHistoryAccumulator`, dieselben Bausteine wie
  der Import, Subagent-`parent_tool_use_id` entfernt) – ein Poll liest nur neue Nachrichten. Stimmt `previousUuid`
  nicht mit der zuletzt gelesenen uuid überein (Datei neu geschrieben), wird von vorn gelesen. LRU mit höchstens
  8 Verläufen, 5 min nach dem letzten Lesen verworfen; Lesevorgänge eines Verlaufs nacheinander. Eigene Liste mit
  `order` ab 1 (stabil, solange sie wächst), Seiten `offset`/`limit` (≤ 200, Standard 100, `offset` null = Ende),
  `running` = Prozess läuft und der Task des Agenten ist live (Werkzeugaufruf in `pending`/`running`/`background`
  oder gelisteter Hintergrund-Task); das letzte offene Item endet dann `running`, sonst `interrupted`. Kein Prozess
  nötig: ruhende, archivierte und externe Einträge lesen die Datei.
- **UI** (Slot `SubagentPanel`, Lazy-Chunk in `features/transcript/subagent/`): Agent-Karte → „Verlauf“
  (`OpenTranscriptButton`, nur mit Panel-Host und bekannter Agent-ID) → Anfrage `openSubagent` → Seitenpanel-Tab
  „Agent“ (ein Subagent je Session, der zuletzt geöffnete). `useSubagentTranscript` liest beim Öffnen das Ende,
  danach alle 1,5 s ab dem ersten noch offenen Item (`pollOffset`), solange `running`; Stopp beim Schließen/Wechsel
  des Tabs (Unmount), bei verborgenem Fenster (beim Sichtbarwerden ein Lesen) und nach einem Fehler („Erneut
  versuchen“). Zeilen mit denselben Komponenten wie das Haupttranskript (`TranscriptItemView`, `StepGroupLine`,
  kompakt/ausführlich nach `transcriptView`), `readOnly` blendet Stop und „Hintergrund“ aus; folgt dem Ende wie das
  Transkript, „Frühere Einträge laden“ holt die Seite davor. Texte von Panel, Knopf und Hook-Zeilen liegen im
  Lazy-Namensraum `features/transcript/i18n-lazy/` (wie WP-67, nicht im Start-Chunk).
- **FakeBackend:** `fake:subagent` und `fake:background` legen über `FakeHistoryStore.recordSubagent` einen
  Verlauf an, der während des Laufs wächst (`fake/wp69.ts`).

**Hook-Läufe.** `includeHookEvents: true` (SDK-Optionen): je Lauf ein `hook_started` + ein `hook_response`
(`outcome`, `exit_code`, `output`) → Item `system/hook` (`upsert` je `hook_id`) mit `exitCode` (2 = blockierend).
`Settings.hookDisplay` (Standard `failed`): `failed` zeigt nur Läufe mit `outcome !== 'success'` als
Fehlerhinweis („Hook PreToolUse hat Write blockiert“ bzw. „… fehlgeschlagen (Exit-Code n)“, Ausgabe aufklappbar);
`all` zeigt zusätzlich erfolgreiche Läufe – kompakt als Schritt „Hook“ in den Schrittgruppen, ausführlich als dezente
Zeile; `off` keine Hook-Zeilen, ein fehlgeschlagener SessionStart/Setup-Hook bleibt sichtbar. Gruppierung: eigene
Rollen-Codes (`k` erfolgreich, `f` fehlgeschlagen, `F` fehlgeschlagener Start-Hook), die `buildRows` erst mit der
Einstellung auflöst. History enthält keine Hook-Läufe (die CLI schreibt sie nicht ins JSONL). FakeBackend:
`fake:hooks`.

### 3.9 Anmelden aus Parallax und Ausgabestil je Projekt (WP-70)

**Anmelden je Profil** – ohne Terminal, Ablauf als Zustand (Muster wie ADR-170; ADR-Vorschläge in WP-70 §3).
- **Backend** (`AgentBackend.startLogin {launch, cwd}` → `LoginSession`): ein eigener, kurzlebiger CLI-Prozess
  (`SdkSession` im Anmelde-Modus: `settingSources: []`, `persistSession: false`, `strictMcpConfig`, keine
  Profil-Flags, stderr nur als Länge geloggt) mit den **internen** SDK-Methoden `claudeAuthenticate(true)` →
  `{manualUrl, automaticUrl}`, `claudeOAuthCallback(code, state)`, `claudeOAuthWaitForCompletion()`; sie stehen
  nicht in `sdk.d.ts` und werden zur Laufzeit geprüft (`backend/login.ts`, `hasLoginMethods`; fehlen sie →
  `LOGIN_UNAVAILABLE`, Rückfall „/login im Terminal“). Links nur `https`; aus dem Ergebnis verlässt nur
  `account.subscriptionType` das Backend (zod-Schema ohne E-Mail/Organisation); CLI-Texte werden klassifiziert,
  nie weitergegeben (`loginErrorOf`: „No active claude_authenticate flow“/Timeout → `expired`, „Login blocked“/
  `forceLoginMethod` → `LOGIN_BLOCKED`, Prozessende → `process`, sonst `code`/`failed`). `LoginSession` lehnt nie ab
  (Union-Ergebnisse) und leert den Event-Strom bis zum Prozessende.
- **Host** (`host/login.ts`, Befehle `profile.login`/`profile.loginCode`/`profile.loginCancel`): je Profil höchstens
  ein Ablauf (Generationszähler), `cwd` `<PARALLAX_HOME>\login`, Launch-Spec des Profils ohne `PARALLAX_ENTRY_ID`.
  `starting` → `waiting` (Link per `link.open` im Standardbrowser; zweiter Klick öffnet ihn erneut) → `verifying`
  (Code `code#state`, Link mit `code`/`state` oder nackter Code + `state` des manuellen Links) → `done`/`failed`;
  10 min Lebenszeit wie die CLI; ein falscher Code beendet den CLI-Ablauf (`LOGIN_FAILED code`, „Erneut versuchen“
  startet neu). Nach Erfolg `checkProfile` (Status/Banner) und `SessionManager.onProfileLoggedIn` (Remote Control,
  das mit `REMOTE_CONTROL_AUTH` scheiterte, verbindet neu).
- **Zustand an die Clients:** `ProfileSummary.login {state, url, manualUrl, subscriptionType, error, at}` (Default
  `idle`), von der Engine über `loginState` in `host.state` gemischt; nichts persistiert.
- **UI:** Knopf „Anmelden“ (`shell/login/LoginButton.tsx`, Start-Chunk) an Fehler-Items `CLAUDE_AUTH_FAILED`/
  `CLAUDE_NOT_LOGGED_IN` (weg, sobald `login.at` nach dem Fehler `done` meldet), am Einrichtungshinweis, in „Neue
  Session“, im Profiltest und als Aktion `signIn` bei `REMOTE_CONTROL_AUTH`; der Dialog (`LoginDialog.tsx`,
  Lazy-Chunk + Lazy-Namensraum) ist nicht-modal (modal nur aus einem modalen Dialog heraus).

**Ausgabestil je Projekt.** Der Stil steht in `<cwd>\.claude\settings.local.json` (`outputStyle`) und gilt für
alle Sessions des Projekts ab ihrem nächsten Turn.
- **Lesen:** bei `ready()` der Runtime `AgentSession.readOutputStyles()` (`initializationResult()` → `output_style`,
  `available_output_styles`; das Konto daraus wird nie gelesen) → `SessionSummary.outputStyle` und
  `SessionDetail.availableOutputStyles` (`detail.patch`); jedes `init` aktualisiert `outputStyle`.
- **Schreiben:** `session.setOutputStyle {style}` → `AgentSession.setOutputStyle` =
  `updateSettings('localSettings', {outputStyle})` im Prozess der Session (nur dieser Schlüssel; ein ruhender
  Eintrag startet ohne Turn). Andere laufende Sessions desselben Projekts zeigen den neuen Stil erst mit ihrem
  nächsten `init`.
- **UI:** Kopfzeilen-„…“ → „Ausgabestil…“ (Dialog) und Session-Info-Reiter „Status“ (`shell/output-style/`,
  Lazy-Namensraum); archiviert/extern nur lesend.
- **cli-check:** prüft die drei Anmelde-Methoden nur auf Existenz (nie aufgerufen) und macht einen Stil-Rundlauf in
  einer zweiten, isolierten Session mit `settingSources: ['local']` (die Probe-Session hat `[]`, `updateSettings`
  lehnt sie ab); Profilfelder `login`, `outputStyleSetting`.

### 3.10 Was läuft wo (WP-71)

Welche Sessions arbeiten und was in ihnen läuft – in der Seitenleiste, ohne sie zu öffnen.
- **Ein Zählmodell:** `@shared/tasks` (aus `web/lib/task-rows.ts` verschoben) baut die Task-Zeilen
  (`buildTaskRows`: Tool-Calls mit `task`, `task_notification`, Hintergrundliste; ohne `ambient` und ohne
  Vordergrund-Shells – ADR-158, seit WP-154 auch die des Haupt-Agenten, ADR-305) und zählt sie nach Art (`runningTaskCounts`: `agents`,
  `shells`, `other` = Workflows/Unbekanntes). Task-Panel, die Task-Chips der Kopfzeile (WP-147, vorher der Zähler am Knopf „Tasks“) und Server rechnen damit;
  `web/lib/task-rows.ts` re-exportiert nur noch (plus `selectTaskSources` mit Cache).
- **Server:** `SessionSummary.runningTasks {agents, shells, other, items ≤ 5 {kind, subagentType, label ≤ 120}}`
  (null = nichts läuft; Default null). `EntryState.updateRunningTasks` rechnet aus dem Engine-Spiegel nur, wenn
  ein Op Task-Quellen berührt (`touchesTasks`: Task-Item-Upsert, `item.remove`, `conversation.reset`,
  `detail.patch.backgroundTasks`) – nie je Text-Delta –, vorn und hinten gedrosselt auf
  `runningTasksMinMs` (2 s; virtuelle Timer), gleiche Werte senden kein `summary.upsert`. Ohne Runtime
  (Prozessende, Crash, Entfernen) → null; der Normalizer leert beim `process_exit` eine gemeldete
  Hintergrundliste (`detail.backgroundTasks: []`, kein Signal).
- **Live-Zeile während einer Entscheidung:** ein Werkzeug in `awaiting_decision` bleibt die Tätigkeit
  (`ActivityTracker`, Vorrang vor laufenden Werkzeugen; Ziel für `AskUserQuestion` = erste Frage, für
  `ExitPlanMode` = erste Planzeile) – die Zeile zeigt „Braucht dich: …“ statt zu verschwinden.
- **Web:** Sidebar-Zeile neben dem Titel Agent-/Terminal-Symbol + Zahl (`shell/running-tasks.tsx`
  `RunningCounts`, „9+“, für Screenreader in Worten), Tooltip-Abschnitt „Läuft gerade“ (bis 5 Einträge, „und
  n weitere“; eigener Chunk `navigation/RowTasksDetail.tsx`, geladen, sobald eine Zeile Tasks zeigt); Kopfzeilen-Knopf „Tasks“ mit hervorgehobenen Zählern nach Art (aus dem Detail der Session,
  gleiche Zahlen wie das Panel) und Name „Aufgaben – es läuft: 2 Agenten und 1 Shell“. Arbeitende, startende
  und Hintergrund-Sessions pulsieren in Zeile und Rail (§7).
- **FakeBackend:** `fake:workers` (zwei Hintergrund-Agenten + eine Hintergrund-Shell, enden nacheinander);
  Playground `nav-sidebar-running`.

### 3.11 Claudes Modell-Einstellungen (WP-73)

Claudes eigene `model`- und `modelPicker`-Einstellungen gelten auch in Parallax (ADR-199…201).
- **Lesen:** `AgentSession.readClaudeSettings()` – ein `getSettings`-Control je Bereitschaft und je
  `session.refreshModels` (`backend/claudeSettings.ts`, tolerant):
  - `model` = `ANTHROPIC_MODEL` (Settings-`env` vor Start-Env), sonst Settings-`model`;
  - `modelPicker` nur aus policy > flag > user;
  - dazu `remoteControlAtStartup` (WP-64).
- **„Default“:** `Entry.claudeModel` (auch in der Summary) = Profil-`--model`, sonst das Settings-Modell.
  `session.setModel(null)` sendet bei laufendem Prozess das frisch gelesene `claudeModel` (die CLI nähme sonst
  ihr eingebautes Default-Modell). `modelSetting` bleibt `null`.
- **Katalog:** `withClaudeSettings` markiert die `modelPicker`-Zeilen (`ModelOption.curated`) und behält die
  Tail-Zeile des Eintrags (`opusplan` → „Opus Plan“, von der CLI nur für Sessions darauf gelistet) aus dem vorigen
  Profilkatalog.
- **UI:** `effectiveModelOption` (Auslöser, Aufwand, Fast, Auto, `/effort`, `/fast`). Die Default-Zeile sagt
  „Folgt deinen Claude-Einstellungen: X“. Die Gruppe „Deine Modelle“ steht vor „Weitere Modelle“. Jedes Öffnen
  lädt neu.

### 3.12 Update in der App (WP-87…89, ADR-220/222)

- **Dienst** (`src/server/update/service.ts`, Port `update/ports.ts`): in `compose.ts` nach den Stores erzeugt (liest
  und löscht `update-result.json`), Host-Befehle `update.*`, `HostState.app`/`update`, `start()` nach dem Lockfile
  (Prüfung 60 s später, dann alle 12 h, nur im Paket mit `updates.check`), Schritt `update` vor den Stores. Ohne
  Installation (`--install-root` fehlt) Status `unsupported`.
- **Prüfen/Vorbereiten:** `latest.ts` (GitHub-Download-URLs, Signatur, Downgrade-Schutz), `prepare.ts` (Sperre
  `install`, Download mit Hash, `zip.ts` listet und entpackt per `tar.exe`, `stageVersion`, `cleanupVersions`). „Aus
  Datei“: `POST /api/update/package` (Klasse `mutation`, Stream nach `<root>\downloads`), dieselbe Pipeline.
- **Wechsel:** `update.apply`/`rollback` → `apply.ts` startet `versions\<alt>\dist\launcher.js --apply-update=<v>
  --wait-pid=<server>` (detached, ohne Shell) und wartet auf den Handschlag (`handoff.ts`). Nach `READY` setzt
  `requestRestart` das Neustart-Flag und stößt das Herunterfahren an: Close 4504, das Abräumen verschont den
  Orchestrator (`sparePids`). Der Orchestrator (`launcher/applyUpdate.ts`) wartet auf das Ende des Servers, prüft,
  sichert (Restore-Modus: Sicherung einspielen), schreibt den Marker `pending`, schaltet `current.json` um und startet
  die neue Version per `launchLocked`; ohne gesunden Start der Rückweg (Daten, `current.json`, Marker `failed`, alte
  Version). Protokoll `<home>\logs\update-<zeit>.log`.
- **Fenster:** Phase `restarting` (§5 „Client-Ablauf“ Punkt 6), danach Neuladen bei neuer Build-ID; der Server meldet
  `justUpdated`/`failedUpdate` aus dem Marker; die UI (`features/updates`) zeigt Hinweis, Banner und „Was ist neu“
  (`GET /api/changelog`, Abschnitte aus dem signierten `CHANGELOG.md`), Lizenzen über `GET /api/notices` (beide
  Klasse `file`).
- **Test-Build:** nur `scripts/build-server.ts --update-test` setzt `__PARALLAX_UPDATE_TEST__` (lokale Endpunkte und
  Schlüssel aus der Umgebung); normale Bundles enthalten den Zweig nicht (`app/bundle.test.ts`).

### 3.13 Ausbau 1: Git, Worktrees, Review, Suche, Elicitation (WP-110…117, ADR-250…256)

Contracts v5 (`PROTOCOL_VERSION` 8, `docs/wp/WP-110.md` §4/§8). Ob ein Rechner die neuen Dienste hat, meldet
`HostState.features {git, search, overview, favorites}` (Default `false` für ältere Gegenstellen); das Web fragt
`useSessionFeature(sessionKey, feature)` (`state/hosts.ts`) und blendet danach aus.

- **Git-Dienst** (`src/server/git/**`, WP-111, ADR-252): Host-Befehle `git.{status,diff,fileDiff,commit,branchCreate,
  branchSwitch,push}` und `worktree.{list,inspect,remove}` (ohne Lebenszyklus-Sperre, in `compose.ts` als
  `HostCommandHandler`). `git` nur absolut über `runFile`, Pfade nach `--`, `GIT_TERMINAL_PROMPT=0`; lesend
  `-c core.fsmonitor=false` und `GIT_OPTIONAL_LOCKS=0`; Grenzen aus `LIMITS`. Der Session-Diff (`scope: 'session'`)
  beginnt an der Merge-Base mit `worktree.baseRef` bzw. an `Entry.baseSha` (ADR-253).
- **Worktrees** (`sessions/worktrees.ts`, WP-111/114, ADR-250/251): `session.create.worktree` legt vor dem Eintrag
  einen Worktree an (`<repoRoot>/.claude/worktrees/<name>`) oder übernimmt einen vorhandenen; `Entry.cwd =
  worktree.path`, `Entry.worktree`, `Entry.baseSha`. Setup/Teardown aus `settings.projects` laufen sichtbar über
  `TerminalService.runScript` (Zustand in `SessionSummary.worktreeSetup`), Portblock `PARALLAX_WORKTREE_PORT` über
  `buildEnv`. Archivieren/Entfernen fragt im Web über die Anfrage `worktree.cleanup` (Slot `WorktreeCleanup`;
  WP-142: `onDone` nach dem Archivieren bzw. Entfernen). `/exit` im Composer (WP-142, ADR-295) archiviert über die
  Anfrage `session.exit` (Seitenleiste) und wählt danach die nächste Session der sichtbaren Liste.
- **Arbeitsordner der CLI** (`sessions/workDir.ts`, WP-130, ADR-275): wechselt die CLI mit `EnterWorktree` in einen
  Worktree, hält `Entry.workDir` ihn (Live-Ergebnis `worktreePath`; `ExitWorktree` oder `init.cwd` = `cwd` → null).
  `effectiveCwd(entry)` gilt für Dateiwurzeln und `files.project` (Startordner bleibt zusätzliche Wurzel), Git (Diff-Basis
  = Merge-Basis von `Entry.baseSha` und `HEAD`, `GitEntry.followed`), Branch und HEAD-Wache, neue Shells
  (`TerminalEntryInfo.workDir`) und „Shell im Ordner öffnen“, im Web für relative Verweise und das Dateien-Panel.
  Start, Resume, externe Konsole, Claude im Terminal, Worktree-Skripte, Gruppierung, Favoriten und Projekte bleiben
  bei `Entry.cwd`.
- **Review** (`sessions/review.ts`, `store/review.ts`, WP-111/113, ADR-254): Befehle `review.*` (Host-Befehle), Store
  `ReviewStore` (`entries/<id>/review.json`), Sync nur über die Ops `review.upsert`/`review.remove` in
  `SessionDetail.review`. Tab `changes` des Seitenpanels (Slot `ChangesPanel`, Kopfzeilen-Knopf „Änderungen“).
- **Suche** (`src/server/search/**`, WP-112/115, ADR-255): `search.query` scannt in einem Worker die Logs dieses
  Rechners, Antwort im Ack, eine neuere Anfrage desselben Fensters beendet die ältere (`SEARCH_FAILED {reason:
  'superseded'}`); `transcript.loadAround` lädt um einen Treffer (`TranscriptStore.readAround`, `lib/transcriptWindow.ts`).
  Web: Anfrage `search.open`, Slot `SearchDialog`.
- **Übersicht** (WP-112/115): `session.setUnread` (Eintragsbefehl, Status-Ereignis `mark_unread`),
  `notifications.mutedProjects` (der Notifier prüft selbst, kein Port), angeheftete Sessions schlafen nicht.
- **Elicitation** (WP-112/116, ADR-256): `StartSessionRequest.onElicitation` → Broker → Entscheidung `elicitation`
  (Status `needs-answer`, Zähler `decisionCounts.elicitation`, Benachrichtigung `question`), Antwort
  `{action: 'accept' | 'decline' | 'cancel', content}`; Fixture-Ereignisse `elicitation`/`elicitationResult`.

### 3.14 Favoriten (WP-119, ADR-258)

`settings.favorites` (geordnet, je Rechner) hält häufig genutzte Verzeichnisse mit Name, Symbol oder Buchstaben, Farbe und
Profil. Der Server speichert nur; alles andere macht das Web:

- **Index** (`state/favorites.ts`): die Favoriten aller Rechner des Fensters in Anzeigereihenfolge, `find(hostId, path)`
  nach den Pfadregeln des Rechners. Zweifach gemerkt (Referenzen, dann Inhalt): Jede `host.state`-Nachricht bringt eine
  neue, gleiche Liste, und die Zeilen der Seitenleiste dürfen dafür nicht neu rendern.
- **Sofortstart** (`lib/quick-start.ts`, `shell/favorites/quick-start.ts`): unbenutzte Session, die ist wie eine neue,
  wieder zeigen, sonst `session.create`, sonst „Neue Session“ vorausgefüllt (Worktree-Standard des Projekts – welches,
  sagt `worktree.list` –, Profil nicht nutzbar). Wer inzwischen eine andere Session gewählt hat, behält sie (Hinweis).
- **Ändern** (`state/favorite-changes.ts`): die ganze Liste über `settings.update`, je Rechner eine nach der anderen;
  nur für Rechner mit `features.favorites`, auf anderen Rechnern nur mit „Verwalten“. Dialog über die Anfrage
  `favorite.edit`.
- **Anzeige:** `shell/favorites/FavoriteIcon`; welcher Ordner zählt, sagt `sessionProjectPath` (Worktree → Haupt-Repo).

### 3.15 Sicherheit der Kopplung (WP-120…125, ADR-259…263)

Normativ ist `docs/wp/WP-76.md` §B.15. A = steuernder, B = freigebender Rechner.

- **Aufheben** ist auf B eine synchrone Sache des Speichers (`remote/service.ts`: Generation, Epoche der Identität, Sockets,
  Terminals, `kAuth`); die Dateien folgen in einer Reihe. Kein Schreiben, das vorher begann, holt eine Kopplung zurück.
- **Ablauf** (`@shared/coupling`, beide Seiten): 90 Tage fest, 30 Tage ohne Verbindung. B weist sofort ab und löscht nach
  15 min auf der monotonen Uhr.
- **Kennung des Prozesses** (`hosts/instances.ts`, `remote/instances.ts`): A hat je Prozess und Kopplung ein Geheimnis nur im
  Speicher, sein Hash steht vor der ersten Verbindung auf der Platte. B nimmt Kennungen der Reihe nach auf; meldet sich eine
  abgelöste auf einer späteren Verbindung, gibt es zwei Prozesse: Missbrauch. A prüft umgekehrt die Liste aus `health` und
  meldet Fremde. `HostsService.seal()` beendet alle Verbindungen synchron, bevor die Sperre des Datenordners frei wird.
- **Missbrauch** löscht auf B sofort und ruft `SessionManager.stopWork()` (`sessions/stopWork.ts`): eine Epoche sperrt alles,
  was vorher ankam, dann enden die Prozessbäume. Dasselbe tut „Aufheben“ mit „Laufende Claude-Arbeit beenden“.
- **Offene Entfernungen** (`hosts/removals.ts`): was B noch nicht bestätigt hat, fragt A weiter, nur mit `DELETE peer/self`.
- **Dateien:** A `hosts-security.json`, B `remote/security.json` – streng geprüft, dauerhaft geschrieben, nie in einer Sicherung.

### 3.16 Geplante Sessions (WP-160, ADR-315/316)

Normativ ist `docs/wp/WP-160.md` §4/§5. Ein Plan startet zu festen Zeiten eine normale Session.

- **Contracts:** `@shared/schedules` (Plan, Lauf, Datei, Zusammenfassung, reine Zeitregeln mit IANA-Zeitzone als
  Parameter). `HostState.schedules` (ohne Prompt), `HostState.timeZone`, `features.schedules`; `Entry.scheduledRun`
  bzw. `SessionSummary.scheduledRun` markieren Läufe.
- **Server** (`src/server/schedules/`, Paket 160a): Speicher `schedules.json` (Verlauf je Plan ≤ 50), Takt alle 30 s
  gegen `core.now()` in einer seriellen Warteschlange, Write-ahead `queued` vor jedem Start; Prüfungen der Reihe nach:
  pausiert → zu spät (Frist 5 min, verpasst) → voriger Lauf aktiv (`isRunActive` über die Fakten aller nicht
  archivierten Läufe) → bekanntes Limit (verschoben oder ausgelassen) → Start über den Kern von `session.create`.
  Befehle `schedule.*` und `profile.models` als Host-Befehle. Der Notaus (`onStopWork`) pausiert alle Pläne.
- **Meldungen:** `notify.schedule` (keine Session dahinter): Kanalwahl `routeHostNotice` (`sessions/notifier.ts`, ohne
  „Session wird angesehen“), Hub `SessionPublisher.notifySchedule`, native Toasts `NativeToasts.showSchedule` (eigener
  Tag, ohne Klickziel), Beobachter `RelayEvents.notifySchedule` → `hosts/relayToasts.ts`. Ton und Toast folgen der
  Einstellung „Fehler“. Im Web: `ClientState.scheduleNotices`, Zustellung in `notifications/delivery.ts` (Aktion „Pläne
  öffnen“), Texte `notifications/schedule-texts.ts`.
- **Web:** Dialog über die Anfrage `schedules` (`SchedulesHost` im AppShell nimmt sie sofort an, der Slot `Schedules`
  lädt lazy; features/schedules, Paket 160b). Zeile der Seitenleiste, Abzeichen der Läufe und Einstiege (Paket 160c).
  Angebotene Modi in `web/lib/permission-modes.ts` (Formular: Auto zuerst, dazu `dontAsk`).
- **Stufe 2 (WP-161, ADR-319/320):** Einmal-Pläne (`once`, danach `completedAt`), Schwelle für das 5-h-Fenster, höchste
  Laufzeit unbeaufsichtigter Läufe (`scheduledRun.attended`/`deadlineAt`/`stopped`, Stopp über die Notaus-Variante je
  Eintrag). Der Planer rechnet den nächsten Termin nur über `nextDueOf`; ein Einmal-Plan trägt in `recurrence` einen
  Rückfall-Rhythmus nur für ältere Webs. Limits für Pläne: jedes Fenster ≥ 100 % mit künftigem Reset (auch bei
  Extra-Nutzung). Neue Eingaben bietet das Web nur bei `features.schedulesV2`; `save` übernimmt fehlende Felder.
  „Später senden“: `session.schedulePrompt`/`session.laterPrompt`, Speicher `entries/<id>/later-prompts.json`,
  Zeitgeber je Eintrag in `sessions/laterPrompts.ts`, Senden über den Kern von `session.send` (prüfen → entnehmen →
  `flush` → senden). Klickziel `parallax://schedules[/<hostId>][/<scheduleId>]` → Hash `schedules=` → Dialog „Pläne“.

## 4. Source of Truth (A.3)

| Daten | maßgeblich | persistiert in | live über |
|---|---|---|---|
| Transkript (Anzeige) | eigenes Item-Log | `entries/<id>/<cv>.transcript.jsonl` | `session.ops` |
| Claude-Kontext, Resume | Claude-JSONL | `<configDir>/projects/…` | – (nur Fallback/Import, Worker je Config-Dir) |
| Eintrag, Titel, Profil, `cwd` | Registry | `sessions.json` | `summary.upsert` |
| Status-Fakten | Engine (`reduceStatus`) | `lastRunState`, `lastError`, `contextPct` | `summary.upsert` |
| Offene Entscheidungen | Broker (Speicher) | Metadaten `decisions.json`, Pläne `plans/v<N>.md` | `decision.*`-Ops |
| Tatsächlicher Modus / Modell | `init`/`status` bzw. `assistant.message.model` | `permissionMode`, `lastModel` | Summary |
| Profile, Settings | Server | `profiles.json` (Phase 2, ADR-102; ohne Datei nur „Standard“), `settings.json` | `host.state` (Profile ohne Env/Args; volles Profil nur per `profile.get`) |
| Modell-Kataloge je Profil, Abo-Limits (Phase 2, ADR-114; `curated` und Tail-Zeile ADR-200) | Engine | `model-catalogs.json`, `account-limits.json` | `detail.models`, `host.state.accountLimits` |
| Slash-Befehle je Eintrag (Phase 2, ADR-108) | Engine/Normalizer | `entries/<id>/commands.json` (Cache) | `detail.commands` |
| Externe Konsole (Phase 2, ADR-104) | Engine | `Entry.external` | Summary `external`, Item `handoff` |
| Blobs (Bilder, Volltexte, Uploads) | Blob-Cache | `blobs/` | `/api/blob/<id>`; Upload `POST /api/attachments` (ADR-103) |
| Entwürfe, Panelgrößen, gewählte Session | Client | `localStorage`/`sessionStorage` | – |
| Deltas, Retry, Rate-Limit-Banner, Hooks | Speicher | – (geht bei Neustart verloren, akzeptiert) | Ops |

## 5. Sync-Protokoll (`src/shared/protocol.ts`)

**Endpunkt** `GET /api/ws`; Auth per Geräte-Cookie und Origin/Host **im Upgrade**, `Sec-Fetch-Site`
nur falls vorhanden (A.8, §5.1, V1-01). Ein JSON-Objekt pro Frame, Diskriminator `type`. `PROTOCOL_VERSION = 8`
(Phase 2, ADR-100: neue Fehlercodes, System-Event `handoff`, neue Befehle → 2; Phase 3, ADR-140:
zehn neue Fehlercodes und neun Befehle → 3; WP-87: Updates in der App → 4; WP-76: mehrere Rechner → 5;
WP-95, ADR-236: System-Events `attachments_missing` und `peer_message_hold` → 6; WP-102b: neue Shells → 7;
WP-110, Ausbau 1: Git, Worktrees, Review, Suche, Elicitation → 8). Vor dem
Verbinden fragt der Client `GET /api/auth/status` (ein abgelehnter Upgrade ist im Browser nur Close
1006).

**Handshake:** `hello{protocolVersion, buildId, serverInstanceId, serverVersion, serverStartedAt}` →
`clientHello{protocolVersion, buildId, clientId, presence}` → `host.state` → `summaries.snapshot`.
Nachrichten vor `clientHello` → `error` + Close 4400. Client-Reaktion auf `hello`: andere
`protocolVersion` oder `buildId` → `location.reload()` (höchstens 1× je 30 s, sonst Banner
`PROTOCOL_VERSION_MISMATCH`); neue `serverInstanceId` → Full-Resync; gleiche Instanz → Abos mit
`sinceSeq`, unbestätigte Befehle mit **derselben** `cmdId` erneut.

**Kanal 1 (host-weit, an alle Clients):** `host.state`, `summaries.snapshot`, `summary.upsert`,
`summary.remove` – immer ganze Objekte, Last-Writer-Wins je `entryId`. Änderungen an `status`,
`title`, `permissionMode`, `model`, `lastError`, `archived`, `pinned` sofort; nur `context`,
`lastActivityAt`, `lastResultExcerpt` höchstens 1×/s je Eintrag (Trailing-Flush).

**Kanal 2 (Abo je Session):** `subscribe{entryId, sinceSeq?}` / `unsubscribe`. Seq pro Eintrag,
startet je `serverInstanceId` bei 1, eine Seq pro `SessionOp`; Ringpuffer `LIMITS.ringBufferOps`.
Antwort ist genau eine von `session.snapshot` (kein `sinceSeq` oder außerhalb des Puffers),
`session.ops` (Replay, ggf. leer) oder `session.unavailable`; danach Live-`session.ops`. Ops:
`item.upsert`, `item.delta` (`text`/`thinking`/`inputPartial`), `item.remove`, `conversation.reset`,
`decision.upsert`, `decision.resolved`, `detail.patch` (ersetzt genau die genannten Felder). Der Client
prüft `ops[0].seq === lastSeq + 1`, bei Lücke `subscribe{sinceSeq: lastSeq}`. Phase 2:
`conversation.reset.hasEarlier` (Wechsel in eine frühere Unterhaltung, ADR-107) – die Engine schickt
danach das Log-Ende der Unterhaltung als `item.upsert`.

**Host-Befehle (Phase 2, ADR-100/101):** `profile.get|save|delete|setDefault|test|validate` und
`fs.listDirectory` tragen keine `entryId` (`HOST_COMMAND_NAMES`); die Engine reicht sie an
`HostCommandHandler` weiter. `profile.get` liefert das vollständige Profil inklusive Env-Werten nur in
der `ack` an das anfragende Fenster. Neue Eintragsbefehle: `session.switchConversation`,
`session.openExternal`, `session.reclaim`, `session.consoleCommand`, `session.continueAfterLimit`;
`session.setPinned/setArchived/setFastMode` werden umgesetzt. Regeln: §5.2.

**Phase 3 (ADR-140 … ADR-151):** Neue Host-Befehle `file.stat`, `file.statMany`, `file.open
{target: editor|explorer|default, line?, col?}`, `files.session`, `files.project` (alle mit `entryId`,
die der Datei-Dienst selbst prüft) und `editor.detect` (ohne) – sie stehen in `HOST_COMMAND_NAMES`,
laufen an der Lebenszyklus-Sperre vorbei und gehen an `FileService.commands`. Neue Eintragsbefehle der
Engine: `session.stopTask {taskId}`, `plan.list`, `plan.read {version}` (WP-93: mit `annotations`),
`decision.annotatePlan {decisionId, annotations}` (WP-93, ADR-234: ersetzt die Anmerkungen der offenen
Plan-Entscheidung, verteilt per `decision.upsert`; Arten `comment`, `strike` und – WP-140 §4, ADR-293 – `replace`
mit `replacement` (Default `''`), das Feedback baut nur der Client); `decision.respond`
`approve_fresh_context {mode, editedPlan}` ist umgesetzt (ADR-147). `promptInput` hat zusätzlich
`pastes` (eingefügte Texte, die wörtlich in `text` stehen → SDK `inline_pastes`, ADR-146);
`attachments` dürfen Bilder, PDFs und beliebige Dateien referenzieren. `conversation.reset.trigger`
kann `fresh_session` sein. Inhalte von Dateien kommen nie über WS, sondern per `GET /api/file` (§5.1).

**Delta-Bündelung:** Der Hub puffert `item.delta` je `(itemId, field)` und flusht alle
`LIMITS.deltaFlushMs` (40 ms) **oder** sofort vor jeder anderen Op desselben Eintrags; zusammengelegte
Deltas sind **eine** Op. Der Client wendet Ops pro Animation-Frame an.

**Befehle:** `{type:'cmd', cmdId, cmd:{name, …}}`, der Server antwortet genau einmal mit
`ack{ok:true, result}` bzw. `ack{ok:false, error}`; `result` passt zu `commandResultSchemas[name]`.
Idempotenz host-weit: Cache `cmdId → ack` (LRU 1000, TTL 10 min); Duplikat während der Ausführung wartet
auf dasselbe Ergebnis, danach wird das gecachte `ack` erneut gesendet. Ungültige Nachricht ohne gültige
`cmdId` → `error{INVALID_MESSAGE}`, mit gültiger `cmdId` → `ack{VALIDATION_FAILED, params.path}`.
Phase-1-Pflicht und Semantik je Befehl: Befehlstabelle in `docs/wp/WP-02.md` §7.5, ergänzt und
vorrangig durch §5.2. Eingabefelder sind begrenzt (`LIMITS.modelChars`, `planChars`, `answerChars`,
`questionChars`, `answersMax`, `selectedMax`, `buildIdChars`; R0-08).

**Entscheidungen:** Server-`DecisionId`, mehrere offene je Session (älteste zuerst), erster Klick
gewinnt. Der Client sendet **Absichten** (`remember: <Ziel>`, `acceptEdits`, Antworten, Plan-Modus),
der Server baut `PermissionResult`/`updatedPermissions` selbst aus den gespeicherten `suggestions`
(F.3, ADR-012). Andere Fenster erhalten `decision.resolved`.

**Präsenz/Benachrichtigungen (A.9):** `presence{focused, visible, viewingEntryId, typing,
systemNotifications?}` nach jeder Änderung (entprellt 250 ms). Der Server wählt je Ereignis genau
einen Kanal: fokussiertes, sichtbares Fenster zeigt die Session → nichts, sonst
`notify{delivery:'in_app'}` dorthin; sonst `system` an genau einen (zuletzt fokussierten) Client –
bei Gleichstand bzw. „nie fokussiert“ der mit Web Notifications, dann der sichtbare, dann der zuletzt
verbundene (ADR-129). Der Hub merkt sich `lastFocusAt` je `clientId` über Reconnects
(`HUB_LIMITS.focusMemory`); je Ereignis loggt die Engine eine `debug`-Zeile `notification route`.
Mit nativen Toasts (`HostState.nativeNotifications`, ADR-082): darf dieser Client keine Web
Notifications zeigen (`systemNotifications: false`) → nativer Windows-Toast des Servers +
`in_app` an ihn; ohne Client → nur der native Toast (sonst nichts). Welches Ereignis:
`notificationFor` (§7). Das Chrome-App-Fenster bekommt die Berechtigung vom Launcher (eigenes Profil,
§3.3); seine Web Notifications zeigt Chrome unter Windows selbst als eigene Popups
(`--disable-features=SystemNotifications`, ADR-297): Chromes Windows-Toast startete beim Klick das normale Profil ohne
Anmeldung, das eigene Popup gibt den Klick an die Seite (Fenster nach vorn, Session wählen). Viele auf einmal (ADR-298):
ein Ton je Schwall (der wichtigste); von Chromes drei Popup-Plätzen verdrängen wichtige die unwichtigsten. `systemNotifications`
meldet das Fenster als `Notification.permission === 'granted'`; fehlt die Freigabe, übernimmt der
native Toast. Der native Toast (`sessions/nativeToasts.ts` → `lib/toast.ts`, Texte en/de nach
`settings.language`) läuft je Aufruf als eigene PowerShell, nacheinander; ist die letzte offene
Entscheidung beantwortet oder die Session gesehen (ungelesen → gelesen), nimmt der Server ihn wieder
aus dem Benachrichtigungscenter. Ein deterministischer Fehler (CLM/AppLocker, kein WinRT) schaltet
den Kanal für den Serverlauf ab (`HostState.nativeNotifications: false`); andere (Timeout,
`Show`/`History.Remove`) zählen, ab dem dritten in Folge pausiert er (1 min, verdoppelt, ≤ 15 min;
ADR-091). Das Banner „Benachrichtigungen
aktivieren“ erscheint nur ohne native Toasts. Ein Klick auf den nativen Toast schließt ihn nur –
außer mit der Phase-2-Option `settings.notifications.openOnClick` (ADR-109): dann trägt der Toast
`parallax://session/<entryId>`, der HKCU-Protokoll-Handler startet den Launcher mit `--open`, und der
öffnet ein App-Fenster mit `#code=…&session=<entryId>`. Mehrere Rechner (WP-81, ADR-207): Toasts des Wächters
für Sessions eines freigebenden Rechners tragen `parallax://session/<hostId>/<entryId>`, das Fenster öffnet mit
`#session=<hostId>:<entryId>`; der freigebende Server schickt dorthin, wo er sonst selbst toasten würde
(zuletzt fokussiert war ein Fenster über den Fernzugang), `notify{delivery:'system'}` an den Wächter. Phase 2 außerdem: „Nicht stören“,
Toast/Ton je Ereignis, `focusedElsewhere` und `doneMinSeconds` aus den Einstellungen (Server
filtert), Töne spielt der Client per Web Audio.

### (a) Erstverbindung
```mermaid
sequenceDiagram
  participant C as Client (Fenster)
  participant H as SyncHub
  participant E as Engine
  C->>H: WS-Upgrade /api/ws (Cookie, Origin, Host; Sec-Fetch-Site falls vorhanden)
  Note over H: Prüfung im Guard und erneut in der WS-Route, sonst HTTP 400/401/403 ohne WS
  H-->>C: hello {protocolVersion, buildId, serverInstanceId}
  C->>H: clientHello {protocolVersion, buildId, clientId, presence}
  H-->>C: host.state
  H-->>C: summaries.snapshot
  C->>H: subscribe {entryId}
  H->>E: loadView(entryId), falls nicht im Cache
  H-->>C: session.snapshot {seq, items (max. 150), hasEarlier, decisions, detail}
  H-->>C: session.ops (live)
```

### (b) Reconnect mit Replay bzw. Lücke → Snapshot
```mermaid
sequenceDiagram
  participant C as Client
  participant H as SyncHub
  Note over C,H: Verbindung bricht ab, Client kennt lastSeq = 120
  C->>H: WS-Upgrade
  H-->>C: hello {serverInstanceId wie zuvor}
  C->>H: clientHello
  C->>H: subscribe {entryId, sinceSeq: 120}
  alt Seq 121 und folgende im Ringpuffer
    H-->>C: session.ops {ops 121 bis 135}
  else außerhalb des Ringpuffers oder größer als aktuelle Seq
    H-->>C: session.snapshot {seq: 135}
  end
  C->>H: cmd {dieselbe cmdId} für unbestätigte Befehle
  H-->>C: ack aus dem Idempotenz-Cache, nicht erneut ausgeführt
  Note over C: Später Lücke in Live-Ops (ops[0].seq ungleich lastSeq + 1)
  C->>H: subscribe {entryId, sinceSeq: lastSeq}
```

### (c) Neue `serverInstanceId` → Full-Resync, neue `buildId` → Reload
```mermaid
sequenceDiagram
  participant C as Client
  participant H as Server (neu gestartet oder neu gebaut)
  C->>H: WS-Upgrade
  H-->>C: hello {protocolVersion, buildId, serverInstanceId}
  alt protocolVersion oder buildId anders als im Client
    C->>C: location.reload(), höchstens 1x je 30 s, sonst Banner PROTOCOL_VERSION_MISMATCH
  else serverInstanceId neu
    C->>C: Summaries, Transkripte, Seqs verwerfen, offene Befehle mit CONNECTION_LOST beenden
    C->>H: clientHello
    H-->>C: host.state, summaries.snapshot
    C->>H: subscribe {entryId} ohne sinceSeq
    H-->>C: session.snapshot
  end
```

### (d) Prompt während eines Turns (`next`) → Queue → Streaming → Final
```mermaid
sequenceDiagram
  participant C as Client
  participant H as SyncHub
  participant E as Engine
  participant N as Normalizer
  participant B as AgentBackend / claude
  C->>H: cmd session.sendPrompt {prompt, priority: next}
  H->>E: handleCommand
  E->>N: registerPrompt(messageUuid)
  E->>B: send {uuid, priority: next}
  E->>H: publishOps(detail.patch queue, state sending)
  H-->>C: ack {messageUuid}
  H-->>C: session.ops [detail.patch queue]
  B-->>E: command_lifecycle queued
  E->>H: detail.patch queue (state queued)
  B-->>E: command_lifecycle started
  E->>N: push
  N-->>E: item.upsert user_message, Signal prompt_lifecycle
  E->>H: item.upsert user_message, detail.patch queue ohne den Prompt
  B-->>E: stream_event content_block_start / delta
  N-->>E: item.upsert assistant_text (streaming), item.delta
  Note over H: item.delta gebündelt (40 ms oder vor jeder anderen Op)
  B-->>E: assistant (fertiger Block, gleiche message.id)
  N-->>E: item.upsert assistant_text (streaming false)
  B-->>E: result, danach session_state_changed idle
  N-->>E: item.upsert turn_result, Signale turn_result und session_state idle
  E->>H: publishSummary(status idle, unread), TranscriptStore.append
```

### (e) Entscheidung in zwei Fenstern (erster Klick gewinnt)
```mermaid
sequenceDiagram
  participant W1 as Fenster 1
  participant W2 as Fenster 2
  participant H as SyncHub
  participant K as Broker (Engine)
  participant B as AgentBackend
  B->>K: canUseTool(Bash, input, suggestions)
  K->>H: decision.upsert {id, offer}, tool_call status awaiting_decision
  H-->>W1: session.ops [decision.upsert]
  H-->>W2: session.ops [decision.upsert]
  W1->>H: cmd decision.respond {allow, remember: session}
  W2->>H: cmd decision.respond {deny}
  H->>K: handleCommand (Fenster 1 zuerst)
  K->>B: PermissionResult allow + updatedPermissions (vom Server gebaut)
  K->>H: decision.resolved {outcome allowed, byClientId W1}, item.upsert tool_call.decision
  H-->>W1: ack {ok, outcome}
  H-->>W1: session.ops [decision.resolved, item.upsert]
  H-->>W2: session.ops [decision.resolved, item.upsert]
  H->>K: handleCommand (Fenster 2)
  H-->>W2: ack {ok: false, DECISION_ALREADY_RESOLVED}
```

### (f) `/clear` → `conversation_reset` → neue `ConversationId` → Session-ID aus nächstem `init`
```mermaid
sequenceDiagram
  participant C as Client
  participant E as Engine
  participant N as Normalizer
  participant B as claude
  C->>E: cmd session.sendPrompt {text: /clear}
  B-->>N: conversation_reset {new_conversation_id, trigger: clear}
  N-->>E: Signal conversation_reset {correlationId}
  E->>E: neue ConversationId, alte Unterhaltung beenden (endReason clear, Titel sichern)
  E->>N: startConversation(neue ConversationId, 1)
  E-->>C: session.ops [conversation.reset {conversationId, previousConversationId}]
  E-->>C: session.ops [item.upsert system/conversation_reset]
  B-->>N: system/init {session_id: neue ID}
  N-->>E: Signal init
  E->>E: conversations[last].sessionId = ID aus init (nicht new_conversation_id, F.7)
  E-->>C: summary.upsert, detail.patch {conversations}
```

### (g) Serverneustart mit offener Plan-Entscheidung → `interrupted` + `expired` → „Fortsetzen & freigeben“
```mermaid
sequenceDiagram
  participant C as Client
  participant S as Server (neu)
  participant D as Stores
  Note over S: Vorheriger Server endete mit offener Plan-Entscheidung v2
  S->>D: sessions.json und decisions.json laden (offener Record mit decision-Snapshot, R0-07)
  S->>S: reduceStatus(server_restart, hadOpenDecisions) ergibt interrupted
  S->>S: decision-Snapshot mit state expired, decisions_changed {expired: 1} ergibt Anzeige needs-resume
  C->>S: Verbindung, hello mit neuer serverInstanceId, Full-Resync
  S-->>C: summaries.snapshot (status interrupted, decisions.expired = 1, zählt zu Wartet auf dich)
  C->>S: subscribe {entryId}
  S-->>C: session.snapshot {decisions: [plan, state expired]}, Plan aus plans/v2.md lesbar
  C->>S: cmd decision.respond {plan approve, mode acceptEdits}
  S->>S: resume, setPermissionMode(acceptEdits), Prompt Implement the plan in planFilePath
  S-->>C: ack, decision.resolved, Status starting dann working
  Note over C,S: Andere Antworten auf expired ergeben DECISION_EXPIRED, Fortsetzen ist session.resume
  Note over S: Records ohne decision-Snapshot werden ohne Karte als expired geschlossen und nur gezählt
```

### 5.1 HTTP und Auth (`src/shared/http.ts`, normativ; Server WP-10, Client WP-14, Launcher WP-21)

**Endpunkte** (alle unter `/api`, Fehlerkörper immer `ErrorPayload`, Status aus `ERROR_CATALOG`):

| Methode, Pfad | Zweck | Erfolg | Fehler |
|---|---|---|---|
| `GET /api/health` | Single-Instance-Check (C.8), ohne Auth, ohne Geheimnisse | `healthResponseSchema` `{ok, product, serverInstanceId, serverVersion, buildId, startedAt, backend?}` (`backend` `sdk`/`fake` seit R3-02, optional) | – |
| `POST /api/auth` | Einmal-Code → Geräte-Cookie (A.8) | 200 `authExchangeResponseSchema` + `Set-Cookie` | 401 `AUTH_CODE_INVALID` (unbekannt, benutzt oder abgelaufen – bewusst nicht unterscheidbar) |
| `GET /api/auth/status` | „angemeldet?“ – vor dem WS und nach abnormalem Close | immer 200 `authStatusResponseSchema` `{authenticated, serverInstanceId}` | – |
| `POST /api/launcher/code` | neuer Einmal-Code für ein weiteres Fenster | 200 `launcherCodeResponseSchema` `{code, expiresAt, serverInstanceId}` | 401 `LAUNCHER_TOKEN_INVALID`, 403 `ORIGIN_REJECTED` |
| `GET /api/blob/:blobId` | Volltexte, Bilder (`blobPath(id)`); Phase 3: PDF-Anhänge mit dem PDF-Header-Satz (unten) | Rohbytes mit `Content-Type` aus der Meta-Datei | 401 `AUTH_REQUIRED`, 404 `BLOB_NOT_FOUND` |
| `GET`/`HEAD /api/file?entryId=…&path=…` | Phase 3 (ADR-142): Datei-Inhalt für Viewer/Panel (`fileQuerySchema`, `fileUrl(entryId, path)`); Zugriff nur nach ADR-141; Text ≤ `LIMITS.fileTextBytes` nach UTF-8 gewandelt (größer: am Zeilenende gekürzt), Bild/PDF ≤ `LIMITS.fileBinaryBytes`; `view=html` (WP-129, ADR-271): HTML-Datei ganz als `text/html` mit `FILE_HTML_CSP` | Rohbytes, `Content-Type` aus `FileContent.mediaType`, `Cache-Control: no-store`, `Content-Disposition: inline` | 401 `AUTH_REQUIRED`, 403 `PATH_REJECTED`/`PATH_NOT_ALLOWED`/`FILE_NOT_READABLE`, 404 `ENTRY_NOT_FOUND`/`FILE_NOT_FOUND`, 413 `PAYLOAD_TOO_LARGE`, 415 `UNSUPPORTED_MEDIA_TYPE` (Binärdatei, Ordner) |
| `POST /api/attachments?name=…&width=…&height=…` | Bild-Upload (Phase 2, ADR-103): Rohbytes, `Content-Type` ∈ `ATTACHMENT_MEDIA_TYPES`, ≤ `LIMITS.imageBytes`, Magic-Bytes geprüft (deren Bildtyp wird gespeichert, ADR-134). Phase 3 (ADR-146): `Content-Type` ∈ `UPLOAD_MEDIA_TYPES`; Typ per Magic-Bytes und deklariertem Typ (ADR-157) – deklariertes Bild wie bisher, `%PDF-` → `application/pdf` (≤ `LIMITS.pdfBytes`), sonst `application/octet-stream` (auch mit Bild-Bytes, ≤ `LIMITS.fileAttachmentBytes`, `name` Pflicht); `bodyLimit` = größtes dieser Limits | 200 `attachmentUploadResponseSchema` `{attachment: BlobRef}` | 400 `VALIDATION_FAILED` (Query, fehlender `name`), 413 `PAYLOAD_TOO_LARGE`, 415 `UNSUPPORTED_MEDIA_TYPE`, Guard wie „jede andere Route“ |
| `GET /api/ws` | WebSocket-Upgrade (§5) | `101` | 400/401/403 + `ErrorPayload` (Browser sieht nur Close 1006) |
| jede andere Methode/Pfad, fehlende statische Datei | – | – | 404 `ROUTE_NOT_FOUND {path}` (R1-12, V1-06) |

**Codes, Token, Cookie:** Einmal-Code und Launcher-Token sind je 32 Zufallsbytes als base64url
ohne Padding (43 Zeichen, `authCodeSchema`/`launcherTokenSchema`). Ein Code ist **einmal**
gültig und höchstens `AUTH_CODE_TTL_MS` = 60 s (nur die Dev-URL `DEV_AUTH_CODE_TTL_MS` = 10 min),
liegt nur im Speicher, Vergleich zeitkonstant. Das Geräte-Cookie heißt `authCookieName(port)` =
`parallax_<port>` (Port des ausstellenden Servers, im Dev-Modus 4712, nicht 5173), Attribute
`AUTH_COOKIE_ATTRIBUTES` (HttpOnly, SameSite=Strict, Path=/, Max-Age 400 Tage, kein `Secure`, keine
Domain); der Wert ist opak und mit dem persistenten Secret `PARALLAX_HOME/auth-secret.json` signiert
(Rotation = alle Cookies ungültig, offene WS mit Close 4401 `AUTH_REVOKED`; Rotations-UI Phase 2).
Codes stellt WP-10 über `issueAuthCode(ttlMs?) → LauncherCodeResponse` aus (`http/auth.ts`).

**Request-Prüfung (A.8, WP-10 `http/origin.ts`; R1-01/ADR-018, V1-01/ADR-019):** Der Server
lauscht nur auf `127.0.0.1` (R1-05, ADR-023). Klassifiziert wird nach der **gematchten Route**
(Fastify `request.routeOptions.url`, z. B. `/api/blob/:blobId`, `/*` der Static-Route, keine Route
= 404), **nie nach dem URL-Text** – der Router dekodiert Prozent-Kodierung und reduziert die
Absolute-Form vor dem Matching (`/%61pi/ws` wäre sonst ein Bypass). **Default-deny:** jede Route
oder Methode, die nicht in der Tabelle steht, wird wie eine Zustandsänderung geprüft (Zeile „jede
andere Route“), auch bei GET. Vor der Tabelle gilt für **jeden** Request:
1. `Host` ∈ `allowedHosts(port, dev)`, sonst 403 `HOST_HEADER_REJECTED`.
2. Request-Target in Origin-Form (beginnt mit `/`, keine Absolute-/Asterisk-Form); auf API-Routen
   (Muster unter `/api`) zusätzlich der kanonische Rohpfad `/api/<seg>/…` mit Segmenten aus
   `[A-Za-z0-9_-]` (keine Prozent-Kodierung, kein `.`, `;`, `//`, `/` am Ende); sonst 400
   `VALIDATION_FAILED {reason: 'request_target'}`.
3. Ein WebSocket-Upgrade nur auf `/api/ws`, sonst 400 `INVALID_MESSAGE {reason: 'upgrade_not_allowed'}`.

`Origin: null` wird überall abgelehnt, wo Origin geprüft wird; nie CORS-Header.

| Request (Route-Muster + Methode) | Origin | `Sec-Fetch-Site` | Auth |
|---|---|---|---|
| Static-Route `/*` GET/HEAD (Seite, Assets) | – | – | – |
| `GET`/`HEAD` `/api/health`, `/api/auth/status`; GET/HEAD ohne Route (404) | falls vorhanden ∈ `allowedOrigins` | falls vorhanden ∈ {`same-origin`, `none`} | – |
| `GET`/`HEAD` `/api/blob/:blobId` | falls vorhanden ∈ `allowedOrigins` | falls vorhanden ∈ {`same-origin`, `none`} | Cookie |
| `GET`/`HEAD` `/api/file` (Phase 3, Guard-Klasse `file`, ADR-142) | falls vorhanden ∈ `allowedOrigins` | **Pflicht** `same-origin` | Cookie |
| `POST /api/auth` | Pflicht ∈ `allowedOrigins` | Pflicht `same-origin` | Code |
| WS-Upgrade `GET /api/ws` | Pflicht ∈ `allowedOrigins` | **falls vorhanden** `same-origin` (Chrome/Edge senden beim Handshake keins, V1-01) | Cookie |
| jede andere Route/Methode (Default-deny, z. B. `POST /api/attachments`) | Pflicht ∈ `allowedOrigins` | Pflicht `same-origin` | Cookie |
| `POST /api/launcher/code` | **muss fehlen** | fehlt oder `none` | `Authorization: Bearer <launcherToken>` |

Die WS-Route wiederholt die komplette Prüfung selbst (`preValidation` und WS-Handler,
`HubAttachOptions.authorizeUpgrade`) – zweite Linie, falls der globale Hook je umsortiert wird.
Verstöße: 403 `ORIGIN_REJECTED` mit `params.reason` (`origin`, `origin-null`, `sec-fetch-site`).
`same-site` wird abgelehnt (andere Ports auf 127.0.0.1 sind „same-site“). Browser senden beim
WebSocket-Handshake immer `Origin` und das SameSite=Strict-Cookie nur same-site – ein fremder
Origin scheitert also auch ohne `Sec-Fetch-Site`. Requests ohne Origin sind
für Zustandsänderungen **nur** auf dem Launcher-Endpunkt mit gültigem Token zulässig. Blob-Antworten
mit `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox; default-src 'none'`,
`Cross-Origin-Resource-Policy: same-origin`; Seiten-CSP nach C.10. Beide CSPs kommen aus
`@shared/http` (`pageCspDirectives(port)`/`pageCsp(port)`, `BLOB_CSP_DIRECTIVES`/`BLOB_CSP`,
`cspHeaderValue`; R3-14, ADR-067). Ist der Port noch unbekannt (Port 0 vor `listen`, nur per
`inject` erreichbar), lehnt der Guard jede Anfrage mit `HOST_HEADER_REJECTED` ab und die Antwort
trägt `BLOB_CSP` – nie ein `RangeError`/500 (CR-07).

**Phase 3 – `/api/file` und PDFs (ADR-142):** Dateipfade sind anders als Blob-Hashes erratbar, daher
verlangt die Guard-Klasse `file` `Sec-Fetch-Site: same-origin` (fehlend, `none`, `same-site`,
`cross-site` → abgelehnt; Chrome sendet den Header bei `<img>`, `<iframe>`, `fetch` und
`window.open`, ADR-136, L16). Antworten tragen `nosniff`, `Cross-Origin-Resource-Policy: same-origin`
und `BLOB_CSP` mit `X-Frame-Options: DENY` – außer geprüften PDFs (`%PDF-`, auch PDF-Blobs):
`FILE_PDF_CSP` (`default-src 'none'; object-src 'self'; frame-ancestors 'self'; base-uri 'none';
form-action 'none'`, **ohne** `sandbox`, weil Chromes PDF-Viewer in Sandbox-Dokumenten nicht startet)
und `X-Frame-Options: SAMEORIGIN`, damit das Seitenpanel sie per `<iframe>` zeigt. Die Seiten-CSP
bleibt (`default-src 'self'` erlaubt das Frame auf `/api/file`). Upload-Typen: `UPLOAD_MEDIA_TYPES` =
`ATTACHMENT_MEDIA_TYPES` + `application/pdf` + `application/octet-stream`.

**HTML als Seite (WP-129, ADR-271):** `GET /api/file?…&view=html` liefert eine Textdatei mit Endung `html`/`htm`
ganz (≤ `LIMITS.fileBinaryBytes`) als `text/html; charset=utf-8` mit `FILE_HTML_CSP` (`sandbox allow-scripts`,
`default-src 'none'`, Skripte/Styles/Bilder/Schriften/Medien nur inline, `data:`, `blob:`, kein `connect-src`,
`frame-ancestors 'self'`, `base-uri 'none'`, `form-action 'none'`) und `X-Frame-Options: SAMEORIGIN`; andere Dateien
→ 415. Der Viewer bettet sie in `<iframe sandbox="allow-scripts">` ein: eigener, undurchsichtiger Ursprung, nichts
aus dem Netz. Navigiert die Seite ihren Rahmen weg, entfernt ihn der Viewer ab dem zweiten Ladevorgang (Hinweis mit
„Seite neu laden“). Der Vermittler reicht `view` weiter und gibt `text/html` nur für `view=html` durch.

**Dev-Modus (`--dev`, ADR-006):** `allowedHosts`/`allowedOrigins` enthalten zusätzlich
`127.0.0.1:5173` bzw. `http://127.0.0.1:5173` (der Vite-Proxy behält `Host`, kein `changeOrigin`).
Beim Start loggt der Server einmal `http://127.0.0.1:5173/#code=<code>` (TTL 10 min); nur im
Dev-Modus landet ein Code im Log. Das Secret liegt in `.parallax-dev`, das Cookie überlebt also
`tsx watch`-Neustarts.

**Client-Ablauf (WP-14 `state/auth.ts`):**
1. Beim Laden `{code, hash} = takeAuthCodeFromHash(location.hash)`; enthielt der Hash `code=`,
   sofort `history.replaceState` mit dem Rest-Hash (auch bei ungültigem Code).
2. Mit Code: `POST /api/auth {code}`. Ein 401 wird gemerkt, der Ablauf geht weiter (ein altes
   Cookie kann noch gelten).
3. `GET /api/auth/status`: `authenticated:false` → Ansicht „Nicht angemeldet“ (Hinweis: Parallax
   über den Launcher bzw. `pnpm start` öffnen, Dev: URL aus dem Server-Log; ggf. Text zu
   `AUTH_CODE_INVALID`), **kein** WS. Netzwerkfehler → „Server nicht erreichbar“, Retry mit Backoff.
4. `authenticated:true` → WS `ws://<location.host>/api/ws` öffnen (Handshake §5).
5. Close vor `hello` oder 1006 → wieder Schritt 3 (unterscheidet nicht angemeldet / nicht
   erreichbar / Reconnect). Close 4401 → „Nicht angemeldet“; 4503 → „Server beendet“.
   Eine neue `serverInstanceId` aus dem Status wirkt wie im `hello` (Full-Resync).
6. WP-87/88b: Close 4504 (`SERVER_RESTARTING`, Update oder Rückweg) → Phase `restarting` mit Banner „Parallax
   startet neu …“; offene Befehle enden mit `CONNECTION_LOST`, `send()` lehnt sofort ab. Versuche alle 2 s ± 50 %
   (Anmeldeprüfung, dann WS), Fehlversuche bleiben `restarting`; mit `hello` geht es normal weiter (neue Build-ID →
   Neuladen). Nach 5 min (`RESTART_RECONNECT_WINDOW_MS`) → `server-stopped` mit `UPDATE_RESTART_FAILED
   {reason: timeout}`.

**Launcher und Lockfile (WP-21, Koordinator-Entscheidung, ADR-015):** Der Server schreibt nach
`listen` atomar `PARALLAX_HOME/server.lock.json` (`serverLockFileSchema`: `pid`, `port`,
`serverInstanceId`, zufälliger `launcherToken`, `startedAt`, `buildId`) und löscht ihn beim
regulären Beenden.

### (h) Erster Start: Code über den Launcher-Endpunkt, Tausch gegen Cookie
Auch beim ersten Start holt der Launcher den Einmal-Code über `POST /api/launcher/code` (ein
Codepfad für beide Fälle, WP-21 Entscheidung 2); der Server stellt im Prozess keinen Code aus und
startet kein Chrome. Nur der Dev-Modus loggt seine Anmelde-Adresse selbst (oben).
```mermaid
sequenceDiagram
  participant L as Launcher (pnpm start)
  participant S as Server (neu)
  participant E as Chrome (eigenes Profil)
  L->>S: Start (detached, process.execPath dist/server.js --home --port --backend)
  S->>S: Stores, Engine, listen, server.lock.json schreiben (pid, port, serverInstanceId, launcherToken)
  L->>L: server.lock.json mit der PID des Starts lesen
  L->>S: GET /api/health (serverInstanceId gleich Lockfile = bereit)
  L->>S: POST /api/launcher/code, Authorization Bearer launcherToken, ohne Origin
  S-->>L: {code, expiresAt, serverInstanceId} (TTL 60 s)
  L->>E: --app=http://127.0.0.1:PORT/#code=CODE
  E->>S: GET / (statische Seite)
  E->>E: takeAuthCodeFromHash, history.replaceState
  E->>S: POST /api/auth {code} (Origin, Sec-Fetch-Site same-origin)
  S-->>E: 200 + Set-Cookie parallax_PORT (HttpOnly, SameSite=Strict)
  E->>S: GET /api/auth/status
  S-->>E: {authenticated: true, serverInstanceId}
  E->>S: WS-Upgrade /api/ws mit Cookie und Origin (ohne Sec-Fetch-Site)
```

### (i) Server läuft schon: weiteres Fenster über den Launcher-Code
```mermaid
sequenceDiagram
  participant L as Launcher (zweiter Start)
  participant S as laufender Server
  participant E as Chrome
  L->>L: server.lock.json lesen (serverLockFileSchema)
  L->>S: GET /api/health
  alt serverInstanceId gleich Lockfile
    L->>S: POST /api/launcher/code, Authorization Bearer launcherToken, ohne Origin
    S-->>L: {code, expiresAt, serverInstanceId}
    L->>E: --app=http://127.0.0.1:PORT/#code=CODE
    Note over E,S: weiter wie (h) ab GET /
  else nicht erreichbar oder andere Instanz
    L->>L: Lockfile veraltet, Server neu starten wie (h)
  end
  Note over L,S: 401 LAUNCHER_TOKEN_INVALID heißt fremder oder veralteter Lockfile, kein zweiter Server auf dem Port
```

### 5.2 Server entscheidet (normativ für WP-13, tabellengetestet; R0-09, R0-19, R0-21)

Der Client sendet nur Absichten (§5); der Server prüft jede gegen die gespeicherte Entscheidung
bzw. das Profil.

| Fall | Regel | Fehler |
|---|---|---|
| `bypassPermissions` in `session.create.permissionMode`, `session.setPermissionMode`, Plan `approve`/`approve_fresh_context`, Profil-Default | nur wenn das Profil des Eintrags `allowsBypass` hat (aus `parseProfileArgs`) | `MODE_NOT_ALLOWED` |
| Resume (Schlaf, Neustart, `session.resume`, Auto-Resume bei `sendPrompt`) | gespeicherten tatsächlichen Modus nur übergeben, wenn er weiter erlaubt ist, sonst weglassen (`null`, C.3) | – |
| Plan `approve.mode` | ∈ `decision.approveModes` | `DECISION_OPTION_UNAVAILABLE` |
| `response.kind ≠ decision.kind` | – | `DECISION_OPTION_UNAVAILABLE` |
| Permission `remember: D` | `D ∈ offer.ruleDestinations`; gebaut werden **nur** `addRules` mit `behavior:'allow'` und `addDirectories` aus den gespeicherten `suggestions`, mit `destination: D` (kein `deny`/`ask`, kein `cliArg`) | `DECISION_OPTION_UNAVAILABLE` |
| Permission `acceptEdits: true` | nur wenn `offer.acceptEdits`; immer `{type:'setMode', mode:'acceptEdits', destination:'session'}` | `DECISION_OPTION_UNAVAILABLE` |
| Frage `answers[]` | jede `question` ist ein Fragetext der Entscheidung und kommt höchstens einmal vor; `selected` ⊆ Labels dieser Frage; ohne `multiSelect` höchstens ein Label | `DECISION_OPTION_UNAVAILABLE` (`params.path`) |
| `prompt.attachments[].blobId` | Phase 2 (ADR-103, ersetzt „nur eigene Uploads dieses Eintrags“): Blob existiert, `mediaType ∈ ATTACHMENT_MEDIA_TYPES`, `bytes ≤ LIMITS.imageBytes`; alle zusammen ≤ `LIMITS.attachmentsTotalBytes` (ADR-125, Rohbytes; `params` `{bytes: Summe, max}` ohne `blobId`); geprüft vor Start und Senden, vor dem base64 | `BLOB_NOT_FOUND`, `UNSUPPORTED_MEDIA_TYPE`, `PAYLOAD_TOO_LARGE` |
| `model` | `modelNameSchema` (kein führendes `-`, keine Leerzeichen, ≤ `LIMITS.modelChars`) | `VALIDATION_FAILED` |
| `cwd` | `checkCwd` (`lib/paths.ts`), String exakt speichern | `PATH_REJECTED` / `CWD_NOT_FOUND` / `CWD_NOT_DIRECTORY` |
| Antwort auf eine `expired`-Entscheidung | Plan `approve` = „Fortsetzen & Plan freigeben“ (Diagramm g); alles andere | `DECISION_EXPIRED` |
| `session.resume` ohne Claude-Session-ID (Eintrag ohne ersten Prompt) | frischer Start im gespeicherten `cwd`, kein `resume` | – |
| `session.resume` | schließt abgelaufene Entscheidungen (`decision.resolved`, Outcome `expired`) | – |
| `server.shutdown` | `ack` zuerst; `sessionsStopped` = Anzahl der zu stoppenden Sessions, **vor** dem Schließen gezählt | – |
| `title_changed` (Engine) | Echo des eigenen `/rename X` (Titel = X) → `custom`; Titel ist `custom` → ignorieren; im laufenden Turn nach `conversation_reset` → ignorieren (Echo des alten Titels); Titel einer früheren Unterhaltung derselben Reset-Kette (`clear`, `plan_mode_exit`, `unknown`; vom CLI mitgenommen, F.7, WP-143, ADR-296) → ignorieren, ebenso aus `getSessionInfo`, und `generateSessionTitle(persist: true)` wird dann einmal mit `persist: false` wiederholt; sonst Titel übernehmen, `titleSource 'ai'`, ohne einen vorangestellten Ordnernamen der Session (`<Ordner>: `, CLI 2.1.333, `withoutFolderPrefix`; ebenso Titel aus `getSessionInfo` und erzeugte Titel) | – |

**Phase 2 (normativ für WP-31/32/33/34; WP-30 §4.12):**

| Befehl / Fall | Regel | Fehler |
|---|---|---|
| alle Eintragsbefehle, Eintrag archiviert | erlaubt nur `setArchived`, `setPinned`, `rename`, `transcript.loadEarlier`, `consoleCommand` | `SESSION_ARCHIVED` |
| alle Eintragsbefehle, `runState external` | erlaubt nur `transcript.loadEarlier`, `reclaim`, `consoleCommand`, `setPinned`, `rename` (nur lokaler Titel) | `SESSION_EXTERNAL` |
| beide Gates (R4-01, ADR-127) | geprüft beim Eingang **und** erneut im Lifecycle-Lock (`assertEntryGate`): ein Befehl, der auf den Lock wartete, während `openExternal` oder das Archivieren lief, kommt nicht mehr durch; `startRuntime` lehnt einen externen Eintrag ab (auch Retry/Fortsetzen) | `SESSION_EXTERNAL`, `SESSION_ARCHIVED` |
| „ohne Arbeit“ (Archiv, Wechsel, Konsole) | `runState ∉ {starting, working}`, keine offenen Entscheidungen, Queue leer, keine Hintergrund-Tasks | `SESSION_BUSY` |
| `session.setPinned` | nur Flag | – |
| `session.setArchived(true)` | „ohne Arbeit“; schließt einen laufenden Prozess, räumt Benachrichtigungen, löscht `continueAt` | `SESSION_BUSY` |
| `session.setArchived(false)` | nur Flag | – |
| `session.remove` (WP-63) | auch archiviert und extern erlaubt; Retry abbrechen, im Lock geplantes Fortsetzen löschen, laufenden Prozess wie `session.close` beenden (offene Entscheidungen → `cancelled`/`process_exit`), Eintrag aus Speicher und `sessions.json`, `summary.remove` (Abonnenten: `session.unavailable`); **keine Datei wird gelöscht** (§8); danach antwortet jeder Befehl zu dem Eintrag `ENTRY_NOT_FOUND`, auch einer, der auf den Lock wartete | `ENTRY_NOT_FOUND` |
| `session.setFastMode` | laufend `applyFlagSettings({fastMode})`, dann `Entry.fastMode`; ruhend speichern, beim Start `StartSessionRequest.fastMode` | `CLAUDE_CONTROL_FAILED` |
| `session.switchConversation` | Ziel ∈ `conversations`, ≠ aktuelle, mit `sessionId`; „ohne Arbeit“; Prozess schließen, aktuelle endet mit `switched`, Ziel ans Ende, `conversation.reset{trigger:'switch', hasEarlier}` + Log-Ende als `item.upsert` + `detail.patch`; Titel nicht `custom` → Titel des Ziels | `CONVERSATION_NOT_FOUND`, `SESSION_NOT_STARTED`, `SESSION_BUSY` |
| `session.openExternal` | Session-ID vorhanden; „ohne Arbeit“; `checkCwd` (R4-09); Query schließen; `consoleLaunchFor` → `ConsoleLauncher.open` (nicht mehr nach Shutdown-Beginn, R4-03); Erfolg → `Entry.external`, `external{active:true}`, Item `handoff/external`; Fehler → bleibt ruhend; schon extern (auch ein zweites, auf den Lock wartendes `openExternal`) → Fehler, nie eine zweite Konsole | `SESSION_NOT_STARTED`, `SESSION_BUSY`, `SESSION_EXTERNAL`, `EXTERNAL_CONSOLE_FAILED`, `CWD_*`/`PATH_REJECTED`, `SERVER_SHUTTING_DOWN`, Profilfehler |
| `session.reclaim` | nur `external`; Konsole läuft (oder unklar) → Fehler; sonst Verlauf importieren, Item `handoff/returned`, → `sleeping` | `EXTERNAL_STILL_RUNNING` |
| `session.consoleCommand` | Session-ID vorhanden; ändert nichts | `SESSION_NOT_STARTED` |
| `session.continueAfterLimit` | `true`: `continue` zu `rateLimitedUntil` (sonst sofort), `Entry.continueAt` + Event `wakeup`; `false`: löschen; jeder eigene Prompt löscht | – |
| `profile.save` | Pfade/Args geprüft; Befunde `level:'error'` → Ablehnung; neue ID `pf_…`; genau ein Default | `PROFILE_NOT_FOUND`, `PROFILE_INVALID {count}` |
| `profile.delete` | nicht `builtin`; `entryCount = 0` (auch archivierte); war Default → „Standard“ | `PROFILE_NOT_DELETABLE`, `PROFILE_IN_USE {count}` |
| `profile.setDefault` | Profil ohne Fehler-Befunde | `PROFILE_NOT_FOUND`, `PROFILE_INVALID` |
| `profile.test` | `checkProfile` mit Profil-Env | `PROFILE_NOT_FOUND` |
| `fs.listDirectory` | `null` → Laufwerke + Benutzerordner; sonst `windowsPathIssue`, je Segment `lstat`/`readlink` (Link auf unsicheres Ziel → `PATH_REJECTED{reason:'link_target'}`); nur Ordner, ≤ `LIMITS.fsListMax` | `CWD_NOT_FOUND`, `CWD_NOT_DIRECTORY`, `FOLDER_NOT_READABLE`, `PATH_REJECTED` |
| `fs.createDirectory` (WP-94, ADR-235) | `parent` wie bei `fs.listDirectory` geprüft (String, Links, existiert, Ordner); `folderName` per `windowsNameIssue` (ein Segment); genau ein `mkdir` ohne `recursive` → `{path}` = `parent` + Name in dessen Schreibweise; auch über den Fernzugriff erlaubt | `PATH_REJECTED`, `CWD_NOT_FOUND`, `CWD_NOT_DIRECTORY`, `FOLDER_EXISTS{path}`, `FOLDER_NOT_WRITABLE{path}` |
| `settings.update` | Top-Level-Felder ersetzen ganz; sofort: Schlaf-Policy, Benachrichtigungen, Systemintegration; nächster Start: `promptSuggestions`; Neustart: `port` | `VALIDATION_FAILED` |

**Phase 3 (normativ für WP-51/52/53; WP-50 §4.12, ADR-140 … ADR-149):**

| Befehl / Fall | Regel | Fehler |
|---|---|---|
| Lebenszyklus-Sperre (Phase-2-Tabelle oben) | `plan.list`, `plan.read` zusätzlich erlaubt bei `archived` und `external`; Host-Befehle `file.*`/`files.*`/`editor.detect` laufen nie durch die Sperre (`FileService.commands`, ADR-140) | – |
| `file.*`, `files.*` (alle) | Eintrag existiert; nur absolute Pfade; Prüfkette ADR-141 in dieser Reihenfolge: (1) `windowsPathIssue` → `PATH_REJECTED{reason}`; (2) **Vorprüfung der Richtlinie am angefragten String** (Schlüssel unter einer Wurzel oder im Datei-Index) → sonst `PATH_NOT_ALLOWED` **ohne jeden fs-Zugriff**; (3) je Segment unterhalb der Wurzel `lstat`/`readlink`, unsicheres Link-Ziel → `PATH_REJECTED{reason:'link_target'}`; (4) `realpath` + Stringfilter auf dem Ziel; (5) Richtlinie auf dem Ziel → `PATH_NOT_ALLOWED`; `ENOENT` → `FILE_NOT_FOUND`; `EACCES`/`EPERM`/`EBUSY` bzw. > 3 s → `FILE_NOT_READABLE{reason}` | `ENTRY_NOT_FOUND`, s. links |
| `file.stat` / `file.statMany` | Typ per Magic-Bytes (png, jpeg, gif, webp, bmp, ico, pdf), `svg` per Endung als Bild, sonst Text-Erkennung (BOM, UTF-8-Validität, NUL-Heuristik auf 64 KiB, Rückfall windows-1252) oder `binary`; Ordner → `directory`; `statMany` beantwortet jeden Pfad einzeln (Reihenfolge wie angefragt), höchstens 8 parallel | – (je Pfad `ok:false`) |
| `GET /api/file` | wie `file.stat`, zusätzlich `previewable`; Text nach UTF-8 gewandelt, > `fileTextBytes` am Zeilenende gekürzt; Bild/PDF über ein Handle ganz gelesen ≤ `fileBinaryBytes`, `Content-Length` = gesendete Bytes (ADR-157); `binary`/`directory` → `UNSUPPORTED_MEDIA_TYPE` | wie oben, `UNSUPPORTED_MEDIA_TYPE`, `PAYLOAD_TOO_LARGE` |
| `file.open` `editor` | nur Datei (Ordner → `VALIDATION_FAILED{reason:'directory'}`); Editor aus `settings.editor` (ADR-144): Preset-Exe (Override → Registry/App Paths → Standardpfade), PE-Subsystem GUI; Platzhalter je Argument; `system` → wie `default` | `EDITOR_NOT_FOUND`, `OPEN_FAILED`, `FILE_TYPE_BLOCKED` |
| `file.open` `explorer` | Datei → `explorer.exe /select,"<p>"`, Ordner → `explorer.exe "<p>"` (`%SystemRoot%\explorer.exe`, `windowsVerbatimArguments`, Exit-Code wird ignoriert) | `OPEN_FAILED` |
| `file.open` `default` | nur Datei mit `isDefaultProgramAllowed` für angefragten **und** aufgelösten Namen; `explorer.exe "<p>"` | `FILE_TYPE_BLOCKED`, `OPEN_FAILED` |
| `files.session` | Index des Eintrags, neueste zuerst, ≤ `sessionFilesMax`; fehlt `files.json` → einmaliger Backfill aus den Transkript-Logs (danach `backfilled: true`; die Migration 1 → 2 wiederholt ihn einmal, WP-129) | – |
| `files.project` | `cwd` existiert; `git -c core.fsmonitor=false -c core.quotepath=off ls-files -z --cached --others --exclude-standard` (git per `resolveExecutable`, Timeout 5 s); kein Repo/Fehler → Walk (keine Links/Junctions, Ignore-Liste, Tiefe ≤ 12, 3 s); ≤ `projectFilesMax`; Cache je Eintrag 30 s, verworfen bei jedem neuen Write/Edit-Item | `CWD_NOT_FOUND` |
| `editor.detect` | sucht beide Presets und prüft eine eigene `.exe` (existiert) | – |
| `session.stopTask` | Prozess läuft; `taskId` ∈ `backgroundTasks` oder `tool_call.task.taskId` mit Status `running`/`background`; `agent.stopTask(taskId)`; Wirkung kommt als `task_notification stopped` | `SESSION_NOT_RUNNING`, `SESSION_EXTERNAL`, `TASK_NOT_FOUND`, `CLAUDE_CONTROL_FAILED` |
| `plan.list` | Records mit `planVersion` aus `decisions.json`, aufsteigend; `stored` = `readPlan ≠ null` | – |
| `plan.read` | `readPlan(entryId, version)`; WP-93: `annotations` aus dem Record (nur nach `plan_revised`, sonst `[]`) | `PLAN_NOT_FOUND` |
| `decision.annotatePlan` | WP-93: offene Plan-Entscheidung, Ids eindeutig; ersetzt die Liste in Entscheidung und Record, speichert, `decision.upsert` | `DECISION_NOT_FOUND`, `DECISION_ALREADY_RESOLVED`, `DECISION_EXPIRED`, `DECISION_OPTION_UNAVAILABLE {path:'annotations'}`, `VALIDATION_FAILED {reason:'duplicate_annotation_id'}` |
| `decision.respond` `approve_fresh_context` | offene oder abgelaufene Plan-Entscheidung; `mode ∈ approveModes`, Bypass nur mit Profilfreigabe; sonst „ohne Arbeit“ (keine weitere offene Entscheidung, Queue leer, keine nicht-ambienten Hintergrund-Tasks); Ablauf ADR-147; Outcome `plan_approved{mode, edited, freshContext:true}` | `DECISION_*`, `MODE_NOT_ALLOWED`, `SESSION_BUSY`, Startfehler |
| `previousVersionPlan` | v(n-1) derselben Unterhaltung, nach Neustart per `readPlan` | – |
| `prompt.attachments` (create/sendPrompt) | Blob existiert; Bild wie bisher (≤ `imageBytes`); `application/pdf` → `document`-Block (≤ `pdfBytes`); `application/octet-stream` mit `name` → `AttachmentFileStore.materialize` + Pfadliste am Textende (ADR-146); Summe Bild+PDF ≤ `attachmentsTotalBytes` | `BLOB_NOT_FOUND`, `UNSUPPORTED_MEDIA_TYPE`, `PAYLOAD_TOO_LARGE` |
| `prompt.pastes` | jede Paste kommt in `text` vor (`includes`), sonst Ablehnung; an das Backend als `inlinePastes` | `VALIDATION_FAILED{reason:'paste_not_in_text'}` |
| jeder Start (`startRuntime`) | `attachmentsDir = await attachments.dir(entryId)` (als `additionalDirectory`, ADR-146) | – |
| `POST /api/attachments` | Typ per Magic-Bytes und deklariertem Typ (ADR-157): deklariertes Bild → wie bisher; `%PDF-` → `application/pdf` (≤ `pdfBytes`); sonst `application/octet-stream` (auch mit Bild-Bytes, ≤ `fileAttachmentBytes`, `name` Pflicht); `bodyLimit` = größtes dieser Limits; Header-`Content-Type` ∈ `UPLOAD_MEDIA_TYPES` | `VALIDATION_FAILED`, `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE` |
| `GET /api/blob/:id` | Meta `application/pdf` → Header-Satz `pdf` (§5.1, sonst unverändert) | – |
| `settings.update` `editor` | Schema-Prüfung (WP-50 §4.5); wirkt beim nächsten `file.open` | `VALIDATION_FAILED` |

**Remote Control (WP-64, §3.4):**

| Befehl / Fall | Regel | Fehler |
|---|---|---|
| `session.setRemoteControl` | Gates wie Phase 2 (nicht archiviert, nicht extern); speichert `Entry.remoteControlWanted`; laufender, bereiter Prozess → sofort `setRemoteControl`, sonst nach der nächsten Bereitschaft; ein Fehler beim Einschalten lässt den Befehl gelingen und zeigt `summary.remoteControl.state = failed` mit `REMOTE_CONTROL_*` | `SESSION_ARCHIVED`, `SESSION_EXTERNAL` |
| Einschalten | Name = Parallax-Titel, `reattachSessionId` = `bridgeSessionId` der aktuellen Unterhaltung, immer `keepSessionOnExit`; ein gescheitertes Reattach einmal ohne; Antwort einer älteren Generation wird verworfen | – |
| Ausschalten, `session.setArchived(true)`, `session.remove` | im laufenden Prozess abschalten (vor dem Schließen), `bridgeSessionId`/`sessionUrl` vergessen | – |
| Schließen, Leerlauf-Schlaf, Absturz, Serverneustart | Wunsch und Link bleiben; der nächste Start verbindet dieselbe Remote-Session | – |
| `/clear`, frischer Kontext | neue Unterhaltung erbt die Bridge (gleicher Link) | – |
| neuer Eintrag | `settings.remoteControl.newSessions`: `on`/`off`; `follow_claude` = zuletzt gelesenes `remoteControlAtStartup` des Profils, nach der ersten Bereitschaft der frische Wert (eine eigene Wahl vorher gewinnt) | – |
| Anfrage-Abbruch durch die CLI bei `connected`/`reconnecting` | Outcome `answered_elsewhere` statt `cancelled` (Heuristik) | – |
| Leerlauf-Schlaf (ADR-105) | nie bei `connecting`/`connected`/`reconnecting` (`sleepEligible`) | – |

**Übersicht (WP-65, §3.5):**

| Befehl / Fall | Regel | Fehler |
|---|---|---|
| `session.backgroundTasks {toolUseId}` | laufender Prozess; `toolUseId` = ein laufender Vordergrund-Aufruf, `null` = alles (Ctrl+B) | `SESSION_NOT_RUNNING`, `TASK_NOT_FOUND`, `CLAUDE_CONTROL_FAILED` |
| `session.regenerateTitle` | Gates wie Phase 2; ein ruhender Eintrag startet zuerst; neuer Titel (`persist: false`) → Quelle `ai`, `/rename` an die CLI (Echo bleibt `ai`); auch über einem eigenen Titel | `SESSION_ARCHIVED`, `SESSION_EXTERNAL`, `CLAUDE_CONTROL_FAILED` |
| Auto-Titel nach einem echten Turn | einmal je Unterhaltung, nur bei Titelquelle `none`/`prompt`; ein eigener Titel gewinnt, auch während der Abfrage | – |
| Präsenz endet (sichtbares Fenster zeigte den Eintrag) | `lastSeenAt = jetzt` (nie rückwärts) | – |
| `link.open {url}` (Host-Befehl) | nur http(s) (`isHttpUrl`); Standardbrowser aus der Registry, nur absolute `.exe`, `spawnGui` | `OPEN_FAILED {reason}` |

**Seitenfragen und Zurückholen (WP-66, §3.6):**

| Befehl / Fall | Regel | Fehler |
|---|---|---|
| `session.askSideQuestion {question, threadId}` | Gates wie ein Prompt (nicht archiviert, nicht extern, `ENTRY_NOT_FOUND`), ein ruhender/geschlossener Eintrag startet ohne Turn; legt das Item `pending` an → `{itemId}`; `threadId` = erste Frage des Fadens (`history` aus dessen beantworteten Fragen; ein unbekannter Faden hat keine). Antwort und Fehler kommen als Item-Update: `busy` → `SESSION_BUSY {reason: 'side_question_busy'}`, Methode fehlt/sonst → `CLAUDE_CONTROL_FAILED`, Prozessende → `SESSION_NOT_RUNNING` | `SESSION_ARCHIVED`, `SESSION_EXTERNAL`, `SESSION_NOT_RUNNING` (Start misslungen) |
| `session.cancelSideQuestion {itemId}` | offene Seitenfrage → sofort `cancelled` (Abbruch per Signal, späte Antwort fällt weg); fertig oder unbekannt → `{}` ohne Wirkung | – |
| `session.deleteSideQuestion {threadId}` | alle Items des Fadens in der aktuellen Unterhaltung → `item.remove` (offene vorher abgebrochen), auch im Log; nichts gefunden → `{}` | – |
| `session.withdrawQueued {messageUuid}` | nicht in der Queue → `{withdrawn: false, text: null}` ohne Steuerbefehl; sonst `cancelAsyncMessage`: `true` (oder Eintrag noch `sending`) → Eintrag weg, `{withdrawn: true, text}`; `false` → nichts ändert sich, `{withdrawn: false, text: null}` | `SESSION_NOT_RUNNING`, `CLAUDE_CONTROL_FAILED` (Methode fehlt/Fehler; Queue bleibt) |
| Seitenfrage offen | Leerlauf-Schlaf wartet; `unread`, Benachrichtigungen, Status, `lastActivityAt` unverändert | – |
| `session.info {section}` | nur mit laufendem Prozess (Start im Lock abgewartet, kein Auto-Wake); Methode fehlt/„not available“ → `{available: false, data: null}`; sonst `{available: true, data}` (`SessionInfoSection`); nichts geloggt | `SESSION_NOT_RUNNING`, `SESSION_ARCHIVED`, `SESSION_EXTERNAL`, `CLAUDE_CONTROL_FAILED {method: 'readInfo', section}` |
| `session.mcpAction {server, action}` | `reconnect` → `reconnectMcpServer`, `enable`/`disable` → `toggleMcpServer`; → `{}` | wie oben, `CLAUDE_CONTROL_FAILED {method: 'mcpAction', detail}` (CLI-Text ≤ 300 Zeichen) |
| `session.reload {what}` | `skills` → `reloadSkills`, `plugins` → `reloadPlugins`; → `{}` | wie oben, `CLAUDE_CONTROL_FAILED {method: 'reload', detail}` |
| `session.subagentTranscript {agentId, conversationId?, offset?, limit?}` (WP-69) | liest `agent-<agentId>.jsonl` der Claude-Session der Unterhaltung (`null` = aktuelle) ohne Prozess, auch archiviert/extern; → `{items, offset, total, running}` (eigene Liste, `offset` null = die letzten `limit`); Datei fehlt → leere Seite; nichts gespeichert, nichts geloggt (§3.8) | `ENTRY_NOT_FOUND`, `CONVERSATION_NOT_FOUND`, `SESSION_NOT_STARTED`, `FILE_NOT_READABLE {agentId}` |
| `session.setOutputStyle {style}` (WP-70) | Gates wie ein Steuerbefehl (nicht archiviert, nicht extern), ein ruhender Eintrag startet ohne Turn; ist die Stil-Liste bekannt, muss `style` darin stehen; `updateSettings('localSettings', {outputStyle})` → `summary.outputStyle` sofort; → `{}` (§3.9) | `SESSION_ARCHIVED`, `SESSION_EXTERNAL`, `SESSION_NOT_RUNNING`, `VALIDATION_FAILED {field: 'style', reason: 'unknown'}`, `CLAUDE_CONTROL_FAILED {method: 'updateSettings'}` |
| `profile.login` / `profile.loginCode {code}` / `profile.loginCancel` (WP-70, Host-Befehle) | Start (läuft schon einer: Link erneut öffnen) bzw. Code bzw. Abbruch → sofort `{}`; Ergebnis als `ProfileSummary.login` (§3.9) | `PROFILE_NOT_FOUND`, `VALIDATION_FAILED` (Code unbrauchbar), `LOGIN_FAILED {reason: 'expired'}` (Code ohne wartende Anmeldung), `SERVER_SHUTTING_DOWN` |

## 6. Item-Modell (`src/shared/model.ts`, §5.6)

**Item-IDs** (live und Verlauf identisch; Annahmen in `src/server/backend/fixture.test.ts` gegen alle
Fixtures geprüft):

| Quelle | `id` |
|---|---|
| Assistant-Content-Block (text/thinking/tool_use) | `${message.id}:${blockIndex}` – `blockIndex` = `content_block_start.index` bzw. Ordinalzahl je `message.id` |
| User-Prompt | gesendete `uuid` (`MessageUuid`) |
| andere SDK-Message mit `uuid` (System, Result, Interrupt-Marker) | `uuid` |
| von Parallax erzeugt (Fehler ohne SDK-Message, Reset-Marker; WP-66 Seitenfragen der Engine, `n` = `claimOrder()`) | `px:${conversationId}:${n}` |

`tool_result` erzeugt kein Item, sondern füllt `tool_call.result` (gleiche `toolUseId`).
**Reihenfolge:** `order` (≥ 1, pro Unterhaltung streng steigend, nie geändert); sortiert wird nur nach
`order`, `upsert` ersetzt am Platz. **Kappung:** Tool-Output, Thinking, Informational, Hook-Output und
String-Werte im Tool-Input über `LIMITS.itemTextChars` (48 Ki Zeichen), `structured` über
`LIMITS.itemStructuredChars`; der Volltext liegt als Blob (`truncated.blobId`, `GET /api/blob/<id>`).
Bilder immer als Blob. Assistant-Text wird nie gekappt.

**Zwei Adapter, gleiche Items (A.3):** Live (`LiveNormalizer.push`, mit Stream-Events) und Verlauf
(`normalizeHistory`, `getSessionMessages` mit Timestamps, ohne `tool_use_result` →
`result.structured = null`). Renderer verlassen sich nie allein auf `structured`.

| SDK-Message | Item | Signal / Wirkung |
|---|---|---|
| `stream_event` (`content_block_*`, Deltas) | Streaming-`assistant_text`/`thinking`/`tool_call` + `item.delta` | `context_estimate` (mit `contextWindow` = `modelUsage[model].contextWindow` des letzten `result`, sonst `null`; R1-07) |
| `assistant` (fertiger Block) | ersetzt das Streaming-Item gleicher ID; ohne Stream direkt final | `assistant_model` (Haupt-Thread); `assistant.error` → zusätzlich `system/error` + `assistant_error` |
| `user` Prompt (nach `registerPrompt`, `command_lifecycle started`) | `user_message` | – |
| `user` nur mit `tool_result` | – (→ `tool_call.result`) | – |
| `user` mit `isReplay` (WP-64: `--replay-user-messages` immer an) | eigene uuid → –; fremde uuid mit `origin human` (in der Claude-App getippt) → `user_message` mit `source: 'remote'` | – |
| `user` Text ohne `origin human` (andere Session, Koordinator, Meldung ohne `<task-notification>`, Kanal; live auch ohne `origin`) | `user_message` mit `origin: 'other'`, `originKind` = `origin.kind` (WP-72, ADR-198; Verlauf: fehlendes `origin` gilt als `human`) | – |
| `user` „[Request interrupted by user…]“ | `system/interrupted` | – |
| `result` | `turn_result` (synthetisch bei `num_turns 0`) | `turn_result` (mit `contextWindows` = `modelUsage[*].contextWindow`; die Engine sammelt sie je Eintrag als Modellfenster der Context-Anzeige, ADR-270) |
| `system/init` | – (→ `detail.init`) | `init` |
| `system/status` | – | `permission_mode`, `compacting` |
| `system/session_state_changed` | – | `session_state` |
| `system/compact_boundary`, `notification`, `informational`, `permission_denied`, `memory_recall`, `local_command_output` | gleichnamiges `system`-Item (`permission_denied`: am Parent des abgelehnten Aufrufs, also in der Agent-Karte eines Subagenten; `reason` = `decision_reason`, ADR-318) | – |
| `system/api_retry` | `system/api_retry` (ein Item je Serie, `upsert`) | `retry` |
| `system/hook_*` | `system/hook` (`upsert` je `hook_id`; WP-69: `exitCode` aus `hook_response.exit_code`, seit `includeHookEvents` alle Hook-Ereignisse) | – |
| `rate_limit_event` | `system/rate_limit` nur bei `rejected` (WP-63; `allowed_warning` speist nur die Limit-Leiste, alte Logs mit Warnungen blendet das Web aus) | `rate_limit`; bei `rejected` zusätzlich `assistant_error` (`RATE_LIMIT_REJECTED`, `credits_required` → `CLAUDE_BILLING`) |
| Modell-Fallback (`model_refusal_fallback`) | `system/model_fallback`; zurückgezogene Items → `item.remove` | – |
| `system/model_fallback`, `model_consent_fallback` (intern, WP-95: Ausweichmodell nach Fehler bzw. Zustimmungs-Dialog) | `system/model_fallback` | – |
| `system/permission_check_status` (intern, WP-95: Auto-Mode-Prüfung dauert > ~4 s) | – (→ `tool_call.permissionCheck`: `checking` → `true`, `done` oder Ergebnis → `false`) | – |
| `system/file_attachments_missing` (intern, WP-95: per Referenz geschickte Dateien kamen nicht an) | `system/attachments_missing` (`sentCount`, `missingCount`) | – |
| `system/peer_message_hold` (intern, WP-95: Nachricht einer anderen Session zurückgehalten) | `system/peer_message_hold` (ein Item je `message_uuid`, `upsert` bei `released`/`dropped`) | – |
| `system/vcs_state_changed` (intern, WP-95: Commit, Push, Merge, Rebase) | – | `vcs_changed` → Engine liest den Git-Branch neu |
| `system/model_refusal_no_fallback` | `system/error` (`MODEL_REFUSAL`) | – |
| `system/session_writes_lost` (Phase 3, WP-52) | `system/error` (`SESSION_WRITES_LOST{lost, errorCode}`, z. B. Platte voll) | – |
| `system/task_started`/`task_updated`/`task_progress`, `tool_progress` | – (→ `tool_call.task`, `elapsedSeconds`) | – |
| `system/task_notification` | `tool_call.task` bzw. `system/task_notification` ohne passendes `tool_call` | – |
| `system/background_tasks_changed` | – (→ `detail.backgroundTasks`) | `background_tasks` |
| `command_lifecycle` (untypisiert) | – (→ Queue) | `prompt_lifecycle` |
| `system/session_title_changed` (untypisiert) | – | `title_changed` |
| `system/bridge_state` (untypisiert, WP-64; `normalizer/bridge.ts`) | – (→ `summary.remoteControl`) | `bridge_state` (`ready`/`connected`/`failed` + `failureKind`/`policy_disabled`, sonst `unknown`) |
| `system/task_summary` (untypisiert, WP-65; `normalizer/bridge.ts`) | – (→ `summary.activity`) | `task_summary` (`detail`, `null` beendet den Satz) |
| `system/post_turn_summary` (untypisiert, WP-65) | – (→ `summary.turnSummary`) | `turn_summary` nur für eine Hauptthread-Antwort des laufenden bzw. zuletzt beendeten Turns (`summarizes_uuid`), sonst gezählt `system/post_turn_summary:stale` |
| `prompt_suggestion`, `system/commands_changed` | – (→ Detail) | – |
| `conversation_reset` | Marker `system/conversation_reset` als erstes Item der neuen Unterhaltung – der Normalizer liefert ihn mit der ersten Ausgabe nach `startConversation` (WP-12 Entscheidung 1) | `conversation_reset` + Op `conversation.reset` (veröffentlicht die Engine) |
| `system/thinking_tokens`, `keep_alive` | – | – |
| bekannte, bewusst ignorierte Typen (`files_persisted`, `auth_status`, `tool_use_summary` …; WP-95: `dev_intent`, `instruction_size_warning`, `feedback_draft_queued`, `code_change_published`, `per_turn_effort_changed` und Cloud-Worker-Interna) | – | Zähler `ignoredCounts` |
| – (Engine, Phase 2: Übergabe an/Rückkehr aus der externen Konsole, ADR-104) | `system/handoff` (`phase` `external`/`returned`, `importedItems`) als px-Item | Status-Event `external` |
| – (Engine, WP-66: `session.askSideQuestion`, Antwort von `query.askSideQuestion`) | `side_question` als px-Item (`pending` → `answered`/`failed`/`cancelled`, §3.6) | – (kein Status, kein `unread`) |
| `system/control_request_progress` (untypisiert, WP-66) | – (`api_retry` → `side_question.retry` der einzigen offenen Seitenfrage, im Backend) | Zähler `ignoredCounts` |
| unbekannte `type/subtype` | `system/unknown` | Zähler `unknownCounts` (Detail) |

Subagent-Messages werden immer über `parent_tool_use_id` unter das Agent-`tool_call` sortiert;
`readHistory` liefert sie mit (`getSubagentMessages`, nach Zeit gemischt, R0-18).

**Normalizer-Regeln aus R0 (normativ für WP-12, Port-Kommentar in `src/server/sessions/ports.ts`):**
- **Größenbudget (R0-11):** Jedes Item bleibt unter `LIMITS.itemTotalChars` (64 Ki Zeichen JSON;
  Assistant-Text ausgenommen). Darüber wandert Inhalt in dieser Reihenfolge in Blobs:
  `result.structured` (→ `structuredTruncated`) → Text-Teile des Ergebnisses → Input-Strings. Bei
  Bash/PowerShell/Read werden Felder aus `structured`, die schon in `content` stehen (`stdout`,
  `stderr`, `file.content`), entfernt. Snapshots: der Hub hält die Items eines
  `session.snapshot` unter `LIMITS.snapshotMaxChars` (2 Mi) und lässt sonst die ältesten weg
  (`hasEarlier: true`; das neueste Item ist immer enthalten).
- **Ops schema-treu (R0-28):** Jede Op übersteht `sessionOpSchema.parse` unverändert (kein
  `undefined` statt `null`); die Fixture-Snapshot-Tests prüfen das je Op, der Hub prüft im Dev- und
  Testmodus jede veröffentlichte Op.
- **Ohne `command_lifecycle` (R0-29):** Fehlt die Capability `msg_lifecycle_v1` (ältere CLI),
  entsteht das `user_message`-Item beim ersten Auftauchen der UUID in `user_message_uuids`
  (`status`/`result`), spätestens beim nächsten `turn_result`.
- **Nach `/clear` (R0-05f):** Nach `startConversation` veröffentlicht der Normalizer keine Ops für
  Items älterer Unterhaltungen (z. B. ein Hintergrund-Task der alten Unterhaltung endet); sie gehen
  nur ins Log.
- **Neuere CLI (R0-05d):** Unbekannte Permission-Modi/Effort-Level werden `null` (`init.permissionMode`,
  Signale `init`/`permission_mode`) und als `enum/<name>:<wert>` in `unknownCounts` gezählt;
  unbekannte Effort-Level in Modell-Listen fallen weg (`parsePermissionMode`, `parseEffortLevels`,
  `unknownEnumCountKey` in `@shared/common`).
- **Reducer defensiv (R0-15):** `applySessionOp` ignoriert `item.delta` auf Items, die nicht mehr
  streamen (`streaming:false` bzw. `tool_call.status ≠ 'streaming_input'`).

**Phase 3 (WP-50 §4.5, alle Felder additiv mit Default):**
- **Detail-Felder, Schreiber Engine** (Kopfkommentar `sessions/ports.ts`, je `.default(null)`):
  `todos` (`TodoList`: `source` `todo_write`|`tasks`, ≤ `LIMITS.todoItemsMax` Einträge – aus dem
  letzten `TodoWrite` bzw. der `TaskCreate`/`TaskUpdate`-Folge, ADR-149), `planFile` (`PlanFileRef`:
  letzter fertiger `Write`/`Edit` auf den `planFilePath` der jüngsten Plan-Entscheidung oder, solange
  `permissionMode === 'plan'`, auf eine `.md`-Datei, ADR-148) und `latestPlanVersion` (höchste
  gespeicherte Planversion, ADR-148).
- **`TaskInfo.outputFile`** (Default `null`): Normalizer (WP-52) aus `task_notification.output_file`
  bzw. `AgentOutput.outputFile` (absolut, `''` → `null`); landet im Datei-Index als `output` (ADR-145).
- **`TaskInfo.activity`/`activityAt`** (Default `null`, WP-147, ADR-301): der aktuelle Schritt einer laufenden Task
  aus `task_progress.description` („Running …“, englisch, ≤ `TASK_ACTIVITY_MAX` Zeichen) und die Zeit des letzten
  Berichts; nur live, ein Bericht ohne Text rückt nur die Zeit vor. `buildTaskRows` nimmt den jüngeren Bericht.
- **Entscheidungen:** `plan_approved.freshContext` (Default `false`; `true` nach ADR-147);
  `approve_fresh_context` ist umgesetzt und trägt `mode` und `editedPlan` (Default `null`).
- **Context:** `contextBreakdown.categories[].id` (Default `null`) – stabile SDK-IDs wie
  `system_prompt`, `system_tools`, `mcp_tools`, `memory_files`, `skills`, `messages` (offene Menge).

## 7. Statusmodell (`src/shared/status.ts`)

Der Server hält **Fakten** (`StatusFacts`: `runState`, Entscheidungszähler, `unread`,
`backgroundTasks`, `queuedPrompts`, `rateLimitedUntil`, `compacting`, `retrying`, `wakeupAt`,
`lastTurn`, `errorCode`, seit WP-159 `openTextQuestions` und `decisions.oldestAt`); Server
(Benachrichtigungen) und UI leiten die Anzeige mit derselben reinen Funktion ab. „Wartet“ ist **kein** `runState`, sondern folgt aus offenen Entscheidungen.

| runState | Bedeutung |
|---|---|
| `starting` | Prozess gestartet/Query erzeugt, noch kein `init`/`running` |
| `working` | `session_state_changed` = `running` oder `requires_action` |
| `idle` | `session_state_changed` = `idle` („fertig“ nur hieraus; `result` ändert `runState` nicht) |
| `sleeping` | kein Prozess, regulär (Close, Leerlauf-Schlaf, Serverstart ohne offene Arbeit) |
| `interrupted` | kein Prozess, Arbeit von außen abgeschnitten (Neustart während Arbeit/offener Entscheidung) |
| `error` | Crash, Startfehler, Auth-/Setup-Fehler; `errorCode` gesetzt |
| `external` | an externe Konsole/Terminal übergeben (Phase 2/4) |

User-Stop führt über `idle` zu `lastTurn.outcome = 'interrupted'`, nicht zu `interrupted`/`error`.

**`reduceStatus` (WP-12, normativ; WP-02 §9.4 + R0-05, Port-Kommentar in `sessions/ports.ts`):**
- `session_state running|requires_action` → `working`; `idle` → `idle`, `unread` bleibt. Wirkt nur bei
  laufendem Prozess (`starting|working|idle|error`): ein spätes Frame nach `process_exit`/Neustart
  belebt `sleeping`/`interrupted`/`external` nicht (R1-19). Setup-Fehler in `turn_result`/
  `assistant_error` ändern `external` nicht.
- `turn_result` (nicht synthetisch): `lastTurn` setzen; `unread = true`, wenn `outcome ≠ interrupted`
  und kein sichtbarer Client die Session zeigt. `unread` wird **nur hier** gesetzt – „result → idle“
  und „idle → result“ ergeben dieselben Fakten (C.5); „fertig“ braucht trotzdem `idle`.
- `turn_result.synthetic` (`/rename`, `/clear`, `num_turns 0`) ändert weder `lastTurn` noch `unread`.
- `turn_result.startupFailure` oder Fehler der Kategorie `setup` → `error` mit `errorCode`
  (Fallback `CLAUDE_STARTUP_FAILED`); ein folgendes `process_exit` behält diesen Code.
- Ohne `ctx.sessionStateSeen` (alte CLI ohne `session_state_changed`) zählt ein nicht-synthetisches
  `turn_result` zusätzlich als `idle`.
- `process_starting` → `starting`; `process_exit` erwartet → `sleeping`, sonst `error`
  (`CLAUDE_PROCESS_CRASHED` bzw. übergebener Fehler); `assistant_error` mit Setup-Kategorie → `error`.
- `server_restart`: `starting|working` oder offene Entscheidungen → `interrupted`, `idle` →
  `sleeping`, sonst unverändert; danach `decisions_changed` mit `expired` (→ `needs-resume`).
  `unread` und `context` kommen aus dem Registry-Eintrag (R0-17).
- `rate_limit rejected` → `rateLimitedUntil = resetsAt`.
- `text_questions_changed` (WP-159, ADR-311) → `openTextQuestions = count`, sonst nichts. Der Tracker sendet es beim
  Erkennen, also vor `turn_result`, damit zwischen „Arbeitet“ und „Fragen im Text“ kein „Fertig“ aufblitzt.
  `decisions_changed` trägt `oldestAt` (Zeit der ältesten offenen Entscheidung) mit.

**`deriveDisplayStatus(facts, now)`** – erste zutreffende Zeile gewinnt (`kind` ist zugleich Icon-
und i18n-Schlüssel `status.<kind>`):

| # | Bedingung | `kind` | `needsAttention` | `sortBucket` |
|---|---|---|---|---|
| 1 | `runState = external` | `external` | nein | 4 |
| 2 | offene Entscheidungen > 0 und `runState ∉ {sleeping, interrupted, error}` | nach `oldestKind`: `needs-permission` / `needs-answer` / `needs-review` | ja | 0 |
| 3 | `runState = interrupted` und `decisions.expired > 0` (ADR-016) | `needs-resume` | ja | 0 |
| 4 | `runState = error` | `error` | nein | 1 |
| 5 | `runState = interrupted` | `interrupted` | nein | 1 |
| 5a | `openTextQuestions > 0`, `queuedPrompts = 0` und `runState ∈ {idle, sleeping}` (WP-159, ADR-311) | `needs-text-reply` | ja | 0 |
| 6 | `rateLimitedUntil > now` und `runState ∈ {idle, sleeping}` | `rate-limited` | nein | 1 |
| 7 | `runState = starting` | `starting` | nein | 2 |
| 8 | `runState = working` | `working` | nein | 2 |
| 9 | `idle` und (`backgroundTasks > 0` oder `queuedPrompts > 0` oder `wakeupAt > now`) | `background` | nein | 2 |
| 10 | `idle` und `unread` | `done` | nein | 3 |
| 11 | `idle` | `idle` | nein | 4 |
| 12 | `sleeping` | `sleeping` | nein | 4 (3 wenn `unread`) |

`unread` und Badges (`background`, `compacting`, `retrying`, `queued`, `expiredDecisions`) werden
immer durchgereicht, `rateLimitedUntil` nur, wenn es in der Zukunft liegt. `needs-resume` hat ein
eigenes Icon (nicht das der aktiven Entscheidungen) und zählt zu „Wartet“ (Filterknopf, Alt+N, Fenstertitel); die Aktion
ist „Fortsetzen & Plan freigeben“ bzw. „Fortsetzen“. `needs-text-reply` („Fragen im Text“) ist ein Aufsatz von
Parallax, nicht Claudes Frage-Werkzeug (`needs-answer`): eigenes Symbol (Textsuche) und eigener Farbton
(`--status-text-questions`, Türkis statt Warnfarbe); Claude wartet dabei nicht, der Turn ist beendet.

**Puls (WP-71):** in dichten Listen (Sidebar-Zeile, Rail) pulsieren `working`/`starting` kräftig
(1,6 s) und `background` sanft (3 s): eine Scheibe in `status-working` hinter dem Symbol mit Tailwinds
`ping`, nur `motion-safe` (mit „Bewegung reduzieren“ bleibt ein ruhiger Punkt). Der Puls ersetzt dort
das Drehen – höchstens eine Animation je Zeile; Kopfzeile und Karten drehen weiter
(`StatusIcon pulse`, `STATUS_PULSE`).

**`canSleep(facts, now)`** – nur bei `idle` ohne offene/abgelaufene Entscheidungen, ohne
Hintergrund-Tasks, ohne gequeuete Prompts, ohne künftigen Wakeup, nicht `compacting`/`retrying`
(Handoff = `external` → nie). Die Engine (`sleepEligible`) schließt zusätzlich geplante Turns (§10) und
eine aktive Remote-Control-Bridge aus (`isRemoteControlActive`: connecting/connected/reconnecting, WP-64).

**`notificationFor(prev, next, now, {minDoneTurnMs})`** (Vergleich der abgeleiteten `kind`s):

| `next.kind` | Bedingung | Ergebnis |
|---|---|---|
| `needs-permission` / `needs-answer` / `needs-review` | mehr offene Entscheidungen als zuvor → Art der **neu hinzugekommenen** (R0-13); sonst bei `prev.kind ≠ next.kind` die Art von `next.kind` | `permission` / `question` / `plan` |
| `needs-resume` | entsteht nur beim Serverstart | `null` |
| `needs-text-reply` | `prev.kind ∈ {working, background}`; Tor wie „Fertig“ (`lastTurn.durationMs ≥ minDoneTurnMs`), außer `lastTurn` fehlt oder ist älter als `ctx.turnStartedAt` (dann ohne Tor). Ob neue Fragen dazukamen (höchste Nummer gestiegen), prüft der Server | `question` mit `notify.textQuestionCount` |
| `done` | `prev.kind ∈ {working, background, starting}` und `lastTurn.durationMs ≥ minDoneTurnMs` | `done` |
| `error` | `prev.kind ≠ error` | `error` |
| `rate-limited` | `prev.kind ≠ rate-limited` | `rate_limit` |
| sonst | | `null` |

`DONE_NOTIFY_MIN_TURN_MS = 20 000`; für unfokussierte Clients ruft der Server mit `minDoneTurnMs: 0`
auf. „Fertig“ nie bei laufender Hintergrundarbeit und nie nach User-Stop (kein `unread`).

**`message` (WP-130, ADR-274)** kommt nicht aus `notificationFor`, sondern aus dem Stream: ein fertiger
`PushNotification`-Aufruf oder ein `SendUserFile` mit `status: 'proactive'` des Hauptagenten (`sessions/claudeMessages.ts`,
je Aufruf einmal) → `routeMessageNotification` mit demselben Kanal und denselben Filtern. `notify.notification.body`
trägt Claudes Text (≤ `LIMITS.notificationBodyChars`); Web Notification, nativer Toast und Wächter-Toast zeigen ihn als
zweite Zeile, der In-App-Hinweis hängt ihn an. Nach einer ohne Filter zugestellten Nachricht entfällt das „fertig“
desselben Zuges.

## 8. Persistenz-Layout

Unter `PARALLAX_HOME` (Default `%LOCALAPPDATA%\Parallax`, Dev `.parallax-dev`, Tests Temp-Ordner):
```
sessions.json                         registryFileSchema v2 (Entry inkl. unread, context – R0-17; Phase 2:
                                      gitBranch, external, continueAt; Migration 1 → 2 = Identität, ADR-107;
                                      WP-64: remoteControlWanted, Conversation.bridgeSessionId/sessionUrl;
                                      WP-65: turnSummary, lastSeenAt – Felder mit Default)
profiles.json                         profilesFileSchema (Phase 2, ADR-102: alle Profile inkl. „Standard“;
                                      fehlt die Datei, gilt nur „Standard“)
settings.json                         settingsFileSchema (Phase 2: notifications, idleSleep,
                                      promptSuggestions, port, autostart; Phase 3: editor, ADR-144;
                                      WP-64: remoteControl.newSessions; WP-65: transcriptView; WP-69:
                                      hookDisplay – Felder mit Default)
model-catalogs.json                   Phase 2 (ADR-114): supportedModels() je Profil (Server-intern)
schedules.json                        WP-160 (ADR-315/316): schedulesFileSchema v1 – Pläne und Verlauf je Plan
                                      (≤ LIMITS.schedulesMax Pläne, je ≤ LIMITS.scheduleRunsMax Läufe)
account-limits.json                   Phase 2 (ADR-114): letzte Abo-Limits je Profil (Server-intern)
auth-secret.json                      Secret des Geräte-Cookies (WP-10, rotierbar, §5.1; ohne .bak, R1-11)
server.lock.json                      serverLockFileSchema (@shared/http; WP-21 schreibt/liest, §5.1; Retry ADR-050)
processes.json                        PID, Image-Name, Startzeit laufender claude.exe + Herzschlag (aliveAt,
                                      Schnappschuss der Nachkommen) für die Waisen-Bereinigung
                                      (WP-13-internes Schema, sessions/processStore.ts; Regeln unten)
blobs/<blobId>                        inhaltsadressiert
blobs/<blobId>.meta.json              blobRefSchema (Medientyp, Größe, Name; R0-30)
entries/<entryId>/<conversationId>.transcript.jsonl   append-only, transcriptLogLineSchema
entries/<entryId>/decisions.json      decisionRecordsFileSchema (offene Records mit decision-Snapshot, R0-07)
entries/<entryId>/plans/v<N>.md       Plan-Versionen (Text exakt wie in canUseTool)
entries/<entryId>/commands.json       Phase 2 (ADR-108/114): letzter Slash-Befehls-Katalog (Server-intern); nur Cache –
                                      unlesbar, ungültig oder neuere schemaVersion = „kein Cache“, wird
                                      überschrieben, kein Startabbruch (ADR-127)
entries/<entryId>/files.json          Phase 3 (ADR-145): Datei-Index, sessionFilesFileSchema v2 (nur der
                                      Datei-Dienst schreibt; atomar, 2 s entprellt, ≤ LIMITS.sessionFilesMax;
                                      fehlt die Datei → einmaliger Backfill aus den Transkript-Logs; v2 seit
                                      WP-129: Art `sent`, Migration 1 → 2 setzt `backfilled: false`)
entries/<entryId>/attachments/<blob16>/<name>   Phase 3 (ADR-146): Kopien von Datei-Anhängen (AttachmentFileStore,
                                      sync/ports.ts; <blob16> = erste 16 Zeichen der blobId, Name bereinigt,
                                      idempotent); der Ordner ist bei jedem Start additionalDirectory (C.11);
                                      Bild-/PDF-Uploads liegen nur als Blobs in blobs/ (ADR-103)
entries/<entryId>/later-prompts.json  WP-161 (ADR-319): laterPromptsFileSchema v1 – Nachrichten „später senden“
                                      (≤ LIMITS.laterPromptsMax, Text, BlobRef-Anhänge, Pastes); registry.json trägt
                                      nur Entry.laterPromptAt/laterPromptsHeld
logs/parallax.<datum>.<n>.log         pino-roll (lib/logger.ts)
logs/update-<zeit>.log                WP-87: Protokoll eines Versionswechsels (Orchestrator; die fünf neuesten bleiben)
update-result.json                    WP-87: Ergebnis des letzten Wechsels (pending/failed/installed; der Server liest
                                      und löscht es beim Start → HostState.update.justUpdated/failedUpdate)
update-state.json                     WP-87: {schemaVersion 1, dismissedVersion} – ausgeblendeter Update-Hinweis
backups/<alt>-zu-<neu>-<zeit>/        WP-86: Sicherung beim Wechsel der Build-ID (backup.json, Kopien, newer/; die drei
                                      jüngsten bleiben); last-version.json = zuletzt gestartete Build-ID
logs/server.out.log                   stdout/stderr des vom Launcher gestarteten Servers (sonst leer: Abstürze vor
                                      dem Logger, Ursache eines gescheiterten Starts als letzte Zeile, §3.3;
                                      > 1 MiB → server.out.1.log beim nächsten Start)
chrome/                               Chrome-Profil des App-Fensters (--user-data-dir, WP-21/ADR-136; nie angemeldet,
                                      kein Sync – --disable-sync, --allow-browser-signin=false, ADR-060/136;
                                      Benachrichtigungs-Freigabe des eigenen Origins in Default\Preferences,
                                      vom Launcher vor jedem Fenster gesetzt, ADR-082)
edge/                                 nur aus Versionen vor ADR-136: früheres Edge-Profil, unbenutzt, nie
                                      automatisch gelöscht (README „Chrome-Profil“)
ui/<buildId>/                         beim Serverstart fixierte Kopie von dist/web (nur die des laufenden Builds;
                                      ältere werden beim Start gelöscht; V2-03, ADR-066)
```

WP-63 `session.remove`: der Eintrag verschwindet nur aus `sessions.json`; `entries/<entryId>/`, die Blobs
und das claude-Transkript im Konfigurationsordner des Profils bleiben liegen (kein Aufräumlauf löscht sie
später als „verwaist“).

Der **Home-Lock** (unten) ist eine Named Pipe und liegt nicht im Home. Phase 2 kommen – nur als
Opt-in und nur auf dem produktiven Server (ADR-109/110) – `HKCU\Software\Classes\parallax`
(Protokoll-Handler) und `Parallax.lnk` im Benutzer-Autostart hinzu. Sonst einzige Änderung, die
Parallax selbst außerhalb des Homes macht (ADR-082): der native Toast legt `HKCU\Software\Classes\AppUserModelId\Parallax.App`
(`DisplayName` „Parallax“) an, falls er fehlt – bei jedem Toast geprüft; Windows selbst führt den
Absender danach unter `HKCU\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\
Parallax.App` (README „Benachrichtigungen“).

`decisions.json`: Solange eine Entscheidung offen ist, trägt ihr Record `decision` (Stand bei
Erzeugung, gekappt wie auf dem Draht); bei Auflösung wird `decision` auf `null` gesetzt. Nach einem
Neustart stellt die Engine offene Records mit Snapshot als `state:'expired'` wieder her (A.10);
Records ohne Snapshot (alte Dateien) werden als `expired` geschlossen und nur gezählt.
**JsonStore-Regeln (B, WP-10):** zod-Schema + `schemaVersion` + Migrationen; atomar über Temp-Datei
und Rename mit Retry bei EPERM/EBUSY/EACCES (`writeFileAtomic`/`withFsRetry` aus `lib/fs.ts`,
ADR-055); `.bak`; korrupte Dateien in Quarantäne + Host-Warnung
`STORE_CORRUPT_QUARANTINED`; ein Writer, Debounce. Neue Felder immer mit Default (kein Bump).
Eine Datei mit **neuerer** `schemaVersion` (neuerer Parallax-Build auf demselben `PARALLAX_HOME`)
wird nie verschoben, migriert oder überschrieben: der Server bricht den Start ab
(`STORE_VERSION_TOO_NEW`, Meldung „update Parallax“, Exit-Code 3; R1-06, ADR-020). Geschrieben
wird erst, nachdem die Datei gelesen wurde.

**`processes.json` (WP-13, `sessions/processStore.ts`; WP-13 §3.5.13 mit Nachtrag, ADR-051/081):**
`{schemaVersion: 1, records: [{entryId, pid, image, startedAt, aliveAt, children: [{pid, image,
startedAt}]}]}` über `JsonStore` (neuere Version → Start-Abbruch wie oben; `aliveAt`/`children` mit
Default `null`/`[]`). Ein Record entsteht beim Spawn (`add` mit `flush`, überlebt einen harten
Abbruch) und verschwindet beim Prozessende (`remove`, entprellt). **Herzschlag (WP22-06, nur mit
dem SdkBackend):** 10 s nach einem Spawn, danach alle 30 s, solange Prozesse laufen, **eine** Prozessliste
(`listProcesses`) für alle Sessions; je Record die Nachkommen der `claude.exe` mit exakter
Startzeit (`children`, ≤ 200) und `aliveAt` (`heartbeat`, entprellt); eine unklare Liste behält
den letzten Schnappschuss. Beim Serverstart: Records, deren Wurzel **und** Schnappschuss tot sind
(`isProcessAlive`) → sofort entfernt, ohne PowerShell; die übrigen in **einer** gebündelten
Abfrage im Hintergrund (`queryProcesses`, nativ). Beendet (`taskkill /T /F`) wird die
Wurzel bei gleicher PID + Image (case-insensitiv) + Startzeit ± 5 s – ihr Baum geht mit, der Rest
des Records wird dann nicht mehr angefasst –, sonst jeder Prozess des Schnappschusses mit **genau**
derselben PID, demselben Image und derselben Startzeit. Jeder Kill folgt einer frischen Prüfung
genau dieser PID (nach einem Kill: tot → übersprungen, sonst eine neue gebündelte Abfrage; ADR-093);
andere Identität (PID wiederverwendet) → unberührt; Record weg. Ergebnis `unknown` (Schnappschuss gescheitert,
kein `node:ffi`) oder ein gescheitertes `taskkill` → Record **bleibt** (`warn`), nichts beendet,
der nächste Start prüft erneut. Prozesse, die nach dem letzten Schnappschuss starteten, sind
unbekannt und bleiben. Nur Einträge mit lebendem Record warten darauf – ihr Start (vorher sichtbar
`starting`) und ein ruhendes `session.rename`.

**Home-Lock (R2-05, ADR-054):** höchstens ein Server je `PARALLAX_HOME`. `acquireHomeLock(home)`
(`lib/homeLock.ts`) nimmt vor dem ersten Store die Named Pipe `\\.\pipe\parallax-home-<16 Hex von
sha256(windowsPathKey(realpath(home)))>`; Schreibweisen, Junctions und `subst` ergeben denselben
Schlüssel, die Pipe verschwindet mit dem Prozess (kein Stale-Zustand). `busy` → Exit 5
(`SERVER_EXIT_CODES.alreadyRunning`; der Launcher wartet dann bis zur Bereitschaftsfrist auf den
laufenden Server, R3-04). Verdrahtet in `main.ts` vor Log und erstem Store (§3.3, Schritt 1a); der
Launcher nutzt denselben Mechanismus für „ein Launcher je Home“ (`acquireDirectoryLock`, ADR-062)
und – mit Launcher, E2E-Setup, `pnpm build` (`scripts/build.ts` → `buildUnderLock`, beide Schritte
unter einem Lock, ADR-094) und `pnpm build:server` – „ein Build je Checkout“
(`launcher/build.ts` `acquireBuildLock`/`pollLock` über `acquireKeyLock`, auch für einen Checkout
auf einem UNC-Pfad; `runBuild` setzt `PARALLAX_BUILD_LOCK_HELD=1` für seine Schritte; ADR-092).

**Rechte des Homes (R2-13, ADR-056, ADR-229):** `server.lock.json` (Launcher-Token) und `auth-secret.json`
liegen im Home; Parallax ändert und liest keine ACLs. Unter `%LOCALAPPDATA%` ist der Ordner privat; liegt er
woanders, nennt `pnpm preflight` das als Hinweis mit `icacls`-Vorschlag (Prüfung „data dir“). Die frühere
Prüfung (`whoami` + `Get-Acl` bei jedem Start) ist mit ADR-229 entfallen.

**Transkript-Log** (`src/server/sync/ports.ts`): eine Zeile je persistierter Op,
`{v:1, at, op:'upsert', item}` (nur nicht-streamende Items) oder `{v:1, at, op:'remove', itemId}`.
Deltas werden nie persistiert. Laden = Falten nach `id` (letzte Zeile gewinnt), sortieren nach `order`,
defekte Zeilen überspringen und zählen.

## 9. Prozesse und Sicherheit (Kurzfassung)

- **Auth (A.8):** Einmal-Code → `POST /api/auth` → persistentes HttpOnly-/SameSite=Strict-Cookie;
  Bind-Adresse nur `127.0.0.1`; Host-Prüfung für jeden Request, Klassifizierung nach gematchter
  Route mit Default-deny (ADR-018: nicht gelistete Routen/Methoden – auch GET – brauchen Origin,
  `Sec-Fetch-Site: same-origin` und Cookie; Ausnahme nur der Launcher-Endpunkt ohne Origin mit Token),
  beim WS-Upgrade Origin + Cookie (`Sec-Fetch-Site` nur falls vorhanden, ADR-019); kein Token in
  URLs (nur im `#`-Fragment, sofort entfernt), keine CORS-Header. Weitere Fenster über
  `POST /api/launcher/code` mit Launcher-Token. Details und Tabelle: §5.1. Strikte CSP (C.10;
  `style-src 'unsafe-inline'` siehe ADR-026).
- **Env (C.2, ADR-021):** jeder `claude`-Start über `buildEnv()`: Session-Marker der aufrufenden
  Claude-Session (`CLAUDECODE`, `CLAUDE_CODE_*` außer `CLAUDE_CODE_ENV_ALLOWLIST`, `CLAUDE_AGENT_SDK_*`, `CLAUDE_PID`, `CLAUDE_EFFORT`,
  `AI_AGENT`, Hook-/Plugin-Kontext), **jedes geerbte `PARALLAX`/`PARALLAX_*`** (ADR-083) und
  `pnpm run`-Laufzustand immer entfernt; übrige `npm_*`/`PNPM_*`/`NODE_OPTIONS`/`NODE_ENV` nur
  behalten, wenn dauerhaft in HKCU/HKLM `Environment` mit gleichem Wert gesetzt (Nexus); danach
  nur `PARALLAX=1`, `PARALLAX_ENTRY_ID`. Tests nehmen immer ein eigenes Temp-`PARALLAX_HOME`
  (`parallax-test-*` im OS-Temp; Vitest- und Playwright-globalSetup frisch, `test/setup/home.ts`).
- **Prozesse (C.8, ADR-022):** `close()`, bis 5 s warten, dann `taskkill /PID <pid> /T /F` (beim
  Server-Shutdown je Session ab ihrem `close()`; wartende Sessions ohne Queue erst `interrupt`,
  wartende mit Queue/Hintergrund-Task sofort `taskkill`, §3.3, ADR-090); jeder Spawn mit `windowsHide: true`, ohne Shell und nur mit **absolutem
  `.exe`-Pfad** (nackte Namen über
  `resolveExecutable`/`systemTool` auflösen – libuv sucht sonst zuerst im `cwd`); Spawn-Wrapper liest
  stderr (F.16). Prozessabfragen sind dreiwertig (`unknown` heißt nie „weg“, ADR-051); Waisen beim
  Start: der verifizierte `claude.exe`-Wurzelprozess und exakt passende Prozesse des letzten
  Herzschlag-Schnappschusses (ADR-081, §8).
- **Benachrichtigungen (ADR-082, §5 „Präsenz“):** Web Notifications im Chrome-App-Fenster (Origin vom
  Launcher im eigenen Profil erlaubt; unter Windows als Chromes eigene Popups, ADR-136/ADR-297); ohne
  Fenster bzw. ohne Berechtigung ein
  nativer Windows-Toast des Servers (PowerShell 5.1 + WinRT, Skript konstant per `-EncodedCommand`,
  Daten nur über Umgebungsvariablen, XML per DOM; Absender `Parallax.App` per HKCU-AppUserModelId).
  `--toasts=native|off`/`PARALLAX_TOASTS`, unter Tests aus; ein deterministischer Fehler
  (CLM/AppLocker, WinRT fehlt) → Kanal aus für den Serverlauf, andere zählen, ab dem dritten in
  Folge Pause mit Backoff (ADR-091).
- **Ein Server je Home (ADR-054):** Home-Lock per Named Pipe, `busy` → Exit 5 (`main.ts`, §8);
  Home-Rechte werden nur gewarnt (ADR-056). Das FakeBackend läuft nie auf dem echten Datenordner
  (ADR-061).
- **Chrome-Profil (ADR-060, ADR-136):** nur Chrome, eigenes `--user-data-dir`, nie mit einem
  Google-Konto angemeldet (`--allow-browser-signin=false`), nie synchronisiert (`--disable-sync`);
  Chrome-Richtlinien eines verwalteten Rechners können Schalter und Profil-Einstellungen
  übersteuern (`pnpm preflight` „chrome policies“ warnt, z. B. `BrowserSignin=2`, `UserDataDir`,
  blockierte Benachrichtigungen, `AutoplayAllowed=0`, `URLBlocklist` mit `127.0.0.1`).
- **Unerwartete Fehler (ADR-064):** unbehandelte Rejection/Exception → `fatal`-Log und geordneter
  Shutdown mit Exit 1.
- **Auto-Retry (A.10, ADR-025):** nur nach einem Absturz im **Leerlauf** (`runState idle`, keine
  Queue, keine offene Entscheidung, Code `CLAUDE_PROCESS_CRASHED`): höchstens 3 Neustarts in Folge
  mit Backoff (2 s / 10 s / 30 s), Zähler zurück nach erfolgreichem Turn oder 5 min Laufzeit; jeder
  Nutzerbefehl, der startet oder schließt, bricht den Timer ab. Absturz während der Arbeit oder mit
  offener Entscheidung → `error` + „Neu starten“, nie automatisch (keine doppelten Seiteneffekte).
- **Pfade (C.10):** UNC-, Device-, ADS-Pfade und reservierte Namen vor jedem Dateizugriff ablehnen
  (`@shared/paths`, eine Implementierung, §2.2); `cwd` exakt behalten, Vergleiche case-insensitiv
  über `windowsPathKey`.
- **Dateizugriff (Phase 3, ADR-141/142):** `file.*`, `files.*`, `GET /api/file` und „Öffnen in …“ nur
  für Pfade unter einer Wurzel (`cwd`, `--add-dir` des Profils, Anhangordner des Eintrags) oder im
  Datei-Index des Eintrags (ADR-145); Prüfkette Stringfilter → Richtlinie am String (noch kein
  fs-Zugriff, also nie ein SMB-Versuch) → `lstat`/`readlink` je Segment → `realpath` → Stringfilter und
  Richtlinie auf dem Ziel, jeder fs-Aufruf mit 3 s Timeout; eine Implementierung `resolveAllowedPath`
  (`lib/paths.ts`). Kein `fs.watch` (ADR-143). Inhalte nur über `/api/file` mit `Sec-Fetch-Site`
  Pflicht `same-origin` und CSP je Typ (§5.1).
- **GUI-Start (Phase 3, ADR-144):** einzige Ausnahme von `windowsHide: true` – sichtbare Programme
  (Editor, Explorer, Standardprogramm) nur nach Nutzerklick über `spawnGui` (`lib/process.ts`):
  absolute `.exe`, Blockliste `EDITOR_BLOCKED_EXECUTABLES`, PE-Subsystem GUI geprüft, ohne Shell,
  `detached`, Env ohne `PARALLAX*`/Claude-Session-Variablen; Standardprogramm nur für
  `DEFAULT_PROGRAM_EXTENSIONS`; nur lokaler Host; das FakeBackend startet nie Programme.
- **Shell und Terminal (WP-97…99, ADR-238/239):** Nur auf diesem Rechner, nie für Sessions eines anderen
  Rechners (`REMOTE_DENIED_COMMANDS`; die Route `API_PATHS.terminalWs` steht nicht in `HOST_API_PATHS`).
  - Umgebung neutral (`guiEnvironment`, PATH ohne `node_modules\.bin`), ohne Profil-Env.
  - „Shell im Ordner öffnen“ startet ein sichtbares Fenster über den `ConsoleLauncher` (ADR-104).
  - Das eingebettete Terminal (`src/server/terminal/`) startet die Shell in einer Pseudokonsole über `node:ffi`
    (ConPTY). Es liest nie blockierend und beendet die Shells beim Archivieren, Entfernen und Server-Ende. Ein- und
    Ausgabe werden nie protokolliert.
- **XSS = Codeausführung:** kein `rehype-raw`, kein `dangerouslySetInnerHTML`; der Client sendet nur
  Absichten, nie rohe `updatedPermissions` (ADR-012).

## 10. Erweiterungspunkte

- **Multi-Host:** `hostId` lebt nur im Client (`sessionKey`, Connection-Map); Transport austauschbar
  (`createWebSocketTransport`/`createMemoryTransport`); Blobs, Profile, Settings gelten pro Host.
- **Profile:** seit Phase 2 `profiles.json` mit allen Profilen inkl. „Standard“ (ADR-102,
  `profileSchema`), Profil-Editor in den Einstellungen (WP-36), Prüfung je Profil (`profile.test`).
- **Terminal/externe Konsole:** Phase 2 übergibt an ein eigenes Konsolenfenster (ADR-104, ADR-326,
  ADR-123, Gates §5 „Phase 2“ inkl. Prüfung im Lifecycle-Lock); `runState 'external'`, Befehle außer
  `EXTERNAL_ALLOWED` antworten `SESSION_EXTERNAL`. Ein eingebettetes Terminal bleibt Erweiterung (Phase 4).
- **Observer (Phase 5):** eigene Einträge, `user_message.origin = 'other'`.
- **Rewind/Fork:** neue Unterhaltung mit `endReason 'fork'`.
- **Settings:** additiv mit Defaults; `settings.update` patcht nur genannte Felder.
- **Anhänge:** seit Phase 2 Bild-Anhänge (HTTP-Upload → `BlobRef`, Prompt referenziert `blobId`,
  ADR-103; Einzelgrenze `LIMITS.imageBytes`, Summe je Prompt `LIMITS.attachmentsTotalBytes`, ADR-125).
  Phase 3: PDF als `document`-Block, andere Dateien im Eintragsordner (`additionalDirectories`, C.11),
  Pastes als `inline_pastes` (ADR-146).
- **Wakeups und `/loop` (R0-27, erfüllt durch ADR-121):** `wakeupAt` trägt seit Phase 2 das geplante
  „Fortsetzen“ nach einem Rate-Limit (ADR-112). Geplante Turns erkennt die Engine (`sessions/runtime.ts`):
  ein Tool-Call `ScheduleWakeup`/`CronCreate` (auch streamend oder im Subagent) oder ein gesendeter
  Prompt, der mit `/loop` beginnt, markiert den laufenden Prozess als „geplant“; der Leerlauf-Schlaf
  (ADR-105) schließt ihn aus, bis der Prozess endet (konservativ: `CronDelete` hebt nichts auf). Rein
  Engine-intern, kein Contract, keine eigene Anzeige; Default `DEFAULT_IDLE_SLEEP` (an, 30 min) bleibt.
- **Profil-Args (C.12):** `parseProfileArgs` (WP-11) ist eine reine, getestete Funktion mit
  Fehlercodes `PROFILE_*` (`params.index`, `params.flag`); seit Phase 2 speisen ihre Befunde die
  Profil-Befunde (`claude/profileIssues.ts`) für Profil-Editor, Speichern und jeden Start.

## 11. Contract-Änderungen und Versionierung

| Größe | Startwert | Erhöhen, wenn … |
|---|---|---|
| `PROTOCOL_VERSION` | `1` | ein Peer mit der alten Version eine Nachricht der neuen nicht mehr korrekt versteht (Feld entfernt/umbenannt, Semantik geändert, neues Pflichtfeld, Enum-Wert in Client→Server-Richtung entfernt). Nicht bei neuen optionalen Feldern, neuen Server-Nachrichtentypen (Client ignoriert sie), neuen Befehlen. |
| `buildId` | `dev` ohne Bundle; sonst `<package.version>+<12 Zeichen des letzten Commits, der eine Build-Eingabe geändert hat>[.dirty-<Digest>]` (`resolveBuildId`, `repo.config.ts`, ADR-065; Doku/Tests zählen nicht), Override `PARALLAX_BUILD_ID`; Web-Build zusätzlich in `dist/web/build.json` (ADR-066) | jeder Build mit anderen Build-Eingaben (Client-Reload nach `git pull`) |
| `REGISTRY_SCHEMA_VERSION`, `PROFILES_SCHEMA_VERSION`, `SETTINGS_SCHEMA_VERSION`, `DECISIONS_SCHEMA_VERSION` | `1` | Migration nötig (Umbenennung, Strukturwechsel); neue Felder mit Default → kein Bump |
| Transkript-Log-Zeile `v` (`TRANSCRIPT_LOG_VERSION`) | `1` | wie oben; alte Zeilen bleiben lesbar |
| `SESSION_FILES_SCHEMA_VERSION` (Phase 3, ADR-145) | `1` (seit WP-129 `2`: Art `sent`, ADR-272) | wie oben (`entries/<id>/files.json`) |
| `fixtureVersion` | `1` (ADR-010) | Formatänderung der Fixtures |
| `SERVER_LOCK_SCHEMA_VERSION` | `1` | Strukturwechsel des Lockfiles (wird je Start neu geschrieben, keine Migration) |

**Stand Phase 3 (Contracts v3, ADR-140):** `PROTOCOL_VERSION` 3 (Phase 1: 1, Phase 2: 2; zehn neue
Fehlercodes, neun Befehle); neu `SESSION_FILES_SCHEMA_VERSION` 1. Unverändert, neue Felder mit
Default: `REGISTRY_SCHEMA_VERSION` 2, `SETTINGS_SCHEMA_VERSION` 1 (`editor`),
`DECISIONS_SCHEMA_VERSION` 1 (`plan_approved.freshContext`), `TRANSCRIPT_LOG_VERSION` 1
(`TaskInfo.outputFile`), `PROFILES_SCHEMA_VERSION` 1.

**Server→Client-Erweiterungen (R0-16):** Neue Item-Arten, System-Events, Ops, Fehlercodes oder
Anzeige-Status lassen einen **alten** Client die ganze Nachricht verwerfen (`discriminatedUnion`,
`errorCodeSchema`). In Phase 1 ist das unkritisch, weil ein neuer Build per `buildId` jeden Client neu
lädt. Spätestens mit Multi-Host (Clients und Server verschiedener Stände) gilt: solche Erweiterungen
entweder mit `PROTOCOL_VERSION`-Bump oder mit toleranten Fallbacks im Client (unbekannte Art →
generisches Item, unbekannter Code → `INTERNAL_ERROR`-Text) einführen.

**Ablauf** jeder Contract-Änderung (Contracts sind eingefroren): Anfrage im WP-Bericht unter
„SCHNITTSTELLEN/CONTRACT-ABWEICHUNGEN“ → Freigabe durch den Koordinator → Änderung + Tests + Zeile im
Contract-Changelog (`docs/progress.md`) → Bump nach obiger Tabelle.
