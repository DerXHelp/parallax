import { describe, expect, it } from 'vitest';
import { LIMITS, type EntryId, type HostId, type Language } from '@shared/common';
import type { RemoteHost, Settings } from '@shared/model';
import type { Notification, ScheduleNotification } from '@shared/protocol';
import {
  SAMPLE_REMOTE_HOST_ID,
  SAMPLE_TIME,
  sampleId,
  sampleNotificationSettings,
  sampleRemoteHost,
  sampleSettings,
  sampleTime,
} from '@shared/samples';
import type { NotificationKind } from '@shared/status';
import type { ToastRequest, ToastResult } from '../lib/toast';
import type { RelayEvents } from './ports';
import { scheduleToastText } from '../sessions/nativeToasts';
import {
  RELAY_SCHEDULE_TOAST_BODY,
  RELAY_TOAST_BODY,
  relayToastBody,
  RELAY_TOAST_RATE,
  createRelayToasts,
  relayScheduleToastTag,
  relayToastTag,
  type RelayToastsOptions,
} from './relayToasts';

const HOST: HostId = SAMPLE_REMOTE_HOST_ID;
const OTHER_HOST: HostId = 'computer-c';
const ENTRY: EntryId = sampleId('en', 1);
const ENTRY_2: EntryId = sampleId('en', 2);

function notification(p: Partial<Notification> = {}): Notification {
  return {
    id: 'n1',
    kind: 'permission',
    entryId: ENTRY,
    title: 'Auth service',
    body: null,
    textQuestionCount: null,
    laterPrompt: null,
    delivery: 'system',
    at: sampleTime(),
    windowNotified: false,
    ...p,
  };
}

interface Rig {
  relay: RelayEvents;
  /** Sets `list()` and fires the change listeners. */
  setHosts(hosts: RemoteHost[]): void;
  shown: ToastRequest[];
  removed: string[];
  settings: { value: Settings };
  results: ToastResult[];
  listeners(): { relay: number; change: number };
  idle(): Promise<void>;
  close(): void;
}

function rig(extra: Partial<RelayToastsOptions> = {}): Rig {
  let hosts: RemoteHost[] = [
    sampleRemoteHost(),
    sampleRemoteHost({ hostId: OTHER_HOST, name: 'Computer C' }),
  ];
  const relayListeners = new Set<RelayEvents>();
  const changeListeners = new Set<() => void>();
  const shown: ToastRequest[] = [];
  const removed: string[] = [];
  const results: ToastResult[] = [];
  const settings = { value: sampleSettings() };
  const toasts = createRelayToasts({
    hosts: {
      list: () => hosts,
      onRelay: (listener) => {
        relayListeners.add(listener);
        return () => {
          relayListeners.delete(listener);
        };
      },
      onChange: (listener) => {
        changeListeners.add(listener);
        return () => {
          changeListeners.delete(listener);
        };
      },
    },
    settings: () => settings.value,
    enabled: true,
    show: (request) => {
      shown.push(request);
      return Promise.resolve(results.shift() ?? { kind: 'shown' });
    },
    remove: (tag) => {
      removed.push(tag);
      return Promise.resolve(results.shift() ?? { kind: 'removed' });
    },
    ...extra,
  });
  return {
    relay: {
      notify: (hostId, n) => {
        for (const listener of relayListeners) listener.notify(hostId, n);
      },
      clear: (hostId, entryId) => {
        for (const listener of relayListeners) listener.clear(hostId, entryId);
      },
      notifySchedule: (hostId, n) => {
        for (const listener of relayListeners) listener.notifySchedule(hostId, n);
      },
    },
    setHosts(next) {
      hosts = next;
      for (const listener of changeListeners) listener();
    },
    shown,
    removed,
    settings,
    results,
    listeners: () => ({ relay: relayListeners.size, change: changeListeners.size }),
    idle: () => toasts.idle(),
    close: () => {
      toasts.close();
    },
  };
}

