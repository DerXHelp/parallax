/**
 * WP-146 (ADR-300): what `lib/imageDecode.ts` reads from the bytes before it decodes – the format (never
 * from a file name), the size from each header (the limits hold before any pixel exists), the frame header
 * and EXIF orientation of a JPEG, the first frame of an animated WebP – and `orientRgba`, which turns a
 * picture as its EXIF orientation says.
 */
import { bmpSize } from './bmp';
import { gifSize } from './gif';
import { isIco } from './ico';
import type { RgbaImage } from './png';

export const IMAGE_FORMATS = ['png', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg'] as const;
export type ImageFormat = (typeof IMAGE_FORMATS)[number];

export interface Size {
  width: number;
  height: number;
}

const ascii = (bytes: Uint8Array, from: number, to: number): string =>
  String.fromCharCode(...bytes.subarray(from, Math.min(to, bytes.length)));

const viewOf = (bytes: Uint8Array): DataView =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const u24le = (bytes: Uint8Array, at: number): number =>
  (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16);

/** Brands of an ISO-BMFF `ftyp` box (AVIF: `avif`, `avis`). */
function ftypBrands(bytes: Uint8Array): string[] {
  if (bytes.length < 16 || ascii(bytes, 4, 8) !== 'ftyp') return [];
  const size = Math.min(viewOf(bytes).getUint32(0), bytes.length, 1024);
  const brands = [ascii(bytes, 8, 12)];
  for (let at = 16; at + 4 <= size; at += 4) brands.push(ascii(bytes, at, at + 4));
  return brands;
}

/** The text of an SVG file; null when the bytes are no SVG. */
export function svgText(bytes: Uint8Array): string | null {
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const head = decoder
    .decode(bytes.subarray(0, 4096))
    .replace(/^\uFEFF/u, '')
    .trimStart();
  if (!head.startsWith('<') || !/<svg[\s>]/u.test(decoder.decode(bytes.subarray(0, 65536)))) return null;
  return decoder.decode(bytes).replace(/^\uFEFF/u, '');
}

export function sniffImageFormat(bytes: Uint8Array): ImageFormat | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && ascii(bytes, 1, 4) === 'PNG') return 'png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (gifSize(bytes) !== null) return 'gif';
  if (bytes.length >= 16 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'webp';
  if (ftypBrands(bytes).some((brand) => brand === 'avif' || brand === 'avis')) return 'avif';
  if (bmpSize(bytes) !== null) return 'bmp';
  if (isIco(bytes)) return 'ico';
  if (svgText(bytes) !== null) return 'svg';
  return null;
}

// ---- JPEG ----

export interface JpegFrame extends Size {
  /** 1 grey, 3 YCbCr/RGB, 4 CMYK/YCCK. */
  components: number;
}

/** Size and component count from the frame header (SOFn); null when there is none. */
export function jpegFrame(bytes: Uint8Array): JpegFrame | null {
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      at += 2;
      continue;
    }
    const length = ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0);
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      return {
        height: ((bytes[at + 5] ?? 0) << 8) | (bytes[at + 6] ?? 0),
        width: ((bytes[at + 7] ?? 0) << 8) | (bytes[at + 8] ?? 0),
        components: bytes[at + 9] ?? 0,
      };
    }
    if (marker === 0xda) return null;
    at += 2 + length;
  }
  return null;
}

/** EXIF orientation (1–8) of a JPEG; 1 when it has none. */
export function jpegOrientation(bytes: Uint8Array): number {
  const view = viewOf(bytes);
  let at = 2;
  while (at + 4 < bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1] ?? 0;
    const length = view.getUint16(at + 2);
    if (marker === 0xda) return 1;
    if (marker === 0xe1 && ascii(bytes, at + 4, at + 10) === 'Exif\0\0') {
      const tiff = at + 10;
      const little = ascii(bytes, tiff, tiff + 2) === 'II';
      try {
        const ifd = tiff + view.getUint32(tiff + 4, little);
        const count = view.getUint16(ifd, little);
        for (let i = 0; i < count; i += 1) {
          const entry = ifd + 2 + i * 12;
          if (view.getUint16(entry, little) === 0x0112) {
            const value = view.getUint16(entry + 8, little);
            return value >= 1 && value <= 8 ? value : 1;
          }
        }
      } catch {
        return 1;
      }
      return 1;
    }
    at += 2 + length;
  }
  return 1;
}

