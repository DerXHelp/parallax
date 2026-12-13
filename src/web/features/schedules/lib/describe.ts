import type { Language } from '@shared/common';
import {
  isValidTimeZone,
  wallTimeOf,
  type ScheduleOnce,
  type ScheduleRecurrence,
  type Weekday,
} from '@shared/schedules';
import { formatList } from '@web/i18n/format';
import type { ScheduleT } from '../i18n-lazy';

/**
 * Words for schedules (WP-160 §4.3, §4.9): the rhythm ("Weekdays at 09:00", "Every 2 hours,
 * 08:00–18:00, weekdays") and points in time in the zone of the computer that runs the plan
 * ("09:00", "tomorrow 09:00", "Mon, 12/15 09:00"). Texts via the lazy `t`, names and lists via
 * `Intl` – pure, the language and the zones are parameters.
 */

export const ALL_DAYS: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 7];
export const WORK_DAYS: readonly Weekday[] = [1, 2, 3, 4, 5];
const WEEKEND: readonly Weekday[] = [6, 7];

const LOCALES: Readonly<Record<Language, string>> = { en: 'en', de: 'de' };

const formats = new Map<string, Intl.DateTimeFormat>();

function dateFormat(language: Language, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${language}|${JSON.stringify(options)}`;
  let format = formats.get(key);
  if (format === undefined) {
    format = new Intl.DateTimeFormat(LOCALES[language], options);
    formats.set(key, format);
  }
  return format;
}

/** A Monday (2024-01-01, UTC): ISO weekday `d` is `d - 1` days later. */
const MONDAY_UTC = Date.UTC(2024, 0, 1);

/** Name of an ISO weekday (`short`: "Mon"/"Mo.", `long`: "Monday"/"Montag"). */
export function weekdayName(day: Weekday, language: Language, style: 'short' | 'long' = 'short'): string {
  return dateFormat(language, { weekday: style, timeZone: 'UTC' }).format(
    MONDAY_UTC + (day - 1) * 86_400_000,
  );
}

function sameDays(days: readonly Weekday[], set: readonly Weekday[]): boolean {
  return days.length === set.length && set.every((day) => days.includes(day));
}

/** The days of a rhythm in words; `start` = at the start of the sentence (capitalized). */
export function describeDays(
  days: readonly Weekday[],
  t: ScheduleT,
  language: Language,
  position: 'start' | 'end',
): string {
  if (sameDays(days, ALL_DAYS)) return t(`rhythm.${position}.daily`);
  if (sameDays(days, WORK_DAYS)) return t(`rhythm.${position}.weekdays`);
  if (sameDays(days, WEEKEND)) return t(`rhythm.${position}.weekend`);
  const sorted = [...days].sort((a, b) => a - b);
  return formatList(
    sorted.map((day) => weekdayName(day, language)),
    { type: 'conjunction', style: 'long' },
    language,
  );
}

/** The rhythm of a plan in words. */
export function describeRecurrence(recurrence: ScheduleRecurrence, t: ScheduleT, language: Language): string {
  if (recurrence.kind === 'weekly') {
    const times = [...recurrence.times].sort();
    return t('rhythm.weekly', {
      days: describeDays(recurrence.days, t, language, 'start'),
      times: formatList(times, { type: 'conjunction', style: 'long' }, language),
    });
  }
  return t('rhythm.interval', {
    count: recurrence.everyHours,
    from: recurrence.from,
    until: recurrence.until,
    days: describeDays(recurrence.days, t, language, 'end'),
  });
}

/** The zone of this window (where the browser runs). */
export function windowTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** The zone a computer's times are in: its own when known (and valid here), else the window's. */
export function zoneOrWindow(hostZone: string | null): string {
  return hostZone !== null && isValidTimeZone(hostZone) ? hostZone : windowTimeZone();
}

/** A zone worth naming next to the times: the computer's, when it differs from the window's. */
export function shownTimeZone(hostZone: string | null, windowZone: string = windowTimeZone()): string | null {
  return hostZone !== null && hostZone !== windowZone ? hostZone : null;
}

function dayNumber(date: Date, zone: string): number {
  const wall = wallTimeOf(date, zone);
  return Date.UTC(wall.year, wall.month - 1, wall.day) / 86_400_000;
}

/**
 * A point in time in the computer's zone (`null` = the window's): the bare time today, "tomorrow" /
 * "yesterday" next to it, else weekday and date. 24-hour times like the form.
 */
export function formatWhen(
  at: string | Date,
  now: number,
  zone: string | null,
  t: ScheduleT,
  language: Language,
): string {
  const date = typeof at === 'string' ? new Date(at) : at;
  if (Number.isNaN(date.getTime())) return '';
  const resolved = zone ?? windowTimeZone();
  const time = dateFormat(language, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: resolved,
  }).format(date);
  const days = dayNumber(date, resolved) - dayNumber(new Date(now), resolved);
  if (days === 0) return t('when.today', { time });
  if (days === 1) return t('when.tomorrow', { time });
  if (days === -1) return t('when.yesterday', { time });
  const day = dateFormat(language, {
    weekday: 'short',
    day: 'numeric',
    month: 'numeric',
    timeZone: resolved,
  }).format(date);
  return t('when.date', { date: day, time });
}

/** "Tue, 12/14" / "Di., 14.12." of a calendar day; with the year when it is not `currentYear`. */
function dayText(year: number, month: number, day: number, language: Language, currentYear: number): string {
  return dateFormat(language, {
    weekday: 'short',
    day: 'numeric',
    month: 'numeric',
    ...(year === currentYear ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  }).format(Date.UTC(year, month - 1, day));
}

/**
 * The time of a one-off plan as stored – a wall time of the computer ("Tue, 12/14 09:00"), never
 * converted; the year only when it is not the current one (in `zone`, null = the window's).
 */
export function formatOnce(
  once: ScheduleOnce,
  now: number,
  zone: string | null,
  t: ScheduleT,
  language: Language,
): string {
  const [year, month, day] = once.date.split('-').map(Number);
  const current = wallTimeOf(new Date(now), zone ?? windowTimeZone()).year;
  return t('when.date', {
    date: dayText(year ?? current, month ?? 1, day ?? 1, language, current),
    time: once.time,
  });
}

/** A point in time with its date in the computer's zone ("Tue, 12/14 09:00") – done and missed plans. */
export function formatDateTime(
  at: string,
  now: number,
  zone: string | null,
  t: ScheduleT,
  language: Language,
): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '';
  const resolved = zone ?? windowTimeZone();
  const wall = wallTimeOf(date, resolved);
  const current = wallTimeOf(new Date(now), resolved).year;
  const pad = (n: number) => String(n).padStart(2, '0');
  return t('when.date', {
    date: dayText(wall.year, wall.month, wall.day, language, current),
    time: `${pad(wall.hour)}:${pad(wall.minute)}`,
  });
}
