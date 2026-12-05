/**
 * WP-146 (ADR-299): a folder picture of `parallax setup`, prepared by the launcher before it travels –
 * like the UI does in the browser (`web/lib/folder-image.ts`): decoded, brought to the stored size of
 * `folderImageSize` (a larger picture shrinks with the Lanczos filter of `lib/imageResize.ts`, a small icon
 * grows by a whole factor with hard edges) and encoded again as PNG – no metadata, no animation.
 */
import { FOLDER_IMAGE_MAX_BYTES, folderImageSize } from '@shared/model';
import { enlargePixelated, resizeRgba } from '../lib/imageResize';
import { decodePng, encodePng } from '../lib/png';

/** Largest picture file `parallax setup` reads. */
export const SETUP_PICTURE_INPUT_MAX_BYTES = 4 * 1024 * 1024;
/** Longest edge of a picture `parallax setup` takes (it scales it down to the stored size). */
export const SETUP_PICTURE_INPUT_MAX_EDGE_PX = 2048;

export type PreparedPicture =
  | { kind: 'ok'; png: Buffer; width: number; height: number; source: { width: number; height: number } }
  | { kind: 'not_png' }
  | { kind: 'damaged'; reason: string }
  | { kind: 'too_large'; width: number; height: number }
  /** Even the stored size does not fit `FOLDER_IMAGE_MAX_BYTES` (cannot happen with 8-bit RGBA). */
  | { kind: 'too_big' };

export function prepareFolderPicture(bytes: Uint8Array): PreparedPicture {
  const decoded = decodePng(bytes, { maxEdge: SETUP_PICTURE_INPUT_MAX_EDGE_PX });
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
    source: { width: image.width, height: image.height },
  };
}
