import { LOCAL_HOST_ID } from '@shared/common';
import type { SoundId } from '@shared/model';
import type { NotificationKind } from '@shared/status';
import { t, type TranslationKey } from '@web/i18n';
import { sessionTitle } from '@web/lib/session-title';
import { focusSession } from '@web/shell/composer-focus';
import { requestShell } from '@web/shell/requests';
import {
  dismissNotification,
  dismissSessionNotifications,
  selectSessionKeyHidden,
  selectSummary,
} from '@web/state/hooks';
import { dismissNotice, showNotice } from '@web/state/notices';
import { setSelectedSession } from '@web/state/selection';
import { selectScheduleHidden } from '@web/state/presentation';
import { selectSettings } from '@web/state/settings';
import {
  clientStore,
  type ClientNotification,
  type ClientScheduleNotice,
  type ClientStore,
  type NoticeTone,
} from '@web/state/store';
import { chooseDeliveryChannel } from './channel';
import { scheduleNoticeContent } from './schedule-texts';
import { installAudioUnlock, webAudioPlayer, type SoundPlayer } from './sounds';
import { getSystemNotifier, type SystemNotifier, type SystemToast } from './system';

/**
 * Delivers the server's `notify` messages of this window (A.9, Plan "Benachrichtigungen",
 * ADR-109): the connection keeps them in `ClientState.notifications` until `notify.clear`; this
 * module shows each one exactly once – an in-app hint over the notices API (state/notices.ts,
 * NotificationCenter region, "Show session") or a Web Notification (shown by Chrome,
 * `tag = sessionKey`, click → focus the window and show the session), on the server's channel
 * (`chooseDeliveryChannel` only corrects a stale presence). The server already applied "Do not
 * disturb", the toast switches, the focus rule and the "done" threshold; the window adds the sound
 * (`events[kind].sound`, not "Do not disturb", Web Audio – sounds.ts) and makes its own Web
 * Notifications silent then. A sound locked by the autoplay policy shows the hint "Enable sounds"
 * with a button of that name once per window run (until the first interaction unlocks them). The
 * launcher's window allows audio without a gesture (ADR-120): its first sound unlocks at once
 * (WP41-01, sounds.ts), so the hint is the fallback for other windows. A `notify.clear` (decision
 * answered elsewhere) retracts hint and toast; showing a session clears its notifications (they
 * are seen). Runs outside React (started by bootApp and for the playground in main.tsx).
 *
 * WP-145 (ADR-298) – many sessions at once:
 * - One sound per burst: sound requests within `SOUND_GATHER_MS` of each other are merged and the
 *   most important one plays (`KIND_RANK`); for `SOUND_QUIET_MS` after it only a more important one
 *   plays. Several sounds at the same moment added up to a loud, distorted noise.
 * - The important ones first: Chrome shows at most `POPUP_SLOTS` popups at once and queues the rest
 *   by age (`kMaxVisiblePopupNotifications`). Before a new toast, Parallax closes the least
 *   important open ones that rank below it (oldest first) until a slot is free – "waiting for you"
 *   never waits behind "done". A toast counts as open until its close event or
 *   `POPUP_LIFETIME_MS` (Chrome closes web notifications after 25 s). A closed toast leaves its
 *   notification in place (the session stays marked).
 *
 * WP-160 (ADR-316): notices about plans (`notify.schedule`, `ClientState.scheduleNotices`) take the same
 * path without a session: sound, toast switch and rank of the `error` event, the hint's action "Open
 * schedules" (request `schedules`), a Web Notification with the tag `schedule:<hostId>:<id>` whose click
 * opens the schedules. Each one is shown once per window run; nothing retracts them.
 *
 * WP-81 (ADR-211, WP-75 §4.4/§4.6): the settings of THIS computer apply to every notification, also
 * to one of a session of another computer – sound, volume, "Do not disturb", the toast switches and
 * `focusedElsewhere`. "Do not disturb" here thus also silences shared sessions. The other computer
 * applied its own filters already (it decided to send at all).
 */

