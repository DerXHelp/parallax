/**
 * WP-146: ICO (and CUR) for the folder pictures of `parallax setup`: like a browser, the largest entry
 * (then the deepest colour) – a PNG inside (`lib/png.ts`) or a DIB with its AND mask (`lib/bmp.ts`). An
 * entry that cannot be read gives way to the next one.
 */
import { decodeDib } from './bmp';
import { decodePng, type ImageLimits, type RgbaImage } from './png';

export type IcoDecodeResult =
  | { kind: 'ok'; image: RgbaImage }
  | { kind: 'too_large'; width: number; height: number }
  | { kind: 'damaged'; reason: string };

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];

/** True for the ICO/CUR header: reserved 0, type 1 or 2, at least one entry. */
export function isIco(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 22 &&
    bytes[0] === 0 &&
    bytes[1] === 0 &&
    (bytes[2] === 1 || bytes[2] === 2) &&
    bytes[3] === 0 &&
    ((bytes[4] ?? 0) | ((bytes[5] ?? 0) << 8)) > 0
  );
}

interface Entry {
  width: number;
  height: number;
  bpp: number;
  offset: number;
  size: number;
}

export function decodeIco(bytes: Uint8Array, limits: ImageLimits): IcoDecodeResult {
  if (!isIco(bytes)) return { kind: 'damaged', reason: 'header' };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(4, true);
  const entries: Entry[] = [];
  for (let i = 0; i < count; i += 1) {
    const at = 6 + i * 16;
    if (at + 16 > bytes.length) break;
    const entry = {
      width: view.getUint8(at) || 256,
      height: view.getUint8(at + 1) || 256,
      bpp: view.getUint16(at + 6, true),
      size: view.getUint32(at + 8, true),
      offset: view.getUint32(at + 12, true),
    };
    if (entry.offset < bytes.length && entry.size > 0) entries.push(entry);
  }
  entries.sort((a, b) => b.width * b.height - a.width * a.height || b.bpp - a.bpp);
  let first: IcoDecodeResult | null = null;
  for (const entry of entries) {
    const result = decodeEntry(
      bytes.subarray(entry.offset, Math.min(bytes.length, entry.offset + entry.size)),
      limits,
    );
    if (result.kind === 'ok') return result;
    first ??= result;
  }
  return first ?? { kind: 'damaged', reason: 'entries' };
}

function decodeEntry(data: Uint8Array, limits: ImageLimits): IcoDecodeResult {
  if (PNG_SIGNATURE.every((byte, i) => data[i] === byte)) {
    const png = decodePng(data, limits);
    return png.kind === 'not_png' ? { kind: 'damaged', reason: 'png' } : png;
  }
  return decodeDib(data, limits, { icon: true });
}
