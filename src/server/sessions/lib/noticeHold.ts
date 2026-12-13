/**
 * Notices of the first minute after the server start wait for a window or a watcher (WP-160, ADR-316;
 * WP-161 for scheduled messages): before `holdUntil` a notice without an audience is kept and goes out
 * once one connects (looked for every `pollMs`) or the hold ends – then to the channel there is (native
 * toast or nothing). Later notices go out at once. The plan notices (`schedules/notices.ts`) and the
 * notices of scheduled messages (`manager.ts`) each have a hold of their own.
 */
import type { TimerHandle, Timers } from './timers';

/** Notices of the first minute after the start wait this long for a window or a watcher. */
export const NOTICE_HOLD_MS = 60_000;
/** While notices are held: how often to look for a window or a watcher. */
export const NOTICE_HOLD_POLL_MS = 2_000;

export interface NoticeHoldOptions {
  /** A window or a watcher is connected. */
  audience(): boolean;
  /** Now in ms on the clock `holdUntil` is given in. */
  nowMs(): number;
  timers: Timers;
  pollMs?: number;
}

/** `delivered` at once, `held` for an audience, `dropped` after `dispose`. */
export type NoticeHoldResult = 'delivered' | 'held' | 'dropped';

export interface NoticeHold {
  /** Notices until `untilMs` wait for a window or a watcher. */
  holdUntil(untilMs: number): void;
  /** Runs `deliver` now, or – held – once there is an audience or the hold has ended. */
  emit(deliver: () => void): NoticeHoldResult;
  /** Shutdown: held notices are dropped, later ones too. */
  dispose(): void;
}

export function createNoticeHold(options: NoticeHoldOptions): NoticeHold {
  const pollMs = options.pollMs ?? NOTICE_HOLD_POLL_MS;
  const held: (() => void)[] = [];
  let holdEnd = Number.NEGATIVE_INFINITY;
  let timer: TimerHandle | null = null;
  let disposed = false;

  const release = (): void => {
    timer?.cancel();
    timer = null;
    for (const deliver of held.splice(0)) deliver();
  };

  const arm = (): void => {
    if (timer !== null || disposed) return;
    const wait = Math.min(pollMs, Math.max(0, holdEnd - options.nowMs()));
    timer = options.timers.setTimeout(() => {
      timer = null;
      if (options.audience() || options.nowMs() >= holdEnd) release();
      else arm();
    }, wait);
  };

  return {
    holdUntil(untilMs) {
      holdEnd = untilMs;
    },

    emit(deliver) {
      if (disposed) return 'dropped';
      if (options.nowMs() < holdEnd && !options.audience()) {
        held.push(deliver);
        arm();
        return 'held';
      }
      deliver();
      return 'delivered';
    },

    dispose() {
      disposed = true;
      timer?.cancel();
      timer = null;
      held.length = 0;
    },
  };
}
