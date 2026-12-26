import { describe, expect, it } from 'vitest';
import { exceedsBytes, jsonBytes, newestWithin, rangeWithin } from './payload';

const item = (chars: number, char = 'x') => ({ t: char.repeat(chars) });
/** `{"t":""}` */
const FRAME = 8;

describe('payload sizes (WP-167)', () => {
  it('counts UTF-8 bytes, not characters', () => {
    expect(jsonBytes(item(10))).toBe(FRAME + 10);
    expect(jsonBytes(item(10, 'ü'))).toBe(FRAME + 20);
    expect(exceedsBytes('€'.repeat(10), 29)).toBe(true);
    expect(exceedsBytes('€'.repeat(10), 30)).toBe(false);
  });

  it('newestWithin keeps the newest items, at least one', () => {
    const items = [item(92), item(92), item(92)];
    expect(newestWithin(items, 200)).toEqual(items.slice(1));
    expect(newestWithin(items, 10)).toEqual(items.slice(2));
    expect(newestWithin(items, 10_000)).toEqual(items);
    expect(newestWithin([], 10)).toEqual([]);
  });

  it('rangeWithin grows around the item; a side that is full or at its end stops alone', () => {
    const items = [item(92), item(92), item(92), item(92), item(92)];
    expect(rangeWithin(items, 2, 300)).toEqual({ start: 1, end: 4 });
    expect(rangeWithin(items, 0, 300)).toEqual({ start: 0, end: 3 });
    expect(rangeWithin(items, 4, 1)).toEqual({ start: 4, end: 5 });
    expect(rangeWithin(items, 2, 10_000)).toEqual({ start: 0, end: 5 });
  });
});
