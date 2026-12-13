import { describe, expect, it, vi } from 'vitest';
import type { Language } from '@shared/common';
import { DEFAULT_NOTIFICATION_EVENTS } from '@shared/model';
import type { ScheduleNotification } from '@shared/protocol';
import { SAMPLE_TIME, sampleId, sampleSettings, sampleTime } from '@shared/samples';
import type { NotificationKind } from '@shared/status';
import type { ToastRequest, ToastResult } from '../lib/toast';
import {
  DISABLED_NATIVE_TOASTS,
  TOAST_TEXTS,
  createNativeToasts,
  scheduleToastTag,
  scheduleToastText,
  scheduleToastTime,
  toastShowOptions,
  toastText,
} from './nativeToasts';

const ENTRY = sampleId('en', 1);

function setup(results: ToastResult[] = [], language: Language = 'en') {
  const shown: ToastRequest[] = [];
  const removed: string[] = [];
  const log = { info: vi.fn(), warn: vi.fn(), debug: vi.fn() };
  const onUnavailable = vi.fn();
  const clock = { ms: 0 };
  let n = 0;
  const next = (): Promise<ToastResult> => Promise.resolve(results[n++] ?? { kind: 'shown' });
  const toasts = createNativeToasts({
    enabled: true,
    language: () => language,
    log,
    onUnavailable,
    now: () => clock.ms,
    show: (request) => {
      shown.push(request);
      return next();
    },
    remove: (tag) => {
      removed.push(tag);
      return next();
    },
  });
  return { toasts, shown, removed, log, onUnavailable, clock };
}

const TIMEOUT: ToastResult = { kind: 'failed', reason: 'timeout', permanent: false };

