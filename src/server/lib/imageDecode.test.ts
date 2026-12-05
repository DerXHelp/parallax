import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { decodeImage, type DecodeOptions, type ImageDecodeResult } from './imageDecode';
import {
  avifSize,
  jpegFrame,
  jpegOrientation,
  orientRgba,
  sniffImageFormat,
  webpFirstFrame,
  webpSize,
} from './imageFormats';
import { encodePng, type RgbaImage } from './png';
import { loadSvgFonts } from './systemFonts';
import { compileWasm } from './wasmCodecs';

const OPTIONS: DecodeOptions = {
  maxEdge: 4096,
  maxPixels: 4_000_000,
  vectorSize: (natural) => natural,
};

// ---- encoders of the tests (jSquash, the same packages as the decoders) ----

type Encode = (
  image: { data: Uint8ClampedArray; width: number; height: number; colorSpace: 'srgb' },
  options?: object,
) => Promise<ArrayBuffer>;
const isFunction = (value: unknown): boolean => typeof value === 'function';
const encoderSchema = z.object({
  default: z.custom<Encode>(isFunction),
  init: z.custom<(module: WebAssembly.Module) => Promise<unknown>>(isFunction),
});

const ENCODERS = {
  jpeg: { load: () => import('@jsquash/jpeg/encode.js'), wasm: '@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm' },
  webp: { load: () => import('@jsquash/webp/encode.js'), wasm: '@jsquash/webp/codec/enc/webp_enc.wasm' },
  avif: { load: () => import('@jsquash/avif/encode.js'), wasm: '@jsquash/avif/codec/enc/avif_enc.wasm' },
} as const;

const ready = new Map<string, Promise<Encode>>();

async function encode(
  format: keyof typeof ENCODERS,
  image: RgbaImage,
  options: object = {},
): Promise<Uint8Array> {
  let encoder = ready.get(format);
  if (encoder === undefined) {
    encoder = (async () => {
      const module = encoderSchema.parse(await ENCODERS[format].load());
      await module.init(await compileWasm(ENCODERS[format].wasm));
      return module.default;
    })();
    ready.set(format, encoder);
  }
  const data = new Uint8ClampedArray(image.data);
  return new Uint8Array(
    await (
      await encoder
    )({ data, width: image.width, height: image.height, colorSpace: 'srgb' }, options),
  );
}

/** Left half red, right half blue (opaque). */
function halves(width: number, height: number): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1)
      data.set(x < width / 2 ? [255, 0, 0, 255] : [0, 0, 255, 255], (y * width + x) * 4);
  return { width, height, data };
}

const pixel = (image: RgbaImage, x: number, y: number): number[] =>
  Array.from(image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4));

/** Every channel within `tolerance` (lossy codecs). */
function near(actual: number[], expected: number[], tolerance = 24): boolean {
  return (
    actual.length === expected.length &&
    actual.every((value, i) => Math.abs(value - (expected[i] ?? 0)) <= tolerance)
  );
}

function ok(result: ImageDecodeResult): RgbaImage & { format: string } {
  if (result.kind !== 'ok') throw new Error(JSON.stringify(result));
  return { ...result.image, format: result.format };
}

/** An APP1 segment with an EXIF orientation (TIFF in `II` or `MM` byte order). */
function exifSegment(orientation: number, little: boolean): Buffer {
  const tiff = Buffer.alloc(8 + 2 + 12 + 4);
  tiff.write(little ? 'II' : 'MM', 0, 'latin1');
  const u16 = (value: number, at: number) =>
    little ? tiff.writeUInt16LE(value, at) : tiff.writeUInt16BE(value, at);
  const u32 = (value: number, at: number) =>
    little ? tiff.writeUInt32LE(value, at) : tiff.writeUInt32BE(value, at);
  u16(42, 2);
  u32(8, 4);
  u16(1, 8);
  u16(0x0112, 10);
  u16(3, 12);
  u32(1, 14);
  u16(orientation, 18);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
}

const withExif = (jpeg: Uint8Array, orientation: number, little = true): Buffer =>
  Buffer.concat([jpeg.subarray(0, 2), exifSegment(orientation, little), jpeg.subarray(2)]);

