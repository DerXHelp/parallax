/**
 * WP-167: an append that fails after it wrote a part of a line (full disk) – the next append starts on a
 * fresh line, no line is lost. Files without unwritten lines are left alone by a flush.
 */
import type * as FsPromises from 'node:fs/promises';
import { readFile } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TranscriptLogLine } from '../sync/ports';
import { SAMPLE_IDS, sampleId, sampleItems } from '@shared/samples';
import { makeTempHome } from '../http/testServer';
import { createTranscriptStore, transcriptPath } from './transcripts';

/** Set: the next append writes only this many chars, then fails like a full disk. */
const partial = vi.hoisted(() => ({ chars: null as number | null }));

vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof FsPromises>();
  return {
    ...real,
    appendFile: async (file: string, data: string, encoding: BufferEncoding) => {
      if (partial.chars === null) return real.appendFile(file, data, encoding);
      await real.appendFile(file, data.slice(0, partial.chars), encoding);
      partial.chars = null;
      throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    },
  };
});

afterEach(() => {
  partial.chars = null;
});

const ENTRY = SAMPLE_IDS.entry;
const CV = SAMPLE_IDS.conversation;
const up = (order: number): TranscriptLogLine => ({
  v: 1,
  at: '2026-10-15T08:00:00.000Z',
  op: 'upsert',
  item: sampleItems.assistantText({ id: `m${String(order)}:0`, order, text: `t${String(order)}` }),
});

describe('transcript append after a partial write (WP-167)', () => {
  it('the retry starts on a fresh line: every line survives', async () => {
    const home = await makeTempHome('transcripts-');
    const store = createTranscriptStore({ home, flushMs: 60_000 });
    store.append(ENTRY, CV, up(1));
    await store.flush();
    store.append(ENTRY, CV, up(2));
    partial.chars = 40;
    await store.flush();
    store.append(ENTRY, sampleId('cv', 2), up(1));
    await store.close();
    const text = await readFile(transcriptPath(home, ENTRY, CV), 'utf8');
    expect(text.split('\n').filter((line) => line.length === 40)).toHaveLength(1);
    const again = createTranscriptStore({ home });
    const { items } = await again.readTail(ENTRY, CV, 10);
    expect(items.map((item) => item.id)).toEqual(['m1:0', 'm2:0']);
    expect(again.stats().brokenLines).toBe(1);
    await again.close();
  });
});
