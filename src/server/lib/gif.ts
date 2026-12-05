/**
 * WP-146: GIF decoder for the folder pictures of `parallax setup` – the first frame, like a browser shows
 * a still of an animated GIF: placed on the logical screen (transparent around it), with the transparent
 * index of its graphic control extension, local or global colour table, interlacing. A truncated LZW
 * stream keeps what was decoded (the rest stays transparent), as browsers do.
 */
import type { ImageLimits, RgbaImage } from './png';

export type GifDecodeResult =
  | { kind: 'ok'; image: RgbaImage }
  | { kind: 'too_large'; width: number; height: number }
  | { kind: 'damaged'; reason: string };

class Damaged extends Error {}

/** Width and height of the logical screen; null without a GIF header. */
export function gifSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 10) return null;
  const head = String.fromCharCode(...bytes.subarray(0, 6));
  if (head !== 'GIF87a' && head !== 'GIF89a') return null;
  return {
    width: (bytes[6] ?? 0) | ((bytes[7] ?? 0) << 8),
    height: (bytes[8] ?? 0) | ((bytes[9] ?? 0) << 8),
  };
}

class Reader {
  pos = 0;
  constructor(private readonly bytes: Uint8Array) {}

  u8(): number {
    if (this.pos >= this.bytes.length) throw new Damaged('truncated');
    const value = this.bytes[this.pos] ?? 0;
    this.pos += 1;
    return value;
  }

  u16(): number {
    return this.u8() | (this.u8() << 8);
  }

  take(length: number): Uint8Array {
    if (this.pos + length > this.bytes.length) throw new Damaged('truncated');
    const part = this.bytes.subarray(this.pos, this.pos + length);
    this.pos += length;
    return part;
  }

  /** The data sub-blocks up to the terminator, joined; a missing terminator ends at the file end. */
  subBlocks(): Uint8Array {
    const parts: Uint8Array[] = [];
    let total = 0;
    while (this.pos < this.bytes.length) {
      const size = this.u8();
      if (size === 0) break;
      const part = this.bytes.subarray(this.pos, Math.min(this.pos + size, this.bytes.length));
      this.pos += size;
      parts.push(part);
      total += part.length;
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const part of parts) {
      out.set(part, at);
      at += part.length;
    }
    return out;
  }
}

/** LZW of GIF (variable code width up to 12 bits); at most `count` indices, fewer when the data ends. */
function lzw(data: Uint8Array, minCodeSize: number, count: number): Uint8Array {
  if (minCodeSize < 2 || minCodeSize > 8) throw new Damaged('lzw');
  const out = new Uint8Array(count);
  const clear = 1 << minCodeSize;
  const end = clear + 1;
  const prefix = new Int16Array(4096);
  const suffix = new Uint8Array(4096);
  const first = new Uint8Array(4096);
  const stack = new Uint8Array(4097);
  for (let i = 0; i < clear; i += 1) {
    suffix[i] = i;
    first[i] = i;
  }
  let size = minCodeSize + 1;
  let next = end + 1;
  let previous = -1;
  let written = 0;
  let bits = 0;
  let buffer = 0;
  let pos = 0;
  while (written < count) {
    while (bits < size && pos < data.length) {
      buffer |= (data[pos] ?? 0) << bits;
      bits += 8;
      pos += 1;
    }
    if (bits < size) break;
    const code = buffer & ((1 << size) - 1);
    buffer >>>= size;
    bits -= size;
    if (code === clear) {
      size = minCodeSize + 1;
      next = end + 1;
      previous = -1;
      continue;
    }
    if (code === end) break;
    let current = code;
    let depth = 0;
    if (code >= next) {
      // KwKwK: the code being defined right now.
      if (code > next || previous < 0) break;
      stack[depth] = first[previous] ?? 0;
      depth += 1;
      current = previous;
    }
    while (current >= clear) {
      stack[depth] = suffix[current] ?? 0;
      depth += 1;
      current = prefix[current] ?? 0;
    }
    stack[depth] = current;
    depth += 1;
    while (depth > 0 && written < count) {
      depth -= 1;
      out[written] = stack[depth] ?? 0;
      written += 1;
    }
    if (previous >= 0 && next < 4096) {
      prefix[next] = previous;
      suffix[next] = current;
      first[next] = first[previous] ?? 0;
      next += 1;
      if (next === 1 << size && size < 12) size += 1;
    }
    previous = code;
  }
  return out.subarray(0, Math.max(written, 0));
}

