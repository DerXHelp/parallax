/** Dependencies and surface of the `SessionManager` (split from manager.ts in WP-167). */
import type { Logger } from 'pino';
import type { EntryId, PermissionMode, ProfileId } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import type {
  AppInfo,
  Entry,
  HostCapabilities,
  HostFeatures,
  HostState,
  HostWarning,
  ProfileLogin,
  QueuedPrompt,
  Settings,
  UpdateState,
  WorktreeSetup,
} from '@shared/model';
import type { ConnectionAccess, ScheduleNotification } from '@shared/protocol';
import type { ScheduledRun, ScheduleRunStopped } from '@shared/schedules';
import type { StatusFacts } from '@shared/status';
import type { AgentBackend } from '../../backend/types';
import type { ClaudeIntegration } from '../../claude/ports';
import type { newId } from '../../lib/ids';
import type { HostCommandHandler, SessionPublisher, SessionSource } from '../../sync/ports';
import type { ConsoleLauncher, SystemIntegration } from '../../system/ports';
import type { ScheduleTarget } from '../commands';
import type {
  EngineCore,
  EngineStores,
  EngineTerminal,
  EntryState,
  NormalizerFns,
  ProcDeps,
  SessionManagerOptions,
  SleepPolicy,
} from '../entryState';
import type { ProfileLimitFacts } from '../lib/limits';
import type { Timers } from '../lib/timers';
import type { NativeToasts } from '../nativeToasts';
import type { ReduceStatus } from '../ports';
import type { ScriptArrival } from '../worktrees';

export interface SessionManagerDeps {
  backend: AgentBackend;
  claude: ClaudeIntegration;
  stores: EngineStores;
  host: {
    serverVersion: string;
    sdkVersion: string;
    sdkClaudeCodeVersion: string;
    platform: string;
    dataDirLabel: string;
    dev: boolean;
    /**
     * Phase 2: the actual listening port (`HostState.port`, null before listen); compose.ts wires
     * it. Absent (engine tests) → null.
     */
    port?: () => number | null;
    /** Phase 2 (ADR-110): `HostState.systemIntegration` (SystemIntegration.available). Absent → false. */
    systemIntegration?: boolean;
    /** WP-99 (ADR-239): `HostState.terminalAvailable` (TerminalService.available). Absent → false. */
    terminalAvailable?: boolean;
    /** WP-102: `HostState.capabilities` (desktop actions of this host). Absent → the Windows set. */
    capabilities?: HostCapabilities;
    /** 102e: `HostState.homeDir` (already checked by the host's path rules). Absent → null. */
    homeDir?: string | null;
    /** WP-110: `HostState.features` (Ausbau 1 routed on this host). Absent → none. */
    features?: HostFeatures;
    /** WP-87: `HostState.app` and `HostState.update` (the update service). Absent → null / default. */
    app?: () => AppInfo | null;
    update?: () => UpdateState;
    /** WP-76: role, controlled computers and remote access (the multi-host service). Absent → defaults. */
    multiHost?: () => Pick<HostState, 'multiHost' | 'remoteHosts' | 'pendingRemovals' | 'remoteAccess'>;
    /** WP-160: `HostState.schedules` and `timeZone` (the planner, `Scheduler.hostState`). Absent → none. */
    schedules?: () => Pick<HostState, 'schedules' | 'timeZone'>;
  };
  /** Phase 2 (ADR-101): handlers of the host commands (`profile.*`, `fs.listDirectory`); default []. */
  hostCommands?: readonly HostCommandHandler[];
  /** After every successful settings.update (prev, next) – WP-40 wires SystemIntegration.apply. */
  onSettingsChanged?: (prev: Settings, next: Settings) => void;
  /** Extra host warnings merged into HostState.warnings (WP-40: SystemIntegration.warnings). */
  extraWarnings?: () => HostWarning[];
  /** Called (setImmediate) after server.shutdown was acknowledged; WP-20 then calls shutdown(). */
  onShutdownRequested?: () => void;
  /**
   * WP-160 (§4.12): the emergency stop begins – called synchronously BEFORE the new stop epoch (the
   * planner pauses every plan and drops its queued and deferred starts). A returned promise (the
   * planner's store write) is awaited before `stopWork()` resolves.
   */
  onStopWork?: () => Promise<void> | void;
  /** Native Windows toasts (WP22-03/-15, A.9); default: off. */
  toasts?: NativeToasts;
  /**
   * Phase 2 (ADR-104, WP-34): the visible console of `session.openExternal` (WP-33
   * `createConsoleLauncher()`, fake server `createFakeConsoleLauncher()`). Absent →
   * `openExternal` answers EXTERNAL_CONSOLE_FAILED {reason:'unavailable'} and a handoff of an
   * earlier run stays `external` (its state is unknown, ADR-051).
   */
  consoleLauncher?: ConsoleLauncher;
  /**
   * 102e: the embedded terminal for `session.openInTerminal` (the composition's `TerminalService`).
   * Absent → TERMINAL_UNAVAILABLE {reason:'platform'}; a terminal handoff of an earlier run returns.
   */
  terminal?: EngineTerminal;
  /** Phase 2 (ADR-109, WP-34): click target of native toasts (`toastLaunchUri`); absent → none. */
  systemIntegration?: Pick<SystemIntegration, 'toastLaunchUri'> &
    Partial<Pick<SystemIntegration, 'schedulesLaunchUri'>>;
  /** WP-70: the login state of a profile (`ProfileSummary.login`; host/login.ts); absent → idle. */
  loginState?: (profileId: ProfileId) => ProfileLogin;
  // Defaults = the real modules (tests override):
  normalizer?: Partial<NormalizerFns>;
  reduceStatus?: ReduceStatus;
  ids?: { newId: typeof newId; newUuid: () => string };
  checkCwd?: (cwd: string) => Promise<void>;
  proc?: Partial<ProcDeps>;
  capInput?: EngineCore['capInput'];
  capText?: EngineCore['capText'];
  /** Git branch of a cwd (default: `readGitBranch` via resolveExecutable, R1-04). */
  gitBranch?: EngineCore['gitBranch'];
  /** Idle sleep (test seam; default: `settings.idleSleep`, ADR-105). */
  sleepPolicy?: SleepPolicy;
  now?: () => Date;
  /** Timer seam (default real, unref'd timers). */
  timers?: Timers;
  logger?: Logger;
  /** Unexpected internal errors (logged anyway); tests collect them. */
  onInternalError?: (error: unknown, context: string) => void;
  options?: Partial<SessionManagerOptions>;
}

