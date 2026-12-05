import { describe, expect, it } from 'vitest';
import { decodeGif, gifSize } from './gif';

const LIMITS = { maxEdge: 1024, maxPixels: 1_000_000 };

/** LZW codes of GIF that never widen: a clear code before the table would grow past the start width. */
function lzwPlain(indices: readonly number[], minCodeSize: number): Uint8Array {
  const clear = 1 << minCodeSize;
  const width = minCodeSize + 1;
  const codes = [clear];
  let sinceClear = 0;
  for (const index of indices) {
    if (sinceClear === clear - 2) {
      codes.push(clear);
      sinceClear = 0;
    }
    codes.push(index);
    sinceClear += 1;
  }
  codes.push(clear + 1);
  const out: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const code of codes) {
    buffer |= code << bits;
    bits += width;
    while (bits >= 8) {
      out.push(buffer & 0xff);
      buffer >>>= 8;
      bits -= 8;
    }
  }
  if (bits > 0) out.push(buffer & 0xff);
  return Uint8Array.from(out);
}

function subBlocks(data: Uint8Array): number[] {
  const out: number[] = [];
  for (let at = 0; at < data.length; at += 255) {
    const part = data.subarray(at, at + 255);
    out.push(part.length, ...part);
  }
  out.push(0);
  return out;
}

const u16 = (value: number): number[] => [value & 0xff, value >> 8];

interface Frame {
  left?: number;
  top?: number;
  width: number;
  height: number;
  indices: number[];
  interlace?: boolean;
  transparent?: number;
  /** A local colour table (else the global one). */
  local?: number[][];
}

/** Colour table bytes padded to a power of two, and its size field. */
function table(colors: readonly number[][]): { bytes: number[]; field: number } {
  let field = 0;
  while (2 << field < colors.length) field += 1;
  const bytes: number[] = [];
  for (let i = 0; i < 2 << field; i += 1) bytes.push(...(colors[i] ?? [0, 0, 0]));
  return { bytes, field };
}

function gif(
  screen: { width: number; height: number; global?: number[][] },
  frames: readonly Frame[],
): Buffer {
  const out: number[] = [...Buffer.from('GIF89a', 'latin1'), ...u16(screen.width), ...u16(screen.height)];
  const global = screen.global === undefined ? null : table(screen.global);
  out.push(global === null ? 0 : 0x80 | global.field, 0, 0, ...(global?.bytes ?? []));
  for (const frame of frames) {
    if (frame.transparent !== undefined) out.push(0x21, 0xf9, 4, 1, 0, 0, frame.transparent, 0);
    const local = frame.local === undefined ? null : table(frame.local);
    const colors = frame.local ?? screen.global ?? [];
    let minCodeSize = 2;
    while (1 << minCodeSize < colors.length) minCodeSize += 1;
    out.push(
      0x2c,
      ...u16(frame.left ?? 0),
      ...u16(frame.top ?? 0),
      ...u16(frame.width),
      ...u16(frame.height),
    );
    out.push((local === null ? 0 : 0x80 | local.field) | (frame.interlace === true ? 0x40 : 0));
    out.push(...(local?.bytes ?? []), minCodeSize, ...subBlocks(lzwPlain(frame.indices, minCodeSize)));
  }
  out.push(0x3b);
  return Buffer.from(out);
}

const RED = [255, 0, 0];
const GREEN = [0, 255, 0];
const BLUE = [0, 0, 255];
const WHITE = [255, 255, 255];

function pixels(image: { data: Uint8Array }): number[][] {
  const out: number[][] = [];
  for (let at = 0; at < image.data.length; at += 4) out.push(Array.from(image.data.subarray(at, at + 4)));
  return out;
}

function decoded(bytes: Uint8Array): { width: number; height: number; data: Uint8Array } {
  const result = decodeGif(bytes, LIMITS);
  if (result.kind !== 'ok') throw new Error(result.kind);
  return result.image;
}