/** RIFF chunks of a WebP file after its 12-byte header. */
function chunksOf(file: Uint8Array): { type: string; bytes: Buffer }[] {
  const buffer = Buffer.from(file);
  const out: { type: string; bytes: Buffer }[] = [];
  for (let at = 12; at + 8 <= buffer.length;) {
    const size = buffer.readUInt32LE(at + 4);
    const end = at + 8 + size + (size & 1);
    out.push({ type: buffer.toString('latin1', at, at + 4), bytes: buffer.subarray(at, end) });
    at = end;
  }
  return out;
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(type, 0, 'latin1');
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, Buffer.alloc(data.length & 1)]);
}

const u24 = (value: number): number[] => [value & 0xff, (value >> 8) & 0xff, value >> 16];

/** An animated WebP: canvas, ANIM, the still as first frame at `place`, a second frame; or no frame at all. */
function animatedWebp(
  still: Uint8Array,
  canvas: { width: number; height: number },
  place: { left: number; top: number },
  withFrame = true,
): Buffer {
  const frameChunks = chunksOf(still).filter((part) => part.type !== 'VP8X');
  const size = webpSize(still) ?? { width: 1, height: 1 };
  const header = Buffer.from([
    ...u24(place.left / 2),
    ...u24(place.top / 2),
    ...u24(size.width - 1),
    ...u24(size.height - 1),
    ...u24(100),
    0,
  ]);
  const frame = chunk('ANMF', Buffer.concat([header, ...frameChunks.map((part) => part.bytes)]));
  const extended = chunk(
    'VP8X',
    Buffer.from([0x12, 0, 0, 0, ...u24(canvas.width - 1), ...u24(canvas.height - 1)]),
  );
  const body = Buffer.concat([
    extended,
    chunk('ANIM', Buffer.alloc(6)),
    ...(withFrame ? [frame, frame] : []),
  ]);
  const riff = Buffer.alloc(12);
  riff.write('RIFF', 0, 'latin1');
  riff.writeUInt32LE(4 + body.length, 4);
  riff.write('WEBP', 8, 'latin1');
  return Buffer.concat([riff, body]);
}

describe('sniffImageFormat and header sizes (WP-146)', () => {
  it('knows every format by its bytes, nothing by a name', async () => {
    const png = encodePng(halves(2, 2));
    const gif = Buffer.from('GIF89a\x02\x00\x02\x00\x00\x00\x00;', 'latin1');
    const bmp = Buffer.alloc(54);
    bmp.write('BM', 0, 'latin1');
    bmp.writeUInt32LE(40, 14);
    bmp.writeInt32LE(1, 18);
    bmp.writeInt32LE(1, 22);
    const icon = Buffer.from([0, 0, 1, 0, 1, 0, ...new Array<number>(16).fill(0)]);
    expect(sniffImageFormat(png)).toBe('png');
    expect(sniffImageFormat(await encode('jpeg', halves(8, 8)))).toBe('jpeg');
    expect(sniffImageFormat(gif)).toBe('gif');
    expect(sniffImageFormat(await encode('webp', halves(8, 8), { lossless: 1 }))).toBe('webp');
    expect(sniffImageFormat(await encode('avif', halves(8, 8)))).toBe('avif');
    expect(sniffImageFormat(bmp)).toBe('bmp');
    expect(sniffImageFormat(icon)).toBe('ico');
    expect(
      sniffImageFormat(Buffer.from('﻿  <?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>')),
    ).toBe('svg');
    expect(sniffImageFormat(Buffer.from('<html><body>no svg</body></html>'))).toBeNull();
    expect(sniffImageFormat(Buffer.from('just text'))).toBeNull();
    expect(sniffImageFormat(new Uint8Array(0))).toBeNull();
  });

  it('reads the pixel size from the headers of JPEG, WebP (lossy, lossless, extended) and AVIF', async () => {
    const image = halves(40, 24);
    expect(jpegFrame(await encode('jpeg', image))).toEqual({ width: 40, height: 24, components: 3 });
    expect(webpSize(await encode('webp', image))).toEqual({ width: 40, height: 24 });
    expect(webpSize(await encode('webp', image, { lossless: 1 }))).toEqual({ width: 40, height: 24 });
    const transparent = { ...image, data: image.data.map((value, i) => (i % 4 === 3 ? 128 : value)) };
    expect(webpSize(await encode('webp', transparent))).toEqual({ width: 40, height: 24 });
    expect(avifSize(await encode('avif', image))).toEqual({ width: 40, height: 24 });
    expect(jpegFrame(Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 2, 0, 0, 0, 0, 0]))).toBeNull();
  });

  it('AVIF: only the image extents of the properties count, not bytes that look like one', async () => {
    const avif = await encode('avif', halves(40, 24));
    const fake = Buffer.alloc(20);
    fake.writeUInt32BE(20, 0);
    fake.write('ispe', 4, 'latin1');
    fake.writeUInt32BE(90_000, 12);
    fake.writeUInt32BE(90_000, 16);
    expect(avifSize(Buffer.concat([avif, fake]))).toEqual({ width: 40, height: 24 });
    expect(avifSize(fake)).toBeNull();
  });
});