describe('native toasts (WP22-03/-15, A.9)', () => {
  it('texts per language mirror the web kinds; the body names no click (Phase 1)', () => {
    expect(toastText('en', 'plan', 'Auth')).toBe('Auth – plan ready for review');
    expect(toastText('de', 'permission', 'Auth')).toBe('Auth – braucht eine Freigabe');
    for (const language of ['en', 'de'] as const) {
      expect(TOAST_TEXTS[language].body).not.toMatch(/click|klick/i);
    }
  });

  it("CR-03: the title is inserted literally ($&, $`, $', $$ are no replacement patterns)", () => {
    expect(toastText('en', 'done', 'Fix $& escaping')).toBe('Fix $& escaping – done');
    expect(toastText('de', 'error', "a$`b$'c$$d")).toBe("a$`b$'c$$d – Fehler");
  });

  it('shows with the entry id as tag, one after the other; clear removes only shown toasts', async () => {
    const { toasts, shown, removed } = setup([], 'de');
    toasts.clear(ENTRY);
    toasts.show(ENTRY, 'done', 'Mein Projekt');
    toasts.show(ENTRY, 'question', 'Mein Projekt');
    toasts.clear(ENTRY);
    toasts.clear(ENTRY);
    await toasts.idle();
    expect(shown).toEqual([
      { title: 'Mein Projekt – fertig', body: TOAST_TEXTS.de.body, tag: ENTRY },
      { title: 'Mein Projekt – hat eine Frage', body: TOAST_TEXTS.de.body, tag: ENTRY },
    ]);
    expect(removed).toEqual([ENTRY]);
    expect(toasts.available()).toBe(true);
  });

  it('a deterministic failure (CLM, WinRT missing) switches the channel off and reports it once', async () => {
    const { toasts, shown, log, onUnavailable } = setup([
      { kind: 'failed', reason: 'exit 4: error[setup]: language mode ConstrainedLanguage', permanent: true },
    ]);
    toasts.show(ENTRY, 'done', 'A');
    toasts.show(ENTRY, 'done', 'B');
    await toasts.idle();
    expect(shown).toHaveLength(1);
    expect(toasts.available()).toBe(false);
    expect(onUnavailable).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'exit 4: error[setup]: language mode ConstrainedLanguage' }),
      expect.stringContaining('stay in-app'),
    );
    toasts.show(ENTRY, 'done', 'C');
    await toasts.idle();
    expect(shown).toHaveLength(1);
  });

  it('CR-05: a timeout under load is counted, the channel stays on', async () => {
    const { toasts, shown, onUnavailable } = setup([TIMEOUT]);
    toasts.show(ENTRY, 'done', 'A');
    toasts.show(ENTRY, 'question', 'B');
    await toasts.idle();
    expect(shown.map((r) => r.title)).toEqual(['A – done', 'B – has a question']);
    expect(toasts.available()).toBe(true);
    expect(onUnavailable).not.toHaveBeenCalled();
  });

  it('CR-05: a failed History.Remove is counted, the channel stays on', async () => {
    const { toasts, shown, removed, onUnavailable } = setup([
      { kind: 'shown' },
      { kind: 'failed', reason: 'exit 3: error[remove]: Element not found.', permanent: false },
    ]);
    toasts.show(ENTRY, 'done', 'A');
    toasts.clear(ENTRY);
    toasts.show(ENTRY, 'question', 'B');
    await toasts.idle();
    expect(removed).toEqual([ENTRY]);
    expect(shown.map((r) => r.title)).toEqual(['A – done', 'B – has a question']);
    expect(toasts.available()).toBe(true);
    expect(onUnavailable).not.toHaveBeenCalled();
  });

  it('CR-05: from the third failure in a row the channel pauses (1 min, doubled); a success resets', async () => {
    const { toasts, shown, clock } = setup([TIMEOUT, TIMEOUT, TIMEOUT, TIMEOUT]);
    const show = async (title: string): Promise<void> => {
      toasts.show(ENTRY, 'done', title);
      await toasts.idle();
    };
    await show('1');
    await show('2');
    await show('3');
    expect(shown).toHaveLength(3);
    // Paused for 1 min: nothing is started.
    clock.ms = 59_999;
    await show('skipped');
    expect(shown).toHaveLength(3);
    clock.ms = 60_000;
    await show('4');
    expect(shown).toHaveLength(4);
    // Fourth failure in a row: 2 min.
    clock.ms = 60_000 + 119_999;
    await show('skipped');
    expect(shown).toHaveLength(4);
    clock.ms = 60_000 + 120_000;
    await show('5'); // succeeds → counter and pause reset
    await show('6');
    expect(shown.map((r) => r.title)).toEqual(['1', '2', '3', '4', '5', '6'].map((t) => `${t} – done`));
    expect(toasts.available()).toBe(true);
  });

  it('a burst beyond the queue is dropped instead of starting PowerShells without end', async () => {
    const gate = Promise.withResolvers<ToastResult>();
    const shown: string[] = [];
    const toasts = createNativeToasts({
      enabled: true,
      language: () => 'en',
      log: { info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
      maxQueue: 2,
      show: (request) => {
        shown.push(request.title);
        return gate.promise;
      },
    });
    for (let i = 0; i < 5; i += 1) toasts.show(sampleId('en', i + 1), 'done', `T${String(i)}`);
    gate.resolve({ kind: 'shown' });
    await toasts.idle();
    expect(shown).toEqual(['T0 – done', 'T1 – done']);
  });

  it('ADR-109 (WP-34): show with options passes launchUri and silent to the toast request', async () => {
    const { toasts, shown } = setup();
    toasts.show(ENTRY, 'done', 'A', { launchUri: `parallax://session/${ENTRY}`, silent: true });
    toasts.show(ENTRY, 'error', 'B', { launchUri: null, silent: false });
    await toasts.idle();
    expect(shown).toEqual([
      {
        title: 'A – done',
        body: TOAST_TEXTS.en.body,
        tag: ENTRY,
        launchUri: `parallax://session/${ENTRY}`,
        silent: true,
        // WP-106: the click action of a Linux toast (ignored on Windows).
        actionLabel: TOAST_TEXTS.en.open,
      },
      { title: 'B – error', body: TOAST_TEXTS.en.body, tag: ENTRY, launchUri: null, silent: false },
    ]);
  });

  it('WP-130 (ADR-274): a message from Claude brings its own second line', async () => {
    const { toasts, shown } = setup([], 'de');
    toasts.show(ENTRY, 'message', 'Nachtlauf', { launchUri: null, silent: false, body: 'Build ist grün' });
    toasts.show(ENTRY, 'message', 'Nachtlauf', { launchUri: null, silent: false, body: null });
    await toasts.idle();
    expect(shown).toEqual([
      {
        title: 'Nachtlauf – Nachricht von Claude',
        body: 'Build ist grün',
        tag: ENTRY,
        launchUri: null,
        silent: false,
      },
      {
        title: 'Nachtlauf – Nachricht von Claude',
        body: TOAST_TEXTS.de.body,
        tag: ENTRY,
        launchUri: null,
        silent: false,
      },
    ]);
  });

  it.each<[string, NotificationKind, boolean, string | null, { launchUri: string | null; silent: boolean }]>([
    [
      'handler registered, sound on',
      'permission',
      true,
      'parallax://session/x',
      { launchUri: 'parallax://session/x', silent: false },
    ],
    ['no handler (openOnClick off)', 'done', true, null, { launchUri: null, silent: false }],
    [
      'sound off for the event',
      'question',
      false,
      'parallax://session/x',
      { launchUri: 'parallax://session/x', silent: true },
    ],
  ])('toastShowOptions: %s', (_name, kind, sound, uri, expected) => {
    const settings = sampleSettings();
    const events = {
      ...settings.notifications.events,
      [kind]: { ...settings.notifications.events[kind], sound },
    };
    const asked: string[] = [];
    const system = {
      toastLaunchUri: (entryId: string) => {
        asked.push(entryId);
        return uri;
      },
    };
    expect(
      toastShowOptions(
        ENTRY,
        kind,
        { ...settings, notifications: { ...settings.notifications, events } },
        system,
      ),
    ).toEqual(expected);
    expect(asked).toEqual([ENTRY]);
  });

  it('toastShowOptions without a system integration: no click target; rate_limit is silent by default', () => {
    expect(toastShowOptions(ENTRY, 'rate_limit', sampleSettings(), undefined)).toEqual({
      launchUri: null,
      silent: !DEFAULT_NOTIFICATION_EVENTS.rate_limit.sound,
    });
    expect(toastShowOptions(ENTRY, 'done', sampleSettings(), null)).toEqual({
      launchUri: null,
      silent: false,
    });
  });

  it('ADR-122: silent when a window got the notification too (it plays the sound), whatever the setting', () => {
    expect(toastShowOptions(ENTRY, 'done', sampleSettings(), null, true)).toEqual({
      launchUri: null,
      silent: true,
    });
    expect(toastShowOptions(ENTRY, 'done', sampleSettings(), null, false).silent).toBe(false);
  });

  it('disabled: never available, does nothing', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), debug: vi.fn() };
    expect(createNativeToasts({ enabled: false, language: () => 'en', log })).toBe(DISABLED_NATIVE_TOASTS);
    expect(DISABLED_NATIVE_TOASTS.available()).toBe(false);
    DISABLED_NATIVE_TOASTS.show(ENTRY, 'done', 'x');
    DISABLED_NATIVE_TOASTS.clear(ENTRY);
    await DISABLED_NATIVE_TOASTS.idle();
  });
});

