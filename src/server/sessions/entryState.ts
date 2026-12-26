/**
 * State of one registry entry in the session engine (WP-13 §3.5.2): the entry (single source,
 * persisted after every change), the status facts (only through `reduceStatus`), broker, prompt
 * queue, mirror view, the runtime of the running process and the lifecycle lock. The ONE op path
 * (§2.3 Nr. 2) lives here: `emit(ops)` publishes → writes the transcript log (non-streaming
 * upserts/removes of the current conversation) → updates the mirror (or the loading buffer) →
 * `conversation.lastOrder`. Summaries go out after every change of entry or facts.
 */
import { isDeepStrictEqual } from 'node:util';
import type { Logger } from 'pino';
import type { ClientId, ConversationId, DecisionId, EntryId, JsonValue, ProfileId } from '@shared/common';
import { makeError, type ErrorPayload } from '@shared/errors';
import {
  currentConversation,
  currentSessionId,
  effectiveCwd,
  isRemoteControlActive,
  laterPromptViewOf,
  type CappedText,
  type ContextBreakdown,
  type ContextGauge,
  type Conversation,
  type Draft,
  type Entry,
  type LaterPrompt,
  type PendingStart,
  type Profile,
  type RateLimitInfo,
  type ReviewComment,
  type RunningTasks,
  type SessionActivity,
  type SessionSummary,
  type Settings,
  type SlashCommandInfo,
  type ToolCallItem,
  type ToolDecisionRef,
  type TranscriptItem,
  type Truncation,
  type WorktreeSetup,
} from '@shared/model';
import type { Command, HostCommandName, LaterPromptNotice, SessionOp } from '@shared/protocol';
import { openDecisionCount, type StatusFacts } from '@shared/status';
import type { SessionViewState } from '@shared/sync';
import { openTextQuestionCount, textQuestionPreview, type TextQuestion } from '@shared/text-questions';
import { buildTaskRows, isTaskSourceItem, summarizeRunningTasks, taskSourceItems } from '@shared/tasks';
import type { AgentBackend, HostTools } from '../backend/types';
import type { ClaudeIntegration, LaunchSpec } from '../claude/ports';
import type { newId } from '../lib/ids';
import { guiEnvironment, type ProcessFilter, type ProcessQueryResult } from '../lib/process';
import { getEnvVar } from '../lib/windows';
import type { LaterPromptStore } from '../store/laterPrompts';
import type { TextQuestionStore } from '../store/textQuestions';
import { isStreamingItem } from '../store/transcripts';
import {
  CommandError,
  type AttachmentFileStore,
  type BlobStore,
  type DecisionStore,
  type DraftStore,
  type RegistryStore,
  type ReviewStore,
  type SessionPublisher,
  type SettingsStore,
  type StoreWarnings,
  type TranscriptStore,
} from '../sync/ports';
import type { ConsoleLauncher } from '../system/ports';
import type { TerminalService } from '../terminal/ports';
import type { PromptAttachments } from './attachments';
import { createBroker, type Broker } from './broker';
import type { CatalogStore } from './catalogStore';
import type { CommandCatalogStore } from './commandCatalog';
import { DetailTracker, type DetailContext, type DetailFields } from './detailTracker';
import { watchGitHead, type GitHeadWatch } from './lib/gitBranch';
import { createSerial, type Serial } from './lib/serial';
import type { TimerHandle, Timers } from './lib/timers';
import { applyToMirror, baseView, findToolCallIn, readMirrorItems } from './mirror';
import { catalogOrFallback, currentModelOption, type ModelCatalog } from './models';
import type {
  CreateLiveNormalizer,
  NormalizeContextUsage,
  NormalizeHistory,
  ReduceStatus,
  StatusEvent,
} from './ports';
import type { createHistoryAccumulator, estimateContextGauge } from './normalizer';
import type { PlanIndexedDecisionStore } from './planIndex';
import type { ProcessStore } from './processStore';
import { PromptQueue } from './promptQueue';
import { REMOTE_OFF, type RemoteState } from './remoteControl';
import { ActivityTracker, fallbackSummary } from './overview';
import { INITIAL_RETRY_STATE, type AutoRetryPolicy, type RetryState } from './retry';
import type { SessionRuntime } from './runtime';
import type { RunningPlanReview } from './planReview/run';
import type { PendingSideQuestion } from './sideQuestions';
import { acceptsAiTitle, aiTitleFrom, carriedTitles, summaryOf, withCurrentConversation } from './summary';
import { TextQuestionTracker, type TextQuestionItemPage } from './textQuestions/tracker';

// =====================================================================================
// Engine services shared by all entries (built by manager.ts)
// =====================================================================================

export interface SessionManagerOptions {
  /** ADR-025; false = never restart automatically. Default [2000, 10000, 30000] / 300000. */
  autoRetry: AutoRetryPolicy | false;
  /** Debounce of getContextUsage after idle (C.1). Default 250. */
  contextRefreshDelayMs: number;
  /** Upper bound for closing all sessions at shutdown, then taskkill of the rest. Default 15000. */
  shutdownTimeoutMs: number;
  /**
   * R3-06: the shutdown waits this long for a still running orphan check of the server start (its
   * results are written before the stores close); later results are ignored. Default 2000.
   */
  orphanShutdownWaitMs: number;
  /**
   * R4-03: the shutdown waits this long (from its start, alongside the closes) for lifecycle
   * operations still running – e.g. `openExternal` while PowerShell opens the console – before it
   * flushes the stores (the handoff is recorded then). Default 10000.
   */
  lifecycleShutdownWaitMs: number;
  /**
   * ADR-113: interval of the git-branch refresh for entries a visible window shows (also dormant
   * ones). 0 = off. Default 60000. (`promptSuggestions` comes from the settings since Phase 2.)
   */
  gitRefreshMs: number;
  /**
   * Delay of the AI-title query after a turn (C.6, §3.5.8): the CLI writes its AI title
   * asynchronously after the result. Default 2000.
   */
  aiTitleDelayMs: number;
  /**
   * WP-65: the live activity of the sidebar's second line changes at most this often (the newest
   * value follows after the pause; null - the turn ended - at once). Default 2000; tests 0.
   */
  activityMinMs: number;
  /**
   * WP-71: `SessionSummary.runningTasks` is recounted at most this often (the first change at once,
   * later ones after the pause; null after the process end at once). Default 2000; tests 0.
   */
  runningTasksMinMs: number;
  /**
   * WP-65: interval of the usage query (plan limits) while a session of a profile runs - one
   * running session per profile. 0 = off. Default 300000.
   */
  usagePollMs: number;
  /** WP-65: first usage query this long after a claude process was spawned. Default 10000. */
  usageFirstMs: number;
  /**
   * WP22-06: interval of the heartbeat snapshot of the process trees below every running
   * claude.exe (`processes.json` `aliveAt` + `children`, one CIM query for all). 0 = off. Default 30000.
   */
  processSnapshotMs: number;
  /** First snapshot this long after a spawn when no heartbeat runs yet. Default 10000. */
  processSnapshotFirstMs: number;
  /**
   * C.8 (CR-02, ADR-090): at shutdown a process still running this long after its close() is ended
   * with taskkill /T /F – until then it may end cleanly (SessionEnd hooks, transcript). Default 5000.
   */
  shutdownKillAfterMs: number;
  /**
   * Phase 2 (ADR-104): interval of the `ConsoleLauncher.state()` check of every entry open in an
   * external console; `ended` brings it back automatically. Default 5000.
   */
  externalPollMs: number;
  /**
   * Phase 2 (ADR-112): a scheduled "continue" that became due while the server was down is still
   * sent at the next start when it is at most this overdue; older plans are dropped. Default 3 600 000.
   */
  continueGraceMs: number;
  /**
   * WP61-03 (ADR-147): "implement with a fresh context" waits this long for the `result` of the
   * denied planning turn (its cost and usage) before it closes the process. Default 3000.
   */
  freshContextResultMs: number;
}

export interface EngineStores {
  registry: RegistryStore;
  transcripts: TranscriptStore;
  decisions: DecisionStore;
  blobs: BlobStore;
  settings: SettingsStore;
  warnings: StoreWarnings;
  processes: ProcessStore;
  /**
   * Phase 2 (ADR-114): model catalogs + account limits per profile – compose.ts passes the file
   * store (`openCatalogStore`, opened with the other stores; a newer file aborts the start).
   * Absent (engine tests): in memory.
   */
  catalogs?: CatalogStore;
  /**
   * Phase 2 (ADR-108): slash-command cache per entry – compose.ts passes `createCommandCatalogStore`.
   * Absent (engine tests): in memory.
   */
  commandCatalogs?: CommandCatalogStore;
  /**
   * Phase 3 (ADR-146): file attachments per entry (`store/attachments.ts`, WP-53; WP-60 wires it).
   * Absent: file attachments → UNSUPPORTED_MEDIA_TYPE, every start without an attachment folder.
   */
  attachments?: AttachmentFileStore;
  /**
   * WP-77 (ADR-210): the synchronized composer draft per entry (`store/drafts.ts`, compose.ts wires
   * it). Absent: drafts live in memory only (lost with the server run).
   */
  drafts?: DraftStore;
  /**
   * WP-111 (ADR-254): review comments per entry (`store/review.ts` `createReviewStore`, compose.ts wires
   * it). Absent: comments live in memory only (lost with the server run).
   */
  review?: ReviewStore;
  /**
   * WP-159 (ADR-311): the "questions in text" per entry (`store/textQuestions.ts`
   * `createTextQuestionStore`, compose.ts wires it with `features.textQuestions: true`). Absent: no
   * detection at all (no list, no status `needs-text-reply`, commands see no entries).
   */
  textQuestions?: TextQuestionStore;
  /**
   * WP-161 (§3.2): the messages scheduled for later per entry (`store/laterPrompts.ts`
   * `createLaterPromptStore`, compose.ts wires it). Absent: they live in memory only (lost with the
   * server run).
   */
  laterPrompts?: LaterPromptStore;
}

