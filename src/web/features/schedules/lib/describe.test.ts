import { describe, expect, it } from 'vitest';
import { sampleScheduleRun } from '@shared/samples';
import type { ScheduleRecurrence, ScheduleRun } from '@shared/schedules';
import { scheduleT } from '../i18n-lazy';
import {
  describeRecurrence,
  formatDateTime,
  formatOnce,
  formatWhen,
  shownTimeZone,
  weekdayName,
} from './describe';
import { doneText, doneTone, durationText, runText, runTone, type WhenContext } from './run-text';

/** WP-160 §4.3/§4.9: the rhythm and the history in words, de and en, times in the computer's zone. */

const en = scheduleT('en');
const de = scheduleT('de');

const weekly = (days: number[], times: string[]): ScheduleRecurrence => ({ kind: 'weekly', days, times });
const interval = (everyHours: number, days: number[]): ScheduleRecurrence => ({
  kind: 'interval',
  everyHours,
  from: '08:00',
  until: '18:00',
  days,
});

describe('describeRecurrence', () => {
  it('weekly: daily, weekdays, weekends, single days; several times in order', () => {
    expect(describeRecurrence(weekly([1, 2, 3, 4, 5], ['09:00']), en, 'en')).toBe('Weekdays at 09:00');
    expect(describeRecurrence(weekly([1, 2, 3, 4, 5], ['09:00']), de, 'de')).toBe('Werktags um 09:00');
    expect(describeRecurrence(weekly([1, 2, 3, 4, 5, 6, 7], ['13:00', '07:30']), en, 'en')).toBe(
      'Daily at 07:30 and 13:00',
    );
    expect(describeRecurrence(weekly([1, 2, 3, 4, 5, 6, 7], ['13:00', '07:30']), de, 'de')).toBe(
      'Täglich um 07:30 und 13:00',
    );
    expect(describeRecurrence(weekly([6, 7], ['10:00']), de, 'de')).toBe('Am Wochenende um 10:00');
    expect(describeRecurrence(weekly([1, 3, 5], ['09:00']), en, 'en')).toBe('Mon, Wed, and Fri at 09:00');
    // Short names as the runtime's ICU writes them ("Mo" or "Mo.").
    const [mo, mi, fr] = [1, 3, 5].map((day) => weekdayName(day, 'de'));
    expect(describeRecurrence(weekly([1, 3, 5], ['09:00']), de, 'de')).toBe(
      `${mo}, ${mi} und ${fr} um 09:00`,
    );
  });

  it('interval: every hour / every n hours, window and days at the end', () => {
    expect(describeRecurrence(interval(2, [1, 2, 3, 4, 5]), en, 'en')).toBe(
      'Every 2 hours, 08:00–18:00, weekdays',
    );
    expect(describeRecurrence(interval(2, [1, 2, 3, 4, 5]), de, 'de')).toBe(
      'Alle 2 Stunden, 08:00–18:00, werktags',
    );
    expect(describeRecurrence(interval(1, [1, 2, 3, 4, 5, 6, 7]), en, 'en')).toBe(
      'Every hour, 08:00–18:00, daily',
    );
    expect(describeRecurrence(interval(1, [2]), de, 'de')).toBe(
      `Jede Stunde, 08:00–18:00, ${weekdayName(2, 'de')}`,
    );
  });

  it('weekday names from Intl', () => {
    expect(weekdayName(1, 'en', 'long')).toBe('Monday');
    expect(weekdayName(7, 'de', 'long')).toBe('Sonntag');
    expect(weekdayName(3, 'de')).toMatch(/^Mi\.?$/);
    expect(weekdayName(5, 'en')).toBe('Fri');
  });
});

describe('formatWhen (zone of the computer)', () => {
  // Wednesday 2026-12-16 10:00 in Berlin (09:00 UTC).
  const now = Date.parse('2026-12-16T09:00:00.000Z');

  it('today bare, tomorrow / yesterday named, else weekday and date', () => {
    expect(formatWhen('2026-12-16T14:30:00.000Z', now, 'Europe/Berlin', en, 'en')).toBe('15:30');
    expect(formatWhen('2026-12-17T08:00:00.000Z', now, 'Europe/Berlin', en, 'en')).toBe('tomorrow 09:00');
    expect(formatWhen('2026-12-17T08:00:00.000Z', now, 'Europe/Berlin', de, 'de')).toBe('morgen 09:00');
    expect(formatWhen('2026-12-15T02:05:00.000Z', now, 'Europe/Berlin', de, 'de')).toBe('gestern 03:05');
    expect(formatWhen('2026-12-21T08:00:00.000Z', now, 'Europe/Berlin', de, 'de')).toBe('Mo., 21.12. 09:00');
    expect(formatWhen('2026-12-21T08:00:00.000Z', now, 'Europe/Berlin', en, 'en')).toBe('Mon, 12/21 09:00');
  });

  it('the day boundary is the computer’s, not UTC', () => {
    // 23:30 UTC on the 16th is already the 17th in Tokyo (08:30) – "tomorrow" there.
    expect(formatWhen('2026-12-16T23:30:00.000Z', now, 'Asia/Tokyo', en, 'en')).toBe('tomorrow 08:30');
    expect(formatWhen('2026-12-16T23:30:00.000Z', now, 'America/New_York', en, 'en')).toBe('18:30');
  });

  it('the zone is named only when it differs from the window’s', () => {
    expect(shownTimeZone('Asia/Tokyo', 'Europe/Berlin')).toBe('Asia/Tokyo');
    expect(shownTimeZone('Europe/Berlin', 'Europe/Berlin')).toBeNull();
    expect(shownTimeZone(null, 'Europe/Berlin')).toBeNull();
  });
});

