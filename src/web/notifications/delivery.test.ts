import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey, type EntryId } from '@shared/common';
import type { NotificationSettings, SoundId } from '@shared/model';
import {
  SAMPLE_REMOTE_HOST_ID,
  sampleHostState,
  sampleId,
  sampleNotificationSettings,
  sampleSettings,
  sampleTime,
} from '@shared/samples';
import type { NotificationKind } from '@shared/status';
import { createClientStore, updateHost, type ClientNotification, type ClientStore } from '@web/state/store';
import type { NotificationPermissionState } from './channel';
import {
  IN_APP_NOTIFICATION_MS,
  POPUP_LIFETIME_MS,
  SOUND_GATHER_MS,
  SOUND_QUIET_MS,
  SOUNDS_LOCKED_NOTICE_ID,
  noticeIdOf,
  startNotificationDelivery,
} from './delivery';
import { resetAudio, type AudioState, type PlayResult, type SoundPlayer } from './sounds';
import type { SystemNotifier, SystemToastOptions } from './system';
import { FakeAudioContext } from './testing';

const ENTRY: EntryId = sampleId('en', 1);
const OTHER: EntryId = sampleId('en', 2);
const KEY = makeSessionKey(LOCAL_HOST_ID, ENTRY);
const OTHER_KEY = makeSessionKey(LOCAL_HOST_ID, OTHER);

interface FakeNotifier extends SystemNotifier {
  shown: (SystemToastOptions & { closed: boolean })[];
  grant(state: NotificationPermissionState): void;
}

function fakeNotifier(initial: NotificationPermissionState = 'granted'): FakeNotifier {
  let permission = initial;
  const shown: (SystemToastOptions & { closed: boolean })[] = [];
  return {
    shown,
    grant(state) {
      permission = state;
    },
    permission: () => permission,
    requestPermission: () => Promise.resolve(permission),
    show(options) {
      if (permission !== 'granted') return null;
      const entry = { ...options, closed: false };
      shown.push(entry);
      return {
        close: () => {
          entry.closed = true;
        },
      };
    },
  };
}

function notification(
  id: string,
  kind: NotificationKind,
  entryId: EntryId = ENTRY,
  delivery: ClientNotification['delivery'] = 'system',
): ClientNotification {
  return {
    id,
    kind,
    entryId,
    title: 'Auth service',
    body: null,
    textQuestionCount: null,
    delivery,
    at: sampleTime(),
    windowNotified: false,
    hostId: LOCAL_HOST_ID,
    sessionKey: makeSessionKey(LOCAL_HOST_ID, entryId),
  };
}

interface FakeSounds {
  player: SoundPlayer;
  played: { id: SoundId; volume: number }[];
  unlock(): void;
}