/**
 * The stores as the engine uses them: the in-memory fallbacks filled in, no file store = null; the
 * decision store knows which plan versions exist (CR3-09, planIndex.ts).
 */
export type EngineCoreStores = Required<
  Omit<EngineStores, 'attachments' | 'decisions' | 'drafts' | 'review' | 'textQuestions' | 'laterPrompts'>
> & {
  readonly attachments: AttachmentFileStore | null;
  readonly decisions: PlanIndexedDecisionStore;
  readonly drafts: DraftStore | null;
  /** WP-111: missing = in memory only. */
  readonly review?: ReviewStore;
  /** WP-159: missing = no detection of "questions in text". */
  readonly textQuestions?: TextQuestionStore;
  /** WP-161: missing = messages scheduled for later live in memory only. */
  readonly laterPrompts?: LaterPromptStore;
};

export interface NormalizerFns {
  createLiveNormalizer: CreateLiveNormalizer;
  normalizeHistory: NormalizeHistory;
  normalizeContextUsage: NormalizeContextUsage;
  estimateContextGauge: typeof estimateContextGauge;
  /** WP-69: incremental history adapter (subagent transcripts, subagentTranscript.ts). */
  createHistoryAccumulator: typeof createHistoryAccumulator;
}

export interface ProcDeps {
  /** Instant pre-filter of the orphan cleanup (lib/process.ts, `process.kill(pid, 0)`). */
  isProcessAlive(pid: number): boolean;
  /** One bundled, three-valued CIM query for all live orphan PIDs (lib/process.ts, R2-02). */
  queryProcesses(filter: ProcessFilter): Promise<ProcessQueryResult>;
  /** Every process (one CIM query) – the heartbeat snapshot of the session trees (WP22-06). */
  listProcesses(): Promise<ProcessQueryResult>;
  killProcessTree(pid: number): Promise<void>;
}

/**
 * Idle sleep (§3.5.17, ADR-105): delay (ms from `now`) until the process of an eligible entry is
 * closed, or null = not now. The engine asks only while the entry is eligible – a running process,
 * `canSleep(facts)` and no focused + visible window showing it – and passes `since`, the moment
 * from which both have held (the idle time counts from there). Every change of facts, presence or
 * settings asks again. The manager's default is `settingsSleepPolicy` (`settings.idleSleep`); tests
 * pass their own.
 */
export interface SleepPolicy {
  schedule(entryId: EntryId, facts: StatusFacts, now: Date, since: Date): number | null;
}

export const NEVER_SLEEP: SleepPolicy = { schedule: () => null };

/** ADR-105: `idleSleep.enabled` false → never; else `minutes` after `since`. */
export function settingsSleepPolicy(settings: () => Settings): SleepPolicy {
  return {
    schedule: (_entryId, _facts, now, since) => {
      const { enabled, minutes } = settings().idleSleep;
      if (!enabled) return null;
      return Math.max(0, since.getTime() + minutes * 60_000 - now.getTime());
    },
  };
}

/**
 * 102e: what the engine needs of the terminal service ("Continue in terminal"); WP-111 (ADR-251): the
 * setup/teardown commands of worktrees and closing the entry's terminals before its worktree goes
 * (optional: engine tests pass fakes without them – no setup/teardown then).
 */
export type EngineTerminal = Pick<TerminalService, 'openClaude' | 'claudeState' | 'remoteEpoch'> &
  Partial<Pick<TerminalService, 'runScript' | 'closeEntry' | 'stopWork'>>;

/**
 * WP-111: a start prompt that waits for the worktree's setup (ADR-251). WP-151: kept in `Entry.pendingStart`
 * (`EntryState.setHeldStart`) and restored at the server start (worktrees.ts `restoreHeldStart`).
 */
export interface HeldStart {
  text: string;
  attachments: PromptAttachments;
  pastes: readonly string[];
  /** Who sent it; null after a restart (the command that releases it counts then). */
  clientId: ClientId | null;
  /** When it was held (`PendingStart.heldAt`). */
  heldAt: string;
}

/** WP-151: what of a held start prompt is stored (`Entry.pendingStart`; the attachments by blob id). */
export function pendingStartOf(held: HeldStart): PendingStart {
  return {
    text: held.text,
    attachments: held.attachments.refs.map((ref) => ({ blobId: ref.blobId })),
    pastes: [...held.pastes],
    heldAt: held.heldAt,
  };
}

/** `EngineCore.stopEpoch()` at the arrival of a command, timer … (stopWork.ts). */
export type StopEpoch = number;

export interface EngineCore {
  readonly backend: AgentBackend;
  readonly claude: ClaudeIntegration;
  /** Phase 2 (ADR-104): the visible console of `session.openExternal`; null = not available. */
  readonly consoleLauncher: ConsoleLauncher | null;
  /** 102e: the embedded terminal of `session.openInTerminal`; null = none (engine tests). */
  readonly terminal: EngineTerminal | null;
  readonly stores: EngineCoreStores;
  readonly normalizer: NormalizerFns;
  readonly reduceStatus: ReduceStatus;
  readonly ids: { newId: typeof newId; newUuid: () => string };
  readonly checkCwd: (cwd: string) => Promise<void>;
  readonly proc: ProcDeps;
  readonly capText: (text: string) => CappedText;
  readonly capInput: (input: Record<string, unknown>) => { input: JsonValue; truncated: Truncation | null };
  readonly gitBranch: (cwd: string, env: Record<string, string>) => Promise<string | null>;
  readonly sleepPolicy: SleepPolicy;
  readonly now: () => Date;
  readonly timers: Timers;
  readonly options: SessionManagerOptions;
  readonly log: Logger;
  publisher(): SessionPublisher;
  shuttingDown(): boolean;
  /** Throws CommandError(SERVER_SHUTTING_DOWN) once the shutdown began. */
  assertRunning(): void;
  /**
   * WP-123 (WP-76 §B.15.3): +1 per emergency stop. Whatever starts something remembers the value when its
   * command, timer … arrived and checks it right before the effect (`assertNotStopped`): nothing that
   * arrived before a stop starts after it.
   */
  stopEpoch(): StopEpoch;
  /** Logs and reports an unexpected error (tests collect them, WP-20 ignores). */
  reportError(error: unknown, context: string): void;
  publishHostState(): void;
  /** Debounced (1 s) host-state publication, e.g. after rate limits. */
  scheduleHostState(): void;
  setEngineWarning(id: string, error: ErrorPayload | null): void;
  /** Subscription limits (ADR-114): callers pass only infos of `apiKeySource 'none'` sessions. */
  setAccountLimit(profileId: ProfileId, info: RateLimitInfo): void;
  /** WP-161: the profile's account limits as known now (ADR-114); null = none. */
  accountLimit(profileId: ProfileId): RateLimitInfo | null;
  /**
   * WP-161 (§2 C): a message scheduled for later could not be sent (`failed`) or was too late (`late`) – a
   * notification of the kind `error` with `laterPrompt`; `preview` its start (the body).
   */
  laterPromptNotice(state: EntryState, notice: LaterPromptNotice, preview: string): void;
  models(profileId: ProfileId): ModelCatalog | null;
  setModels(profileId: ProfileId, catalog: ModelCatalog): void;
  allowsBypass(profileId: ProfileId): boolean;
  profile(profileId: ProfileId): Profile | undefined;
  /** The entry's window hints and native toast are done (seen, answered, archived). */
  clearNotifications(entryId: EntryId): void;
  /** Notifications, clearing, sleep policy – after every change of the facts. */
  factsChanged(state: EntryState, prev: StatusFacts, next: StatusFacts): void;
  /**
   * WP-130 (ADR-274): Claude addressed the user (`PushNotification`, a file sent unasked) – a
   * notification of the kind `message`; `body` its second line (null = none).
   */
  claudeMessage(state: EntryState, body: string | null): void;
  /** Re-plans the idle sleep of one entry (facts, presence or settings changed). */
  considerSleep(state: EntryState): void;
  /** A claude.exe was spawned (its record is in processes.json): starts the heartbeat (WP22-06). */
  processSpawned(): void;
  /** A claude.exe ended: the heartbeat stops with the last one. */
  processEnded(): void;
  /** WP-64: Claude's `remoteControlAtStartup` as a process of this profile read it (host state). */
  setRemoteControlDefault(profileId: ProfileId, value: boolean): void;
  /** WP-64: the last value read for this profile (this server run); null = unknown. */
  remoteControlDefault(profileId: ProfileId): boolean | null;
  /** WP-165: the tools of the MCP server `parallax` for this entry; null = it never gets them. */
  hostTools(state: EntryState): HostTools | null;
}

export type EntryPhase = 'dormant' | 'starting' | 'running' | 'closing';

/**
 * WP-71: the op can change what runs – a task-bearing item (tool call with a task, task
 * notification), a removed item, the background list, a new conversation. Never a text delta.
 */
function touchesTasks(op: SessionOp): boolean {
  switch (op.op) {
    case 'item.upsert':
      return isTaskSourceItem(op.item);
    case 'item.remove':
    case 'conversation.reset':
      return true;
    case 'detail.patch':
      return op.patch.backgroundTasks !== undefined;
    default:
      return false;
  }
}

export interface EntryStateInit {
  /** Title derived from the first prompt (session.create); the AI-title heuristic needs it. */
  promptTitle?: string | null;
}

