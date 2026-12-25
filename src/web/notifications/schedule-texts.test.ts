import { afterEach, describe, expect, it } from 'vitest';
import { LOCAL_HOST_ID } from '@shared/common';
import { SAMPLE_TIME, sampleId, sampleTime } from '@shared/samples';
import { setLanguage, t } from '@web/i18n';
import { formatDateTime, formatTime } from '@web/i18n/format';
import type { ClientScheduleNotice } from '@web/state/store';
import { scheduleNoticeContent, scheduleNoticeTime, type ScheduleNoticeText } from './schedule-texts';

const NOW = Date.parse(SAMPLE_TIME);
const EARLIER = sampleTime(-3 * 86_400);

function notice(p: Partial<ClientScheduleNotice> = {}): ClientScheduleNotice {
  return {
    id: 'schedule-notice-1',
    kind: 'missed',
    delivery: 'in_app',
    at: SAMPLE_TIME,
    scheduleIds: [sampleId('sc', 1)],
    names: ['Nightly check'],
    count: 1,
    reason: null,
    since: null,
    limitUntil: null,
    limitKind: null,
    thresholdPercent: null,
    stoppedMinutes: null,
    entryId: null,
    windowNotified: false,
    hostId: LOCAL_HOST_ID,
    ...p,
  };
}

const text = (content: ScheduleNoticeText): string => t(content.text, content.params);

afterEach(() => {
  setLanguage('en');
});

describe('scheduleNoticeTime (WP-160)', () => {
  it('a time of today shows the time only, another day date and time', () => {
    expect(scheduleNoticeTime(SAMPLE_TIME, NOW)).toBe(formatTime(SAMPLE_TIME, 'en'));
    expect(scheduleNoticeTime(EARLIER, NOW)).toBe(formatDateTime(EARLIER, 'en'));
    expect(scheduleNoticeTime(EARLIER, NOW)).not.toBe(formatTime(EARLIER, 'en'));
  });

  it('follows the UI language', () => {
    setLanguage('de');
    expect(scheduleNoticeTime(SAMPLE_TIME, NOW)).toBe(formatTime(SAMPLE_TIME, 'de'));
    expect(scheduleNoticeTime(EARLIER, NOW)).toBe(formatDateTime(EARLIER, 'de'));
  });
});

