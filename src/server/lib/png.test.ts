import { crc32, deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { FAKE_SHOT_HEIGHT, FAKE_SHOT_PNG_BASE64, FAKE_SHOT_WIDTH } from '../backend/fake/image';
import { decodePng, encodePng, type RgbaImage } from './png';

/** One chunk with its CRC. */
function chunk(name: string, data: Uint8Array): Buffer {
  const type = Buffer.from(name, 'latin1');
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  type.copy(out, 4);
  out.set(data, 8);
  out.writeUInt32BE(crc32(data, crc32(type)), 8 + data.length);
  return out;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function ihdr(width: number, height: number, depth: number, colorType: number, interlace = 0): Buffer {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0);
  data.writeUInt32BE(height, 4);
  data[8] = depth;
  data[9] = colorType;
  data[12] = interlace;
  return chunk('IHDR', data);
}

/** A PNG from raw scanlines (each already with its filter byte) and extra chunks before IDAT. */
function build(header: Buffer, scanlines: Uint8Array, extra: Buffer[] = []): Buffer {
  return Buffer.concat([
    SIGNATURE,
    header,
    ...extra,
    chunk('IDAT', deflateSync(scanlines)),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

/** Rows with filter 0. */
function rows(...lines: number[][]): Uint8Array {
  return Uint8Array.from(lines.flatMap((line) => [0, ...line]));
}

function decoded(bytes: Uint8Array): RgbaImage {
  const result = decodePng(bytes, { maxEdge: 4096 });
  if (result.kind !== 'ok') throw new Error(`not decoded: ${JSON.stringify(result)}`);
  return result.image;
}

const pixel = (image: RgbaImage, x: number, y: number): number[] =>
  Array.from(image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4));

/** A deterministic picture with colour, gradients and every kind of alpha. */
function sample(width: number, height: number, alpha = true): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      data[at] = (x * 37 + y * 11) & 0xff;
      data[at + 1] = (x * 5 + y * 53) & 0xff;
      data[at + 2] = (x * y * 7) & 0xff;
      data[at + 3] = alpha ? (x * 29 + y * 3) & 0xff : 255;
    }
  }
  return { width, height, data };
}

