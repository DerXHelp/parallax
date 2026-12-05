import { describe, expect, it } from 'vitest';
import { pngSize, sniffImageType } from './images';

const bytes = (...parts: (number[] | string)[]): Uint8Array =>
  Uint8Array.from(
    parts.flatMap((part) => (typeof part === 'string' ? [...Buffer.from(part, 'latin1')] : part)),
  );

describe('sniffImageType (magic bytes, ADR-103)', () => {
  it.each([
    ['image/png', bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'IHDR')],
    ['image/jpeg', bytes([0xff, 0xd8, 0xff, 0xe0], 'JFIF')],
    ['image/gif', bytes('GIF87a', [1, 0])],
    ['image/gif', bytes('GIF89a', [1, 0])],
    ['image/webp', bytes('RIFF', [0x24, 0, 0, 0], 'WEBPVP8 ')],
  ])('recognizes %s', (type, data) => {
    expect(sniffImageType(data)).toBe(type);
  });

  it.each([
    ['empty', bytes()],
    ['a short PNG prefix', bytes([0x89, 0x50, 0x4e, 0x47])],
    ['SVG', bytes('<svg onload="alert(1)"/>')],
    ['HTML', bytes('<!doctype html>')],
    ['RIFF without WEBP (WAV)', bytes('RIFF', [0x24, 0, 0, 0], 'WAVEfmt ')],
    ['GIF90a', bytes('GIF90a')],
  ])('rejects %s', (_name, data) => {
    expect(sniffImageType(data)).toBeNull();
  });
});

describe('pngSize (WP-146)', () => {
  const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const u32 = (value: number): number[] => [
    value >>> 24,
    (value >>> 16) & 255,
    (value >>> 8) & 255,
    value & 255,
  ];
  const header = (width: number, height: number, length = 13, type = 'IHDR'): Uint8Array =>
    bytes(SIGNATURE, u32(length), type, u32(width), u32(height), [8, 6, 0, 0, 0]);

  it('reads width and height from the IHDR chunk', () => {
    expect(pngSize(header(128, 64))).toEqual({ width: 128, height: 64 });
    expect(pngSize(header(70_000, 1))).toEqual({ width: 70_000, height: 1 });
    // A view into a larger buffer (Buffer pool) reads from its own offset.
    const pooled = Buffer.concat([Buffer.from('junk'), Buffer.from(header(16, 32))]).subarray(4);
    expect(pngSize(pooled)).toEqual({ width: 16, height: 32 });
  });

  it.each([
    ['no PNG', bytes([0xff, 0xd8, 0xff, 0xe0], 'JFIF and more bytes than a header')],
    ['a cut header', header(16, 16).subarray(0, 20)],
    ['another first chunk', header(16, 16, 13, 'tEXt')],
    ['a wrong IHDR length', header(16, 16, 12)],
    ['a zero width', header(0, 16)],
    ['a zero height', header(16, 0)],
  ])('rejects %s', (_name, data) => {
    expect(pngSize(data)).toBeNull();
  });
});
