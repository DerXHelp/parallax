import { formatDateTime, formatTime } from '@web/i18n/format';
import type { ClientScheduleNotice, NoticeContent } from '@web/state/store';

/** A notice text (never an error payload: the error of a failed start is in the plan's history). */
export type ScheduleNoticeText = Extract<NoticeContent, { text: unknown }>;

/**
 * WP-160 (ADR-316): the text of a `notify.schedule` notice – "2 schedules missed 5 runs", "Schedule “X”
 * skipped – the previous run has been waiting for you since 03:05", "Schedule “X” could not start". Times
 * in this window's zone; a time of another day carries its date. Shared by the in-app hint and the Web
 * Notification of `delivery.ts`.
 */

/** "09:00" today, else date and time (`now`: epoch ms). */
export function scheduleNoticeTime(iso: string, now: number): string {
  const value = new Date(iso);
  return value.toDateString() === new Date(now).toDateString() ? formatTime(value) : formatDateTime(value);
}

export function scheduleNoticeContent(notice: ClientScheduleNotice, now: number): ScheduleNoticeText {
  const name = notice.names[0] ?? '';
  switch (notice.kind) {
    case 'missed':
      return notice.scheduleIds.length === 1
        ? { text: 'shell.notifications.schedules.missedOne', params: { name, count: notice.count } }
        : {
            text: 'shell.notifications.schedules.missedMany',
            params: { plans: notice.scheduleIds.length, count: notice.count },
          };
    case 'failed':
      return { text: 'shell.notifications.schedules.failed', params: { name } };
    case 'stopped':
      return { text: 'shell.notifications.schedules.stopped', params: { name, minutes: notice.stoppedMinutes ?? 0 } };
    case 'skipped':
      if (notice.reason === 'limit') {
        if (notice.limitUntil === null) return { text: 'shell.notifications.schedules.skipped', params: { name } };
        const until = scheduleNoticeTime(notice.limitUntil, now);
        if (notice.limitKind === 'overage') {
          return { text: 'shell.notifications.schedules.skippedOverage', params: { name, until } };
        }
        if (notice.limitKind === 'threshold') {
          return {
            text: 'shell.notifications.schedules.skippedThreshold',
            params: { name, until, percent: notice.thresholdPercent ?? 0 },
          };
        }
        return { text: 'shell.notifications.schedules.skippedLimit', params: { name, until } };
      }
      if (notice.reason === null || notice.since === null) {
        return { text: 'shell.notifications.schedules.skipped', params: { name } };
      }
      return {
        text:
          notice.reason === 'previous_working'
            ? 'shell.notifications.schedules.skippedWorking'
            : 'shell.notifications.schedules.skippedWaiting',
        params: { name, since: scheduleNoticeTime(notice.since, now) },
      };
  }
}