/** WP-160: a notice about plans before its channel is chosen (`deliverHostNotice`). */
export type HostNotice = Omit<ScheduleNotification, 'delivery' | 'windowNotified'>;

/** WP-160: what the planner reads of one run of a plan (an entry with `scheduledRun`) – its real facts. */
export interface ScheduledRunState {
  readonly entry: Entry;
  readonly facts: StatusFacts;
  /** Prompts Parallax holds for the CLI (`EntryState.queue`). */
  readonly queued: number;
  /** An auto-retry is armed. */
  readonly retryScheduled: boolean;
  /** Creating the worktree / its setup (runtime only). */
  readonly worktreeSetup: WorktreeSetup | null;
  /** A start prompt waits for the worktree setup or "Start anyway". */
  readonly heldStart: boolean;
  /** WP-161: the running process has a planned turn (`/loop`, ADR-121) – it starts again by itself. */
  readonly scheduledTurn: boolean;
}

/** WP-160: one run of a plan as the planner starts it (`startScheduledRun`). */
export interface ScheduledRunInput {
  cwd: string;
  profileId: ProfileId;
  /** The plan's name. */
  title: string;
  /** null = the profile's default. */
  model: string | null;
  /** null = the profile's default. */
  permissionMode: PermissionMode | null;
  prompt: string;
  /** A new worktree on `branch` from `baseRef` (missing = the current branch); null = in the folder. */
  worktree: { branch: string; baseRef?: string } | null;
  scheduledRun: ScheduledRun;
}

export interface ScheduledRunStart {
  entryId: EntryId;
  /** The start failed (status `error`); null = it started or waits for its worktree setup. */
  error: ErrorPayload | null;
}

/** Debug/test view of one entry (inspect). */
export interface EngineEntryInfo {
  entryId: EntryId;
  phase: EntryState['phase'];
  pid: number | null;
  facts: StatusFacts;
  queue: QueuedPrompt[];
  conversationId: string;
  sessionStateSeen: boolean;
  pendingRename: string | null;
  retryAttempts: number;
  retryScheduled: boolean;
  mirrorItems: number | null;
  subscribers: number;
  gitBranch: string | null;
  /** ADR-112: a "continue" timer is armed. */
  continueScheduled: boolean;
  /** ADR-104: the next console state check is armed. */
  externalWatched: boolean;
  /** ADR-121: the running process has a planned turn (no idle sleep). */
  scheduledTurn: boolean;
}

