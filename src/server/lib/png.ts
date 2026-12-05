/**
 * WP-146: a small PNG codec without dependencies (`node:zlib`) for the folder pictures of
 * `parallax setup`. `decodePng` reads every PNG of the specification – colour types 0, 2, 3, 4, 6, bit
 * depths 1 to 16, `tRNS` transparency, Adam7 interlacing – into 8-bit RGBA; `encodePng` writes 8-bit RGBA
 * (RGB when every pixel is opaque) with the usual filter choice per row. Colour profiles, text and other
 * ancillary chunks are dropped; the pixels count as sRGB.
 *
 * Safe against hostile files: the edge limit is checked before anything is inflated, inflating stops at
 * the exact size the header promises (no zip bomb), and every chunk needs its CRC.
 */
import { crc32, deflateSync, inflateSync } from 'node:zlib';

/** 8-bit RGBA, not premultiplied, rows top to bottom (`data.length === width * height * 4`). */
export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8Array;
}

/** The largest picture a decoder takes – checked from the header, before pixels are allocated. */
export interface ImageLimits {
  maxEdge: number;
  maxPixels: number;
}

export type PngDecodeResult =
  | { kind: 'ok'; image: RgbaImage }
  | { kind: 'not_png' }
  /** Larger than `maxEdge` – nothing was inflated. */
  | { kind: 'too_large'; width: number; height: number }
  | { kind: 'damaged'; reason: string };

const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

/** Allowed bit depths per colour type (PNG spec §11.2.2). */
const BIT_DEPTHS: Readonly<Record<number, readonly number[]>> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};
const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** Adam7: start x, start y, step x, step y of the seven passes. */
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;

class Damaged extends Error {}

interface Header {
  width: number;
  height: number;
  depth: number;
  colorType: number;
  interlaced: boolean;
}

interface Pass {
  x0: number;
  y0: number;
  dx: number;
  dy: number;
  width: number;
  height: number;
}

function passesOf(header: Header): Pass[] {
  const whole = [{ x0: 0, y0: 0, dx: 1, dy: 1, width: header.width, height: header.height }];
  if (!header.interlaced) return whole;
  return ADAM7.map(([x0, y0, dx, dy]) => ({
    x0,
    y0,
    dx,
    dy,
    width: header.width > x0 ? Math.ceil((header.width - x0) / dx) : 0,
    height: header.height > y0 ? Math.ceil((header.height - y0) / dy) : 0,
  })).filter((pass) => pass.width > 0 && pass.height > 0);
}

function rowBytes(width: number, header: Header): number {
  return Math.ceil((width * (CHANNELS[header.colorType] ?? 1) * header.depth) / 8);
}

function readHeader(view: DataView, data: Uint8Array): Header {
  if (data.length !== 13) throw new Damaged('header');
  const header = {
    width: view.getUint32(0),
    height: view.getUint32(4),
    depth: data[8] ?? 0,
    colorType: data[9] ?? 0,
    interlaced: data[12] === 1,
  };
  const depths = BIT_DEPTHS[header.colorType];
  if (header.width === 0 || header.height === 0 || header.width > 0x7fffffff || header.height > 0x7fffffff)
    throw new Damaged('size');
  if (!depths?.includes(header.depth)) throw new Damaged('format');
  // Compression and filter method 0, interlace 0 or 1 – nothing else exists.
  if (data[10] !== 0 || data[11] !== 0 || (data[12] ?? 0) > 1) throw new Damaged('format');
  return header;
}

/** Undoes the filter of every row of one pass in place (PNG spec §9). */
function unfilter(raw: Uint8Array, offset: number, pass: Pass, header: Header): void {
  const stride = rowBytes(pass.width, header);
  const bpp = Math.max(1, ((CHANNELS[header.colorType] ?? 1) * header.depth) >> 3);
  for (let y = 0; y < pass.height; y += 1) {
    const start = offset + y * (stride + 1);
    const type = raw[start];
    const row = start + 1;
    const prior = row - (stride + 1);
    for (let i = 0; i < stride; i += 1) {
      const a = i >= bpp ? (raw[row + i - bpp] ?? 0) : 0;
      const b = y > 0 ? (raw[prior + i] ?? 0) : 0;
      const c = y > 0 && i >= bpp ? (raw[prior + i - bpp] ?? 0) : 0;
      const x = raw[row + i] ?? 0;
      let value: number;
      switch (type) {
        case 0:
          value = x;
          break;
        case 1:
          value = x + a;
          break;
        case 2:
          value = x + b;
          break;
        case 3:
          value = x + ((a + b) >> 1);
          break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          value = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default:
          throw new Damaged('filter');
      }
      raw[row + i] = value & 0xff;
    }
  }
}