/** In-app hints stay this long unless the user acts. */
export const IN_APP_NOTIFICATION_MS = 10_000;

/** WP-145: sound requests this close together are one burst (one sound). */
export const SOUND_GATHER_MS = 120;
/** WP-145: after a sound only a more important one plays for this long. */
export const SOUND_QUIET_MS = 1500;
/** WP-145: popups Chrome shows at once (`kMaxVisiblePopupNotifications`, message_center_constants.h). */
export const POPUP_SLOTS = 3;
/** WP-145: Chrome closes a web notification popup after 25 s (`kAutocloseHighPriorityDelaySeconds`). */
export const POPUP_LIFETIME_MS = 25_000;

/** WP-145: what needs the user ranks highest; "done" and messages lowest. */
export const KIND_RANK: Readonly<Record<NotificationKind, number>> = {
  permission: 2,
  question: 2,
  plan: 2,
  error: 1,
  rate_limit: 1,
  done: 0,
  message: 0,
};

/** Notice id of the hint "sounds are locked until you interact with the window". */
export const SOUNDS_LOCKED_NOTICE_ID = 'notifications:sounds-locked';

const TONE: Readonly<Record<NotificationKind, NoticeTone>> = {
  permission: 'warning',
  question: 'warning',
  plan: 'warning',
  done: 'success',
  error: 'error',
  rate_limit: 'warning',
  message: 'info',
};

/** Notice id of a server notification (a repeated id replaces, never stacks). */
export function noticeIdOf(notificationId: string): string {
  return `notify:${notificationId}`;
}

function textKey(kind: NotificationKind): TranslationKey {
  return `shell.notifications.kinds.${kind}`;
}

export interface NotificationDeliveryOptions {
  store?: ClientStore;
  /** Default: the current system notifier (`getSystemNotifier`). */
  notifier?: SystemNotifier;
  /** Brings this window to the front on a toast click; default `window.focus()`. */
  focusWindow?: () => void;
  /**
   * Notification sounds; default Web Audio (`webAudioPlayer`), unlocked by the first
   * pointerdown/keydown in this window (`installAudioUnlock`). Tests inject a fake.
   */
  sounds?: SoundPlayer;
  /** Clock (epoch ms) for the sound and popup windows of WP-145; default `Date.now`. */
  now?: () => number;
}

interface Delivered {
  sessionKey: string;
  noticeId: string | null;
  /** The open toast; null when there is none (in-app, closed, replaced). */
  toast: SystemToast | null;
  rank: number;
  shownAt: number;
  /** WP-160: a schedule toast (key = its tag) – no `notify` behind it, never retracted. */
  schedule?: true;
}

interface PendingSound {
  soundId: SoundId;
  volume: number;
  rank: number;
  timer: ReturnType<typeof setTimeout>;
}

