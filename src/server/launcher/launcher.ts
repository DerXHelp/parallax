/**
 * The launcher flow (Plan "Server-Betrieb", C.2, C.8, C.9; architecture §5.1 (h)/(i), ADR-015):
 *
 * 0. One launcher per data directory at a time (R3-04, ADR-062): a double click waits for the
 *    first launcher (named-pipe lock per home) and then finds its server.
 * 1. Single instance: lock file → `GET /api/health` with the instance UUID (never the PID).
 *    Running → one-time code via `POST /api/launcher/code` → only another Chrome window – unless that
 *    server runs another backend than requested (R3-02: clear error instead of a silent window).
 * 2. Otherwise: build `dist` if missing/stale (build id; one build per checkout at a time), check
 *    the port, start the server hidden and detached, wait until its lock file (same PID) and health
 *    answer, then code + window. Exit 5/port taken by a server of this home → wait for it.
 *
 * Phase 2: `entryId` (`--open`, ADR-109) adds `&session=<entryId>` to the window URL (WP-81: with
 * the `hostId` of another computer `&session=<hostId>:<entryId>`, `appUrlWithCode`) – for a new and
 * for an already running server alike; WP-161: `schedules` (a plan link) adds
 * `&schedules=<hostId>[:<scheduleId>]` the same way (the window opens the dialog "Plans");
 * `openWindow: false` (`--autostart` with `settings.autostart.openWindow` off, ADR-110) stops after
 * step 2 – the server runs, no code is requested and no window opens.
 *
 * Every side effect is a dependency (`LauncherDeps`), so all paths are unit-tested; the real ones
 * come from `createNodeLauncherDeps`. Messages are English (console output like `pnpm preflight`).
 */
import type { EntryId, HostId } from '@shared/common';
import {
  appUrlWithCode,
  serverOrigin,
  type BackendKind,
  type HealthResponse,
  type LauncherToken,
  type SchedulesTarget,
  type ServerLockFile,
} from '@shared/http';
import { sleep } from '../lib/async';
import { acquireDirectoryLock, type DirectoryLockKind } from '../lib/homeLock';
import {
  BUILD_LOCK_WAIT_MS,
  acquireBuildLock,
  checkBuild,
  pollLock,
  resolveCheckoutBuildId,
  runBuild,
  type BuildResult,
  type BuildState,
  type LockAttempt,
} from './build';
import {
  checkHealth,
  findRunningServer,
  requestLauncherCode,
  type HealthCheck,
  type LauncherCodeResult,
  type RunningServerCheck,
} from './client';
import {
  chromeAppArgs,
  grantChromeNotifications,
  locateChrome,
  openChromeWindow,
  type NotificationGrant,
  type SpawnFn,
} from './chromeWindow';
import { SERVER_EXIT_CODES } from './exitCodes';
import { readServerLock, serverLockPath, type LockReadResult } from './lockFile';
import { backupBeforeStart } from './backupStep';
import { PACKAGE_NODE_FLAGS, type ReleaseInfo } from './release';
import {
  logsDir,
  probePort,
  readServerOutput,
  serverOutLogPath,
  startServerProcess,
  type PortProbe,
  type ServerExit,
  type StartedServer,
} from './serverProcess';

export type LauncherErrorReason =
  | 'build_failed'
  | 'port_in_use'
  | 'port_denied'
  | 'store_too_new'
  | 'server_start_failed'
  | 'server_exited'
  | 'server_timeout'
  | 'launcher_code_failed'
  | 'chrome_not_found'
  | 'chrome_failed'
  | 'backend_mismatch'
  | 'launch_busy'
  | 'build_busy'
  | 'package_damaged';

/** A failure with a ready-to-print English message; `exitCode` for the launcher process. */
export class LauncherError extends Error {
  readonly reason: LauncherErrorReason;
  readonly exitCode: number;

