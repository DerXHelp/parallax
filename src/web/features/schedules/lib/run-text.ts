import type { Language } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import type { ScheduleRun } from '@shared/schedules';
import type { ScheduleT } from '../i18n-lazy';
import { formatWhen } from './describe';

/**
 * The words of one history entry (WP-160 §4.9): the outcome with its reason and "since when"
 * (skipped), the end of the limit (deferred, skipped), the gap (missed) or the error text (failed).
 * Times in the computer's zone. A value a newer server may add (R0-16) reads "Unknown result".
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
      return t('run.started');
    case 'manual':
      return t('run.manual');
    case 'deferred':
      return t('run.deferred', { until: whenText(run.limitUntil, context) });
    case 'skipped':
      switch (run.reason) {
        case 'previous_working':
          return t('run.skippedWorking', { since: whenText(run.since ?? run.dueAt, context) });
        case 'previous_waiting':
          return t('run.skippedWaiting', { since: whenText(run.since ?? run.dueAt, context) });
        case 'limit':
          return t('run.skippedLimit', { until: whenText(run.limitUntil, context) });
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