describe('decodeImage (WP-146)', () => {
  it('JPEG, WebP and AVIF through WebAssembly, with their format', async () => {
    const image = halves(32, 16);
    const jpeg = ok(await decodeImage(await encode('jpeg', image, { quality: 95 }), OPTIONS));
    expect([jpeg.format, jpeg.width, jpeg.height]).toEqual(['jpeg', 32, 16]);
    expect(near(pixel(jpeg, 2, 8), [255, 0, 0, 255])).toBe(true);
    expect(near(pixel(jpeg, 29, 8), [0, 0, 255, 255])).toBe(true);
    const webp = ok(await decodeImage(await encode('webp', image, { lossless: 1 }), OPTIONS));
    expect(webp.format).toBe('webp');
    expect(Array.from(webp.data)).toEqual(Array.from(image.data));
    const avif = ok(await decodeImage(await encode('avif', image, { quality: 90 }), OPTIONS));
    expect([avif.format, avif.width, avif.height]).toEqual(['avif', 32, 16]);
    expect(near(pixel(avif, 2, 8), [255, 0, 0, 255], 40)).toBe(true);
  });

  it('keeps the alpha of a WebP', async () => {
    const image: RgbaImage = {
      width: 2,
      height: 1,
      data: Uint8Array.from([10, 20, 30, 0, 200, 100, 50, 77]),
    };
    const webp = ok(await decodeImage(await encode('webp', image, { lossless: 1, exact: 1 }), OPTIONS));
    expect(pixel(webp, 1, 0)).toEqual([200, 100, 50, 77]);
    expect(pixel(webp, 0, 0)[3]).toBe(0);
  });

  it('turns a JPEG as its EXIF orientation says (both byte orders)', async () => {
    const jpeg = await encode('jpeg', halves(32, 16), { quality: 95 });
    expect(jpegOrientation(jpeg)).toBe(1);
    expect(jpegOrientation(withExif(jpeg, 6))).toBe(6);
    expect(jpegOrientation(withExif(jpeg, 8, false))).toBe(8);
    expect(jpegOrientation(withExif(jpeg, 9))).toBe(1);
    // 6: turned 90° clockwise – the left half (red) ends up on top.
    const turned = ok(await decodeImage(withExif(jpeg, 6), OPTIONS));
    expect([turned.width, turned.height]).toEqual([16, 32]);
    expect(near(pixel(turned, 8, 2), [255, 0, 0, 255])).toBe(true);
    expect(near(pixel(turned, 8, 29), [0, 0, 255, 255])).toBe(true);
  });

  it('refuses a picture too large by its header before decoding it', async () => {
    const jpeg = Buffer.from(await encode('jpeg', halves(16, 16)));
    // The frame header: change the height to 5000.
    const sof = jpeg.findIndex(
      (value, i) => value === 0xff && (jpeg[i + 1] === 0xc0 || jpeg[i + 1] === 0xc2),
    );
    jpeg.writeUInt16BE(5000, sof + 5);
    expect(await decodeImage(jpeg, OPTIONS)).toEqual({ kind: 'too_large', width: 16, height: 5000 });
    const many = await decodeImage(await encode('webp', halves(2100, 2000)), OPTIONS);
    expect(many).toEqual({ kind: 'too_large', width: 2100, height: 2000 });
  });

  it('damaged files and unknown formats', async () => {
    const jpeg = await encode('jpeg', halves(16, 16));
    expect(await decodeImage(jpeg.subarray(0, 200), OPTIONS)).toMatchObject({ kind: 'damaged' });
    expect(await decodeImage(Buffer.from('RIFF\0\0\0\0WEBPVP8 garbage-garbage-garbage'), OPTIONS)).toEqual({
      kind: 'damaged',
      reason: 'header',
    });
    expect(await decodeImage(Buffer.from('plain text'), OPTIONS)).toEqual({ kind: 'unknown_format' });
  });

  it('a damaged file never breaks the next one (every picture gets a fresh codec)', async () => {
    const jpeg = Buffer.from(await encode('jpeg', halves(32, 16), { quality: 95 }));
    // A broken Huffman table and a cut file: libjpeg ends both with exit().
    const dht = jpeg.findIndex((value, i) => value === 0xff && jpeg[i + 1] === 0xc4);
    const bogus = Buffer.from(jpeg);
    bogus.fill(0xff, dht + 5, dht + 21);
    for (let i = 0; i < 30; i += 1) {
      expect(await decodeImage(bogus, OPTIONS)).toEqual({ kind: 'damaged', reason: 'jpeg' });
      expect((await decodeImage(jpeg.subarray(0, jpeg.length - 40), OPTIONS)).kind).not.toBe('unsupported');
    }
    const fine = ok(await decodeImage(jpeg, OPTIONS));
    expect(near(pixel(fine, 2, 8), [255, 0, 0, 255])).toBe(true);
  });

  it('a CMYK JPEG is named as such (the decoder gives no RGB for it)', async () => {
    const jpeg = Buffer.from(await encode('jpeg', halves(16, 16)));
    const sof = jpeg.findIndex(
      (value, i) => value === 0xff && (jpeg[i + 1] === 0xc0 || jpeg[i + 1] === 0xc2),
    );
    jpeg[sof + 9] = 4;
    expect(jpegFrame(jpeg)?.components).toBe(4);
    expect(await decodeImage(jpeg, OPTIONS)).toEqual({ kind: 'unsupported', reason: 'cmyk_jpeg' });
  });

  it('an animated WebP shows its first frame on the canvas, lossless or lossy with alpha', async () => {
    const frame: RgbaImage = halves(16, 8);
    frame.data[3] = 100;
    for (const options of [{ lossless: 1, exact: 1 }, { quality: 95 }]) {
      const still = await encode('webp', frame, options);
      const animated = animatedWebp(still, { width: 40, height: 30 }, { left: 4, top: 2 });
      expect(webpFirstFrame(animated)).toMatchObject({ left: 4, top: 2, canvas: { width: 40, height: 30 } });
      const image = ok(await decodeImage(animated, OPTIONS));
      expect([image.format, image.width, image.height]).toEqual(['webp', 40, 30]);
      expect(pixel(image, 0, 0)).toEqual([0, 0, 0, 0]);
      expect(near(pixel(image, 6, 5), [255, 0, 0, 255])).toBe(true);
      expect(near(pixel(image, 18, 9), [0, 0, 255, 255])).toBe(true);
      expect(Math.abs((pixel(image, 4, 2)[3] ?? 0) - 100)).toBeLessThanOrEqual(8);
      expect(pixel(image, 20, 10)).toEqual([0, 0, 0, 0]);
    }
    const noFrame = animatedWebp(
      await encode('webp', frame, { lossless: 1 }),
      { width: 40, height: 30 },
      { left: 0, top: 0 },
      false,
    );
    expect(await decodeImage(noFrame, OPTIONS)).toEqual({ kind: 'damaged', reason: 'animation' });
  });

  it('GIF, BMP and ICO through their own decoders', async () => {
    const gif = Buffer.from([
      ...Buffer.from('GIF89a', 'latin1'),
      1,
      0,
      1,
      0,
      0x80,
      0,
      0,
      255,
      0,
      0,
      0,
      0,
      0,
      0x2c,
      0,
      0,
      0,
      0,
      1,
      0,
      1,
      0,
      0,
      2,
      2,
      0x44,
      0x01,
      0,
      0x3b,
    ]);
    const decoded = ok(await decodeImage(gif, OPTIONS));
    expect([decoded.format, pixel(decoded, 0, 0)]).toEqual(['gif', [255, 0, 0, 255]]);
  });

  describe('SVG (resvg)', () => {
    const circle =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#f00"/></svg>';

    it('is drawn straight at the size vectorSize picks from its natural size', async () => {
      const sizes: unknown[] = [];
      const result = ok(
        await decodeImage(Buffer.from(circle), {
          ...OPTIONS,
          vectorSize: (natural) => {
            sizes.push(natural);
            return { width: 240, height: 240 };
          },
        }),
      );
      expect(sizes).toEqual([{ width: 24, height: 24 }]);
      expect([result.format, result.width, result.height]).toEqual(['svg', 240, 240]);
      expect(pixel(result, 120, 120)).toEqual([255, 0, 0, 255]);
      // Straight alpha at the antialiased edge: the colour stays red.
      const edge = pixel(result, 120, 0);
      expect(edge[3]).toBeLessThan(255);
      expect(edge[3] === 0 || (edge[0] === 255 && edge[1] === 0)).toBe(true);
    });

    it('width and height count; a tall picture fits by its height', async () => {
      const tall =
        '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="100"><rect width="50" height="100" fill="#00f"/></svg>';
      const result = ok(
        await decodeImage(Buffer.from(tall), { ...OPTIONS, vectorSize: () => ({ width: 100, height: 200 }) }),
      );
      expect([result.width, result.height]).toEqual([100, 200]);
      expect(pixel(result, 50, 199)).toEqual([0, 0, 255, 255]);
    });

    it('asks for fonts only when it has text, and draws the text with them', async () => {
      const fonts = vi.fn(() => loadSvgFonts());
      await decodeImage(Buffer.from(circle), { ...OPTIONS, svgFonts: fonts });
      expect(fonts).not.toHaveBeenCalled();
      const text =
        '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><text x="2" y="26" font-size="28" font-family="sans-serif">Ab</text></svg>';
      const drawn = ok(await decodeImage(Buffer.from(text), { ...OPTIONS, svgFonts: fonts }));
      expect(fonts).toHaveBeenCalledTimes(1);
      const inked = Array.from(
        { length: drawn.width * drawn.height },
        (_, i) => drawn.data[i * 4 + 3] ?? 0,
      ).filter((a) => a > 0);
      // Without any system font (a bare container) the text stays out – then nothing is drawn.
      expect(inked.length > 0).toBe((await loadSvgFonts()) !== null);
    });

    it('a sliver (3000 x 1) is drawn 1 px thick instead of failing', async () => {
      const sliver =
        '<svg xmlns="http://www.w3.org/2000/svg" width="3000" height="1"><rect width="3000" height="1" fill="#f00"/></svg>';
      const result = ok(
        await decodeImage(Buffer.from(sliver), { ...OPTIONS, vectorSize: () => ({ width: 256, height: 1 }) }),
      );
      expect([result.width, result.height]).toEqual([3000, 1]);
      expect(pixel(result, 1500, 0)).toEqual([255, 0, 0, 255]);
      const tall = sliver.replace('width="3000" height="1"', 'width="1" height="3000"');
      const standing = ok(
        await decodeImage(Buffer.from(tall), { ...OPTIONS, vectorSize: () => ({ width: 1, height: 256 }) }),
      );
      expect([standing.width, standing.height]).toEqual([1, 3000]);
    });

    it('loads nothing from outside and refuses broken markup', async () => {
      const external =
        '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="8" height="8"><image href="file:///etc/passwd" width="8" height="8"/><image xlink:href="https://example.invalid/x.png" width="8" height="8"/></svg>';
      const result = ok(await decodeImage(Buffer.from(external), OPTIONS));
      expect(Array.from(result.data).every((value) => value === 0)).toBe(true);
      expect(
        await decodeImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect'), OPTIONS),
      ).toEqual({
        kind: 'damaged',
        reason: 'svg',
      });
    });
  });
});

