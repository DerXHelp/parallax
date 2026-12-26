import { createReadStream } from 'node:fs';
import { appendFile, mkdir, open } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { Logger } from 'pino';
import { z } from 'zod';
import { conversationIdSchema, LIMITS, type ConversationId, type EntryId } from '@shared/common';
import { makeError } from '@shared/errors';
import type { TranscriptItem } from '@shared/model';
import { isTestRun } from '../config';
import { logger as rootLogger, shouldLogRepeated } from '../lib/logger';
import { fsErrorCode } from '../lib/paths';
import { sliceAround } from '../lib/transcriptWindow';
import { rangeWithin } from '../sync/lib/payload';
import { transcriptLogLineSchema, type TranscriptLogLine, type TranscriptStore } from '../sync/ports';
import { entryDir } from './decisions';
import { withFsRetry, type StoreWarningSink } from './jsonStore';

/**
 * Append-only transcript log per conversation (A.3, architecture §8):
 * `entries/<entryId>/<conversationId>.transcript.jsonl`, one `transcriptLogLineSchema` line per
 * persisted op. Buffered single writer per file; loading folds by id (last line wins), sorts by
 * `order`, skips and counts broken lines. Streaming items are never persisted (dropped + counted).
 * A small LRU cache keeps folded conversations, updated on append.
 *
 * CR2-10 (WP-151): `readTail` of a conversation that is not cached reads the log from its end in chunks
 * (`TailCollector`) instead of folding the whole file: the first line of an id seen from the end is its
 * final state, only items that may belong to the tail are parsed with the schema and kept, the rest is
 * remembered by id and order. An item of a high order may end long before an older one (a tool call
 * that runs for an hour), so the scan may stop early only when every order above the tail is known –
 * that needs the conversation's `lastOrder` (`TranscriptStoreOptions.lastOrder`); without it the scan
 * reads the whole file (still without holding it). The result never goes into the cache.
 *
 * R1-16: in test/dev mode every appended line is checked against the schema (an invalid line would
 * be written and silently dropped on the next load); a file whose appends keep failing raises one
 * host warning STORE_WRITE_FAILED (cleared by the next successful write).
 */

/**
 * Like the hub (R0-28): module default `throw` under Vitest/NODE_ENV=test, else `off`; the server
 * passes `config.validation` (default `log`, also in production – R3-05).
 */
export type TranscriptValidation = 'off' | 'log' | 'throw';

/** Consecutive failed flushes of one file before the host warning. */
export const TRANSCRIPT_FAILURES_BEFORE_WARNING = 3;

export const TRANSCRIPT_SUFFIX = '.transcript.jsonl';

export function transcriptPath(home: string, entryId: EntryId, conversationId: ConversationId): string {
  return path.join(
    entryDir(home, entryId),
    `${conversationIdSchema.parse(conversationId)}${TRANSCRIPT_SUFFIX}`,
  );
}

export interface TranscriptStoreOptions {
  home: string;
  /** Delay of the buffered write (default 50 ms). */
  flushMs?: number;
  /** Folded conversations kept in memory (default 8). */
  cacheSize?: number;
  /** Schema check of appended lines (default: `throw` under Vitest/NODE_ENV=test, else `off`). */
  validation?: TranscriptValidation;
  /** Host warnings (STORE_WRITE_FAILED after repeated append failures). */
  warnings?: StoreWarningSink;
  logger?: Logger;
  /**
   * CR2-10: the highest order handed out in a conversation (`Conversation.lastOrder`); null = unknown.
   * Lets `readTail` stop reading once every order above the tail was seen (see the file comment).
   */
  lastOrder?: (entryId: EntryId, conversationId: ConversationId) => number | null;
}

/** CR2-10: bytes read per step from the end of a log (`readTail`). */
export const TAIL_CHUNK_BYTES = 64 * 1024;

/** A line as this store writes it: the item id without parsing (ids without escapes only). */
const UPSERT_ID = /^\{"v":1,"at":"[^"\\]*","op":"upsert","item":\{"id":"([^"\\]*)"/;
const REMOVE_ID = /^\{"v":1,"at":"[^"\\]*","op":"remove","itemId":"([^"\\]*)"\}$/;

/** What `readTail` needs of a line before deciding to check all of it (zod, unknown keys ignored). */
const linePeekSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('upsert'), item: z.object({ id: z.string(), order: z.number() }) }),
  z.object({ op: z.literal('remove'), itemId: z.string() }),
]);

