/**
 * "Continue after the rate limit" (Phase 2, ADR-112; WP-30 §4.12, architecture §5.2):
 * `session.continueAfterLimit {enabled:true}` plans the prompt `continue` for `rateLimitedUntil`
 * (now if that is not in the future) – persisted as `Entry.continueAt`, visible as
 * `StatusFacts.wakeupAt` (status event `wakeup`, display row 9 "background", no idle sleep
 * meanwhile). When due: `wakeup null`, `continueAt null`, resume if needed, then `continue` with
 * priority `next`. `enabled:false`, every own prompt (`sendPrompt`), archiving and the handoff to
 * an external console cancel the plan. Server start: a future plan gets its timer again, one at
 * most `continueGraceMs` overdue is sent at once, an older one is dropped.
 *
 * WP-160 (ADR-316):
 * - The timer waits in pieces of at most `CONTINUE_CHUNK_MS` and checks the wall clock after each – a
 *   long `setTimeout` does not follow the wall clock while the computer sleeps (every session).
 * - The run of a plan (`Entry.scheduledRun`) plans "continue" by itself when it runs into the limit
 *   (`autoContinueOnLimit`): at most `AUTO_CONTINUE_MAX` times per run, never with a reset more than
 *   `AUTO_CONTINUE_MAX_WAIT_MS` away, never after an own prompt of the user (`autoContinueEnded`). When due
 *   it is sent only while the session still stands in the limit (`rateLimitedUntil` set – a later
 *   allowed event, e.g. because the CLI continued itself, clears it), idle or asleep, with nothing queued
 *   and no open decision (`autoContinueAllowed`). After a restart such a plan is an ordinary one.
 *
 * WP-161 (§2 D): every wait for the limit moves the deadline of a scheduled run (`scheduledRun.deadlineAt`)
 * by its length – planned (`planContinue`, a replaced plan counts from its own time) and a "continue"
 * that came late (the computer slept).
 */
import type { ScheduledRun } from '@shared/schedules';
import { openDecisionCount, type StatusFacts } from '@shared/status';
import { isExternal, type EngineCore, type EntryState } from './entryState';
import { deliverPrompt, startRuntime } from './runtime';

/** The prompt of a scheduled continue (what a user would type after the limit). */
export const CONTINUE_PROMPT = 'continue';

/** WP-160: longest single wait of a "continue" timer before it checks the wall clock again. */
export const CONTINUE_CHUNK_MS = 60_000;

/** WP-160 (§4.7): automatic continues of one scheduled run at most. */
export const AUTO_CONTINUE_MAX = 3;

/** WP-160 (§4.7): no automatic continue when the reset is further away than this. */
export const AUTO_CONTINUE_MAX_WAIT_MS = 24 * 3_600_000;

/**
 * Plans `continue` at `rateLimitedUntil` (if still in the future) or now; replaces an older plan.
 * Returns the planned time (ISO). `auto` (WP-160): planned by Parallax for a scheduled run – checked
 * again when due (`autoContinueAllowed`).
 */
export function planContinue(core: EngineCore, s: EntryState, auto = false): string {
  const now = core.now();
  const until = s.facts.rateLimitedUntil;
  const at = until !== null && Date.parse(until) > now.getTime() ? until : now.toISOString();
  // WP-161: the wait moves the run's deadline (a replaced future plan was counted up to its time).
  const previous = s.entry.continueAt === null ? Number.NaN : Date.parse(s.entry.continueAt);
  const from = previous > now.getTime() ? previous : now.getTime();
  shiftDeadline(s, Date.parse(at) - from);
  s.patch((e) => (e.continueAt === at ? e : { ...e, continueAt: at }));
  s.autoContinue = auto;
  s.reduce({ type: 'wakeup', at });
  armContinue(core, s, at);
  core.log.info({ entryId: s.id, continueAt: at, auto }, 'continue after the rate limit scheduled');
  return at;
}

/** Drops a plan (timer, `Entry.continueAt`, `wakeupAt`); no-op without one. */
export function cancelContinue(s: EntryState): void {
  s.continueTimer?.cancel();
  s.continueTimer = null;
  s.autoContinue = false;
  if (s.entry.continueAt !== null) s.patch((e) => ({ ...e, continueAt: null }));
  if (s.facts.wakeupAt !== null) s.reduce({ type: 'wakeup', at: null });
}

/** Server start (ADR-112): future → timer, ≤ grace overdue → at once, older → dropped. */
export function restoreContinue(core: EngineCore, s: EntryState): void {
  const at = s.entry.continueAt;
  if (at === null) return;
  const due = Date.parse(at);
  const now = core.now().getTime();
  if (s.entry.archived || s.entry.external !== null || Number.isNaN(due)) {
    cancelContinue(s);
    return;
  }
  if (due > now) {
    s.reduce({ type: 'wakeup', at });
    armContinue(core, s, at);
    return;
  }
  if (now - due <= core.options.continueGraceMs) {
    core.log.info({ entryId: s.id, continueAt: at }, 'overdue continue sent after the restart');
    armContinue(core, s, at);
    return;
  }
  core.log.info({ entryId: s.id, continueAt: at }, 'continue dropped – overdue beyond the grace period');
  cancelContinue(s);
}

/**
 * WP-160 (§4.7): after every change of the facts – a scheduled run that just ran into the limit
 * (`rateLimitedUntil` set or moved) gets an automatic "continue" when the rules allow it. A plan the
 * user chose himself (`session.continueAfterLimit`) stays as it is.
 */
