/**
 * Notifications of the sessions and the planner (split from manager.ts in WP-167): which channel (notifier.ts), and the
 * delivery to a window, the watcher of the controlling computer or a native toast.
 */
import { LIMITS, LOCAL_HOST_ID, type EntryId } from '@shared/common';
import type { Settings } from '@shared/model';
import type { LaterPromptNotice, Notification, ScheduleNotification } from '@shared/protocol';
import type { StatusFacts } from '@shared/status';
import type { ClientPresence } from '../../sync/ports';
import type { EntryState } from '../entryState';
import { createNoticeHold } from '../lib/noticeHold';
import { toastShowOptions } from '../nativeToasts';
import {
  EMPTY_FOCUS_HISTORY,
  decisionsCleared,
  isProjectSilenced,
  isTextQuestionRoute,
  observeFocus,
  presenceSummary,
  routeChannel,
  routeHostNotice,
  routeLaterPromptNotice,
  routeMessageNotification,
  routeNotification,
  textQuestionsCleared,
  type FocusHistory,
  type NotificationRoute,
} from '../notifier';
import { cwdLabel } from '../summary';
import type { EngineContext } from './context';
import type { HostNotice } from './types';

export interface Notifications {
  /** The entry's notifications are done (seen, answered elsewhere): window hints and native toast. */
  readonly clear: (entryId: EntryId) => void;
  /** After every change of the facts (never during the shutdown). */
  readonly factsChanged: (s: EntryState, prev: StatusFacts, next: StatusFacts, at: Date) => void;
  /** `EngineCore.claudeMessage`. */
  readonly claudeMessage: (s: EntryState, body: string | null) => void;
  /** `EngineCore.laterPromptNotice`. */
  readonly laterPromptNotice: (s: EntryState, notice: LaterPromptNotice, preview: string) => void;
  /** `SessionManager.deliverHostNotice`. */
  readonly hostNotice: (notice: HostNotice) => void;
  /** Notes who has the focus (presence changed). */
  readonly observe: (clients: readonly ClientPresence[]) => void;
  /** Notices of scheduled messages wait for a window until `atMs`. */
  readonly holdUntil: (atMs: number) => void;
  /** The entry is gone. */
  readonly forget: (entryId: EntryId) => void;
  /** Shutdown: held notices are dropped. */
  readonly dispose: () => void;
}

