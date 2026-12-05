/**
 * WP-146 (ADR-300): every picture format the browser shows in the UI's folder dialog, decoded without a
 * browser – for `parallax setup`, which runs in Node on a computer that may have no Chrome. The format comes
 * from the bytes (`lib/imageFormats.ts`):
 * - PNG, GIF, BMP, ICO/CUR: own decoders (`png.ts`, `gif.ts`, `bmp.ts`, `ico.ts`);
 * - JPEG, WebP, AVIF: the WebAssembly builds of mozjpeg, libwebp and libavif (`lib/wasmCodecs.ts`);
 * - SVG: resvg, drawn straight at the size `vectorSize` picks – a vector stays sharp.
 *
 * Like the browser: the first frame of an animation, JPEGs turned by their EXIF orientation, an SVG loads
 * nothing (no external images or fonts; text uses the fonts `svgFonts` hands in). The size limits are
 * checked from each header before pixels exist, and again on the decoded picture. Not like the browser:
 * a CMYK JPEG (`unsupported` – the decoder gives no RGB for it), an AVIF turned in its container stays as
 * stored.
 */
import { decodeBmp } from './bmp';
import { decodeGif } from './gif';
import { decodeIco } from './ico';
import {
  avifSize,
  isAnimatedWebp,
  jpegFrame,
  jpegOrientation,
  orientRgba,
  sniffImageFormat,
  svgText,
  webpFirstFrame,
  webpSize,
  type ImageFormat,
  type Size,
} from './imageFormats';
import { decodePng, type ImageLimits, type RgbaImage } from './png';
import { CodecDecodeError, decodeWithCodec, loadResvg } from './wasmCodecs';

export type { ImageFormat, Size } from './imageFormats';

/** Fonts for the text of an SVG (resvg loads none by itself); `family` serves as the default. */
export interface SvgFonts {
  buffers: Uint8Array[];
  family: string;
}

export interface DecodeOptions extends ImageLimits {
  /** The raster size of a vector picture (SVG) from its natural size. */
  vectorSize: (natural: Size) => Size;
  /** Fonts for SVG text, asked only when an SVG has text; null = none. */
  svgFonts?: () => Promise<SvgFonts | null>;
}

export type ImageDecodeResult =
  | { kind: 'ok'; image: RgbaImage; format: ImageFormat }
  | { kind: 'unknown_format' }
  | { kind: 'unsupported'; reason: 'cmyk_jpeg' }
  | { kind: 'too_large'; width: number; height: number }
  | { kind: 'damaged'; reason: string };

type PlainResult =
  | { kind: 'ok'; image: RgbaImage }
  | { kind: 'too_large'; width: number; height: number }
  | { kind: 'damaged'; reason: string };

const tagged = (result: PlainResult, format: ImageFormat): ImageDecodeResult =>
  result.kind === 'ok' ? { ...result, format } : result;

const fits = ({ width, height }: Size, limits: ImageLimits): boolean =>
  width <= limits.maxEdge && height <= limits.maxEdge && width * height <= limits.maxPixels;

/** `frame` on a transparent canvas of `canvas` at `left`/`top` (clipped). */
function placeOnCanvas(frame: RgbaImage, canvas: Size, left: number, top: number): RgbaImage {
  const data = new Uint8Array(canvas.width * canvas.height * 4);
  const columns = Math.max(0, Math.min(frame.width, canvas.width - left));
  if (columns === 0) return { width: canvas.width, height: canvas.height, data };
  for (let y = 0; y < frame.height && top + y < canvas.height; y += 1) {
    const from = y * frame.width * 4;
    data.set(frame.data.subarray(from, from + columns * 4), ((top + y) * canvas.width + left) * 4);
  }
  return { width: canvas.width, height: canvas.height, data };
}