/**
 * CR2-10: the tail of a conversation from its log lines, newest line first. The first line of an id is
 * its final state; its older lines (earlier in the file) are skipped, without parsing when
 * `UPSERT_ID`/`REMOVE_ID` name the id. Keeps the `limit + 1` live items of the highest orders (the extra
 * one tells `hasEarlier`); a line that cannot enter them is only remembered (id, order). Broken lines are
 * skipped and counted like the fold does (a broken final line leaves the id open, so its previous valid
 * line counts).
 */
class TailCollector {
  private readonly seen = new Set<string>();
  /** Removed ids whose order is still unknown (the remove line has none; an earlier upsert tells it). */
  private readonly orderless = new Set<string>();
  private readonly orders = new Set<number>();
  private maxOrder = 0;
  private readonly kept: TranscriptItem[] = [];
  /** Index of the lowest order in `kept` once it is full. */
  private low = -1;
  /** A live item did not fit (or was pushed out). */
  private more = false;
  broken = 0;

  constructor(private readonly limit: number) {}

  private get cap(): number {
    return this.limit + 1;
  }

  /** An unwritten line (already checked at append). */
  addLine(line: TranscriptLogLine): void {
    if (line.op === 'remove') this.remove(line.itemId);
    else if (this.seen.has(line.item.id)) this.learnOrder(line.item.id, line.item.order);
    else this.keep(line.item);
  }

  /** One line of the file. */
  addText(text: string): void {
    if (text.trim() === '') return;
    const named = UPSERT_ID.exec(text) ?? REMOVE_ID.exec(text);
    const id = named?.[1];
    if (id !== undefined && this.seen.has(id) && !this.orderless.has(id)) return;
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      this.broken += 1;
      return;
    }
    const peek = linePeekSchema.safeParse(raw);
    if (!peek.success) {
      this.broken += 1;
      return;
    }
    const line = peek.data;
    if (line.op === 'remove') {
      if (this.seen.has(line.itemId)) return;
    } else if (this.seen.has(line.item.id)) {
      this.learnOrder(line.item.id, line.item.order);
      return;
    } else if (!this.fits(line.item.order)) {
      // Never part of the tail (`kept` is full and holds higher orders): only its id and order count.
      this.seen.add(line.item.id);
      this.note(line.item.order);
      this.more = true;
      return;
    }
    const checked = transcriptLogLineSchema.safeParse(raw);
    if (!checked.success) {
      this.broken += 1;
      return;
    }
    this.addLine(checked.data);
  }

  /**
   * True when no earlier line can change the tail: `kept` is full and every order between its lowest
   * one and `lastOrder` (or the highest order seen) belongs to an id whose final state is known.
   */
  complete(lastOrder: number | null): boolean {
    if (lastOrder === null || this.kept.length < this.cap) return false;
    const low = this.kept[this.low]?.order ?? 0;
    const top = Math.max(lastOrder, this.maxOrder);
    if (top - low > this.orders.size) return false;
    for (let order = top; order > low; order -= 1) if (!this.orders.has(order)) return false;
    return true;
  }

  result(): { items: TranscriptItem[]; hasEarlier: boolean } {
    const sorted = [...this.kept].sort((a, b) => a.order - b.order);
    const extra = Math.max(0, sorted.length - this.limit);
    return { items: sorted.slice(extra), hasEarlier: extra > 0 || this.more };
  }

  private fits(order: number): boolean {
    if (this.kept.length < this.cap) return true;
    const lowest = this.kept[this.low];
    return lowest === undefined || order > lowest.order;
  }

  private keep(item: TranscriptItem): void {
    this.seen.add(item.id);
    this.note(item.order);
    if (this.kept.length < this.cap) {
      this.kept.push(item);
      if (this.kept.length === this.cap) this.low = this.lowestIndex();
      return;
    }
    this.more = true;
    if (!this.fits(item.order)) return;
    this.kept[this.low] = item;
    this.low = this.lowestIndex();
  }

  private remove(id: string): void {
    if (this.seen.has(id)) return;
    this.seen.add(id);
    this.orderless.add(id);
  }

  private learnOrder(id: string, order: number): void {
    if (this.orderless.delete(id)) this.note(order);
  }

  private note(order: number): void {
    this.orders.add(order);
    if (order > this.maxOrder) this.maxOrder = order;
  }

  private lowestIndex(): number {
    let index = 0;
    this.kept.forEach((item, i) => {
      if (item.order < (this.kept[index]?.order ?? Number.POSITIVE_INFINITY)) index = i;
    });
    return index;
  }
}