export function autoContinueOnLimit(
  core: EngineCore,
  s: EntryState,
  prev: StatusFacts,
  next: StatusFacts,
): void {
  const refusal = autoContinueRefusal(
    s.entry.scheduledRun,
    prev.rateLimitedUntil,
    next.rateLimitedUntil,
    core.now(),
  );
  if (refusal === 'not_scheduled' || refusal === 'no_new_limit') return;
  if (s.removed || s.entry.archived || isExternal(s)) return;
  // A plan the user chose himself stays.
  if (s.entry.continueAt !== null && !s.autoContinue) return;
  if (refusal !== null) {
    core.log.info({ entryId: s.id, resetsAt: next.rateLimitedUntil, refusal }, 'no automatic continue');
    return;
  }
  planContinue(core, s, true);
}

/**
 * WP-160 (§4.7): why a scheduled run gets no automatic continue for this change of
 * `rateLimitedUntil`; null = plan one. `not_scheduled` (no run of a plan), `no_new_limit` (no limit or
 * the same one), `ended` (an own prompt of the user), `max` (`AUTO_CONTINUE_MAX` reached), `too_far`
 * (the reset is not in the future or more than `AUTO_CONTINUE_MAX_WAIT_MS` away).
 */
export function autoContinueRefusal(
  run: ScheduledRun | null,
  prevUntil: string | null,
  nextUntil: string | null,
  now: Date,
): 'not_scheduled' | 'no_new_limit' | 'ended' | 'max' | 'too_far' | null {
  if (run === null) return 'not_scheduled';
  if (nextUntil === null || nextUntil === prevUntil) return 'no_new_limit';
  if (run.autoContinueEnded) return 'ended';
  if (run.autoContinues >= AUTO_CONTINUE_MAX) return 'max';
  const wait = Date.parse(nextUntil) - now.getTime();
  if (!(wait > 0) || wait > AUTO_CONTINUE_MAX_WAIT_MS) return 'too_far';
  return null;
}

/**
 * WP-160 (§4.7): may an automatic "continue" go out now? Only while the session still stands in the
 * limit, is idle or asleep and nothing else waits (queued prompts – the CLI's and Parallax's own –,
 * open decisions).
 */
export function autoContinueAllowed(facts: StatusFacts, queued: number): boolean {
  return (
    facts.rateLimitedUntil !== null &&
    (facts.runState === 'idle' || facts.runState === 'sleeping') &&
    facts.queuedPrompts === 0 &&
    queued === 0 &&
    openDecisionCount(facts) === 0
  );
}

/** WP-161 (§2 D): moves the deadline of a scheduled run that has one by `ms` (nothing for 0). */
export function shiftDeadline(s: EntryState, ms: number): void {
  const deadline = s.entry.scheduledRun?.deadlineAt ?? null;
  if (deadline === null || !Number.isFinite(ms) || ms === 0) return;
  const deadlineAt = new Date(Date.parse(deadline) + ms).toISOString();
  s.patch((e) => (e.scheduledRun === null ? e : { ...e, scheduledRun: { ...e.scheduledRun, deadlineAt } }));
}

function armContinue(core: EngineCore, s: EntryState, at: string): void {
  s.continueTimer?.cancel();
  s.continueTimer = null;
  if (core.shuttingDown()) return;
  // WP-160: in pieces – each one checks the wall clock again (fireContinue re-arms while not due).
  const delay = Math.min(Math.max(0, Date.parse(at) - core.now().getTime()), CONTINUE_CHUNK_MS);
  s.continueTimer = core.timers.setTimeout(() => {
    s.continueTimer = null;
    void fireContinue(core, s, at);
  }, delay);
}

async function fireContinue(core: EngineCore, s: EntryState, at: string): Promise<void> {
  // Cancelled or replaced meanwhile (every change of the plan goes through Entry.continueAt).
  if (core.shuttingDown() || s.entry.continueAt !== at) return;
  if (Date.parse(at) > core.now().getTime()) {
    armContinue(core, s, at);
    return;
  }
  const auto = s.autoContinue;
  cancelContinue(s);
  // WP-161: a "continue" that came late (the computer slept) waited that much longer.
  shiftDeadline(s, core.now().getTime() - Date.parse(at));
  if (s.entry.archived || s.facts.runState === 'external') return;
  if (auto && !autoContinueAllowed(s.facts, s.queue.count())) {
    core.log.info(
      { entryId: s.id },
      'automatic continue dropped – the session no longer waits for the limit',
    );
    return;
  }
  const since = core.stopEpoch();
  s.cancelRetry();
  try {
    const sent = await s.lifecycle.run(async () => {
      // Archived or handed off while waiting for the lock: nothing to continue here.
      if (s.entry.archived || s.facts.runState === 'external') return false;
      if (auto) {
        // Checked again inside the lock (a prompt may have been queued meanwhile).
        const run = s.entry.scheduledRun;
        if (run === null || run.autoContinueEnded || !autoContinueAllowed(s.facts, s.queue.count()))
          return false;
        s.patch((e) => ({ ...e, scheduledRun: { ...run, autoContinues: run.autoContinues + 1 } }));
      }
      if (s.runtime === null) await startRuntime(s, core, { byClientId: null, since });
      deliverPrompt(s, core, CONTINUE_PROMPT, 'next', since);
      return true;
    });
    if (sent) core.log.info({ entryId: s.id, auto }, 'scheduled continue sent');
  } catch (error) {
    // A start failure shows as status `error` in the summary (failStart); nothing is retried.
    core.log.warn({ err: error, entryId: s.id }, 'scheduled continue failed');
  }
}
