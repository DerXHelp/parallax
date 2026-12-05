import { describe, expect, it } from 'vitest';
import { FOLDER_IMAGE_EDGE_PX, FOLDER_IMAGE_MAX_BYTES } from '@shared/model';
import { decodePng, encodePng, type RgbaImage } from '../lib/png';
import {
  SETUP_PICTURE_INPUT_MAX_EDGE_PX,
  SETUP_PICTURE_INPUT_MAX_PIXELS,
  prepareFolderPicture,
} from './picture';

function picture(width: number, height: number, paint: (x: number, y: number) => number[]): Buffer {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data.set(paint(x, y), (y * width + x) * 4);
  }
  return encodePng({ width, height, data });
}

async function stored(bytes: Uint8Array): Promise<RgbaImage> {
  const result = await prepareFolderPicture(bytes);
  if (result.kind !== 'ok') throw new Error(result.kind);
  const decoded = decodePng(result.png, { maxEdge: FOLDER_IMAGE_EDGE_PX });
  if (decoded.kind !== 'ok') throw new Error(decoded.kind);
  return decoded.image;
}

describe('prepareFolderPicture (WP-146)', () => {
  it('shrinks a large picture to the stored edge, aspect ratio kept', async () => {
    const result = await prepareFolderPicture(picture(1024, 512, () => [10, 20, 30, 255]));
    expect(result).toMatchObject({
      kind: 'ok',
      width: 256,
      height: 128,
      format: 'png',
      source: { width: 1024, height: 512 },
    });
    expect(
      Array.from((await stored(picture(1024, 512, () => [10, 20, 30, 255]))).data.subarray(0, 4)),
    ).toEqual([10, 20, 30, 255]);
  });

  it('keeps the pixels of a picture that fits; enlarges a favicon with hard edges', async () => {
    const paint = (x: number, y: number): number[] => [x, y, (x * y) & 0xff, 255 - x];
    const fits = await stored(picture(200, 100, paint));
    expect([fits.width, fits.height]).toEqual([200, 100]);
    expect(Array.from(fits.data.subarray((50 * 200 + 120) * 4, (50 * 200 + 120) * 4 + 4))).toEqual(
      paint(120, 50),
    );
    const favicon = await stored(
      picture(16, 16, (x, y) => ((x + y) % 2 === 0 ? [0, 0, 0, 255] : [255, 255, 255, 255])),
    );
    expect([favicon.width, favicon.height]).toEqual([256, 256]);
    // Block (1, 0) is white throughout, no blur at its border.
    for (const [x, y] of [
      [16, 0],
      [31, 15],
    ] as const)
      expect(Array.from(favicon.data.subarray((y * 256 + x) * 4, (y * 256 + x) * 4 + 4))).toEqual([
        255, 255, 255, 255,
      ]);
  });

  it('noise at the largest input still fits the stored byte limit', async () => {
    let seed = 7;
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed & 0xff;
    };
    const result = await prepareFolderPicture(
      picture(600, 600, () => [random(), random(), random(), random()]),
    );
    expect(result.kind).toBe('ok');
    expect(result.kind === 'ok' ? result.png.length : Infinity).toBeLessThanOrEqual(FOLDER_IMAGE_MAX_BYTES);
  });

  it('an SVG is drawn straight at the stored size: a small one grows sharp, not in blocks', async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="7" fill="#0a0"/></svg>',
    );
    const result = await prepareFolderPicture(svg, { svgFonts: () => Promise.resolve(null) });
    expect(result).toMatchObject({ kind: 'ok', format: 'svg', width: 256, height: 256 });
    const image = await stored(svg);
    // The antialiased rim is a few pixels wide at 256 px – an enlarged 16-px raster would have 16-px steps.
    const alphas = Array.from({ length: 128 }, (_, x) => image.data[(40 * 256 + x) * 4 + 3] ?? 0);
    const partial = alphas.filter((alpha) => alpha > 0 && alpha < 255);
    expect(partial.length).toBeGreaterThan(0);
    expect(partial.length).toBeLessThan(4);
  });

  it('an SVG sliver ends at the stored size like any wide picture', async () => {
    const sliver = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="3000" height="1"><rect width="3000" height="1" fill="#f00"/></svg>',
    );
    expect(await prepareFolderPicture(sliver)).toMatchObject({
      kind: 'ok',
      format: 'svg',
      width: 256,
      height: 1,
    });
  });

  it('a GIF, BMP or ICO goes the same way', async () => {
    // A 1 x 1 GIF in red.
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
    expect(await prepareFolderPicture(gif)).toMatchObject({
      kind: 'ok',
      format: 'gif',
      width: 256,
      height: 256,
    });
    expect(Array.from((await stored(gif)).data.subarray(0, 4))).toEqual([255, 0, 0, 255]);
  });

  it('refuses what is in no known format, too large or damaged', async () => {
    expect(await prepareFolderPicture(Buffer.from('plain text'))).toEqual({ kind: 'unknown_format' });
    const wide = SETUP_PICTURE_INPUT_MAX_EDGE_PX + 1;
    expect(await prepareFolderPicture(picture(wide, 1, () => [0, 0, 0, 255]))).toEqual({
      kind: 'too_large',
      width: wide,
      height: 1,
    });
    const side = Math.ceil(Math.sqrt(SETUP_PICTURE_INPUT_MAX_PIXELS + 1));
    const header = picture(1, 1, () => [0, 0, 0, 255]);
    header.writeUInt32BE(side, 16);
    header.writeUInt32BE(side, 20);
    expect(await prepareFolderPicture(header)).toMatchObject({
      kind: expect.stringMatching(/too_large|damaged/) as unknown,
    });
    expect(await prepareFolderPicture(picture(8, 8, () => [0, 0, 0, 255]).subarray(0, 45))).toMatchObject({
      kind: 'damaged',
    });
  });
});
