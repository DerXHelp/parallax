import { describe, expect, it } from 'vitest';
import { decodeIco, isIco } from './ico';
import { encodePng } from './png';

const LIMITS = { maxEdge: 1024, maxPixels: 1_000_000 };

interface IconEntry {
  /** 256 is written as 0. */
  width: number;
  height: number;
  bpp: number;
  data: Uint8Array;
}

function ico(entries: readonly IconEntry[], type = 1): Buffer {
  const head = Buffer.alloc(6 + entries.length * 16);
  head.writeUInt16LE(type, 2);
  head.writeUInt16LE(entries.length, 4);
  let offset = head.length;
  entries.forEach((entry, i) => {
    const at = 6 + i * 16;
    head[at] = entry.width & 0xff;
    head[at + 1] = entry.height & 0xff;
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(entry.bpp, at + 6);
    head.writeUInt32LE(entry.data.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += entry.data.length;
  });
  return Buffer.concat([head, ...entries.map((entry) => entry.data)]);
}

/** A DIB of an icon (doubled height): 32-bit BGRA rows bottom-up, then an empty AND mask. */
function dib32(width: number, height: number, bgra: readonly number[]): Buffer {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(width, 4);
  header.writeInt32LE(height * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  const mask = Buffer.alloc(Math.ceil(width / 32) * 4 * height);
  return Buffer.concat([header, Buffer.from(bgra), mask]);
}

const solidPng = (size: number, rgba: readonly number[]): Buffer => {
  const data = new Uint8Array(size * size * 4);
  for (let at = 0; at < data.length; at += 4) data.set(rgba, at);
  return encodePng({ width: size, height: size, data });
};

describe('decodeIco (WP-146)', () => {
  it('takes the largest entry – here a PNG inside', () => {
    const file = ico([
      { width: 1, height: 1, bpp: 32, data: dib32(1, 1, [0, 0, 255, 255]) },
      { width: 32, height: 32, bpp: 32, data: solidPng(32, [0, 128, 0, 200]) },
    ]);
    expect(isIco(file)).toBe(true);
    const result = decodeIco(file, LIMITS);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect([result.image.width, result.image.height]).toEqual([32, 32]);
    expect(Array.from(result.image.data.subarray(0, 4))).toEqual([0, 128, 0, 200]);
  });

  it('of the same size the deeper colour; a 32-bit DIB keeps its alpha', () => {
    const file = ico([
      { width: 2, height: 1, bpp: 4, data: dib32(2, 1, [0, 0, 0, 255, 0, 0, 0, 255]) },
      { width: 2, height: 1, bpp: 32, data: dib32(2, 1, [255, 0, 0, 255, 0, 0, 255, 64]) },
    ]);
    const result = decodeIco(file, LIMITS);
    expect(result.kind === 'ok' ? Array.from(result.image.data) : result).toEqual([
      0, 0, 255, 255, 255, 0, 0, 64,
    ]);
  });

  it('a width byte of 0 counts as 256 when choosing', () => {
    const file = ico([
      { width: 16, height: 16, bpp: 32, data: solidPng(16, [255, 0, 0, 255]) },
      { width: 256, height: 256, bpp: 32, data: solidPng(256, [0, 0, 255, 255]) },
    ]);
    const result = decodeIco(file, LIMITS);
    expect(
      result.kind === 'ok' ? [result.image.width, Array.from(result.image.data.subarray(0, 4))] : result,
    ).toEqual([256, [0, 0, 255, 255]]);
  });

  it('a broken largest entry gives way to the next one', () => {
    const file = ico([
      { width: 64, height: 64, bpp: 32, data: solidPng(64, [0, 0, 0, 255]).subarray(0, 40) },
      { width: 1, height: 1, bpp: 32, data: dib32(1, 1, [0, 0, 255, 255]) },
    ]);
    const result = decodeIco(file, LIMITS);
    expect(result.kind === 'ok' ? Array.from(result.image.data) : result).toEqual([255, 0, 0, 255]);
  });

  it('CUR files too; damaged without usable entries or with a broken PNG inside', () => {
    expect(isIco(ico([{ width: 1, height: 1, bpp: 32, data: dib32(1, 1, [1, 2, 3, 255]) }], 2))).toBe(true);
    const nowhere = ico([{ width: 1, height: 1, bpp: 32, data: dib32(1, 1, [1, 2, 3, 255]) }]);
    nowhere.writeUInt32LE(10_000, 6 + 12);
    expect(decodeIco(nowhere, LIMITS)).toEqual({ kind: 'damaged', reason: 'entries' });
    const brokenPng = ico([
      { width: 8, height: 8, bpp: 32, data: solidPng(8, [0, 0, 0, 255]).subarray(0, 30) },
    ]);
    expect(decodeIco(brokenPng, LIMITS)).toMatchObject({ kind: 'damaged' });
    expect(isIco(Buffer.alloc(30))).toBe(false);
  });
});