describe('notices about plans (WP-160, ADR-316)', () => {
  const NOW = Date.parse(SAMPLE_TIME);

  function notice(p: Partial<ScheduleNotification> = {}): ScheduleNotification {
    return {
      id: 'schedule-notice-1',
      kind: 'missed',
      delivery: 'system',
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
      ...p,
    };
  }

  const timeOnly = (language: Language, iso: string) =>
    new Intl.DateTimeFormat(language, { timeStyle: 'short' }).format(new Date(iso));
  const withDate = (language: Language, iso: string) =>
    new Intl.DateTimeFormat(language, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso));

  it('scheduleToastTime: the time today, date and time on another day', () => {
    const today = sampleTime(-1800);
    const earlier = sampleTime(-3 * 86_400);
    for (const language of ['en', 'de'] as const) {
      expect(scheduleToastTime(language, today, NOW)).toBe(timeOnly(language, today));
      expect(scheduleToastTime(language, earlier, NOW)).toBe(withDate(language, earlier));
      expect(scheduleToastTime(language, earlier, NOW)).not.toBe(timeOnly(language, earlier));
    }
  });

  it.each<[string, Partial<ScheduleNotification>, string, string]>([
    [
      'missed, one plan, one run',
      {},
      'Schedule “Nightly check” missed 1 run – computer off, asleep or Parallax not running',
      'Plan „Nightly check“ hat 1 Termin verpasst – Rechner aus, im Ruhezustand oder Parallax nicht gestartet',
    ],
    [
      'missed, one plan, several runs',
      { count: 4 },
      'Schedule “Nightly check” missed 4 runs – computer off, asleep or Parallax not running',
      'Plan „Nightly check“ hat 4 Termine verpasst – Rechner aus, im Ruhezustand oder Parallax nicht gestartet',
    ],
    [
      'missed, several plans',
      { scheduleIds: [sampleId('sc', 1), sampleId('sc', 2)], names: ['Nightly check', 'Tests'], count: 5 },
      '2 schedules missed 5 runs – computer off, asleep or Parallax not running',
      '2 Pläne haben 5 Termine verpasst – Rechner aus, im Ruhezustand oder Parallax nicht gestartet',
    ],
    [
      'failed',
      { kind: 'failed' },
      'Schedule “Nightly check” could not start',
      'Plan „Nightly check“ konnte nicht starten',
    ],
    [
      'skipped without a cause',
      { kind: 'skipped' },
      'Schedule “Nightly check” skipped',
      'Plan „Nightly check“ ausgelassen',
    ],
    [
      'skipped, previous run without a time',
      { kind: 'skipped', reason: 'previous_working' },
      'Schedule “Nightly check” skipped',
      'Plan „Nightly check“ ausgelassen',
    ],
    [
      'skipped, limit without an end',
      { kind: 'skipped', reason: 'limit' },
      'Schedule “Nightly check” skipped',
      'Plan „Nightly check“ ausgelassen',
    ],
  ])('scheduleToastText: %s', (_name, patch, en, de) => {
    expect(scheduleToastText('en', notice(patch), NOW)).toBe(en);
    expect(scheduleToastText('de', notice(patch), NOW)).toBe(de);
  });

  it('scheduleToastText: skipped with the time since when / until when', () => {
    const since = sampleTime(-1800);
    const until = sampleTime(-3 * 86_400);
    const working = notice({ kind: 'skipped', reason: 'previous_working', since });
    const waiting = notice({ kind: 'skipped', reason: 'previous_waiting', since });
    const limit = notice({ kind: 'skipped', reason: 'limit', limitUntil: until });
    expect(scheduleToastText('en', working, NOW)).toBe(
      `Schedule “Nightly check” skipped – the previous run has been working since ${timeOnly('en', since)}`,
    );
    expect(scheduleToastText('de', waiting, NOW)).toBe(
      `Plan „Nightly check“ ausgelassen – voriger Lauf wartet auf dich seit ${timeOnly('de', since)}`,
    );
    expect(scheduleToastText('en', waiting, NOW)).toBe(
      `Schedule “Nightly check” skipped – the previous run has been waiting for you since ${timeOnly('en', since)}`,
    );
    expect(scheduleToastText('en', limit, NOW)).toBe(
      `Schedule “Nightly check” skipped – usage limit reached until ${withDate('en', until)}`,
    );
    expect(scheduleToastText('de', limit, NOW)).toBe(
      `Plan „Nightly check“ ausgelassen – Limit erreicht bis ${withDate('de', until)}`,
    );
  });

  it('scheduleToastText: the name is inserted literally ($& and placeholders stay)', () => {
    expect(scheduleToastText('en', notice({ kind: 'failed', names: ['Fix $& {count} $$'] }), NOW)).toBe(
      'Schedule “Fix $& {count} $$” could not start',
    );
    // No name (should not happen): an empty one instead of the placeholder.
    expect(scheduleToastText('en', notice({ kind: 'failed', names: [] }), NOW)).toBe(
      'Schedule “” could not start',
    );
  });

  it('scheduleToastTag: sn_ + 32 hex, deterministic, never an entry id', () => {
    const tag = scheduleToastTag('schedule-notice-1');
    expect(tag).toMatch(/^sn_[0-9a-f]{32}$/);
    expect(tag.length).toBeLessThanOrEqual(64);
    expect(scheduleToastTag('schedule-notice-1')).toBe(tag);
    expect(scheduleToastTag('schedule-notice-2')).not.toBe(tag);
    expect(scheduleToastTag('x'.repeat(500)).length).toBeLessThanOrEqual(64);
  });

  it('showSchedule: own tag, click target as given, silent as asked, texts of the language', async () => {
    const { toasts, shown, clock } = setup([], 'de');
    clock.ms = NOW;
    toasts.showSchedule(notice({ kind: 'failed' }), { silent: true, launchUri: null });
    toasts.showSchedule(notice({ id: 'schedule-notice-2', count: 3 }), { silent: false, launchUri: null });
    toasts.showSchedule(notice({ id: 'schedule-notice-3', kind: 'stopped', stoppedMinutes: 60 }), {
      silent: false,
      launchUri: 'parallax://schedules',
    });
    await toasts.idle();
    expect(shown).toEqual([
      {
        title: 'Plan „Nightly check“ konnte nicht starten',
        body: TOAST_TEXTS.de.schedules.body,
        tag: scheduleToastTag('schedule-notice-1'),
        launchUri: null,
        silent: true,
      },
      {
        title:
          'Plan „Nightly check“ hat 3 Termine verpasst – Rechner aus, im Ruhezustand oder Parallax nicht gestartet',
        body: TOAST_TEXTS.de.schedules.body,
        tag: scheduleToastTag('schedule-notice-2'),
        launchUri: null,
        silent: false,
      },
      {
        title: 'Plan „Nightly check“: Lauf nach 60 min gestoppt (höchste Laufzeit)',
        body: TOAST_TEXTS.de.schedules.body,
        tag: scheduleToastTag('schedule-notice-3'),
        launchUri: 'parallax://schedules',
        silent: false,
        actionLabel: TOAST_TEXTS.de.open,
      },
    ]);
  });

  it('WP-161: names the limit kind of a skipped plan and a message scheduled for later', () => {
    const until = '2026-12-13T15:00:00.000Z';
    const overage = notice({ kind: 'skipped', reason: 'limit', limitUntil: until, limitKind: 'overage' });
    expect(scheduleToastText('en', overage, NOW)).toContain('extra usage would cost money');
    const threshold = notice({
      kind: 'skipped',
      reason: 'limit',
      limitUntil: until,
      limitKind: 'threshold',
      thresholdPercent: 80,
    });
    expect(scheduleToastText('en', threshold, NOW)).toContain('above 80 %');
    expect(toastText('de', 'error', 'Bericht', null, 'late')).toBe('Bericht – geplante Nachricht verpasst');
    expect(toastText('en', 'error', 'Report', null, 'failed')).toBe('Report – the scheduled message could not be sent');
  });
});
