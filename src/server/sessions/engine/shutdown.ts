/**
 * §3.5.14: the shutdown of the engine (split from manager.ts in WP-167) – ends the processes, flushes the
 * stores.
 */
import { makeError } from '@shared/errors';
import type { EngineCore, EntryState } from '../entryState';
import { settledWithin, type TimerHandle } from '../lib/timers';
import { endPlanReviews } from '../planReview/run';
import { endSideQuestions } from '../sideQuestions';
import type { EngineContext } from './context';
import { SHUTDOWN_INTERRUPT_MS, shutdownCanEndTurn } from './options';

/**
 * `run.shuttingDown` is set and the timers of the engine are off. `orphansDone`: the orphan check of the
 * start may still finish (bounded).
 */
export async function shutdownEngine(
  ctx: EngineContext,
  core: EngineCore,
  orphansDone: () => Promise<void>,
): Promise<void> {
  const { deps, log, options, run, states, stores, timers } = ctx;
  const { proc } = core;
  for (const s of states.values()) {
    s.cancelTimers();
    // Never cancel at shutdown: open records stay open → `expired` after the restart (A.10).
    s.broker.freeze();
    // WP-66: a side question cannot survive its process – it ends `failed` (logged before the flush).
    endSideQuestions(core, s, null, 'shutdown');
    // WP-141: plan reviews are aborted (their process trees end; `running` → `cancelled` on load).
    endPlanReviews(s);
  }
  /** True when `work` settled within `ms` on the engine clock (timers seam), false on timeout. */
  const within = (work: Promise<unknown>, ms: number): Promise<boolean> => settledWithin(timers, work, ms);
  // R4-03: lifecycle operations still running – `openExternal` while PowerShell opens the
  // console (its query is already closed, so the closes below do not wait for it), a return
  // import – finish before the stores are flushed; bounded, alongside the closes.
  const busy = [...states.values()].filter((s) => s.lifecycle.pending > 0);
  const lifecycleSettled =
    busy.length === 0
      ? Promise.resolve(true)
      : within(Promise.all(busy.map((s) => s.lifecycle.idle())), options.lifecycleShutdownWaitMs);
  const killTree = async (
    s: EntryState,
    pid: number,
    level: 'info' | 'error',
    message: string,
  ): Promise<void> => {
    log[level]({ entryId: s.id, pid }, message);
    await proc.killProcessTree(pid).catch((error: unknown) => {
      log.error({ err: error, entryId: s.id, pid }, 'killProcessTree failed at shutdown');
    });
  };
  /** Prompts the CLI never started: a px item each, like after a crash (CR-06, §3.5.12). */
  const reportUndelivered = (s: EntryState): void => {
    const undelivered = s.queue.drain();
    for (const prompt of undelivered) {
      s.addSystemError(
        makeError(
          'PROMPT_NOT_DELIVERED',
          { messageUuid: prompt.messageUuid, preview: prompt.text.text.slice(0, 100) },
          'the server stopped before the prompt was started; it is not resent automatically',
        ),
      );
    }
    if (undelivered.length > 0) s.publishQueue();
  };
  const running = [...states.values()].filter((s) => s.runtime !== null);
  // C.8 (CR-02, ADR-090): close() of every query in parallel, up to `shutdownKillAfterMs`
  // (5 s) after it for a clean end – SessionEnd hooks and the CLI's transcript writes must not
  // be cut off –, only then taskkill /T /F of what still runs.
  const closes = running.map(async (s) => {
    const runtime = s.runtime;
    if (runtime === null) return;
    runtime.closing = true;
    // A CLI that waits for a permission/question/plan answer: the frozen broker keeps the
    // records open (→ expired after the restart, A.10).
    if (runtime.alive && s.broker.open().length > 0) {
      if (shutdownCanEndTurn(s)) {
        // WP22-05: end its turn first (bounded) – it ends cleanly then, no model call.
        await within(runtime.agent.interrupt(), SHUTDOWN_INTERRUPT_MS);
      } else if (runtime.pid !== null) {
        // CR-06: neither interrupt nor close() – both would start the queued work.
        log.info(
          { entryId: s.id, queued: s.queue.count(), backgroundTasks: s.facts.backgroundTasks },
          'shutdown: waiting with queued work – ending its tree without close()',
        );
        await killTree(s, runtime.pid, 'info', 'shutdown: ending the process tree of a waiting session');
        await runtime.exited;
        // After the exit: no live normalizer allocates item orders any more.
        reportUndelivered(s);
        return;
      }
    }
    const closed = (async () => {
      try {
        await runtime.agent.close();
      } catch (error) {
        log.warn({ err: error, entryId: s.id }, 'close() failed at shutdown');
      }
    })();
    if (!(await within(runtime.exited, options.shutdownKillAfterMs)) && runtime.pid !== null) {
      await killTree(s, runtime.pid, 'info', 'process still running at shutdown – ending its tree');
    }
    await closed;
    await runtime.exited;
  });
  // Upper bound of the whole step (each close() above has its own 5-s window).
  if (!(await within(Promise.allSettled(closes), options.shutdownTimeoutMs))) {
    // R2-06: the remaining trees in parallel (each taskkill may take seconds).
    await Promise.allSettled(
      [...states.values()].map(async (s) => {
        const pid = s.runtime?.pid ?? null;
        if (pid !== null)
          await killTree(s, pid, 'error', 'process did not end at shutdown – killing its tree');
      }),
    );
  }
  if (!(await lifecycleSettled)) {
    log.warn(
      { entries: busy.filter((s) => s.lifecycle.pending > 0).map((s) => s.id) },
      'shutdown: lifecycle operations still running – flushing without them',
    );
  }
  // R3-06: a still running orphan check of the start may finish now (bounded); its removals
  // are flushed below, anything later is ignored.
  const orphanWait: { timer: TimerHandle | null } = { timer: null };
  await Promise.race([
    orphansDone(),
    new Promise<void>((resolve) => {
      orphanWait.timer = timers.setTimeout(resolve, options.orphanShutdownWaitMs);
    }),
  ]);
  orphanWait.timer?.cancel();
  for (const s of states.values()) s.flush();
  run.storesFlushed = true;
  const flushes = await Promise.allSettled([
    stores.registry.flush(),
    stores.transcripts.flush(),
    stores.decisions.flush(),
    stores.processes.flush(),
    stores.catalogs.flush(),
    stores.commandCatalogs.flush(),
    stores.drafts?.flush(),
    stores.textQuestions?.flush(),
    stores.laterPrompts?.flush(),
  ]);
  for (const result of flushes) {
    if (result.status === 'rejected') log.error({ err: result.reason }, 'store flush failed at shutdown');
  }
  try {
    await deps.backend.dispose();
  } catch (error) {
    log.error({ err: error }, 'backend.dispose failed');
  }
}
