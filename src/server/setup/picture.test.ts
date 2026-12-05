import { describe, expect, it } from 'vitest';
import { FOLDER_IMAGE_EDGE_PX, FOLDER_IMAGE_MAX_BYTES } from '@shared/model';
import { decodePng, encodePng, type RgbaImage } from '../lib/png';
import { SETUP_PICTURE_INPUT_MAX_EDGE_PX, prepareFolderPicture } from './picture';

function picture(width: number, height: number, paint: (x: number, y: number) => number[]): Buffer {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data.set(paint(x, y), (y * width + x) * 4);
  }
  return encodePng({ width, height, data });
}

function stored(bytes: Uint8Array): RgbaImage {
  const result = prepareFolderPicture(bytes);
  if (result.kind !== 'ok') throw new Error(result.kind);
  const decoded = decodePng(result.png, { maxEdge: FOLDER_IMAGE_EDGE_PX });
  if (decoded.kind !== 'ok') throw new Error(decoded.kind);
  return decoded.image;
}

describe('prepareFolderPicture (WP-146)', () => {
  it('shrinks a large picture to the stored edge, aspect ratio kept', () => {
    const result = prepareFolderPicture(picture(1024, 512, () => [10, 20, 30, 255]));
    expect(result).toMatchObject({
      kind: 'ok',
      width: 256,
      height: 128,
      source: { width: 1024, height: 512 },
    });
    expect(Array.from(stored(picture(1024, 512, () => [10, 20, 30, 255])).data.subarray(0, 4))).toEqual([
      10, 20, 30, 255,
    ]);
  });

  it('keeps the pixels of a picture that fits; enlarges a favicon with hard edges', () => {
    const paint = (x: number, y: number): number[] => [x, y, (x * y) & 0xff, 255 - x];
    const fits = stored(picture(200, 100, paint));
    expect([fits.width, fits.height]).toEqual([200, 100]);
    expect(Array.from(fits.data.subarray((50 * 200 + 120) * 4, (50 * 200 + 120) * 4 + 4))).toEqual(
      paint(120, 50),
    );
    const favicon = stored(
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

  it('noise at the largest input still fits the stored byte limit', () => {
    let seed = 7;
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed & 0xff;
    };
    const result = prepareFolderPicture(picture(600, 600, () => [random(), random(), random(), random()]));
    expect(result.kind).toBe('ok');
    expect(result.kind === 'ok' ? result.png.length : Infinity).toBeLessThanOrEqual(FOLDER_IMAGE_MAX_BYTES);
  });

  it('refuses what is no PNG, too large or damaged', () => {
    expect(prepareFolderPicture(Buffer.from('<svg/>'))).toEqual({ kind: 'not_png' });
    const wide = SETUP_PICTURE_INPUT_MAX_EDGE_PX + 1;
    expect(prepareFolderPicture(picture(wide, 1, () => [0, 0, 0, 255]))).toEqual({
      kind: 'too_large',
      width: wide,
      height: 1,
    });
    expect(prepareFolderPicture(picture(8, 8, () => [0, 0, 0, 255]).subarray(0, 45))).toMatchObject({
      kind: 'damaged',
    });
  });
});
