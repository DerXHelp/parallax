/**
 * Native toasts of the session engine (WP22-03/-15, Plan A.9): the channel when no window is open
 * or the chosen window cannot show Web Notifications (presence `systemNotifications: false`, e.g.
 * the permission prompt the app window cannot show). The texts are the server's own (it
 * has no i18n): English/German after `settings.language`, mirroring `shell.notifications.kinds`
 * of the web. Calls run one after the other (one PowerShell at a time, a short queue). CR-05
 * (ADR-091): only a DETERMINISTIC failure (`permanent`: CLM/AppLocker, WinRT missing, no
 * PowerShell) switches the channel off for this server run – the host state then reports
 * `nativeNotifications: false` and the windows keep their in-app hints. Other failures (a timeout
 * under load, a failed `Show`/`History.Remove`) are counted; from the third one in a row the channel
 * pauses with a growing backoff (1 min, doubled, ≤ 15 min) and then tries again; a success resets
 * both. Phase 2 (ADR-109, WP-34): a click opens the session through the opt-in protocol handler
 * (`launchUri` = `SystemIntegration.toastLaunchUri(entryId)`, null → the click only dismisses), and
 * the toast is silent when the event's sound is off – both from the settings at the time of the
 * toast (`toastShowOptions`) – or when a window gets the notification too and sounds (ADR-122).
 * Linux (WP-106): the same channel over the desktop's notification server (lib/toast.ts); a toast
 * with a click target names its action (`open`: "Open"/"Öffnen"). The log lines name no platform.
 * WP-160 (ADR-316): notices about plans (`showSchedule`) – own tag per notice (`scheduleToastTag`), texts
 * in `TOAST_TEXTS[language].schedules` like `shell.notifications.schedules` of the web, times in this
 * computer's zone. WP-161: their click opens the dialog "Plans" (`parallax://schedules…`, ADR-319).
 */
import { createHash } from 'node:crypto';
import type { Logger } from 'pino';
import type { EntryId, Language } from '@shared/common';
import type { Settings } from '@shared/model';
import type { LaterPromptNotice, ScheduleNotification } from '@shared/protocol';
import type { NotificationKind } from '@shared/status';
import { removeToast, showToast, type ToastRequest, type ToastResult } from '../lib/toast';
import type { SystemIntegration } from '../system/ports';

/** Phase 2 (ADR-109): click target and sound of one toast. */
export interface ToastShowOptions {
  /** `parallax://session/<id>`; null = the click only dismisses the toast. */
  launchUri: string | null;
  /** No sound (`events[kind].sound` off). */
  silent: boolean;
  /**
   * WP-130 (ADR-274): the second line instead of "Open Parallax …" – what Claude wrote (kind
   * `message`); null/absent = the usual line.
   */
  body?: string | null;
  /**
   * WP-159: number of "questions in text" (kind `question` raised by Parallax's detection, not by
   * Claude's question tool) – the title says "Parallax: n questions in Claude's answer".
   */
  textQuestionCount?: number | null;
  /** WP-161: a message scheduled for later could not be sent or is late – its title instead of the kind's. */
  laterPrompt?: LaterPromptNotice | null;
}

/**
 * ADR-109: `launchUri` from the system integration (only with `openOnClick` and a registered
 * handler), `silent` = the event's sound is off – the settings at the time of the toast. ADR-122
 * (R4W-07): also silent when a window gets the same notification (`windowNotified`, the case of a
 * window without Web Notifications) – the window plays the sound itself, never both.
 */
export function toastShowOptions(
  entryId: EntryId,
  kind: NotificationKind,
  settings: Settings,
  system: Pick<SystemIntegration, 'toastLaunchUri'> | null | undefined,
  windowNotified = false,
): ToastShowOptions {
  return {
    launchUri: system?.toastLaunchUri(entryId) ?? null,
    silent: windowNotified || !settings.notifications.events[kind].sound,
  };
}

export interface NativeToasts {
  /** The channel can be used (enabled and not failed). */
  available(): boolean;
  /** `options` (Phase 2): click target and sound; absent = a click dismisses, sound on. */
  show(entryId: EntryId, kind: NotificationKind, title: string, options?: ToastShowOptions): void;
  /** Takes the entry's toast out of the Action Center (only if one was shown). */
  clear(entryId: EntryId): void;
  /**
   * WP-160: a notice about plans, `silent` after the event `error`; WP-161: `launchUri` opens the dialog
   * "Plans" (null = a click only dismisses).
   */
  showSchedule(notification: ScheduleNotification, options: { silent: boolean; launchUri: string | null }): void;
  /** Resolves when the queue is empty (tests, shutdown). */
  idle(): Promise<void>;
}