  constructor(reason: LauncherErrorReason, message: string) {
    super(message);
    this.name = 'LauncherError';
    this.reason = reason;
    this.exitCode = reason === 'store_too_new' ? SERVER_EXIT_CODES.storeVersionTooNew : 1;
  }
}

/** One try of a cross-process lock (lib/homeLock; defined with the build lock in build.ts). */
export type { LockAttempt };

export interface LauncherDeps {
  /** R3-04: one launcher per data directory at a time. */
  acquireLaunchLock(home: string): Promise<LockAttempt>;
  /** R3-04: one build per checkout at a time (launchers of other data directories). */
  acquireBuildLock(): Promise<LockAttempt>;
  findRunningServer(home: string): Promise<RunningServerCheck>;
  checkHealth(port: number): Promise<HealthCheck>;
  readLock(home: string): Promise<LockReadResult>;
  requestCode(port: number, token: LauncherToken): Promise<LauncherCodeResult>;
  /**
   * WP-85: a release package (`release.json` next to `dist/`): never builds, an outdated `dist/` is
   * a damaged installation. Default false (checkout).
   */
  packaged?: boolean;
  /** Build id the current checkout (package: `release.json`) would get (null = unknown). */
  expectedBuildId(): Promise<string | null>;
  checkBuild(expected: string | null): Promise<BuildState>;
  runBuild(): Promise<BuildResult>;
  probePort(port: number): Promise<PortProbe>;
  /**
   * WP-86 (docs/wp/WP-83.md §8.4): before a new server starts on `home` – saves the stores when the
   * build id differs from the last start (`last-version.json`). Never throws. Absent = no backup.
   */
  backupBeforeStart?(home: string, buildId: string | null): Promise<BackupStep>;
  startServer(args: readonly string[]): Promise<StartedServer>;
  /** server.out.log since `offset` (the started server's own output). */
  readServerOutput(offset: number): Promise<string>;
  /** Absolute Chrome (Windows `findChrome`, Linux Chrome or Chromium – lib/chrome.ts) or null. */
  locateChrome(): Promise<string | null>;
  openChrome(chromePath: string, args: readonly string[]): Promise<{ pid: number | null }>;
  /**
   * WP22-03: Web Notifications allowed for `origin` in the own Chrome profile (never throws);
   * `chrome` picks the profile (WP-106: Snap Chromium keeps it in its own folder).
   */
  allowNotifications(home: string, origin: string, chrome: string): Promise<NotificationGrant>;
  sleep(ms: number): Promise<void>;
  now(): number;
  /** One line of console output. */
  out(line: string): void;
}

/**
 * Outcome of `LauncherDeps.backupBeforeStart`. `note`: an interrupted restore was ended first
 * (restoreJournal.ts); `blocked`: it could not be, the data may be a mix of two versions.
 */
export type BackupStep = (
  | { kind: 'unchanged' }
  | { kind: 'saved'; dir: string; from: string | null; to: string }
  | { kind: 'failed'; reason: string }
  | { kind: 'blocked'; reason: string }
) & { note?: string };

