/**
 * Composition root of the server (WP-20a; docs/architecture.md "Komposition und Start-Reihenfolge").
 * `main.ts` loads the config and the logging, then calls `startServer()`:
 *
 *  1. Single instance per PARALLAX_HOME: a live server behind `server.lock.json` → exit 5.
 *  2. Stores (registry, settings, processes, profiles.json (ADR-102), model catalogs + account
 *     limits (ADR-114), auth secret; blobs/decisions/transcripts/slash-command caches lazily; the
 *     attachment file store, Phase 3 ADR-146) – a file of a newer Parallax
 *     (`StoreVersionTooNewError`) → exit 3, files unchanged (ADR-020).
 *  3. Backend by `config.backend`: `fake` = FakeBackend (interactive dev scenario, its real files
 *     under `<home>\fake-files`) + fake Claude integration over the persistent profile store (no
 *     `claude` process at all) + fake console (a "console turn" of the FakeBackend, ADR-104); `sdk` =
 *     SdkBackend (the SDK module is only imported here) + real Claude integration (profiles.json,
 *     resolveClaude) + visible console (`CreateProcessW`, new console). System integration (autostart,
 *     `parallax:` handler; ADR-109/110) only for the productive server (`systemIntegrationAvailable`).
 *  4. File service (Phase 3, WP-53: roots from registry + profile, index `files.json`; programs
 *     start only with `sdk` – the fake records `file.open (fake): …` in the log) → SessionManager
 *     (host commands `profile.*` + `fs.listDirectory` + `file.*`/`files.*`/`editor.detect`, ADR-101/
 *     140; stores incl. attachments) → SyncHub(source: manager) → `attachPublisher` with the index
 *     tap (`observeOps` before every `publishOps`, ADR-145) → profile changes →
 *     `manager.onProfileChanged()`, system integration changes → `publishHostState` →
 *     `manager.start()` (recovery; orphans in the background) → snapshot of the built UI in
 *     `PARALLAX_HOME/ui/<buildId>` (webSnapshot.ts, V2-03) → `createApp` (the app attaches the hub's
 *     WS route itself; `files` serves GET /api/file). Hub and transcript store validate outgoing
 *     values with `config.validation` (R3-05).
 *  5. Shutdown frame + signal handlers, then `listen` on 127.0.0.1 (EADDRINUSE → exit 4); the host
 *     state then carries the actual port (`HostState.port`).
 *  6. `server.lock.json` with the actual port and `auth.launcherToken` – only now the launcher
 *     regards the server as ready; then in the background "Profil testen" of every unchecked
 *     profile (default first; again
 *     for a new profile after every profile change) and the first
 *     `SystemIntegration.apply(settings)` (again after every settings.update).
 *
 * The exclusive home lock (R2-05) is taken by main.ts before logging and stores (`homeLock`).
 *
 * Shutdown (command `server.shutdown`, SIGINT/SIGTERM/SIGBREAK/SIGHUP): `manager.shutdown()` (close
 * all queries ≤ 15 s, taskkill after 5 s grace, flush, `backend.dispose()`) → `app.close()` (WS
 * close 4503) → wait for a running system-integration step → wait for a running "Profil testen"
 * (R4-13) → flush the session file index (Phase 3) → close the stores → end a still running access
 * check (V3-15 b) → release the lock file
 * → release the home lock → close the log → `exit(code)`.
 */
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { Logger } from 'pino';
import type { EntryId, ProfileId } from '@shared/common';
import { REMOTE_PATHS, serverOrigin } from '@shared/http';
import { WINDOWS_HOST_CAPABILITIES, effectiveCwd, type HostCapabilities, type Settings } from '@shared/model';
import { WS_CLOSE, type SessionOp } from '@shared/protocol';
import { createFakeBackend } from '../backend/fakeBackend';
import { createFakeClaudeIntegration } from '../backend/fake/integration';
import type { AgentBackend } from '../backend/types';
import { worktreePortEnv } from '../claude/env';
import { createClaudeIntegration } from '../claude/integration';
import type { ClaudeIntegration } from '../claude/ports';
import { createProfileCommands } from '../claude/profileCommands';
import { parseProfileArgs } from '../claude/profileArgs';
import { openProfileStore, type PersistentProfileStore } from '../claude/profileStore';
import { readSdkManifest } from '../claude/resolveClaude';
import {
  createServerInstance,
  systemIntegrationAvailable,
  type ServerConfig,
  type ServerInstance,
} from '../config';
import { createRecordingOpener, createSystemLauncher } from '../files/open';
import type { FileEntryLookup, FileService } from '../files/ports';
import { createFileService } from '../files/service';
import { createFsCommands } from '../host/fsCommands';
import { createLinkCommands, createRecordingLinkOpener, createSystemLinkOpener } from '../host/linkCommands';
import { createLoginService, LOGIN_HOME_DIR, type LoginService } from '../host/login';
import { createRelayToasts, type RelayToasts } from '../hosts/relayToasts';
import { createHostsService, type Hosts } from '../hosts/service';
import { createApp } from '../http/app';
import { createAuthService, type AuthService } from '../http/auth';
import { serverArgsFor } from '../launcher/args';
import { findRunningServer, type RunningServerCheck } from '../launcher/client';
import { SERVER_EXIT_CODES } from '../launcher/exitCodes';
import { writeServerLock, type ServerLockHandle } from '../launcher/lockFile';
import { readReleaseInfo, type ReleaseInfo } from '../launcher/release';
import {
  createServerShutdown,
  type ServerShutdown,
  type ShutdownStep,
  type SignalTarget,
} from '../launcher/shutdown';
import { settleWithin, toError } from '../lib/async';
import type { HomeLock } from '../lib/homeLock';
import { logger as rootLogger, type LoggingHandle } from '../lib/logger';
import { HOST_PATH_RULES } from '../lib/paths';
import { hostCapabilities } from '../lib/platform';
import { errnoCode, killProcessTree } from '../lib/process';
import { openCatalogStore } from '../sessions/catalogStore';
import { createCommandCatalogStore, type CommandCatalogStore } from '../sessions/commandCatalog';
import { createScheduleCommands } from '../schedules/handlers';
import { createScheduler, type Scheduler } from '../schedules/scheduler';
import { openScheduleStore, type ScheduleStore } from '../schedules/store';
import { createSessionManager, SHUTDOWN_SWEEP_GRACE_MS, type SessionManager } from '../sessions/manager';
import { createNativeToasts } from '../sessions/nativeToasts';
import { openProcessStore } from '../sessions/processStore';
import { createSearchCommands, type SearchCommandHandler } from '../search/commands';
import { withWorktreePort, worktreePortOf } from '../sessions/worktrees';
import { createReviewStore, type FileReviewStore } from '../store/review';
import { createAttachmentFileStore } from '../store/attachments';
import { createBlobStore } from '../store/blobs';
import { createDraftStore, type FileDraftStore } from '../store/drafts';
import { createTextQuestionStore, type FileTextQuestionStore } from '../store/textQuestions';
import { createLaterPromptStore, type FileLaterPromptStore } from '../store/laterPrompts';
import { registerContentRoutes } from '../http/content';
import type { MultiHostService } from '../multihost/ports';
import { createMultiHostService } from '../multihost/service';
import type { RemoteHubAttach } from '../remote/ports';
import { createRemoteAccessService, type RemoteAccess } from '../remote/service';
import type { KeyStore } from '../secure/ports';
import { createPlatformKeyStore, type PlatformKeyStore } from '../secure/platformKeyStore';
import { narrowPrivateDir } from '../secure/privateFiles';
import { createDecisionStore } from '../store/decisions';
import { StoreVersionTooNewError, createStoreWarnings, type StoreWarningRegistry } from '../store/jsonStore';
import { openRegistryStore } from '../store/registry';
import { openSettingsStore } from '../store/settings';
import { createTranscriptStore } from '../store/transcripts';
import { createSyncHub, type SyncHub } from '../sync/hub';
import type { UpdateService } from '../update/ports';
import { createUpdateService } from '../update/service';
import type { AttachmentFileStore, SessionPublisher } from '../sync/ports';
import { consoleFailed } from '../system/console';
import { createFakeConsoleLauncher, FAKE_CONSOLE_RUN_MS } from '../system/fakeConsole';
import { createSystemIntegration } from '../system/index';
import { createPlatformConsoleLauncher, linuxDesktopCapabilities } from '../system/platform';
import type { ConsoleLauncher, SystemIntegration } from '../system/ports';
import { createFakePtyFactory } from '../terminal/fakePty';
import { createPlatformPty } from '../terminal/platformPty';
import type { TerminalService } from '../terminal/ports';
import { createTerminalService } from '../terminal/service';
import { createRecordingShellLauncher, createShellCommands } from '../terminal/shellCommands';
import { createGitFinder } from '../terminal/shells';
import { prepareWebRoot } from './webSnapshot';

