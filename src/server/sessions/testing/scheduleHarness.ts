/**
 * WP-160 test harness: the engine harness (FakeBackend, memory stores, virtual clock) plus the planner of
 * scheduled sessions wired like compose.ts – memory `schedules.json`, `createScheduler` late bound to the
 * manager, the `schedule.*` handler, `HostState.schedules` and the emergency-stop hook. The planner's
 * wall clock is the engine clock plus an offset: `jump()` moves only the wall clock (sleep, clock set
 * back), `advance()` moves timers and both clocks together in steps of at most one tick, settling after
 * each. Only tests import this.
 */
import { SAMPLE_TIME } from '@shared/samples';
import { createScheduleCommands } from '../../schedules/handlers';
import { createScheduler, SCHEDULE_TICK_MS, type Scheduler } from '../../schedules/scheduler';
import { createMemoryScheduleStore, type MemoryScheduleStore } from '../../schedules/store';
import type { SchedulesFile } from '@shared/schedules';
import { createManualTimers, type ManualTimers } from '../lib/timers';
import { createEngineHarness, type EngineHarness, type EngineHarnessOptions } from './harness';

export interface ScheduleHarnessOptions extends EngineHarnessOptions {
  /** `schedules.json` at the start (ignored with `scheduleStore`). */
  schedules?: Partial<SchedulesFile>;
  /** Reuse a store (restart). */
  scheduleStore?: MemoryScheduleStore;
  /** The planner's zone (default UTC). */
  timeZone?: string;
  /** Offset of the planner's wall clock against the engine clock (ms). */
  offsetMs?: number;
  /** Call `scheduler.start()` (default true). */
  startScheduler?: boolean;
}

export interface ScheduleHarness {
  readonly h: EngineHarness;
  readonly scheduler: Scheduler;
  readonly store: MemoryScheduleStore;
  readonly timers: ManualTimers;
  /** The planner's wall clock. */
  now(): Date;
  /** Moves only the planner's wall clock (no timer fires). */
  jump(ms: number): void;
  /** Timers and clocks forward by `ms` in steps of at most `step` (default one tick), settling each. */
  advance(ms: number, step?: number): Promise<void>;
  /** Engine at rest and the planner's queue idle. */
  settle(): Promise<void>;
  /** Planner and engine shut down, a new pair on the same stores and clock. */
  restart(options?: Partial<ScheduleHarnessOptions>): Promise<ScheduleHarness>;
  close(): Promise<void>;
}

export async function createScheduleHarness(options: ScheduleHarnessOptions = {}): Promise<ScheduleHarness> {
  const timers = options.timers ?? createManualTimers();
  const clockStart = Date.parse(options.clockStart ?? SAMPLE_TIME);
  const clock = { offset: options.offsetMs ?? 0 };
  const now = (): Date => new Date(clockStart + timers.elapsed() + clock.offset);
  const store = options.scheduleStore ?? createMemoryScheduleStore(options.schedules ?? {});
  const scheduler = createScheduler({
    store,
    now,
    timers,
    timeZone: options.timeZone ?? 'UTC',
    ...(options.logger === undefined ? {} : { logger: options.logger }),
  });
  const extraCommands = options.hostCommands ?? [];
  const h = await createEngineHarness({
    ...options,
    timers,
    hostCommands: [...extraCommands, createScheduleCommands(scheduler)],
    hostSchedules: () => scheduler.hostState(),
    onStopWork: () => scheduler.onStopWork(),
    start: false,
  });
  scheduler.attachEngine(h.manager);
  await h.manager.start();

  const settle = async (): Promise<void> => {
    for (let i = 0; i < 3; i += 1) {
      await h.settle();
      await scheduler.idle();
    }
    await h.settle();
  };

  if (options.startScheduler !== false) {
    await scheduler.start();
    await settle();
  }

  const harness: ScheduleHarness = {
    h,
    scheduler,
    store,
    timers,
    now,
    jump(ms) {
      clock.offset += ms;
    },
    async advance(ms, step = SCHEDULE_TICK_MS) {
      let left = ms;
      while (left > 0) {
        const piece = Math.min(step, left);
        timers.advance(piece);
        left -= piece;
        await settle();
      }
    },
    settle,
    async restart(next = {}) {
      await scheduler.shutdown();
      await h.close();
      return createScheduleHarness({
        ...options,
        ...next,
        timers,
        stores: h.stores,
        history: h.backend.history,
        scheduleStore: store,
        offsetMs: clock.offset + (next.offsetMs ?? 0),
        filesRoot: h.filesRoot,
        ownFilesRoot: true,
      });
    },
    async close() {
      await scheduler.shutdown();
      await h.close();
    },
  };
  return harness;
}