/** Mutable state of one entry; see the file comment. */
export class EntryState {
  entry: Entry;
  facts: StatusFacts;
  readonly broker: Broker;
  readonly queue = new PromptQueue();
  /** start/close/resume/rename (dormant)/retry one after another. */
  readonly lifecycle: Serial = createSerial();
  mirror: SessionViewState | null = null;
  loading: { buffer: SessionOp[]; promise: Promise<SessionViewState> } | null = null;
  private currentRuntime: SessionRuntime | null = null;
  phase: EntryPhase = 'dormant';
  /** Title of the own pending `/rename X` (its echo becomes `custom`, or `ai` - pendingRenameSource). */
  pendingRename: string | null = null;
  /** WP-65: `ai` = the pending `/rename X` carries a generated title on to the CLI and the bridge. */
  pendingRenameSource: 'custom' | 'ai' = 'custom';
  /** WP-65: the conversation whose auto title was requested (once per conversation, this server run). */
  titleGeneratedFor: ConversationId | null = null;
  /** WP-65: a generateSessionTitle request runs (one at a time). */
  titleGenerating = false;
  /** WP-65: the CLI sent a turn summary for the running turn (the fallback then stays out). */
  turnSummaryFromClaude = false;
  /** WP-65: live activity of the running turn as published (null = not working). */
  activity: SessionActivity | null = null;
  /** WP-71: running tasks as published (runtime only; null = none or no process). */
  runningTasks: RunningTasks | null = null;
  /** WP-70: the project's output style as last reported or set (runtime only; null = unknown). */
  outputStyle: string | null = null;
  /** WP-70: the styles the CLI offers in the project (`initializationResult`; [] = unknown). */
  availableOutputStyles: string[] = [];
  /** A turn after a conversation_reset is running (title_changed echoes are ignored). */
  resetInTurn = false;
  promptTitle: string | null;
  retry: RetryState = INITIAL_RETRY_STATE;
  retryTimer: TimerHandle | null = null;
  /** The start waits for the orphan cleanup of this entry (never two writers on one JSONL). */
  orphanCleanup: Promise<void> = Promise.resolve();
  /**
   * A recorded claude.exe of this entry was still alive at the server start and its check is still
   * running (R2-02): a start then shows `starting` while it waits.
   */
  orphanPending = false;
  /** WP-165: called after every change of `remote` (a tool call waits for the bridge). */
  readonly remoteListeners = new Set<() => void>();
  private viewed = false;
  private subscriberCount = 0;
  lastSdkMaxTokens: number | null = null;
  /**
   * Model windows the results reported (`turn_result.contextWindows`, merged over every process of
   * this entry – a model's window does not change): the gauge's `maxTokens` without an override.
   */
  modelWindows: Readonly<Record<string, number>> = {};
  /** Env of the last launch (git lookups of a dormant entry need its PATH, R1-04). */
  lastEnv: Record<string, string> | null = null;
  sleepTimer: TimerHandle | null = null;
  /** ADR-105: since when (ms) the entry has been eligible for idle sleep; null = not eligible. */
  sleepSince: number | null = null;
  /** ADR-104: next `ConsoleLauncher.state()` check while the entry is open in an external console. */
  externalTimer: TimerHandle | null = null;
  /** ADR-104: false once the console was seen ended (the return is running) – `summary.external.running`. */
  externalRunning = true;
  /** ADR-112: the scheduled "continue" (`Entry.continueAt`); survives process ends, not the shutdown. */
  continueTimer: TimerHandle | null = null;
  /**
   * WP-160 (§4.7): the planned "continue" was planned by Parallax for a scheduled run (checked again when
   * due); false for the user's own plan and after a restart. Cleared with the plan (`cancelContinue`).
   */
  autoContinue = false;
  /** ADR-147: "implement with a fresh context" runs (every further decision.respond → SESSION_BUSY). */
  freshContextRunning = false;
  private removedFlag = false;
  /** WP-64: live Remote Control state of the running process (off without one); see remoteControl.ts. */
  remote: RemoteState = REMOTE_OFF;
  /** WP-64: a new entry follows Claude's own `remoteControlAtStartup` (read after its first readiness). */
  followClaudeDefault = false;
  /** WP-64: every enable/disable/process end gets a new generation; older answers are ignored. */
  remoteGeneration = 0;
  /** WP-66: open side questions of the running process by item id (sideQuestions.ts). */
  readonly sideQuestions = new Map<string, PendingSideQuestion>();
  /** WP-141 (ADR-294): running plan reviews by decision id (planReview/run.ts; runtime only). */
  readonly planReviews = new Map<DecisionId, RunningPlanReview>();
  /**
   * WP-77 (ADR-210): the synchronized composer draft (`detail.draft`, `summary.hasDraft`); loaded at
   * the server start (`restoreDraft`), changed only through `setDraft`.
   */
  draft: Draft | null = null;
  /**
   * WP-111 (ADR-254): the review comments (`detail.review`); null = not loaded yet (`reviewList`).
   */
  review: ReviewComment[] | null = null;
  private reviewLoading: Promise<ReviewComment[]> | null = null;
  /** WP-167: the last read of the comments failed – shown as none, nothing is written until it worked. */
  private reviewUnread = false;
  /** WP-167: the stored draft could not be read yet (`loadDraft`); nothing is written until it was. */
  private draftUnread = false;
  /** Texts sent while the draft was unreadable: a stored draft with the same text is done (WP-167). */
  private readonly sentWhileUnread = new Set<string>();
  /**
   * WP-167: the messages scheduled for later could not be read yet (`laterPrompts.ts` tries again); null =
   * read. `stopped`: an emergency stop came meanwhile – they are held as soon as they are known.
   */
  laterPromptsUnread: { stopped: boolean } | null = null;
  /** WP-159 (ADR-311): the "questions in text" of the current window (`textQuestions/tracker.ts`). */
  readonly textQuestions: TextQuestionTracker;
  /**
   * WP-161 (§3.2): the messages scheduled for later, due time ascending (`detail.laterPrompts`, the cache
   * `Entry.laterPromptAt`/`laterPromptsHeld`); changed only through `laterPrompts.ts`.
   */
  laterPrompts: LaterPrompt[] = [];
  /** WP-161: the timer of the earliest message scheduled for later (60-s pieces, laterPrompts.ts). */
  laterTimer: TimerHandle | null = null;
  /** WP-111 (ADR-250/251): creating the worktree / its setup (`summary.worktreeSetup`; runtime only). */
  worktreeSetup: WorktreeSetup | null = null;
  /** WP-111: the start prompt of `session.create` while the setup runs (or failed); see `heldStart`. */
  private held: HeldStart | null = null;
  /** WP-111: the HEAD watch of the entry's cwd (a branch switch shows at once). */
  private headWatch: GitHeadWatch | null = null;
  private headWatchStarting = false;
  /**
   * WP-77: highest draft `rev` of this server run – it keeps counting across a cleared draft, so a
   * window can tell an older state from a newer one (`nextDraftRev`).
   */
  private draftRev = 0;
  /**
   * Phase 3: `todos` / `planFile` of the current conversation (ADR-148/149). Fed only while a
   * mirror exists; (re)seeded from the mirror's items whenever a mirror is built.
   */
  private readonly detail = new DetailTracker();
  private titleTimer: TimerHandle | null = null;
  private lastSummary: SessionSummary | null = null;
  private dirty = false;
  private urgent = false;
  private flushQueued = false;
  private contextTimer: TimerHandle | null = null;
  private contextBusy = false;
  private contextAgain = false;
  private titleBusy = false;
  private gitBusy = false;
  /** WP-130: an `ExitWorktree` is under way – no HEAD watch on the worktree the CLI deletes. */
  private worktreeExiting = false;
  private readonly activityTracker = new ActivityTracker();
  private activityTimer: TimerHandle | null = null;
  private activityChangedAt = 0;
  private runningTasksTimer: TimerHandle | null = null;
  /** WP-71: time (ms) of the last recount; the next one at most `runningTasksMinMs` later. */
  private runningTasksCountedAt = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly core: EngineCore,
    entry: Entry,
    facts: StatusFacts,
    init: EntryStateInit = {},
  ) {
    this.entry = entry;
    this.facts = facts;
    this.promptTitle = init.promptTitle ?? null;
    this.broker = createBroker({
      entryId: entry.id,
      now: core.now,
      newDecisionId: () => core.ids.newId('dc'),
      store: core.stores.decisions,
      conversationId: () => this.conversationId(),
      permissionMode: () => this.entry.permissionMode,
      allowsBypass: () => core.allowsBypass(this.entry.profileId),
      supportsAutoMode: () => this.supportsAutoMode(),
      findToolCall: (toolUseId) => this.findToolCall(toolUseId),
      capInput: core.capInput,
      emit: (ops) => {
        this.emit(ops);
      },
      attachDecision: (toolUseId, ref) => {
        this.attachDecision(toolUseId, ref);
      },
      onCountsChanged: (counts) => {
        this.reduce({ type: 'decisions_changed', decisions: counts });
      },
      // WP-64: the CLI cancels a request answered in the Claude app (Remote Control).
      answeredElsewhere: () => this.remote.state === 'connected' || this.remote.state === 'reconnecting',
      // WP-141: answered, withdrawn or the process ended – a review of the plan stops with it.
      onDecisionClosed: (decisionId) => {
        this.planReviews.get(decisionId)?.stop('closed');
      },
    });
    this.textQuestions = new TextQuestionTracker({
      entryId: entry.id,
      enabled: () =>
        core.stores.textQuestions !== undefined && core.stores.settings.get().textQuestionDetection,
      now: core.now,
      conversation: () => {
        const conversation = this.conversation();
        return { id: conversation.id, lastOrder: conversation.lastOrder };
      },
      readRecent: () => this.textQuestionItems(),
      readBefore: (beforeOrder, limit) =>
        core.stores.transcripts.readBefore(this.entry.id, this.conversationId(), beforeOrder, limit),
      queuedUuids: () => new Set(this.queue.list().map((prompt) => prompt.messageUuid)),
      publish: (questions) => {
        this.publishTextQuestions(questions);
      },
      newPassageId: () => core.ids.newId('qp'),
      store: core.stores.textQuestions ?? null,
      log: core.log,
    });
  }

  get id(): EntryId {
    return this.entry.id;
  }

  // CR2 (code review WP-117): the four facts `wantsHeadWatch` reads are accessors – the moment one of
  // them makes the watch pointless (no process, not shown, archived, removed), it is released, so the
  // limit GIT_HEAD_WATCH_MAX never fills up with entries nobody looks at.

  get runtime(): SessionRuntime | null {
    return this.currentRuntime;
  }

  set runtime(value: SessionRuntime | null) {
    this.currentRuntime = value;
    if (value === null) this.releaseUnwantedHeadWatch();
  }

  get viewedByVisibleClient(): boolean {
    return this.viewed;
  }

  set viewedByVisibleClient(value: boolean) {
    this.viewed = value;
    if (!value) this.releaseUnwantedHeadWatch();
  }

  /** Hub subscribers (onSubscribersChanged). */
  get subscribers(): number {
    return this.subscriberCount;
  }

  set subscribers(value: number) {
    this.subscriberCount = value;
    if (value === 0) this.releaseUnwantedHeadWatch();
  }

  /**
   * WP-63: removed from Parallax (`session.remove`) – nothing is published or persisted any more
   * (a late summary would put the entry back into the registry), every command answers
   * ENTRY_NOT_FOUND.
   */
  get removed(): boolean {
    return this.removedFlag;
  }

  set removed(value: boolean) {
    this.removedFlag = value;
    if (value) this.releaseUnwantedHeadWatch();
  }

  conversation(): Conversation {
    return currentConversation(this.entry);
  }

  conversationId(): ConversationId {
    return this.conversation().id;
  }

  // ---- the op path ----

  /**
   * Publish → log → mirror (or loading buffer) → lastOrder (§3.5.4). `log: false` = the items are
   * already in the log (a switch publishes the tail of the target conversation, ADR-107). A
   * `detail.patch` with `commands` also replaces the entry's command cache (ADR-108).
   */
  emit(ops: readonly SessionOp[], options: { log?: boolean } = {}): void {
    if (ops.length === 0 || this.removed) return;
    this.core.publisher().publishOps(this.entry.id, [...ops]);
    const log = options.log ?? true;
    const conv = this.conversation();
    const at = this.core.now().toISOString();
    let lastOrder = conv.lastOrder;
    for (const op of ops) {
      if (op.op === 'item.upsert') {
        if (log && !isStreamingItem(op.item)) {
          this.core.stores.transcripts.append(this.entry.id, conv.id, {
            v: 1,
            at,
            op: 'upsert',
            item: op.item,
          });
        }
        lastOrder = Math.max(lastOrder, op.item.order);
      } else if (op.op === 'item.remove') {
        if (log) {
          this.core.stores.transcripts.append(this.entry.id, conv.id, {
            v: 1,
            at,
            op: 'remove',
            itemId: op.itemId,
          });
        }
      } else if (op.op === 'detail.patch') {
        if (op.patch.commands !== undefined && op.patch.commands !== null)
          this.saveCommands(op.patch.commands);
        // WP-70: every system/init reports the project's output style (from the next turn after a change).
        if (op.patch.init !== undefined && op.patch.init !== null)
          this.setOutputStyle(op.patch.init.outputStyle);
      }
    }
    this.observeOverview(ops);
    if (this.loading !== null) this.loading.buffer.push(...ops);
    else if (this.mirror !== null) this.mirror = applyToMirror(this.mirror, ops);
    if (lastOrder !== conv.lastOrder) {
      this.entry = withCurrentConversation(this.entry, (c) => ({ ...c, lastOrder }));
      this.touch();
    }
    // Phase 3: the derived fields follow the items (only with a mirror: it is (re)seeded on load).
    if (this.mirror !== null && this.loading === null) {
      const patch = this.trackDetail(ops);
      if (patch !== null) this.emit([{ op: 'detail.patch', patch }]);
    }
    // WP-71: only task-bearing items and the background list change what runs (no text delta).
    if (ops.some(touchesTasks)) this.updateRunningTasks();
    // WP-159: after lastOrder (a reset's window starts at the conversation's end).
    this.textQuestions.observe(ops);
  }

  /**
   * WP-65: the live activity follows the main-thread tool calls; a prompt typed in the Claude app
   * (Remote Control) or a decision answered there counts as "seen" at its time (section 1.2).
   */
  private observeOverview(ops: readonly SessionOp[]): void {
    let changed = false;
    for (const op of ops) {
      if (op.op === 'item.upsert') {
        changed = this.activityTracker.apply(op.item) || changed;
        if (op.item.kind === 'user_message' && op.item.source === 'remote') {
          this.markSeen(op.item.at);
          // WP-161 (§2 D): a prompt from the Claude app counts as the user's own.
          this.markAttended();
        }
      } else if (op.op === 'conversation.reset') {
        this.activityTracker.reset();
        changed = true;
      } else if (op.op === 'decision.resolved' && op.outcome.type === 'answered_elsewhere') {
        this.markSeen(op.at);
        this.markAttended();
      }
    }
    if (changed) this.updateActivity();
  }

  /** WP-65: the CLI's live sentence (`task_summary`, Remote Control only); null = it has none. */
  setActivitySentence(text: string | null): void {
    if (this.activityTracker.setSentence(text)) this.updateActivity();
  }

  /**
   * WP-65: the live activity to publish - null unless a turn runs; changes are throttled to one per
   * `activityMinMs` (the newest value follows), null and the first value go out at once.
   */
  updateActivity(): void {
    const next = this.facts.runState === 'working' && !this.removed ? this.activityTracker.current() : null;
    if (isDeepStrictEqual(next, this.activity)) {
      this.activityTimer?.cancel();
      this.activityTimer = null;
      return;
    }
    const now = this.core.now().getTime();
    const wait = this.activityChangedAt + this.core.options.activityMinMs - now;
    if (next === null || this.activity === null || wait <= 0) {
      this.activityTimer?.cancel();
      this.activityTimer = null;
      this.activity = next;
      this.activityChangedAt = now;
      this.publishSummary(false);
      return;
    }
    if (this.activityTimer !== null) return;
    this.activityTimer = this.core.timers.setTimeout(() => {
      this.activityTimer = null;
      this.updateActivity();
    }, wait);
  }

  /**
   * WP-71: `runningTasks` of the summary – the task model of `@shared/tasks` (the one count of task
   * panel and header) over the mirror's items and background list. Only while a process runs;
   * without one null at once. Recounted at most once per `runningTasksMinMs` (the first change at
   * once, later ones together after the pause); a summary goes out only when the result changed.
   */
  updateRunningTasks(): void {
    if (this.loading !== null) return; // the finished load counts again
    const view = this.mirror;
    if (this.runtime === null || view === null || this.removed) {
      this.runningTasksTimer?.cancel();
      this.runningTasksTimer = null;
      this.setRunningTasks(null);
      return;
    }
    const now = this.core.now().getTime();
    const wait = this.runningTasksCountedAt + this.core.options.runningTasksMinMs - now;
    if (wait > 0) {
      this.runningTasksTimer ??= this.core.timers.setTimeout(() => {
        this.runningTasksTimer = null;
        this.updateRunningTasks();
      }, wait);
      return;
    }
    this.runningTasksCountedAt = now;
    const rows = buildTaskRows(taskSourceItems(view.items), view.detail.backgroundTasks);
    this.setRunningTasks(summarizeRunningTasks(rows));
  }

  private setRunningTasks(next: RunningTasks | null): void {
    if (isDeepStrictEqual(next, this.runningTasks)) return;
    this.runningTasks = next;
    this.publishSummary(false);
  }

  /** WP-70: the output style reported by the CLI (init, initializationResult) or just set. */
  setOutputStyle(style: string | null): void {
    if (style === null || style === this.outputStyle || this.removed) return;
    this.outputStyle = style;
    this.publishSummary(false);
  }

  /** WP-70: `initializationResult` of a (re)started process – the list to the detail, the style to the summary. */
  setOutputStyles(styles: { current: string | null; available: string[] }): void {
    if (this.removed) return;
    if (styles.available.length > 0 && !isDeepStrictEqual(styles.available, this.availableOutputStyles)) {
      this.availableOutputStyles = [...styles.available];
      this.emit([{ op: 'detail.patch', patch: { availableOutputStyles: [...styles.available] } }]);
    }
    this.setOutputStyle(styles.current);
  }

  /** WP-65: the turn ended - activity off; the next turn starts without the old sentence/tools. */
  endTurnActivity(): void {
    this.activityTracker.reset();
    this.updateActivity();
  }

  /**
   * WP-65: the CLI's summary of the latest turn (post_turn_summary) - replaces any summary; the
   * fallback of this turn stays out.
   */
  setClaudeTurnSummary(text: string, category: string | null, needsAction: boolean): void {
    this.turnSummaryFromClaude = true;
    const at = this.core.now().toISOString();
    this.patch((e) => ({ ...e, turnSummary: { source: 'claude', text, category, needsAction, at } }));
  }

  /**
   * WP-65: end of a real (non-synthetic) turn - without a summary of the CLI the first meaningful
   * line of the answer (successful turns only; errors and interrupts show their state instead).
   */
  finishTurnSummary(outcome: 'success' | 'error' | 'interrupted', answer: string | null): void {
    const fromClaude = this.turnSummaryFromClaude;
    this.turnSummaryFromClaude = false;
    if (fromClaude || outcome !== 'success') return;
    const text = fallbackSummary(answer);
    if (text === null) return;
    const at = this.core.now().toISOString();
    this.patch((e) => ({
      ...e,
      turnSummary: { source: 'parallax', text, category: null, needsAction: false, at },
    }));
  }

  /** WP-65 (section 1.2): the session was seen at `at` (presence ended, answered in the app); never backwards. */
  markSeen(at: string): void {
    if (this.removed) return;
    const current = this.entry.lastSeenAt;
    if (current !== null && Date.parse(current) >= Date.parse(at)) return;
    this.patch((e) => ({ ...e, lastSeenAt: at }));
  }

  /**
   * WP-161 (§2 D): the user took part in this scheduled run (a decision or questions in text, an own
   * prompt or answer, an own command) – Parallax never stops it for the plan's maximum run time.
   */
  markAttended(): void {
    if (this.removed || this.entry.scheduledRun === null || this.entry.scheduledRun.attended) return;
    this.patch((e) =>
      e.scheduledRun === null ? e : { ...e, scheduledRun: { ...e.scheduledRun, attended: true } },
    );
  }

  /** `todos` / `planFile` after these ops; the changed fields as patch, else null. */
  private trackDetail(ops: readonly SessionOp[]): Partial<DetailFields> | null {
    const before = this.detail.current();
    let changed = false;
    for (const op of ops) {
      if (op.op === 'conversation.reset') {
        changed = this.detail.reset() || changed;
      } else if (op.op === 'item.upsert' && op.item.kind === 'tool_call') {
        changed = this.detail.apply(op.item, this.detailContext()) || changed;
      } else if (op.op === 'decision.upsert' && op.decision.kind === 'plan' && op.decision.state === 'open') {
        changed = this.detail.planDecision(op.decision.planFilePath) || changed;
      }
    }
    if (!changed) return null;
    const after = this.detail.current();
    const patch: Partial<DetailFields> = {};
    if (!isDeepStrictEqual(before.todos, after.todos)) patch.todos = after.todos;
    if (!isDeepStrictEqual(before.planFile, after.planFile)) patch.planFile = after.planFile;
    return Object.keys(patch).length === 0 ? null : patch;
  }

  private detailContext(): DetailContext {
    return { planFilePath: this.broker.latestPlanFilePath(), planMode: this.entry.permissionMode === 'plan' };
  }

  /** The derived fields of the current conversation (fresh-context prompt: the known plan file). */
  detailFields(): DetailFields {
    return this.detail.current();
  }

  /**
   * Seeds the tracker when a mirror is built: the items of the current conversation (in order),
   * then the ops published while it was read. Rule (a) uses the newest plan decision of now; rule
   * (b) the current mode (the mode of past writes is not recorded – an approximation, WP-51 §2).
   */
  private seedDetail(items: readonly TranscriptItem[], buffer: readonly SessionOp[]): DetailFields {
    this.detail.reset();
    const context = this.detailContext();
    const sorted = [...items].sort((a, b) => a.order - b.order);
    for (const item of sorted) if (item.kind === 'tool_call') this.detail.apply(item, context);
    this.trackDetail(buffer);
    return this.detail.current();
  }

  /** Items for the seed: a longer tail than the view's when the view was cut (a task list may start earlier). */
  private async detailSeedItems(read: {
    items: TranscriptItem[];
    hasEarlier: boolean;
    imported: TranscriptItem[];
  }) {
    if (read.imported.length > 0) return read.imported;
    if (!read.hasEarlier) return read.items;
    try {
      const tail = await this.core.stores.transcripts.readTail(
        this.entry.id,
        this.conversationId(),
        DETAIL_SEED_ITEMS,
      );
      return tail.items;
    } catch (error) {
      this.core.log.debug({ err: error, entryId: this.entry.id }, 'detail seed: longer tail unreadable');
      return read.items;
    }
  }

  /** Engine-made `system/error` item (`px:` id, order = lastOrder + 1) – only without a live normalizer. */
  addSystemError(error: ErrorPayload): void {
    const conv = this.conversation();
    const order = conv.lastOrder + 1;
    const item: TranscriptItem = {
      id: `px:${conv.id}:${String(order)}`,
      order,
      at: this.core.now().toISOString(),
      parentToolUseId: null,
      kind: 'system',
      event: 'error',
      error,
    };
    this.emit([{ op: 'item.upsert', item }]);
  }

  /**
   * ADR-104: engine-made `system/handoff` item (`px:` id, order = lastOrder + 1) – handed off to the
   * external console or returned from it (`importedItems` = turns taken over from the console).
   */
  addHandoffItem(phase: 'external' | 'returned', importedItems: number): void {
    const conv = this.conversation();
    const order = conv.lastOrder + 1;
    const item: TranscriptItem = {
      id: `px:${conv.id}:${String(order)}`,
      order,
      at: this.core.now().toISOString(),
      parentToolUseId: null,
      kind: 'system',
      event: 'handoff',
      phase,
      importedItems,
    };
    this.emit([{ op: 'item.upsert', item }]);
  }

  private saveCommands(commands: readonly SlashCommandInfo[]): void {
    try {
      this.core.stores.commandCatalogs.save(this.entry.id, commands);
    } catch (error) {
      this.core.reportError(error, 'commandCatalogs.save');
    }
  }

  // ---- WP-77: the synchronized draft (ADR-210) ----

  /**
   * Reads the stored draft (server start; again before a view or a new draft when that failed, WP-167).
   * Rejects while the file is unreadable: unknown is not "no draft" and is never written back.
   */
  async loadDraft(): Promise<void> {
    const store = this.core.stores.drafts;
    if (store === null) return;
    const retry = this.draftUnread;
    this.draftUnread = true;
    const draft = await store.load(this.entry.id);
    // Read by another call meanwhile (what came after it wins).
    if (this.draftKnown || this.removed) return;
    this.draftUnread = false;
    this.restoreDraft(draft);
    const done = draft !== null && this.sentWhileUnread.has(draft.text.trim());
    this.sentWhileUnread.clear();
    if (done) {
      this.setDraft(null);
      return;
    }
    if (!retry || draft === null) return;
    this.emit([{ op: 'detail.patch', patch: { draft } }]);
    this.publishSummary(false);
  }

  /**
   * After a prompt went out (or was scheduled): the draft it came from is done; a newer one stays.
   * `draftAtSend` 'unread' = it could not be read then: the same text is done, now or when it is read.
   */
  draftSent(draftAtSend: Draft | 'unread' | null, text: string): void {
    if (this.draftUnread) this.sentWhileUnread.add(text.trim());
    else if (
      draftAtSend === 'unread' ? this.draft?.text.trim() === text.trim() : this.draft === draftAtSend
    ) {
      this.setDraft(null);
    }
  }

  /** Before a new draft: the stored one is known (else the command fails and nothing is overwritten). */
  get draftKnown(): boolean {
    return !this.draftUnread;
  }

  /** Server start: the stored draft (no op, no write – the first summary and view carry it). */
  restoreDraft(draft: Draft | null): void {
    this.draft = draft;
    if (draft !== null) this.draftRev = Math.max(this.draftRev, draft.rev);
  }

  /** The `rev` of the next accepted draft (old rev + 1, also after a cleared draft; else 1). */
  nextDraftRev(): number {
    this.draftRev += 1;
    return this.draftRev;
  }

  /**
   * Replaces the draft (null clears it): store (debounced), `detail.patch {draft}` to every window,
   * `summary.hasDraft`. Clearing an empty draft changes nothing.
   */
  setDraft(draft: Draft | null): void {
    if (this.removed || (draft === null && this.draft === null)) return;
    this.restoreDraft(draft);
    try {
      this.core.stores.drafts?.save(this.entry.id, draft);
    } catch (error) {
      this.core.reportError(error, 'drafts.save');
    }
    this.emit([{ op: 'detail.patch', patch: { draft } }]);
    this.publishSummary(false);
  }

  /** `detail.patch {queue}` + `queue_changed` after every queue change (§3.5.7). */
  publishQueue(): void {
    this.emit([{ op: 'detail.patch', patch: { queue: this.queue.list() } }]);
    this.reduce({ type: 'queue_changed', count: this.queue.count() });
    // WP-159: answers whose prompt left the queue undelivered are sendable again.
    this.textQuestions.queueChanged();
  }

  // ---- questions in text (WP-159, ADR-311) ----

  /** The newest items of the current conversation for the tracker: the mirror, else the log's end. */
  private async textQuestionItems(): Promise<TextQuestionItemPage> {
    if (this.loading !== null) await this.loading.promise.catch(() => undefined);
    const mirror = this.mirror;
    if (mirror !== null && mirror.conversationId === this.conversationId()) {
      return { items: mirror.items, hasEarlier: mirror.hasEarlier };
    }
    return this.core.stores.transcripts.readTail(this.entry.id, this.conversationId(), TEXT_QUESTION_TAIL);
  }

  /** The tracker's list → open views (`detail.patch`), registry cache, fact `openTextQuestions`. */
  private publishTextQuestions(questions: readonly TextQuestion[]): void {
    if (this.removed) return;
    if (this.mirror !== null || this.loading !== null) {
      this.emit([{ op: 'detail.patch', patch: { textQuestions: [...questions] } }]);
    }
    const count = openTextQuestionCount(questions);
    const preview = textQuestionPreview(questions);
    if (this.entry.openTextQuestions !== count || this.entry.textQuestionPreview !== preview) {
      this.patch((e) => ({ ...e, openTextQuestions: count, textQuestionPreview: preview }));
    }
    this.reduce({ type: 'text_questions_changed', count });
  }

  // ---- facts ----

  reduce(event: StatusEvent): void {
    // Shutdown: the last state stays persisted (e.g. working → interrupted after the restart).
    if (this.core.shuttingDown()) return;
    const prev = this.facts;
    const next = this.core.reduceStatus(prev, event, this.core.now(), {
      viewedByVisibleClient: this.viewedByVisibleClient,
      sessionStateSeen: this.runtime?.sessionStateSeen ?? false,
    });
    if (next === prev) return;
    this.facts = next;
    if (this.entry.lastRunState !== next.runState || this.entry.unread !== next.unread) {
      this.entry = { ...this.entry, lastRunState: next.runState, unread: next.unread };
    }
    this.touch(true);
    // WP-65: the live activity exists only while working (set at the turn start, cleared after).
    if (prev.runState !== next.runState) this.updateActivity();
    this.core.factsChanged(this, prev, next);
  }

  // ---- entry changes, persistence, summary ----

  patch(change: (entry: Entry) => Entry): void {
    const next = change(this.entry);
    if (next === this.entry) return;
    const archived = next.archived && !this.entry.archived;
    this.entry = next;
    this.touch();
    // CR2: an archived entry needs no HEAD watch.
    if (archived) this.releaseUnwantedHeadWatch();
  }

  setLastError(error: ErrorPayload | null): void {
    if (error === null) {
      if (this.entry.lastError !== null) this.patch((e) => ({ ...e, lastError: null }));
      return;
    }
    this.patch((e) => ({ ...e, lastError: { ...error, at: this.core.now().toISOString() } }));
  }

  /** Gauge from getContextUsage (sdk) or the estimate during the turn (C.1, F.12). */
  setContext(gauge: ContextGauge): void {
    if (gauge.source === 'sdk') this.lastSdkMaxTokens = gauge.maxTokens;
    this.patch((e) => ({ ...e, context: gauge, contextPct: Math.round(gauge.percentage) }));
  }

  /** Persist + summary, coalesced per microtask (one registry write per normalizer output). */
  touch(urgent = false): void {
    this.dirty = true;
    this.urgent ||= urgent;
    if (this.flushQueued) return;
    this.flushQueued = true;
    queueMicrotask(() => {
      this.flush();
    });
  }

  flush(): void {
    this.flushQueued = false;
    // WP-63: a removed entry is never written back (registry) nor published again.
    if (!this.dirty || this.removed) return;
    this.dirty = false;
    const urgent = this.urgent;
    this.urgent = false;
    try {
      this.core.stores.registry.upsert(this.entry);
    } catch (error) {
      this.core.reportError(error, 'registry.upsert');
    }
    this.publishSummary(urgent);
  }

  summary(): SessionSummary {
    return summaryOf(this.entry, this.facts, {
      externalRunning: this.externalRunning,
      remote: this.remote,
      activity: this.activity,
      outputStyle: this.outputStyle,
      runningTasks: this.runningTasks,
      hasDraft: this.draft !== null,
      worktreeSetup: this.worktreeSetup,
    });
  }

  /** WP-111: the worktree's creation/setup state (summary); null = none. */
  setWorktreeSetup(next: WorktreeSetup | null): void {
    if (isDeepStrictEqual(next, this.worktreeSetup)) return;
    this.worktreeSetup = next;
    this.touch(true);
  }

  /** WP-111: the start prompt of `session.create` while the worktree's setup runs (or failed); null = none. */
  get heldStart(): HeldStart | null {
    return this.held;
  }

  /** WP-151: holds (or drops) the start prompt; `Entry.pendingStart` keeps it across a restart. */
  setHeldStart(next: HeldStart | null): void {
    this.held = next;
    const pendingStart = next === null ? null : pendingStartOf(next);
    this.patch((e) => (e.pendingStart === null && pendingStart === null ? e : { ...e, pendingStart }));
  }

  /** The held start prompt, dropped (also from `Entry.pendingStart`); null = none. */
  takeHeldStart(): HeldStart | null {
    const held = this.held;
    if (held !== null || this.entry.pendingStart !== null) this.setHeldStart(null);
    return held;
  }

  // ---- review comments (WP-111, ADR-254) ----

  /**
   * The stored comments (loaded once). Rejects while the file is unreadable (WP-167): a change built on
   * an empty list would overwrite the stored ones. The next call reads again.
   */
  reviewList(): Promise<ReviewComment[]> {
    if (this.review !== null) return Promise.resolve(this.review);
    const store = this.core.stores.review;
    if (store === undefined) {
      this.review = [];
      return Promise.resolve(this.review);
    }
    this.reviewLoading ??= store.load(this.entry.id).then(
      (loaded) => {
        this.reviewLoading = null;
        // A change during the load came first (it wins).
        this.review ??= loaded;
        // WP-167: an open view was built without them.
        if (this.reviewUnread && this.review.length > 0) {
          this.emit([{ op: 'review.upsert', comments: [...this.review] }]);
        }
        this.reviewUnread = false;
        return this.review;
      },
      (error: unknown) => {
        this.reviewLoading = null;
        this.reviewUnread = true;
        this.core.log.warn({ err: error, entryId: this.entry.id }, 'review comments unreadable');
        throw commandError('INTERNAL_ERROR', { reason: 'review_unreadable' });
      },
    );
    return this.reviewLoading;
  }

  /** New list: saved (debounced) and published with `ops` (review.upsert/review.remove). */
  setReview(next: ReviewComment[], ops: readonly SessionOp[]): void {
    this.review = next;
    this.core.stores.review?.save(this.entry.id, next);
    this.emit(ops);
  }

  /** WP-64: next live Remote Control state – summary, and the idle sleep when the bridge came or went. */
  setRemote(next: RemoteState): void {
    if (isDeepStrictEqual(next, this.remote)) return;
    const wasActive = isRemoteControlActive(this.remote.state);
    this.remote = next;
    this.touch();
    for (const listener of [...this.remoteListeners]) listener();
    if (wasActive !== isRemoteControlActive(next.state)) this.core.considerSleep(this);
  }

  nextRemoteGeneration(): number {
    this.remoteGeneration += 1;
    return this.remoteGeneration;
  }

  publishSummary(urgent: boolean): void {
    const summary = this.summary();
    if (this.lastSummary !== null && isDeepStrictEqual(summary, this.lastSummary)) return;
    this.lastSummary = summary;
    this.core.publisher().publishSummary(summary, urgent);
  }

  // ---- mirror / loadView (§3.5.11) ----

  /**
   * WP-159: the "questions in text" are loaded before the view goes out (their `detail.patch` reaches
   * the mirror, so the view holds every op published so far).
   */
  async loadView(): Promise<SessionViewState> {
    // WP-167: what could not be read before is tried again (its op reaches the mirror, too).
    if (this.draftUnread) await this.loadDraft().catch(() => undefined);
    if (this.reviewUnread) await this.reviewList().catch(() => undefined);
    const view = this.mirror ?? (await this.ensureMirror());
    if (this.textQuestions.loaded) return view;
    await this.textQuestions.ensureLoaded();
    return this.mirror ?? this.ensureMirror();
  }

  /** Builds the mirror from the log (+ history fallback); ops meanwhile go to the buffer. */
  ensureMirror(): Promise<SessionViewState> {
    if (this.mirror !== null) return Promise.resolve(this.mirror);
    if (this.loading !== null) return this.loading.promise;
    const buffer: SessionOp[] = [];
    const promise = (async () => {
      try {
        const [read, commands, review] = await Promise.all([
          readMirrorItems(this.entry, {
            transcripts: this.core.stores.transcripts,
            backend: this.core.backend,
            claude: this.core.claude,
            normalizeHistory: this.core.normalizer.normalizeHistory,
            storeBlob: (data, mediaType, name) => this.core.stores.blobs.put(data, mediaType, name),
            now: this.core.now,
            onHistoryError: (error) => {
              this.core.log.warn({ err: error, entryId: this.entry.id }, 'history import failed');
            },
          }),
          // ADR-108: the menu of a dormant entry comes from the cache (readiness replaces it).
          this.core.stores.commandCatalogs.load(this.entry.id).catch((error: unknown) => {
            this.core.log.debug({ err: error, entryId: this.entry.id }, 'command cache unreadable');
            return null;
          }),
          // WP-111 (ADR-254): the review comments belong to the entry (every conversation).
          this.reviewList().catch((): ReviewComment[] => []),
        ]);
        if (read.imported.length > 0) this.importHistory(read.imported);
        const seedItems = await this.detailSeedItems(read);
        // The base is built now (current broker, queue, conversations); ops published while
        // reading are applied on top – the view contains every op published so far (WP-10 Nr. 5).
        const built = baseView({
          entry: this.entry,
          items: read.items,
          hasEarlier: read.hasEarlier,
          decisions: [...this.broker.expired(), ...this.broker.open()],
          models: catalogOrFallback(this.core.models(this.entry.profileId)).options,
          commands,
          queue: this.queue.list(),
          latestPlanVersion: this.broker.latestPlanVersion(),
          availableOutputStyles: this.availableOutputStyles,
          draft: this.draft,
          laterPrompts: this.laterPrompts.map(laterPromptViewOf),
        });
        // WP-159: the "questions in text" known so far (the tracker's load patches them).
        const base: SessionViewState = {
          ...built,
          detail: { ...built.detail, review: [...review], textQuestions: this.textQuestions.list() },
        };
        // Phase 3: todos/planFile derived from the items (the base view carries them; no op).
        const { todos, planFile } = this.seedDetail(seedItems, buffer);
        const applied = applyToMirror(base, buffer);
        const view: SessionViewState = { ...applied, detail: { ...applied.detail, todos, planFile } };
        this.mirror = view;
        return view;
      } finally {
        this.loading = null;
      }
    })();
    this.loading = { buffer, promise };
    // WP-66: after the load (the ops then reach the mirror, not the discarded buffer).
    promise.then(
      (view) => {
        this.repairStaleSideQuestions(view.items);
        // WP-71: ops that arrived while loading went to the buffer – count with the full view.
        this.updateRunningTasks();
      },
      () => undefined,
    );
    return promise;
  }

  /**
   * WP-66: a side question still `pending` in the log although no request runs (the server stopped
   * without ending it) ends `failed` – never a card that waits forever.
   */
  repairStaleSideQuestions(items: readonly TranscriptItem[]): void {
    const ops: SessionOp[] = items.flatMap((item): SessionOp[] =>
      item.kind === 'side_question' && item.status === 'pending' && !this.sideQuestions.has(item.id)
        ? [
            {
              op: 'item.upsert',
              item: {
                ...item,
                status: 'failed',
                retry: null,
                error: makeError('SESSION_NOT_RUNNING', { entryId: this.entry.id, reason: 'restart' }),
              },
            },
          ]
        : [],
    );
    if (ops.length > 0) this.emit(ops);
  }

  /** A mirror without log items (the log could not be read; the session still needs one). */
  emptyMirror(): SessionViewState {
    const view = baseView({
      entry: this.entry,
      items: [],
      hasEarlier: this.conversation().lastOrder > 0,
      decisions: [...this.broker.expired(), ...this.broker.open()],
      models: catalogOrFallback(this.core.models(this.entry.profileId)).options,
      commands: null,
      queue: this.queue.list(),
      latestPlanVersion: this.broker.latestPlanVersion(),
      availableOutputStyles: this.availableOutputStyles,
      draft: this.draft,
      laterPrompts: this.laterPrompts.map(laterPromptViewOf),
    });
    this.detail.reset();
    this.mirror = {
      ...view,
      detail: { ...view.detail, review: [...(this.review ?? [])], textQuestions: this.textQuestions.list() },
    };
    return this.mirror;
  }

  /** Cache eviction (B): without process and subscribers the mirror is dropped. */
  dropMirrorIfUnused(): void {
    if (this.runtime === null && this.subscribers === 0 && this.loading === null) this.mirror = null;
  }

  /** One-time import of the Claude history into the log (A.3). */
  private importHistory(items: readonly TranscriptItem[]): void {
    const conv = this.conversation();
    const at = this.core.now().toISOString();
    let lastOrder = conv.lastOrder;
    for (const item of items) {
      this.core.stores.transcripts.append(this.entry.id, conv.id, { v: 1, at, op: 'upsert', item });
      lastOrder = Math.max(lastOrder, item.order);
    }
    this.core.log.info({ entryId: this.entry.id, items: items.length }, 'transcript imported from history');
    if (lastOrder !== conv.lastOrder) {
      this.entry = withCurrentConversation(this.entry, (c) => ({ ...c, lastOrder }));
      this.touch();
    }
  }

  findToolCall(toolUseId: string): ToolCallItem | null {
    return findToolCallIn(this.mirror, toolUseId);
  }

  /** Broker → normalizer (tool call status/ref) → emit; no-op without a live normalizer. */
  attachDecision(toolUseId: string, ref: ToolDecisionRef): void {
    const rt = this.runtime;
    if (!rt?.alive) return;
    this.emit(rt.normalizer.attachDecision(toolUseId, ref).ops);
  }

  /** Plan approveModes offer `auto` only if the current model supports it (C.4). */
  private supportsAutoMode(): boolean {
    const catalog = this.core.models(this.entry.profileId);
    return (
      // WP-73: without a model setting the entry runs on what Claude's settings name.
      currentModelOption(catalog, this.entry.modelSetting ?? this.entry.claudeModel, this.entry.lastModel)
        ?.supportsAutoMode ?? false
    );
  }

  // ---- timers and background queries of a running process ----

  cancelRetry(): void {
    this.retryTimer?.cancel();
    this.retryTimer = null;
  }

  /** Timers of a running process (context refresh, idle sleep) – not the retry of a crashed one. */
  cancelProcessTimers(): void {
    this.contextTimer?.cancel();
    this.contextTimer = null;
    this.sleepTimer?.cancel();
    this.sleepTimer = null;
    this.sleepSince = null;
    this.titleTimer?.cancel();
    this.titleTimer = null;
    this.activityTimer?.cancel();
    this.activityTimer = null;
    this.runningTasksTimer?.cancel();
    this.runningTasksTimer = null;
  }

  /** After a non-synthetic turn: AI-title query, debounced (the CLI writes the title after the result). */
  scheduleAiTitle(): void {
    if (this.runtime === null || this.core.shuttingDown()) return;
    this.titleTimer?.cancel();
    this.titleTimer = this.core.timers.setTimeout(() => {
      this.titleTimer = null;
      void this.queryAiTitle();
    }, this.core.options.aiTitleDelayMs);
  }

  /** Every timer of the entry (shutdown): also the console check and a scheduled "continue". */
  cancelTimers(): void {
    this.cancelRetry();
    this.cancelProcessTimers();
    this.externalTimer?.cancel();
    this.externalTimer = null;
    this.continueTimer?.cancel();
    this.continueTimer = null;
    this.laterTimer?.cancel();
    this.laterTimer = null;
    this.stopHeadWatch();
  }

  /** After idle (C.1): one getContextUsage('summary'), debounced, at most one at a time. */
  scheduleContextRefresh(): void {
    if (this.runtime === null || this.core.shuttingDown()) return;
    this.contextTimer?.cancel();
    this.contextTimer = this.core.timers.setTimeout(() => {
      this.contextTimer = null;
      void this.refreshContext();
    }, this.core.options.contextRefreshDelayMs);
  }

  private async refreshContext(): Promise<void> {
    const rt = this.runtime;
    if (!rt?.alive) return;
    if (this.contextBusy) {
      this.contextAgain = true;
      return;
    }
    this.contextBusy = true;
    try {
      const raw = await rt.agent.getContextUsage('summary');
      const breakdown = this.core.normalizer.normalizeContextUsage(
        raw,
        { contextWindow: rt.launch.contextWindow, modelWindows: this.modelWindows },
        this.core.now(),
        'summary',
      );
      if (breakdown !== null && this.runtime === rt) this.setContext(gaugeOf(breakdown));
    } catch (error) {
      this.core.log.debug({ err: error, entryId: this.entry.id }, 'getContextUsage failed');
    } finally {
      this.contextBusy = false;
      if (this.contextAgain) {
        this.contextAgain = false;
        this.scheduleContextRefresh();
      }
    }
  }

  /**
   * After a non-synthetic turn (C.6, F.8): AI title via getSessionInfo, one at a time. Without a
   * running process (return from the external console, ADR-104) the caller passes the launch spec.
   */
  async queryAiTitle(launchSpec?: LaunchSpec): Promise<void> {
    const launch = launchSpec ?? this.runtime?.launch ?? null;
    const sessionId = currentSessionId(this.entry);
    if (launch === null || sessionId === null || this.titleBusy || !acceptsAiTitle(this.entry.titleSource))
      return;
    this.titleBusy = true;
    try {
      const info = await this.core.backend.getSessionInfo({
        sessionId,
        cwd: this.entry.cwd,
        launch,
      });
      if (currentSessionId(this.entry) !== sessionId) return;
      const title = aiTitleFrom(info, this.titleContext());
      if (title !== null) this.patch((e) => ({ ...e, title, titleSource: 'ai' }));
    } catch (error) {
      this.core.log.debug({ err: error, entryId: this.entry.id }, 'getSessionInfo failed');
    } finally {
      this.titleBusy = false;
    }
  }

  private titleContext(): Parameters<typeof aiTitleFrom>[1] {
    return {
      title: this.entry.title,
      titleSource: this.entry.titleSource,
      promptTitle: this.promptTitle,
      cwd: this.entry.cwd,
      carried: carriedTitles(this.entry.conversations),
    };
  }

  /** WP-130 (ADR-275): where the session works now – the CLI's worktree, else `cwd`. */
  get workingDir(): string {
    return effectiveCwd(this.entry);
  }

  /**
   * WP-130: an `ExitWorktree` call is under way – no HEAD watch in the worktree (Windows would keep the
   * CLI from deleting the folder) until it ends, the turn ends or the process ends.
   */
  setWorktreeExiting(exiting: boolean): void {
    if (this.worktreeExiting === exiting) return;
    this.worktreeExiting = exiting;
    if (exiting) this.stopHeadWatch();
  }

  /**
   * WP-130 (ADR-275): the CLI moved into a worktree (`dir`) or back (null). Persisted and published;
   * the HEAD watch lets go of the old folder and the branch is looked up in the new one.
   */
  setWorkDir(dir: string | null): void {
    if (this.entry.workDir === dir) return;
    this.core.log.info({ entryId: this.entry.id, inWorktree: dir !== null }, 'working directory changed');
    this.patch((e) => ({ ...e, workDir: dir }));
    this.stopHeadWatch();
    void this.refreshGitBranch();
  }

  /**
   * ADR-113: branch via `resolveExecutable('git')` (R1-04), one lookup at a time – after readiness,
   * at the end of every turn, every 60 s while a visible window shows the entry (also dormant: only
   * the cwd is needed) and on a focus change. Persisted in `Entry.gitBranch` (shown after a restart).
   * The PATH comes from the running process, else the last launch, else a fresh launch spec.
   */
  async refreshGitBranch(): Promise<void> {
    if (this.gitBusy || this.core.shuttingDown()) return;
    this.gitBusy = true;
    let dir = this.workingDir;
    try {
      await this.dropMissingWorkDir();
      dir = this.workingDir;
      const env = this.runtime?.launch.env ?? this.lastEnv ?? (await this.launchEnv());
      if (env === null || this.core.shuttingDown()) return;
      const found = await this.core.gitBranch(dir, env);
      // WP-130: the working directory changed meanwhile – the lookup of the new one follows.
      if (this.core.shuttingDown() || this.workingDir !== dir) return;
      const branch = found === null ? null : found.slice(0, GIT_BRANCH_CHARS);
      this.patch((e) => (e.gitBranch === branch ? e : { ...e, gitBranch: branch }));
      // WP-111: a repository → watch its HEAD while the entry is shown or runs.
      if (found !== null) this.ensureHeadWatch(env);
      else this.stopHeadWatch();
    } catch (error) {
      this.core.log.debug({ err: error, entryId: this.entry.id }, 'git branch lookup failed');
    } finally {
      this.gitBusy = false;
      if (this.workingDir !== dir && !this.removed) void this.refreshGitBranch();
    }
  }

  /**
   * WP-130 (ADR-275): the CLI's worktree is gone (removed outside a turn, `git worktree remove` in a
   * Bash call) – the session works in its start folder again. Only a definite verdict of `checkCwd`
   * (missing, no folder, unsafe path) counts; any other error keeps the working directory.
   */
  private async dropMissingWorkDir(): Promise<void> {
    const workDir = this.entry.workDir;
    if (workDir === null) return;
    try {
      await this.core.checkCwd(workDir);
      return;
    } catch (error) {
      if (!(error instanceof CommandError)) throw error;
    }
    if (this.entry.workDir !== workDir || this.removed) return;
    this.core.log.info({ entryId: this.entry.id }, 'worktree gone, back to the start folder');
    this.patch((e) => ({ ...e, workDir: null }));
    this.stopHeadWatch();
  }

  /** WP-111: the HEAD watch is worth its handle – not removed or archived, and running or shown. */
  private wantsHeadWatch(): boolean {
    return (
      !this.removed &&
      !this.entry.archived &&
      !this.worktreeExiting &&
      !this.core.shuttingDown() &&
      (this.runtime !== null || this.viewedByVisibleClient || this.subscribers > 0)
    );
  }

  /** WP-111: starts the HEAD watch of the cwd (once; the folder changed → a new one). */
  private ensureHeadWatch(env: Record<string, string>): void {
    if (!this.wantsHeadWatch()) {
      this.stopHeadWatch();
      return;
    }
    if (this.headWatch !== null || this.headWatchStarting) return;
    this.headWatchStarting = true;
    const cwd = this.workingDir;
    // Like `gitEnv`: without a PATH (a launch spec without one) the server's neutral environment.
    const watchEnv = getEnvVar(env, 'PATH') !== undefined ? env : { ...guiEnvironment(), ...env };
    void watchGitHead(cwd, watchEnv, () => {
      if (!this.wantsHeadWatch() || this.workingDir !== cwd) {
        this.stopHeadWatch();
        return;
      }
      void this.refreshGitBranch();
    })
      .then((watch) => {
        if (
          watch !== null &&
          (this.headWatch !== null || !this.wantsHeadWatch() || this.workingDir !== cwd)
        ) {
          watch.close();
          return;
        }
        this.headWatch = watch;
      })
      .finally(() => {
        this.headWatchStarting = false;
      });
  }

  stopHeadWatch(): void {
    this.headWatch?.close();
    this.headWatch = null;
  }

  /** CR2: stops the HEAD watch once it is no longer wanted (a starting one checks on its own). */
  private releaseUnwantedHeadWatch(): void {
    if (this.headWatch !== null && !this.wantsHeadWatch()) this.stopHeadWatch();
  }

  /** WP-111/CR2: a HEAD watch runs for this entry (tests). */
  get watchingHead(): boolean {
    return this.headWatch !== null;
  }

  /**
   * WP-111: the environment of git calls for this entry – the PATH of the running process, else of the
   * last launch, else of a fresh launch spec; without a PATH the server's (neutral) environment.
   */
  async gitEnv(): Promise<Record<string, string>> {
    const env = this.runtime?.launch.env ?? this.lastEnv ?? (await this.launchEnv()) ?? {};
    if (getEnvVar(env, 'PATH') !== undefined) return env;
    return { ...guiEnvironment(), ...env };
  }

  /** Env of a fresh launch spec (dormant entry without an earlier launch); null if it fails. */
  private async launchEnv(): Promise<Record<string, string> | null> {
    try {
      const launch = await this.core.claude.launchSpecFor(this.entry.profileId, this.entry.id);
      this.lastEnv = launch.env;
      return launch.env;
    } catch (error) {
      this.core.log.debug({ err: error, entryId: this.entry.id }, 'no launch env for the git lookup');
      return null;
    }
  }

  /** Start failure without a process (§3.5.3 Nr. 2): error facts, px item, lastError. */
  failStart(error: ErrorPayload): void {
    this.reduce({ type: 'process_starting' });
    this.reduce({ type: 'process_exit', expected: false, error });
    this.addSystemError(error);
    this.setLastError(error);
  }
}

