/** Defaults and bounds of the session engine (split from manager.ts in WP-167). */
import type { EntryState, SessionManagerOptions } from '../entryState';
import { DEFAULT_AUTO_RETRY } from '../retry';

export const DEFAULT_SESSION_MANAGER_OPTIONS: SessionManagerOptions = {
  autoRetry: DEFAULT_AUTO_RETRY,
  contextRefreshDelayMs: 250,
  shutdownTimeoutMs: 15_000,
  orphanShutdownWaitMs: 2_000,
  // R4-03: below the frame's 20-s bound of the whole engine shutdown (launcher/shutdown.ts).
  lifecycleShutdownWaitMs: 10_000,
  gitRefreshMs: 60_000,
  aiTitleDelayMs: 2_000,
  // WP-65: the live activity changes at most every 2 s; usage query every 5 min (first after 10 s).
  activityMinMs: 2_000,
  // WP-71: the running tasks of the summary are recounted at most every 2 s, too.
  runningTasksMinMs: 2_000,
  usagePollMs: 300_000,
  usageFirstMs: 10_000,
  processSnapshotMs: 30_000,
  processSnapshotFirstMs: 10_000,
  // C.8 (CR-02, ADR-090): up to 5 s after close() for a clean end (SessionEnd hooks, transcript).
  shutdownKillAfterMs: 5_000,
  // ADR-104: console state check of a handed-off entry.
  externalPollMs: 5_000,
  // ADR-112: a plan at most 1 h overdue is still sent after a restart.
  continueGraceMs: 3_600_000,
  // WP61-03: the result of the denied planning turn usually follows the interrupt at once.
  freshContextResultMs: 3_000,
};

/** WP22-05: bound of the interrupt sent at shutdown to a session that waits for a decision. */
export const SHUTDOWN_INTERRUPT_MS = 1_000;

/**
 * The shutdown frame (launcher/shutdown.ts) sweeps the server's child process trees only after the
 * engine's own C.8 window (interrupt ≤ 1 s, close(), ≤ 5 s, taskkill) plus a margin (CR-02).
 */
export const SHUTDOWN_SWEEP_GRACE_MS =
  SHUTDOWN_INTERRUPT_MS + DEFAULT_SESSION_MANAGER_OPTIONS.shutdownKillAfterMs + 2_000;

/**
 * CR-06 (ADR-090): may the shutdown end the turn of a session that waits for a decision? Only when
 * nothing is queued and no background work runs – otherwise BOTH ways start further work: after an
 * interrupt the CLI's drain loop starts the next queued prompt at once (a finishing background task
 * starts a turn of its own, Findings point 9), and on close() (stdin EOF) a waiting CLI fails the
 * permission ("Tool permission stream closed") and continues the turn with the queued prompt folded
 * in – a model call, tools (live, fix round). Such a session is ended with taskkill instead (it is
 * blocked on the answer and writes nothing). Parallax's queue lists every prompt it sent that has
 * not started.
 */
export function shutdownCanEndTurn(s: Pick<EntryState, 'queue' | 'facts'>): boolean {
  return s.queue.count() === 0 && s.facts.queuedPrompts === 0 && s.facts.backgroundTasks === 0;
}

/** Debounce of host-state publications after rate-limit events (§3.5.5). */
export const HOST_STATE_DEBOUNCE_MS = 1_000;
/** Items read at a restart to finalize the tool calls of an interrupted turn. */
export const RECOVERY_TAIL_ITEMS = 500;