export function createNotifications(ctx: EngineContext): Notifications {
  const { deps, log, now, presence, run, states, stores, timers, toasts } = ctx;
  /**
   * WP-161: notices of scheduled messages in the first minute after the start ("too late" while the
   * server was off) wait for a window or a watcher, like the plan notices.
   */
  const laterNoticeHold = createNoticeHold({
    audience: () => presence().length > 0,
    nowMs: () => now().getTime(),
    timers,
  });

  /** WP-81: who had the focus last (also closed windows) – decides the watcher's toast. */
  let focusHistory: FocusHistory = EMPTY_FOCUS_HISTORY;
  /** WP-130 (ADR-274): entries whose current turn notified with a message from Claude (no "done"). */
  const messagedTurns = new Set<EntryId>();
  /**
   * WP-159: when each entry last went to `working` – the "questions in text" notification keeps the
   * minimum duration of "done" only for the turn that just ended (`NotificationContext.turnStartedAt`).
   */
  const turnStarts = new Map<EntryId, string>();

  /**
   * Delivers one routed notification: the window's `notify`, the watcher's (WP-81) and the native
   * toast. `body` (WP-130): the second line of a message from Claude; null = the kind's line alone.
   * `textQuestionCount` (WP-159): open "questions in text" – their title instead of the kind's.
   */
  const deliverNotification = (
    s: EntryState,
    route: NotificationRoute,
    clients: readonly ClientPresence[],
    settings: Settings,
    body: string | null,
    textQuestionCount: number | null = null,
    laterPrompt: LaterPromptNotice | null = null,
  ): void => {
    // WP41-04: one line per notification – target, channel and why (never the title: prompt text).
    log.debug(
      {
        entryId: s.id,
        kind: route.kind,
        channel: routeChannel(route.planned),
        clientId: route.planned?.clientId ?? null,
        reason: route.reason,
        tieBreak: route.tieBreak,
        filter: route.filter,
        relay: route.relay ?? null,
        presence: presenceSummary(clients, s.id),
      },
      'notification route',
    );
    const planned = route.planned;
    if (planned === null) return;
    const pub = ctx.publisher();
    const title = s.entry.title !== '' ? s.entry.title : cwdLabel(s.entry.cwd);
    if (planned.clientId !== null || planned.relayClientId !== undefined) {
      const notification: Notification = {
        id: ctx.ids.newUuid(),
        kind: planned.kind,
        entryId: s.id,
        title,
        body,
        textQuestionCount,
        laterPrompt,
        delivery: planned.delivery,
        at: now().toISOString(),
        windowNotified: false,
      };
      if (planned.clientId !== null) pub.notify(planned.clientId, notification);
      // WP-81 (ADR-211): the controlling computer shows the toast (its own filters and texts).
      // WP-150 (ADR-122 for watcher toasts): silent there when a window got the notify above.
      if (planned.relayClientId !== undefined) {
        pub.notify(planned.relayClientId, {
          ...notification,
          delivery: 'system',
          windowNotified: planned.clientId !== null,
        });
      }
    }
    // ADR-109: click → the session (opt-in protocol handler), silent when the event's sound is
    // off – ADR-122: or when a window got the notify above (it plays the sound itself).
    if (planned.native) {
      const options = toastShowOptions(
        s.id,
        planned.kind,
        settings,
        deps.systemIntegration,
        planned.clientId !== null,
      );
      toasts.show(s.id, planned.kind, title, {
        ...options,
        ...(body === null ? {} : { body }),
        ...(textQuestionCount === null ? {} : { textQuestionCount }),
        ...(laterPrompt === null ? {} : { laterPrompt }),
      });
    }
  };

  /**
   * WP-160 (ADR-316): a notice about plans – one channel like a session's notification, without the
   * checks "the session is shown" (`routeHostNotice`); the watcher's copy stays silent when a window got
   * it, the native toast too (ADR-122) or when the event `error` has no sound.
   */
  const deliverHostNotice = (notice: HostNotice): void => {
    if (run.shuttingDown || run.publisher === null) return;
    const pub = run.publisher;
    const settings = stores.settings.get();
    const clients = pub.presence();
    focusHistory = observeFocus(focusHistory, clients);
    const route = routeHostNotice(clients, toasts.available(), settings.notifications, focusHistory);
    // WP41-04: target, channel and why (never names: they are the user's text).
    log.debug(
      {
        notice: notice.id,
        kind: notice.kind,
        channel: routeChannel(route.planned),
        clientId: route.planned?.clientId ?? null,
        reason: route.reason,
        tieBreak: route.tieBreak,
        filter: route.filter,
        relay: route.relay ?? null,
      },
      'schedule notice route',
    );
    const planned = route.planned;
    if (planned === null) return;
    const notification: ScheduleNotification = {
      ...notice,
      delivery: planned.delivery,
      windowNotified: false,
    };
    if (planned.clientId !== null) pub.notifySchedule(planned.clientId, notification);
    if (planned.relayClientId !== undefined) {
      pub.notifySchedule(planned.relayClientId, {
        ...notification,
        delivery: 'system',
        windowNotified: planned.clientId !== null,
      });
    }
    if (planned.native) {
      // WP-161: the click opens the dialog "Plans" – with one plan its history.
      const [only, ...more] = notification.scheduleIds;
      const scheduleId = only !== undefined && more.length === 0 ? only : null;
      toasts.showSchedule(notification, {
        silent: planned.clientId !== null || !settings.notifications.events.error.sound,
        launchUri:
          deps.systemIntegration?.schedulesLaunchUri?.({ hostId: LOCAL_HOST_ID, scheduleId }) ?? null,
      });
    }
  };

  const clear = (entryId: EntryId): void => {
    ctx.publisher().clearNotification(entryId);
    toasts.clear(entryId);
  };

  return {
    clear,
    hostNotice: deliverHostNotice,
    factsChanged(s, prev, next, at) {
      const pub = ctx.publisher();
      const settings = stores.settings.get();
      const clients = pub.presence();
      focusHistory = observeFocus(focusHistory, clients);
      if (next.runState === 'working' && prev.runState !== 'working') {
        // WP-130: a new turn forgets the message of the last one.
        messagedTurns.delete(s.id);
        turnStarts.set(s.id, at.toISOString());
      }
      const route = routeNotification(
        prev,
        next,
        at,
        clients,
        s.id,
        toasts.available(),
        settings.notifications,
        focusHistory,
        // WP-112: a muted project gets no toast and no sound (status and counters stay); WP-164: nor
        // one hidden while presenting.
        isProjectSilenced(s.entry, settings),
        turnStarts.get(s.id) ?? null,
      );
      if (route !== null) {
        if (isTextQuestionRoute(route, next, at)) {
          // WP-159: only new questions are reported (a background agent's turn repeats none); the
          // body is the first open question, the title counts them. It stands in for "done".
          const notice = s.textQuestions.claimNotification();
          if (notice === null) {
            log.debug({ entryId: s.id }, 'notification "questions in text" skipped – no new question');
          } else {
            deliverNotification(s, route, clients, settings, notice.preview, notice.count);
          }
        } else if (route.kind === 'done' && messagedTurns.delete(s.id)) {
          // WP-130 (ADR-274): Claude's message already said it (same tag – "done" would replace it).
          log.debug({ entryId: s.id }, 'notification "done" skipped – the turn sent a message');
        } else {
          deliverNotification(s, route, clients, settings, null);
        }
      }
      if (decisionsCleared(prev, next) || textQuestionsCleared(prev, next)) clear(s.id);
    },
    claudeMessage(s, body) {
      if (run.shuttingDown) return;
      const settings = stores.settings.get();
      const clients = ctx.publisher().presence();
      focusHistory = observeFocus(focusHistory, clients);
      const route = routeMessageNotification(
        clients,
        s.id,
        toasts.available(),
        settings.notifications,
        focusHistory,
        isProjectSilenced(s.entry, settings),
      );
      deliverNotification(s, route, clients, settings, body);
      // Delivered like a status notification (no filter): it stands in for the turn's "done".
      if (route.planned !== null && route.filter === null) messagedTurns.add(s.id);
    },
    laterPromptNotice(s, notice, preview) {
      const deliver = (): void => {
        // Held: the session may be gone meanwhile.
        if (run.shuttingDown || run.publisher === null || states.get(s.id) !== s) return;
        const settings = stores.settings.get();
        const clients = run.publisher.presence();
        focusHistory = observeFocus(focusHistory, clients);
        const route = routeLaterPromptNotice(
          clients,
          s.id,
          toasts.available(),
          settings.notifications,
          focusHistory,
          isProjectSilenced(s.entry, settings),
        );
        const body = preview.slice(0, LIMITS.notificationBodyChars);
        deliverNotification(s, route, clients, settings, body === '' ? null : body, null, notice);
      };
      if (laterNoticeHold.emit(deliver) === 'held') {
        log.debug({ entryId: s.id, notice }, 'scheduled message notice held until a window connects');
      }
    },
    observe(clients) {
      focusHistory = observeFocus(focusHistory, clients);
    },
    holdUntil: (atMs) => {
      laterNoticeHold.holdUntil(atMs);
    },
    forget(entryId) {
      messagedTurns.delete(entryId);
      turnStarts.delete(entryId);
    },
    dispose: () => {
      laterNoticeHold.dispose();
    },
  };
}