/** `Entry.gitBranch` max length (entrySchema). */
const GIT_BRANCH_CHARS = 200;

/** Items read to seed `todos`/`planFile` when the view's tail was cut (WP-51). */
export const DETAIL_SEED_ITEMS = 1000;

/** WP-159: items of a dormant entry's log end the "questions in text" tracker reads first. */
const TEXT_QUESTION_TAIL = 250;

/** ContextBreakdown → the gauge fields stored on the entry (WP-63: with the autocompact threshold). */
export function gaugeOf(breakdown: ContextBreakdown): ContextGauge {
  return {
    percentage: breakdown.percentage,
    totalTokens: breakdown.totalTokens,
    maxTokens: breakdown.maxTokens,
    source: breakdown.source,
    model: breakdown.model,
    at: breakdown.at,
    autoCompactThreshold: breakdown.autoCompactThreshold,
    isAutoCompactEnabled: breakdown.isAutoCompactEnabled,
  };
}

/** `ErrorPayload` of a thrown value (CommandError → its payload, others → fallback). */
export function errorPayloadOf(error: unknown, fallback: ErrorPayload): ErrorPayload {
  return error instanceof CommandError ? error.error : fallback;
}

/** English message of a thrown value (logs and `ErrorPayload.message` only, never shown). */
export function errorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 2000);
}