/** WP-164: presentation mode with a hidden project on the other computer (the relay names no path). */
function presenting(active: boolean, language: Language = 'en'): Settings {
  return sampleSettings({
    language,
    presentation: { active, hiddenProjects: [{ hostId: HOST, path: 'D:\\work\\sample' }] },
  });
}

function withEvent(kind: NotificationKind, patch: { toast?: boolean; sound?: boolean }): Settings {
  const events = sampleNotificationSettings().events;
  return sampleSettings({
    notifications: sampleNotificationSettings({
      events: { ...events, [kind]: { ...events[kind], ...patch } },
    }),
  });
}

describe('relayToastTag (WP-81)', () => {
  it('unique per computer and session, at most 64 characters, never an entry id', () => {
    const tag = relayToastTag(HOST, ENTRY);
    expect(tag).toMatch(/^rl_[0-9a-f]{32}$/);
    expect(relayToastTag(HOST, ENTRY)).toBe(tag);
    const longest = relayToastTag('a'.repeat(32), ENTRY);
    expect(longest.length).toBeLessThanOrEqual(64);
    expect(new Set([tag, relayToastTag(OTHER_HOST, ENTRY), relayToastTag(HOST, ENTRY_2), ENTRY]).size).toBe(
      4,
    );
  });
});

