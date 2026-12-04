import { FOLDER_IMAGE_EDGE_PX, FOLDER_IMAGE_MAX_BYTES } from '@shared/model';
import {
  decodeAnyImage,
  fitWithin,
  type DecodedImage,
  type EncodeStep,
  type ImageDecoder,
  type Size,
} from './image-codec';

/**
 * The picture of a folder (WP-128, ADR-269) before its upload: any image the browser shows (PNG, JPEG,
 * GIF, WebP, BMP, ICO, AVIF, SVG …) becomes a small PNG – long edge at most `FOLDER_IMAGE_EDGE_PX`,
 * aspect ratio kept (the UI fits it into its square). Always encoded again: no animation, no metadata,
 * no format the server would not take as an image. A small icon (a 16-px favicon) is enlarged by a whole
 * factor with hard edges, so it stays sharp at the 28 px of a tile on a high-density screen.
 */

/**
 * Long edge of a stored picture (the 28-px tile at a zoom of 200 % and a pixel ratio of 2 needs 112) and
 * its byte limit (PNG; else WebP, which keeps transparency) – shared with `parallax setup` (WP-146).
 */
export { FOLDER_IMAGE_EDGE_PX, FOLDER_IMAGE_MAX_BYTES };
/** Files above this size are not even decoded (memory of a giant photo). */
export const FOLDER_IMAGE_INPUT_MAX_BYTES = 25 * 1024 * 1024;

export const FOLDER_IMAGE_STEPS: readonly EncodeStep[] = [
  { type: 'image/png', quality: null },
  { type: 'image/webp', quality: 0.9 },
  { type: 'image/webp', quality: 0.75 },
];

export interface FolderImage extends Size {
  blob: Blob;
  type: 'image/png' | 'image/webp';
}

/** `decode`: no image the browser can show; `tooLarge`: the file, or even the smallest encoding. */
export type FolderImageProblem = 'decode' | 'tooLarge';

export class FolderImageError extends Error {
  constructor(readonly problem: FolderImageProblem) {
    super(`folder image ${problem}`);
    this.name = 'FolderImageError';
  }
}

/** The size of the stored picture, and whether it is drawn with hard edges. */
export function folderImageSize(
  natural: Size,
  maxEdge = FOLDER_IMAGE_EDGE_PX,
): { size: Size; pixelated: boolean } {
  const longEdge = Math.max(natural.width, natural.height);
  const factor = Math.floor(maxEdge / Math.max(1, longEdge));
  if (factor >= 2) {
    return { size: { width: natural.width * factor, height: natural.height * factor }, pixelated: true };
  }
  return { size: fitWithin(natural, maxEdge), pixelated: false };
}

/** A file that may be a picture: an image type, or none at all (`.ico` sometimes has no type). */
export function mayBeImage(file: Pick<File, 'type'>): boolean {
  return file.type === '' || file.type.startsWith('image/');
}

/** The first file of a drop or paste that may be a picture; null = none. */
export function pictureOf<T extends Pick<File, 'type'>>(files: readonly T[]): T | null {
  return files.find(mayBeImage) ?? null;
}

export interface FolderImageOptions {
  decode?: ImageDecoder;
}

/** Prepares the picture; rejects with `FolderImageError`. */
export async function prepareFolderImage(file: Blob, options: FolderImageOptions = {}): Promise<FolderImage> {
  if (file.size > FOLDER_IMAGE_INPUT_MAX_BYTES) throw new FolderImageError('tooLarge');
  const decode = options.decode ?? decodeAnyImage;
  let decoded: DecodedImage;
  try {
    decoded = await decode(file);
  } catch {
    throw new FolderImageError('decode');
  }
  try {
    if (decoded.width < 1 || decoded.height < 1) throw new FolderImageError('decode');
    const { size, pixelated } = folderImageSize({ width: decoded.width, height: decoded.height });
    let encoded = false;
    for (const step of FOLDER_IMAGE_STEPS) {
      let blob: Blob | null;
      try {
        blob = await decoded.encode(size, step, { pixelated });
      } catch {
        // A canvas the browser does not let go of (tainted): nothing to read here.
        throw new FolderImageError('decode');
      }
      if (blob === null) continue;
      encoded = true;
      // A browser without a WebP encoder answers with PNG: the type of the blob counts.
      const type = blob.type === 'image/webp' ? 'image/webp' : 'image/png';
      if (blob.size <= FOLDER_IMAGE_MAX_BYTES) return { blob, type, ...size };
    }
    throw new FolderImageError(encoded ? 'tooLarge' : 'decode');
  } finally {
    decoded.close();
  }
}