/** CommandError(code, params) shortcut. */
export function commandError(
  code: Parameters<typeof makeError>[0],
  params: Parameters<typeof makeError>[1] = {},
): CommandError {
  return new CommandError(makeError(code, params));
}

/** Commands of one entry (everything but the host-wide ones). */
export type EntryCommand = Exclude<
  Command,
  { name: 'session.create' | 'settings.update' | 'server.shutdown' | HostCommandName }
>;
export type EntryCommandName = EntryCommand['name'];

/** WP-30 §4.12: an archived entry is read-only until it is restored. */
export const ARCHIVED_ALLOWED: ReadonlySet<EntryCommandName> = new Set<EntryCommandName>([
  'session.setArchived',
  'session.setPinned',
  'session.rename',
  'transcript.loadEarlier',
  'session.consoleCommand',
  // Phase 3 (WP-50 §4.12): reading stored plan versions is harmless.
  'plan.list',
  'plan.read',
  // WP-63: "Clean up archive" removes archived entries from Parallax.
  'session.remove',
  // WP-69: reading a subagent's transcript file changes nothing.
  'session.subagentTranscript',
  // WP-77 (ADR-210): the draft belongs to Parallax, not to the Claude session.
  'session.setDraft',
  // WP-110 (F6): the unread mark is Parallax's own.
  'session.setUnread',
  // WP-159 (§5.1): answers to "questions in text" are Parallax's own, like the draft.
  'textQuestions.update',
  'textQuestions.dismissMany',
  'textQuestions.addPassage',
]);