/** Turns and mirrors a picture as EXIF orientation `orientation` asks (5–8 swap width and height). */
export function orientRgba(image: RgbaImage, orientation: number): RgbaImage {
  if (orientation <= 1 || orientation > 8) return image;
  const { width: w, height: h } = image;
  // Whole pixels at once: a view of 32-bit words (copied when the bytes are not aligned for one).
  const bytes = image.data.byteOffset % 4 === 0 ? image.data : image.data.slice();
  const source = new Uint32Array(bytes.buffer, bytes.byteOffset, w * h);
  const swap = orientation >= 5;
  const width = swap ? h : w;
  const height = swap ? w : h;
  const out = new Uint32Array(w * h);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sx: number;
      let sy: number;
      switch (orientation) {
        case 2:
          sx = w - 1 - x;
          sy = y;
          break;
        case 3:
          sx = w - 1 - x;
          sy = h - 1 - y;
          break;
        case 4:
          sx = x;
          sy = h - 1 - y;
          break;
        case 5:
          sx = y;
          sy = x;
          break;
        case 6:
          sx = y;
          sy = h - 1 - x;
          break;
        case 7:
          sx = w - 1 - y;
          sy = h - 1 - x;
          break;
        default:
          sx = w - 1 - y;
          sy = x;
      }
      out[y * width + x] = source[sy * w + sx] ?? 0;
    }
  }
  return { width, height, data: new Uint8Array(out.buffer) };
}

// ---- WebP ----