/** Sound player stand-in: `ready` plays (records), `locked` until `unlock()`. */
function fakeSounds(initial: AudioState = 'ready'): FakeSounds {
  let state = initial;
  const played: { id: SoundId; volume: number }[] = [];
  const listeners = new Set<() => void>();
  return {
    played,
    unlock() {
      state = 'ready';
      for (const listener of [...listeners]) listener();
    },
    player: {
      state: () => state,
      play(id, volume): Promise<PlayResult> {
        if (state !== 'ready') return Promise.resolve(state);
        played.push({ id, volume });
        return Promise.resolve('played');
      },
      onUnlock(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
  };
}

function setNotificationSettings(store: ClientStore, patch: Partial<NotificationSettings>): void {
  store.setState({ localSettings: sampleSettings({ notifications: sampleNotificationSettings(patch) }) });
}

/** Lets the gathered sound of a burst play (WP-145) and the `play()` promises settle. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, SOUND_GATHER_MS + 20));
  await Promise.resolve();
  await Promise.resolve();
}

function push(store: ClientStore, ...items: ClientNotification[]): void {
  store.setState((state) => ({ notifications: [...state.notifications, ...items] }));
}

function setFocus(store: ClientStore, focused: boolean, visible = true): void {
  store.setState({ presence: { focused, visible, typing: false } });
}

let stop: (() => void) | null = null;
let store: ClientStore;

beforeEach(() => {
  store = createClientStore();
});

afterEach(() => {
  stop?.();
  stop = null;
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
});

describe('notification delivery (A.9, Phase-1 minimum)', () => {
  it('shows an in-app hint in the focused window (notices API, "Show session")', () => {
    const notifier = fakeNotifier('granted');
    stop = startNotificationDelivery({ store, notifier });
    setFocus(store, true);
    push(store, notification('n1', 'plan', ENTRY, 'in_app'));
    expect(notifier.shown).toHaveLength(0);
    expect(store.getState().notices).toEqual([
      {
        id: noticeIdOf('n1'),
        tone: 'warning',
        content: { text: 'shell.notifications.kinds.plan', params: { title: 'Auth service' } },
        sessionKey: KEY,
        durationMs: IN_APP_NOTIFICATION_MS,
      },
    ]);
  });

  it('shows a Web Notification (tag = sessionKey) when the window is not focused', () => {
    const notifier = fakeNotifier('granted');
    stop = startNotificationDelivery({ store, notifier });
    setFocus(store, false);
    push(store, notification('n1', 'permission'));
    expect(notifier.shown).toMatchObject([
      { title: 'Auth service – needs permission', body: 'Click to show the session.', tag: KEY },
    ]);
    expect(store.getState().notices).toHaveLength(0);
  });

  it('WP-130 (ADR-274): a message from Claude shows its text – as the toast body or in the hint', () => {
    const notifier = fakeNotifier('granted');
    stop = startNotificationDelivery({ store, notifier });
    setFocus(store, false);
    push(store, { ...notification('n1', 'message'), body: 'Build is green' });
    expect(notifier.shown).toMatchObject([
      { title: 'Auth service – message from Claude', body: 'Build is green', tag: KEY },
    ]);
    setFocus(store, true);
    push(store, { ...notification('n2', 'message', OTHER, 'in_app'), body: 'Report ready' });
    push(store, notification('n3', 'message', OTHER, 'in_app'));
    expect(store.getState().notices.map((n) => [n.tone, n.content])).toEqual([
      [
        'info',
        {
          text: 'shell.notifications.messageWithBody',
          params: { title: 'Auth service', body: 'Report ready' },
        },
      ],
      ['info', { text: 'shell.notifications.kinds.message', params: { title: 'Auth service' } }],
    ]);
  });

  it('also follows the window when the server still thought it was focused (race)', () => {
    const notifier = fakeNotifier('granted');
    stop = startNotificationDelivery({ store, notifier });
    setFocus(store, false, false);
    push(store, notification('n1', 'done', ENTRY, 'in_app'));
    expect(notifier.shown).toHaveLength(1);
    setFocus(store, true);
    push(store, notification('n2', 'done', OTHER, 'system'));
    expect(notifier.shown).toHaveLength(1);
    expect(store.getState().notices.map((n) => n.id)).toEqual([noticeIdOf('n2')]);
  });

  it('falls back to the in-app hint without permission', () => {
    const notifier = fakeNotifier('default');
    stop = startNotificationDelivery({ store, notifier });
    setFocus(store, false);
    push(store, notification('n1', 'question'));
    expect(notifier.shown).toHaveLength(0);
    expect(store.getState().notices.map((n) => n.id)).toEqual([noticeIdOf('n1')]);
  });

  it('a toast click focuses the window and shows the session', () => {
    const notifier = fakeNotifier('granted');
    const focusWindow = vi.fn();
    stop = startNotificationDelivery({ store, notifier, focusWindow });
    setFocus(store, false);
    push(store, notification('n1', 'plan'));
    notifier.shown[0]?.onClick();
    expect(focusWindow).toHaveBeenCalledOnce();
    expect(store.getState().selectedSession).toBe(KEY);
    expect(window.location.hash).toBe(`#session=${KEY}`);
    expect(store.getState().notifications).toHaveLength(0);
  });

  it('delivers every notification once and retracts it on notify.clear', () => {
    const notifier = fakeNotifier('granted');
    stop = startNotificationDelivery({ store, notifier });
    setFocus(store, false);
    push(store, notification('n1', 'permission'));
    setFocus(store, true);
    push(store, notification('n2', 'question', OTHER));
    push(store, notification('n3', 'done', OTHER));
    expect(notifier.shown).toHaveLength(1);
    expect(store.getState().notices.map((n) => n.id)).toEqual([noticeIdOf('n2'), noticeIdOf('n3')]);
    // notify.clear (connection.ts drops the session's notifications): toast and hints go away.
    store.setState((state) => ({ notifications: state.notifications.filter((n) => n.sessionKey !== KEY) }));
    expect(notifier.shown[0]?.closed).toBe(true);
    store.setState({ notifications: [] });
    expect(store.getState().notices).toHaveLength(0);
  });

  it('showing a session clears its notifications (seen), others stay', () => {
    const notifier = fakeNotifier('default');
    stop = startNotificationDelivery({ store, notifier });
    push(store, notification('n1', 'permission'), notification('n2', 'done', OTHER));
    store.setState({ selectedSession: KEY });
    expect(store.getState().notifications.map((n) => n.id)).toEqual(['n2']);
    expect(store.getState().notices.map((n) => n.sessionKey)).toEqual([OTHER_KEY]);
  });

  it('does not close a toast that a newer toast of the same session replaced', () => {
    const notifier = fakeNotifier('granted');
    stop = startNotificationDelivery({ store, notifier });
    setFocus(store, false);
    push(store, notification('n1', 'permission'));
    push(store, notification('n2', 'question'));
    store.setState((state) => ({ notifications: state.notifications.filter((n) => n.id !== 'n1') }));
    expect(notifier.shown.map((toast) => toast.closed)).toEqual([false, false]);
  });
});

describe('notification settings in the window (ADR-109: the server filters, the window sounds)', () => {
  it('a focused window keeps the Windows notification with focusedElsewhere "system"', () => {
    const notifier = fakeNotifier('granted');
    setNotificationSettings(store, { focusedElsewhere: 'system' });
    stop = startNotificationDelivery({ store, notifier, sounds: fakeSounds().player });
    setFocus(store, true);
    push(store, notification('n1', 'question', OTHER, 'system'));
    expect(notifier.shown).toHaveLength(1);
    expect(store.getState().notices).toHaveLength(0);
  });

  it('never turns an in-app hint into a Windows notification against "Do not disturb" or a switched-off toast', () => {
    const notifier = fakeNotifier('granted');
    setNotificationSettings(store, { doNotDisturb: true });
    stop = startNotificationDelivery({ store, notifier, sounds: fakeSounds().player });
    setFocus(store, false);
    push(store, notification('n1', 'permission', ENTRY, 'in_app'));
    expect(notifier.shown).toHaveLength(0);
    setNotificationSettings(store, {
      events: { ...sampleNotificationSettings().events, done: { toast: false, sound: true, soundId: 'pop' } },
    });
    push(store, notification('n2', 'done', OTHER, 'in_app'));
    expect(notifier.shown).toHaveLength(0);
    expect(store.getState().notices.map((n) => n.id)).toEqual([noticeIdOf('n1'), noticeIdOf('n2')]);
  });

  it('plays the event sound at the volume for in-app hints and Windows notifications', async () => {
    vi.useFakeTimers();
    const notifier = fakeNotifier('granted');
    const sounds = fakeSounds();
    setNotificationSettings(store, { volume: 0.25 });
    stop = startNotificationDelivery({ store, notifier, sounds: sounds.player });
    setFocus(store, true);
    push(store, notification('n1', 'plan', OTHER, 'in_app'));
    await vi.advanceTimersByTimeAsync(SOUND_GATHER_MS);
    expect(sounds.played).toEqual([{ id: 'bell', volume: 0.25 }]);
    setFocus(store, false);
    // An error is less important than the plan: after the quiet time it sounds.
    await vi.advanceTimersByTimeAsync(SOUND_QUIET_MS);
    push(store, notification('n2', 'error', ENTRY, 'system'));
    await vi.advanceTimersByTimeAsync(SOUND_GATHER_MS);
    expect(sounds.played).toEqual([
      { id: 'bell', volume: 0.25 },
      { id: 'alert', volume: 0.25 },
    ]);
    // The window plays the sound itself: its own Web Notification is silent.
    expect(notifier.shown[0]?.silent).toBe(true);
  });

  it('no sound when the event has none or with "Do not disturb" (the toast is silent too)', async () => {
    const notifier = fakeNotifier('granted');
    const sounds = fakeSounds();
    stop = startNotificationDelivery({ store, notifier, sounds: sounds.player });
    setFocus(store, false);
    // Default: rate_limit has no sound.
    push(store, notification('n1', 'rate_limit', ENTRY, 'system'));
    setNotificationSettings(store, { doNotDisturb: true });
    push(store, notification('n2', 'question', OTHER, 'in_app'));
    await settle();
    expect(sounds.played).toEqual([]);
    expect(notifier.shown.map((toast) => toast.silent)).toEqual([true]);
  });

  it('a locked sound leaves the sound to the Web Notification and asks once to enable sounds', async () => {
    const notifier = fakeNotifier('granted');
    const sounds = fakeSounds('locked');
    stop = startNotificationDelivery({ store, notifier, sounds: sounds.player });
    setFocus(store, false);
    push(store, notification('n1', 'permission', ENTRY, 'system'));
    await settle();
    expect(notifier.shown[0]?.silent).toBe(false);
    const hint = store.getState().notices.find((n) => n.id === SOUNDS_LOCKED_NOTICE_ID);
    expect(hint).toMatchObject({
      tone: 'info',
      durationMs: null,
      content: { text: 'preferences.sounds.locked' },
    });
    // Once per window run: a second locked sound adds no second hint, a dismissed one stays away.
    store.setState({ notices: [] });
    push(store, notification('n2', 'question', OTHER, 'system'));
    await settle();
    expect(store.getState().notices.some((n) => n.id === SOUNDS_LOCKED_NOTICE_ID)).toBe(false);
  });

  it('the hint carries the button "Enable sounds": it unlocks and the hint goes away (R4W-05)', async () => {
    const sounds = fakeSounds('locked');
    const player: SoundPlayer = {
      ...sounds.player,
      unlock: () => {
        sounds.unlock();
      },
    };
    stop = startNotificationDelivery({ store, notifier: fakeNotifier('default'), sounds: player });
    push(store, notification('n1', 'done', OTHER, 'in_app'));
    await settle();
    const hint = store.getState().notices.find((n) => n.id === SOUNDS_LOCKED_NOTICE_ID);
    expect(hint?.action?.label).toBe('navigation.notices.enableSounds');
    hint?.action?.run();
    expect(player.state()).toBe('ready');
    expect(store.getState().notices.map((n) => n.id)).not.toContain(SOUNDS_LOCKED_NOTICE_ID);
  });

  describe('with Web Audio in a window nobody clicked yet (WP41-01)', () => {
    beforeEach(() => {
      FakeAudioContext.reset();
      vi.stubGlobal('AudioContext', FakeAudioContext);
      resetAudio();
    });

    afterEach(() => {
      resetAudio();
      vi.unstubAllGlobals();
    });

    it("Parallax' Chrome window (audio without a gesture, ADR-120): one sound from the window, a silent toast, no hint", async () => {
      const notifier = fakeNotifier('granted');
      stop = startNotificationDelivery({ store, notifier });
      setFocus(store, false);
      push(store, notification('n1', 'permission', ENTRY, 'system'));
      await vi.waitFor(() => {
        expect(FakeAudioContext.last().masterGains()).toEqual([0.6]);
      });
      expect(notifier.shown.map((toast) => toast.silent)).toEqual([true]);
      expect(store.getState().notices.map((n) => n.id)).not.toContain(SOUNDS_LOCKED_NOTICE_ID);
    });

    it('a browser that wants a gesture keeps the fallback: the toast sounds and the window asks to enable sounds', async () => {
      FakeAudioContext.initialState = 'suspended';
      FakeAudioContext.resumable = false;
      const notifier = fakeNotifier('granted');
      stop = startNotificationDelivery({ store, notifier });
      setFocus(store, false);
      push(store, notification('n1', 'permission', ENTRY, 'system'));
      await vi.waitFor(() => {
        expect(store.getState().notices.map((n) => n.id)).toContain(SOUNDS_LOCKED_NOTICE_ID);
      });
      expect(notifier.shown.map((toast) => toast.silent)).toEqual([false]);
      expect(FakeAudioContext.instances.flatMap((context) => context.oscillators)).toEqual([]);
      // The first click unlocks (installAudioUnlock) and removes the hint.
      FakeAudioContext.resumable = true;
      window.dispatchEvent(new Event('pointerdown'));
      expect(store.getState().notices.map((n) => n.id)).not.toContain(SOUNDS_LOCKED_NOTICE_ID);
    });
  });

  it('the first interaction unlocks the sounds and removes the hint', async () => {
    const sounds = fakeSounds('locked');
    stop = startNotificationDelivery({ store, notifier: fakeNotifier('default'), sounds: sounds.player });
    push(store, notification('n1', 'done', OTHER, 'in_app'));
    await settle();
    expect(store.getState().notices.map((n) => n.id)).toContain(SOUNDS_LOCKED_NOTICE_ID);
    sounds.unlock();
    expect(store.getState().notices.map((n) => n.id)).not.toContain(SOUNDS_LOCKED_NOTICE_ID);
    push(store, notification('n2', 'done', ENTRY, 'in_app'));
    await settle();
    expect(sounds.played).toEqual([{ id: 'pop', volume: 0.6 }]);
  });
});

describe('many sessions at once (WP-145, ADR-298)', () => {
  const entries = [1, 2, 3, 4, 5].map((n) => sampleId('en', n));
  const at = (index: number, kind: NotificationKind, id = `n${String(index)}`) =>
    notification(id, kind, entries[index] ?? ENTRY, 'system');
  const soundOf = (kind: NotificationKind) => sampleNotificationSettings().events[kind].soundId;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('four notifications at once: one sound – the most important', async () => {
    const sounds = fakeSounds();
    stop = startNotificationDelivery({ store, notifier: fakeNotifier('granted'), sounds: sounds.player });
    setFocus(store, false);
    push(store, at(0, 'done'));
    push(store, at(1, 'done'));
    push(store, at(2, 'permission'));
    push(store, at(3, 'error'));
    await vi.advanceTimersByTimeAsync(SOUND_GATHER_MS);
    expect(sounds.played).toEqual([{ id: soundOf('permission'), volume: 0.6 }]);
  });

  it('quiet time: a less or equally important sound right after stays silent, a more important one sounds', async () => {
    const sounds = fakeSounds();
    stop = startNotificationDelivery({ store, notifier: fakeNotifier('granted'), sounds: sounds.player });
    setFocus(store, false);
    push(store, at(0, 'done'));
    await vi.advanceTimersByTimeAsync(SOUND_GATHER_MS + 300);
    push(store, at(1, 'done'));
    await vi.advanceTimersByTimeAsync(SOUND_GATHER_MS);
    expect(sounds.played.map((sound) => sound.id)).toEqual([soundOf('done')]);
    push(store, at(2, 'question'));
    await vi.advanceTimersByTimeAsync(SOUND_GATHER_MS);
    expect(sounds.played.map((sound) => sound.id)).toEqual([soundOf('done'), soundOf('question')]);
    await vi.advanceTimersByTimeAsync(SOUND_QUIET_MS);
    push(store, at(3, 'done'));
    await vi.advanceTimersByTimeAsync(SOUND_GATHER_MS);
    expect(sounds.played.map((sound) => sound.id)).toEqual([
      soundOf('done'),
      soundOf('question'),
      soundOf('done'),
    ]);
  });

  it('three popups open: "waiting for you" closes the oldest "done" first, the notification stays', () => {
    const notifier = fakeNotifier('granted');
    stop = startNotificationDelivery({ store, notifier, sounds: fakeSounds().player });
    setFocus(store, false);
    push(store, at(0, 'done'));
    vi.advanceTimersByTime(10);
    push(store, at(1, 'message'));
    vi.advanceTimersByTime(10);
    push(store, at(2, 'done'));
    push(store, at(3, 'permission'));
    expect(notifier.shown.map((toast) => toast.closed)).toEqual([true, false, false, false]);
    // The session stays marked: its notification is still there.
    expect(store.getState().notifications.map((n) => n.id)).toEqual(['n0', 'n1', 'n2', 'n3']);
    // Another one that needs you: the next least important goes (message and done rank alike, the older first).
    push(store, at(4, 'plan'));
    expect(notifier.shown.map((toast) => toast.closed)).toEqual([true, true, false, false, false]);
  });

  it('never closes an equally or more important popup; a closed or expired popup frees its slot', () => {
    const notifier = fakeNotifier('granted');
    stop = startNotificationDelivery({ store, notifier, sounds: fakeSounds().player });
    setFocus(store, false);
    push(store, at(0, 'permission'), at(1, 'question'), at(2, 'error'));
    push(store, at(3, 'error'));
    // Errors rank alike: Chrome queues the fourth.
    expect(notifier.shown.map((toast) => toast.closed)).toEqual([false, false, false, false]);
    // The user closes the question; then Chrome times the rest out after 25 s.
    notifier.shown[1]?.onClose?.();
    vi.advanceTimersByTime(POPUP_LIFETIME_MS);
    push(store, at(4, 'plan'));
    expect(notifier.shown.map((toast) => toast.closed)).toEqual([false, false, false, false, false]);
  });

  it('a newer popup of the same session replaces its own – no slot taken from the others', () => {
    const notifier = fakeNotifier('granted');
    stop = startNotificationDelivery({ store, notifier, sounds: fakeSounds().player });
    setFocus(store, false);
    push(store, at(0, 'done'), at(1, 'done'), at(2, 'done'));
    push(store, notification('n2b', 'permission', entries[2] ?? ENTRY, 'system'));
    expect(notifier.shown.map((toast) => toast.closed)).toEqual([false, false, false, false]);
  });
});

describe('sessions of another computer: the settings of this computer apply (WP-81, ADR-211)', () => {
  const HOST = SAMPLE_REMOTE_HOST_ID;
  const REMOTE_KEY = makeSessionKey(HOST, ENTRY);

  function remoteNotification(id: string, kind: NotificationKind, delivery: 'in_app' | 'system') {
    return { ...notification(id, kind, ENTRY, delivery), hostId: HOST, sessionKey: REMOTE_KEY };
  }

  /** The other computer's own settings: loud, Do not disturb – none of it may apply here. */
  function otherComputerSettings(): void {
    updateHost(store, HOST, () => ({
      hostState: sampleHostState({
        settings: sampleSettings({
          notifications: sampleNotificationSettings({
            doNotDisturb: true,
            volume: 1,
            focusedElsewhere: 'system',
          }),
        }),
      }),
    }));
  }

  it('sound, volume and the Web Notification follow this computer, not the session’s computer', async () => {
    const notifier = fakeNotifier('granted');
    const sounds = fakeSounds();
    otherComputerSettings();
    setNotificationSettings(store, { volume: 0.25 });
    stop = startNotificationDelivery({ store, notifier, sounds: sounds.player });
    setFocus(store, false);
    push(store, remoteNotification('n1', 'permission', 'system'));
    await settle();
    expect(sounds.played).toEqual([{ id: 'chime', volume: 0.25 }]);
    expect(notifier.shown).toMatchObject([{ tag: REMOTE_KEY, silent: true }]);
    // focusedElsewhere of this computer ('in_app' by default): a focused window shows the hint.
    setFocus(store, true);
    push(store, {
      ...remoteNotification('n2', 'question', 'system'),
      entryId: OTHER,
      sessionKey: makeSessionKey(HOST, OTHER),
    });
    expect(notifier.shown).toHaveLength(1);
    expect(store.getState().notices.map((n) => n.id)).toEqual([noticeIdOf('n2')]);
  });

  it('"Do not disturb" on this computer also silences shared sessions (in-app hint, no sound)', async () => {
    const notifier = fakeNotifier('granted');
    const sounds = fakeSounds();
    setNotificationSettings(store, { doNotDisturb: true });
    stop = startNotificationDelivery({ store, notifier, sounds: sounds.player });
    setFocus(store, false);
    push(store, remoteNotification('n1', 'permission', 'system'));
    await settle();
    expect(sounds.played).toEqual([]);
    expect(notifier.shown).toEqual([]);
    expect(store.getState().notices.map((n) => [n.id, n.sessionKey])).toEqual([
      [noticeIdOf('n1'), REMOTE_KEY],
    ]);
  });

  it('a toast click shows the session of that computer (sessionKey)', () => {
    const notifier = fakeNotifier('granted');
    const focusWindow = vi.fn();
    stop = startNotificationDelivery({ store, notifier, focusWindow, sounds: fakeSounds().player });
    setFocus(store, false);
    push(store, remoteNotification('n1', 'plan', 'system'));
    notifier.shown[0]?.onClick();
    expect(focusWindow).toHaveBeenCalledOnce();
    expect(store.getState().selectedSession).toBe(REMOTE_KEY);
    expect(window.location.hash).toBe(`#session=${REMOTE_KEY}`);
    expect(store.getState().notifications).toHaveLength(0);
  });
});
