/**
 * Notices about plans (WP-160 §4.10, ADR-316) – what reaches `SessionManager.deliverHostNotice`:
 *
 * - **missed:** ONE notice for all plans of one gap (one pass of the planner): `count` = the due times
 *   over all plans (capped), `names` the first five plans.
 * - **skipped:** only the first time per plan and cause (the same blocking run, the same end of the
 *   limit); every further due time stands in the history only. A successful start resets it; a restart
 *   too (the causes live in memory).
 * - **failed:** one plan could not start (the text is in the plan's history).
 * - **stopped** (WP-161 §2 D): a run was stopped after the plan's maximum run time (`stoppedMinutes`,
 *   `entryId`); an older web drops it.
 *
 * WP-161: a skip for a limit names which one (`limitKind`; the threshold with `thresholdPercent`).
 *
 * Plans in muted projects drop out of the notices (never out of the history): the project of a plan is
 * its folder, and the repository of its worktree runs (`worktree.repoRoot ?? cwd` like its sessions),
 * compared by this computer's path rules. Notices of the first minute after the server start wait up to
 * `NOTICE_HOLD_MS` for a window or a watcher, then go to the channel there is (native toast or nothing).
 * Every notice gets a random, unique `id`.
 */
import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import { LIMITS } from '@shared/common';
import type { EntryId } from '@shared/common';
import type { Entry, Settings } from '@shared/model';
import type { PathRules } from '@shared/paths';
import type { Schedule, ScheduleId, ScheduleLimitKind, ScheduleSkipReason } from '@shared/schedules';
import { HOST_PATH_RULES } from '../lib/paths';
import type { HostNotice } from '../sessions/manager';
import { isProjectMuted } from '../sessions/notifier';
import type { TimerHandle, Timers } from '../sessions/lib/timers';

/** Notices of the first minute after the start wait this long for a window or a watcher. */
export const NOTICE_HOLD_MS = 60_000;
/** While notices are held: how often the planner looks for a window or a watcher. */
export const NOTICE_HOLD_POLL_MS = 2_000;

export interface MissedNotice {
  schedule: Schedule;
  /** Due times of the gap. */
  count: number;
}

export interface SkippedNotice {
  reason: ScheduleSkipReason;
  since: string | null;
  limitUntil: string | null;
  /** Same cause = no second notice (`run:<entryId>`, `limit:<resetsAt>`, `threshold:<resetsAt>`). */
  cause: string;
  /** WP-161: `limit` – which one (null = none or an older record). */
  limitKind?: ScheduleLimitKind | null;
  /** WP-161: `threshold` – the plan's percentage. */
  thresholdPercent?: number | null;
}

/** WP-161: a run stopped after the plan's maximum run time. */
export interface StoppedNotice {
  entryId: EntryId;
  minutes: number;
}

export interface ScheduleNoticesOptions {
  deliver(notice: HostNotice): void;
  /** A window or a watcher is connected. */
  audience(): boolean;
  settings(): Settings;
  /** The runs of a plan (their worktree repositories count as its project). */
  runs(scheduleId: ScheduleId): readonly Pick<Entry, 'cwd' | 'worktree'>[];
  now(): Date;
  timers: Timers;
  log: Pick<Logger, 'debug' | 'info'>;
  newId?: () => string;
  rules?: PathRules;
}

export interface ScheduleNotices {
  /** Notices until `untilMs` (scheduler clock) wait for a window or a watcher. */
  holdUntil(untilMs: number): void;
  missed(items: readonly MissedNotice[]): void;
  skipped(schedule: Schedule, skip: SkippedNotice): void;
  failed(schedule: Schedule): void;
  /** WP-161: a run was stopped after the plan's maximum run time. */
  stopped(schedule: Schedule, stop: StoppedNotice): void;
  /** A successful start: the next skip of the plan is reported again. */
  resetSkips(scheduleId: ScheduleId): void;
  /** The plan was deleted. */
  forget(scheduleId: ScheduleId): void;
  /** Shutdown: held notices are dropped. */
  dispose(): void;
}