/** Starts the delivery for one store; returns the stop function. */
export function startNotificationDelivery(options: NotificationDeliveryOptions = {}): () => void {
  const store = options.store ?? clientStore;
  const notifier = options.notifier ?? getSystemNotifier();
  const focusWindow =
    options.focusWindow ??
    (() => {
      window.focus();
    });
  const sounds = options.sounds ?? webAudioPlayer;
  const now = options.now ?? Date.now;
  const removeUnlock = options.sounds === undefined ? installAudioUnlock(window) : null;
  const delivered = new Map<string, Delivered>();
  let selected = store.getState().selectedSession;
  let syncing = false;
  /** Counts sync requests; a request during a step makes the step run again. */
  let requests = 0;
  let stopped = false;
  /** "Enable sounds" was shown in this window run (once is enough). */
  let lockedHintShown = false;
  let removeUnlockListener: (() => void) | null = null;
  /** WP-145: the burst being gathered, and the last sound that played. */
  let pendingSound: PendingSound | null = null;
  let lastSound: { at: number; rank: number } | null = null;

  function showLockedHint(): void {
    if (stopped || lockedHintShown) return;
    lockedHintShown = true;
    showNotice(
      { text: 'preferences.sounds.locked' },
      {
        id: SOUNDS_LOCKED_NOTICE_ID,
        tone: 'info',
        durationMs: null,
        store,
        // ADR-126: a button to click (any click or key in the window unlocks as well).
        action: {
          label: 'navigation.notices.enableSounds',
          run: () => {
            sounds.unlock?.();
          },
        },
      },
    );
    // The first interaction unlocks the sounds (installAudioUnlock): the hint has done its job.
    const hide = () => {
      removeUnlockListener?.();
      removeUnlockListener = null;
      dismissNotice(SOUNDS_LOCKED_NOTICE_ID, store);
    };
    removeUnlockListener = sounds.onUnlock(hide);
    if (sounds.state() === 'ready') hide();
  }

  function play(soundId: SoundId, volume: number, rank: number): void {
    const mark = { at: now(), rank };
    lastSound = mark;
    sounds.play(soundId, volume).then(
      (result) => {
        // A sound nobody heard (locked, no Web Audio) starts no quiet time.
        if (result !== 'played' && lastSound === mark) lastSound = null;
        if (result === 'locked') showLockedHint();
      },
      () => {
        if (lastSound === mark) lastSound = null;
      },
    );
  }

  /** WP-145: one sound per burst, the most important (see the file comment). */
  function ring(soundId: SoundId, volume: number, rank: number): void {
    // The sound waits for the burst, the toast's silent flag does not: ask the browser now.
    sounds.prime?.();
    if (pendingSound !== null) {
      if (rank > pendingSound.rank) pendingSound = { ...pendingSound, soundId, volume, rank };
      return;
    }
    if (lastSound !== null && now() - lastSound.at < SOUND_QUIET_MS && rank <= lastSound.rank) return;
    const timer = setTimeout(() => {
      const sound = pendingSound;
      pendingSound = null;
      if (sound === null || stopped) return;
      play(sound.soundId, sound.volume, sound.rank);
    }, SOUND_GATHER_MS);
    pendingSound = { soundId, volume, rank, timer };
  }

  /**
   * WP-145: before a toast of `rank` for `sessionKey`, close the least important open toasts that
   * rank below it (oldest first) until one of `POPUP_SLOTS` is free. A toast of the same session is
   * replaced by the new one anyway (same tag) and does not count.
   */
  function makeRoom(sessionKey: string, rank: number): void {
    const at = now();
    const open = [...delivered.values()].filter(
      (entry) =>
        entry.toast !== null && entry.sessionKey !== sessionKey && at - entry.shownAt < POPUP_LIFETIME_MS,
    );
    const lower = open
      .filter((entry) => entry.rank < rank)
      .sort((a, b) => a.rank - b.rank || a.shownAt - b.shownAt);
    for (let count = open.length; count >= POPUP_SLOTS; count--) {
      const entry = lower.shift();
      if (entry === undefined) return;
      const toast = entry.toast;
      entry.toast = null;
      toast?.close();
    }
  }

  function deliver(notification: ClientNotification): void {
    const state = store.getState();
    const { presence } = state;
    const rank = KIND_RANK[notification.kind];
    // WP-164 (ADR-325): a session hidden while presenting (also one of another computer, whose server
    // does not know this window's marks) gets nothing – no toast, no hint, no sound; counted as delivered.
    if (selectSessionKeyHidden(state, notification.sessionKey)) {
      delivered.set(notification.id, {
        sessionKey: notification.sessionKey,
        noticeId: null,
        toast: null,
        rank,
        shownAt: now(),
      });
      return;
    }
    // WP-81: always this computer's settings, never those of the session's computer.
    const settings = selectSettings(state, LOCAL_HOST_ID).notifications;
    const event = settings.events[notification.kind];
    const withSound = event.sound && !settings.doNotDisturb;
    // A session without a title yet (created without a prompt) is named by its folder (V2-05).
    const summary = notification.title.trim() === '' ? selectSummary(state, notification.sessionKey) : null;
    const params = { title: summary === null ? notification.title : sessionTitle(summary) };
    const channel = chooseDeliveryChannel({
      delivery: notification.delivery,
      focused: presence.focused,
      visible: presence.visible,
      permission: notifier.permission(),
      focusedElsewhere: settings.focusedElsewhere,
      osAllowed: event.toast && !settings.doNotDisturb,
    });
    if (withSound) ring(event.soundId, settings.volume, rank);
    if (channel === 'system') {
      makeRoom(notification.sessionKey, rank);
      const toast = notifier.show({
        // WP-159: questions Parallax found in Claude's text say so (never "has a question").
        // WP-161: a message scheduled for later names itself (its start is the second line).
        title:
          notification.laterPrompt !== null
            ? t(`shell.notifications.laterPrompt.${notification.laterPrompt}`, params)
            : notification.textQuestionCount === null
              ? t(textKey(notification.kind), params)
              : t('shell.notifications.textQuestions', { ...params, count: notification.textQuestionCount }),
        // WP-130: a message from Claude brings its own second line.
        body: notification.body ?? t('shell.notifications.toastBody'),
        tag: notification.sessionKey,
        // Silent when the window plays the sound itself or the event has none; a locked or
        // missing Web Audio leaves the sound to the browser.
        silent: !withSound || sounds.state() === 'ready',
        onClick: () => {
          focusWindow();
          setSelectedSession(notification.sessionKey, { store });
          focusSession(notification.sessionKey);
          dismissNotification(notification.id, store);
        },
        // WP-145: a toast that is gone no longer takes a slot.
        onClose: () => {
          const entry = delivered.get(notification.id);
          if (entry?.toast === toast) entry.toast = null;
        },
      });
      if (toast !== null) {
        // The new toast replaced an older one with the same tag: never close that handle later.
        for (const entry of delivered.values()) {
          if (entry.sessionKey === notification.sessionKey) entry.toast = null;
        }
        delivered.set(notification.id, {
          sessionKey: notification.sessionKey,
          noticeId: null,
          toast,
          rank,
          shownAt: now(),
        });
        return;
      }
    }
    const noticeId = showNotice(
      notification.laterPrompt !== null
        ? notification.body === null
          ? { text: `shell.notifications.laterPrompt.${notification.laterPrompt}`, params }
          : {
              text: `shell.notifications.laterPromptWithBody.${notification.laterPrompt}`,
              params: { ...params, body: notification.body },
            }
        : notification.textQuestionCount !== null
          ? notification.body === null
            ? {
                text: 'shell.notifications.textQuestions',
                params: { ...params, count: notification.textQuestionCount },
              }
            : {
                text: 'shell.notifications.textQuestionsWithBody',
                params: { ...params, count: notification.textQuestionCount, body: notification.body },
              }
          : notification.body === null
            ? { text: textKey(notification.kind), params }
            : { text: 'shell.notifications.messageWithBody', params: { ...params, body: notification.body } },
      {
        id: noticeIdOf(notification.id),
        sessionKey: notification.sessionKey,
        tone: TONE[notification.kind],
        durationMs: IN_APP_NOTIFICATION_MS,
        store,
      },
    );
    delivered.set(notification.id, {
      sessionKey: notification.sessionKey,
      noticeId,
      toast: null,
      rank,
      shownAt: now(),
    });
  }

  /** WP-160: `<hostId>:<id>` of the schedule notices shown in this window run. */
  const scheduleDelivered = new Set<string>();

  /** WP-161: a notice about exactly one plan opens its history. */
  function openSchedules(notice: ClientScheduleNotice): void {
    const [only, ...more] = notice.scheduleIds;
    requestShell({
      kind: 'schedules',
      hostId: notice.hostId,
      ...(only !== undefined && more.length === 0 ? { scheduleId: only } : {}),
    });
  }

  function deliverSchedule(notice: ClientScheduleNotice): void {
    scheduleDelivered.add(`${notice.hostId}:${notice.id}`);
    const state = store.getState();
    // WP-164: nothing about plans that are all hidden while presenting (one shown plan: a count text
    // names none of the others).
    if (
      notice.scheduleIds.length > 0 &&
      notice.scheduleIds.every((id) => selectScheduleHidden(state, notice.hostId, id))
    ) {
      return;
    }
    const settings = selectSettings(state, LOCAL_HOST_ID).notifications;
    const event = settings.events.error;
    const withSound = event.sound && !settings.doNotDisturb;
    const rank = KIND_RANK.error;
    const content = scheduleNoticeContent(notice, now());
    const channel = chooseDeliveryChannel({
      delivery: notice.delivery,
      focused: state.presence.focused,
      visible: state.presence.visible,
      permission: notifier.permission(),
      focusedElsewhere: settings.focusedElsewhere,
      osAllowed: event.toast && !settings.doNotDisturb,
    });
    if (withSound) ring(event.soundId, settings.volume, rank);
    const tag = `schedule:${notice.hostId}:${notice.id}`;
    if (channel === 'system') {
      makeRoom(tag, rank);
      const toast = notifier.show({
        title: t(content.text, content.params),
        body: t('shell.notifications.schedules.toastBody'),
        tag,
        silent: !withSound || sounds.state() === 'ready',
        onClick: () => {
          focusWindow();
          openSchedules(notice);
        },
        onClose: () => {
          const entry = delivered.get(tag);
          if (entry?.toast === toast) delivered.delete(tag);
        },
      });
      if (toast !== null) {
        // Counted like a session toast for the popup slots of WP-145 (key = tag, never a notification id).
        delivered.set(tag, { sessionKey: tag, noticeId: null, toast, rank, shownAt: now(), schedule: true });
        return;
      }
    }
    showNotice(content, {
      id: `schedule:${notice.hostId}:${notice.id}`,
      tone: notice.kind === 'failed' || notice.kind === 'stopped' ? 'error' : 'warning',
      durationMs: IN_APP_NOTIFICATION_MS,
      store,
      action: {
        label: 'shell.notifications.schedules.open',
        run: () => {
          openSchedules(notice);
        },
      },
    });
  }

  function retract(id: string): void {
    const entry = delivered.get(id);
    if (entry === undefined) return;
    delivered.delete(id);
    if (entry.noticeId !== null) dismissNotice(entry.noticeId, store);
    entry.toast?.close();
  }

  function step(): void {
    const state = store.getState();
    if (state.selectedSession !== selected) {
      selected = state.selectedSession;
      const shown = selected;
      // The window shows the session now: its notifications are seen (re-enters via the store).
      if (shown !== null && state.notifications.some((n) => n.sessionKey === shown)) {
        dismissSessionNotifications(shown, store);
        return;
      }
    }
    const current = new Set(state.notifications.map((n) => n.id));
    for (const [id, entry] of [...delivered.entries()]) {
      if (!current.has(id) && entry.schedule !== true) retract(id);
    }
    for (const notice of state.scheduleNotices) {
      if (!scheduleDelivered.has(`${notice.hostId}:${notice.id}`)) deliverSchedule(notice);
    }
    for (const notification of state.notifications) {
      if (!delivered.has(notification.id)) deliver(notification);
    }
  }

  /** Store updates from inside a step (dismissals) re-run it instead of nesting. */
  function sync(): void {
    requests++;
    if (syncing) return;
    syncing = true;
    try {
      let handled: number;
      do {
        handled = requests;
        step();
      } while (handled !== requests);
    } finally {
      syncing = false;
    }
  }

  const unsubscribe = store.subscribe((state, previous) => {
    if (
      state.notifications !== previous.notifications ||
      state.scheduleNotices !== previous.scheduleNotices ||
      state.selectedSession !== previous.selectedSession
    ) {
      sync();
    }
  });
  sync();
  return () => {
    stopped = true;
    if (pendingSound !== null) clearTimeout(pendingSound.timer);
    pendingSound = null;
    unsubscribe();
    removeUnlock?.();
    removeUnlockListener?.();
    removeUnlockListener = null;
    delivered.clear();
    scheduleDelivered.clear();
  };
}