export const TOAST_TEXTS: Readonly<
  Record<
    Language,
    {
      kinds: Readonly<Record<NotificationKind, string>>;
      /** WP-159: questions Parallax found in Claude's answer (`{count}` ≥ 1). */
      textQuestions: Readonly<{ one: string; other: string }>;
      /** WP-161: a message scheduled for later waits for the user. */
      laterPrompt: Readonly<Record<LaterPromptNotice, string>>;
      body: string;
      open: string;
      /** WP-160: notices about plans (`{name}`, `{count}`, `{plans}`, `{since}`, `{until}`). */
      schedules: Readonly<{
        missedOne: Readonly<{ one: string; other: string }>;
        missedMany: string;
        skipped: string;
        skippedWorking: string;
        skippedWaiting: string;
        skippedLimit: string;
        /** WP-161: a reached limit while paid extra usage is on; the plan's threshold (`{percent}`). */
        skippedOverage: string;
        skippedThreshold: string;
        failed: string;
        /** WP-161: a run stopped after the plan's maximum run time (`{minutes}`). */
        stopped: string;
        body: string;
      }>;
    }
  >
> = {
  en: {
    kinds: {
      permission: '{title} – needs permission',
      question: '{title} – has a question',
      plan: '{title} – plan ready for review',
      done: '{title} – done',
      error: '{title} – error',
      rate_limit: '{title} – rate limit reached',
      message: '{title} – message from Claude',
    },
    textQuestions: {
      one: '{title} – Parallax: {count} question in Claude’s answer',
      other: '{title} – Parallax: {count} questions in Claude’s answer',
    },
    laterPrompt: {
      failed: '{title} – the scheduled message could not be sent',
      late: '{title} – the scheduled message was missed',
    },
    body: 'Open Parallax to see the session.',
    /** WP-106: the click action of a Linux toast with a click target. */
    open: 'Open',
    schedules: {
      missedOne: {
        one: 'Schedule “{name}” missed {count} run – computer off, asleep or Parallax not running',
        other: 'Schedule “{name}” missed {count} runs – computer off, asleep or Parallax not running',
      },
      missedMany: '{plans} schedules missed {count} runs – computer off, asleep or Parallax not running',
      skipped: 'Schedule “{name}” skipped',
      skippedWorking: 'Schedule “{name}” skipped – the previous run has been working since {since}',
      skippedWaiting: 'Schedule “{name}” skipped – the previous run has been waiting for you since {since}',
      skippedLimit: 'Schedule “{name}” skipped – usage limit reached until {until}',
      skippedOverage: 'Schedule “{name}” skipped – usage limit reached until {until}, extra usage would cost money',
      skippedThreshold: 'Schedule “{name}” skipped – the 5-hour window is above {percent} % until {until}',
      failed: 'Schedule “{name}” could not start',
      stopped: 'Schedule “{name}”: run stopped after {minutes} min (maximum run time)',
      body: 'Open Parallax to see the schedules.',
    },
  },
  de: {
    kinds: {
      permission: '{title} – braucht eine Freigabe',
      question: '{title} – hat eine Frage',
      plan: '{title} – Plan prüfen',
      done: '{title} – fertig',
      error: '{title} – Fehler',
      rate_limit: '{title} – Rate-Limit erreicht',
      message: '{title} – Nachricht von Claude',
    },
    textQuestions: {
      one: '{title} – Parallax: {count} Frage in Claudes Antwort',
      other: '{title} – Parallax: {count} Fragen in Claudes Antwort',
    },
    laterPrompt: {
      failed: '{title} – geplante Nachricht konnte nicht gesendet werden',
      late: '{title} – geplante Nachricht verpasst',
    },
    body: 'Öffne Parallax, um die Session zu sehen.',
    open: 'Öffnen',
    schedules: {
      missedOne: {
        one: 'Plan „{name}“ hat {count} Termin verpasst – Rechner aus, im Ruhezustand oder Parallax nicht gestartet',
        other: 'Plan „{name}“ hat {count} Termine verpasst – Rechner aus, im Ruhezustand oder Parallax nicht gestartet',
      },
      missedMany: '{plans} Pläne haben {count} Termine verpasst – Rechner aus, im Ruhezustand oder Parallax nicht gestartet',
      skipped: 'Plan „{name}“ ausgelassen',
      skippedWorking: 'Plan „{name}“ ausgelassen – voriger Lauf läuft noch seit {since}',
      skippedWaiting: 'Plan „{name}“ ausgelassen – voriger Lauf wartet auf dich seit {since}',
      skippedLimit: 'Plan „{name}“ ausgelassen – Limit erreicht bis {until}',
      skippedOverage: 'Plan „{name}“ ausgelassen – Limit erreicht bis {until}, Extra-Nutzung würde Geld kosten',
      skippedThreshold: 'Plan „{name}“ ausgelassen – 5-Stunden-Fenster über {percent} % bis {until}',
      failed: 'Plan „{name}“ konnte nicht starten',
      stopped: 'Plan „{name}“: Lauf nach {minutes} min gestoppt (höchste Laufzeit)',
      body: 'Öffne Parallax, um die Pläne zu sehen.',
    },
  },
};