/** WP-30 §4.12: open in an external console – never a second writer on the Claude session. */
export const EXTERNAL_ALLOWED: ReadonlySet<EntryCommandName> = new Set<EntryCommandName>([
  'transcript.loadEarlier',
  'session.reclaim',
  'session.consoleCommand',
  'session.setPinned',
  'session.rename',
  'plan.list',
  'plan.read',
  // WP-63: Parallax forgets the entry; the console keeps the Claude session (nothing is written).
  'session.remove',
  // WP-69: only reads the CLI's subagent transcript (no second writer).
  'session.subagentTranscript',
  // WP-77: the draft is Parallax's own (the console never sees it).
  'session.setDraft',
  // WP-110 (F6): the unread mark is Parallax's own.
  'session.setUnread',
  // WP-159: answers to "questions in text" are Parallax's own (the console never sees them).
  'textQuestions.update',
  'textQuestions.dismissMany',
  'textQuestions.addPassage',
  // WP-161: discard or take back a message scheduled for later (its `sendNow` answers SESSION_EXTERNAL).
  'session.laterPrompt',
]);

/** The entry is handed off to an external console (recorded, or its status says so). */
export function isExternal(s: EntryState): boolean {
  return s.entry.external !== null || s.facts.runState === 'external';
}

/**
 * The gates of WP-30 §4.12: external → only `EXTERNAL_ALLOWED` (SESSION_EXTERNAL), archived → only
 * `ARCHIVED_ALLOWED` (SESSION_ARCHIVED). Checked when a command arrives AND again inside the
 * lifecycle lock (R4-01): a command that waited for the lock while `openExternal` or the archiving
 * ran must not continue past the gate it passed before.
 */