describe('createRelayToasts (WP-81, ADR-211)', () => {
  it('shows the toast in the language of this computer, naming the other computer; no click without the handler', async () => {
    const r = rig();
    r.settings.value = sampleSettings({ language: 'de' });
    r.relay.notify(HOST, notification());
    await r.idle();
    expect(r.shown).toEqual([
      {
        title: 'Auth service – braucht eine Freigabe',
        body: RELAY_TOAST_BODY.de.replace('{host}', 'Computer B'),
        tag: relayToastTag(HOST, ENTRY),
        launchUri: null,
        silent: false,
      },
    ]);
  });

  it('WP-130 (ADR-274): a message from Claude names the other computer and the text, literally', async () => {
    const r = rig();
    r.relay.notify(HOST, notification({ kind: 'message', body: 'Build is green {host} $&' }));
    await r.idle();
    expect(r.shown.map((toast) => [toast.title, toast.body])).toEqual([
      ['Auth service – message from Claude', 'On Computer B: Build is green {host} $&'],
    ]);
    expect(relayToastBody('de', 'PC {body}', 'Fertig')).toBe('Auf PC {body}: Fertig');
    expect(relayToastBody('en', 'PC', null)).toBe(RELAY_TOAST_BODY.en.replace('{host}', 'PC'));
  });

  it('a click opens the session of that computer when the protocol handler is registered (openOnClick)', async () => {
    const asked: EntryId[] = [];
    const r = rig({
      system: {
        toastLaunchUri: (entryId) => {
          asked.push(entryId);
          return `parallax://session/${entryId}`;
        },
      },
    });
    r.relay.notify(HOST, notification());
    await r.idle();
    expect(asked).toEqual([ENTRY]);
    expect(r.shown[0]?.launchUri).toBe(`parallax://session/${HOST}/${ENTRY}`);
    const off = rig({ system: { toastLaunchUri: () => null } });
    off.relay.notify(HOST, notification());
    await off.idle();
    expect(off.shown[0]?.launchUri).toBeNull();
  });

  it('the filters of this computer: Do not disturb and toast off → nothing, sound off → silent', async () => {
    const r = rig();
    r.settings.value = sampleSettings({ notifications: sampleNotificationSettings({ doNotDisturb: true }) });
    r.relay.notify(HOST, notification());
    r.settings.value = withEvent('permission', { toast: false });
    r.relay.notify(HOST, notification());
    await r.idle();
    expect(r.shown).toEqual([]);
    r.settings.value = withEvent('done', { sound: false });
    r.relay.notify(HOST, notification({ kind: 'done' }));
    await r.idle();
    expect(r.shown).toMatchObject([{ title: 'Auth service – done', silent: true }]);
  });

  it('WP-150: silent when a window of the sharing computer got the notification (it plays the sound)', async () => {
    const r = rig();
    r.relay.notify(HOST, notification({ windowNotified: true }));
    r.relay.notify(HOST, notification({ entryId: ENTRY_2 }));
    await r.idle();
    expect(r.shown).toMatchObject([{ silent: true }, { silent: false }]);
  });

  it('only system deliveries of computers in the list; an empty title falls back to the computer name', async () => {
    const r = rig();
    r.relay.notify(HOST, notification({ delivery: 'in_app' }));
    r.relay.notify('computer-x', notification());
    await r.idle();
    expect(r.shown).toEqual([]);
    r.relay.notify(OTHER_HOST, notification({ title: ' ' }));
    await r.idle();
    expect(r.shown).toMatchObject([
      { title: 'Computer C – needs permission', tag: relayToastTag(OTHER_HOST, ENTRY) },
    ]);
  });

  it('clear removes the toast of that computer and session only (once, only if shown)', async () => {
    const r = rig();
    r.relay.notify(HOST, notification());
    r.relay.notify(OTHER_HOST, notification());
    r.relay.clear(HOST, ENTRY_2);
    r.relay.clear(HOST, ENTRY);
    r.relay.clear(HOST, ENTRY);
    await r.idle();
    expect(r.removed).toEqual([relayToastTag(HOST, ENTRY)]);
  });

  it('a removed computer takes its toasts with it; leaving the role takes all', async () => {
    const r = rig();
    r.relay.notify(HOST, notification());
    r.relay.notify(HOST, notification({ entryId: ENTRY_2 }));
    r.relay.notify(OTHER_HOST, notification());
    await r.idle();
    r.setHosts([sampleRemoteHost({ hostId: OTHER_HOST, name: 'Computer C' })]);
    await r.idle();
    expect(r.removed).toEqual([relayToastTag(HOST, ENTRY), relayToastTag(HOST, ENTRY_2)]);
    // Status changes of the remaining computer remove nothing.
    r.setHosts([sampleRemoteHost({ hostId: OTHER_HOST, name: 'Computer C', status: 'unreachable' })]);
    r.setHosts([]);
    await r.idle();
    expect(r.removed).toEqual([
      relayToastTag(HOST, ENTRY),
      relayToastTag(HOST, ENTRY_2),
      relayToastTag(OTHER_HOST, ENTRY),
    ]);
  });

  it('off: native toasts disabled here, or the engine channel failed for good', async () => {
    const disabled = rig({ enabled: false });
    disabled.relay.notify(HOST, notification());
    await disabled.idle();
    expect(disabled.shown).toEqual([]);
    const failedHere = rig({ available: () => false });
    failedHere.relay.notify(HOST, notification());
    await failedHere.idle();
    expect(failedHere.shown).toEqual([]);
  });

  it('a permanent failure switches it off for this run; transient failures pause it (CR-05)', async () => {
    const r = rig();
    r.results.push({ kind: 'failed', reason: 'language mode', permanent: true });
    r.relay.notify(HOST, notification());
    r.relay.notify(HOST, notification({ entryId: ENTRY_2 }));
    await r.idle();
    expect(r.shown).toHaveLength(1);

    let clock = 0;
    const t = rig({ now: () => clock });
    for (let i = 0; i < 3; i++) t.results.push({ kind: 'failed', reason: 'timeout', permanent: false });
    for (let i = 0; i < 4; i++) t.relay.notify(HOST, notification());
    await t.idle();
    // Three failures in a row → paused; the fourth is skipped.
    expect(t.shown).toHaveLength(3);
    clock = 60_000;
    t.relay.notify(HOST, notification());
    await t.idle();
    expect(t.shown).toHaveLength(4);
  });

  it('security review: at most RELAY_TOAST_RATE.max toasts per computer and minute, the rest dropped', async () => {
    let clock = 0;
    const r = rig({ now: () => clock });
    for (let i = 0; i < RELAY_TOAST_RATE.max + 5; i++) {
      r.relay.notify(HOST, notification({ id: `n${String(i)}`, entryId: i % 2 === 0 ? ENTRY : ENTRY_2 }));
    }
    // Another computer has its own budget.
    r.relay.notify(OTHER_HOST, notification());
    await r.idle();
    expect(r.shown.filter((t) => t.body.includes('Computer B'))).toHaveLength(RELAY_TOAST_RATE.max);
    expect(r.shown.filter((t) => t.body.includes('Computer C'))).toHaveLength(1);
    // One toast per session at a time: the same tag replaces, never stacks (two sessions, two tags).
    expect(new Set(r.shown.map((t) => t.tag))).toEqual(
      new Set([relayToastTag(HOST, ENTRY), relayToastTag(HOST, ENTRY_2), relayToastTag(OTHER_HOST, ENTRY)]),
    );
    // A minute later the budget is back.
    clock = RELAY_TOAST_RATE.windowMs;
    r.relay.notify(HOST, notification());
    await r.idle();
    expect(r.shown.filter((t) => t.body.includes('Computer B'))).toHaveLength(RELAY_TOAST_RATE.max + 1);
  });

  it('security review: the title is cut to LIMITS.titleChars before the text is built', async () => {
    const r = rig();
    r.relay.notify(HOST, notification({ title: 'x'.repeat(LIMITS.titleChars + 50) }));
    await r.idle();
    expect(r.shown[0]?.title).toBe(`${'x'.repeat(LIMITS.titleChars)} – needs permission`);
  });

  it('WP-164: while presenting neutral – the computer name, never the session title or the message', async () => {
    const r = rig({ system: { toastLaunchUri: (entryId) => `parallax://session/${entryId}` } });
    r.settings.value = presenting(true);
    r.relay.notify(HOST, notification());
    r.relay.notify(
      HOST,
      notification({ kind: 'message', entryId: ENTRY_2, body: 'Secret plan for the client' }),
    );
    r.relay.notify(OTHER_HOST, notification({ textQuestionCount: 2 }));
    await r.idle();
    expect(r.shown).toEqual([
      {
        title: 'Computer B – needs permission',
        body: RELAY_TOAST_BODY.en.replace('{host}', 'Computer B'),
        tag: relayToastTag(HOST, ENTRY),
        launchUri: `parallax://session/${HOST}/${ENTRY}`,
        silent: false,
      },
      {
        title: 'Computer B – message from Claude',
        body: RELAY_TOAST_BODY.en.replace('{host}', 'Computer B'),
        tag: relayToastTag(HOST, ENTRY_2),
        launchUri: `parallax://session/${HOST}/${ENTRY_2}`,
        silent: false,
      },
      {
        title: 'Computer C – Parallax: 2 questions in Claude’s answer',
        body: RELAY_TOAST_BODY.en.replace('{host}', 'Computer C'),
        tag: relayToastTag(OTHER_HOST, ENTRY),
        launchUri: `parallax://session/${OTHER_HOST}/${ENTRY}`,
        silent: false,
      },
    ]);
    // The filters stay: Do not disturb also while presenting.
    r.settings.value = sampleSettings({
      notifications: sampleNotificationSettings({ doNotDisturb: true }),
      presentation: { active: true, hiddenProjects: [] },
    });
    r.relay.notify(HOST, notification());
    await r.idle();
    expect(r.shown).toHaveLength(3);
  });

  it('WP-164: presentation mode off (hidden projects kept) → title and message as usual', async () => {
    const r = rig();
    r.settings.value = presenting(false);
    r.relay.notify(HOST, notification({ kind: 'message', body: 'Build is green' }));
    await r.idle();
    expect(r.shown.map((toast) => [toast.title, toast.body])).toEqual([
      ['Auth service – message from Claude', 'On Computer B: Build is green'],
    ]);
  });

  it('close stops listening', async () => {
    const r = rig();
    expect(r.listeners()).toEqual({ relay: 1, change: 1 });
    r.close();
    expect(r.listeners()).toEqual({ relay: 0, change: 0 });
    r.relay.notify(HOST, notification());
    await r.idle();
    expect(r.shown).toEqual([]);
  });
});