describe('png (WP-146)', () => {
  it('reads a PNG of another encoder (the fake screenshot)', () => {
    const image = decoded(Buffer.from(FAKE_SHOT_PNG_BASE64, 'base64'));
    expect([image.width, image.height]).toEqual([FAKE_SHOT_WIDTH, FAKE_SHOT_HEIGHT]);
    // Opaque throughout; a dark title bar above a lighter window.
    expect(image.data.filter((_, i) => i % 4 === 3).every((a) => a === 255)).toBe(true);
    const top = pixel(image, 12, 0);
    const body = pixel(image, 2, FAKE_SHOT_HEIGHT - 2);
    expect((top[0] ?? 0) + (top[1] ?? 0)).toBeLessThan((body[0] ?? 0) + (body[1] ?? 0));
  });

  it('round trip: RGBA with every alpha; opaque pictures become RGB', () => {
    const rgba = sample(37, 23);
    const encoded = encodePng(rgba);
    expect(encoded[25]).toBe(6);
    expect(decoded(encoded)).toEqual(rgba);
    const opaque = sample(64, 17, false);
    const rgb = encodePng(opaque);
    expect(rgb[25]).toBe(2);
    expect(decoded(rgb)).toEqual(opaque);
    // Gradients compress with filters: far below the raw size.
    const gradient: RgbaImage = { width: 256, height: 256, data: new Uint8Array(256 * 256 * 4) };
    for (let i = 0; i < 256 * 256; i += 1) gradient.data.set([i & 0xff, i >> 8, 128, 255], i * 4);
    expect(encodePng(gradient).length).toBeLessThan(5000);
    expect(decoded(encodePng(gradient))).toEqual(gradient);
  });

  it('grey with 1 bit across byte borders, 16 bit with a transparent value', () => {
    const one = decoded(build(ihdr(10, 1, 1, 0), rows([0b10110000, 0b01000000])));
    expect(Array.from({ length: 10 }, (_, x) => pixel(one, x, 0)[0])).toEqual([
      255, 0, 255, 255, 0, 0, 0, 0, 0, 255,
    ]);
    const trns = Buffer.alloc(2);
    trns.writeUInt16BE(0x1234, 0);
    const sixteen = decoded(build(ihdr(2, 1, 16, 0), rows([0x80, 0x80, 0x12, 0x34]), [chunk('tRNS', trns)]));
    expect(pixel(sixteen, 0, 0)).toEqual([128, 128, 128, 255]);
    expect(pixel(sixteen, 1, 0)[3]).toBe(0);
  });

  it('palette with 4 bit and partial transparency; grey + alpha; RGB with 16 bit', () => {
    const palette = chunk('PLTE', Uint8Array.from([255, 0, 0, 0, 255, 0, 0, 0, 255]));
    const alpha = chunk('tRNS', Uint8Array.from([0, 128]));
    const indexed = decoded(build(ihdr(3, 1, 4, 3), rows([0x01, 0x20]), [palette, alpha]));
    expect([pixel(indexed, 0, 0), pixel(indexed, 1, 0), pixel(indexed, 2, 0)]).toEqual([
      [255, 0, 0, 0],
      [0, 255, 0, 128],
      [0, 0, 255, 255],
    ]);
    const greyAlpha = decoded(build(ihdr(1, 1, 8, 4), rows([90, 33])));
    expect(pixel(greyAlpha, 0, 0)).toEqual([90, 90, 90, 33]);
    const deep = decoded(build(ihdr(1, 1, 16, 2), rows([0xff, 0xff, 0x00, 0x00, 0x7f, 0xff])));
    expect(pixel(deep, 0, 0)).toEqual([255, 0, 127, 255]);
    // An index beyond the palette is damage, not a crash.
    expect(decodePng(build(ihdr(1, 1, 8, 3), rows([7]), [palette]), { maxEdge: 10 })).toEqual({
      kind: 'damaged',
      reason: 'palette',
    });
  });

  it('Adam7 interlacing gives the same pixels', () => {
    const image = sample(11, 9);
    const passes = [
      [0, 0, 8, 8],
      [4, 0, 8, 8],
      [0, 4, 4, 8],
      [2, 0, 4, 4],
      [0, 2, 2, 4],
      [1, 0, 2, 2],
      [0, 1, 1, 2],
    ] as const;
    const lines: number[][] = [];
    for (const [x0, y0, dx, dy] of passes) {
      for (let y = y0; y < image.height; y += dy) {
        const line: number[] = [];
        for (let x = x0; x < image.width; x += dx) line.push(...pixel(image, x, y));
        if (line.length > 0) lines.push(line);
      }
    }
    expect(decoded(build(ihdr(11, 9, 8, 6, 1), rows(...lines)))).toEqual(image);
  });

  it('safe against hostile files: size first, exact inflate, CRCs, critical chunks', () => {
    expect(decodePng(Buffer.from('GIF89a'), { maxEdge: 10 })).toEqual({ kind: 'not_png' });
    // Far too large: refused from the header, the pixel data is never touched.
    const huge = Buffer.concat([SIGNATURE, ihdr(100_000, 100_000, 8, 6), chunk('IDAT', Uint8Array.of(1))]);
    expect(decodePng(huge, { maxEdge: 2048 })).toEqual({
      kind: 'too_large',
      width: 100_000,
      height: 100_000,
    });
    const good = build(ihdr(2, 2, 8, 0), rows([1, 2], [3, 4]));
    expect(decoded(good).width).toBe(2);
    const flipped = Buffer.from(good);
    flipped[good.length - 20] = (flipped[good.length - 20] ?? 0) ^ 0xff;
    expect(decodePng(flipped, { maxEdge: 10 })).toEqual({ kind: 'damaged', reason: 'crc' });
    expect(decodePng(good.subarray(0, 40), { maxEdge: 10 })).toEqual({
      kind: 'damaged',
      reason: 'truncated',
    });
    // A zip bomb: more data than the header promises.
    const bomb = build(ihdr(2, 2, 8, 0), new Uint8Array(1_000_000));
    expect(decodePng(bomb, { maxEdge: 10 })).toEqual({ kind: 'damaged', reason: 'data' });
    expect(decodePng(build(ihdr(2, 1, 8, 0), Uint8Array.of(9, 1, 2)), { maxEdge: 10 })).toEqual({
      kind: 'damaged',
      reason: 'filter',
    });
    expect(decodePng(build(ihdr(1, 1, 3, 0), rows([0])), { maxEdge: 10 })).toEqual({
      kind: 'damaged',
      reason: 'format',
    });
    const unknownCritical = build(ihdr(1, 1, 8, 0), rows([5]), [chunk('ABCD', new Uint8Array(1))]);
    expect(decodePng(unknownCritical, { maxEdge: 10 })).toEqual({ kind: 'damaged', reason: 'chunk' });
    const text = build(ihdr(1, 1, 8, 0), rows([5]), [chunk('tEXt', Buffer.from('Comment\0hi'))]);
    expect(pixel(decoded(text), 0, 0)).toEqual([5, 5, 5, 255]);
    const noData = Buffer.concat([SIGNATURE, ihdr(1, 1, 8, 0), chunk('IEND', new Uint8Array(0))]);
    expect(decodePng(noData, { maxEdge: 10 })).toEqual({ kind: 'damaged', reason: 'data' });
  });
});