export interface SessionManager extends SessionSource {
  /** The hub ↔ source cycle (before start()). */
  attachPublisher(publisher: SessionPublisher): void;
  /**
   * Load the registry, recovery (§3.5.13); orphans are cleaned up in the background (one bundled
   * query for the live PIDs only, R2-02; a start of such an entry waits for it, visibly `starting`).
   */
  start(): Promise<void>;
  /** §3.5.14: close all processes (≤ shutdownTimeoutMs, then taskkill), flush the stores, dispose the backend. */
  shutdown(): Promise<void>;
  /**
   * WP-123 (WP-76 §B.15.3): the emergency stop – ends all Claude work of this computer (stopWork.ts).
   * Everything that could start something is gone when the call returns; resolves once the processes
   * ended. Never rejects. Also during a shutdown (it would let them end softly).
   */
  stopWork(): Promise<void>;
  /** E.g. after warnings.onChange / checkProfile (WP-20), a profile change (WP-40). */
  publishHostState(): void;
  /**
   * ADR-102 (WP-34; WP-40 wires it to `PersistentProfileStore.onChange`): a profile was saved,
   * deleted or re-checked. For `profileId` – or, with null/absent, for every profile the engine
   * knows – the caches of a CHANGED profile are dropped: model catalog incl. the alias resolution
   * (memory and `model-catalogs.json`; open views of dormant entries fall back to the aliases), the
   * launch env of dormant entries (git PATH); a deleted profile also loses its account limits.
   * "Changed" = executable, env, configDir, args or passRawArgs differ from the last known profile
   * (a rename, colour, default or claude-status change keeps the caches, like WP-32's resolution
   * cache). Always publishes the host state afterwards.
   */
  onProfileChanged(profileId?: ProfileId | null): void;
  /**
   * WP-70: the profile signed in again (login from Parallax) – running entries of the profile whose
   * Remote Control failed for the sign-in (REMOTE_CONTROL_AUTH) try to connect again.
   */
  onProfileLoggedIn(profileId: ProfileId): void;
  inspect(entryId: EntryId): EngineEntryInfo | null;
  /** Settles when the orphan cleanup of the server start is done (tests, diagnostics). */
  orphansDone(): Promise<void>;
  /** Settles when the console checks of the server start are done (ADR-104; tests, diagnostics). */
  externalChecksDone(): Promise<void>;
  // ---- WP-160: the surface of the planner (src/server/schedules/) ----
  /** The emergency stops of this run (`EngineCore.stopEpoch`). */
  stopEpoch(): number;
  /** What a start remembers of its arrival (stop epoch, origin; `access` of the command, absent = local). */
  scriptArrival(access?: ConnectionAccess): ScriptArrival;
  /**
   * Starts the run of a plan through the core of `session.create` (`clientId` null, `Entry.scheduledRun`;
   * the registry is written at once). Throws CommandError when nothing was created (folder, profile,
   * mode, worktree, BRANCH_EXISTS, a stop since `arrival`); a created entry whose start failed answers
   * with `error`.
   */
  startScheduledRun(input: ScheduledRunInput, arrival: ScriptArrival): Promise<ScheduledRunStart>;
  /** Every entry with `scheduledRun` (archived ones included). */
  scheduledRuns(): ScheduledRunState[];
  /**
   * WP-161 (§2 D): stops the work of a scheduled run after the plan's maximum run time (`minutes`) –
   * inside the session's lifecycle lock once more `due(run, now)` (else nothing happens and null),
   * `scheduledRun.stopped`, then like the emergency stop for this one session (`stopEntryWork`). Resolves
   * with the stop once the process ended.
   */
  stopScheduledRun(
    entryId: EntryId,
    minutes: number,
    due: (run: ScheduledRunState, now: Date) => boolean,
  ): Promise<ScheduleRunStopped | null>;
  profileLimit(profileId: ProfileId): ProfileLimitFacts;
  /** The checks of `schedule.save` (profile, folder, mode, repository); throws CommandError. */
  checkScheduleTarget(target: ScheduleTarget): Promise<void>;
  /**
   * A notice about plans to one channel: window, watcher of the controlling computer or native toast
   * (`routeHostNotice`); "Do not disturb" and the event setting `error` apply. Nothing during the shutdown.
   */
  deliverHostNotice(notice: HostNotice): void;
  /** A window or a watcher is connected (the planner holds notices of the first minute until then). */
  noticeAudience(): boolean;
  settings(): Settings;
}