/**
 * CR2-10: calls `onLine` for every line of `file` (UTF-8), the last line first, reading TAIL_CHUNK_BYTES
 * at a time from the end; after each chunk `done()` may end the reading. A missing file has no lines.
 */
async function readLinesFromEnd(
  file: string,
  onLine: (text: string) => void,
  done: () => boolean,
): Promise<void> {
  let handle;
  try {
    handle = await open(file, 'r');
  } catch (error) {
    if (fsErrorCode(error) === 'ENOENT') return;
    throw error;
  }
  try {
    let position = (await handle.stat()).size;
    const chunk = Buffer.allocUnsafe(TAIL_CHUNK_BYTES);
    /** The newest unfinished line: its bytes after the chunk read last, in file order. */
    let parts: Buffer[] = [];
    while (position > 0) {
      const size = Math.min(TAIL_CHUNK_BYTES, position);
      position -= size;
      const { bytesRead } = await handle.read(chunk, 0, size, position);
      let end = bytesRead;
      const last = end > 0 ? chunk.lastIndexOf(0x0a, end - 1) : -1;
      if (last < 0) {
        // No line break in this chunk: all of it belongs to the unfinished line.
        parts.unshift(Buffer.from(chunk.subarray(0, end)));
        continue;
      }
      const finished = Buffer.concat([chunk.subarray(last + 1, end), ...parts]);
      if (finished.length > 0) onLine(finished.toString('utf8'));
      parts = [];
      end = last;
      while (end > 0) {
        const nl = chunk.lastIndexOf(0x0a, end - 1);
        if (nl < 0) break;
        if (end > nl + 1) onLine(chunk.toString('utf8', nl + 1, end));
        end = nl;
      }
      if (end > 0) parts = [Buffer.from(chunk.subarray(0, end))];
      if (done()) return;
    }
    if (parts.length > 0) onLine(Buffer.concat(parts).toString('utf8'));
  } finally {
    await handle.close();
  }
}

export interface TranscriptStoreStats {
  appendedLines: number;
  brokenLines: number;
  droppedStreaming: number;
  /** Lines that failed the schema check (`log` mode: dropped, not written; R3-05). */
  invalidLines: number;
}

export interface FileTranscriptStore extends TranscriptStore {
  stats(): TranscriptStoreStats;
  close(): Promise<void>;
}

interface QueuedLine {
  line: TranscriptLogLine;
  text: string;
}

interface FileState {
  file: string;
  /** Appended but not yet written lines (removed only after a successful write). */
  queue: QueuedLine[];
  /** Serializes writes and reads of this file. */
  chain: Promise<void>;
  tailChecked: boolean;
  /** Consecutive failed flushes; the warning is raised once per failure series. */
  failures: number;
}

function defaultValidation(): TranscriptValidation {
  return isTestRun() ? 'throw' : 'off';
}

type Fold = Map<string, TranscriptItem>;

interface CachedFold {
  fold: Fold;
  sorted: TranscriptItem[] | null;
}

/** Deltas and streaming items are live-only (A.3). */
export function isStreamingItem(item: TranscriptItem): boolean {
  switch (item.kind) {
    case 'assistant_text':
    case 'thinking':
      return item.streaming;
    case 'tool_call':
      return item.status === 'streaming_input';
    default:
      return false;
  }
}

function applyLine(fold: Fold, line: TranscriptLogLine): void {
  if (line.op === 'upsert') fold.set(line.item.id, line.item);
  else fold.delete(line.itemId);
}