/** The server start failed before it was ready; `exitCode` from SERVER_EXIT_CODES. */
export class StartupError extends Error {
  readonly exitCode: number;

  constructor(exitCode: number, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'StartupError';
    this.exitCode = exitCode;
  }
}

/** FakeBackend timing of a real server: recorded timing (WP-13a; tests pass 0). */
export const DEFAULT_FAKE_SPEED = 1;
/** Bound of every cleanup step after a failed start (the shutdown frame has its own bounds). */
const CLEANUP_STEP_TIMEOUT_MS = 5_000;
/** The log file gets this long to flush before the process exits. */
const LOG_CLOSE_TIMEOUT_MS = 2_000;

export interface StartServerOptions {
  config: ServerConfig;
  /**
   * Built web UI (`dist/web`); null = not served (dev mode: Vite serves the UI). Served from its
   * snapshot in `PARALLAX_HOME/ui/<buildId>` (webSnapshot.ts) when it carries the server's build id.
   */
  webRoot: string | null;
  /** Closed after the shutdown steps, right before `exit` (so the last lines reach the file). */
  logging?: LoggingHandle | null;
  /** Ends the process after the shutdown (default `process.exit`). */
  exit?: (code: number) => void;
  /** Signal source of the shutdown (default `process`); null = no handlers (in-process tests). */
  signals?: SignalTarget | null;
  /** FakeBackend speed (default 1); in-process tests use 0. */
  fakeSpeed?: number;
  /** Single-instance check (default `findRunningServer` over lock file + health). */
  findRunning?: (home: string) => Promise<RunningServerCheck>;
  /**
   * Exclusive lock of PARALLAX_HOME (R2-05), taken by main.ts BEFORE logging and the stores;
   * released as the shutdown step after the lock file. null/absent = none (in-process tests).
   */
  homeLock?: HomeLock | null;
  /**
   * CR-10: called once the shutdown frame exists (step 5, before `listen`). main.ts hands it to
   * the crash handler, so an unexpected error from here on ends the server in order (stores
   * flushed, lock file removed) – also while `startServer` has not returned yet.
   */
  onShutdownFrame?: (shutdown: ServerShutdown) => void;
  /**
   * The checkout (launcher command of the autostart shortcut and the `parallax:` handler,
   * ADR-109/110); main.ts derives it from its own location. Absent → no system integration
   * (in-process tests; `HostState.systemIntegration` false).
   */
  repoRoot?: string;
  /** Test seam: replaces `createSystemIntegration(…)` (in-process tests never touch HKCU). */
  systemIntegration?: SystemIntegration;
  /** Test seam: replaces `createUpdateService(…)` (WP-87; e.g. `createFakeUpdateService`). */
  updateService?: UpdateService;
  /** Test seam: replaces the DPAPI key store of "Several computers" (WP-78a; e.g. `createMemoryKeyStore`). */
  keyStore?: KeyStore;
  logger?: Logger;
}

export interface RunningServer {
  readonly config: ServerConfig;
  readonly instance: ServerInstance;
  /** Actual port (also with `--port=0`). */
  readonly port: number;
  /** `http://127.0.0.1:<port>`. */
  readonly origin: string;
  readonly app: FastifyInstance;
  readonly auth: AuthService;
  readonly manager: SessionManager;
  readonly backend: AgentBackend;
  readonly lock: ServerLockHandle;
  readonly shutdown: ServerShutdown;
}

interface Stores {
  warnings: StoreWarningRegistry;
  registry: Awaited<ReturnType<typeof openRegistryStore>>;
  settings: Awaited<ReturnType<typeof openSettingsStore>>;
  processes: Awaited<ReturnType<typeof openProcessStore>>;
  /** profiles.json (ADR-102); the Claude integration and the `profile.*` commands use it. */
  profiles: PersistentProfileStore;
  /** model-catalogs.json + account-limits.json (ADR-114). */
  catalogs: Awaited<ReturnType<typeof openCatalogStore>>;
  /** entries/<id>/commands.json (ADR-108); `manager.shutdown()` flushes it, nothing to close. */
  commandCatalogs: CommandCatalogStore;
  auth: AuthService;
  blobs: ReturnType<typeof createBlobStore>;
  decisions: ReturnType<typeof createDecisionStore>;
  transcripts: ReturnType<typeof createTranscriptStore>;
  /**
   * Phase 3 (ADR-146, WP-53): file attachments copied to `entries/<id>/attachments` – the engine's
   * `materialize()` and the attachment folder of every start; nothing to close (no cache).
   */
  attachments: AttachmentFileStore;
  /** WP-77 (ADR-210): `entries/<id>/draft.json` – the synchronized composer draft. */
  drafts: FileDraftStore;
  /** WP-111 (ADR-254): `entries/<id>/review.json` – the review comments of a session. */
  review: FileReviewStore;
  /** WP-159 (ADR-311): `entries/<id>/text-questions.json` – the "questions in text" of a session. */
  textQuestions: FileTextQuestionStore;
  /** WP-161 (ADR-319): `entries/<id>/later-prompts.json` – the messages scheduled for later. */
  laterPrompts: FileLaterPromptStore;
  /** WP-160 (ADR-315/316): `schedules.json` – the plans and their history. */
  schedules: ScheduleStore;
  /** Closes every store (errors are logged, never thrown). */
  close(): Promise<void>;
}

/** Settles within `ms` and never rejects (cleanup must go on after a failing step). */
async function settle(work: () => unknown, ms: number, log: Logger, what: string): Promise<void> {
  const settled = await settleWithin(work, ms);
  if (settled.outcome === 'timeout') log.warn({ step: what, ms }, 'cleanup step timed out');
  if (settled.outcome === 'failed') log.warn({ err: settled.error, step: what }, 'cleanup step failed');
}

function errorText(error: unknown): string {
  return toError(error).message;
}