describe('runText', () => {
  const now = Date.parse('2026-12-16T09:00:00.000Z');
  const context = (language: 'en' | 'de'): WhenContext => ({
    now,
    zone: 'Europe/Berlin',
    t: language === 'de' ? de : en,
    language,
  });
  const tError = (error: { code: string }) => `<${error.code}>`;

  it('every outcome with its reason, since when and limit end', () => {
    const at = '2026-12-16T02:00:00.000Z';
    const cases: [Parameters<typeof sampleScheduleRun>[0], string, string][] = [
      [{ outcome: 'queued' }, 'Starting', 'Startet'],
      [{ outcome: 'started' }, 'Started', 'Gestartet'],
      [{ outcome: 'manual' }, 'Started by hand', 'Von Hand gestartet'],
      [
        { outcome: 'deferred', reason: 'limit', limitUntil: '2026-12-16T14:47:00.000Z' },
        'Deferred – limit reached until 15:47',
        'Verschoben – Limit erreicht bis 15:47',
      ],
      [
        { outcome: 'skipped', reason: 'previous_working', since: at },
        'Skipped – previous run working since 03:00',
        'Ausgelassen – voriger Lauf arbeitet seit 03:00',
      ],
      [
        { outcome: 'skipped', reason: 'previous_waiting', since: '2026-12-16T02:05:00.000Z' },
        'Skipped – previous run waiting for you since 03:05',
        'Ausgelassen – voriger Lauf wartet auf dich seit 03:05',
      ],
      [
        { outcome: 'skipped', reason: 'limit', limitUntil: '2026-12-16T14:45:00.000Z' },
        'Skipped – limit reached until 15:45',
        'Ausgelassen – Limit erreicht bis 15:45',
      ],
      [
        {
          outcome: 'missed',
          missed: {
            count: 3,
            capped: false,
            from: '2026-12-16T01:00:00.000Z',
            until: '2026-12-16T03:00:00.000Z',
          },
        },
        '3 runs missed, 02:00–04:00 – computer off, asleep or Parallax not running',
        '3 Termine verpasst, 02:00–04:00 – Rechner aus, im Ruhezustand oder Parallax nicht gestartet',
      ],
      [
        {
          outcome: 'missed',
          missed: {
            count: 1,
            capped: false,
            from: '2026-12-16T01:00:00.000Z',
            until: '2026-12-16T01:00:00.000Z',
          },
        },
        '1 run missed – computer off, asleep or Parallax not running',
        '1 Termin verpasst – Rechner aus, im Ruhezustand oder Parallax nicht gestartet',
      ],
      [
        { outcome: 'failed', error: { code: 'CWD_NOT_FOUND', params: {} } },
        'Could not start: <CWD_NOT_FOUND>',
        'Konnte nicht starten: <CWD_NOT_FOUND>',
      ],
    ];
    for (const [patch, english, german] of cases) {
      const run = sampleScheduleRun({ dueAt: at, at, ...patch });
      expect(runText(run, context('en'), tError)).toBe(english);
      expect(runText(run, context('de'), tError)).toBe(german);
    }
  });

  it('a capped gap says "over"; problems carry a tone', () => {
    const run = sampleScheduleRun({
      outcome: 'missed',
      missed: {
        count: 1000,
        capped: true,
        from: '2026-12-01T08:00:00.000Z',
        until: '2026-12-16T08:00:00.000Z',
      },
    });
    expect(runText(run, context('en'), tError)).toMatch(/^Over 1,000 runs missed, Tue, 12\/1 09:00–09:00/);
    expect(runTone(run)).toBe('warning');
    expect(runTone(sampleScheduleRun({ outcome: 'failed' }))).toBe('error');
    expect(runTone(sampleScheduleRun({ outcome: 'manual' }))).toBe('ok');
  });
});

