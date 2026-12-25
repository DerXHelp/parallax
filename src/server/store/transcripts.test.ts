/**
 * CR2-10 (WP-151): `readTail` of a conversation that is not cached reads its log from the end. Checked
 * against an independent fold of the same lines (long-running items that end late, removals, orders that
 * were never written, broken lines, unwritten lines, lines across chunks), and that `lastOrder` lets it
 * stop early without changing the result.
 */
import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LIMITS } from '@shared/common';
import type { TranscriptItem } from '@shared/model';
import { SAMPLE_IDS, sampleId, sampleItems } from '@shared/samples';
import { makeTempHome } from '../http/testServer';
import type { TranscriptLogLine } from '../sync/ports';
import { TAIL_CHUNK_BYTES, createTranscriptStore, transcriptPath } from './transcripts';

const ENTRY = SAMPLE_IDS.entry;
const CV = SAMPLE_IDS.conversation;
const AT = '2026-10-15T08:00:00.000Z';
const LIMITS_TO_CHECK = [0, 1, 3, 10, 40, 200, 1000, Number.MAX_SAFE_INTEGER];

const item = (order: number, text = `t${String(order)}`): TranscriptItem =>
  sampleItems.assistantText({ id: `m${String(order)}:0`, order, text });
const up = (order: number, text?: string): TranscriptLogLine => ({
  v: 1,
  at: AT,
  op: 'upsert',
  item: item(order, text),
});
const remove = (order: number): TranscriptLogLine => ({
  v: 1,
  at: AT,
  op: 'remove',
  itemId: `m${String(order)}:0`,
});

/** The fold of the store's loader: last line of an id wins, a remove deletes, sorted by order. */
function fold(lines: readonly TranscriptLogLine[]): TranscriptItem[] {
  const items = new Map<string, TranscriptItem>();
  for (const line of lines) {
    if (line.op === 'upsert') items.set(line.item.id, line.item);
    else items.delete(line.itemId);
  }
  return [...items.values()].sort((a, b) => a.order - b.order);
}

function expectedTail(lines: readonly TranscriptLogLine[], limit: number) {
  const items = fold(lines);
  const start = Math.max(0, items.length - limit);
  return { items: items.slice(start), hasEarlier: start > 0 };
}

/**
 * A log like a long session: new items, some running for a while and ending later (a later upsert of
 * a lower order), removals, orders handed out but never written.
 */
function scenario(seed: number, steps: number): { lines: TranscriptLogLine[]; lastOrder: number } {
  let state = seed;
  const rand = (n: number): number => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state % n;
  };
  const lines: TranscriptLogLine[] = [];
  const running: number[] = [];
  let next = 1;
  for (let step = 0; step < steps; step++) {
    const r = rand(20);
    if (r < 11 || (running.length === 0 && r < 16)) {
      const order = next++;
      lines.push(up(order, `new ${String(order)}`));
      if (rand(4) === 0) running.push(order);
    } else if (r < 16) {
      const [order] = running.splice(rand(running.length), 1);
      if (order !== undefined) lines.push(up(order, `done ${String(order)} ${'x'.repeat(rand(4000))}`));
    } else if (r < 19) {
      lines.push(remove(1 + rand(next)));
    } else {
      next++;
    }
  }
  return { lines, lastOrder: next - 1 };
}

async function writeLog(home: string, lines: readonly (TranscriptLogLine | string)[]): Promise<string> {
  const file = transcriptPath(home, ENTRY, CV);
  await mkdir(path.dirname(file), { recursive: true });
  const text = lines.map((line) => (typeof line === 'string' ? line : JSON.stringify(line))).join('\n');
  await appendFile(file, `${text}\n`, 'utf8');
  return file;
}

