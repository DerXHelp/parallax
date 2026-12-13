import type { Language } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import type { ScheduleRun, ScheduleSummary } from '@shared/schedules';
import type { ScheduleT } from '../i18n-lazy';
import { formatDateTime, formatWhen } from './describe';

/**
 * The words of one history entry (WP-160 §4.9): the outcome with its reason and "since when"
 * (skipped), the end of the limit (deferred, skipped), the gap (missed) or the error text (failed).
 * WP-161: which limit (paid extra usage, the plan's threshold for the 5-hour window with its use) and
 * a run Parallax stopped after the plan's maximum run time. Times in the computer's zone. A value a
 * newer server may add (R0-16) reads "Unknown result".
 */
export interface WhenContext {
  now: number;
  /** The computer's zone; null = the window's. */
  zone: string | null;
  t: ScheduleT;
  language: Language;
}

export function whenText(at: string | null, context: WhenContext): string {
  return at === null ? '' : formatWhen(at, context.now, context.zone, context.t, context.language);
}

/** "15 min", "1 h", "1 h 30 min". */
export function durationText(minutes: number, t: ScheduleT): string {
  if (minutes < 60) return t('duration.minutes', { count: minutes });
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0
    ? t('duration.hours', { count: hours })
    : t('duration.hoursMinutes', { hours, minutes: rest });
}

/** A started run, "· stopped after 1 h" when Parallax stopped it (WP-161 §D). */
function startedText(run: ScheduleRun, outcome: string, t: ScheduleT): string {
  return run.stopped === null
    ? outcome
    : t('run.stopped', { outcome, duration: durationText(run.stopped.minutes, t) });
}

/** A start held back by a limit: reached, paid extra usage, or the plan's threshold (WP-161 §B). */
function limitText(run: ScheduleRun, kind: 'deferred' | 'skipped', context: WhenContext): string {
  const { t } = context;
  const until = whenText(run.limitUntil, context);
  if (run.limitKind === 'overage') {
    return kind === 'deferred' ? t('run.deferredOverage', { until }) : t('run.skippedOverage', { until });
  }
  if (run.limitKind === 'threshold') {
    if (run.limitUtilization === null) {
      return kind === 'deferred'
        ? t('run.deferredThresholdUnknown', { until })
        : t('run.skippedThresholdUnknown', { until });
    }
    const percent = Math.round(run.limitUtilization * 100);
    return kind === 'deferred'
      ? t('run.deferredThreshold', { until, percent })
      : t('run.skippedThreshold', { until, percent });
  }
  return kind === 'deferred' ? t('run.deferred', { until }) : t('run.skippedLimit', { until });
}

export function runText(
  run: ScheduleRun,
  context: WhenContext,
  tError: (error: ErrorPayload) => string,
): string {
  const { t } = context;
  switch (run.outcome) {
    case 'queued':
      return t('run.queued');
    case 'started':
      return startedText(run, t('run.started'), t);
    case 'manual':
      return startedText(run, t('run.manual'), t);
    case 'deferred':
      return limitText(run, 'deferred', context);
    case 'skipped':
      switch (run.reason) {
        case 'previous_working':
          return t('run.skippedWorking', { since: whenText(run.since ?? run.dueAt, context) });
        case 'previous_waiting':
          return t('run.skippedWaiting', { since: whenText(run.since ?? run.dueAt, context) });
        case 'limit':
          return limitText(run, 'skipped', context);
        default:
          return t('run.skipped');
      }
    case 'missed': {
      const gap = run.missed;
      if (gap === null) {
        const at = whenText(run.dueAt, context);
        return t('run.missed', { count: 1, from: at, until: at });
      }
      const params = {
        count: gap.count,
        from: whenText(gap.from, context),
        until: whenText(gap.until, context),
      };
      return gap.capped ? t('run.missedCapped', params) : t('run.missed', params);
    }
    case 'failed':
      return run.error === null ? t('run.failed') : t('run.failedWith', { error: tError(run.error) });
    default:
      return t('run.unknown');
  }
}

/** Does this outcome stand for a problem (warning tone)? Mirrors `isScheduleProblem`. */
export function runTone(run: ScheduleRun): 'ok' | 'warning' | 'error' {
  if (run.outcome === 'failed') return 'error';
  if (run.outcome === 'skipped' || run.outcome === 'missed') return 'warning';
  return 'ok';
}

/**
 * The line of a done one-off plan (WP-161 §A) instead of its next run: "Done · ran on …", "Missed on
 * …" – by its last history entry, with the date in the computer's zone.
 */
export function doneText(
  schedule: Pick<ScheduleSummary, 'lastRun' | 'completedAt'>,
  context: WhenContext,
): string {
  const { t } = context;
  const at = (iso: string | null) =>
    iso === null ? '' : formatDateTime(iso, context.now, context.zone, t, context.language);
  const run = schedule.lastRun;
  if (run === null) return t('row.done', { when: at(schedule.completedAt) });
  switch (run.outcome) {
    case 'missed':
      return t('row.doneMissed', { when: at(run.missed?.from ?? run.dueAt) });
    case 'skipped':
      return t('row.doneSkipped', { when: at(run.dueAt) });
    case 'failed':
      return t('row.doneFailed', { when: at(run.at) });
    default:
      return t('row.done', { when: at(run.at) });
  }
}

/** Tone of the done line: a missed or skipped time warns, a failed start is an error. */
export function doneTone(schedule: Pick<ScheduleSummary, 'lastRun'>): 'ok' | 'warning' | 'error' {
  return schedule.lastRun === null ? 'ok' : runTone(schedule.lastRun);
}