describe('scheduleNoticeContent (WP-160, ADR-316)', () => {
  it('missed by one plan: its name and the count (plural)', () => {
    expect(scheduleNoticeContent(notice(), NOW)).toEqual({
      text: 'shell.notifications.schedules.missedOne',
      params: { name: 'Nightly check', count: 1 },
    });
    expect(text(scheduleNoticeContent(notice(), NOW))).toBe(
      'Schedule “Nightly check” missed 1 run – computer off, asleep or Parallax not running',
    );
    expect(text(scheduleNoticeContent(notice({ count: 4 }), NOW))).toBe(
      'Schedule “Nightly check” missed 4 runs – computer off, asleep or Parallax not running',
    );
    setLanguage('de');
    expect(text(scheduleNoticeContent(notice(), NOW))).toBe(
      'Zeitplan „Nightly check“ hat 1 Termin verpasst – Rechner aus, im Ruhezustand oder Parallax nicht gestartet',
    );
    expect(text(scheduleNoticeContent(notice({ count: 4 }), NOW))).toBe(
      'Zeitplan „Nightly check“ hat 4 Termine verpasst – Rechner aus, im Ruhezustand oder Parallax nicht gestartet',
    );
  });

  it('missed by several plans: the number of plans and of runs, no names', () => {
    const many = notice({
      scheduleIds: [sampleId('sc', 1), sampleId('sc', 2), sampleId('sc', 3)],
      names: ['Nightly check', 'Tests', 'Report'],
      count: 7,
    });
    expect(scheduleNoticeContent(many, NOW)).toEqual({
      text: 'shell.notifications.schedules.missedMany',
      params: { plans: 3, count: 7 },
    });
    expect(text(scheduleNoticeContent(many, NOW))).toBe(
      '3 schedules missed 7 runs – computer off, asleep or Parallax not running',
    );
    setLanguage('de');
    expect(text(scheduleNoticeContent(many, NOW))).toBe(
      '3 Zeitpläne haben 7 Termine verpasst – Rechner aus, im Ruhezustand oder Parallax nicht gestartet',
    );
  });

  it('skipped because the previous run is still working or waiting: since when', () => {
    const working = notice({ kind: 'skipped', reason: 'previous_working', since: SAMPLE_TIME });
    const waiting = notice({ kind: 'skipped', reason: 'previous_waiting', since: EARLIER });
    expect(scheduleNoticeContent(working, NOW)).toEqual({
      text: 'shell.notifications.schedules.skippedWorking',
      params: { name: 'Nightly check', since: formatTime(SAMPLE_TIME, 'en') },
    });
    expect(text(scheduleNoticeContent(working, NOW))).toBe(
      `Schedule “Nightly check” skipped – the previous run has been working since ${formatTime(SAMPLE_TIME, 'en')}`,
    );
    expect(text(scheduleNoticeContent(waiting, NOW))).toBe(
      `Schedule “Nightly check” skipped – the previous run has been waiting for you since ${formatDateTime(EARLIER, 'en')}`,
    );
    setLanguage('de');
    expect(text(scheduleNoticeContent(working, NOW))).toBe(
      `Zeitplan „Nightly check“ ausgelassen – voriger Lauf läuft noch seit ${formatTime(SAMPLE_TIME, 'de')}`,
    );
    expect(text(scheduleNoticeContent(waiting, NOW))).toBe(
      `Zeitplan „Nightly check“ ausgelassen – voriger Lauf wartet auf dich seit ${formatDateTime(EARLIER, 'de')}`,
    );
  });

  it('skipped at a usage limit: until when; without an end the plain text', () => {
    const limit = notice({ kind: 'skipped', reason: 'limit', limitUntil: EARLIER });
    expect(scheduleNoticeContent(limit, NOW)).toEqual({
      text: 'shell.notifications.schedules.skippedLimit',
      params: { name: 'Nightly check', until: formatDateTime(EARLIER, 'en') },
    });
    expect(text(scheduleNoticeContent(limit, NOW))).toBe(
      `Schedule “Nightly check” skipped – usage limit reached until ${formatDateTime(EARLIER, 'en')}`,
    );
    expect(scheduleNoticeContent(notice({ kind: 'skipped', reason: 'limit' }), NOW)).toEqual({
      text: 'shell.notifications.schedules.skipped',
      params: { name: 'Nightly check' },
    });
    setLanguage('de');
    expect(text(scheduleNoticeContent(limit, NOW))).toBe(
      `Zeitplan „Nightly check“ ausgelassen – Limit erreicht bis ${formatDateTime(EARLIER, 'de')}`,
    );
  });

  it('skipped without a cause or without its time: the plain text', () => {
    const plain = { text: 'shell.notifications.schedules.skipped', params: { name: 'Nightly check' } };
    expect(scheduleNoticeContent(notice({ kind: 'skipped' }), NOW)).toEqual(plain);
    expect(scheduleNoticeContent(notice({ kind: 'skipped', reason: 'previous_working' }), NOW)).toEqual(
      plain,
    );
    expect(scheduleNoticeContent(notice({ kind: 'skipped', reason: 'previous_waiting' }), NOW)).toEqual(
      plain,
    );
    // A time without a cause says nothing either.
    expect(scheduleNoticeContent(notice({ kind: 'skipped', since: SAMPLE_TIME }), NOW)).toEqual(plain);
    expect(text(scheduleNoticeContent(notice({ kind: 'skipped' }), NOW))).toBe(
      'Schedule “Nightly check” skipped',
    );
    setLanguage('de');
    expect(text(scheduleNoticeContent(notice({ kind: 'skipped' }), NOW))).toBe(
      'Zeitplan „Nightly check“ ausgelassen',
    );
  });

  it('failed: the plan could not start', () => {
    expect(scheduleNoticeContent(notice({ kind: 'failed' }), NOW)).toEqual({
      text: 'shell.notifications.schedules.failed',
      params: { name: 'Nightly check' },
    });
    expect(text(scheduleNoticeContent(notice({ kind: 'failed' }), NOW))).toBe(
      'Schedule “Nightly check” could not start',
    );
    setLanguage('de');
    expect(text(scheduleNoticeContent(notice({ kind: 'failed' }), NOW))).toBe(
      'Zeitplan „Nightly check“ konnte nicht starten',
    );
  });

  it('the name goes in literally; no name gives an empty one', () => {
    expect(text(scheduleNoticeContent(notice({ kind: 'failed', names: ['A $& {count}'] }), NOW))).toBe(
      'Schedule “A $& {count}” could not start',
    );
    expect(text(scheduleNoticeContent(notice({ kind: 'failed', names: [] }), NOW))).toBe(
      'Schedule “” could not start',
    );
  });
});
