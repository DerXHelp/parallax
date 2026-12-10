/**
 * `PARALLAX_HOME/schedules.json` (WP-160 §5.2, ADR-315/316): the plans and their recent history, over
 * `JsonStore` (atomic with `.bak`, quarantine of a corrupt file with a host warning, a NEWER schemaVersion
 * aborts the start like every home store). The history of a plan is cut to `LIMITS.scheduleRunsMax`
 * (oldest first, the newest last). Writes are debounced; the planner writes at once (`flush`) for the
 * write-ahead `queued`, the emergency stop and the shutdown.
 *
 * `createMemoryScheduleStore()` is the test double (same validation, counts writes).
 */
import path from 'node:path';
import type { Logger } from 'pino';
import { LIMITS } from '@shared/common';
import { SCHEDULES_FILE, schedulesFileSchema, type ScheduleRun, type SchedulesFile } from '@shared/schedules';
import { JsonStore, type StoreFs, type StoreWarningSink } from '../store/jsonStore';

export const SCHEDULES_SCHEMA_VERSION = 1;

export interface ScheduleStore {
  /** The current content (never mutate it – `update` replaces it). */
  get(): SchedulesFile;
  /** Validates and replaces the content (debounced write); every history is cut first. */
  update(change: (file: SchedulesFile) => SchedulesFile): SchedulesFile;
  /** Writes pending changes now and waits for the write. */
  flush(): Promise<void>;
}

/** The empty file. */
export function emptySchedulesFile(): SchedulesFile {
  return { schemaVersion: SCHEDULES_SCHEMA_VERSION, schedules: [], runs: {} };
}

/** The history of every plan cut to `LIMITS.scheduleRunsMax` (the newest stay). */
export function trimRuns(file: SchedulesFile): SchedulesFile {
  let trimmed: Record<string, ScheduleRun[]> | null = null;
  for (const [id, runs] of Object.entries(file.runs)) {
    if (runs.length <= LIMITS.scheduleRunsMax) continue;
    trimmed ??= { ...file.runs };
    trimmed[id] = runs.slice(-LIMITS.scheduleRunsMax);
  }
  return trimmed === null ? file : { ...file, runs: trimmed };
}

export interface OpenScheduleStoreOptions {
  home: string;
  warnings?: StoreWarningSink;
  debounceMs?: number;
  fs?: StoreFs;
  logger?: Logger;
}

/**
 * Loads `schedules.json` (JsonStore rules). Rejects with `StoreVersionTooNewError` when a newer Parallax
 * wrote it – the composition maps it to exit code 3 like every other store.
 */
export async function openScheduleStore(
  options: OpenScheduleStoreOptions,
): Promise<ScheduleStore & { close(): Promise<void> }> {
  const store = new JsonStore<SchedulesFile>({
    file: path.join(options.home, SCHEDULES_FILE),
    schema: schedulesFileSchema,
    version: SCHEDULES_SCHEMA_VERSION,
    defaults: emptySchedulesFile,
    debounceMs: options.debounceMs,
    warnings: options.warnings,
    fs: options.fs,
    logger: options.logger,
  });
  await store.load();
  return {
    get: () => store.get(),
    update: (change) => {
      const current = store.get();
      const next = change(current);
      return next === current ? current : store.set(trimRuns(next));
    },
    flush: () => store.flush(),
    close: () => store.close(),
  };
}

export interface MemoryScheduleStore extends ScheduleStore {
  /** `update` calls that changed something. */
  readonly writes: number;
  /** `flush` calls. */
  readonly flushes: number;
}

/** In-memory double with the file's validation. */
export function createMemoryScheduleStore(seed: Partial<SchedulesFile> = {}): MemoryScheduleStore {
  let file = trimRuns(schedulesFileSchema.parse({ ...emptySchedulesFile(), ...seed }));
  let writes = 0;
  let flushes = 0;
  return {
    get: () => file,
    update(change) {
      const next = change(file);
      if (next === file) return file;
      file = schedulesFileSchema.parse(trimRuns(next));
      writes += 1;
      return file;
    },
    flush() {
      flushes += 1;
      return Promise.resolve();
    },
    get writes() {
      return writes;
    },
    get flushes() {
      return flushes;
    },
  };
}