export interface LauncherOptions {
  /** Absolute PARALLAX_HOME (loadConfig). */
  home: string;
  /** Configured port; 0 = any free port (tests). */
  port: number;
  /** Arguments for `dist/server.js` (`--home=… --port=… --backend=…`). */
  serverArgs: readonly string[];
  /** Check `dist` and build if needed (false: `--no-build`). */
  build: boolean;
  /** Print the URL with the one-time code instead of opening Chrome (`--print-url`). */
  printUrl: boolean;
  /**
   * Requested backend (R3-02): a running server with another one is an error, not a window.
   * Absent = not checked.
   */
  backend?: BackendKind;
  /** `--port`/`PARALLAX_PORT` was given (V2-13: the "other port" hint only then; default true). */
  portExplicit?: boolean;
  /** Maximum wait for the started server (default 30 s). */
  readyTimeoutMs?: number;
  /** Maximum wait for another launcher / build of the same folder (default 25 min). */
  lockWaitMs?: number;
  /** Poll interval while waiting (default 150 ms). */
  pollMs?: number;
  /** Phase 2 (`--open`, ADR-109): the window selects this session (`#session=<entryId>`). */
  entryId?: EntryId | null;
  /**
   * WP-81 (ADR-211): the computer of `entryId` (`--open parallax://session/<hostId>/<id>`); the window
   * selects `#session=<hostId>:<entryId>`. null/absent/`local` = this computer.
   */
  hostId?: HostId | null;
  /**
   * WP-161 (`--open parallax://schedules…`): the window opens the dialog "Plans" of that computer, with
   * one plan's history (`#schedules=<hostId>[:<scheduleId>]`). Ignored when `entryId` is set.
   */
  schedules?: SchedulesTarget | null;
  /** WP-85 `--install-root`: working directory of server and Chrome (null/absent = repo root / inherited). */
  installRoot?: string | null;
  /**
   * Phase 2 (`--autostart`, ADR-110): false = only make sure the server runs – no code, no window
   * (`settings.autostart.openWindow` off). Default true.
   */
  openWindow?: boolean;
}

export interface LauncherResult {
  /** `existing`: another window of the running server; `started`: a new server. */
  mode: 'existing' | 'started';
  port: number;
  /** Server PID (from the lock file). */
  pid: number;
  /** Only with `printUrl`. */
  url: string | null;
  /** PID of the started chrome.exe (null with `printUrl` or without a window). */
  chromePid: number | null;
  /** False when `openWindow: false` skipped code and window (autostart). */
  window: boolean;
}

export const DEFAULT_READY_TIMEOUT_MS = 30_000;
export const DEFAULT_POLL_MS = 150;
/** Another launcher may build first: both build steps at their limit plus the server start. */
export const DEFAULT_LOCK_WAIT_MS = BUILD_LOCK_WAIT_MS;

const CHANGE_PORT_HINT = 'Choose another port with --port=<n> or the environment variable PARALLAX_PORT.';

function lastLine(output: string): string | null {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const line = lines.at(-1);
  if (line === undefined) return null;
  return line.length > 400 ? `${line.slice(0, 400)}...` : line;
}

/** A server that answers for this home (lock file + health of the same instance). */
interface RunningServer {
  lock: ServerLockFile;
  health: HealthResponse;
}

export async function runLauncher(options: LauncherOptions, deps: LauncherDeps): Promise<LauncherResult> {
  const lock = await waitForLock(
    () => deps.acquireLaunchLock(options.home),
    'launch_busy',
    `Parallax is being started for ${options.home} by another launcher - waiting for it...`,
    `Another Parallax launcher for ${options.home} did not finish in time. Close its console window ` +
      '(or end it in the Task Manager) and start Parallax again.',
    options,
    deps,
  );
  try {
    return await launchLocked(options, deps);
  } finally {
    await lock.release();
  }
}

/**
 * Steps 1–2 of the file comment WITHOUT the launch lock: the caller holds it – `runLauncher`, or
 * the orchestrator of a version switch (WP-87 E2, applyUpdate.ts), which keeps the lock from the
 * hand-over until a version runs. A new launcher would wait for that lock instead.
 */