describe('notices about plans of the other computer (WP-160, ADR-316)', () => {
  function scheduleNotice(p: Partial<ScheduleNotification> = {}): ScheduleNotification {
    return {
      id: 'schedule-notice-1',
      kind: 'failed',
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

  it('relayScheduleToastTag: rs_ + 32 hex per computer and notice, never the session tag', () => {
    const tag = relayScheduleToastTag(HOST, 'schedule-notice-1');
    expect(tag).toMatch(/^rs_[0-9a-f]{32}$/);
    expect(relayScheduleToastTag(HOST, 'schedule-notice-1')).toBe(tag);
    expect(relayScheduleToastTag('a'.repeat(32), 'x'.repeat(200)).length).toBeLessThanOrEqual(64);
    expect(
      new Set([
        tag,
        relayScheduleToastTag(OTHER_HOST, 'schedule-notice-1'),
        relayScheduleToastTag(HOST, 'n2'),
      ]).size,
    ).toBe(3);
  });

  it('shows the plan text in the language of this computer, the body names the other computer; no click', async () => {
    const r = rig();
    r.settings.value = sampleSettings({ language: 'de' });
    r.relay.notifySchedule(HOST, scheduleNotice());
    await r.idle();
    expect(r.shown).toEqual([
      {
        title: 'Plan „Nightly check“ konnte nicht starten',
        body: 'Auf Computer B. Öffne Parallax, um die Pläne zu sehen.',
        tag: relayScheduleToastTag(HOST, 'schedule-notice-1'),
        launchUri: null,
        silent: false,
      },
    ]);
    r.settings.value = sampleSettings({ language: 'en' });
    r.relay.notifySchedule(OTHER_HOST, scheduleNotice({ id: 'n2', kind: 'missed', count: 3 }));
    await r.idle();
    expect(r.shown[1]).toMatchObject({
      title: scheduleToastText('en', scheduleNotice({ kind: 'missed', count: 3 }), Date.parse(SAMPLE_TIME)),
      body: RELAY_SCHEDULE_TOAST_BODY.en.replace('{host}', 'Computer C'),
      tag: relayScheduleToastTag(OTHER_HOST, 'n2'),
    });
  });

  it('WP-164: while presenting no plan name – the computer name stands in; off → the plan text', async () => {
    const r = rig();
    r.settings.value = presenting(true, 'de');
    r.relay.notifySchedule(HOST, scheduleNotice());
    r.settings.value = presenting(false);
    r.relay.notifySchedule(HOST, scheduleNotice({ id: 'n2' }));
    await r.idle();
    expect(r.shown).toEqual([
      {
        title: 'Computer B',
        body: RELAY_SCHEDULE_TOAST_BODY.de.replace('{host}', 'Computer B'),
        tag: relayScheduleToastTag(HOST, 'schedule-notice-1'),
        launchUri: null,
        silent: false,
      },
      {
        title: 'Schedule “Nightly check” could not start',
        body: RELAY_SCHEDULE_TOAST_BODY.en.replace('{host}', 'Computer B'),
        tag: relayScheduleToastTag(HOST, 'n2'),
        launchUri: null,
        silent: false,
      },
    ]);
  });

  it('the computer name goes in literally', async () => {
    const r = rig();
    r.setHosts([sampleRemoteHost({ name: 'PC $& {host}' })]);
    r.relay.notifySchedule(HOST, scheduleNotice());
    await r.idle();
    expect(r.shown[0]?.body).toBe('On PC $& {host}. Open Parallax to see the schedules.');
  });

  it('the filters of the event error: delivery, Do not disturb, toast off → nothing; sound off → silent', async () => {
    const r = rig();
    r.relay.notifySchedule(HOST, scheduleNotice({ delivery: 'in_app' }));
    r.settings.value = sampleSettings({ notifications: sampleNotificationSettings({ doNotDisturb: true }) });
    r.relay.notifySchedule(HOST, scheduleNotice());
    r.settings.value = withEvent('error', { toast: false });
    r.relay.notifySchedule(HOST, scheduleNotice());
    await r.idle();
    expect(r.shown).toEqual([]);
    // The switches of other events do not matter.
    r.settings.value = withEvent('done', { toast: false });
    r.relay.notifySchedule(HOST, scheduleNotice({ id: 'n2' }));
    r.settings.value = withEvent('error', { sound: false });
    r.relay.notifySchedule(HOST, scheduleNotice({ id: 'n3' }));
    r.settings.value = sampleSettings();
    r.relay.notifySchedule(HOST, scheduleNotice({ id: 'n4', windowNotified: true }));
    await r.idle();
    expect(r.shown.map((toast) => [toast.tag, toast.silent])).toEqual([
      [relayScheduleToastTag(HOST, 'n2'), false],
      [relayScheduleToastTag(HOST, 'n3'), true],
      [relayScheduleToastTag(HOST, 'n4'), true],
    ]);
  });

  it('an unknown computer or channel off: nothing', async () => {
    const r = rig();
    r.relay.notifySchedule('computer-x', scheduleNotice());
    await r.idle();
    expect(r.shown).toEqual([]);
    const disabled = rig({ enabled: false });
    disabled.relay.notifySchedule(HOST, scheduleNotice());
    await disabled.idle();
    expect(disabled.shown).toEqual([]);
    const failedHere = rig({ available: () => false });
    failedHere.relay.notifySchedule(HOST, scheduleNotice());
    await failedHere.idle();
    expect(failedHere.shown).toEqual([]);
  });

  it('counts against the same rate limit as the session toasts of that computer', async () => {
    let clock = 0;
    const r = rig({ now: () => clock });
    for (let i = 0; i < RELAY_TOAST_RATE.max - 1; i++)
      r.relay.notify(HOST, notification({ id: `n${String(i)}` }));
    r.relay.notifySchedule(HOST, scheduleNotice({ id: 's1' }));
    r.relay.notifySchedule(HOST, scheduleNotice({ id: 's2' }));
    r.relay.notify(HOST, notification({ id: 'late', entryId: ENTRY_2 }));
    r.relay.notifySchedule(OTHER_HOST, scheduleNotice({ id: 's3' }));
    await r.idle();
    expect(r.shown.filter((t) => t.tag === relayScheduleToastTag(HOST, 's1'))).toHaveLength(1);
    expect(r.shown.filter((t) => t.body.includes('Computer B'))).toHaveLength(RELAY_TOAST_RATE.max);
    expect(r.shown.map((t) => t.tag)).not.toContain(relayScheduleToastTag(HOST, 's2'));
    expect(r.shown.map((t) => t.tag)).not.toContain(relayToastTag(HOST, ENTRY_2));
    expect(r.shown.map((t) => t.tag)).toContain(relayScheduleToastTag(OTHER_HOST, 's3'));
    clock = RELAY_TOAST_RATE.windowMs;
    r.relay.notifySchedule(HOST, scheduleNotice({ id: 's4' }));
    await r.idle();
    expect(r.shown.map((t) => t.tag)).toContain(relayScheduleToastTag(HOST, 's4'));
  });

  it('a removed computer takes its plan toasts with it; clear of a session leaves them', async () => {
    const r = rig();
    r.relay.notifySchedule(HOST, scheduleNotice());
    r.relay.notifySchedule(OTHER_HOST, scheduleNotice());
    r.relay.clear(HOST, ENTRY);
    await r.idle();
    expect(r.removed).toEqual([]);
    r.setHosts([sampleRemoteHost({ hostId: OTHER_HOST, name: 'Computer C' })]);
    await r.idle();
    expect(r.removed).toEqual([relayScheduleToastTag(HOST, 'schedule-notice-1')]);
  });

  it('close stops listening to plan notices too', async () => {
    const r = rig();
    r.close();
    r.relay.notifySchedule(HOST, scheduleNotice());
    await r.idle();
    expect(r.shown).toEqual([]);
  });
});
