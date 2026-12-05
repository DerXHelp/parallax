/**
 * WP-146 (ADR-299, ADR-300): a folder picture of `parallax setup`, prepared by the launcher before it
 * travels – like the UI does in the browser (`web/lib/folder-image.ts`): any format the browser shows
 * (`lib/imageDecode.ts`: PNG, JPEG, GIF, WebP, AVIF, BMP, ICO, SVG), brought to the stored size of
 * `folderImageSize` (a larger picture shrinks with the Lanczos filter of `lib/imageResize.ts`, a small icon
 * grows by a whole factor with hard edges, an SVG is drawn straight at that size) and encoded again as
 * PNG – no metadata, no animation.
 */
import { FOLDER_IMAGE_INPUT_MAX_BYTES, FOLDER_IMAGE_MAX_BYTES, folderImageSize } from '@shared/model';
import { decodeImage, type ImageFormat, type SvgFonts } from '../lib/imageDecode';
import { enlargePixelated, resizeRgba } from '../lib/imageResize';
import { encodePng } from '../lib/png';
import { loadSvgFonts } from '../lib/systemFonts';

/** Largest picture file `parallax setup` reads (the limit of the UI). */
export const SETUP_PICTURE_INPUT_MAX_BYTES = FOLDER_IMAGE_INPUT_MAX_BYTES;
/** Longest edge of a picture `parallax setup` decodes (it scales it down to the stored size). */
export const SETUP_PICTURE_INPUT_MAX_EDGE_PX = 16_384;
/** Most pixels of a picture `parallax setup` decodes (50 MP: 200 MB as RGBA). */
export const SETUP_PICTURE_INPUT_MAX_PIXELS = 50_000_000;

export type PreparedPicture =
  | {
      kind: 'ok';
      png: Buffer;
      width: number;
      height: number;
      format: ImageFormat;
      /** The decoded size (an SVG is drawn at the stored size right away). */
      source: { width: number; height: number };
    }
  | { kind: 'unknown_format' }
  | { kind: 'unsupported'; reason: 'cmyk_jpeg' }
  | { kind: 'damaged'; reason: string }
  | { kind: 'too_large'; width: number; height: number }
  /** Even the stored size does not fit `FOLDER_IMAGE_MAX_BYTES` (cannot happen with 8-bit RGBA). */
  | { kind: 'too_big' };

export interface PrepareOptions {
  /** Fonts for SVG text (default: a system font, `lib/systemFonts.ts`). */
  svgFonts?: () => Promise<SvgFonts | null>;
}

export async function prepareFolderPicture(
  bytes: Uint8Array,
  options: PrepareOptions = {},
): Promise<PreparedPicture> {
  const decoded = await decodeImage(bytes, {
    maxEdge: SETUP_PICTURE_INPUT_MAX_EDGE_PX,
    maxPixels: SETUP_PICTURE_INPUT_MAX_PIXELS,
    vectorSize: (natural) => folderImageSize(natural).size,
    svgFonts: options.svgFonts ?? (() => loadSvgFonts()),
  });
  if (decoded.kind !== 'ok') return decoded;
  const image = decoded.image;
  const { size, pixelated } = folderImageSize(image);
  const target = pixelated
    ? enlargePixelated(image, size.width / image.width)
    : size.width === image.width && size.height === image.height
      ? image
      : resizeRgba(image, size.width, size.height);
  const png = encodePng(target);
  if (png.length > FOLDER_IMAGE_MAX_BYTES) return { kind: 'too_big' };
  return {
    kind: 'ok',
    png,
    width: target.width,
    height: target.height,
    format: decoded.format,
    source: { width: image.width, height: image.height },
  };
}