function lowerBound(items: readonly TranscriptItem[], order: number): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const item = items[mid];
    if (item !== undefined && item.order < order) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function createTranscriptStore(options: TranscriptStoreOptions): FileTranscriptStore {
  const log = (options.logger ?? rootLogger).child({ module: 'transcripts' });
  const flushMs = options.flushMs ?? 50;
  const cacheSize = Math.max(1, options.cacheSize ?? 8);
  const files = new Map<string, FileState>();
  const cache = new Map<string, CachedFold>();
  const stats: TranscriptStoreStats = {
    appendedLines: 0,
    brokenLines: 0,
    droppedStreaming: 0,
    invalidLines: 0,
  };
  const validation = options.validation ?? defaultValidation();
  let timer: NodeJS.Timeout | null = null;

  const stateFor = (file: string): FileState => {
    let state = files.get(file);
    if (state === undefined) {
      state = { file, queue: [], chain: Promise.resolve(), tailChecked: false, failures: 0 };
      files.set(file, state);
    }
    return state;
  };

  const touchCache = (file: string, entry: CachedFold) => {
    cache.delete(file);
    cache.set(file, entry);
    while (cache.size > cacheSize) {
      const oldest = cache.keys().next();
      if (oldest.done === true) break;
      cache.delete(oldest.value);
    }
  };

  /** A crash can leave a partial last line: start the next append on a fresh line. */
  const needsLeadingNewline = async (file: string): Promise<boolean> => {
    let handle;
    try {
      handle = await open(file, 'r');
    } catch (error) {
      if (fsErrorCode(error) === 'ENOENT') return false;
      throw error;
    }
    try {
      const { size } = await handle.stat();
      if (size === 0) return false;
      const buffer = Buffer.alloc(1);
      await handle.read(buffer, 0, 1, size - 1);
      return buffer[0] !== 0x0a;
    } finally {
      await handle.close();
    }
  };

  const writeQueued = async (state: FileState): Promise<void> => {
    const batch = state.queue.slice();
    if (batch.length === 0) return;
    await mkdir(path.dirname(state.file), { recursive: true });
    let data = batch.map((queued) => queued.text).join('');
    if (!state.tailChecked) {
      if (await needsLeadingNewline(state.file)) data = `\n${data}`;
      state.tailChecked = true;
    }
    await withFsRetry(() => appendFile(state.file, data, 'utf8'));
    state.queue.splice(0, batch.length);
  };

  const flushFile = (state: FileState): Promise<void> => {
    state.chain = state.chain
      .then(() => writeQueued(state))
      .then(() => {
        state.failures = 0;
      })
      .catch((error: unknown) => {
        // Lines stay queued; the next flush tries again. WP-167: a failed append may have written a part
        // of a line – the file's end is checked again.
        state.tailChecked = false;
        state.failures += 1;
        log.error(
          { err: error, file: path.basename(state.file), failures: state.failures },
          'transcript append failed',
        );
        if (state.failures === TRANSCRIPT_FAILURES_BEFORE_WARNING) {
          options.warnings?.add(
            makeError('STORE_WRITE_FAILED', {
              file: path.basename(state.file),
              reason: fsErrorCode(error) ?? 'unknown',
            }),
          );
        }
      });
    return state.chain;
  };

  const flushAll = async () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    // WP-167: files without unwritten lines only wait for a write that runs (in memory, no file access).
    await Promise.all(
      [...files.values()].map((state) => (state.queue.length > 0 ? flushFile(state) : state.chain)),
    );
  };

  const scheduleFlush = () => {
    if (timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      void flushAll();
    }, flushMs);
    timer.unref();
  };

  const readFold = async (file: string): Promise<Fold> => {
    const fold: Fold = new Map();
    let broken = 0;
    try {
      const lines = createInterface({
        input: createReadStream(file, { encoding: 'utf8' }),
        crlfDelay: Infinity,
      });
      for await (const text of lines) {
        if (text.trim() === '') continue;
        let raw: unknown;
        try {
          raw = JSON.parse(text);
        } catch {
          broken += 1;
          continue;
        }
        const parsed = transcriptLogLineSchema.safeParse(raw);
        if (parsed.success) applyLine(fold, parsed.data);
        else broken += 1;
      }
    } catch (error) {
      if (fsErrorCode(error) !== 'ENOENT') throw error;
    }
    if (broken > 0) {
      stats.brokenLines += broken;
      log.warn({ file: path.basename(file), broken }, 'transcript: skipped broken lines');
    }
    return fold;
  };

  /** `options.lastOrder`, never throwing; null = unknown. */
  const lastOrderOf = (entryId: EntryId, conversationId: ConversationId): number | null => {
    try {
      const order = options.lastOrder?.(entryId, conversationId) ?? null;
      return order !== null && Number.isSafeInteger(order) && order >= 0 ? order : null;
    } catch (error) {
      log.debug({ err: error }, 'transcript: lastOrder unavailable');
      return null;
    }
  };

  /**
   * CR2-10: the tail of a conversation that is not cached – read from the end of the file inside its
   * chain (no write runs meanwhile, the unwritten lines are exactly the queued ones, newest last).
   */
  const tailFromFile = async (
    entryId: EntryId,
    conversationId: ConversationId,
    file: string,
    limit: number,
  ): Promise<{ items: TranscriptItem[]; hasEarlier: boolean }> => {
    const state = stateFor(file);
    const run = state.chain.then(async () => {
      const collector = new TailCollector(limit);
      for (let i = state.queue.length - 1; i >= 0; i -= 1) {
        const queued = state.queue[i];
        if (queued !== undefined) collector.addLine(queued.line);
      }
      const lastOrder = lastOrderOf(entryId, conversationId);
      await readLinesFromEnd(
        file,
        (text) => {
          collector.addText(text);
        },
        () => collector.complete(lastOrder),
      );
      if (collector.broken > 0) {
        stats.brokenLines += collector.broken;
        log.warn({ file: path.basename(file), broken: collector.broken }, 'transcript: skipped broken lines');
      }
      return collector.result();
    });
    state.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  /** Folded, sorted items of a conversation (cache, otherwise file + unwritten lines). */
  const sortedItems = async (entryId: EntryId, conversationId: ConversationId): Promise<TranscriptItem[]> => {
    const file = transcriptPath(options.home, entryId, conversationId);
    let entry = cache.get(file);
    if (entry === undefined) {
      const state = stateFor(file);
      // Read inside the file's chain: no write runs concurrently, so the file holds exactly the
      // lines that are no longer queued. The cache entry is registered synchronously after the
      // read, so every later append() updates it.
      const run = state.chain.then(async () => {
        const fold = await readFold(file);
        for (const queued of state.queue) applyLine(fold, queued.line);
        const created: CachedFold = { fold, sorted: null };
        touchCache(file, created);
        return created;
      });
      state.chain = run.then(
        () => undefined,
        () => undefined,
      );
      entry = await run;
    } else {
      touchCache(file, entry);
    }
    entry.sorted ??= [...entry.fold.values()].sort((a, b) => a.order - b.order);
    return entry.sorted;
  };

  return {
    append: (entryId, conversationId, line) => {
      const file = transcriptPath(options.home, entryId, conversationId);
      if (line.op === 'upsert' && isStreamingItem(line.item)) {
        stats.droppedStreaming += 1;
        log.debug({ itemId: line.item.id }, 'transcript: streaming item not persisted');
        return;
      }
      if (validation !== 'off') {
        const parsed = transcriptLogLineSchema.safeParse(line);
        if (!parsed.success) {
          const issue = parsed.error.issues[0];
          const detail = `${issue?.path.map(String).join('.') ?? ''}: ${issue?.message ?? 'invalid'}`;
          if (validation === 'throw') throw new Error(`TranscriptStore: invalid log line – ${detail}`);
          stats.invalidLines += 1;
          if (shouldLogRepeated(stats.invalidLines)) {
            log.error({ detail, count: stats.invalidLines }, 'invalid transcript line dropped');
          }
          return;
        }
      }
      stateFor(file).queue.push({ line, text: `${JSON.stringify(line)}\n` });
      stats.appendedLines += 1;
      const cached = cache.get(file);
      if (cached !== undefined) {
        applyLine(cached.fold, line);
        cached.sorted = null;
      }
      scheduleFlush();
    },
    readTail: async (entryId, conversationId, limit) => {
      const count = Number.isNaN(limit) ? 0 : Math.min(Math.max(0, limit), Number.MAX_SAFE_INTEGER);
      const file = transcriptPath(options.home, entryId, conversationId);
      const cached = cache.get(file);
      // CR2-10: a cached conversation answers from memory, any other one from the end of its file.
      if (cached === undefined) return tailFromFile(entryId, conversationId, file, count);
      touchCache(file, cached);
      cached.sorted ??= [...cached.fold.values()].sort((a, b) => a.order - b.order);
      const start = Math.max(0, cached.sorted.length - count);
      return { items: cached.sorted.slice(start), hasEarlier: start > 0 };
    },
    readBefore: async (entryId, conversationId, beforeOrder, limit) => {
      const items = await sortedItems(entryId, conversationId);
      const end = lowerBound(items, beforeOrder);
      const start = Math.max(0, end - Math.max(0, limit));
      return { items: items.slice(start, end), hasEarlier: start > 0 };
    },
    readAround: async (entryId, conversationId, itemId, n) => {
      const window = sliceAround(await sortedItems(entryId, conversationId), itemId, n);
      if (window === null) return null;
      // WP-167: the window goes out as one command result – within the budget of a snapshot.
      const { items } = window;
      const index = items.findIndex((item) => item.id === itemId);
      const { start, end } = rangeWithin(items, index, LIMITS.snapshotMaxChars);
      if (start === 0 && end === items.length) return window;
      return {
        items: items.slice(start, end),
        hasEarlier: window.hasEarlier || start > 0,
        hasLater: window.hasLater || end < items.length,
      };
    },
    flush: flushAll,
    stats: () => ({ ...stats }),
    close: flushAll,
  };
}
