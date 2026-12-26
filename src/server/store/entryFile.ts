import { randomBytes } from 'node:crypto';
import path from 'node:path';
import type { Logger } from 'pino';
import type { z } from 'zod';
import type { EntryId } from '@shared/common';
import { makeError } from '@shared/errors';
import { DEFAULT_RETRY_DELAYS_MS, nodeFsOps, withFsRetry, writeFileAtomic, type FsOps } from '../lib/fs';
import { logger as rootLogger } from '../lib/logger';
import { fsErrorCode } from '../lib/paths';
import { READ_RETRY_MS, fileTimestamp, type StoreWarningSink } from './jsonStore';

/**
 * WP-167: one small file per entry, `entries/<entryId>/<name>` – the common part of the draft, review,
 * "send later" and "questions in text" stores (drafts.ts, review.ts, laterPrompts.ts, textQuestions.ts).
 *
 * - Writes are debounced per entry (default 500 ms) and atomic (`writeFileAtomic`, no `.bak` – an old
 *   value must never come back); saving the empty value deletes the file, `remove(id)` deletes it at once.
 * - A corrupt file goes to quarantine (`<name>.corrupt-<time>-<rand>`, host warning
 *   STORE_CORRUPT_QUARANTINED) and counts as empty.
 * - A file of a newer schema version is left untouched (R1-06): empty, nothing written or deleted for that
 *   entry, host warning STORE_VERSION_TOO_NEW – the server still starts.
 * - Unreadable is not empty: `load()` rejects while the file cannot be read (anything but ENOENT), and
 *   nothing is written before it was read.
 */

/** Max delay between `save()` and the write. */
export const ENTRY_FILE_DEBOUNCE_MS = 500;

/** Options every store per entry takes. */
export interface EntryFileOptions {
  home: string;
  warnings?: StoreWarningSink;
  debounceMs?: number;
  /** WP-167: a value waits this long for an unreadable file before the next try (default READ_RETRY_MS). */
  readRetryMs?: number;
  fs?: FsOps;
  retryDelaysMs?: readonly number[];
  now?: () => Date;
  logger?: Logger;
}

/** What one store keeps: `F` = content of the file, `V` = value in memory. */
export interface EntryFileSpec<F extends { schemaVersion: number }, V> {
  /** File name, also in the host warnings. */
  file: string;
  /** Path of the entry's file (validates the id). */
  path(home: string, entryId: EntryId): string;
  /** `module` of the logger. */
  module: string;
  /** Subject of the log messages, e.g. `draft`. */
  label: string;
  schemaVersion: number;
  schema: z.ZodType<F>;
  /** Value without a file (also for a corrupt or newer one). */
  empty: V;
  fromFile(file: F): V;
  /** null = the value is empty: delete the file. */
  toFile(value: V): F | null;
}

export interface EntryFileStore<V> {
  /** A copy of the value (never shared with the store). */
  load(entryId: EntryId): Promise<V>;
  /** `make` checks and copies the value; it does not run after `close()`. */
  save(entryId: EntryId, make: () => V): void;
  remove(entryId: EntryId): Promise<void>;
  flush(): Promise<void>;
  /** Writes pending values, then ignores further saves. */
  close(): Promise<void>;
}

/** A value that may be null itself, wrapped – undefined then only means "none". */
interface Box<V> {
  readonly value: V;
}