async function decodeSvg(text: string, options: DecodeOptions): Promise<ImageDecodeResult> {
  const { Resvg } = await loadResvg();
  const fonts = /<(?:text|tspan|textPath)[\s>]/u.test(text) ? ((await options.svgFonts?.()) ?? null) : null;
  const font =
    fonts === null
      ? { fontBuffers: [] }
      : { fontBuffers: fonts.buffers, defaultFontFamily: fonts.family, sansSerifFamily: fonts.family };
  let natural: Size;
  try {
    const probe = new Resvg(text, { font });
    natural = { width: Math.max(1, Math.round(probe.width)), height: Math.max(1, Math.round(probe.height)) };
    probe.free();
  } catch {
    return { kind: 'damaged', reason: 'svg' };
  }
  const target = options.vectorSize(natural);
  const tall = target.height > target.width;
  const scale = tall ? target.height / natural.height : target.width / natural.width;
  const shortEdge = Math.min(natural.width, natural.height);
  // A sliver (3000 x 1) would get a short edge of 0 px: drawn 1 px thick instead, the caller scales on.
  const zoom = shortEdge * scale < 1 ? 1 / shortEdge : null;
  const drawn =
    zoom === null
      ? target
      : { width: Math.ceil(natural.width * zoom), height: Math.ceil(natural.height * zoom) };
  if (!fits(drawn, options)) return { kind: 'too_large', ...drawn };
  try {
    const svg = new Resvg(text, {
      font,
      fitTo:
        zoom !== null
          ? { mode: 'zoom', value: zoom }
          : tall
            ? { mode: 'height', value: target.height }
            : { mode: 'width', value: target.width },
    });
    try {
      const rendered = svg.render();
      try {
        // `asPng` hands out straight alpha (the pixels of the render are premultiplied).
        const png = decodePng(rendered.asPng(), { maxEdge: options.maxEdge, maxPixels: options.maxPixels });
        if (png.kind === 'ok') return { kind: 'ok', image: png.image, format: 'svg' };
      } finally {
        rendered.free();
      }
    } finally {
      svg.free();
    }
  } catch {
    // Drawing failed: damaged like a picture that cannot be read.
  }
  return { kind: 'damaged', reason: 'svg' };
}

/** JPEG, WebP or AVIF: size from the header, then the codec (a codec that does not start rejects). */
async function decodeWithWasm(
  format: 'jpeg' | 'webp' | 'avif',
  bytes: Uint8Array,
  limits: ImageLimits,
): Promise<ImageDecodeResult> {
  const jpeg = format === 'jpeg' ? jpegFrame(bytes) : null;
  const size = format === 'jpeg' ? jpeg : format === 'webp' ? webpSize(bytes) : avifSize(bytes);
  if (size === null || size.width === 0 || size.height === 0) return { kind: 'damaged', reason: 'header' };
  if (!fits(size, limits)) return { kind: 'too_large', width: size.width, height: size.height };
  if (jpeg !== null && jpeg.components === 4) return { kind: 'unsupported', reason: 'cmyk_jpeg' };
  const animation = format === 'webp' ? webpFirstFrame(bytes) : null;
  if (animation === null && format === 'webp' && isAnimatedWebp(bytes))
    return { kind: 'damaged', reason: 'animation' };
  let image: RgbaImage;
  try {
    image = await decodeWithCodec(format, animation?.still ?? bytes);
  } catch (error) {
    if (error instanceof CodecDecodeError) return { kind: 'damaged', reason: format };
    throw error;
  }
  // The header lied (another size inside): the limits hold for the real pixels.
  if (!fits(image, limits)) return { kind: 'too_large', width: image.width, height: image.height };
  if (animation !== null) image = placeOnCanvas(image, animation.canvas, animation.left, animation.top);
  if (format === 'jpeg') image = orientRgba(image, jpegOrientation(bytes));
  return { kind: 'ok', image, format };
}

/** Decodes any supported picture into 8-bit RGBA (an SVG at `vectorSize`). */
export async function decodeImage(bytes: Uint8Array, options: DecodeOptions): Promise<ImageDecodeResult> {
  const limits: ImageLimits = { maxEdge: options.maxEdge, maxPixels: options.maxPixels };
  const format = sniffImageFormat(bytes);
  switch (format) {
    case null:
      return { kind: 'unknown_format' };
    case 'png': {
      const png = decodePng(bytes, limits);
      return png.kind === 'not_png' ? { kind: 'unknown_format' } : tagged(png, 'png');
    }
    case 'gif':
      return tagged(decodeGif(bytes, limits), 'gif');
    case 'bmp':
      return tagged(decodeBmp(bytes, limits), 'bmp');
    case 'ico':
      return tagged(decodeIco(bytes, limits), 'ico');
    case 'svg': {
      const text = svgText(bytes);
      return text === null ? { kind: 'unknown_format' } : decodeSvg(text, options);
    }
    default:
      return decodeWithWasm(format, bytes, limits);
  }
}