/** Rows of an interlaced image in the order they arrive (GIF spec, appendix E). */
function interlacedRows(height: number): number[] {
  const rows: number[] = [];
  for (const [start, step] of [
    [0, 8],
    [4, 8],
    [2, 4],
    [1, 2],
  ] as const) {
    for (let y = start; y < height; y += step) rows.push(y);
  }
  return rows;
}

function decode(bytes: Uint8Array, limits: ImageLimits): GifDecodeResult {
  const size = gifSize(bytes);
  if (size === null) throw new Damaged('header');
  const reader = new Reader(bytes);
  reader.pos = 10;
  const packed = reader.u8();
  reader.u8(); // background colour index: browsers show transparency there
  reader.u8(); // pixel aspect ratio
  const globalTable = packed & 0x80 ? reader.take(3 * (2 << (packed & 7))) : null;
  let transparent = -1;
  for (;;) {
    const block = reader.u8();
    if (block === 0x3b) throw new Damaged('no_image');
    if (block === 0x21) {
      const label = reader.u8();
      const data = reader.subBlocks();
      if (label === 0xf9 && data.length >= 4) transparent = (data[0] ?? 0) & 1 ? (data[3] ?? 0) : -1;
      continue;
    }
    if (block !== 0x2c) throw new Damaged('block');
    const left = reader.u16();
    const top = reader.u16();
    const frameWidth = reader.u16();
    const frameHeight = reader.u16();
    const flags = reader.u8();
    const table = flags & 0x80 ? reader.take(3 * (2 << (flags & 7))) : globalTable;
    if (table === null) throw new Damaged('palette');
    // A screen of 0 x 0 (some encoders): the frame defines the size.
    const width = size.width > 0 ? size.width : left + frameWidth;
    const height = size.height > 0 ? size.height : top + frameHeight;
    if (width === 0 || height === 0 || frameWidth === 0 || frameHeight === 0) throw new Damaged('size');
    if (width > limits.maxEdge || height > limits.maxEdge || width * height > limits.maxPixels)
      return { kind: 'too_large', width, height };
    if (frameWidth * frameHeight > limits.maxPixels) return { kind: 'too_large', width, height };
    const minCodeSize = reader.u8();
    const indices = lzw(reader.subBlocks(), minCodeSize, frameWidth * frameHeight);
    const rows = flags & 0x40 ? interlacedRows(frameHeight) : null;
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < indices.length; i += 1) {
      const index = indices[i] ?? 0;
      if (index === transparent || index * 3 + 2 >= table.length) continue;
      const row = Math.floor(i / frameWidth);
      const x = left + (i % frameWidth);
      const y = top + (rows === null ? row : (rows[row] ?? 0));
      if (x >= width || y >= height) continue;
      const at = (y * width + x) * 4;
      data[at] = table[index * 3] ?? 0;
      data[at + 1] = table[index * 3 + 1] ?? 0;
      data[at + 2] = table[index * 3 + 2] ?? 0;
      data[at + 3] = 255;
    }
    return { kind: 'ok', image: { width, height, data } };
  }
}

export function decodeGif(bytes: Uint8Array, limits: ImageLimits): GifDecodeResult {
  try {
    return decode(bytes, limits);
  } catch (error) {
    if (error instanceof Damaged) return { kind: 'damaged', reason: error.message };
    throw error;
  }
}
