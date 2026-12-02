import type { BlobId, HostId } from '@shared/common';
import { prepareFolderImage, type FolderImage } from '@web/lib/folder-image';
import type { ImageDecoder } from '@web/lib/image-codec';
import { uploadAttachment } from '@web/lib/upload';

/**
 * The picture of a folder (WP-128, ADR-269; lazy, with the dialog): prepared in the browser
 * (`@web/lib/folder-image`), uploaded like an image attachment to the folder's computer – the blob store
 * there keeps it (content-addressed, served with a long cache), the settings only name its id.
 */

/** File name of the upload (shown nowhere; the blob store keeps it as meta). */
export const FOLDER_IMAGE_NAME = 'folder-icon';

let decoder: ImageDecoder | null = null;

/** Replaces the decoder (tests: happy-dom has neither `createImageBitmap` nor a canvas); null restores it. */
export function setFolderImageDecoder(next: ImageDecoder | null): void {
  decoder = next;
}

/** Rejects with `FolderImageError`. */
export function prepareImage(file: Blob): Promise<FolderImage> {
  return prepareFolderImage(file, decoder === null ? {} : { decode: decoder });
}

/** Uploads the picture to the folder's computer; rejects with `UploadError`. */
export async function uploadFolderImage(
  hostId: HostId,
  image: FolderImage,
  signal: AbortSignal,
): Promise<BlobId> {
  const extension = image.type === 'image/webp' ? 'webp' : 'png';
  const ref = await uploadAttachment(
    {
      blob: image.blob,
      type: image.type,
      name: `${FOLDER_IMAGE_NAME}.${extension}`,
      width: image.width,
      height: image.height,
      hostId,
    },
    signal,
  );
  return ref.blobId;
}