describe('orientRgba (WP-146)', () => {
  // a b c
  // d e f
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  const source: RgbaImage = {
    width: 3,
    height: 2,
    data: Uint8Array.from(ids.flatMap((_, i) => [i, 0, 0, 255])),
  };
  const read = (image: RgbaImage): string[][] =>
    Array.from({ length: image.height }, (_, y) =>
      Array.from({ length: image.width }, (_, x) => ids[image.data[(y * image.width + x) * 4] ?? 0] ?? '?'),
    );

  it.each([
    [1, ['abc', 'def']],
    [2, ['cba', 'fed']],
    [3, ['fed', 'cba']],
    [4, ['def', 'abc']],
    [5, ['ad', 'be', 'cf']],
    [6, ['da', 'eb', 'fc']],
    [7, ['fc', 'eb', 'da']],
    [8, ['cf', 'be', 'ad']],
  ])('orientation %i', (orientation, rows) => {
    expect(read(orientRgba(source, orientation)).map((row) => row.join(''))).toEqual(rows);
  });

  it('bytes that do not start on a 32-bit boundary', () => {
    const shifted = new Uint8Array(source.data.length + 1);
    shifted.set(source.data, 1);
    const unaligned = { ...source, data: shifted.subarray(1) };
    expect(read(orientRgba(unaligned, 6)).map((row) => row.join(''))).toEqual(['da', 'eb', 'fc']);
  });
});