/**
 * Text of one toast (`{title}` replaced literally – CR-03: no `$&`/`$'` patterns of `replace`). With
 * `textQuestionCount` (WP-159) the text of "questions in text" instead of the kind's text, with
 * `laterPrompt` (WP-161) the text of a message scheduled for later.
 */
export function toastText(
  language: Language,
  kind: NotificationKind,
  title: string,
  textQuestionCount: number | null = null,
  laterPrompt: LaterPromptNotice | null = null,
): ToastRequest['title'] {
  if (laterPrompt !== null) return TOAST_TEXTS[language].laterPrompt[laterPrompt].replace('{title}', () => title);
  if (textQuestionCount !== null) {
    const forms = TOAST_TEXTS[language].textQuestions;
    return (textQuestionCount === 1 ? forms.one : forms.other)
      .replace('{count}', String(textQuestionCount))
      .replace('{title}', () => title);
  }
  return TOAST_TEXTS[language].kinds[kind].replace('{title}', () => title);
}

/** WP-160: a time of a plan notice – "09:00" today, else date and time (this computer's zone). */
export function scheduleToastTime(language: Language, iso: string, now: number): string {
  const value = new Date(iso);
  const today = value.toDateString() === new Date(now).toDateString();
  return new Intl.DateTimeFormat(language, today ? { timeStyle: 'short' } : { dateStyle: 'short', timeStyle: 'short' })
    .format(value);
}

/** WP-160: the title of a plan notice (placeholders replaced literally, CR-03). */
export function scheduleToastText(language: Language, notification: ScheduleNotification, now: number): string {
  const texts = TOAST_TEXTS[language].schedules;
  const name = notification.names[0] ?? '';
  const fill = (text: string, params: Readonly<Record<string, string | number>>): string =>
    text.replace(/\{(\w+)\}/g, (match, key: string) => {
      const value = params[key];
      return value === undefined ? match : String(value);
    });
  switch (notification.kind) {
    case 'missed':
      return notification.scheduleIds.length === 1
        ? fill(notification.count === 1 ? texts.missedOne.one : texts.missedOne.other, {
            name,
            count: notification.count,
          })
        : fill(texts.missedMany, { plans: notification.scheduleIds.length, count: notification.count });
    case 'failed':
      return fill(texts.failed, { name });
    case 'stopped':
      return fill(texts.stopped, { name, minutes: notification.stoppedMinutes ?? 0 });
    case 'skipped':
      if (notification.reason === 'limit' && notification.limitUntil !== null) {
        const until = scheduleToastTime(language, notification.limitUntil, now);
        if (notification.limitKind === 'overage') return fill(texts.skippedOverage, { name, until });
        if (notification.limitKind === 'threshold') {
          return fill(texts.skippedThreshold, { name, until, percent: notification.thresholdPercent ?? 0 });
        }
        return fill(texts.skippedLimit, { name, until });
      }
      if (notification.reason === 'previous_working' && notification.since !== null) {
        return fill(texts.skippedWorking, { name, since: scheduleToastTime(language, notification.since, now) });
      }
      if (notification.reason === 'previous_waiting' && notification.since !== null) {
        return fill(texts.skippedWaiting, { name, since: scheduleToastTime(language, notification.since, now) });
      }
      return fill(texts.skipped, { name });
  }
}

/** WP-160: tag of a plan notice's toast (≤ 64 chars, never an entry id). */
export function scheduleToastTag(notificationId: string): string {
  return `sn_${createHash('sha256').update(notificationId).digest('hex').slice(0, 32)}`;
}

/** CR-05: transient failures in a row before the channel pauses. */
export const TOAST_FAILURE_THRESHOLD = 3;
/** First pause after `TOAST_FAILURE_THRESHOLD` failures in a row; doubled per further failure. */
export const TOAST_BACKOFF_MS = 60_000;
export const TOAST_BACKOFF_MAX_MS = 15 * 60_000;