export async function launchLocked(options: LauncherOptions, deps: LauncherDeps): Promise<LauncherResult> {
  const found = await deps.findRunningServer(options.home);
  if (found.kind === 'running') return openExisting(found, options, deps);
  if (found.staleLock !== null)
    deps.out('Found a stale lock file of an earlier server - starting a new one.');

  const builtId = options.build ? await ensureBuild(options, deps) : undefined;
  if (options.port !== 0) {
    const winner = await assertPortAvailable(options.port, found, options.home, deps);
    if (winner !== null) return openExisting(winner, options, deps);
  }

  const backup: BackupStep =
    deps.backupBeforeStart === undefined
      ? { kind: 'unchanged' }
      : await deps.backupBeforeStart(options.home, builtId ?? (await deps.expectedBuildId()));
  if (backup.note !== undefined) deps.out(`Note: ${backup.note}`);
  if (backup.kind === 'blocked') {
    throw new LauncherError(
      'server_start_failed',
      `An interrupted restore of the data in ${options.home} could not be ended (${backup.reason}). ` +
        'Parallax does not start on it - close programs that use the folder and start Parallax again.',
    );
  }
  if (backup.kind === 'saved') {
    deps.out(`New Parallax version (build ${backup.to}) - saved a backup of the data in ${backup.dir}.`);
  } else if (backup.kind === 'failed') {
    deps.out(`Note: the backup before the version change failed (${backup.reason}); starting anyway.`);
  }

  deps.out('Starting the Parallax server in the background...');
  let server: StartedServer;
  try {
    server = await deps.startServer(options.serverArgs);
  } catch (error) {
    throw new LauncherError(
      'server_start_failed',
      `The Parallax server could not be started: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const ready = await waitForServer(server, options, deps);
  if (ready.mode === 'existing') return openExisting(ready.running, options, deps);
  return openWindow(ready.lock, 'started', options, deps);
}

/**
 * Takes a cross-process lock; if another holder has it, prints `waiting` once and polls until it is
 * free (the other launcher/build finished) or `lockWaitMs` passed.
 */
async function waitForLock(
  acquire: () => Promise<LockAttempt>,
  reason: Extract<LauncherErrorReason, 'launch_busy' | 'build_busy'>,
  waiting: string,
  timeout: string,
  options: LauncherOptions,
  deps: LauncherDeps,
): Promise<{ release: () => Promise<void>; waited: boolean }> {
  const lock = await pollLock(acquire, {
    waitMs: options.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS,
    pollMs: options.pollMs ?? DEFAULT_POLL_MS,
    sleep: (ms) => deps.sleep(ms),
    now: () => deps.now(),
    onWaiting: () => {
      deps.out(waiting);
    },
  });
  if (lock === null) throw new LauncherError(reason, timeout);
  return lock;
}

const BACKEND_LABELS: Readonly<Record<BackendKind, string>> = {
  sdk: 'real claude backend (--backend=sdk)',
  fake: 'FakeBackend (--backend=fake)',
};

/** R3-02: never silently open a window of a server with another backend than requested. */
function assertBackend(running: RunningServer, options: LauncherOptions): void {
  const actual = running.health.backend;
  const requested = options.backend;
  // Servers before R3 do not report their backend: not checked.
  if (requested === undefined || actual === undefined || actual === requested) return;
  throw new LauncherError(
    'backend_mismatch',
    `Parallax already runs for ${options.home} with the ${BACKEND_LABELS[actual]} on port ` +
      `${String(running.lock.port)} (PID ${String(running.lock.pid)}), but the ${BACKEND_LABELS[requested]} ` +
      `was requested. Stop that server first - "parallax --backend=${actual}" opens a window of it, then ` +
      'choose "Stop server" in the menu - and start Parallax again.',
  );
}

async function openExisting(
  running: RunningServer,
  options: LauncherOptions,
  deps: LauncherDeps,
): Promise<LauncherResult> {
  assertBackend(running, options);
  // The build id of the checkout takes about a second (git) – do not delay the window for it.
  const [, result] = await Promise.all([
    hintsForRunningServer(running.lock, running.health.buildId, options, deps),
    openWindow(running.lock, 'existing', options, deps),
  ]);
  return result;
}

async function hintsForRunningServer(
  lock: ServerLockFile,
  runningBuildId: string,
  options: LauncherOptions,
  deps: LauncherDeps,
): Promise<void> {
  // V2-13: only when a port was asked for – the default port is no request.
  if (options.portExplicit !== false && options.port !== 0 && options.port !== lock.port) {
    deps.out(
      `Parallax already runs on port ${String(lock.port)}; port ${String(options.port)} takes effect after ` +
        '"Stop server" in the Parallax menu and a new start.',
    );
  }
  if (!options.build) return;
  const expected = await deps.expectedBuildId();
  if (expected !== null && expected !== runningBuildId) {
    deps.out(
      `The running server is an older build (${runningBuildId}, ${deps.packaged === true ? 'installed' : 'checkout'}: ` +
        `${expected}). To update, choose ` +
        '"Stop server" in the Parallax menu and start Parallax again.',
    );
  }
}

/** Builds if needed; resolves with the expected build id (git or release.json; null = unknown). */
async function ensureBuild(options: LauncherOptions, deps: LauncherDeps): Promise<string | null> {
  let expected = await deps.expectedBuildId();
  let state = await deps.checkBuild(expected);
  if (state.upToDate) return expected;
  if (deps.packaged === true) {
    throw new LauncherError(
      'package_damaged',
      `This Parallax installation is incomplete (dist/ does not match release.json: ${state.reason}). ` +
        'Install Parallax again.',
    );
  }
  // R3-04: a launcher of another data directory may be building the same checkout right now.
  const lock = await waitForLock(
    () => deps.acquireBuildLock(),
    'build_busy',
    'Another build of this Parallax folder is running - waiting for it...',
    'Another build of this Parallax folder did not finish in time. Wait for it or end it, then start ' +
      'Parallax again.',
    options,
    deps,
  );
  try {
    if (lock.waited) {
      expected = await deps.expectedBuildId();
      state = await deps.checkBuild(expected);
      if (state.upToDate) return expected;
    }
    deps.out(
      state.reason === 'missing'
        ? 'Building Parallax (first start - this can take a minute)...'
        : 'Building Parallax (the checkout changed since the last build)...',
    );
    const result = await deps.runBuild();
    if (result.ok) return expected;
    const output = result.output.split(/\r?\n/).slice(-30).join('\n');
    throw new LauncherError(
      'build_failed',
      `The build failed (${result.step}). Run "pnpm build" in the Parallax folder for details.\n${output}`,
    );
  } finally {
    await lock.release();
  }
}

/** Null = the port is free; a running server of THIS home on it = use it (R3-04); else an error. */
async function assertPortAvailable(
  port: number,
  found: RunningServerCheck,
  home: string,
  deps: LauncherDeps,
): Promise<RunningServer | null> {
  const probe = await deps.probePort(port);
  if (probe === 'free') return null;
  if (probe === 'denied') {
    throw new LauncherError(
      'port_denied',
      `Port ${String(port)} cannot be used (access denied - Windows may reserve it; see ` +
        `"netsh interface ipv4 show excludedportrange protocol=tcp"). ${CHANGE_PORT_HINT}`,
    );
  }
  // The server of this home may have come up since the first check (another start, R3-04).
  const again = await deps.findRunningServer(home);
  if (again.kind === 'running') return again;
  throw new LauncherError('port_in_use', await portInUseMessage(port, found, deps));
}

async function portInUseMessage(
  port: number,
  found: RunningServerCheck,
  deps: LauncherDeps,
): Promise<string> {
  const health = await deps.checkHealth(port);
  if (health.kind === 'ok') {
    return (
      `Port ${String(port)} is used by another Parallax server (started ${health.health.startedAt}) that ` +
      'does not belong to this data directory. If it is yours, stop it in its window ("Stop server"); ' +
      CHANGE_PORT_HINT
    );
  }
  const stale = found.kind === 'none' ? found.staleLock : null;
  if (stale !== null && stale.port === port) {
    return (
      `Port ${String(port)} is in use, but the Parallax server there does not answer. A hanging earlier ` +
      `server (PID ${String(stale.pid)} from the lock file) may hold it - if that PID is still a node.exe, ` +
      `end it with "taskkill /PID ${String(stale.pid)} /T /F". Otherwise: ${CHANGE_PORT_HINT}`
    );
  }
  return `Port ${String(port)} is already in use by another program. ${CHANGE_PORT_HINT}`;
}

type ServerReady = { mode: 'started'; lock: ServerLockFile } | { mode: 'existing'; running: RunningServer };

async function waitForServer(
  server: StartedServer,
  options: LauncherOptions,
  deps: LauncherDeps,
): Promise<ServerReady> {
  const state: { exit: ServerExit | null } = { exit: null };
  void server.exited.then((exit) => {
    state.exit = exit;
  });
  const deadline = deps.now() + (options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS);
  for (;;) {
    if (state.exit !== null) return handleExit(state.exit, server, deadline, options, deps);
    const read = await deps.readLock(options.home);
    if (read.kind === 'ok' && read.lock.pid === server.pid) {
      const health = await deps.checkHealth(read.lock.port);
      if (health.kind === 'ok' && health.health.serverInstanceId === read.lock.serverInstanceId) {
        return { mode: 'started', lock: read.lock };
      }
    }
    if (deps.now() >= deadline) {
      throw new LauncherError(
        'server_timeout',
        `The Parallax server (PID ${String(server.pid)}) did not become ready within ` +
          `${String(Math.round((options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS) / 1000))} s. ` +
          `It may still be starting - see ${serverOutLogPath(options.home)} and ` +
          `${logsDir(options.home)}\\parallax.*.log, then start Parallax again.`,
      );
    }
    await deps.sleep(options.pollMs ?? DEFAULT_POLL_MS);
  }
}

/** Polls the single-instance check until a server of this home answers or `deadline` passed. */
async function waitForWinner(
  options: LauncherOptions,
  deps: LauncherDeps,
  deadline: number,
): Promise<RunningServer | null> {
  for (;;) {
    const winner = await deps.findRunningServer(options.home);
    if (winner.kind === 'running') return winner;
    if (deps.now() >= deadline) return null;
    await deps.sleep(options.pollMs ?? DEFAULT_POLL_MS);
  }
}

/**
 * The started server ended. Port taken (4/EADDRINUSE) or "already running" (5) can mean that
 * another start for this home won the race (double click, a manual `node dist/server.js`): that
 * server may still be starting (stores, recovery, listen) – it is polled until the ready deadline
 * and then used ("existing", R3-04).
 */
async function handleExit(
  exit: ServerExit,
  server: StartedServer,
  deadline: number,
  options: LauncherOptions,
  deps: LauncherDeps,
): Promise<ServerReady> {
  let output = await deps.readServerOutput(server.outLogOffset);
  if (output === '') {
    // The file may still be held (scanner) or not yet visible right after the exit: once more.
    await deps.sleep(250);
    output = await deps.readServerOutput(server.outLogOffset);
  }
  const last = lastLine(output);
  const detail = last === null ? '' : `\nServer output: ${last}`;
  if (exit.code === SERVER_EXIT_CODES.storeVersionTooNew) {
    throw new LauncherError(
      'store_too_new',
      `The data in ${options.home} was written by a newer Parallax version. ` +
        (deps.packaged === true
          ? 'Update Parallax (or restore a backup) and start it again'
          : 'Update Parallax (git pull, pnpm install) and start it again') +
        ` - the files were left unchanged.${detail}`,
    );
  }
  const portInUse = exit.code === SERVER_EXIT_CODES.portInUse || /\bEADDRINUSE\b/.test(output);
  if (portInUse || exit.code === SERVER_EXIT_CODES.alreadyRunning) {
    const winner = await waitForWinner(options, deps, deadline);
    if (winner !== null) return { mode: 'existing', running: winner };
  }
  if (portInUse) {
    throw new LauncherError(
      'port_in_use',
      `The Parallax server could not listen on port ${String(options.port)}: the port is already in use. ` +
        CHANGE_PORT_HINT,
    );
  }
  if (exit.code === SERVER_EXIT_CODES.alreadyRunning) {
    throw new LauncherError(
      'server_exited',
      `Another Parallax server for ${options.home} is starting or stopping right now - start Parallax again ` +
        `in a moment.${detail}`,
    );
  }
  const how = exit.code === null ? `signal ${exit.signal ?? 'unknown'}` : `exit code ${String(exit.code)}`;
  throw new LauncherError(
    'server_exited',
    `The Parallax server stopped right after the start (${how}). Details: ${serverOutLogPath(options.home)} ` +
      `and ${logsDir(options.home)}\\parallax.*.log.${detail}`,
  );
}

/**
 * Waits before the 2nd/3rd/4th code request (R2-14): right after its start the server is busy
 * (recovery, orphan check, Chrome) and a single 2-s request may time out. Never for `token_invalid`.
 */
export const CODE_RETRY_DELAYS_MS: readonly number[] = [250, 750, 1_500];

async function requestCodeWithRetry(lock: ServerLockFile, deps: LauncherDeps): Promise<LauncherCodeResult> {
  let code = await deps.requestCode(lock.port, lock.launcherToken);
  for (const delay of CODE_RETRY_DELAYS_MS) {
    if (code.kind !== 'failed') return code;
    await deps.sleep(delay);
    code = await deps.requestCode(lock.port, lock.launcherToken);
  }
  return code;
}

/** What the window selects (`appUrlWithCode` options): a session (`--open`), else the plans (WP-161). */
function windowTarget(options: LauncherOptions): Parameters<typeof appUrlWithCode>[2] {
  const entryId = options.entryId ?? undefined;
  const hostId = options.hostId ?? undefined;
  if (entryId !== undefined) return { entryId, ...(hostId === undefined ? {} : { hostId }) };
  const schedules = options.schedules ?? undefined;
  return schedules === undefined ? {} : { schedules };
}

async function openWindow(
  lock: ServerLockFile,
  mode: LauncherResult['mode'],
  options: LauncherOptions,
  deps: LauncherDeps,
): Promise<LauncherResult> {
  const base = { mode, port: lock.port, pid: lock.pid };
  // Autostart without a window (ADR-110): the server runs, native toasts work – nothing else to do.
  if (options.openWindow === false) return { ...base, url: null, chromePid: null, window: false };
  const code = await requestCodeWithRetry(lock, deps);
  if (code.kind !== 'ok') {
    throw new LauncherError(
      'launcher_code_failed',
      code.kind === 'token_invalid'
        ? `The server on port ${String(lock.port)} rejected the launcher token from ` +
            `${serverLockPath(options.home)} (the lock file belongs to another server). Stop that server ` +
            '("Stop server" in its window) and start Parallax again.'
        : `No sign-in code from the server on port ${String(lock.port)} (${code.reason}). Start Parallax again.`,
    );
  }
  const url = appUrlWithCode(serverOrigin(lock.port), code.response.code, windowTarget(options));
  if (options.printUrl) {
    deps.out(`Open this address within 60 seconds (one-time sign-in code): ${url}`);
    return { ...base, url, chromePid: null, window: true };
  }
  // ADR-136: Chrome only – no fallback to another browser; --print-url stays the way out.
  const chrome = await deps.locateChrome();
  if (chrome === null) {
    const searched =
      process.platform === 'win32'
        ? 'Google Chrome was not found (App Paths in HKCU/HKLM, Program Files, %LOCALAPPDATA%)'
        : 'Neither Google Chrome nor Chromium was found (google-chrome-stable, google-chrome, chromium, ' +
          'chromium-browser on the PATH, /snap/bin/chromium)';
    throw new LauncherError(
      'chrome_not_found',
      `${searched}. The Parallax server runs on port ${String(lock.port)} (PID ${String(lock.pid)}). Install ` +
        'Google Chrome, or start the launcher with --print-url and open the printed address in a ' +
        'Chromium-based browser within 60 seconds.',
    );
  }
  // WP22-03: the app window cannot show Chrome's permission prompt – allow the own origin up front.
  const grant = await deps.allowNotifications(options.home, serverOrigin(lock.port), chrome);
  if (grant.kind === 'skipped') {
    deps.out(
      `Note: notifications could not be allowed in the Parallax Chrome profile (${grant.reason}); ` +
        'Parallax uses the system notifications instead.',
    );
  }
  try {
    const { pid } = await deps.openChrome(chrome, chromeAppArgs({ home: options.home, url, chrome }));
    return { ...base, url: null, chromePid: pid, window: true };
  } catch (error) {
    throw new LauncherError(
      'chrome_failed',
      `Google Chrome (${chrome}) could not be started: ${error instanceof Error ? error.message : String(error)}. ` +
        'Company policies may block --user-data-dir or app windows.',
    );
  }
}

export interface NodeLauncherDepsOptions {
  /** Repo root (dist/, node_modules/, repo.config.ts); in a package its version folder. */
  repoRoot: string;
  /** WP-85: `release.json` of a package (package mode), null in a checkout. */
  release?: ReleaseInfo | null;
  /** WP-85: working directory of server and Chrome (`--install-root`); default repo root / inherited. */
  workDir?: string | null;
  home: string;
  /** Absolute path of the server entry (`<repo>/dist/server.js`). */
  serverScript: string;
  /** node.exe for build and server (default process.execPath). */
  nodePath?: string;
  env?: NodeJS.ProcessEnv;
  out?: (line: string) => void;
  /** Chrome spawn (default lib/process spawnHidden, see chromeWindow.ts). */
  spawnChrome?: SpawnFn;
}

/** One non-blocking try of the named-pipe lock `kind` of `dir` (held until released or exit). */
export async function tryDirectoryLock(kind: DirectoryLockKind, dir: string): Promise<LockAttempt> {
  const result = await acquireDirectoryLock(kind, dir);
  if (result.kind === 'busy') return { kind: 'busy' };
  const lock = result.lock;
  return { kind: 'acquired', release: () => lock.release() };
}

/** The real dependencies (file system, HTTP on 127.0.0.1, spawn, registry, clock). */
export function createNodeLauncherDeps(options: NodeLauncherDepsOptions): LauncherDeps {
  const nodePath = options.nodePath ?? process.execPath;
  const env = options.env ?? process.env;
  const release = options.release ?? null;
  const workDir = options.workDir ?? null;
  return {
    packaged: release !== null,
    acquireLaunchLock: (home) => tryDirectoryLock('launch', home),
    // CR-04: keyed without the data-directory path rules (a checkout on a UNC share builds too).
    acquireBuildLock: () => acquireBuildLock(options.repoRoot),
    findRunningServer: (home) => findRunningServer({ home }),
    checkHealth: (port) => checkHealth(port),
    readLock: (home) => readServerLock(home),
    requestCode: (port, token) => requestLauncherCode(port, token),
    expectedBuildId: () =>
      release === null ? resolveCheckoutBuildId(options.repoRoot) : Promise.resolve(release.buildId),
    checkBuild: (expected) => checkBuild({ repoRoot: options.repoRoot, expected }),
    runBuild: () => runBuild({ repoRoot: options.repoRoot, nodePath, env }),
    probePort,
    // WP-87b: in a package a saved backup also writes the marker `installed` ("What's new").
    backupBeforeStart: (home, buildId) =>
      backupBeforeStart(home, buildId, { installedVersion: release?.version ?? null }),
    startServer: (args) =>
      startServerProcess({
        nodePath,
        serverScript: options.serverScript,
        nodeArgs: release === null ? [] : PACKAGE_NODE_FLAGS,
        args,
        home: options.home,
        cwd: workDir ?? options.repoRoot,
        env,
      }),
    readServerOutput: (offset) => readServerOutput(options.home, offset),
    locateChrome: () => locateChrome(env),
    openChrome: (chromePath, args) =>
      openChromeWindow(chromePath, args, options.spawnChrome, workDir ?? undefined),
    allowNotifications: (home, origin, chrome) => grantChromeNotifications(home, origin, { chrome, env }),
    sleep,
    now: () => Date.now(),
    out: options.out ?? ((line) => process.stdout.write(`${line}\n`)),
  };
}
