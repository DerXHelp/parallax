import { describe, expect, it } from 'vitest';
import { enlargePixelated, resizeRgba } from './imageResize';
import type { RgbaImage } from './png';

function filled(width: number, height: number, paint: (x: number, y: number) => number[]): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data.set(paint(x, y), (y * width + x) * 4);
  }
  return { width, height, data };
}

const pixel = (image: RgbaImage, x: number, y: number): number[] =>
  Array.from(image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4));

describe('resizeRgba (WP-146)', () => {
  it('a flat colour stays exactly that colour', () => {
    const out = resizeRgba(
      filled(512, 300, () => [31, 120, 222, 255]),
      256,
      150,
    );
    expect([out.width, out.height]).toEqual([256, 150]);
    for (let i = 0; i < out.data.length; i += 4) {
      expect(Array.from(out.data.subarray(i, i + 4))).toEqual([31, 120, 222, 255]);
    }
  });

  it('mixes in linear light: a black and white checkerboard becomes 50 % light, not 50 % grey value', () => {
    const out = resizeRgba(
      filled(64, 64, (x, y) => ((x + y) % 2 === 0 ? [0, 0, 0, 255] : [255, 255, 255, 255])),
      16,
      16,
    );
    // sRGB of 0.5 linear is 188 (a naive average would give 128 – too dark).
    for (let y = 2; y < 14; y += 1) {
      for (let x = 2; x < 14; x += 1)
        expect(Math.abs((pixel(out, x, y)[0] ?? 0) - 188)).toBeLessThanOrEqual(1);
    }
  });

  it('premultiplied: transparent pixels lend no colour to the edge', () => {
    // Red on the left, transparent green on the right (the colour of a transparent pixel is noise).
    const out = resizeRgba(
      filled(400, 40, (x) => (x < 200 ? [255, 0, 0, 255] : [0, 255, 0, 0])),
      100,
      10,
    );
    const edge = Array.from({ length: 100 }, (_, x) => pixel(out, x, 5));
    expect(edge.filter((p) => (p[3] ?? 0) > 0).every((p) => p[0] === 255 && p[1] === 0)).toBe(true);
    expect(pixel(out, 10, 5)).toEqual([255, 0, 0, 255]);
    expect(pixel(out, 90, 5)).toEqual([0, 0, 0, 0]);
    // The edge is soft: some pixels in between.
    expect(edge.some((p) => (p[3] ?? 0) > 0 && (p[3] ?? 0) < 255)).toBe(true);
  });

  it('a thin line survives a strong shrink (every source pixel counts)', () => {
    const out = resizeRgba(
      filled(1024, 64, (x) => (x === 513 ? [0, 0, 0, 255] : [255, 255, 255, 255])),
      256,
      16,
    );
    for (let y = 0; y < 16; y += 1) {
      const darkest = Math.min(...Array.from({ length: 256 }, (_, x) => pixel(out, x, y)[0] ?? 255));
      expect(darkest).toBeLessThan(240);
    }
  });

  it('keeps an extreme aspect ratio', () => {
    const out = resizeRgba(
      filled(1000, 10, () => [1, 2, 3, 4]),
      256,
      3,
    );
    expect([out.width, out.height, out.data.length]).toEqual([256, 3, 256 * 3 * 4]);
  });
});

describe('enlargePixelated (WP-146)', () => {
  it('repeats every pixel by the factor', () => {
    const out = enlargePixelated(
      filled(2, 2, (x, y) => [x * 100, y * 100, 7, 255]),
      3,
    );
    expect([out.width, out.height]).toEqual([6, 6]);
    expect(pixel(out, 0, 0)).toEqual([0, 0, 7, 255]);
    expect(pixel(out, 2, 2)).toEqual([0, 0, 7, 255]);
    expect(pixel(out, 3, 2)).toEqual([100, 0, 7, 255]);
    expect(pixel(out, 5, 5)).toEqual([100, 100, 7, 255]);
  });
});