describe('decodeGif (WP-146)', () => {
  it('reads the colours of the global table and the transparent index', () => {
    const image = decoded(
      gif({ width: 2, height: 2, global: [RED, GREEN, BLUE, WHITE] }, [
        { width: 2, height: 2, indices: [0, 1, 2, 3], transparent: 3 },
      ]),
    );
    expect([image.width, image.height]).toEqual([2, 2]);
    expect(pixels(image)).toEqual([
      [255, 0, 0, 255],
      [0, 255, 0, 255],
      [0, 0, 255, 255],
      [0, 0, 0, 0],
    ]);
  });

  it('places the first frame on the logical screen and ignores the later ones', () => {
    const image = decoded(
      gif({ width: 3, height: 2, global: [RED, GREEN] }, [
        { left: 1, top: 1, width: 2, height: 1, indices: [0, 1] },
        { width: 3, height: 2, indices: [1, 1, 1, 1, 1, 1] },
      ]),
    );
    expect(pixels(image)).toEqual([
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [255, 0, 0, 255],
      [0, 255, 0, 255],
    ]);
  });

  it('takes a local colour table and puts interlaced rows in place', () => {
    const colors = Array.from({ length: 8 }, (_, i) => [i * 30, 0, 0]);
    // Rows arrive as 0, 4, 2, 6, 1, 3, 5, 7; each row carries its own number as index.
    const image = decoded(
      gif({ width: 1, height: 8 }, [
        { width: 1, height: 8, indices: [0, 4, 2, 6, 1, 3, 5, 7], interlace: true, local: colors },
      ]),
    );
    expect(pixels(image).map((pixel) => pixel[0])).toEqual([0, 30, 60, 90, 120, 150, 180, 210]);
  });

  it('a long stream across several sub-blocks', () => {
    const indices = Array.from({ length: 64 * 64 }, (_, i) => i % 4);
    const image = decoded(
      gif({ width: 64, height: 64, global: [RED, GREEN, BLUE, WHITE] }, [{ width: 64, height: 64, indices }]),
    );
    expect(pixels(image).slice(4092)).toEqual([
      [255, 0, 0, 255],
      [0, 255, 0, 255],
      [0, 0, 255, 255],
      [255, 255, 255, 255],
    ]);
  });

  it('keeps what a truncated stream brings, the rest stays transparent', () => {
    const whole = gif({ width: 4, height: 4, global: [RED, GREEN] }, [
      { width: 4, height: 4, indices: Array.from({ length: 16 }, () => 1) },
    ]);
    // Cut inside the LZW data: no block terminator, no trailer.
    const image = decoded(whole.subarray(0, whole.length - 6));
    const seen = pixels(image);
    expect(seen[0]).toEqual([0, 255, 0, 255]);
    expect(seen.at(-1)).toEqual([0, 0, 0, 0]);
  });

  it('a screen of 0 x 0 takes the size of the frame', () => {
    const image = decoded(
      gif({ width: 0, height: 0, global: [RED, GREEN] }, [{ width: 2, height: 1, indices: [1, 0] }]),
    );
    expect([image.width, image.height]).toEqual([2, 1]);
  });

  it('too large before any pixel; damaged without an image or a colour table', () => {
    expect(gifSize(gif({ width: 3000, height: 5, global: [RED] }, []))).toEqual({ width: 3000, height: 5 });
    expect(
      decodeGif(
        gif({ width: 3000, height: 5, global: [RED, GREEN] }, [{ width: 1, height: 1, indices: [0] }]),
        LIMITS,
      ),
    ).toEqual({ kind: 'too_large', width: 3000, height: 5 });
    expect(decodeGif(gif({ width: 2, height: 2, global: [RED] }, []), LIMITS)).toEqual({
      kind: 'damaged',
      reason: 'no_image',
    });
    expect(decodeGif(gif({ width: 1, height: 1 }, [{ width: 1, height: 1, indices: [0] }]), LIMITS)).toEqual({
      kind: 'damaged',
      reason: 'palette',
    });
    expect(gifSize(Buffer.from('GIF90a\0\0\0\0'))).toBeNull();
  });
});
