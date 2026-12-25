/** Idle sleep of running sessions (ADR-105; split from manager.ts in WP-167). */
import { isRemoteControlActive } from '@shared/model';
import { canSleep } from '@shared/status';
import type { ClientPresence } from '../../sync/ports';
import type { EngineCore, EntryState } from '../entryState';
import { isWatchedByFocusedClient } from '../notifier';
import { closeRuntime } from '../runtime';
import type { EngineContext } from './context';

/** Re-plans the idle sleep of one entry (facts, presence or settings changed). */
export type PlanSleep = (s: EntryState, clients: readonly ClientPresence[]) => void;

export function createIdleSleep(ctx: EngineContext, core: EngineCore): PlanSleep {
  const { log, now, presence, run, timers } = ctx;

  /**
   * ADR-105: a running process may fall asleep when `canSleep(facts)` holds and no focused + visible
   * window shows the entry (the user would face "Starting…"). The idle time counts from the moment
   * both hold (`sleepSince`); every change of facts, presence or settings re-plans.
   * WP-112 (WP-110 §3.7): a pinned session never falls asleep (`session.setPinned` re-plans).
   */
  const sleepEligible = (s: EntryState, clients: readonly ClientPresence[]): boolean =>
    !run.shuttingDown &&
    s.runtime !== null &&
    s.phase === 'running' &&
    !s.entry.pinned &&
    // ADR-121 (R4-02): a planned turn (ScheduleWakeup/CronCreate, /loop) dies with the process.
    !s.runtime.scheduled &&
    // WP-64 (ADR-105 extended): the Claude app could not reach a sleeping session.
    !isRemoteControlActive(s.remote.state) &&
    canSleep(s.facts, now()) &&
    !isWatchedByFocusedClient(clients, s.id);

  const planSleep = (s: EntryState, clients: readonly ClientPresence[]): void => {
    s.sleepTimer?.cancel();
    s.sleepTimer = null;
    if (!sleepEligible(s, clients)) {
      s.sleepSince = null;
      return;
    }
    const at = now();
    s.sleepSince ??= at.getTime();
    const delay = core.sleepPolicy.schedule(s.id, s.facts, at, new Date(s.sleepSince));
    if (delay === null) return;
    s.sleepTimer = timers.setTimeout(() => {
      s.sleepTimer = null;
      if (!sleepEligible(s, presence())) {
        planSleep(s, presence());
        return;
      }
      // WP-66: an open side question keeps the process awake; its end re-plans (considerSleep) –
      // `sleepSince` stays, so the process then sleeps at once.
      if (s.sideQuestions.size > 0) return;
      s.lifecycle
        .run(async () => {
          // Re-checked inside the lock (a prompt may have started a turn meanwhile).
          if (sleepEligible(s, presence()) && s.sideQuestions.size === 0)
            await closeRuntime(s, core, 'sleep');
        })
        .catch((error: unknown) => {
          log.warn({ err: error, entryId: s.id }, 'idle sleep failed');
        });
    }, delay);
  };

  return planSleep;
}
