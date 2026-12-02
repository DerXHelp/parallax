import { LIMITS } from '@shared/common';
import { ATTACHMENT_MEDIA_TYPES, type AttachmentMediaType } from '@shared/http';
import {
  decodeWithCanvas,
  fitWithin,
  type DecodedImage,
  type EncodeStep,
  type ImageDecoder,
  type Size,
} from '@web/lib/image-codec';
import { fileNameForMediaType } from '@web/lib/media-types';

// WP-128: decoding and encoding live in `@web/lib/image-codec` (also the pictures of folders).
export { decodeWithCanvas, fitWithin };
export type { DecodedImage, EncodeStep, ImageDecoder, Size };

/**
 * Client-side preparation of image attachments before the upload (ADR-103, WP-37 §4): decode with
 * `createImageBitmap`, scale the long edge to `LIMITS.imageMaxEdgePx`, encode as PNG; above
 * `LIMITS.imageBytes` as JPEG with quality 0.9 → 0.8 → 0.7, else an error. An image that needs
 * neither scaling nor a smaller file stays as it is (no needless re-encoding of a small JPEG as a
 * larger PNG; a small GIF keeps its animation). A GIF above the edge limit is scaled like any other
 * image (R4W-26) – its animation is lost then. Such an unchanged file goes up with `file.type`
 * (from the extension); the server stores the type its magic bytes show (CR2-08, ADR-134), so a
 * renamed image (`photo.png` that is a JPEG) needs no re-encoding here.
 */

export function isAttachmentType(type: string): type is AttachmentMediaType {
  return (ATTACHMENT_MEDIA_TYPES as readonly string[]).includes(type);
}

/** Encodings tried in order until one fits `LIMITS.imageBytes` (ADR-103). */
export const ENCODE_STEPS: readonly EncodeStep[] = [
  { type: 'image/png', quality: null },
  { type: 'image/jpeg', quality: 0.9 },
  { type: 'image/jpeg', quality: 0.8 },
  { type: 'image/jpeg', quality: 0.7 },
];

export interface PreparedImage extends Size {
  blob: Blob;
  type: AttachmentMediaType;
  /** File name matching the type (`shot.png` → `shot.jpg` after a JPEG step). */
  name: string;
}

/** `type`: not an image type of the API; `decode`: unreadable; `tooLarge`: even JPEG 0.7 is too big. */
export type ImageProblem = 'type' | 'decode' | 'tooLarge';

export class ImagePrepareError extends Error {
  constructor(readonly problem: ImageProblem) {
    super(`image ${problem}`);
    this.name = 'ImagePrepareError';
  }
}

/** `name` with the extension of `type` (pasted images are often just "image.png"). */
export function nameForType(name: string, type: AttachmentMediaType): string {
  return fileNameForMediaType(name, type);
}

export interface PrepareOptions {
  decode?: ImageDecoder;
  maxEdge?: number;
  maxBytes?: number;
}

/** Prepares one image for the upload; rejects with `ImagePrepareError`. */
export async function prepareImage(file: File, options: PrepareOptions = {}): Promise<PreparedImage> {
  const maxEdge = options.maxEdge ?? LIMITS.imageMaxEdgePx;
  const maxBytes = options.maxBytes ?? LIMITS.imageBytes;
  const decode = options.decode ?? decodeWithCanvas;
  const type = file.type;
  if (!isAttachmentType(type)) throw new ImagePrepareError('type');
  let decoded: DecodedImage;
  try {
    decoded = await decode(file);
  } catch {
    throw new ImagePrepareError('decode');
  }
  try {
    const original: Size = { width: decoded.width, height: decoded.height };
    const target = fitWithin(original, maxEdge);
    const unscaled = target.width === original.width && target.height === original.height;
    if (file.size <= maxBytes && unscaled) {
      return { blob: file, type, name: nameForType(file.name, type), ...original };
    }
    for (const step of ENCODE_STEPS) {
      const blob = await decoded.encode(target, step);
      if (blob !== null && blob.size <= maxBytes) {
        return { blob, type: step.type, name: nameForType(file.name, step.type), ...target };
      }
    }
    throw new ImagePrepareError('tooLarge');
  } finally {
    decoded.close();
  }
}
