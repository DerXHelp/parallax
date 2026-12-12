/**
 * The planner of scheduled sessions (WP-160 §4.4/§4.5/§4.12, §5.2; ADR-315/316).
 *
 * - **One serial queue:** every pass (the 30-s tick against `now()`, the first pass at the start, one
 *   after every command) and every start runs through it; a pass itself never awaits. Commands change
 *   the plans synchronously and queue a pass; "Run now" starts at once (a parallel run of the plan is
 *   allowed – the next due time sees it as "previous run active").
 * - **Due times:** a plan with `nextDueAt ≤ now` and no start of its own pending (flag per plan) gets
 *   its next due time after now BEFORE anything is awaited. The due times of a gap: more than
 *   `SCHEDULE_GRACE_MS` late = missed (one history entry per plan and gap, one notice per pass for all
 *   plans); the newest one within the grace runs. A clock set back (next due time behind
 *   `nextOccurrence(now)`) is recomputed; resuming a paused plan counts from now. Nothing is written per
 *   tick – only on a change.
 * - **Checks in order:** paused → late → a previous run active (`activity.ts`, over the facts of every
 *   not archived run of the plan) → a known limit (`limits.ts`: deferred to the reset + 2 min before the
 *   next due time, else skipped) → start. Several due starts go one after another, `SCHEDULE_START_GAP_MS`
 *   apart; right before each start pause, emergency stop, previous run and limit are checked again.
 * - **Write-ahead:** a due start is stored as run `queued` (with the new `nextDueAt`) and written at once,
 *   then started (`runner.ts`), then `started`/`failed`. At the next server start a `queued` run with an
 *   entry (`Entry.scheduledRun.runId`) becomes `started`; without one it starts (all checks) while its due
 *   time is within the grace, else it is missed. A deferred start across a restart: still ahead → stays;
 *   at most the grace past → starts (all checks); older → missed.
 * - **Editing, deleting, pausing** drop the plan's queued starts (and their `queued` records); the
 *   emergency stop (`onStopWork`, before the new stop epoch) pauses every plan (`pausedBy 'stop'`), drops
 *   every queued and deferred start and writes at once.
 * - **Zone:** the computer's IANA zone (`hostTimeZone`, else UTC) – `HostState.timeZone`.
 */
import type { Logger } from 'pino';
import { LIMITS, type EntryId } from '@shared/common';
import { makeError } from '@shared/errors';
import type { HostState } from '@shared/model';
import {
  isValidTimeZone,
  nextOccurrence,
  occurrencesBetween,
  scheduleSummaryOf,
  type Schedule,
  type ScheduleId,
  type ScheduleInput,
  type ScheduleRun,
  type ScheduleRunId,
  type SchedulesFile,
  type ScheduleSkipReason,
} from '@shared/schedules';
import { newId } from '../lib/ids';
import { logger as rootLogger } from '../lib/logger';
import { createSerial } from '../sessions/lib/serial';
import { realTimers, settledWithin, type TimerHandle, type Timers } from '../sessions/lib/timers';
import type { SessionManager } from '../sessions/manager';
import type { ScriptArrival } from '../sessions/worktrees';
import { CommandError } from '../sync/ports';
import { blockingRun } from './activity';
import { limitDecision } from './limits';
import { createScheduleNotices, NOTICE_HOLD_MS, type MissedNotice, type ScheduleNotices } from './notices';
import { startRun, type RunStartResult } from './runner';
import type { ScheduleStore } from './store';

/** The planner's tick against the wall clock. */
export const SCHEDULE_TICK_MS = 30_000;
/** A due time recognized at most this late still runs; later it is missed (Nutzer 10.12.2026). */
export const SCHEDULE_GRACE_MS = 5 * 60_000;
/** Several due starts: one after another, this far apart. */
export const SCHEDULE_START_GAP_MS = 30_000;
/** The shutdown waits at most this long for a start that runs. */
export const SCHEDULE_SHUTDOWN_WAIT_MS = 10_000;

/** What the planner needs of the session engine (the `SessionManager`, late bound). */
export type ScheduleEngine = Pick<
  SessionManager,
  | 'stopEpoch'
  | 'scriptArrival'
  | 'startScheduledRun'
  | 'scheduledRuns'
  | 'profileLimit'
  | 'checkScheduleTarget'
  | 'deliverHostNotice'
  | 'noticeAudience'
  | 'settings'
  | 'publishHostState'