/**
 * Opens the stores in a fixed order; nothing is written before its file was read. A failure closes
 * the stores opened so far and rethrows (StoreVersionTooNewError unchanged).
 */
async function openStores(config: ServerConfig, instance: ServerInstance, log: Logger): Promise<Stores> {
  const home = config.home;
  const warnings = createStoreWarnings();
  const opened: { name: string; close: () => Promise<void> }[] = [];
  const closeOpened = async () => {
    for (const store of [...opened].reverse()) {
      await settle(() => store.close(), CLEANUP_STEP_TIMEOUT_MS, log, store.name);
    }
  };
  try {
    const registry = await openRegistryStore({ home, warnings });
    opened.push({ name: 'registry', close: () => registry.close() });
    const settings = await openSettingsStore({ home, warnings });
    opened.push({ name: 'settings', close: () => settings.close() });
    const processes = await openProcessStore({ home, warnings });
    opened.push({ name: 'processes', close: () => processes.close() });
    const profiles = await openProfileStore({ home, warnings });
    opened.push({ name: 'profiles', close: () => profiles.close() });
    const catalogs = await openCatalogStore({ home, warnings });
    opened.push({ name: 'catalogs', close: () => catalogs.close() });
    const commandCatalogs = createCommandCatalogStore({ home });
    const auth = await createAuthService({ home, serverInstanceId: instance.serverInstanceId, warnings });
    opened.push({ name: 'auth', close: () => auth.close() });
    const blobs = createBlobStore({ home });
    opened.push({ name: 'blobs', close: () => blobs.close() });
    const decisions = createDecisionStore({ home, warnings });
    opened.push({ name: 'decisions', close: () => decisions.close() });
    // Invalid lines are logged and counted, also in production (R1-16, R3-05); tests: throw.
    // CR2-10 (WP-151): `lastOrder` lets `readTail` stop reading from the end once the tail is certain.
    const transcripts = createTranscriptStore({
      home,
      warnings,
      validation: config.validation,
      lastOrder: (entryId, conversationId) =>
        registry.get(entryId)?.conversations.find((conversation) => conversation.id === conversationId)
          ?.lastOrder ?? null,
    });
    opened.push({ name: 'transcripts', close: () => transcripts.close() });
    const attachments = createAttachmentFileStore(home, blobs);
    const drafts = createDraftStore({ home, warnings });
    opened.push({ name: 'drafts', close: () => drafts.close() });
    const review = createReviewStore({ home, warnings });
    opened.push({ name: 'review', close: () => review.close() });
    const textQuestions = createTextQuestionStore({ home, warnings });
    opened.push({ name: 'textQuestions', close: () => textQuestions.close() });
    const laterPrompts = createLaterPromptStore({ home, warnings });
    opened.push({ name: 'laterPrompts', close: () => laterPrompts.close() });
    const schedules = await openScheduleStore({ home, warnings });
    opened.push({ name: 'schedules', close: () => schedules.close() });
    return {
      warnings,
      registry,
      settings,
      processes,
      profiles,
      catalogs,
      commandCatalogs,
      auth,
      blobs,
      decisions,
      transcripts,
      attachments,
      drafts,
      review,
      textQuestions,
      laterPrompts,
      schedules,
      close: closeOpened,
    };
  } catch (error) {
    await closeOpened();
    throw error;
  }
}

interface Engine {
  backend: AgentBackend;
  claude: ClaudeIntegration;
  /**
   * `session.openExternal` (ADR-104) and the shell window (WP-97): PowerShell on Windows, a terminal
   * emulator on a Linux desktop (WP-106); null without a desktop (server mode) – the engine then
   * answers EXTERNAL_CONSOLE_FAILED {reason: 'unavailable'} and the shell window SHELL_OPEN_FAILED.
   */
  consoleLauncher: ConsoleLauncher | null;
}

/** The shell window's launcher where the host has no console window (server mode, WP-106). */
const NO_CONSOLE_WINDOW: ConsoleLauncher = {
  open: () => Promise.resolve(consoleFailed('no desktop on this computer')),
  state: () => Promise.resolve('unknown'),
};

/**
 * `HostState.capabilities` (WP-103/106): Windows everything; Linux with the SDK backend what the
 * desktop offers (`linuxDesktopCapabilities`); the FakeBackend (dev, E2E) and other platforms keep
 * `hostCapabilities()`; server mode (`--desktop=off`) nothing.
 */
const NO_DESKTOP_CAPABILITIES: HostCapabilities = {
  desktop: false,
  externalConsole: false,
  shellWindow: false,
  editor: false,
  fileManager: false,
  autostart: false,
  protocolHandler: false,
};

export async function desktopCapabilities(
  config: Pick<ServerConfig, 'backend' | 'desktop'>,
  terminalEmulator: () => string | null,
  platform: NodeJS.Platform = process.platform,
): Promise<HostCapabilities> {
  // Server mode (WP-109): no desktop actions at all – other computers steer this one.
  if (config.desktop === 'off') return { ...NO_DESKTOP_CAPABILITIES };
  // The FakeBackend records every desktop action (nothing opens): it offers all of them on every
  // platform, so dev and E2E see the whole UI also on Linux without a desktop (WP-109).
  if (config.backend === 'fake') return { ...WINDOWS_HOST_CAPABILITIES };
  if (platform !== 'linux') return hostCapabilities(platform);
  return linuxDesktopCapabilities({ terminalEmulator: terminalEmulator() });
}

/** The session id after `--resume` in a console spec (fake console), or null. */
export function resumedSessionId(args: readonly string[]): string | null {
  const at = args.indexOf('--resume');
  return at < 0 ? null : (args[at + 1] ?? null);
}

/**
 * Folder of the FakeBackend's real files (`fake:plan`, `fake:files`, `fake:background`; WP-52) below
 * PARALLAX_HOME – never `%TEMP%\parallax-fake-files`: a fake server's files go with its home
 * (E2E temp homes, `.parallax-dev`), nothing piles up in %TEMP%. The fake never runs on the real
 * data directory (R3-02).
 */
export const FAKE_FILES_HOME_DIR = 'fake-files';

/**
 * What the file service knows about an entry (WP-53 `FileEntryLookup`): the cwd exactly as stored
 * and all conversations from the registry, the `--add-dir` folders of the entry's profile
 * (`parseProfileArgs`, like the start; a deleted profile → none).
 */
export function fileEntryLookup(
  registry: Pick<Stores['registry'], 'get'>,
  profiles: Pick<PersistentProfileStore, 'get'>,
): FileEntryLookup {
  return {
    entry(entryId) {
      const entry = registry.get(entryId);
      if (entry === undefined) return null;
      const profile = profiles.get(entry.profileId);
      const additionalDirectories =
        profile === undefined
          ? []
          : (parseProfileArgs(profile.args, profile.passRawArgs).sdkOptions.additionalDirectories ?? []);
      // WP-130 (ADR-275): in the CLI's worktree that folder is the project (`files.project`, root
      // `cwd`); the start folder stays reachable as an additional root.
      return {
        cwd: effectiveCwd(entry),
        additionalDirectories:
          entry.workDir === null ? additionalDirectories : [...additionalDirectories, entry.cwd],
        conversationIds: entry.conversations.map((conversation) => conversation.id),
      };
    },
  };
}

/** A failing ops observer is logged at most this often (it sees every delta of every session). */
const OBSERVER_LOG_INTERVAL_MS = 60_000;

