import { describe, expect, it } from 'vitest';
import { bmpSize, decodeBmp, decodeDib } from './bmp';

const LIMITS = { maxEdge: 1024, maxPixels: 1_000_000 };

interface DibOptions {
  width: number;
  /** Negative: top-down. */
  height: number;
  bpp: number;
  compression?: number;
  colors?: number;
  /** BITMAPV4/V5 (108/124 bytes): the masks live in the header. */
  size?: 40 | 108 | 124;
  masks?: [number, number, number, number];
}

function dibHeader(options: DibOptions): Buffer {
  const size = options.size ?? 40;
  const header = Buffer.alloc(size);
  header.writeUInt32LE(size, 0);
  header.writeInt32LE(options.width, 4);
  header.writeInt32LE(options.height, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(options.bpp, 14);
  header.writeUInt32LE(options.compression ?? 0, 16);
  header.writeUInt32LE(options.colors ?? 0, 32);
  if (size > 40 && options.masks !== undefined)
    options.masks.forEach((mask, i) => header.writeUInt32LE(mask >>> 0, 40 + i * 4));
  return header;
}

/** `BM` file header + DIB header + the rest (masks, palette) + pixels. */
function bmp(header: Buffer, extra: number[], pixels: number[]): Buffer {
  const offset = 14 + header.length + extra.length;
  const file = Buffer.alloc(14);
  file.write('BM', 0, 'latin1');
  file.writeUInt32LE(offset + pixels.length, 2);
  file.writeUInt32LE(offset, 10);
  return Buffer.concat([file, header, Buffer.from(extra), Buffer.from(pixels)]);
}

/** Palette entries as BGRA. */
const paletteOf = (colors: readonly number[][]): number[] =>
  colors.flatMap(([r, g, b]) => [b ?? 0, g ?? 0, r ?? 0, 0]);

function pixels(bytes: Uint8Array, decode = (b: Uint8Array) => decodeBmp(b, LIMITS)): number[][] {
  const result = decode(bytes);
  if (result.kind !== 'ok') throw new Error(JSON.stringify(result));
  const out: number[][] = [];
  for (let at = 0; at < result.image.data.length; at += 4)
    out.push(Array.from(result.image.data.subarray(at, at + 4)));
  return out;
}

describe('decodeBmp (WP-146)', () => {
  it('24 bit, bottom-up, rows padded to 4 bytes', () => {
    // Bottom row first: blue, white; then the top row: red, green. Two bytes of padding each.
    const file = bmp(
      dibHeader({ width: 2, height: 2, bpp: 24 }),
      [],
      [255, 0, 0, 255, 255, 255, 0, 0, 0, 0, 255, 0, 255, 0, 0, 0],
    );
    expect(bmpSize(file)).toEqual({ width: 2, height: 2 });
    expect(pixels(file)).toEqual([
      [255, 0, 0, 255],
      [0, 255, 0, 255],
      [0, 0, 255, 255],
      [255, 255, 255, 255],
    ]);
  });

  it('a negative height is top-down', () => {
    const file = bmp(dibHeader({ width: 1, height: -2, bpp: 24 }), [], [0, 0, 255, 0, 255, 0, 0, 0]);
    expect(pixels(file)).toEqual([
      [255, 0, 0, 255],
      [0, 0, 255, 255],
    ]);
  });

  it('32 bit: alpha from the masks; alpha bytes all 0 mean opaque', () => {
    const masks: [number, number, number, number] = [0x00ff0000, 0x0000ff00, 0x000000ff, 0xff000000];
    const withAlpha = bmp(
      dibHeader({ width: 2, height: 1, bpp: 32, compression: 3, size: 108, masks }),
      [],
      [0, 0, 255, 128, 255, 0, 0, 0],
    );
    expect(pixels(withAlpha)).toEqual([
      [255, 0, 0, 128],
      [0, 0, 255, 0],
    ]);
    const noAlpha = bmp(dibHeader({ width: 2, height: 1, bpp: 32 }), [], [0, 0, 255, 0, 255, 0, 0, 0]);
    expect(pixels(noAlpha)).toEqual([
      [255, 0, 0, 255],
      [0, 0, 255, 255],
    ]);
  });

  it('16 bit: 5-5-5 by default, 5-6-5 by bit fields after a 40-byte header', () => {
    const plain = bmp(dibHeader({ width: 1, height: 1, bpp: 16 }), [], [0x00, 0x7c, 0, 0]);
    expect(pixels(plain)).toEqual([[255, 0, 0, 255]]);
    const masks = [0xf800, 0x07e0, 0x001f].flatMap((mask) => [mask & 0xff, (mask >> 8) & 0xff, 0, 0]);
    const rgb565 = bmp(
      dibHeader({ width: 2, height: 1, bpp: 16, compression: 3 }),
      masks,
      [0xe0, 0x07, 0x1f, 0x00],
    );
    expect(pixels(rgb565)).toEqual([
      [0, 255, 0, 255],
      [0, 0, 255, 255],
    ]);
  });

  it('8, 4 and 1 bit through the palette', () => {
    const colors = [
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
    ];
    const eight = bmp(dibHeader({ width: 3, height: 1, bpp: 8, colors: 3 }), paletteOf(colors), [2, 1, 0, 0]);
    expect(pixels(eight)).toEqual([
      [0, 0, 255, 255],
      [0, 255, 0, 255],
      [255, 0, 0, 255],
    ]);
    const four = bmp(
      dibHeader({ width: 3, height: 1, bpp: 4, colors: 3 }),
      paletteOf(colors),
      [0x12, 0x00, 0, 0],
    );
    expect(pixels(four).map((pixel) => pixel.slice(0, 3))).toEqual([
      [0, 255, 0],
      [0, 0, 255],
      [255, 0, 0],
    ]);
    const one = bmp(
      dibHeader({ width: 3, height: 1, bpp: 1 }),
      paletteOf([
        [0, 0, 0],
        [255, 255, 255],
      ]),
      [0b10100000, 0, 0, 0],
    );
    expect(pixels(one).map((pixel) => pixel[0])).toEqual([255, 0, 255]);
  });

  it('OS/2 core header with three-byte palette entries', () => {
    const header = Buffer.alloc(12);
    header.writeUInt32LE(12, 0);
    header.writeUInt16LE(2, 4);
    header.writeUInt16LE(1, 6);
    header.writeUInt16LE(1, 8);
    header.writeUInt16LE(8, 10);
    const palette = Array.from({ length: 256 }, (_, i) => (i === 1 ? [0, 255, 0] : [0, 0, 0])).flat();
    expect(pixels(bmp(header, palette, [1, 0, 0, 0]))).toEqual([
      [0, 255, 0, 255],
      [0, 0, 0, 255],
    ]);
  });

  it('RLE8: runs, absolute runs, delta (skipped pixels transparent), end of line and of bitmap', () => {
    const colors = [
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
    ];
    // Bottom row: 2 x red, absolute [1, 2, 1], end of line; top row: delta +2, 1 x blue, end of bitmap.
    const stream = [2, 0, 0, 3, 1, 2, 1, 0, 0, 0, 0, 2, 2, 0, 1, 2, 0, 1];
    const file = bmp(
      dibHeader({ width: 5, height: 2, bpp: 8, compression: 1, colors: 3 }),
      paletteOf(colors),
      stream,
    );
    const seen = pixels(file);
    expect(seen.slice(0, 5)).toEqual([
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 255, 255],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ]);
    expect(seen.slice(5)).toEqual([
      [255, 0, 0, 255],
      [255, 0, 0, 255],
      [0, 255, 0, 255],
      [0, 0, 255, 255],
      [0, 255, 0, 255],
    ]);
  });

  it('RLE runs past the row end are skipped without drawing', () => {
    const colors = [
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
    ];
    // Bottom row: 200 x green (2 fit), absolute run of 3 (1 fits after a delta), end of line; top row: blue.
    const stream = [200, 1, 0, 2, 0, 0, 0, 0, 1, 2, 0, 1];
    const file = bmp(
      dibHeader({ width: 2, height: 2, bpp: 8, compression: 1, colors: 3 }),
      paletteOf(colors),
      stream,
    );
    expect(pixels(file)).toEqual([
      [0, 0, 255, 255],
      [0, 0, 0, 0],
      [0, 255, 0, 255],
      [0, 255, 0, 255],
    ]);
    // Many long runs on a 1 x 1 picture: each costs one step, not 255.
    const runs = new Array<number>(200_000).fill(0).map((_, i) => (i % 2 === 0 ? 255 : 1));
    const flood = bmp(
      dibHeader({ width: 1, height: 1, bpp: 8, compression: 1, colors: 3 }),
      paletteOf(colors),
      runs,
    );
    expect(pixels(flood)).toEqual([[0, 255, 0, 255]]);
  });

  it('OS/2 2.x headers of 16 and 64 bytes', () => {
    const short = Buffer.alloc(16);
    short.writeUInt32LE(16, 0);
    short.writeInt32LE(1, 4);
    short.writeInt32LE(1, 8);
    short.writeUInt16LE(1, 12);
    short.writeUInt16LE(24, 14);
    expect(pixels(bmp(short, [], [0, 0, 255, 0]))).toEqual([[255, 0, 0, 255]]);
    const long = Buffer.concat([dibHeader({ width: 1, height: 1, bpp: 24 }), Buffer.alloc(24)]);
    long.writeUInt32LE(64, 0);
    expect(pixels(bmp(long, [], [255, 0, 0, 0]))).toEqual([[0, 0, 255, 255]]);
    long.writeUInt32LE(3, 16);
    expect(decodeBmp(bmp(long, [], [255, 0, 0, 0]), LIMITS)).toEqual({ kind: 'damaged', reason: 'format' });
  });

  it('too large from the header, damaged when cut or of an unknown kind', () => {
    const wide = bmp(dibHeader({ width: 5000, height: 1, bpp: 24 }), [], []);
    expect(decodeBmp(wide, LIMITS)).toEqual({ kind: 'too_large', width: 5000, height: 1 });
    const cut = bmp(dibHeader({ width: 4, height: 4, bpp: 24 }), [], [1, 2, 3]);
    expect(decodeBmp(cut, LIMITS)).toEqual({ kind: 'damaged', reason: 'truncated' });
    const jpegInside = bmp(dibHeader({ width: 1, height: 1, bpp: 24, compression: 4 }), [], [0, 0, 0, 0]);
    expect(decodeBmp(jpegInside, LIMITS)).toEqual({ kind: 'damaged', reason: 'format' });
    expect(decodeBmp(Buffer.from('BMxxxxxxxxxxxxxxxxxxxxxxxxxx'), LIMITS)).toMatchObject({ kind: 'damaged' });
    expect(bmpSize(Buffer.from('no bitmap at all, really'))).toBeNull();
  });

  it('decodeDib of an icon: half the height, the AND mask makes pixels transparent', () => {
    // 2 x 1 colour rows (24 bit, padded) and the mask row (1 bit, padded to 4 bytes): the right pixel masked.
    const dib = Buffer.concat([
      dibHeader({ width: 2, height: 2, bpp: 24 }),
      Buffer.from([0, 0, 255, 0, 255, 0, 0, 0, 0b01000000, 0, 0, 0]),
    ]);
    expect(pixels(dib, (b) => decodeDib(b, LIMITS, { icon: true }))).toEqual([
      [255, 0, 0, 255],
      [0, 255, 0, 0],
    ]);
  });
});