>;

/** The computer's IANA zone (checked with `isValidTimeZone`), else `UTC`. */
export function hostTimeZone(
  read: () => string = () => Intl.DateTimeFormat().resolvedOptions().timeZone,
): string {
  try {
    const zone = read();
    return typeof zone === 'string' && zone !== '' && isValidTimeZone(zone) ? zone : 'UTC';
  } catch {
    return 'UTC';
  }
}

export interface SchedulerOptions {
  store: ScheduleStore;
  now?: () => Date;
  timers?: Timers;
  /** Default `hostTimeZone()`. */
  timeZone?: string;
  logger?: Logger;
  newScheduleId?: () => ScheduleId;
  newRunId?: () => ScheduleRunId;
  newNoticeId?: () => string;
}

export interface Scheduler {
  /** Late binding (compose.ts): the manager is created after the planner. Before `start()`. */
  attachEngine(engine: ScheduleEngine): void;
  /** The engine attached (throws before `attachEngine`). */
  engine(): ScheduleEngine;
  /**
   * After `SessionManager.start()` (the sessions are restored): resolves the write-ahead records, runs
   * the first pass and arms the tick.
   */
  start(): Promise<void>;
  /** Before `SessionManager.shutdown()`: no further start; waits (bounded) for a running one; writes. */
  shutdown(): Promise<void>;
  /**
   * The emergency stop (`SessionManagerDeps.onStopWork`): synchronously every plan paused (`stop`),
   * queued and deferred starts dropped; the returned promise is the store write.
   */
  onStopWork(): Promise<void>;
  /** `HostState.schedules` and `timeZone`. */
  hostState(): Pick<HostState, 'schedules' | 'timeZone'>;
  readonly timeZone: string;
  // ---- commands (handlers.ts) ----
  get(scheduleId: ScheduleId): { schedule: Schedule; runs: ScheduleRun[] };
  /** SCHEDULE_NOT_FOUND for an unknown `id`, SCHEDULE_LIMIT_REACHED for one plan too many. */
  assertSavable(input: ScheduleInput): void;
  save(input: ScheduleInput): { scheduleId: ScheduleId; nextDueAt: string | null };
  remove(scheduleId: ScheduleId): void;
  setPaused(scheduleId: ScheduleId, paused: boolean): { nextDueAt: string | null };
  setAllPaused(paused: boolean): void;
  /** Starts now without the checks 2–4 (`manual`); `arrival` of the command. */
  runNow(scheduleId: ScheduleId, arrival: ScriptArrival): Promise<{ entryId: EntryId }>;
  markSeen(scheduleId: ScheduleId): void;
  /** One pass through the queue (tests; the tick and the commands use it). */
  pass(): Promise<void>;
  /** Resolves once the queue is idle (tests). */
  idle(): Promise<void>;
}

interface PendingStart {
  readonly scheduleId: ScheduleId;
  readonly runId: ScheduleRunId;
  readonly dueAt: Date;
  /** Taken when the start was queued (the stop epoch is checked again right before the start). */
  readonly arrival: ScriptArrival;
  cancelled: boolean;
  /** The engine was called – dropping it no longer removes its record. */
  started: boolean;
}

interface Candidate {
  scheduleId: ScheduleId;
  dueAt: Date;
  /** The `queued` record of the restart (reused); null = a new due time. */
  runId: ScheduleRunId | null;
}

interface MissedGap {
  schedule: Schedule;
  count: number;
  capped: boolean;
  from: Date;
  until: Date;
  /** The `queued` record it replaces (restart); null = a new record. */
  runId: ScheduleRunId | null;
}

type CheckResult =
  | { kind: 'start' }
  | { kind: 'defer'; limitUntil: string; until: string }
  | {
      kind: 'skip';
      reason: ScheduleSkipReason;
      since: string | null;
      limitUntil: string | null;
      cause: string;
    };

function iso(date: Date | null): string | null {
  return date === null ? null : date.toISOString();
}

function notFound(scheduleId: ScheduleId): CommandError {
  return new CommandError(makeError('SCHEDULE_NOT_FOUND', { scheduleId }));
}