/**
 * The publisher the engine gets (WP-60, ADR-145): every `publishOps(entryId, ops)` first goes to
 * `observe` (the file service's index tap), then to the hub; everything else goes to the hub
 * unchanged. A throwing observer is logged (throttled) and never blocks or breaks the hub.
 */
export function observedPublisher(
  publisher: SessionPublisher,
  observe: (entryId: EntryId, ops: readonly SessionOp[]) => void,
  log: Logger,
  now: () => number = () => Date.now(),
): SessionPublisher {
  let lastLogAt = Number.NEGATIVE_INFINITY;
  let suppressed = 0;
  return {
    publishOps(entryId, ops) {
      try {
        observe(entryId, ops);
      } catch (error) {
        if (now() - lastLogAt >= OBSERVER_LOG_INTERVAL_MS) {
          log.warn({ err: error, entryId, suppressed }, 'file index: observing ops failed');
          lastLogAt = now();
          suppressed = 0;
        } else {
          suppressed += 1;
        }
      }
      publisher.publishOps(entryId, ops);
    },
    publishSummary: (summary, urgent) => {
      publisher.publishSummary(summary, urgent);
    },
    removeSummary: (entryId) => {
      publisher.removeSummary(entryId);
    },
    publishHostState: (host) => {
      publisher.publishHostState(host);
    },
    notify: (clientId, notification) => {
      publisher.notify(clientId, notification);
    },
    notifySchedule: (clientId, notification) => {
      publisher.notifySchedule(clientId, notification);
    },
    clearNotification: (entryId) => {
      publisher.clearNotification(entryId);
    },
    presence: () => publisher.presence(),
    closeAll: (code) => {
      publisher.closeAll(code);
    },
  };
}

/** 102e: `HostState.homeDir` – the user's home folder if the host's path rules accept it, else null. */
export function safeHomeDir(home: () => string = os.homedir): string | null {
  try {
    const dir = home();
    return dir !== '' && HOST_PATH_RULES.isSafe(dir) ? dir : null;
  } catch {
    return null;
  }
}

/**
 * WP-99 (ADR-239): ends an entry's terminals when the engine archives it (a summary with `archived`)
 * or removes it (`removeSummary`); everything else passes through unchanged. `closeEntry` of an entry
 * without terminals does nothing.
 */
export function terminalClosingPublisher(
  publisher: SessionPublisher,
  terminals: Pick<TerminalService, 'closeEntry'>,
): SessionPublisher {
  return {
    publishOps: (entryId, ops) => {
      publisher.publishOps(entryId, ops);
    },
    publishSummary: (summary, urgent) => {
      if (summary.archived) terminals.closeEntry(summary.entryId, 'archived');
      publisher.publishSummary(summary, urgent);
    },
    removeSummary: (entryId) => {
      terminals.closeEntry(entryId, 'removed');
      publisher.removeSummary(entryId);
    },
    publishHostState: (host) => {
      publisher.publishHostState(host);
    },
    notify: (clientId, notification) => {
      publisher.notify(clientId, notification);
    },
    notifySchedule: (clientId, notification) => {
      publisher.notifySchedule(clientId, notification);
    },
    clearNotification: (entryId) => {
      publisher.clearNotification(entryId);
    },
    presence: () => publisher.presence(),
    closeAll: (code) => {
      publisher.closeAll(code);
    },
  };
}

/**
 * `fake`: no `claude` process at all (dev, E2E, smoke tests of the launcher path); the fake console
 * "runs" 1.5 s and leaves one console turn in the FakeBackend's history, which the engine imports
 * on the automatic return (WP-34 §2.4). `sdk`: the SDK module is loaded only here (dynamic import),
 * the Claude integration resolves the real `claude`, the console is a visible PowerShell window.
 * Both integrations read the persistent profile store (ADR-102).
 */
async function createEngine(
  config: ServerConfig,
  instance: ServerInstance,
  fakeSpeed: number,
  profiles: PersistentProfileStore,
  /** Linux: `console.terminalEmulator` of the settings at the time of the click (WP-106). */
  terminalEmulator: () => string | null,
): Promise<Engine> {
  if (config.backend === 'fake') {
    const fakeBackend = createFakeBackend({
      speed: fakeSpeed,
      filesRoot: path.join(config.home, FAKE_FILES_HOME_DIR),
    });
    return {
      backend: fakeBackend,
      // V3-11: the launch specs carry PATH & co., so the git branch shows in the fake server too.
      claude: createFakeClaudeIntegration({ store: profiles, launchEnv: process.env }),
      consoleLauncher: createFakeConsoleLauncher({
        runMs: FAKE_CONSOLE_RUN_MS,
        onRun: (spec) => {
          const sessionId = resumedSessionId(spec.args);
          if (sessionId !== null) fakeBackend.simulateConsoleTurn(sessionId, new Date());
        },
      }),
    };
  }
  const { createSdkBackend, loadAgentSdk } = await import('../backend/sdkBackend');
  await loadAgentSdk();
  return {
    backend: createSdkBackend(),
    claude: createClaudeIntegration({ appVersion: instance.serverVersion, profiles }),
    // Server mode (WP-109): no console window (EXTERNAL_CONSOLE_FAILED {reason: 'unavailable'}).
    consoleLauncher: config.desktop === 'off' ? null : createPlatformConsoleLauncher({ terminalEmulator }),
  };
}