export function assertEntryGate(s: EntryState, name: EntryCommandName): void {
  // WP-63: removed while the command waited for the lifecycle lock.
  if (s.removed) throw commandError('ENTRY_NOT_FOUND', { entryId: s.id });
  if (isExternal(s) && !EXTERNAL_ALLOWED.has(name)) {
    throw commandError('SESSION_EXTERNAL', { entryId: s.id });
  }
  if (s.entry.archived && !ARCHIVED_ALLOWED.has(name)) {
    throw commandError('SESSION_ARCHIVED', { entryId: s.id });
  }
}

/** WP-123: what a command gets that an emergency stop overtook. */
export function stoppedError(entryId: EntryId): ErrorPayload {
  return makeError('SESSION_NOT_RUNNING', { entryId, reason: 'stopped' });
}

/** WP-123: throws when an emergency stop came since `since` (the arrival of the command, timer …). */
export function assertNotStopped(core: EngineCore, since: StopEpoch, entryId: EntryId): void {
  if (core.stopEpoch() !== since) throw new CommandError(stoppedError(entryId));
}

/**
 * WP-30 §4.12 "ohne Arbeit" (archive, switch, console): no start/turn running, no open decision,
 * nothing queued, no background task. Call inside the lifecycle lock (no start in between).
 */
export function assertWithoutWork(s: EntryState): void {
  const f = s.facts;
  if (
    f.runState === 'starting' ||
    f.runState === 'working' ||
    openDecisionCount(f) > 0 ||
    s.queue.count() > 0 ||
    f.queuedPrompts > 0 ||
    f.backgroundTasks > 0
  ) {
    throw commandError('SESSION_BUSY', { entryId: s.id });
  }
}