export function createScheduleNotices(options: ScheduleNoticesOptions): ScheduleNotices {
  const rules = options.rules ?? HOST_PATH_RULES;
  const newId = options.newId ?? randomUUID;
  const causes = new Map<ScheduleId, Set<string>>();
  const held: HostNotice[] = [];
  let holdEnd = Number.NEGATIVE_INFINITY;
  let holdTimer: TimerHandle | null = null;
  let disposed = false;

  const muted = (schedule: Schedule): boolean => {
    const list = options.settings().notifications.mutedProjects;
    if (list.length === 0) return false;
    if (isProjectMuted({ cwd: schedule.cwd, worktree: null }, list, rules)) return true;
    return options.runs(schedule.id).some((entry) => isProjectMuted(entry, list, rules));
  };

  const releaseHeld = (): void => {
    holdTimer?.cancel();
    holdTimer = null;
    for (const notice of held.splice(0)) options.deliver(notice);
  };

  const armHold = (): void => {
    if (holdTimer !== null || disposed) return;
    const wait = Math.min(NOTICE_HOLD_POLL_MS, Math.max(0, holdEnd - options.now().getTime()));
    holdTimer = options.timers.setTimeout(() => {
      holdTimer = null;
      if (options.audience() || options.now().getTime() >= holdEnd) releaseHeld();
      else armHold();
    }, wait);
  };

  const emit = (notice: HostNotice): void => {
    if (disposed) return;
    if (options.now().getTime() < holdEnd && !options.audience()) {
      options.log.debug(
        { notice: notice.id, kind: notice.kind },
        'schedule notice held until a window connects',
      );
      held.push(notice);
      armHold();
      return;
    }
    options.deliver(notice);
  };

  const base = (kind: HostNotice['kind'], schedules: readonly Schedule[], count: number): HostNotice => ({
    id: newId(),
    kind,
    at: options.now().toISOString(),
    scheduleIds: schedules.map((s) => s.id),
    names: schedules.slice(0, LIMITS.scheduleNoticeNamesMax).map((s) => s.name),
    count: Math.max(1, Math.min(count, LIMITS.scheduleMissedCountMax)),
    reason: null,
    since: null,
    limitUntil: null,
    limitKind: null,
    thresholdPercent: null,
    stoppedMinutes: null,
    entryId: null,
  });

  return {
    holdUntil(untilMs) {
      holdEnd = untilMs;
    },

    missed(items) {
      const shown = items.filter((item) => !muted(item.schedule));
      if (shown.length === 0) return;
      const count = shown.reduce((sum, item) => sum + item.count, 0);
      emit(
        base(
          'missed',
          shown.map((item) => item.schedule),
          count,
        ),
      );
    },

    skipped(schedule, skip) {
      const known = causes.get(schedule.id) ?? new Set<string>();
      if (known.has(skip.cause)) return;
      known.add(skip.cause);
      causes.set(schedule.id, known);
      if (muted(schedule)) return;
      emit({
        ...base('skipped', [schedule], 1),
        reason: skip.reason,
        since: skip.since,
        limitUntil: skip.limitUntil,
        limitKind: skip.limitKind ?? null,
        thresholdPercent: skip.limitKind === 'threshold' ? (skip.thresholdPercent ?? null) : null,
      });
    },

    failed(schedule) {
      if (muted(schedule)) return;
      emit(base('failed', [schedule], 1));
    },

    stopped(schedule, stop) {
      if (muted(schedule)) return;
      emit({ ...base('stopped', [schedule], 1), stoppedMinutes: stop.minutes, entryId: stop.entryId });
    },

    resetSkips(scheduleId) {
      causes.delete(scheduleId);
    },

    forget(scheduleId) {
      causes.delete(scheduleId);
    },

    dispose() {
      disposed = true;
      holdTimer?.cancel();
      holdTimer = null;
      held.length = 0;
    },
  };
}