interface Transparency {
  /** Palette alpha (colour type 3). */
  alpha: Uint8Array | null;
  /** The transparent sample values (colour types 0 and 2), at the bit depth of the image. */
  key: readonly number[] | null;
}

/** Writes the pixels of one (unfiltered) pass into `out`. */
function expand(
  raw: Uint8Array,
  offset: number,
  pass: Pass,
  header: Header,
  palette: Uint8Array | null,
  transparency: Transparency,
  out: Uint8Array,
): void {
  const channels = CHANNELS[header.colorType] ?? 1;
  const depth = header.depth;
  const stride = rowBytes(pass.width, header);
  const max = (1 << depth) - 1;
  const sample = (row: number, index: number): number => {
    if (depth === 8) return raw[row + index] ?? 0;
    if (depth === 16) return ((raw[row + index * 2] ?? 0) << 8) | (raw[row + index * 2 + 1] ?? 0);
    const bit = index * depth;
    const byte = raw[row + (bit >> 3)] ?? 0;
    return (byte >> (8 - depth - (bit & 7))) & max;
  };
  const to8 = (value: number): number =>
    depth === 8 ? value : depth === 16 ? Math.round(value / 257) : Math.round((value * 255) / max);
  const key = transparency.key;
  for (let y = 0; y < pass.height; y += 1) {
    const row = offset + y * (stride + 1) + 1;
    const outY = pass.y0 + y * pass.dy;
    for (let x = 0; x < pass.width; x += 1) {
      const target = (outY * header.width + pass.x0 + x * pass.dx) * 4;
      const first = x * channels;
      let r: number;
      let g: number;
      let b: number;
      let a = 255;
      switch (header.colorType) {
        case 0: {
          const v = sample(row, first);
          r = g = b = to8(v);
          if (key !== null && v === key[0]) a = 0;
          break;
        }
        case 2: {
          const rv = sample(row, first);
          const gv = sample(row, first + 1);
          const bv = sample(row, first + 2);
          r = to8(rv);
          g = to8(gv);
          b = to8(bv);
          if (key !== null && rv === key[0] && gv === key[1] && bv === key[2]) a = 0;
          break;
        }
        case 3: {
          const index = sample(row, first);
          if (palette === null || index * 3 + 2 >= palette.length) throw new Damaged('palette');
          r = palette[index * 3] ?? 0;
          g = palette[index * 3 + 1] ?? 0;
          b = palette[index * 3 + 2] ?? 0;
          a = transparency.alpha?.[index] ?? 255;
          break;
        }
        case 4:
          r = g = b = to8(sample(row, first));
          a = to8(sample(row, first + 1));
          break;
        default:
          r = to8(sample(row, first));
          g = to8(sample(row, first + 1));
          b = to8(sample(row, first + 2));
          a = to8(sample(row, first + 3));
      }
      out[target] = r;
      out[target + 1] = g;
      out[target + 2] = b;
      out[target + 3] = a;
    }
  }
}

function chunkCrc(type: Uint8Array, data: Uint8Array): number {
  return crc32(data, crc32(type));
}

function decodeChunks(bytes: Uint8Array, limits: ImageLimits): PngDecodeResult {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let header: Header | null = null;
  let palette: Uint8Array | null = null;
  const transparency: Transparency = { alpha: null, key: null };
  const idat: Uint8Array[] = [];
  let pos = SIGNATURE.length;
  let ended = false;
  while (!ended) {
    if (pos + 12 > bytes.length) throw new Damaged('truncated');
    const length = view.getUint32(pos);
    if (length > bytes.length - pos - 12) throw new Damaged('truncated');
    const type = bytes.subarray(pos + 4, pos + 8);
    const data = bytes.subarray(pos + 8, pos + 8 + length);
    if (chunkCrc(type, data) !== view.getUint32(pos + 8 + length)) throw new Damaged('crc');
    const name = String.fromCharCode(...type);
    const dataView = new DataView(data.buffer, data.byteOffset, data.byteLength);
    pos += 12 + length;
    if (header === null) {
      if (name !== 'IHDR') throw new Damaged('header');
      header = readHeader(dataView, data);
      const { width, height } = header;
      if (width > limits.maxEdge || height > limits.maxEdge || width * height > limits.maxPixels)
        return { kind: 'too_large', width, height };
      continue;
    }
    switch (name) {
      case 'PLTE':
        if (length === 0 || length % 3 !== 0 || length > 768) throw new Damaged('palette');
        palette = data;
        break;
      case 'tRNS':
        if (header.colorType === 3) transparency.alpha = data;
        else if (header.colorType === 0 && length === 2) transparency.key = [dataView.getUint16(0)];
        else if (header.colorType === 2 && length === 6)
          transparency.key = [dataView.getUint16(0), dataView.getUint16(2), dataView.getUint16(4)];
        break;
      case 'IDAT':
        idat.push(data);
        break;
      case 'IEND':
        ended = true;
        break;
      default:
        // A critical chunk this decoder does not know (upper-case first letter) cannot be skipped.
        if ((type[0] ?? 0) < 0x61) throw new Damaged('chunk');
    }
  }
  if (header === null || idat.length === 0) throw new Damaged('data');
  if (header.colorType === 3 && palette === null) throw new Damaged('palette');
  const passes = passesOf(header);
  const expected = passes.reduce((sum, pass) => sum + pass.height * (rowBytes(pass.width, header) + 1), 0);
  let raw: Uint8Array;
  try {
    raw = inflateSync(Buffer.concat(idat), { maxOutputLength: expected });
  } catch {
    throw new Damaged('data');
  }
  if (raw.length !== expected) throw new Damaged('data');
  const out = new Uint8Array(header.width * header.height * 4);
  let offset = 0;
  for (const pass of passes) {
    unfilter(raw, offset, pass, header);
    expand(raw, offset, pass, header, palette, transparency, out);
    offset += pass.height * (rowBytes(pass.width, header) + 1);
  }
  return { kind: 'ok', image: { width: header.width, height: header.height, data: out } };
}

