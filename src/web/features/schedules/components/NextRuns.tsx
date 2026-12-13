import { CalendarClockIcon } from 'lucide-react';
import {
  isValidTimeZone,
  nextOccurrence,
  onceDueAt,
  type ScheduleOnce,
  type ScheduleRecurrence,
} from '@shared/schedules';
import { useI18n } from '@web/i18n';
import { useScheduleT } from '../i18n-lazy';
import { formatWhen, shownTimeZone } from '../lib/describe';

/** Due times shown in the preview (WP-160 §4.2). */
export const PREVIEW_COUNT = 3;

/** The next `count` due times after `now` in `zone` (pure; empty for a rhythm without any). */
export function previewTimes(
  recurrence: ScheduleRecurrence,
  now: number,
  zone: string,
  count = PREVIEW_COUNT,
): Date[] {
  const times: Date[] = [];
  let cursor = new Date(now);
  while (times.length < count) {
    const next = nextOccurrence(recurrence, cursor, zone);
    if (next === null) break;
    times.push(next);
    cursor = next;
  }
  return times;
}

/**
 * "Next runs" of the form (WP-160 §4.2): three due times computed here with the zone of the
 * computer (`HostState.timeZone`, named when it differs from the window's). Without a known zone the
 * computer works out the next one when saving – the list then shows it. WP-161: a one-off plan shows
 * its one time while it lies ahead (its field says what is wrong otherwise).
 */
export function NextRuns({
  recurrence,
  once = null,
  zone,
  now,
}: {
  /** null while the rhythm is not valid (its fields show why) – or the plan is one-off. */
  recurrence: ScheduleRecurrence | null;
  /** A one-off plan's valid time. */
  once?: ScheduleOnce | null;
  zone: string | null;
  now: number;
}) {
  const t = useScheduleT();
  const { language } = useI18n();
  const known = zone !== null && isValidTimeZone(zone) ? zone : null;
  const shown = shownTimeZone(known);
  let times: Date[] = [];
  if (known !== null && once !== null) {
    const due = onceDueAt(once, known);
    times = due.getTime() > now ? [due] : [];
  } else if (known !== null && recurrence !== null) {
    times = previewTimes(recurrence, now, known);
  }
  let note: string | null = null;
  if (known === null) note = t('form.previewLater');
  else if ((recurrence !== null || once !== null) && times.length === 0) note = t('form.previewNone');
  return (
    <div data-slot="schedule-preview" className="grid gap-0.5" aria-live="polite">
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
        <CalendarClockIcon aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
        <span className="font-medium">{once === null ? t('form.preview') : t('form.once.preview')}</span>
        {note === null ? (
          <ul data-slot="schedule-preview-times" className="text-muted-foreground flex flex-wrap gap-x-3">
            {times.map((time) => (
              <li key={time.getTime()} className="tabular-nums">
                {formatWhen(time, now, known, t, language)}
              </li>
            ))}
          </ul>
        ) : (
          <span data-slot="schedule-preview-note" className="text-muted-foreground">
            {note}
          </span>
        )}
      </div>
      {shown === null ? null : (
        <p data-slot="schedule-preview-zone" className="text-muted-foreground pl-5 text-2xs">
          {t('form.zone', { zone: shown })}
        </p>
      )}
    </div>
  );
}