/** Canvas size of a WebP (`VP8 `, `VP8L` or `VP8X`); null for anything else. */
export function webpSize(bytes: Uint8Array): Size | null {
  if (bytes.length < 30) return null;
  const view = viewOf(bytes);
  switch (ascii(bytes, 12, 16)) {
    case 'VP8 ':
      if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
      return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    case 'VP8L': {
      if (bytes[20] !== 0x2f) return null;
      const bits = view.getUint32(21, true);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    case 'VP8X':
      return { width: u24le(bytes, 24) + 1, height: u24le(bytes, 27) + 1 };
    default:
      return null;
  }
}

interface RiffChunk {
  type: string;
  /** Where the chunk header starts and how many data bytes follow it. */
  start: number;
  size: number;
}

/** The complete chunks between `from` and `to` (a truncated last chunk is left out). */
function riffChunks(bytes: Uint8Array, from: number, to: number): RiffChunk[] {
  const view = viewOf(bytes);
  const chunks: RiffChunk[] = [];
  let at = from;
  while (at + 8 <= to && chunks.length < 1000) {
    const size = view.getUint32(at + 4, true);
    if (at + 8 + size > to) break;
    chunks.push({ type: ascii(bytes, at, at + 4), start: at, size });
    at += 8 + size + (size & 1);
  }
  return chunks;
}

/** A chunk with its header, padded to an even length. */
function chunkBytes(bytes: Uint8Array, chunk: RiffChunk): Uint8Array {
  const out = new Uint8Array(8 + chunk.size + (chunk.size & 1));
  out.set(bytes.subarray(chunk.start, chunk.start + 8 + chunk.size));
  return out;
}

/** An extended WebP with the animation flag. */
export function isAnimatedWebp(bytes: Uint8Array): boolean {
  return ascii(bytes, 12, 16) === 'VP8X' && ((bytes[20] ?? 0) & 0x02) !== 0;
}

export interface WebpFrame {
  /** The frame as a still WebP file. */
  still: Uint8Array;
  left: number;
  top: number;
  canvas: Size;
}

/**
 * The first frame of an animated WebP (the browser shows it as the still), rebuilt as a still WebP – the
 * simple decoder of libwebp refuses animations; null when the file is not animated or has no usable frame.
 */
export function webpFirstFrame(bytes: Uint8Array): WebpFrame | null {
  if (!isAnimatedWebp(bytes)) return null;
  const canvas = webpSize(bytes);
  if (canvas === null) return null;
  const end = Math.min(bytes.length, 8 + viewOf(bytes).getUint32(4, true));
  const frame = riffChunks(bytes, 12, end).find((chunk) => chunk.type === 'ANMF');
  if (frame === undefined || frame.size < 16) return null;
  const data = frame.start + 8;
  const width = u24le(bytes, data + 6) + 1;
  const height = u24le(bytes, data + 9) + 1;
  const inner = riffChunks(bytes, data + 16, data + frame.size);
  const image = inner.find((chunk) => chunk.type === 'VP8 ' || chunk.type === 'VP8L');
  if (image === undefined) return null;
  const alpha = image.type === 'VP8 ' ? inner.find((chunk) => chunk.type === 'ALPH') : undefined;
  const parts: Uint8Array[] = [];
  if (alpha !== undefined) {
    // Lossy with an alpha chunk needs the extended header (flag: alpha), sized to the frame.
    const extended = new Uint8Array(18);
    extended.set([0x56, 0x50, 0x38, 0x58, 10, 0, 0, 0, 0x10]);
    extended.set([(width - 1) & 0xff, ((width - 1) >> 8) & 0xff, (width - 1) >> 16], 12);
    extended.set([(height - 1) & 0xff, ((height - 1) >> 8) & 0xff, (height - 1) >> 16], 15);
    parts.push(extended, chunkBytes(bytes, alpha));
  }
  parts.push(chunkBytes(bytes, image));
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const still = new Uint8Array(12 + total);
  still.set([0x52, 0x49, 0x46, 0x46]);
  new DataView(still.buffer).setUint32(4, 4 + total, true);
  still.set([0x57, 0x45, 0x42, 0x50], 8);
  let at = 12;
  for (const part of parts) {
    still.set(part, at);
    at += part.length;
  }
  return { still, left: u24le(bytes, data) * 2, top: u24le(bytes, data + 3) * 2, canvas };
}

// ---- AVIF ----

interface IsoBox {
  type: string;
  /** First byte after the box header, first byte after the box. */
  data: number;
  end: number;
}

/** The boxes between `from` and `to` (ISO BMFF; size 1 = 64-bit size, 0 = to the end). */
function isoBoxes(bytes: Uint8Array, from: number, to: number): IsoBox[] {
  const view = viewOf(bytes);
  const boxes: IsoBox[] = [];
  let at = from;
  while (at + 8 <= to && boxes.length < 1000) {
    let size = view.getUint32(at);
    let data = at + 8;
    if (size === 1) {
      if (at + 16 > to) break;
      size = view.getUint32(at + 8) === 0 ? view.getUint32(at + 12) : to - at;
      data = at + 16;
    } else if (size === 0) {
      size = to - at;
    }
    if (size < data - at || at + size > to) break;
    boxes.push({ type: ascii(bytes, at + 4, at + 8), data, end: at + size });
    at += size;
  }
  return boxes;
}

const child = (bytes: Uint8Array, parent: IsoBox | undefined, type: string, skip = 0): IsoBox | undefined =>
  parent === undefined
    ? undefined
    : isoBoxes(bytes, parent.data + skip, parent.end).find((box) => box.type === type);

/** The largest image extent (`meta/iprp/ipco/ispe`) of an AVIF; null without one. */
export function avifSize(bytes: Uint8Array): Size | null {
  const meta = isoBoxes(bytes, 0, bytes.length).find((box) => box.type === 'meta');
  // `meta` is a full box: version and flags come first.
  const properties = child(bytes, child(bytes, meta, 'iprp', 4), 'ipco');
  if (properties === undefined) return null;
  const view = viewOf(bytes);
  let best: Size | null = null;
  for (const box of isoBoxes(bytes, properties.data, properties.end)) {
    if (box.type !== 'ispe' || box.data + 12 > box.end) continue;
    const size = { width: view.getUint32(box.data + 4), height: view.getUint32(box.data + 8) };
    if (best === null || size.width * size.height > best.width * best.height) best = size;
  }
  return best;
}