interface Slot<V> {
  /** Last value of the entry in memory (saved or read); undefined = not known yet. */
  known: Box<V> | undefined;
  /** Value still to write (empty = delete); undefined = nothing pending. */
  pending: Box<V> | undefined;
  timer: NodeJS.Timeout | null;
  writing: Promise<void> | null;
  reading: Promise<V> | null;
  /** The file was read once (a newer one blocks the slot). */
  read: boolean;
  /** The file has a newer schema version: never written or deleted. */
  blocked: boolean;
  /** The last write failed (one host warning until a write succeeds). */
  failed: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function createEntryFileStore<F extends { schemaVersion: number }, V>(
  spec: EntryFileSpec<F, V>,
  options: EntryFileOptions,
): EntryFileStore<V> {
  const fs = options.fs ?? nodeFsOps;
  const retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const debounceMs = options.debounceMs ?? ENTRY_FILE_DEBOUNCE_MS;
  const now = options.now ?? (() => new Date());
  const log = (options.logger ?? rootLogger).child({ module: spec.module });
  const slots = new Map<EntryId, Slot<V>>();
  const readRetryMs = options.readRetryMs ?? READ_RETRY_MS;
  let closed = false;

  const slotFor = (entryId: EntryId): Slot<V> => {
    let slot = slots.get(entryId);
    if (slot === undefined) {
      slot = {
        known: undefined,
        pending: undefined,
        timer: null,
        writing: null,
        reading: null,
        read: false,
        blocked: false,
        failed: false,
      };
      slots.set(entryId, slot);
    }
    return slot;
  };

  const quarantine = async (file: string, reason: string, params: Record<string, string> = {}) => {
    const target = `${file}.corrupt-${fileTimestamp(now())}-${randomBytes(3).toString('hex')}`;
    options.warnings?.add(
      makeError('STORE_CORRUPT_QUARANTINED', {
        file: spec.file,
        quarantine: path.basename(target),
        reason,
        ...params,
      }),
    );
    log.warn({ quarantine: path.basename(target), reason }, `${spec.label} file quarantined`);
    try {
      await withFsRetry(() => fs.rename(file, target), retryDelays);
    } catch (error) {
      log.error({ err: error }, `${spec.label} quarantine rename failed`);
    }
  };

  /**
   * Reads and checks the file; a missing, corrupt or newer one ends as the empty value. WP-167: any other
   * read error rejects (the content is unknown, not empty) and the next access reads again.
   */
  const readFile = async (entryId: EntryId, slot: Slot<V>): Promise<V> => {
    const file = spec.path(options.home, entryId);
    let text: string;
    try {
      text = await withFsRetry(() => fs.readFile(file), retryDelays);
    } catch (error) {
      if (fsErrorCode(error) === 'ENOENT') {
        slot.read = true;
        return spec.empty;
      }
      log.warn({ err: error, entryId }, `${spec.label} file unreadable`);
      throw error;
    }
    slot.read = true;
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      await quarantine(file, 'json');
      return spec.empty;
    }
    if (!isRecord(raw) || typeof raw.schemaVersion !== 'number' || !Number.isInteger(raw.schemaVersion)) {
      await quarantine(file, 'schema_version');
      return spec.empty;
    }
    if (raw.schemaVersion > spec.schemaVersion) {
      // R1-06: written by a newer Parallax – left as it is, nothing is written for this entry.
      slot.blocked = true;
      slot.pending = undefined;
      log.error(
        { entryId, version: raw.schemaVersion, supported: spec.schemaVersion },
        `${spec.label} file was written by a newer Parallax – left unchanged`,
      );
      options.warnings?.add(
        makeError('STORE_VERSION_TOO_NEW', {
          file: spec.file,
          version: raw.schemaVersion,
          supported: spec.schemaVersion,
        }),
      );
      return spec.empty;
    }
    const parsed = spec.schema.safeParse(raw);
    if (!parsed.success) {
      await quarantine(file, 'schema', {
        path: parsed.error.issues[0]?.path.map(String).join('.') ?? '',
      });
      return spec.empty;
    }
    return spec.fromFile(parsed.data);
  };

  const readOnce = (entryId: EntryId, slot: Slot<V>): Promise<V> => {
    slot.reading ??= readFile(entryId, slot).finally(() => {
      slot.reading = null;
    });
    return slot.reading;
  };

  const persist = async (entryId: EntryId, value: V): Promise<void> => {
    const file = spec.path(options.home, entryId);
    const data = spec.toFile(value);
    if (data === null) {
      try {
        await withFsRetry(() => fs.unlink(file), retryDelays);
      } catch (error) {
        if (fsErrorCode(error) !== 'ENOENT') throw error;
      }
      return;
    }
    await writeFileAtomic(file, `${JSON.stringify(data, null, 2)}\n`, { fs, retryDelaysMs: retryDelays });
  };

