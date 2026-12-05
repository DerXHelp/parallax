/**
 * WP-146: BMP decoder for the folder pictures of `parallax setup`, and the DIB inside an ICO
 * (`decodeDib(…, { icon: true })`: doubled height, AND mask). Headers of 12 (OS/2 core), 16 and 64 (OS/2
 * 2.x), 40, 52, 56, 108 and 124 bytes; 1, 4, 8, 16, 24 and 32 bits; uncompressed, RLE8, RLE4 and bit fields. Like browsers: a
 * 32-bit image whose alpha bytes are all 0 counts as opaque, pixels an RLE stream skips stay transparent.
 */
import type { ImageLimits, RgbaImage } from './png';

export type BmpDecodeResult =
  | { kind: 'ok'; image: RgbaImage }
  | { kind: 'too_large'; width: number; height: number }
  | { kind: 'damaged'; reason: string };

class Damaged extends Error {}

const BI_RGB = 0;
const BI_RLE8 = 1;
const BI_RLE4 = 2;
const BI_BITFIELDS = 3;
const BI_ALPHABITFIELDS = 6;

interface Header {
  width: number;
  height: number;
  topDown: boolean;
  bpp: number;
  compression: number;
  colors: number;
  masks: [number, number, number, number] | null;
  /** Where the colour table starts and how big an entry is. */
  paletteAt: number;
  paletteEntry: number;
}

function readHeader(view: DataView, at: number): Header {
  if (at + 16 > view.byteLength) throw new Damaged('truncated');
  const size = view.getUint32(at, true);
  if (size === 12) {
    return {
      width: view.getUint16(at + 4, true),
      height: view.getUint16(at + 6, true),
      topDown: false,
      bpp: view.getUint16(at + 10, true),
      compression: BI_RGB,
      colors: 0,
      masks: null,
      paletteAt: at + 12,
      paletteEntry: 3,
    };
  }
  if (size === 16) {
    // OS/2 2.x, short: only size and depth, palette entries of four bytes.
    return {
      width: view.getInt32(at + 4, true),
      height: Math.abs(view.getInt32(at + 8, true)),
      topDown: false,
      bpp: view.getUint16(at + 14, true),
      compression: BI_RGB,
      colors: 0,
      masks: null,
      paletteAt: at + 16,
      paletteEntry: 4,
    };
  }
  if (![40, 52, 56, 64, 108, 124].includes(size) || at + 40 > view.byteLength) throw new Damaged('header');
  const rawHeight = view.getInt32(at + 8, true);
  const compression = view.getUint32(at + 16, true);
  // OS/2 2.x (64 bytes) uses 3 and 4 for Huffman and RLE24, which nothing writes any more.
  if (size === 64 && compression !== BI_RGB && compression !== BI_RLE8 && compression !== BI_RLE4)
    throw new Damaged('format');
  let masks: Header['masks'] = null;
  let paletteAt = at + size;
  const bitfields = compression === BI_BITFIELDS || compression === BI_ALPHABITFIELDS;
  if (size >= 52 && size !== 64) {
    masks = [
      view.getUint32(at + 40, true),
      view.getUint32(at + 44, true),
      view.getUint32(at + 48, true),
      size >= 56 ? view.getUint32(at + 52, true) : 0,
    ];
  } else if (bitfields) {
    // A 40-byte header: the masks follow it (three, four with alpha).
    const count = compression === BI_ALPHABITFIELDS ? 4 : 3;
    if (at + 40 + count * 4 > view.byteLength) throw new Damaged('truncated');
    masks = [
      view.getUint32(at + 40, true),
      view.getUint32(at + 44, true),
      view.getUint32(at + 48, true),
      count === 4 ? view.getUint32(at + 52, true) : 0,
    ];
    paletteAt += count * 4;
  }
  return {
    width: view.getInt32(at + 4, true),
    height: Math.abs(rawHeight),
    topDown: rawHeight < 0,
    bpp: view.getUint16(at + 14, true),
    compression,
    colors: view.getUint32(at + 32, true),
    masks: bitfields ? masks : null,
    paletteAt,
    paletteEntry: 4,
  };
}