describe('WP-161: one-off plans, limits and stopped runs in words', () => {
  const now = Date.parse('2026-12-16T09:00:00.000Z');
  const context = (language: 'en' | 'de'): WhenContext => ({
    now,
    zone: 'Europe/Berlin',
    t: language === 'de' ? de : en,
    language,
  });
  const tError = (error: { code: string }) => `<${error.code}>`;
  const at = '2026-12-16T08:00:00.000Z';

  it('a one-off time as stored, absolute dates with the year only when it is another one', () => {
    const once = { date: '2026-12-21', time: '09:00' };
    expect(formatOnce(once, now, 'Europe/Berlin', en, 'en')).toBe('Mon, 12/21 09:00');
    expect(formatOnce(once, now, 'Europe/Berlin', de, 'de')).toMatch(/^Mo\.?, 21\.12\. 09:00$/);
    expect(formatOnce({ date: '2027-01-04', time: '07:30' }, now, 'Europe/Berlin', en, 'en')).toBe(
      'Mon, 1/4/2027 07:30',
    );
    expect(formatDateTime('2026-12-14T08:00:00.000Z', now, 'Europe/Berlin', en, 'en')).toBe(
      'Mon, 12/14 09:00',
    );
    expect(formatDateTime('2026-12-14T08:00:00.000Z', now, 'Asia/Tokyo', en, 'en')).toBe('Mon, 12/14 17:00');
  });

  it('durations of the maximum run time', () => {
    expect(durationText(15, en)).toBe('15 min');
    expect(durationText(60, en)).toBe('1 h');
    expect(durationText(480, de)).toBe('8 h');
    expect(durationText(90, de)).toBe('1 h 30 min');
  });

  it('stopped runs, paid extra usage and the threshold of the 5-hour window', () => {
    const cases: [Partial<ScheduleRun>, string, string][] = [
      [
        { outcome: 'started', stopped: { at, minutes: 60 } },
        'Started · stopped after 1 h',
        'Gestartet · nach 1 h gestoppt',
      ],
      [
        { outcome: 'manual', stopped: { at, minutes: 30 } },
        'Started by hand · stopped after 30 min',
        'Von Hand gestartet · nach 30 min gestoppt',
      ],
      [
        {
          outcome: 'deferred',
          reason: 'limit',
          limitKind: 'overage',
          limitUntil: '2026-12-16T14:45:00.000Z',
        },
        'Deferred – limit reached until 15:45, extra usage would cost money',
        'Verschoben – Limit erreicht bis 15:45, Extra-Nutzung würde Geld kosten',
      ],
      [
        { outcome: 'skipped', reason: 'limit', limitKind: 'overage', limitUntil: '2026-12-16T14:45:00.000Z' },
        'Skipped – limit reached until 15:45, extra usage would cost money',
        'Ausgelassen – Limit erreicht bis 15:45, Extra-Nutzung würde Geld kosten',
      ],
      [
        {
          outcome: 'deferred',
          reason: 'limit',
          limitKind: 'threshold',
          limitUtilization: 0.861,
          limitUntil: '2026-12-16T14:45:00.000Z',
        },
        'Deferred until 15:45 – 5-hour window at 86 %',
        'Verschoben bis 15:45 – 5-h-Fenster bei 86 %',
      ],
      [
        {
          outcome: 'skipped',
          reason: 'limit',
          limitKind: 'threshold',
          limitUtilization: 0.9,
          limitUntil: '2026-12-16T14:45:00.000Z',
        },
        'Skipped – 5-hour window at 90 % until 15:45',
        'Ausgelassen – 5-h-Fenster bei 90 % bis 15:45',
      ],
      [
        {
          outcome: 'deferred',
          reason: 'limit',
          limitKind: 'threshold',
          limitUntil: '2026-12-16T14:45:00.000Z',
        },
        'Deferred until 15:45 – 5-hour window above the threshold',
        'Verschoben bis 15:45 – 5-h-Fenster über der Schwelle',
      ],
      [
        { outcome: 'deferred', reason: 'limit', limitKind: 'limit', limitUntil: '2026-12-16T14:45:00.000Z' },
        'Deferred – limit reached until 15:45',
        'Verschoben – Limit erreicht bis 15:45',
      ],
    ];
    for (const [patch, english, german] of cases) {
      const run = sampleScheduleRun({ dueAt: at, at, ...patch });
      expect(runText(run, context('en'), tError)).toBe(english);
      expect(runText(run, context('de'), tError)).toBe(german);
    }
  });

  it('a done one-off plan: ran on, missed on, with the tone of its last entry', () => {
    const done = (run: Partial<ScheduleRun> | null) => ({
      completedAt: '2026-12-15T08:05:00.000Z',
      lastRun:
        run === null
          ? null
          : sampleScheduleRun({ dueAt: '2026-12-15T08:00:00.000Z', at: '2026-12-15T08:01:00.000Z', ...run }),
    });
    expect(doneText(done({ outcome: 'started' }), context('en'))).toBe('Done · ran on Tue, 12/15 09:01');
    expect(doneText(done({ outcome: 'started' }), context('de'))).toMatch(
      /^Erledigt · Lauf am Di\.?, 15\.12\. 09:01$/,
    );
    expect(doneText(done({ outcome: 'missed', entryId: null }), context('en'))).toBe(
      'Missed on Tue, 12/15 09:00',
    );
    expect(doneText(done({ outcome: 'missed', entryId: null }), context('de'))).toMatch(
      /^Verpasst am Di\.?, 15\.12\. 09:00$/,
    );
    expect(doneText(done(null), context('en'))).toBe('Done · ran on Tue, 12/15 09:05');
    expect(doneTone(done({ outcome: 'missed' }))).toBe('warning');
    expect(doneTone(done({ outcome: 'started' }))).toBe('ok');
  });
});
