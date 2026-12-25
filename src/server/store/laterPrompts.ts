import { randomBytes } from 'node:crypto';
import path from 'node:path';
import type { Logger } from 'pino';
import type { EntryId } from '@shared/common';
import { makeError } from '@shared/errors';
import { LATER_PROMPTS_SCHEMA_VERSION, laterPromptsFileSchema, type LaterPromptsFile } from '@shared/model';
import { DEFAULT_RETRY_DELAYS_MS, nodeFsOps, withFsRetry, writeFileAtomic, type FsOps } from '../lib/fs';
import { logger as rootLogger } from '../lib/logger';
import { fsErrorCode } from '../lib/paths';
import { entryDir } from './decisions';
import { READ_RETRY_MS, fileTimestamp, type StoreWarningSink } from './jsonStore';

/**
 * WP-161 (§3.2): the messages of an entry scheduled for later ("Send later"),
 * `entries/<entryId>/later-prompts.json` (`laterPromptsFileSchema`, `schemaVersion` 1) – built like the
 * draft and text question stores (store/drafts.ts, store/textQuestions.ts): writes are debounced per entry
 * (default 500 ms) and atomic (`writeFileAtomic`, no `.bak` – a sent message must never come back);
 * `save(id, null)` deletes the file, `remove(id)` deletes it at once. A corrupt file goes to quarantine
 * (`later-prompts.json.corrupt-<time>-<rand>`, host warning STORE_CORRUPT_QUARANTINED) and counts as "no
 * list". A file of a newer schema version is left untouched (R1-06): no list, nothing written or deleted
 * for that entry, host warning STORE_VERSION_TOO_NEW. Nothing is written before the file was read;
 * `load()` rejects while it is unreadable (WP-167).
 *
 * Before a message is handed to the CLI the engine removes it and waits for `flush()` (never sent twice,
 * `sessions/laterPrompts.ts`). The cache `Entry.laterPromptAt`/`laterPromptsHeld` decides whether the file
 * is read at start.
 *
 * Composition (WP-161i): `createLaterPromptStore({home, warnings})`, opened with the other stores, passed to
 * the engine as `stores.laterPrompts`; `close()` (flush, then ignore saves) with the store shutdown.
 */
export const LATER_PROMPTS_FILE = 'later-prompts.json';
/** Max delay between `save()` and the write. */
export const LATER_PROMPTS_DEBOUNCE_MS = 500;

/** `PARALLAX_HOME/entries/<entryId>/later-prompts.json` (the id is validated by `entryDir`). */
export function laterPromptsPath(home: string, entryId: EntryId): string {
  return path.join(entryDir(home, entryId), LATER_PROMPTS_FILE);
}

/** What the engine needs of the store (`EngineStores.laterPrompts`). */
export interface LaterPromptStore {
  /** null = no list (also for a missing, quarantined or newer file). */
  load(entryId: EntryId): Promise<LaterPromptsFile | null>;
  /** Debounced atomic write; null deletes the file. Throws on an invalid value (zod). */
  save(entryId: EntryId, file: LaterPromptsFile | null): void;
  /** Entry removed: delete the file now. */
  remove(entryId: EntryId): Promise<void>;
  flush(): Promise<void>;
}