export interface NativeToastOptions {
  /** config.toasts === 'native' (Windows; Linux with a desktop – WP-106; never under tests). */
  enabled: boolean;
  language: () => Language;
  log: Pick<Logger, 'info' | 'warn' | 'debug'>;
  /** Called once when the channel fails deterministically and is switched off (→ publish the host state). */
  onUnavailable?: () => void;
  /** Test seams (default lib/toast.ts, Date.now). */
  show?: (request: ToastRequest) => Promise<ToastResult>;
  remove?: (tag: string) => Promise<ToastResult>;
  now?: () => number;
  /** Pending calls at most; more are dropped (a burst of notifications must not queue PowerShells). */
  maxQueue?: number;
}

export const DISABLED_NATIVE_TOASTS: NativeToasts = {
  available: () => false,
  show: () => undefined,
  clear: () => undefined,
  showSchedule: () => undefined,
  idle: () => Promise.resolve(),
};

export function createNativeToasts(options: NativeToastOptions): NativeToasts {
  if (!options.enabled) return DISABLED_NATIVE_TOASTS;
  const show = options.show ?? ((request: ToastRequest) => showToast(request));
  const remove = options.remove ?? ((tag: string) => removeToast(tag));
  const maxQueue = options.maxQueue ?? 8;
  const now = options.now ?? (() => Date.now());
  let failed = false;
  /** CR-05: transient failures in a row, and the end of the current pause (0 = none). */
  let failures = 0;
  let pausedUntil = 0;
  let pending = 0;
  let chain: Promise<void> = Promise.resolve();
  /** Entries with a toast in the Action Center (only those are removed again). */
  const shown = new Set<EntryId>();

  const paused = (label: string): boolean => {
    if (now() >= pausedUntil) return false;
    options.log.debug(
      { label, pausedUntil: new Date(pausedUntil).toISOString() },
      'native toast skipped (paused)',
    );
    return true;
  };

  const onResult = (label: string, result: ToastResult): void => {
    if (result.kind !== 'failed') {
      failures = 0;
      pausedUntil = 0;
      return;
    }
    if (result.permanent) {
      failed = true;
      options.log.warn(
        { label, reason: result.reason },
        'native toast failed – notifications stay in-app for this server run',
      );
      options.onUnavailable?.();
      return;
    }
    failures += 1;
    const pauseMs =
      failures < TOAST_FAILURE_THRESHOLD
        ? 0
        : Math.min(TOAST_BACKOFF_MS * 2 ** (failures - TOAST_FAILURE_THRESHOLD), TOAST_BACKOFF_MAX_MS);
    pausedUntil = pauseMs === 0 ? 0 : now() + pauseMs;
    options.log.warn(
      { label, reason: result.reason, failures, pauseMs },
      'native toast failed – the channel stays on',
    );
  };

  const enqueue = (label: string, work: () => Promise<ToastResult>): void => {
    if (failed || paused(label)) return;
    if (pending >= maxQueue) {
      options.log.debug({ label }, 'native toast dropped (queue full)');
      return;
    }
    pending += 1;
    chain = chain
      .then(async () => {
        if (failed || paused(label)) return;
        onResult(label, await work());
      })
      .catch((error: unknown) => {
        options.log.warn({ err: error, label }, 'native toast failed');
      })
      .finally(() => {
        pending -= 1;
      });
  };

  return {
    available: () => !failed,
    show(entryId, kind, title, extra) {
      const text = toastText(
        options.language(),
        kind,
        title,
        extra?.textQuestionCount ?? null,
        extra?.laterPrompt ?? null,
      );
      options.log.info(
        {
          entryId,
          kind,
          ...(extra === undefined ? {} : { click: extra.launchUri !== null, silent: extra.silent }),
        },
        'native toast',
      );
      shown.add(entryId);
      const texts = TOAST_TEXTS[options.language()];
      const request: ToastRequest = {
        title: text,
        body: extra?.body ?? texts.body,
        tag: entryId,
        ...(extra === undefined ? {} : { launchUri: extra.launchUri, silent: extra.silent }),
        ...(extra === undefined || extra.launchUri === null ? {} : { actionLabel: texts.open }),
      };
      enqueue('show', () => show(request));
    },
    clear(entryId) {
      if (!shown.delete(entryId)) return;
      enqueue('remove', () => remove(entryId));
    },
    showSchedule(notification, extra) {
      const language = options.language();
      options.log.info(
        {
          kind: notification.kind,
          plans: notification.scheduleIds.length,
          click: extra.launchUri !== null,
          silent: extra.silent,
        },
        'native schedule toast',
      );
      const texts = TOAST_TEXTS[language];
      const request: ToastRequest = {
        title: scheduleToastText(language, notification, now()),
        body: texts.schedules.body,
        tag: scheduleToastTag(notification.id),
        launchUri: extra.launchUri,
        silent: extra.silent,
        ...(extra.launchUri === null ? {} : { actionLabel: texts.open }),
      };
      enqueue('show', () => show(request));
    },
    idle: () => chain,
  };
}
