/**
 * WP-146: scaling of 8-bit RGBA pictures (`lib/png.ts`) for the folder pictures of `parallax setup`.
 *
 * `resizeRgba` is a separable Lanczos-3 filter, widened by the shrink factor so every source pixel
 * counts (no aliasing, fine lines stay). It works in linear light (sRGB decoded) on premultiplied alpha:
 * colours are averaged as light mixes, and transparent pixels lend no colour to the edge – no dark fringe
 * around an antialiased logo. The overshoot of the filter is clamped. `enlargePixelated` repeats every
 * pixel by a whole factor (a 16-px favicon stays crisp, like the UI's `pixelated` drawing).
 */
import type { RgbaImage } from './png';

const LOBES = 3;

/** sRGB byte → linear light. */
const TO_LINEAR = Float64Array.from({ length: 256 }, (_, value) => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

function toSrgbByte(linear: number): number {
  const c = linear <= 0 ? 0 : linear >= 1 ? 1 : linear;
  const encoded = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
  return Math.round(encoded * 255);
}

function lanczos(x: number): number {
  if (x === 0) return 1;
  if (x <= -LOBES || x >= LOBES) return 0;
  const px = Math.PI * x;
  return (LOBES * Math.sin(px) * Math.sin(px / LOBES)) / (px * px);
}

interface Taps {
  /** Per output pixel: first index into `index`/`weight` and the count. */
  start: Int32Array;
  count: Int32Array;
  index: Int32Array;
  weight: Float64Array;
}

/** The source pixels and weights of every output pixel along one axis (edges repeat the last pixel). */
function taps(source: number, target: number): Taps {
  const scale = source / target;
  const widen = Math.max(1, scale);
  const support = LOBES * widen;
  const perPixel = Math.ceil(support) * 2 + 1;
  const start = new Int32Array(target);
  const count = new Int32Array(target);
  const index = new Int32Array(target * perPixel);
  const weight = new Float64Array(target * perPixel);
  let used = 0;
  for (let i = 0; i < target; i += 1) {
    const center = (i + 0.5) * scale - 0.5;
    const first = Math.ceil(center - support);
    const last = Math.floor(center + support);
    start[i] = used;
    let sum = 0;
    for (let j = first; j <= last; j += 1) {
      const w = lanczos((j - center) / widen);
      if (w === 0) continue;
      const clamped = j < 0 ? 0 : j >= source ? source - 1 : j;
      // The same edge pixel again: add up instead of a second tap.
      const previous = used - 1;
      if (used > (start[i] ?? 0) && index[previous] === clamped)
        weight[previous] = (weight[previous] ?? 0) + w;
      else {
        index[used] = clamped;
        weight[used] = w;
        used += 1;
      }
      sum += w;
    }
    for (let k = start[i] ?? 0; k < used; k += 1) weight[k] = (weight[k] ?? 0) / sum;
    count[i] = used - (start[i] ?? 0);
  }
  return { start, count, index, weight };
}

/** Scales to `width` × `height` (meant for shrinking; enlarging works but softens). */
export function resizeRgba(image: RgbaImage, width: number, height: number): RgbaImage {
  const { width: sourceWidth, height: sourceHeight, data } = image;
  const across = taps(sourceWidth, width);
  const down = taps(sourceHeight, height);
  // Pass 1, across: every source row → `width` premultiplied linear pixels.
  // Float32 is precise enough here and halves the buffer of a tall photo.
  const middle = new Float32Array(width * sourceHeight * 4);
  const line = new Float64Array(sourceWidth * 4);
  for (let y = 0; y < sourceHeight; y += 1) {
    for (let x = 0; x < sourceWidth; x += 1) {
      const src = (y * sourceWidth + x) * 4;
      const alpha = (data[src + 3] ?? 0) / 255;
      line[x * 4] = (TO_LINEAR[data[src] ?? 0] ?? 0) * alpha;
      line[x * 4 + 1] = (TO_LINEAR[data[src + 1] ?? 0] ?? 0) * alpha;
      line[x * 4 + 2] = (TO_LINEAR[data[src + 2] ?? 0] ?? 0) * alpha;
      line[x * 4 + 3] = alpha;
    }
    for (let x = 0; x < width; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      const first = across.start[x] ?? 0;
      const end = first + (across.count[x] ?? 0);
      for (let k = first; k < end; k += 1) {
        const w = across.weight[k] ?? 0;
        const at = (across.index[k] ?? 0) * 4;
        r += (line[at] ?? 0) * w;
        g += (line[at + 1] ?? 0) * w;
        b += (line[at + 2] ?? 0) * w;
        a += (line[at + 3] ?? 0) * w;
      }
      const dst = (y * width + x) * 4;
      middle[dst] = r;
      middle[dst + 1] = g;
      middle[dst + 2] = b;
      middle[dst + 3] = a;
    }
  }
  // Pass 2, down: → `height` rows, back to straight alpha and sRGB.
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const first = down.start[y] ?? 0;
    const end = first + (down.count[y] ?? 0);
    for (let x = 0; x < width; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = first; k < end; k += 1) {
        const w = down.weight[k] ?? 0;
        const at = ((down.index[k] ?? 0) * width + x) * 4;
        r += (middle[at] ?? 0) * w;
        g += (middle[at + 1] ?? 0) * w;
        b += (middle[at + 2] ?? 0) * w;
        a += (middle[at + 3] ?? 0) * w;
      }
      const dst = (y * width + x) * 4;
      const alpha = a <= 0 ? 0 : a >= 1 ? 1 : a;
      const alphaByte = Math.round(alpha * 255);
      if (alphaByte === 0) continue;
      out[dst] = toSrgbByte(r / alpha);
      out[dst + 1] = toSrgbByte(g / alpha);
      out[dst + 2] = toSrgbByte(b / alpha);
      out[dst + 3] = alphaByte;
    }
  }
  return { width, height, data: out };
}

/** Repeats every pixel `factor` times in both directions (hard edges). */
export function enlargePixelated(image: RgbaImage, factor: number): RgbaImage {
  const width = image.width * factor;
  const height = image.height * factor;
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sourceRow = Math.floor(y / factor) * image.width;
    for (let x = 0; x < width; x += 1) {
      const src = (sourceRow + Math.floor(x / factor)) * 4;
      const dst = (y * width + x) * 4;
      out[dst] = image.data[src] ?? 0;
      out[dst + 1] = image.data[src + 1] ?? 0;
      out[dst + 2] = image.data[src + 2] ?? 0;
      out[dst + 3] = image.data[src + 3] ?? 0;
    }
  }
  return { width, height, data: out };
}