export interface LaterPromptStoreOptions {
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

export interface FileLaterPromptStore extends LaterPromptStore {
  /** Writes pending lists, then ignores further saves. */
  close(): Promise<void>;
}

type Value = LaterPromptsFile | null;

interface Slot {
  /** Last value of the entry in memory (saved or read); undefined = not known yet. */
  known: Value | undefined;
  /** Value still to write (null = delete); undefined = nothing pending. */
  pending: Value | undefined;
  timer: NodeJS.Timeout | null;
  writing: Promise<void> | null;
  reading: Promise<Value> | null;
  /** The file was read once (a newer one blocks the slot). */
  read: boolean;
  /** The file has a newer schema version: never written or deleted. */
  blocked: boolean;
  /** The last write failed (one host warning until a write succeeds). */
  failed: boolean;
}

/** The value read from the file – unless a save during the read came first (it wins, also a null). */
function settle(slot: Slot, read: Value): Value {
  if (slot.known === undefined) slot.known = read;
  return slot.known;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function createLaterPromptStore(options: LaterPromptStoreOptions): FileLaterPromptStore {
  const fs = options.fs ?? nodeFsOps;
  const retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const debounceMs = options.debounceMs ?? LATER_PROMPTS_DEBOUNCE_MS;
  const now = options.now ?? (() => new Date());
  const log = (options.logger ?? rootLogger).child({ module: 'later-prompts' });
  const slots = new Map<EntryId, Slot>();
  const readRetryMs = options.readRetryMs ?? READ_RETRY_MS;
  let closed = false;

  const slotFor = (entryId: EntryId): Slot => {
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
        file: LATER_PROMPTS_FILE,
        quarantine: path.basename(target),
        reason,
        ...params,
      }),
    );
    log.warn({ quarantine: path.basename(target), reason }, 'later prompts file quarantined');
    try {
      await withFsRetry(() => fs.rename(file, target), retryDelays);
    } catch (error) {
      log.error({ err: error }, 'later prompts quarantine rename failed');
    }
  };

  /**
   * Reads and checks the file; a missing, corrupt or newer one ends as "no list". WP-167: any other read
   * error rejects (the content is unknown, not empty) and the next access reads again.
   */
  const readFile = async (entryId: EntryId, slot: Slot): Promise<Value> => {
    const file = laterPromptsPath(options.home, entryId);
    let text: string;
    try {
      text = await withFsRetry(() => fs.readFile(file), retryDelays);
    } catch (error) {
      if (fsErrorCode(error) === 'ENOENT') {
        slot.read = true;
        return null;
      }
      log.warn({ err: error, entryId }, 'later prompts file unreadable');
      throw error;
    }
    slot.read = true;
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      await quarantine(file, 'json');
      return null;
    }
    if (!isRecord(raw) || typeof raw.schemaVersion !== 'number' || !Number.isInteger(raw.schemaVersion)) {
      await quarantine(file, 'schema_version');
      return null;
    }
    if (raw.schemaVersion > LATER_PROMPTS_SCHEMA_VERSION) {
      // R1-06: written by a newer Parallax – left as it is, nothing is written for this entry.
      slot.blocked = true;
      slot.pending = undefined;
      log.error(
        { entryId, version: raw.schemaVersion, supported: LATER_PROMPTS_SCHEMA_VERSION },
        'later prompts file was written by a newer Parallax – left unchanged',
      );
      options.warnings?.add(
        makeError('STORE_VERSION_TOO_NEW', {
          file: LATER_PROMPTS_FILE,
          version: raw.schemaVersion,
          supported: LATER_PROMPTS_SCHEMA_VERSION,
        }),
      );
      return null;
    }
    const parsed = laterPromptsFileSchema.safeParse(raw);
    if (!parsed.success) {
      await quarantine(file, 'schema', {
        path: parsed.error.issues[0]?.path.map(String).join('.') ?? '',
      });
      return null;
    }
    return parsed.data;
  };

  const readOnce = (entryId: EntryId, slot: Slot): Promise<Value> => {
    slot.reading ??= readFile(entryId, slot).finally(() => {
      slot.reading = null;
    });
    return slot.reading;
  };

  const persist = async (entryId: EntryId, value: Value): Promise<void> => {
    const file = laterPromptsPath(options.home, entryId);
    if (value === null) {
      try {
        await withFsRetry(() => fs.unlink(file), retryDelays);
      } catch (error) {
        if (fsErrorCode(error) !== 'ENOENT') throw error;
      }
      return;
    }
    await writeFileAtomic(file, `${JSON.stringify(value, null, 2)}\n`, { fs, retryDelaysMs: retryDelays });
  };

  /** One host warning per failure series. */
  const reportFailure = (slot: Slot, error: unknown): void => {
    if (!slot.failed) {
      options.warnings?.add(
        makeError('STORE_WRITE_FAILED', {
          file: LATER_PROMPTS_FILE,
          reason: fsErrorCode(error) ?? 'unknown',
        }),
      );
    }
    slot.failed = true;
  };

  /** One writer per entry: writes the newest pending value until nothing is left (never rejects). */
  const drain = async (entryId: EntryId, slot: Slot): Promise<void> => {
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
        await persist(entryId, next);
        slot.failed = false;
      } catch (error) {
        // Kept for the next save/flush; no retry loop.
        slot.pending ??= next;
        log.error({ err: error, entryId }, 'later prompts write failed');
        reportFailure(slot, error);
        return;
      }
    }
  };

  const startWrite = (entryId: EntryId, slot: Slot): Promise<void> => {
    if (slot.writing === null) {
      const run = drain(entryId, slot);
      slot.writing = run;
      void run.finally(() => {
        if (slot.writing === run) slot.writing = null;
      });
    }
    return slot.writing;
  };

  const clearTimer = (slot: Slot): void => {
    if (slot.timer === null) return;
    clearTimeout(slot.timer);
    slot.timer = null;
  };

  const schedule = (entryId: EntryId, slot: Slot, delayMs = debounceMs): void => {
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
      const known = slot.known === undefined ? settle(slot, await readOnce(entryId, slot)) : slot.known;
      return known === null ? null : structuredClone(known);
    },

    save(entryId, file) {
      if (closed) {
        log.warn({ entryId }, 'later prompts saved after close – ignored');
        return;
      }
      const value = file === null ? null : laterPromptsFileSchema.parse(structuredClone(file));
      const slot = slotFor(entryId);
      slot.known = value;
      if (slot.blocked) return;
      slot.pending = value;
      schedule(entryId, slot);
    },

    async remove(entryId) {
      const slot = slotFor(entryId);
      clearTimer(slot);
      slot.pending = undefined;
      slot.known = null;
      // A write in progress could bring the file back after the delete.
      if (slot.writing !== null) await slot.writing;
      // An unreadable file is deleted, too: its session is gone.
      if (!slot.read) await readOnce(entryId, slot).catch(() => undefined);
      if (slot.blocked) return;
      await persist(entryId, null);
    },

    flush,

    async close() {
      await flush();
      closed = true;
      for (const slot of slots.values()) clearTimer(slot);
    },
  };
}