/** Decodes a PNG into 8-bit RGBA; the limits are checked before anything is inflated. */
export function decodePng(
  bytes: Uint8Array,
  options: { maxEdge: number; maxPixels?: number },
): PngDecodeResult {
  if (bytes.length < SIGNATURE.length || SIGNATURE.some((byte, i) => bytes[i] !== byte)) {
    return { kind: 'not_png' };
  }
  try {
    return decodeChunks(bytes, {
      maxEdge: options.maxEdge,
      maxPixels: options.maxPixels ?? options.maxEdge * options.maxEdge,
    });
  } catch (error) {
    if (error instanceof Damaged) return { kind: 'damaged', reason: error.message };
    throw error;
  }
}

function chunk(name: string, data: Uint8Array): Buffer {
  const type = Buffer.from(name, 'latin1');
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  type.copy(out, 4);
  out.set(data, 8);
  out.writeUInt32BE(chunkCrc(type, data), 8 + data.length);
  return out;
}

/** The filtered rows: per row the filter with the smallest sum of signed bytes (PNG spec §12.8). */
function filterRows(pixels: Uint8Array, width: number, height: number, channels: number): Buffer {
  const stride = width * channels;
  const out = Buffer.alloc(height * (stride + 1));
  const candidate = new Uint8Array(stride);
  const best = new Uint8Array(stride);
  for (let y = 0; y < height; y += 1) {
    const row = y * stride;
    const prior = row - stride;
    let bestType = 0;
    let bestScore = Infinity;
    for (let type = 0; type <= 4; type += 1) {
      let score = 0;
      for (let i = 0; i < stride; i += 1) {
        const x = pixels[row + i] ?? 0;
        const a = i >= channels ? (pixels[row + i - channels] ?? 0) : 0;
        const b = y > 0 ? (pixels[prior + i] ?? 0) : 0;
        const c = y > 0 && i >= channels ? (pixels[prior + i - channels] ?? 0) : 0;
        let predictor = 0;
        if (type === 1) predictor = a;
        else if (type === 2) predictor = b;
        else if (type === 3) predictor = (a + b) >> 1;
        else if (type === 4) {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          predictor = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        }
        const value = (x - predictor) & 0xff;
        candidate[i] = value;
        score += value < 128 ? value : 256 - value;
        if (score >= bestScore) break;
      }
      if (score < bestScore) {
        bestScore = score;
        bestType = type;
        best.set(candidate);
      }
    }
    out[y * (stride + 1)] = bestType;
    out.set(best, y * (stride + 1) + 1);
  }
  return out;
}

/** Encodes 8-bit RGBA as PNG: colour type 6, or 2 when every pixel is opaque; deflate level 9. */
export function encodePng(image: RgbaImage): Buffer {
  const { width, height, data } = image;
  let opaque = true;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 255) {
      opaque = false;
      break;
    }
  }
  const channels = opaque ? 3 : 4;
  let pixels = data;
  if (opaque) {
    pixels = new Uint8Array(width * height * 3);
    for (let src = 0, dst = 0; src < data.length; src += 4, dst += 3) {
      pixels[dst] = data[src] ?? 0;
      pixels[dst + 1] = data[src + 1] ?? 0;
      pixels[dst + 2] = data[src + 2] ?? 0;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = opaque ? 2 : 6;
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(filterRows(pixels, width, height, channels), { level: 9 })),
    chunk('IEND', new Uint8Array(0)),
  ]);
}