/** A channel of `value` by its mask, scaled to 0–255. */
function channel(value: number, mask: number): number {
  if (mask === 0) return 0;
  let shift = 0;
  while (((mask >>> shift) & 1) === 0) shift += 1;
  const max = mask >>> shift;
  return Math.round((((value & mask) >>> shift) * 255) / max);
}

function palette(view: DataView, header: Header, end: number): Uint8Array {
  if (header.bpp > 8) return new Uint8Array(0);
  const count = Math.min(header.colors > 0 ? header.colors : 1 << header.bpp, 256);
  const out = new Uint8Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    const at = header.paletteAt + i * header.paletteEntry;
    if (at + 3 > end) break;
    out[i * 3] = view.getUint8(at + 2);
    out[i * 3 + 1] = view.getUint8(at + 1);
    out[i * 3 + 2] = view.getUint8(at);
  }
  return out;
}

function put(data: Uint8Array, at: number, colors: Uint8Array, index: number): void {
  if (index * 3 + 2 >= colors.length) return;
  data[at] = colors[index * 3] ?? 0;
  data[at + 1] = colors[index * 3 + 1] ?? 0;
  data[at + 2] = colors[index * 3 + 2] ?? 0;
  data[at + 3] = 255;
}

/** RLE8/RLE4 (bottom-up only); skipped pixels stay transparent, pixels past the row end cost nothing. */
function rle(bytes: Uint8Array, start: number, header: Header, colors: Uint8Array, out: Uint8Array): void {
  const four = header.compression === BI_RLE4;
  let x = 0;
  let y = 0;
  let pos = start;
  const set = (index: number): void => {
    if (x < header.width && y < header.height) {
      put(out, ((header.height - 1 - y) * header.width + x) * 4, colors, index);
    }
    x += 1;
  };
  while (pos + 1 < bytes.length && y < header.height) {
    const count = bytes[pos] ?? 0;
    const value = bytes[pos + 1] ?? 0;
    pos += 2;
    if (count > 0) {
      const inRow = Math.max(0, Math.min(count, header.width - x));
      for (let i = 0; i < inRow; i += 1) set(four ? (i % 2 === 0 ? value >> 4 : value & 15) : value);
      x += count - inRow;
      continue;
    }
    if (value === 0) {
      x = 0;
      y += 1;
    } else if (value === 1) {
      return;
    } else if (value === 2) {
      x += bytes[pos] ?? 0;
      y += bytes[pos + 1] ?? 0;
      pos += 2;
    } else {
      const length = four ? Math.ceil(value / 2) : value;
      const inRow = Math.max(0, Math.min(value, header.width - x));
      for (let i = 0; i < inRow; i += 1) {
        const byte = bytes[pos + (four ? i >> 1 : i)] ?? 0;
        set(four ? (i % 2 === 0 ? byte >> 4 : byte & 15) : byte);
      }
      x += value - inRow;
      pos += length + (length % 2);
    }
  }
}

