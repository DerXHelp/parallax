import { describe, expect, it } from 'vitest';
import { fileTimeToDate } from './processNative';

function fileTime(ticks: bigint): Buffer {
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64LE(ticks, 0);
  return buffer;
}

describe('fileTimeToDate', () => {
  it('100 ns since 1601 → the UTC date; 0 and anything up to 1970 → null', () => {
    const ms = BigInt(Date.parse('2026-10-16T08:00:00.123Z'));
    expect(fileTimeToDate(fileTime(116_444_736_000_000_000n + ms * 10_000n))).toEqual(
      new Date('2026-10-16T08:00:00.123Z'),
    );
    expect(fileTimeToDate(fileTime(0n))).toBeNull();
    expect(fileTimeToDate(fileTime(116_444_736_000_000_000n))).toBeNull();
  });
});