  /** One host warning per failure series. */
  const reportFailure = (slot: Slot<V>, error: unknown): void => {
    if (!slot.failed) {
      options.warnings?.add(
        makeError('STORE_WRITE_FAILED', { file: spec.file, reason: fsErrorCode(error) ?? 'unknown' }),
      );
    }
    slot.failed = true;
  };

  /** One writer per entry: writes the newest pending value until nothing is left (never rejects). */
  const drain = async (entryId: EntryId, slot: Slot<V>): Promise<void> => {
    // Never write before the file was read: it may be newer (R1-06).
    if (!slot.read) {
      try {
        await readOnce(entryId, slot);
      } catch (error) {
        // WP-167: unreadable is not empty – the value stays pending until the file could be read.
        reportFailure(slot, error);
        if (!closed) schedule(entryId, slot, readRetryMs);
        return;
      }
    }
    while (slot.pending !== undefined && !slot.blocked) {
      const next = slot.pending;
      slot.pending = undefined;
      try {
        await persist(entryId, next.value);
        slot.failed = false;
      } catch (error) {
        // Kept for the next save/flush; no retry loop.
        slot.pending ??= next;
        log.error({ err: error, entryId }, `${spec.label} write failed`);
        reportFailure(slot, error);
        return;
      }
    }
  };

  const startWrite = (entryId: EntryId, slot: Slot<V>): Promise<void> => {
    if (slot.writing === null) {
      const run = drain(entryId, slot);
      slot.writing = run;
      void run.finally(() => {
        if (slot.writing === run) slot.writing = null;
      });
    }
    return slot.writing;
  };

  const clearTimer = (slot: Slot<V>): void => {
    if (slot.timer === null) return;
    clearTimeout(slot.timer);
    slot.timer = null;
  };

  const schedule = (entryId: EntryId, slot: Slot<V>, delayMs = debounceMs): void => {
    if (slot.timer !== null) return;
    slot.timer = setTimeout(() => {
      slot.timer = null;
      // A write in progress picks the pending value up when it is done.
      void startWrite(entryId, slot);
    }, delayMs);
    slot.timer.unref();
  };

  const flush = async (): Promise<void> => {
    const writes: Promise<void>[] = [];
    for (const [entryId, slot] of slots) {
      clearTimer(slot);
      if (slot.pending !== undefined) writes.push(startWrite(entryId, slot));
      else if (slot.writing !== null) writes.push(slot.writing);
    }
    await Promise.all(writes);
  };

  return {
    async load(entryId) {
      const slot = slotFor(entryId);
      if (slot.known === undefined) {
        const read = await readOnce(entryId, slot);
        // A save during the read came first (it wins, also an empty one).
        slot.known ??= { value: read };
      }
      return structuredClone(slot.known.value);
    },

    save(entryId, make) {
      if (closed) {
        log.warn({ entryId }, `${spec.label} saved after close – ignored`);
        return;
      }
      const box: Box<V> = { value: make() };
      const slot = slotFor(entryId);
      slot.known = box;
      if (slot.blocked) return;
      slot.pending = box;
      schedule(entryId, slot);
    },

    async remove(entryId) {
      const slot = slotFor(entryId);
      clearTimer(slot);
      slot.pending = undefined;
      slot.known = { value: spec.empty };
      // A write in progress could bring the file back after the delete.
      if (slot.writing !== null) await slot.writing;
      // An unreadable file is deleted, too: its session is gone.
      if (!slot.read) await readOnce(entryId, slot).catch(() => undefined);
      if (slot.blocked) return;
      await persist(entryId, spec.empty);
    },

    flush,

    async close() {
      await flush();
      closed = true;
      for (const slot of slots.values()) clearTimer(slot);
    },
  };
}