export function createScheduler(options: SchedulerOptions): Scheduler {
  const store = options.store;
  const now = options.now ?? (() => new Date());
  const timers = options.timers ?? realTimers;
  const timeZone = options.timeZone ?? hostTimeZone();
  const log = (options.logger ?? rootLogger).child({ module: 'schedules' });
  const newScheduleId = options.newScheduleId ?? (() => newId('sc'));
  const newRunId = options.newRunId ?? (() => newId('sr'));
  const queue = createSerial();
  let engineRef: ScheduleEngine | null = null;
  let notices: ScheduleNotices | null = null;
  let running = false;
  let stopped = false;
  let tickTimer: TimerHandle | null = null;
  let startTimer: TimerHandle | null = null;
  let pending: PendingStart[] = [];
  let current: PendingStart | null = null;
  /** End of the last start (scheduler clock) – the next waits `SCHEDULE_START_GAP_MS`. */
  let lastStartEnd: number | null = null;
  /** Runs whose failed worktree setup was reported (once per run and server run). */
  const setupReported = new Set<ScheduleRunId>();

  const engine = (): ScheduleEngine => {
    if (engineRef === null) throw new Error('Scheduler: attachEngine() must be called first');
    return engineRef;
  };

  const noticesOrThrow = (): ScheduleNotices => {
    notices ??= createScheduleNotices({
      deliver: (notice) => {
        engine().deliverHostNotice(notice);
      },
      audience: () => engine().noticeAudience(),
      settings: () => engine().settings(),
      runs: (scheduleId) =>
        engine()
          .scheduledRuns()
          .filter((run) => run.entry.scheduledRun?.scheduleId === scheduleId)
          .map((run) => run.entry),
      now,
      timers,
      log,
      ...(options.newNoticeId === undefined ? {} : { newId: options.newNoticeId }),
    });
    return notices;
  };

  // ---- the file ----

  const file = (): SchedulesFile => store.get();
  const find = (scheduleId: ScheduleId): Schedule | undefined =>
    file().schedules.find((schedule) => schedule.id === scheduleId);
  const runsOf = (scheduleId: ScheduleId): ScheduleRun[] => file().runs[scheduleId] ?? [];

  const setRuns = (scheduleId: ScheduleId, change: (runs: ScheduleRun[]) => ScheduleRun[]): void => {
    store.update((f) => {
      if (!f.schedules.some((schedule) => schedule.id === scheduleId)) return f;
      const before = f.runs[scheduleId] ?? [];
      const after = change(before);
      return after === before ? f : { ...f, runs: { ...f.runs, [scheduleId]: after } };
    });
  };

  /** Replaces the record `run.id` (in place) or appends it. */
  const putRun = (scheduleId: ScheduleId, run: ScheduleRun): void => {
    setRuns(scheduleId, (runs) =>
      runs.some((r) => r.id === run.id) ? runs.map((r) => (r.id === run.id ? run : r)) : [...runs, run],
    );
  };

  const removeRun = (scheduleId: ScheduleId, runId: ScheduleRunId): void => {
    setRuns(scheduleId, (runs) =>
      runs.some((r) => r.id === runId) ? runs.filter((r) => r.id !== runId) : runs,
    );
  };

  const patchSchedule = (
    scheduleId: ScheduleId,
    change: (schedule: Schedule) => Schedule,
  ): Schedule | undefined => {
    let result: Schedule | undefined;
    store.update((f) => {
      const schedules = f.schedules.map((schedule) => {
        if (schedule.id !== scheduleId) return schedule;
        const next = change(schedule);
        result = next;
        return next;
      });
      return schedules.some((schedule, i) => schedule !== f.schedules[i]) ? { ...f, schedules } : f;
    });
    return result;
  };

  const record = (
    p: Pick<PendingStart, 'scheduleId' | 'runId' | 'dueAt'>,
    run: Partial<Omit<ScheduleRun, 'id' | 'dueAt' | 'at'>> & Pick<ScheduleRun, 'outcome'>,
  ): void => {
    putRun(p.scheduleId, {
      id: p.runId,
      dueAt: p.dueAt.toISOString(),
      at: now().toISOString(),
      reason: null,
      since: null,
      missed: null,
      limitUntil: null,
      limitKind: null,
      limitUtilization: null,
      stopped: null,
      entryId: null,
      error: null,
      ...run,
    });
  };

  const publish = (): void => {
    if (engineRef === null || stopped) return;
    engineRef.publishHostState();
  };

  const writeNow = (): void => {
    store.flush().catch((error: unknown) => {
      log.error({ err: error }, 'schedules.json could not be written');
    });
  };

  const nextAfter = (schedule: Pick<Schedule, 'recurrence'>, at: Date): string | null =>
    iso(nextOccurrence(schedule.recurrence, at, timeZone));

  // ---- queued starts ----

  const busy = (scheduleId: ScheduleId): boolean =>
    current?.scheduleId === scheduleId || pending.some((p) => p.scheduleId === scheduleId && !p.cancelled);

  /** Drops queued starts (and their `queued` records, unless the engine was called already). */
  const dropStarts = (match: (p: PendingStart) => boolean): void => {
    const all = current === null ? pending : [...pending, current];
    for (const p of all) {
      if (p.cancelled || !match(p)) continue;
      p.cancelled = true;
      if (!p.started) removeRun(p.scheduleId, p.runId);
    }
    pending = pending.filter((p) => !p.cancelled);
  };

  /** Steps 3 and 4 of §4.4 for a start of `schedule` now. */
  const check = (schedule: Schedule, at: Date): CheckResult => {
    const e = engine();
    const block = blockingRun(e.scheduledRuns(), schedule.id, at);
    if (block !== null) {
      return {
        kind: 'skip',
        reason: block.reason,
        since: block.since,
        limitUntil: null,
        cause: `run:${block.entryId}`,
      };
    }
    const limit = limitDecision(e.profileLimit(schedule.profileId), schedule.nextDueAt, at);
    if (limit.kind === 'defer') return limit;
    if (limit.kind === 'skip') {
      return {
        kind: 'skip',
        reason: 'limit',
        since: null,
        limitUntil: limit.limitUntil,
        cause: `limit:${limit.limitUntil}`,
      };
    }
    return { kind: 'start' };
  };

  /** A skip or deferral instead of the start (`runId` = the record to write). */
  const notStarted = (
    schedule: Schedule,
    p: Pick<PendingStart, 'scheduleId' | 'runId' | 'dueAt'>,
    result: Exclude<CheckResult, { kind: 'start' }>,
  ): void => {
    if (result.kind === 'defer') {
      patchSchedule(schedule.id, (s) => ({
        ...s,
        deferred: { dueAt: p.dueAt.toISOString(), until: result.until },
      }));
      record(p, { outcome: 'deferred', reason: 'limit', limitUntil: result.limitUntil });
      log.info(
        { scheduleId: schedule.id, until: result.until },
        'scheduled start deferred until the limit resets',
      );
      return;
    }
    record(p, {
      outcome: 'skipped',
      reason: result.reason,
      since: result.since,
      limitUntil: result.limitUntil,
    });
    log.info({ scheduleId: schedule.id, reason: result.reason }, 'scheduled start skipped');
    noticesOrThrow().skipped(schedule, {
      reason: result.reason,
      since: result.since,
      limitUntil: result.limitUntil,
      cause: result.cause,
    });
  };

  /** A due time passed paused, late and the checks: `queued` (write-ahead) and into the start queue. */
  const admit = (candidate: Candidate): boolean => {
    const schedule = find(candidate.scheduleId);
    if (schedule === undefined || schedule.paused) return false;
    const runId = candidate.runId ?? newRunId();
    const p = { scheduleId: schedule.id, runId, dueAt: candidate.dueAt };
    const result = check(schedule, now());
    if (result.kind !== 'start') {
      notStarted(schedule, p, result);
      return false;
    }
    if (candidate.runId === null) record(p, { outcome: 'queued' });
    pending.push({ ...p, arrival: engine().scriptArrival(), cancelled: false, started: false });
    return true;
  };

  const outcomeOf = (
    p: Pick<PendingStart, 'scheduleId' | 'runId' | 'dueAt'>,
    result: RunStartResult,
    outcome: 'started' | 'manual',
  ): void => {
    const schedule = find(p.scheduleId);
    // Deleted meanwhile: its history went with it, the session stays.
    if (schedule === undefined) return;
    const ok = result.entryId !== null && result.error === null;
    record(p, { outcome: ok ? outcome : 'failed', entryId: result.entryId, error: result.error });
    if (ok) {
      noticesOrThrow().resetSkips(p.scheduleId);
      log.info({ scheduleId: p.scheduleId, entryId: result.entryId, outcome }, 'scheduled run started');
    } else {
      log.warn(
        { scheduleId: p.scheduleId, code: result.error?.code ?? null, outcome },
        'scheduled run failed to start',
      );
      if (outcome === 'started') noticesOrThrow().failed(schedule);
    }
  };

  /** Dropped meanwhile, or the planner shut down (a function: re-read after every await). */
  const gone = (p: PendingStart): boolean => p.cancelled || !running;

  /** One queued start (on the queue). True when the engine was called. */
  const runStart = async (p: PendingStart): Promise<boolean> => {
    if (gone(p)) return false;
    // The write-ahead record is on disk before anything starts.
    await store.flush().catch((error: unknown) => {
      log.error({ err: error }, 'schedules.json could not be written before a start');
    });
    if (gone(p)) return false;
    const e = engine();
    const schedule = find(p.scheduleId);
    if (schedule === undefined) return false;
    if (schedule.paused || e.stopEpoch() !== p.arrival.since) {
      removeRun(p.scheduleId, p.runId);
      publish();
      return false;
    }
    const result = check(schedule, now());
    if (result.kind !== 'start') {
      notStarted(schedule, p, result);
      publish();
      return false;
    }
    p.started = true;
    const started = await startRun(e, {
      schedule,
      runId: p.runId,
      dueAt: p.dueAt,
      arrival: p.arrival,
      timeZone,
    });
    outcomeOf(p, started, 'started');
    publish();
    return true;
  };

  const pump = (): void => {
    if (!running || current !== null || startTimer !== null) return;
    pending = pending.filter((p) => !p.cancelled);
    const next = pending[0];
    if (next === undefined) return;
    const wait =
      lastStartEnd === null
        ? 0
        : Math.min(SCHEDULE_START_GAP_MS, lastStartEnd + SCHEDULE_START_GAP_MS - now().getTime());
    if (wait > 0) {
      startTimer = timers.setTimeout(() => {
        startTimer = null;
        pump();
      }, wait);
      return;
    }
    pending.shift();
    current = next;
    void queue
      .run(() => runStart(next))
      .then(
        (started) => {
          if (started) lastStartEnd = now().getTime();
        },
        (error: unknown) => {
          log.error({ err: error, scheduleId: next.scheduleId }, 'scheduled start failed unexpectedly');
        },
      )
      .finally(() => {
        current = null;
        pump();
      });
  };

  // ---- passes ----

  /** Missed gaps: their records (one per plan and gap) and ONE notice for all of them. */
  const reportMissed = (gaps: readonly MissedGap[]): void => {
    if (gaps.length === 0) return;
    const items: MissedNotice[] = [];
    for (const gap of gaps) {
      const runId = gap.runId ?? newRunId();
      record(
        { scheduleId: gap.schedule.id, runId, dueAt: gap.until },
        {
          outcome: 'missed',
          missed: {
            count: Math.min(gap.count, LIMITS.scheduleMissedCountMax),
            capped: gap.capped || gap.count > LIMITS.scheduleMissedCountMax,
            from: gap.from.toISOString(),
            until: gap.until.toISOString(),
          },
        },
      );
      items.push({ schedule: gap.schedule, count: gap.count });
    }
    log.info({ plans: gaps.length }, 'scheduled due times missed');
    noticesOrThrow().missed(items);
  };

  /** A failed worktree setup of a run: one notice "failed" (the session waits for "Start anyway"). */
  const reportSetupFailures = (): void => {
    for (const run of engine().scheduledRuns()) {
      const scheduled = run.entry.scheduledRun;
      const setup = run.worktreeSetup;
      if (scheduled === null || setup?.state !== 'failed' || setup.interrupted) continue;
      if (setupReported.has(scheduled.runId)) continue;
      setupReported.add(scheduled.runId);
      const schedule = find(scheduled.scheduleId);
      if (schedule !== undefined) noticesOrThrow().failed(schedule);
    }
  };

  /** One pass (synchronous; see the file comment). `restart`: write-ahead results of the server start. */
  const runPass = (restart: { gaps: MissedGap[]; candidates: Candidate[] } | null): void => {
    if (!running) return;
    const at = now();
    const nowMs = at.getTime();
    const gaps: MissedGap[] = [...(restart?.gaps ?? [])];
    const candidates: Candidate[] = [...(restart?.candidates ?? [])];
    const before = file().schedules;
    const schedules = before.map((schedule) => {
      if (schedule.paused || busy(schedule.id)) return schedule;
      let next = schedule;
      const deferred = schedule.deferred;
      if (deferred !== null && Date.parse(deferred.until) <= nowMs) {
        const dueAt = new Date(deferred.dueAt);
        if (nowMs - Date.parse(deferred.until) > SCHEDULE_GRACE_MS) {
          gaps.push({ schedule, count: 1, capped: false, from: dueAt, until: dueAt, runId: null });
        } else {
          candidates.push({ scheduleId: schedule.id, dueAt, runId: null });
        }
        next = { ...next, deferred: null };
      }
      const upcoming = nextOccurrence(schedule.recurrence, at, timeZone);
      const dueMs = next.nextDueAt === null ? null : Date.parse(next.nextDueAt);
      if (dueMs === null || (upcoming !== null && dueMs > upcoming.getTime())) {
        // No due time yet, or the clock was set back: from now.
        if (next.nextDueAt !== iso(upcoming)) next = { ...next, nextDueAt: iso(upcoming) };
      } else if (dueMs <= nowMs) {
        const first = new Date(dueMs);
        const later = occurrencesBetween(
          schedule.recurrence,
          first,
          at,
          timeZone,
          LIMITS.scheduleMissedCountMax,
        );
        const all = [first, ...later.times];
        const latest = all[all.length - 1] ?? first;
        // Set before anything is awaited: no second pass sees this due time again.
        next = { ...next, nextDueAt: iso(upcoming) };
        if (!later.capped && nowMs - latest.getTime() <= SCHEDULE_GRACE_MS) {
          const earlier = all.slice(0, -1);
          const firstEarlier = earlier[0];
          const lastEarlier = earlier[earlier.length - 1];
          if (firstEarlier !== undefined && lastEarlier !== undefined) {
            gaps.push({
              schedule: next,
              count: earlier.length,
              capped: false,
              from: firstEarlier,
              until: lastEarlier,
              runId: null,
            });
          }
          candidates.push({ scheduleId: schedule.id, dueAt: latest, runId: null });
        } else {
          gaps.push({
            schedule: next,
            count: all.length,
            capped: later.capped,
            from: first,
            until: latest,
            runId: null,
          });
        }
      }
      return next;
    });
    const changed = schedules.some((schedule, i) => schedule !== before[i]);
    if (changed) store.update((f) => ({ ...f, schedules }));
    const writes = changed || gaps.length > 0 || candidates.length > 0;
    reportMissed(gaps);
    let queued = false;
    for (const candidate of candidates) queued = admit(candidate) || queued;
    reportSetupFailures();
    // Write-ahead: the queued records (and the new due times) reach the disk before a start.
    if (queued) writeNow();
    if (writes) publish();
    pump();
  };

  /** Server start: what became of the `queued` records of the previous run (see the file comment). */
  const resolveRestart = (): { gaps: MissedGap[]; candidates: Candidate[] } => {
    const nowMs = now().getTime();
    const runs = engine().scheduledRuns();
    const gaps: MissedGap[] = [];
    const candidates: Candidate[] = [];
    for (const schedule of file().schedules) {
      for (const run of runsOf(schedule.id)) {
        if (run.outcome !== 'queued') continue;
        const entry = runs.find((r) => r.entry.scheduledRun?.runId === run.id);
        if (entry !== undefined) {
          putRun(schedule.id, {
            ...run,
            outcome: 'started',
            entryId: entry.entry.id,
            at: now().toISOString(),
          });
          continue;
        }
        if (schedule.paused) {
          removeRun(schedule.id, run.id);
          continue;
        }
        const dueAt = new Date(run.dueAt);
        if (nowMs - dueAt.getTime() <= SCHEDULE_GRACE_MS) {
          candidates.push({ scheduleId: schedule.id, dueAt, runId: run.id });
        } else {
          gaps.push({ schedule, count: 1, capped: false, from: dueAt, until: dueAt, runId: run.id });
        }
      }
    }
    // Histories of plans that no longer exist (never written by this version; a hand-edited file).
    const known = new Set(file().schedules.map((schedule) => schedule.id));
    if (Object.keys(file().runs).some((id) => !known.has(id))) {
      store.update((f) => ({
        ...f,
        runs: Object.fromEntries(Object.entries(f.runs).filter(([id]) => known.has(id))),
      }));
    }
    return { gaps, candidates };
  };

  const pass = (): Promise<void> =>
    queue
      .run(() => {
        runPass(null);
        return Promise.resolve();
      })
      .catch((error: unknown) => {
        log.error({ err: error }, 'schedule pass failed');
      });

  const armTick = (): void => {
    if (!running || tickTimer !== null) return;
    tickTimer = timers.setTimeout(() => {
      tickTimer = null;
      void pass();
      armTick();
    }, SCHEDULE_TICK_MS);
  };

  // ---- the plans (commands) ----

  const assertSavable = (input: ScheduleInput): void => {
    if (input.id !== undefined) {
      if (find(input.id) === undefined) throw notFound(input.id);
      return;
    }
    if (file().schedules.length >= LIMITS.schedulesMax) {
      throw new CommandError(makeError('SCHEDULE_LIMIT_REACHED', { max: LIMITS.schedulesMax }));
    }
  };

  const paused = (schedule: Schedule, by: 'user' | 'stop', at: string): Schedule =>
    schedule.paused && schedule.deferred === null && schedule.nextDueAt === null
      ? schedule
      : {
          ...schedule,
          paused: true,
          pausedBy: schedule.paused ? (schedule.pausedBy ?? by) : by,
          nextDueAt: null,
          deferred: null,
          updatedAt: at,
        };

  const resumed = (schedule: Schedule, at: Date): Schedule =>
    schedule.paused
      ? {
          ...schedule,
          paused: false,
          pausedBy: null,
          nextDueAt: nextAfter(schedule, at),
          updatedAt: at.toISOString(),
        }
      : schedule;

  const scheduler: Scheduler = {
    timeZone,

    attachEngine(next) {
      engineRef = next;
    },

    engine,

    async start() {
      engine();
      if (running || stopped) return;
      running = true;
      noticesOrThrow().holdUntil(now().getTime() + NOTICE_HOLD_MS);
      log.info({ plans: file().schedules.length, timeZone }, 'scheduler started');
      await queue
        .run(() => {
          runPass(resolveRestart());
          return Promise.resolve();
        })
        .catch((error: unknown) => {
          log.error({ err: error }, 'schedule start pass failed');
        });
      armTick();
    },

    async shutdown() {
      if (stopped) return;
      running = false;
      stopped = true;
      tickTimer?.cancel();
      tickTimer = null;
      startTimer?.cancel();
      startTimer = null;
      notices?.dispose();
      // Queued starts keep their `queued` record: the next server start resolves them (write-ahead).
      pending = [];
      if (!(await settledWithin(timers, queue.idle(), SCHEDULE_SHUTDOWN_WAIT_MS))) {
        log.warn('scheduler shutdown: a start is still running – writing without it');
      }
      await store.flush().catch((error: unknown) => {
        log.error({ err: error }, 'schedules.json could not be written at the shutdown');
      });
    },

    onStopWork() {
      const at = now().toISOString();
      startTimer?.cancel();
      startTimer = null;
      dropStarts(() => true);
      const before = file();
      store.update((f) => {
        const schedules = f.schedules.map((schedule) => paused(schedule, 'stop', at));
        return schedules.every((schedule, i) => schedule === f.schedules[i]) ? f : { ...f, schedules };
      });
      if (file() !== before)
        log.warn({ plans: file().schedules.length }, 'emergency stop: every plan paused');
      publish();
      return store.flush().catch((error: unknown) => {
        log.error({ err: error }, 'schedules.json could not be written after the emergency stop');
      });
    },

    hostState: () => ({
      schedules: file().schedules.map((schedule) => scheduleSummaryOf(schedule, runsOf(schedule.id))),
      timeZone,
    }),

    get(scheduleId) {
      const schedule = find(scheduleId);
      if (schedule === undefined) throw notFound(scheduleId);
      return { schedule, runs: runsOf(scheduleId) };
    },

    assertSavable,

    save(input) {
      assertSavable(input);
      const at = now();
      const atIso = at.toISOString();
      const existing = input.id === undefined ? undefined : find(input.id);
      const id = existing?.id ?? newScheduleId();
      const { id: _id, once, maxRuntimeMinutes, startBelowPercent, ...fields } = input;
      const schedule: Schedule = {
        ...fields,
        // WP-161: a field an older web does not send (undefined) keeps the stored value.
        once: once === undefined ? (existing?.once ?? null) : once,
        maxRuntimeMinutes: maxRuntimeMinutes === undefined ? (existing?.maxRuntimeMinutes ?? null) : maxRuntimeMinutes,
        startBelowPercent: startBelowPercent === undefined ? (existing?.startBelowPercent ?? null) : startBelowPercent,
        completedAt: null,
        id,
        pausedBy: !input.paused
          ? null
          : existing?.paused === true && existing.pausedBy !== null
            ? existing.pausedBy
            : 'user',
        createdAt: existing?.createdAt ?? atIso,
        updatedAt: atIso,
        nextDueAt: input.paused ? null : nextAfter(input, at),
        deferred: null,
        problemsSeenAt: existing?.problemsSeenAt ?? null,
      };
      dropStarts((p) => p.scheduleId === id);
      store.update((f) => ({
        ...f,
        schedules:
          existing === undefined
            ? [...f.schedules, schedule]
            : f.schedules.map((s) => (s.id === id ? schedule : s)),
      }));
      log.info({ scheduleId: id, created: existing === undefined }, 'plan saved');
      publish();
      void pass();
      return { scheduleId: id, nextDueAt: schedule.nextDueAt };
    },

    remove(scheduleId) {
      if (find(scheduleId) === undefined) throw notFound(scheduleId);
      dropStarts((p) => p.scheduleId === scheduleId);
      store.update((f) => ({
        ...f,
        schedules: f.schedules.filter((schedule) => schedule.id !== scheduleId),
        runs: Object.fromEntries(Object.entries(f.runs).filter(([id]) => id !== scheduleId)),
      }));
      noticesOrThrow().forget(scheduleId);
      log.info({ scheduleId }, 'plan deleted (its sessions stay)');
      publish();
    },

    setPaused(scheduleId, pause) {
      if (find(scheduleId) === undefined) throw notFound(scheduleId);
      const at = now();
      if (pause) dropStarts((p) => p.scheduleId === scheduleId);
      const next = patchSchedule(scheduleId, (schedule) =>
        pause ? paused(schedule, 'user', at.toISOString()) : resumed(schedule, at),
      );
      publish();
      void pass();
      return { nextDueAt: next?.nextDueAt ?? null };
    },

    setAllPaused(pause) {
      const at = now();
      if (pause) dropStarts(() => true);
      store.update((f) => {
        const schedules = f.schedules.map((schedule) =>
          pause ? paused(schedule, 'user', at.toISOString()) : resumed(schedule, at),
        );
        return schedules.every((schedule, i) => schedule === f.schedules[i]) ? f : { ...f, schedules };
      });
      log.info({ paused: pause }, 'every plan paused or resumed');
      publish();
      void pass();
    },

    async runNow(scheduleId, arrival) {
      const schedule = find(scheduleId);
      if (schedule === undefined) throw notFound(scheduleId);
      const p = { scheduleId, runId: newRunId(), dueAt: now() };
      const result = await startRun(engine(), {
        schedule,
        runId: p.runId,
        dueAt: p.dueAt,
        arrival,
        timeZone,
      });
      outcomeOf(p, result, 'manual');
      publish();
      if (result.entryId === null) throw new CommandError(result.error ?? makeError('INTERNAL_ERROR'));
      return { entryId: result.entryId };
    },

    markSeen(scheduleId) {
      if (find(scheduleId) === undefined) throw notFound(scheduleId);
      const at = now().toISOString();
      patchSchedule(scheduleId, (schedule) => ({ ...schedule, problemsSeenAt: at }));
      publish();
    },

    pass,

    idle: () => queue.idle(),
  };
  return scheduler;
}