describe('readTail from the end of the log (CR2-10)', () => {
  it('matches the fold for every limit – with and without lastOrder, with unwritten lines', async () => {
    for (const seed of [1, 7, 42]) {
      const { lines, lastOrder } = scenario(seed, 1500);
      const home = await makeTempHome('tail-');
      const written = lines.slice(0, 1400);
      await writeLog(home, written);
      for (const withLastOrder of [false, true]) {
        const store = createTranscriptStore({
          home,
          flushMs: 60_000,
          ...(withLastOrder ? { lastOrder: () => lastOrder } : {}),
        });
        // The newest lines are still queued (never written while the store reads).
        for (const line of lines.slice(1400)) store.append(ENTRY, CV, line);
        for (const limit of LIMITS_TO_CHECK) {
          expect(
            await store.readTail(ENTRY, CV, limit),
            `seed ${String(seed)}, limit ${String(limit)}`,
          ).toEqual(expectedTail(lines, limit));
        }
        expect(store.stats().brokenLines).toBe(0);
      }
    }
  });

  it('an item of a high order that ended long ago is not lost behind older ones that ended late', async () => {
    const home = await makeTempHome('tail-');
    // 1..5 start and run; 6..50 come and go; then 1..5 end – the last chunks hold only low orders.
    const done = `done ${'d'.repeat(TAIL_CHUNK_BYTES)}`;
    const lines = [
      ...[1, 2, 3, 4, 5].map((order) => up(order, 'running')),
      ...Array.from({ length: 45 }, (_, i) => up(i + 6)),
      ...[1, 2, 3, 4, 5].map((order) => up(order, done)),
    ];
    await writeLog(home, lines);
    for (const lastOrder of [undefined, 50]) {
      const store = createTranscriptStore({
        home,
        ...(lastOrder === undefined ? {} : { lastOrder: () => lastOrder }),
      });
      const tail = await store.readTail(ENTRY, CV, 3);
      expect(tail.items.map((i) => i.order)).toEqual([48, 49, 50]);
      expect(tail.hasEarlier).toBe(true);
      const all = await store.readTail(ENTRY, CV, 100);
      expect(all.items.map((i) => (i.kind === 'assistant_text' ? i.text : ''))).toEqual(
        expectedTail(lines, 100).items.map((i) => (i.kind === 'assistant_text' ? i.text : '')),
      );
      expect(all.hasEarlier).toBe(false);
    }
  });

  it('lines longer than a chunk and a file of many chunks', async () => {
    const home = await makeTempHome('tail-');
    const big = 'y'.repeat(TAIL_CHUNK_BYTES * 2 + 17);
    const lines = [
      ...Array.from({ length: 300 }, (_, i) => up(i + 1, `${String(i + 1)} ${'z'.repeat(500)}`)),
      up(301, big),
      up(302),
      up(150, big),
    ];
    await writeLog(home, lines);
    const store = createTranscriptStore({ home });
    for (const limit of [1, 2, 5, 400]) {
      expect(await store.readTail(ENTRY, CV, limit)).toEqual(expectedTail(lines, limit));
    }
  });

  it('broken lines are skipped and counted; a broken final line leaves the previous version', async () => {
    const home = await makeTempHome('tail-');
    const broken = JSON.stringify(up(3, 'cut off')).slice(0, -10);
    await writeLog(home, [up(1), up(2), up(3, 'valid'), 'not json', '{"v":1,"op":"upsert"}', broken]);
    const store = createTranscriptStore({ home });
    const tail = await store.readTail(ENTRY, CV, 2);
    expect(tail.items.map((i) => (i.kind === 'assistant_text' ? i.text : ''))).toEqual(['t2', 'valid']);
    expect(tail.hasEarlier).toBe(true);
    expect(store.stats().brokenLines).toBe(3);
  });

  it('with lastOrder the scan stops once the tail is certain (the start of the file is never read)', async () => {
    const home = await makeTempHome('tail-');
    const garbage = Array.from({ length: 500 }, () => 'not json');
    const lines = Array.from({ length: 2000 }, (_, i) => up(i + 1, `${String(i + 1)} ${'w'.repeat(200)}`));
    await writeLog(home, [...garbage, ...lines]);
    const early = createTranscriptStore({ home, lastOrder: () => 2000 });
    expect(await early.readTail(ENTRY, CV, 10)).toEqual(expectedTail(lines, 10));
    expect(early.stats().brokenLines).toBe(0);
    // Without it (or with a gap above the tail) the whole file is read – same result.
    const full = createTranscriptStore({ home });
    expect(await full.readTail(ENTRY, CV, 10)).toEqual(expectedTail(lines, 10));
    expect(full.stats().brokenLines).toBe(500);
    const gap = createTranscriptStore({ home, lastOrder: () => 2001 });
    expect(await gap.readTail(ENTRY, CV, 10)).toEqual(expectedTail(lines, 10));
    expect(gap.stats().brokenLines).toBe(500);
  });

  it('a removed item counts as known once its order is seen; a cached conversation answers from memory', async () => {
    const home = await makeTempHome('tail-');
    const lines = [...Array.from({ length: 30 }, (_, i) => up(i + 1)), remove(29), remove(30)];
    await writeLog(home, lines);
    const store = createTranscriptStore({ home, lastOrder: () => 30 });
    expect(await store.readTail(ENTRY, CV, 2)).toEqual(expectedTail(lines, 2));
    // readBefore folds and caches; the tail then comes from the cache (an append included).
    await store.readBefore(ENTRY, CV, 5, 2);
    store.append(ENTRY, CV, up(31));
    expect(await store.readTail(ENTRY, CV, 2)).toEqual(expectedTail([...lines, up(31)], 2));
    expect(await store.readTail(ENTRY, sampleId('cv', 9), 2)).toEqual({
      items: [],
      hasEarlier: false,
    });
  });
});

describe('readAround within one message (WP-167)', () => {
  it('cuts the window to LIMITS.snapshotMaxChars bytes around the item and says what is left out', async () => {
    const home = await makeTempHome('transcripts-');
    const store = createTranscriptStore({ home });
    // 300 KiB of two-byte characters each: 600 KiB on the wire.
    for (let order = 1; order <= 9; order += 1) store.append(ENTRY, CV, up(order, 'ü'.repeat(300 * 1024)));
    const window = await store.readAround(ENTRY, CV, 'm5:0', 50);
    expect(window?.items.map((i) => i.order)).toEqual([4, 5, 6]);
    expect(window).toMatchObject({ hasEarlier: true, hasLater: true });
    expect(Buffer.byteLength(JSON.stringify(window?.items))).toBeLessThan(LIMITS.snapshotMaxChars + 10);
    await store.close();
  });
});