function decodeAt(
  bytes: Uint8Array,
  headerAt: number,
  pixelsAt: number | null,
  limits: ImageLimits,
  icon: boolean,
): BmpDecodeResult {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const header = readHeader(view, headerAt);
  // In an icon the height counts the colour bitmap and the AND mask.
  const height = icon ? header.height >> 1 : header.height;
  const { width, bpp, compression } = header;
  if (width <= 0 || height <= 0) throw new Damaged('size');
  if (width > limits.maxEdge || height > limits.maxEdge || width * height > limits.maxPixels)
    return { kind: 'too_large', width, height };
  if (![1, 4, 8, 16, 24, 32].includes(bpp)) throw new Damaged('format');
  const known = [BI_RGB, BI_RLE8, BI_RLE4, BI_BITFIELDS, BI_ALPHABITFIELDS];
  if (!known.includes(compression)) throw new Damaged('format');
  if ((compression === BI_RLE8 && bpp !== 8) || (compression === BI_RLE4 && bpp !== 4))
    throw new Damaged('format');
  const colors = palette(view, header, bytes.length);
  const start = pixelsAt ?? header.paletteAt + (colors.length / 3) * header.paletteEntry;
  const data = new Uint8Array(width * height * 4);
  if (compression === BI_RLE8 || compression === BI_RLE4) {
    rle(bytes, start, { ...header, height }, colors, data);
    return { kind: 'ok', image: { width, height, data } };
  }
  const stride = Math.ceil((width * bpp) / 32) * 4;
  if (start + stride * height > bytes.length) throw new Damaged('truncated');
  const masks: [number, number, number, number] =
    header.masks ??
    (bpp === 16
      ? [0x7c00, 0x03e0, 0x001f, 0]
      : [0x00ff0000, 0x0000ff00, 0x000000ff, bpp === 32 ? 0xff000000 : 0]);
  let anyAlpha = false;
  for (let row = 0; row < height; row += 1) {
    const y = header.topDown ? row : height - 1 - row;
    const line = start + row * stride;
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      if (bpp <= 8) {
        const bit = x * bpp;
        const byte = bytes[line + (bit >> 3)] ?? 0;
        put(data, at, colors, (byte >> (8 - bpp - (bit & 7))) & ((1 << bpp) - 1));
      } else if (bpp === 24) {
        data[at] = bytes[line + x * 3 + 2] ?? 0;
        data[at + 1] = bytes[line + x * 3 + 1] ?? 0;
        data[at + 2] = bytes[line + x * 3] ?? 0;
        data[at + 3] = 255;
      } else {
        const value = bpp === 16 ? view.getUint16(line + x * 2, true) : view.getUint32(line + x * 4, true);
        data[at] = channel(value, masks[0]);
        data[at + 1] = channel(value, masks[1]);
        data[at + 2] = channel(value, masks[2]);
        const alpha = masks[3] === 0 ? 255 : channel(value, masks[3]);
        data[at + 3] = alpha;
        if (masks[3] !== 0 && alpha !== 0) anyAlpha = true;
      }
    }
  }
  const alphaUsed = masks[3] !== 0 && bpp > 8 && anyAlpha;
  if (masks[3] !== 0 && bpp > 8 && !anyAlpha) {
    // Alpha bytes all 0: no alpha channel after all.
    for (let i = 3; i < data.length; i += 4) data[i] = 255;
  }
  if (icon && !alphaUsed) {
    // The AND mask after the colour bitmap: 1 = transparent.
    const maskStride = Math.ceil(width / 32) * 4;
    const maskAt = start + stride * height;
    if (maskAt + maskStride * height <= bytes.length) {
      for (let row = 0; row < height; row += 1) {
        const y = height - 1 - row;
        for (let x = 0; x < width; x += 1) {
          const byte = bytes[maskAt + row * maskStride + (x >> 3)] ?? 0;
          if ((byte >> (7 - (x & 7))) & 1) data[(y * width + x) * 4 + 3] = 0;
        }
      }
    }
  }
  return { kind: 'ok', image: { width, height, data } };
}

function guarded(run: () => BmpDecodeResult): BmpDecodeResult {
  try {
    return run();
  } catch (error) {
    if (error instanceof Damaged) return { kind: 'damaged', reason: error.message };
    if (error instanceof RangeError) return { kind: 'damaged', reason: 'truncated' };
    throw error;
  }
}

/** Width and height of a BMP from its headers; null without the `BM` signature. */
export function bmpSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 26 || bytes[0] !== 0x42 || bytes[1] !== 0x4d) return null;
  try {
    const header = readHeader(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), 14);
    return { width: Math.abs(header.width), height: header.height };
  } catch {
    return null;
  }
}

/** A BMP file (`BM`, file header, then the DIB). */
export function decodeBmp(bytes: Uint8Array, limits: ImageLimits): BmpDecodeResult {
  if (bytes.length < 26 || bytes[0] !== 0x42 || bytes[1] !== 0x4d)
    return { kind: 'damaged', reason: 'header' };
  const offset = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(10, true);
  return guarded(() => decodeAt(bytes, 14, offset, limits, false));
}

/** A DIB without file header, as an ICO carries it (`icon`: doubled height, AND mask). */
export function decodeDib(
  bytes: Uint8Array,
  limits: ImageLimits,
  options: { icon: boolean },
): BmpDecodeResult {
  return guarded(() => decodeAt(bytes, 0, null, limits, options.icon));
}
