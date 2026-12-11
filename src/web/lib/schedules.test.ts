import { describe, expect, it } from 'vitest';
import { sampleId, sampleScheduleRun, sampleScheduleSummary } from '@shared/samples';
import { dueParts, summarizeSchedules, windowTimeZone } from './schedules';

/** WP-160 (§4.8, §4.9): the summary over every computer and the due time of a run, zone as a parameter. */

const BERLIN = 'Europe/Berlin';

/** Monday 14.12.2026, 09:00 in Berlin (08:00 UTC). */
const MONDAY_9 = Date.parse('2026-12-14T08:00:00.000Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function plan(n: number, p: Parameters<typeof sampleScheduleSummary>[0] = {}) {
  return sampleScheduleSummary({ id: sampleId('sc', n), name: `Plan ${String(n)}`, problems: 0, ...p });
}

describe('summarizeSchedules', () => {
  it('nothing without plans', () => {
    expect(summarizeSchedules([])).toEqual({ count: 0, nextAt: null, problems: 0, problemKind: null });
    expect(summarizeSchedules([[], []]).count).toBe(0);
  });

  it('counts the plans of every computer and takes the earliest next start over all of them', () => {
    const local = [plan(1, { nextDueAt: '2026-12-14T10:00:00.000Z' })];
    const other = [
      plan(2, { nextDueAt: '2026-12-14T09:00:00.000Z' }),
      plan(3, { nextDueAt: '2026-12-15T09:00:00.000Z' }),
    ];
    const overview = summarizeSchedules([local, other]);
    expect(overview.count).toBe(3);
    expect(overview.nextAt).toBe(Date.parse('2026-12-14T09:00:00.000Z'));
  });

  it('a paused plan counts but has no next start; a deferred start before the due time counts', () => {
    const overview = summarizeSchedules([
      [
        plan(1, { paused: true, pausedBy: 'user', nextDueAt: '2026-12-14T07:00:00.000Z' }),
        plan(2, {
          nextDueAt: '2026-12-15T09:00:00.000Z',
          deferred: { dueAt: '2026-12-14T09:00:00.000Z', until: '2026-12-14T13:47:00.000Z' },
        }),
      ],
    ]);
    expect(overview.count).toBe(2);
    expect(overview.nextAt).toBe(Date.parse('2026-12-14T13:47:00.000Z'));
    expect(summarizeSchedules([[plan(1, { paused: true, nextDueAt: null })]]).nextAt).toBeNull();
  });

  it('sums the problems; one kind for all of them, else mixed', () => {
    const missed = sampleScheduleRun({ outcome: 'missed', entryId: null });
    const failed = sampleScheduleRun({ outcome: 'failed', entryId: null });
    const started = sampleScheduleRun();
    expect(summarizeSchedules([[plan(1, { problems: 1, lastRun: missed })]])).toMatchObject({
      problems: 1,
      problemKind: 'missed',
    });
    // Two computers, both one missed due time.
    expect(
      summarizeSchedules([
        [plan(1, { problems: 1, lastRun: missed })],
        [plan(2, { problems: 1, lastRun: missed })],
      ]),
    ).toMatchObject({ problems: 2, problemKind: 'missed' });
    expect(
      summarizeSchedules([
        [plan(1, { problems: 1, lastRun: missed }), plan(2, { problems: 1, lastRun: failed })],
      ]),
    ).toMatchObject({ problems: 2, problemKind: 'mixed' });
    // More than one entry of a plan: only the newest one's kind is known.
    expect(summarizeSchedules([[plan(1, { problems: 2, lastRun: missed })]]).problemKind).toBe('mixed');
    // A start after the problem: its kind is not known either.
    expect(summarizeSchedules([[plan(1, { problems: 1, lastRun: started })]]).problemKind).toBe('mixed');
    expect(summarizeSchedules([[plan(1, { lastRun: missed })]]).problemKind).toBeNull();
  });
});

describe('dueParts', () => {
  it('today: only the time (in the language’s style)', () => {
    expect(dueParts(MONDAY_9, MONDAY_9 + 2 * HOUR, 'de', BERLIN)).toMatchObject({
      when: 'today',
      time: '09:00',
    });
    expect(dueParts(MONDAY_9, MONDAY_9 + 2 * HOUR, 'en', BERLIN)).toMatchObject({
      when: 'today',
      time: '9:00 AM',
    });
  });

  it('another day within six days: the weekday; further away: the date', () => {
    expect(dueParts(MONDAY_9, MONDAY_9 + DAY, 'de', BERLIN)).toEqual({
      when: 'week',
      weekday: 'Mo',
      date: '14.12.',
      time: '09:00',
    });
    expect(dueParts(MONDAY_9, MONDAY_9 - 6 * DAY, 'en', BERLIN)).toMatchObject({
      when: 'week',
      weekday: 'Mon',
    });
    expect(dueParts(MONDAY_9, MONDAY_9 + 7 * DAY, 'en', BERLIN)).toMatchObject({
      when: 'date',
      date: '12/14',
    });
  });

  it('days are those of the zone', () => {
    // 23:30 UTC is 00:30 of the next day in Berlin.
    const late = Date.parse('2026-12-14T23:30:00.000Z');
    const noon = Date.parse('2026-12-14T12:00:00.000Z');
    expect(dueParts(late, noon, 'en', 'UTC')).toMatchObject({ when: 'today', time: '11:30 PM' });
    expect(dueParts(late, noon, 'de', BERLIN)).toMatchObject({ when: 'week', weekday: 'Di', time: '00:30' });
    expect(dueParts(new Date(late).toISOString(), noon, 'de', BERLIN).date).toBe('15.12.');
  });

  it('without a zone: the window’s', () => {
    expect(windowTimeZone()).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(dueParts(MONDAY_9, MONDAY_9, 'de')).toEqual(dueParts(MONDAY_9, MONDAY_9, 'de', windowTimeZone()));
  });
});