export async function startServer(options: StartServerOptions): Promise<RunningServer> {
  const { config } = options;
  const log = (options.logger ?? rootLogger).child({ module: 'app' });
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const findRunning = options.findRunning ?? ((home: string) => findRunningServer({ home }));

  // 1. Single instance per data directory (a second writer would corrupt the stores). Since the
  //    home lock of main.ts (R2-05) this is belt and braces: it still catches a running server of a
  //    build before the home lock, which does not hold the pipe (R3-11).
  const running = await findRunning(config.home);
  if (running.kind === 'running') {
    throw new StartupError(
      SERVER_EXIT_CODES.alreadyRunning,
      `Another Parallax server already runs for ${config.home} (port ${String(running.lock.port)}, ` +
        `PID ${String(running.lock.pid)}).`,
    );
  }
  if (running.staleLock !== null) log.info({ pid: running.staleLock.pid }, 'stale lock file found');

  // 2. Stores before anything else (R1-06, ADR-020).
  const instance = createServerInstance();
  let stores: Stores;
  try {
    // WP-107/109 (WP-76 §B.14): on POSIX the data folder is the user's alone (keys, tokens, sessions) –
    // narrowed BEFORE the first store writes (security review WP-109: the cookie secret of a first start).
    await narrowPrivateDir(config.home);
    stores = await openStores(config, instance, log);
  } catch (error) {
    if (error instanceof StoreVersionTooNewError) {
      throw new StartupError(SERVER_EXIT_CODES.storeVersionTooNew, error.message, { cause: error });
    }
    throw new StartupError(
      SERVER_EXIT_CODES.failure,
      `The data in ${config.home} could not be opened: ${errorText(error)}`,
      { cause: error },
    );
  }

  // 3.–4. Engine, hub, app. From here on a failure runs the same cleanup as the shutdown.
  let engine: Engine | null = null;
  /** Phase 3 (WP-53): file commands, GET /api/file, the session file index (`files.json`). */
  let files: FileService | null = null;
  /** WP-70: login processes per profile (closed before the stores). */
  let login: LoginService | null = null;
  /** WP-87: updates in the app (closed before the stores; spares the orchestrator in the sweep). */
  let update: UpdateService | null = null;
  /** WP-87: the shutdown is a restart for an update or a rollback – windows get close 4504. */
  let restarting = false;
  /** WP-78a: remote access of a sharing computer and the role of "Several computers". */
  let remoteAccess: RemoteAccess | null = null;
  let ownKeyStore: PlatformKeyStore | null = null;
  let multiHost: MultiHostService | null = null;
  /** WP-79: the computers this one controls (list, watchers, forwarder). */
  let controlHosts: Hosts | null = null;
  /** WP-81: native toasts for the watchers' notifications (role control). */
  let relayToasts: RelayToasts | null = null;
  /** WP-78a: the stored role is activated after listen, in the background (never fatal). */
  let multiHostStart: Promise<void> = Promise.resolve();
  let manager: SessionManager | null = null;
  /** WP-99: the embedded terminal (closed with the sessions at the shutdown). */
  let terminals: TerminalService | null = null;
  /** WP-112 (ADR-255): `search.query`, `transcript.loadAround` – running searches end before the stores. */
  let search: SearchCommandHandler | null = null;
  /** WP-160 (ADR-315/316): the planner – stopped before the sessions (no start while they shut down). */
  let scheduler: Scheduler | null = null;
  let app: FastifyInstance | null = null;
  let lock: ServerLockHandle | null = null;
  let shutdown: ServerShutdown | null = null;
  let uninstallSignals: (() => void) | null = null;
  /** R4-13: the "Profil testen" queue (its claude.exe must not outlive the server either). */
  let profileChecks: Promise<void> = Promise.resolve();
  const homeLock = options.homeLock ?? null;
  /** HostState.port: the actual port once listening (also with `--port=0`), null before. */
  let listeningPort: number | null = null;
  /** "Profil testen" of unchecked profiles (set up with the engine; runs from step 6 on). */
  let checkProfiles: (() => void) | null = null;
  let profileChecksOn = false;

  // Autostart + `parallax:` handler (ADR-109/110): only the productive server; never in tests.
  const system =
    options.systemIntegration ??
    createSystemIntegration({
      available: options.repoRoot !== undefined && systemIntegrationAvailable(config),
      repoRoot: options.repoRoot ?? '',
      // WP-86: a server of an installation registers <root>\start.mjs (and the Start menu entry).
      installRoot: config.installRoot,
      home: config.home,
      logger: options.logger,
    });
  /** The last reconciliation (its PowerShell must not outlive the server either). */
  let systemApply: Promise<void> = Promise.resolve();
  const applySystem = (settings: Settings): void => {
    systemApply = system.apply(settings).catch((error: unknown) => {
      log.warn({ err: error }, 'system integration could not be applied');
    });
  };

  /**
   * The close steps after `manager.shutdown()` (order: architecture "Komposition"). No backend
   * step: `manager.shutdown()` disposes the backend (one owner, R2-06).
   */
  const steps: ShutdownStep[] = [
    // WP-78a: the listener for other computers first (remote windows get SERVER_SHUTDOWN), then the
    // peer app and the remote stores (peer, connection log) are flushed – before the stores close.
    {
      name: 'multiHost',
      run: async () => {
        await multiHostStart;
        // WP-81: stop listening first – leaving the role at shutdown must not remove the toasts.
        relayToasts?.close();
        await multiHost?.stop();
        // WP-79: forwarder windows and watchers go before the http step (idempotent).
        await controlHosts?.close();
        await remoteAccess?.close();
        // WP-107: the Secret Service worker of the key store.
        ownKeyStore?.close();
      },
    },
    { name: 'http', run: () => app?.close() },
    { name: 'system', run: () => systemApply },
    // R4-13: no new check starts during the shutdown; a running one (claude --version + auth
    // status, ≤ 20 s) is awaited – bounded – before its result could meet closed stores.
    { name: 'profileChecks', run: () => profileChecks },
    // WP-70: open login processes end (the backend closed them with the sessions), timers cleared.
    { name: 'login', run: () => login?.dispose() },
    // The session file index (`entries/<id>/files.json`, debounced) – after the engine's last ops,
    // before the stores close (ADR-145).
    { name: 'files', run: () => files?.flush() },
    // WP-112: ends running search workers (their files are read-only).
    { name: 'search', run: () => search?.close() },
    // WP-87: ends a running check, download or preparation (≤ 10 s); a started switch goes on.
    { name: 'update', run: () => update?.close(), timeoutMs: 12_000 },
    { name: 'stores', run: () => stores.close(), timeoutMs: 10_000 },
    { name: 'lock', run: () => lock?.release() },
    // After the lock file: from here on another server may open this home (R2-05). WP-122 (WP-76
    // §B.15.5): right before, nothing of this process may speak for this home to another computer any
    // more – also when the step `multiHost` failed or timed out. Synchronously, in the same tick.
    {
      name: 'homeLock',
      run: () => {
        controlHosts?.seal();
        return homeLock?.release();
      },
    },
  ];

  const cleanupAfterFailure = async (): Promise<void> => {
    uninstallSignals?.();
    if (scheduler !== null) {
      const planner = scheduler;
      await settle(() => planner.shutdown(), 12_000, log, 'schedules');
    }
    if (manager !== null) {
      const stopping = manager;
      await settle(() => stopping.shutdown(), 20_000, log, 'sessions');
    } else if (engine !== null) {
      // The manager was not created: nobody else disposes the backend.
      const backend = engine.backend;
      await settle(() => backend.dispose(), CLEANUP_STEP_TIMEOUT_MS, log, 'backend');
    }
    for (const step of steps)
      await settle(step.run, step.timeoutMs ?? CLEANUP_STEP_TIMEOUT_MS, log, step.name);
  };

  /** Cleans up and rejects; main.ts logs the error and exits with `exitCode`. */
  const fail = async (exitCode: number, message: string, cause: unknown): Promise<never> => {
    if (shutdown?.stopping === true) {
      // CR-10: a shutdown (error shutdown of the crash handler, a signal) runs the same cleanup
      // already – wait for it instead of closing everything twice.
      await shutdown.stop('error', SERVER_EXIT_CODES.failure);
    } else {
      await cleanupAfterFailure();
    }
    throw new StartupError(exitCode, message, { cause });
  };

  try {
    engine = await createEngine(
      config,
      instance,
      options.fakeSpeed ?? DEFAULT_FAKE_SPEED,
      stores.profiles,
      () => stores.settings.get().console.terminalEmulator,
    );
    const { backend, consoleLauncher } = engine;
    // WP-111 (ADR-251): every launch of an entry with a worktree port block gets PARALLAX_WORKTREE_PORT
    // (WP-117 CR5: only while the worktree exists).
    const claude = withWorktreePort(engine.claude, (entryId) => worktreePortOf(stores.registry.get(entryId)));
    const entryPortEnv = (entryId: EntryId): Record<string, string> =>
      worktreePortEnv(worktreePortOf(stores.registry.get(entryId)));
    const manifest = await readSdkManifest();
    // Delete protection and `profile.get`: entries of the profile, archived ones included (ADR-102).
    const entryCount = (profileId: ProfileId): number =>
      stores.registry.list().filter((entry) => entry.profileId === profileId).length;
    // Native Windows toasts (WP22-03/-15, A.9): off under tests/E2E (config.toasts).
    const toasts = createNativeToasts({
      enabled: config.toasts === 'native',
      language: () => stores.settings.get().language,
      log: log.child({ module: 'toasts' }),
      onUnavailable: () => {
        manager?.publishHostState();
      },
    });
    // Phase 3 (WP-53, ADR-140 … 146): roots from registry + profile, index from the published ops;
    // programs start for real only with the real backend – the FakeBackend (dev, E2E, verifier)
    // always gets the recording opener (`file.open (fake): <target> <path>` in the log, no process).
    const fileService = createFileService({
      home: config.home,
      entries: fileEntryLookup(stores.registry, stores.profiles),
      transcripts: stores.transcripts,
      settings: () => stores.settings.get(),
      launcher:
        config.backend === 'fake'
          ? createRecordingOpener({ logger: options.logger })
          : createSystemLauncher(),
      warnings: stores.warnings,
      logger: options.logger,
    });
    files = fileService;
    // WP-65: links in the default browser; the FakeBackend records them (no browser starts). WP-70:
    // the same opener shows the sign-in page of a login.
    const linkOpener =
      config.backend === 'fake'
        ? createRecordingLinkOpener({ logger: options.logger })
        : createSystemLinkOpener({ logger: options.logger });
    const loginService = createLoginService({
      claude,
      backend,
      links: linkOpener,
      cwd: path.join(config.home, LOGIN_HOME_DIR),
      onChange: () => {
        manager?.publishHostState();
      },
      onLoggedIn: (profileId) => {
        manager?.onProfileLoggedIn(profileId);
      },
      logger: options.logger,
    });
    login = loginService;
    // WP-87: reads (and deletes) the marker of the last switch; in a checkout `unsupported`.
    const updateService =
      options.updateService ??
      (await createUpdateService({
        home: config.home,
        installRoot: config.installRoot,
        repoRoot: options.repoRoot ?? '',
        release: config.installRoot === null ? null : await ownRelease(options.repoRoot, log),
        instance,
        serverArgs: serverArgsFor(config),
        settings: () => stores.settings.get(),
        requestRestart: () => {
          restarting = true;
          void shutdown?.stop('command');
        },
        logger: options.logger,
      }));
    update = updateService;
    // WP-78a/78b (ADR-205 … 208, 224): remote access of a sharing computer and the role. The hub
    // exists only after the engine; the listener starts after `listen`, so the late binding holds.
    let hubRef: SyncHub | null = null;
    const hubAttach: RemoteHubAttach = {
      handleRemoteConnection: (socket, info) => {
        if (hubRef === null) socket.terminate();
        else hubRef.handleRemoteConnection(socket, info);
      },
      remoteConnections: () => hubRef?.remoteConnections() ?? 0,
      closeRemote: (code, reason) => {
        hubRef?.closeRemote(code, reason);
      },
    };
    const loggerOption = options.logger === undefined ? {} : { logger: options.logger };
    // One key store for both sides (WP-107, WP-76 §B.14: Windows DPAPI; Linux Secret Service, then
    // systemd-creds, the 0600 file only with `--key-store=file`).
    const keyStore =
      options.keyStore ??
      (ownKeyStore = createPlatformKeyStore({ home: config.home, mode: config.keyStore, ...loggerOption }));
    const share = createRemoteAccessService({
      home: config.home,
      instance,
      hub: hubAttach,
      keyStore,
      // blob/file/attachments for the coupled computer: same routes and header policy as the local
      // app, no cookie (the socket class decides), the coupling generation before every effect.
      registerContent: (peerApp, context) =>
        registerContentRoutes(peerApp, {
          paths: REMOTE_PATHS,
          blobs: stores.blobs,
          files: fileService,
          beforeEffect: (request) => context.isCurrent(request),
          ...loggerOption,
        }),
      currentRole: () => roles.config().role,
      warnings: stores.warnings,
      // WP-123 (WP-76 §B.15.3): the emergency stop – "unpair and stop", always on misuse.
      stopWork: () => {
        void manager?.stopWork();
      },
      ...loggerOption,
    });
    remoteAccess = share;
    // WP-79: the controlling side – host list, pairing, watchers, forwarder `/api/hosts/:hostId/*`.
    const hosts = createHostsService({
      home: config.home,
      instance,
      keyStore,
      currentRole: () => roles.config().role,
      warnings: stores.warnings,
      ...loggerOption,
    });
    controlHosts = hosts;
    // WP-81: notifications of the other computers' watchers as native toasts here – with this
    // computer's filters (do not disturb, events), rate-limited, click → parallax://session/<host>/<id>.
    relayToasts = createRelayToasts({
      hosts,
      settings: () => stores.settings.get(),
      enabled: config.toasts === 'native',
      available: () => toasts.available(),
      system,
      ...loggerOption,
    });
    // `roles.start()` prepares both sides and activates the stored one; `roles.onChange` also fires
    // for changes of either side (host list, remote access).
    const roles = createMultiHostService({
      home: config.home,
      share,
      control: hosts,
      warnings: stores.warnings,
      ...loggerOption,
    });
    multiHost = roles;
    // WP-99 (ADR-239), WP-105: the embedded terminal – the pseudo console of this platform through
    // node:ffi (ConPTY on Windows, /dev/ptmx on Linux; SDK backend) or an echo shell (FakeBackend: dev,
    // E2E). One Git lookup for it and "Open shell in folder".
    const gitFinder = createGitFinder();
    const searchCommands = createSearchCommands({
      home: config.home,
      registry: stores.registry,
      transcripts: stores.transcripts,
      ...loggerOption,
    });
    search = searchCommands;
    const platformPty = config.backend === 'fake' ? { pty: createFakePtyFactory() } : createPlatformPty();
    const terminalService = createTerminalService({
      ...platformPty,
      entry: (entryId) => {
        const entry = stores.registry.get(entryId);
        return entry === undefined
          ? null
          : { cwd: entry.cwd, workDir: entry.workDir, archived: entry.archived };
      },
      settings: () => stores.settings.get().console,
      killTree: killProcessTree,
      gitFinder,
      // WP-111: the worktree port block reaches setup/teardown and every shell of the entry.
      entryEnv: entryPortEnv,
      ...loggerOption,
    });
    terminals = terminalService;
    // WP-107 (E3): terminals of the coupled computer through the relay; unpairing, a level change,
    // "Share off" … end them (`closeRemote`).
    share.attachTerminal(terminalService);
    // WP-106: what the desktop of this host offers, probed once at the start (Linux: terminal
    // emulator, xdg-open, gdbus, xdg-mime; never hangs).
    const capabilities = await desktopCapabilities(
      config,
      () => stores.settings.get().console.terminalEmulator,
    );
    // WP-160 (ADR-315/316): the planner before the manager (late binding below); zone of this host.
    const planner = createScheduler({ store: stores.schedules, ...loggerOption });
    scheduler = planner;
    const sessions = createSessionManager({
      toasts,
      // WP22-06: the FakeBackend has no real process tree (fake PIDs) – no heartbeat snapshots.
      ...(config.backend === 'fake' ? { options: { processSnapshotMs: 0 } } : {}),
      backend,
      claude,
      stores: {
        registry: stores.registry,
        transcripts: stores.transcripts,
        decisions: stores.decisions,
        blobs: stores.blobs,
        settings: stores.settings,
        warnings: stores.warnings,
        processes: stores.processes,
        catalogs: stores.catalogs,
        commandCatalogs: stores.commandCatalogs,
        // Phase 3 (ADR-146): without it file attachments are refused (UNSUPPORTED_MEDIA_TYPE).
        attachments: stores.attachments,
        // WP-77 (ADR-210): synchronized drafts; `manager.shutdown()` flushes before `stores.close()`.
        drafts: stores.drafts,
        // WP-111 (ADR-254): review comments (`review.*` through the engine's ops).
        review: stores.review,
        // WP-159 (ADR-311): "questions in text" – detection needs it (and the setting); flushed on shutdown.
        textQuestions: stores.textQuestions,
        // WP-161 (ADR-319): "send later" – restored at the start, flushed on shutdown.
        laterPrompts: stores.laterPrompts,
      },
      host: {
        serverVersion: instance.serverVersion,
        sdkVersion: manifest?.sdkVersion ?? 'unknown',
        sdkClaudeCodeVersion: manifest?.claudeCodeVersion ?? 'unknown',
        platform: process.platform,
        // WP-103/106: desktop actions of this host (Windows: all; Linux: what the desktop offers).
        capabilities,
        dataDirLabel: config.dataDirLabel,
        dev: config.dev,
        port: () => listeningPort,
        systemIntegration: system.available,
        terminalAvailable: terminalService.available,
        // 102e: `~/…` in the transcript (web); only a home folder the host's path rules accept.
        homeDir: safeHomeDir(),
        // WP-110: the commands of Ausbau 1 are routed here (stubs until WP-111/112 fill them);
        // WP-140: plan annotations of kind `replace` are known here.
        features: {
          git: true,
          search: true,
          overview: true,
          favorites: true,
          folderIcons: true,
          // WP-159 (ADR-311): "questions in text" (tracker, card, marks, send guard).
          textQuestions: true,
          // WP-160 (ADR-315/316): scheduled sessions (planner, `schedule.*`, `notify.schedule`).
          schedules: true,
          // WP-161 (ADR-319/320): one-off plans, threshold, maximum run time, "send later", `git.branches {cwd}`.
          schedulesV2: true,
          planReplace: true,
          planReview: true,
        },
        app: () => updateService.app(),
        update: () => updateService.state(),
        // WP-76/78a: role, host list (WP-79) and remote access – `remoteAccess` never leaves for a
        // remote connection (the hub redacts it).
        // WP-160: `HostState.schedules` and `timeZone`.
        schedules: () => planner.hostState(),
        multiHost: () => ({
          multiHost: roles.config(),
          remoteHosts: hosts.list(),
          pendingRemovals: hosts.pendingRemovals(),
          remoteAccess: share.state(),
        }),
      },
      // ADR-101: `profile.*` (WP-32), `fs.listDirectory` (WP-33) and the file commands `file.*`,
      // `files.*`, `editor.detect` (WP-53, ADR-140) – disjoint names.
      hostCommands: [
        createProfileCommands({
          store: stores.profiles,
          integration: claude,
          entryCount,
          now: () => new Date(),
          // WP-160: the schedule form's models (the catalog the engine stored for the profile).
          models: (profileId) => stores.catalogs.models()[profileId]?.options ?? null,
        }),
        createFsCommands(),
        fileService.commands,
        // WP-65: links in the default browser; the FakeBackend records them (no browser starts).
        createLinkCommands(linkOpener),
        // WP-70: `profile.login`, `profile.loginCode`, `profile.loginCancel`.
        loginService,
        // WP-87: `update.check|prepare|apply|rollback|dismiss`.
        updateService,
        // WP-78a: `multiHost.configure` and `remoteAccess.*` (the pairing code goes only to the
        // asking window – never logged, never in ops).
        roles.commands,
        // WP-79: `hosts.add|update|move|remove|reconnect`.
        hosts.commands,
        share.commands,
        // WP-97: `session.openShell`, `shell.detect` – the FakeBackend records (no window opens).
        createShellCommands({
          // WP-130 (ADR-275): the shell opens where the session works now (the CLI's worktree).
          entryCwd: (entryId) => {
            const entry = stores.registry.get(entryId);
            return entry === undefined ? null : effectiveCwd(entry);
          },
          settings: () => stores.settings.get(),
          gitFinder,
          launcher:
            config.backend === 'fake'
              ? createRecordingShellLauncher({ logger: options.logger })
              : (consoleLauncher ?? NO_CONSOLE_WINDOW),
        }),
        // WP-112 (ADR-255): `search.query`, `transcript.loadAround`. `git.*`, `worktree.*` and
        // `review.*` (WP-111) are handled by the engine itself (sessions/commands.ts).
        searchCommands,
        // WP-160: `schedule.*` (`profile.models` is one of the profile commands).
        createScheduleCommands(planner),
      ],
      // WP-160: the emergency stop pauses every plan (synchronously, before the new stop epoch).
      onStopWork: () => planner.onStopWork(),
      loginState: (profileId) => loginService.state(profileId),
      // Autostart and protocol handler follow every settings.update (ADR-110).
      onSettingsChanged: (_prev, next) => {
        applySystem(next);
        updateService.settingsChanged(next);
      },
      extraWarnings: () => system.warnings(),
      ...(consoleLauncher === null ? {} : { consoleLauncher }),
      // 102e: "Continue in terminal" (`session.openInTerminal`) starts claude in the embedded terminal.
      terminal: terminalService,
      systemIntegration: system,
      // The engine acks `server.shutdown` first and calls this via setImmediate (WP-13b).
      onShutdownRequested: () => {
        void shutdown?.stop('command');
      },
    });
    manager = sessions;
    planner.attachEngine(sessions);
    // Invalid outgoing values are logged, counted and dropped – also in production, where real SDK
    // data reaches the contract for the first time (R3-05); tests and E2E: throw.
    const hub = createSyncHub({ source: sessions, instance, validation: config.validation });
    hubRef = hub;
    // Before start() (WP-13 §3.5, R1-18). ADR-145: the file index sees every op batch before the hub.
    // WP-99: archiving or removing an entry ends its terminals.
    sessions.attachPublisher(
      terminalClosingPublisher(
        observedPublisher(
          hub,
          (entryId, ops) => {
            fileService.observeOps(entryId, ops);
          },
          log,
        ),
        terminalService,
      ),
    );
    stores.warnings.onChange(() => {
      sessions.publishHostState();
    });
    // "Profil testen" of every profile nobody checked yet (status `checking`, `checkedAt` null): at
    // the start the default first, then after every profile change – a new profile would show
    // "checking" for ever otherwise (WP-40). One check at a time; none during the shutdown.
    // R4-06: a save that changes executable, env or config dir resets the status (`checkedAt` null)
    // – the same path checks it again.
    const checking = new Set<ProfileId>();
    checkProfiles = () => {
      if (!profileChecksOn || shutdown?.stopping === true) return;
      const defaultId = claude.profiles.getDefault().id;
      const pending = claude.profiles
        .summaries()
        .filter((profile) => profile.claude.checkedAt === null && !checking.has(profile.id))
        .sort((a, b) => Number(b.id === defaultId) - Number(a.id === defaultId));
      for (const { id } of pending) {
        checking.add(id);
        profileChecks = profileChecks
          .then(async () => {
            if (shutdown?.stopping === true) return;
            await claude.checkProfile(id);
            sessions.publishHostState();
          })
          .catch((error: unknown) => {
            log.warn({ err: error, profileId: id }, 'profile check failed');
          })
          .finally(() => {
            checking.delete(id);
          });
      }
    };
    // ADR-102: a saved/deleted/re-checked profile drops the caches of a changed profile and
    // publishes the host state (WP-34 §2.4; the store reports no id – the engine compares).
    stores.profiles.onChange(() => {
      sessions.onProfileChanged();
      checkProfiles?.();
    });
    system.onChange(() => {
      sessions.publishHostState();
    });
    updateService.onChange(() => {
      sessions.publishHostState();
    });
    // WP-78a: role or side state changed (listener, peer connected, rejected attempt, window).
    roles.onChange(() => {
      sessions.publishHostState();
    });
    await sessions.start();
    // WP-160: after the sessions are restored – resolves write-ahead records, first pass, tick.
    await planner.start();

    let webRoot = options.webRoot;
    if (webRoot !== null && !existsSync(webRoot)) {
      log.warn({ webRoot }, 'web UI not found - run "pnpm build" (API only)');
    } else if (webRoot !== null) {
      // A later build of dist/ must not change what this server serves (V2-03, ADR-066).
      webRoot = await prepareWebRoot({ source: webRoot, home: config.home, buildId: instance.buildId, log });
    }
    app = await createApp({
      config,
      instance,
      auth: stores.auth,
      blobs: stores.blobs,
      hub,
      // GET/HEAD /api/file (ADR-142; guard class `file`: Sec-Fetch-Site same-origin required).
      files: fileService,
      // WP-87: upload, "What's new", notices; windows get 4504 when the shutdown is a restart.
      update: updateService,
      // WP-79: forwarder routes `/api/hosts/:hostId/{ws,blob,file,attachments}` (same cookie/origin
      // guards as every route; windows of it close with AUTH_REVOKED on a new launcher code).
      hosts,
      // WP-99: GET /api/terminal/ws (guard class `ws`); WP-107: a coupled computer reaches it only
      // through the relay (REMOTE_PATHS.terminalWs of the remote-access listener).
      terminal: terminalService,
      // WP-107: `parallax remote …` (launcher token, guard class `launcher`), as the local user.
      launcherRemote: sessions,
      // WP-146: `parallax setup <file>` – the same way, on this data folder.
      launcherSetup: { target: sessions, home: config.home },
      closeCode: () => (restarting ? WS_CLOSE.SERVER_RESTARTING : WS_CLOSE.SERVER_SHUTDOWN),
      webRoot,
    });
  } catch (error) {
    return fail(
      SERVER_EXIT_CODES.failure,
      `The Parallax server could not be set up: ${errorText(error)}`,
      error,
    );
  }

  // 5. Shutdown frame before listen: a signal or `server.shutdown` always finds it.
  const logging = options.logging ?? null;
  const sessions = manager;
  const planner = scheduler;
  const terminalService = terminals;
  shutdown = createServerShutdown({
    // WP-99: the terminals end with the sessions (also on the restart for an update).
    stopSessions: async () => {
      // WP-160: no plan starts while the sessions shut down (waits ≤ 10 s for a running start).
      await planner.shutdown();
      await Promise.all([sessions.shutdown(), terminalService.closeAll()]);
    },
    // CR-02 (ADR-090): the sweep of the server's child trees only after the engine's C.8 window.
    graceMs: SHUTDOWN_SWEEP_GRACE_MS,
    // WP-87: the orchestrator of an update (a child of this server) survives the sweep.
    sparePids: () => {
      const pid = update.orchestratorPid();
      return pid === null ? [] : [pid];
    },
    steps,
    exit: (code) => {
      if (logging === null) {
        exit(code);
        return;
      }
      void settle(() => logging.close(), LOG_CLOSE_TIMEOUT_MS, log, 'logging').finally(() => {
        exit(code);
      });
    },
    logger: log,
  });
  if (options.signals !== null) uninstallSignals = shutdown.installSignalHandlers(options.signals);
  options.onShutdownFrame?.(shutdown);

  const listening = app;
  try {
    await listening.listen({ host: config.host, port: config.port });
  } catch (error) {
    const code = errnoCode(error);
    if (code === 'EADDRINUSE') {
      // The launcher also looks for "EADDRINUSE" in the output (race after its port probe).
      return fail(
        SERVER_EXIT_CODES.portInUse,
        `Port ${String(config.port)} on ${config.host} is already in use (EADDRINUSE).`,
        error,
      );
    }
    return fail(
      SERVER_EXIT_CODES.failure,
      `The Parallax server could not listen on ${config.host}:${String(config.port)} (${code ?? errorText(error)}).`,
      error,
    );
  }
  const address = listening.server.address();
  if (address === null || typeof address !== 'object') {
    return fail(SERVER_EXIT_CODES.failure, 'The Parallax server has no TCP address after listen.', address);
  }
  const port = address.port;
  // HostState.port = the actual port (the settings' port only applies after a restart, ADR-111).
  listeningPort = port;
  sessions.publishHostState();

  // 6. Lock file: from now on the launcher regards the server as ready.
  try {
    lock = await writeServerLock({
      home: config.home,
      port,
      instance,
      launcherToken: stores.auth.launcherToken,
    });
  } catch (error) {
    return fail(
      SERVER_EXIT_CODES.failure,
      `The lock file in ${config.home} could not be written: ${errorText(error)}`,
      error,
    );
  }
  // A shutdown that started while the lock file was being written skipped its lock step.
  if (shutdown.stopping) await lock.release();

  // Autostart and protocol handler reconciled with the stored settings in the background (ADR-110;
  // `available: false` – tests, dev, fake, another data directory – does nothing).
  applySystem(stores.settings.get());

  // "Profil testen" of every unchecked profile in the background, the default first (real claude
  // only with --backend=sdk); from now on also after every profile change.
  profileChecksOn = true;
  checkProfiles();

  // WP-87: automatic update checks (first after 60 s; only in an installation with updates.check).
  update.start();

  // WP-78a: the stored role (sharing: checks, then the listener) in the background – never fatal;
  // the side shows its error itself (`remoteAccess.error`, retried with `remoteAccess.check`).
  multiHostStart = multiHost.start().catch((error: unknown) => {
    log.warn({ err: error }, 'the role of several computers could not be activated');
  });

  const origin = serverOrigin(port);
  log.info(
    {
      url: origin,
      port,
      pid: process.pid,
      backend: config.backend,
      dev: config.dev,
      validation: config.validation,
      toasts: config.toasts,
      systemIntegration: system.available,
      home: config.home,
      buildId: instance.buildId,
      serverInstanceId: instance.serverInstanceId,
    },
    'server listening',
  );

  return {
    config,
    instance,
    port,
    origin,
    app: listening,
    auth: stores.auth,
    manager: sessions,
    backend: engine.backend,
    lock,
    shutdown,
  };
}

/**
 * WP-87: release.json of the running version (the launcher verified it before the start). An
 * unreadable one leaves updates off (`unsupported`) instead of failing the start.
 */
async function ownRelease(repoRoot: string | undefined, log: Logger): Promise<ReleaseInfo | null> {
  if (repoRoot === undefined) return null;
  try {
    return await readReleaseInfo(repoRoot);
  } catch (error) {
    log.warn({ err: error }, 'release.json of this version could not be read - updates are off');
    return null;
  }
}
