import { describe, expect, it } from 'vitest';
import { STANDARD_PROFILE_ID } from '@shared/common';
import { sampleHostState, sampleId, sampleProfileSummary, sampleRateLimitInfo } from '@shared/samples';
import { onceAt, onceDateRange, oncePicks, parseOnce, profileLimitInfo, reachedLimitUntil } from './once';

/** WP-161 §A/§B: one-off times in the computer's zone, the quick picks, the reached limit of a profile. */

const ZONE = 'Europe/Berlin';
const iso = (ms: number) => new Date(ms).toISOString();
/** Mon 2026-12-14 14:20:30 in Berlin. */
const NOW = Date.UTC(2026, 11, 14, 13, 20, 30);

describe('one-off times', () => {
  it('an instant as a wall time of the computer, rounded up to the minute', () => {
    expect(onceAt(NOW, ZONE)).toEqual({ date: '2026-12-14', time: '14:21' });
    expect(onceAt(NOW, 'Asia/Tokyo')).toEqual({ date: '2026-12-14', time: '22:21' });
    expect(onceAt(Date.UTC(2026, 11, 31, 23, 30), ZONE)).toEqual({ date: '2027-01-01', time: '00:30' });
  });

  it('date and time of the fields; the range of the date field', () => {
    expect(parseOnce('2026-12-15', '09:00')).toEqual({ date: '2026-12-15', time: '09:00' });
    expect(parseOnce('2026-13-01', '09:00')).toBeNull();
    expect(parseOnce('2026-12-15', '9:00')).toBeNull();
    expect(onceDateRange(NOW, ZONE)).toEqual({ min: '2026-12-14', max: '2027-12-14' });
  });

  it('quick picks: in an hour, a sensible time today, tomorrow 09:00', () => {
    expect(oncePicks(NOW, ZONE, null)).toEqual([
      { kind: 'inOneHour', once: { date: '2026-12-14', time: '15:21' } },
      { kind: 'today', once: { date: '2026-12-14', time: '18:00' } },
      { kind: 'tomorrow', once: { date: '2026-12-15', time: '09:00' } },
    ]);
    // 09:10: noon is the next one; 21:40: nothing sensible left today.
    expect(oncePicks(Date.UTC(2026, 11, 14, 8, 10), ZONE, null)[1]).toEqual({
      kind: 'today',
      once: { date: '2026-12-14', time: '12:00' },
    });
    expect(oncePicks(Date.UTC(2026, 11, 14, 20, 40), ZONE, null).map((pick) => pick.kind)).toEqual([
      'inOneHour',
      'tomorrow',
    ]);
  });

  it('with a reached limit: its reset plus two minutes', () => {
    const reset = Date.UTC(2026, 11, 14, 16, 40, 10);
    const picks = oncePicks(NOW, ZONE, reset);
    expect(picks.at(-1)).toEqual({ kind: 'afterReset', once: { date: '2026-12-14', time: '17:43' } });
  });
});

describe('the reached limit of a profile', () => {
  it('a window used up with a future reset; the latest of several; a passed reset is history', () => {
    const fiveHours = NOW + 3_600_000;
    const week = NOW + 3 * 86_400_000;
    expect(
      reachedLimitUntil(
        sampleRateLimitInfo({
          status: 'allowed',
          windows: { five_hour: { utilization: 1, resetsAt: iso(fiveHours) } },
          resetsAt: iso(fiveHours),
          utilization: 1,
        }),
        NOW,
      ),
    ).toBe(fiveHours);
    expect(
      reachedLimitUntil(
        sampleRateLimitInfo({
          windows: {
            five_hour: { utilization: 1, resetsAt: iso(fiveHours) },
            seven_day: { utilization: 1.02, resetsAt: iso(week) },
          },
        }),
        NOW,
      ),
    ).toBe(week);
    // Paid extra usage used up counts too (plans never start into it).
    expect(
      reachedLimitUntil(
        sampleRateLimitInfo({
          rateLimitType: 'five_hour',
          utilization: 0.5,
          windows: {
            five_hour: { utilization: 0.5, resetsAt: iso(fiveHours) },
            overage: { utilization: 1, resetsAt: iso(week) },
          },
        }),
        NOW,
      ),
    ).toBe(week);
    expect(
      reachedLimitUntil(
        sampleRateLimitInfo({ windows: { five_hour: { utilization: 1, resetsAt: iso(NOW - 1000) } } }),
        NOW,
      ),
    ).toBeNull();
  });

  it('a refused event counts when its window’s use is unknown, not when it is below 100 %', () => {
    const reset = iso(NOW + 600_000);
    expect(
      reachedLimitUntil(
        sampleRateLimitInfo({
          status: 'rejected',
          rateLimitType: null,
          utilization: null,
          resetsAt: reset,
          windows: {},
        }),
        NOW,
      ),
    ).toBe(Date.parse(reset));
    expect(
      reachedLimitUntil(
        sampleRateLimitInfo({
          status: 'rejected',
          resetsAt: reset,
          windows: { five_hour: { utilization: 0.4, resetsAt: reset } },
        }),
        NOW,
      ),
    ).toBeNull();
    expect(reachedLimitUntil(sampleRateLimitInfo(), NOW)).toBeNull();
    expect(reachedLimitUntil(null, NOW)).toBeNull();
  });

  it('profiles sharing a config folder share the newest report', () => {
    const work = sampleId('pf', 7);
    const other = sampleId('pf', 8);
    const older = sampleRateLimitInfo({ at: iso(NOW - 60_000) });
    const newer = sampleRateLimitInfo({ at: iso(NOW), utilization: 1 });
    const hostState = sampleHostState({
      profiles: [
        sampleProfileSummary({ configDir: 'C:\\Users\\<USER>\\.claude-work' }),
        sampleProfileSummary({ id: work, configDir: 'c:\\users\\<user>\\.claude-work' }),
        sampleProfileSummary({ id: other, configDir: null }),
      ],
      accountLimits: { [STANDARD_PROFILE_ID]: older, [work]: newer },
    });
    expect(profileLimitInfo(hostState, STANDARD_PROFILE_ID)).toBe(newer);
    expect(profileLimitInfo(hostState, other)).toBeNull();
  });
});
