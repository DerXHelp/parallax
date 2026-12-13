/**
 * The emergency stop (WP-123, docs/wp/WP-76.md §B.15.3): ends all Claude work of this computer – with
 * "unpair and stop" and always on misuse of the coupling.
 *
 * Synchronously, before anything is awaited: the stop epoch (`EngineCore.stopEpoch`, raised by the
 * manager) – nothing that arrived before starts or sends anything after it –, then per session what could
 * start later (the prompt held by a worktree setup, "continue after the limit", the auto-retry), its open
 * decisions, and its process, marked as ending. Then the process trees are killed, all at once. Never
 * close(): the CLI would first work off what is queued.
 *
 * Claude in embedded terminals and running setup/teardown commands end with it (`TerminalService.stopWork`).
 * What stays: the sessions (they can be continued), ordinary shells, and consoles the user opened outside.
 * Commands that arrive during the stop wait for the end of the process and then start normally.
 *
 * WP-161: the emergency stop also holds the messages scheduled for later (`held: 'stop'`, laterPrompts.ts).
 * `stopEntryWork` is the same for ONE session (a scheduled run past its maximum run time, §2 D): inside the
 * session's lifecycle lock, after a last check; never the terminals, never the stop epoch.
 */
import { makeError } from '@shared/errors';
import { cancelContinue } from './continuePlan';
import type { EngineCore, EntryState } from './entryState';
import { holdLaterPrompts } from './laterPrompts';

/** A prompt that never started and is not sent again (system row of the session). */
export function reportUndelivered(core: EngineCore, s: EntryState, text: string): void {
  s.addSystemError(
    makeError(
      'PROMPT_NOT_DELIVERED',
      { messageUuid: core.ids.newUuid(), preview: text.slice(0, 100) },
      'all work was stopped before the prompt was started; it is not resent automatically',
    ),
  );
}

/** The part that must not wait; returns the runtime to kill. */
function dropWork(core: EngineCore, s: EntryState): void {
  s.cancelRetry();
  cancelContinue(s);
  // WP-151: also gone from `Entry.pendingStart` (it never comes back after a restart).
  const held = s.takeHeldStart();
  if (held !== null) reportUndelivered(core, s, held.text);
  const runtime = s.runtime;
  if (runtime === null) return;
  s.phase = 'closing';
  // Not answered: a CLI that waits for an answer does nothing until its tree is gone.
  s.broker.cancel('all', 'process_exit', 'none');
}

/**
 * Ends the work of `states` (the manager raised the stop epoch before). Resolves once every process
 * ended (each bounded by `AgentSession.kill`); never rejects. A failure in one session never spares
 * another one.
 */
export function stopAllWork(core: EngineCore, states: readonly EntryState[]): Promise<void> {
  const guard = (s: EntryState | null, what: string, step: () => void): void => {
    try {
      step();
    } catch (error) {
      core.reportError(error, `emergency stop: ${what}${s === null ? '' : ` (${s.id})`}`);
    }
  };
  // First of all: from here on no exit counts as a crash, nothing is sent to any of them.
  const runtimes = states.flatMap((s) => (s.runtime === null ? [] : [{ s, runtime: s.runtime }]));
  for (const { runtime } of runtimes) {
    runtime.stopped = true;
    runtime.closing = true;
  }
  for (const s of states) {
    guard(s, 'waiting work', () => {
      dropWork(core, s);
      // WP-161: messages scheduled for later wait for the user ("Send now" or "Discard").
      holdLaterPrompts(core, s);
    });
  }
  const ends: Promise<void>[] = [];
  for (const { s, runtime } of runtimes) {
    guard(s, 'process', () => {
      core.log.warn({ entryId: s.id, pid: runtime.pid }, 'emergency stop: ending the claude process tree');
      const end = runtime.agent
        .kill()
        .catch((error: unknown) => {
          core.log.error({ err: error, entryId: s.id, pid: runtime.pid }, 'emergency stop: kill failed');
        })
        .then(() => runtime.exited);
      ends.push(end);
      // Commands that arrive now start normally – after the old process is gone (one writer).
      void s.lifecycle.run(() => end);
    });
  }
  guard(null, 'terminals', () => core.terminal?.stopWork?.());
  return Promise.all(ends).then(() => undefined);
}

/**
 * WP-161 (§2 D): ends the work of ONE session like the emergency stop – the held start prompt, "continue"
 * (also `wakeupAt`), the auto-retry, its open decisions and its process (marked as ending, its tree killed,
 * never close(); queued prompts end as undelivered with the process). Inside the session's lifecycle lock:
 * `prepare` decides there (null = nothing happens) and may mark the entry before anything stops. Resolves
 * with its value once the process ended (bounded by `AgentSession.kill`).
 */
export async function stopEntryWork<T>(
  core: EngineCore,
  s: EntryState,
  prepare: () => T | null,
): Promise<T | null> {
  return s.lifecycle.run(async () => {
    if (s.removed) return null;
    const value = prepare();
    if (value === null) return null;
    const runtime = s.runtime;
    if (runtime !== null) {
      runtime.stopped = true;
      runtime.closing = true;
    }
    dropWork(core, s);
    if (runtime === null) return value;
    core.log.warn(
      { entryId: s.id, pid: runtime.pid },
      'stopping the work of one session: ending its claude process tree',
    );
    await runtime.agent.kill().catch((error: unknown) => {
      core.log.error({ err: error, entryId: s.id, pid: runtime.pid }, 'stopping one session: kill failed');
    });
    await runtime.exited;
    return value;
  });
}
