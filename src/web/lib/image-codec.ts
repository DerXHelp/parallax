/**
 * Decoding and encoding images in the browser (ADR-103; WP-128: moved here from
 * `features/composer/lib/images.ts`, shared by the composer's attachments and the pictures of folders):
 * decode a file, draw it at another size on a 2D canvas and encode it again. Tests replace the decoder
 * (happy-dom has neither `createImageBitmap` nor a canvas).
 */

export interface Size {
  width: number;
  height: number;
}

/** Size with the long edge at most `maxEdge` (aspect ratio kept, never below 1 px, never enlarged). */
export function fitWithin(size: Size, maxEdge: number): Size {
  const longEdge = Math.max(size.width, size.height);
  if (longEdge <= maxEdge) return { width: size.width, height: size.height };
  const scale = maxEdge / longEdge;
  return {
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  };
}

export interface EncodeStep {
  type: 'image/png' | 'image/jpeg' | 'image/webp';
  /** JPEG/WebP quality (0–1); PNG has none. */
  quality: number | null;
}

export interface DrawOptions {
  /** WP-128: hard pixel edges (a small icon enlarged by a whole factor stays sharp). */
  pixelated?: boolean;
}

/** A decoded image: its size, an encoder at another size, and the release of the bitmap. */
export interface DecodedImage extends Size {
  /** Draws the image at `size` and encodes it; null when the browser cannot encode. */
  encode(size: Size, step: EncodeStep, options?: DrawOptions): Promise<Blob | null>;
  close(): void;
}

/** Decoder (replaced in tests). */
export type ImageDecoder = (file: Blob) => Promise<DecodedImage>;

/** Draws `source` on a canvas of `size` and encodes it; null when the browser has no encoder for it. */
function drawAndEncode(
  source: CanvasImageSource,
  size: Size,
  step: EncodeStep,
  options: DrawOptions = {},
): Promise<Blob | null> {
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (context === null) return Promise.resolve(null);
  if (step.type === 'image/jpeg') {
    // JPEG has no alpha: transparent screenshot parts would turn black.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, size.width, size.height);
  }
  if (options.pixelated === true) {
    context.imageSmoothingEnabled = false;
  } else {
    context.imageSmoothingQuality = 'high';
  }
  context.drawImage(source, 0, 0, size.width, size.height);
  // A canvas the browser considers tainted throws here: the promise rejects (no image to read).
  return new Promise((resolve) => {
    canvas.toBlob(
      (blob) => {
        resolve(blob);
      },
      step.type,
      step.quality ?? undefined,
    );
  });
}

/** `createImageBitmap` + a 2D canvas (`toBlob`). */
export const decodeWithCanvas: ImageDecoder = async (file) => {
  const bitmap = await createImageBitmap(file);
  return {
    width: bitmap.width,
    height: bitmap.height,
    close: () => {
      bitmap.close();
    },
    encode: (size, step, options) => drawAndEncode(bitmap, size, step, options),
  };
};

/** Edge of an image without a size of its own (an SVG with only a `viewBox`). */
const FALLBACK_EDGE = 256;

/**
 * Through an `<img>` (blob URL, allowed by the page CSP): what `createImageBitmap` does not take from a
 * blob – SVG above all. An SVG in an image runs no script and loads nothing.
 */
const decodeWithElement: ImageDecoder = async (file) => {
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
  return {
    width: image.naturalWidth > 0 ? image.naturalWidth : FALLBACK_EDGE,
    height: image.naturalHeight > 0 ? image.naturalHeight : FALLBACK_EDGE,
    close: () => {
      URL.revokeObjectURL(url);
    },
    encode: (size, step, options) => drawAndEncode(image, size, step, options),
  };
};

/** WP-128: every format the browser shows (PNG, JPEG, GIF, WebP, BMP, ICO, AVIF, SVG …). */
export const decodeAnyImage: ImageDecoder = async (file) => {
  try {
    return await decodeWithCanvas(file);
  } catch {
    return await decodeWithElement(file);
  }
};
