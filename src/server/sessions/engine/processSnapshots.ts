/**
 * WP22-06 heartbeat: snapshots of the session process trees for the next start (split from manager.ts in
 * WP-167).
 */
import path from 'node:path';
import { descendantsOf } from '../../lib/process';
import type { EntryState, ProcDeps } from '../entryState';
import type { TimerHandle } from '../lib/timers';
import { ORPHAN_START_TOLERANCE_MS } from '../recovery';
import type { EngineContext } from './context';

export interface ProcessSnapshots {
  /** A claude.exe was spawned. */
  readonly spawned: () => void;
  /** A claude.exe of a session still runs. */
  readonly anyRunning: () => boolean;
  readonly cancel: () => void;
}

export function createProcessSnapshots(ctx: EngineContext, proc: ProcDeps): ProcessSnapshots {
  const { deps, log, now, options, run, states, stores, timers } = ctx;
  let snapshotTimer: TimerHandle | null = null;
  let snapshotBusy = false;
  const snapshotsStopped = (): boolean => run.shuttingDown || run.storesFlushed;

  /** Entries with a live claude.exe (PID known). */
  const runningProcesses = (): { s: EntryState; pid: number }[] =>
    [...states.values()].flatMap((s) => {
      const pid = s.runtime?.alive === true ? s.runtime.pid : null;
      return pid === null ? [] : [{ s, pid }];
    });

  /**
   * WP22-06 heartbeat: ONE process listing for all running sessions; per claude.exe its current
   * descendants with exact start times + `aliveAt` into processes.json (debounced write). After a
   * hard abort the next start ends exactly these processes (recovery.ts). An inconclusive listing
   * keeps the previous snapshot.
   */
  const takeProcessSnapshot = async (): Promise<void> => {
    const running = runningProcesses();
    if (snapshotBusy || run.shuttingDown || running.length === 0) return;
    snapshotBusy = true;
    try {
      const result = await proc.listProcesses();
      if (result.kind === 'unknown') {
        log.debug(
          { reason: result.reason, detail: result.detail },
          'process snapshot inconclusive – kept the last one',
        );
        return;
      }
      // The shutdown may have begun during the listing.
      if (snapshotsStopped()) return;
      const byPid = new Map(result.processes.map((p) => [p.pid, p]));
      const aliveAt = now().toISOString();
      for (const { s, pid } of running) {
        const root = byPid.get(pid);
        const runtime = s.runtime;
        if (runtime?.pid !== pid || root === undefined || runtime.spawnedAt === null) continue;
        // Only the process this runtime spawned (image + start time, like the orphan check): a
        // fake PID of the FakeBackend or a PID reused since must never lend its tree to a record.
        // WP-107 (like recovery.ts since WP-103b): on Linux only PID and start time count – `comm` is
        // no identity there (node renames its main thread, the name is cut at 15 characters).
        const image = path.win32.basename(runtime.launch.executablePath).toLowerCase();
        const sameStart =
          Math.abs(root.startedAt.getTime() - runtime.spawnedAt.getTime()) <= ORPHAN_START_TOLERANCE_MS;
        const sameImage = deps.host.platform !== 'win32' || root.name.toLowerCase() === image;
        if (!sameImage || !sameStart) continue;
        const children = descendantsOf(result.processes, root).map((p) => ({
          pid: p.pid,
          image: p.name,
          startedAt: p.startedAt.toISOString(),
        }));
        stores.processes.heartbeat(s.id, pid, { aliveAt, children });
      }
    } catch (error) {
      log.warn({ err: error }, 'process snapshot failed');
    } finally {
      snapshotBusy = false;
    }
  };

  const scheduleProcessSnapshot = (delayMs: number): void => {
    if (options.processSnapshotMs <= 0 || run.shuttingDown || snapshotTimer !== null) return;
    snapshotTimer = timers.setTimeout(() => {
      snapshotTimer = null;
      void takeProcessSnapshot().finally(() => {
        if (runningProcesses().length > 0) scheduleProcessSnapshot(options.processSnapshotMs);
      });
    }, delayMs);
  };

  return {
    spawned() {
      scheduleProcessSnapshot(options.processSnapshotFirstMs);
    },
    anyRunning: () => runningProcesses().length > 0,
    cancel() {
      snapshotTimer?.cancel();
      snapshotTimer = null;
    },
  };
}
