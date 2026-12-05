/** WP-128 (ADR-269): the picture of a folder before its upload. */
import { describe, expect, it, vi } from 'vitest';
import {
  FOLDER_IMAGE_EDGE_PX,
  FOLDER_IMAGE_INPUT_MAX_BYTES,
  FOLDER_IMAGE_MAX_BYTES,
  FolderImageError,
  folderImageSize,
  mayBeImage,
  pictureOf,
  prepareFolderImage,
} from './folder-image';
import type { DecodedImage, DrawOptions, EncodeStep, Size } from './image-codec';

/** A decoder of the given size whose encoder returns `bytesFor(step)` bytes (null = cannot encode). */
function fakeDecoder(natural: Size, bytesFor: (step: EncodeStep) => number | null = () => 1000) {
  const encoded: { size: Size; step: EncodeStep; options: DrawOptions | undefined }[] = [];
  const close = vi.fn();
  const decode = vi.fn((): Promise<DecodedImage> =>
    Promise.resolve({
      ...natural,
      close,
      encode: (size, step, options) => {
        encoded.push({ size, step, options });
        const bytes = bytesFor(step);
        return Promise.resolve(
          bytes === null ? null : new Blob([new Uint8Array(bytes)], { type: step.type }),
        );
      },
    }),
  );
  return { decode, encoded, close };
}

const file = (type = 'image/x-icon', bytes = 100) => new File([new Uint8Array(bytes)], 'logo.ico', { type });

describe('folderImageSize', () => {
  it.each([
    [{ width: 1024, height: 512 }, { width: 256, height: 128 }, false],
    [{ width: 256, height: 256 }, { width: 256, height: 256 }, false],
    [{ width: 200, height: 160 }, { width: 200, height: 160 }, false],
    // A favicon: enlarged by a whole factor with hard edges.
    [{ width: 16, height: 16 }, { width: 256, height: 256 }, true],
    [{ width: 48, height: 32 }, { width: 240, height: 160 }, true],
  ])('%o → %o (pixelated %s)', (natural, size, pixelated) => {
    expect(folderImageSize(natural)).toEqual({ size, pixelated });
  });

  it('never above the edge', () => {
    for (const edge of [1, 7, 33, 63, 64, 65, 127, 129, 255, 257, 4000]) {
      const { size } = folderImageSize({ width: edge, height: Math.max(1, Math.round(edge / 3)) });
      expect(Math.max(size.width, size.height)).toBeLessThanOrEqual(FOLDER_IMAGE_EDGE_PX);
    }
  });
});

describe('prepareFolderImage', () => {
  it('always a new PNG, scaled, the bitmap released', async () => {
    const fake = fakeDecoder({ width: 1024, height: 512 });
    const image = await prepareFolderImage(file('image/jpeg'), { decode: fake.decode });
    expect(image).toMatchObject({ type: 'image/png', width: 256, height: 128 });
    expect(fake.encoded).toEqual([
      {
        size: { width: 256, height: 128 },
        step: { type: 'image/png', quality: null },
        options: { pixelated: false },
      },
    ]);
    expect(fake.close).toHaveBeenCalledTimes(1);
  });

  it('a PNG above the limit becomes WebP (it keeps transparency)', async () => {
    const fake = fakeDecoder({ width: 128, height: 128 }, (step) =>
      step.type === 'image/png' ? FOLDER_IMAGE_MAX_BYTES + 1 : 5000,
    );
    const image = await prepareFolderImage(file(), { decode: fake.decode });
    expect(image.type).toBe('image/webp');
    expect(fake.encoded.map(({ step }) => step.type)).toEqual(['image/png', 'image/webp']);
  });

  it('too large even as WebP, or as a file', async () => {
    const fake = fakeDecoder({ width: 128, height: 128 }, () => FOLDER_IMAGE_MAX_BYTES + 1);
    await expect(prepareFolderImage(file(), { decode: fake.decode })).rejects.toEqual(
      new FolderImageError('tooLarge'),
    );
    expect(fake.close).toHaveBeenCalledTimes(1);
    const huge = fakeDecoder({ width: 10, height: 10 });
    await expect(
      prepareFolderImage(file('image/png', FOLDER_IMAGE_INPUT_MAX_BYTES + 1), { decode: huge.decode }),
    ).rejects.toMatchObject({ problem: 'tooLarge' });
    // Not even decoded.
    expect(huge.decode).not.toHaveBeenCalled();
  });

  it('no picture: the decoder refuses, the browser cannot encode, or no pixels', async () => {
    const refusing = vi.fn(() => Promise.reject(new Error('not an image')));
    await expect(prepareFolderImage(file('text/plain'), { decode: refusing })).rejects.toMatchObject({
      problem: 'decode',
    });
    const mute = fakeDecoder({ width: 64, height: 64 }, () => null);
    await expect(prepareFolderImage(file(), { decode: mute.decode })).rejects.toMatchObject({
      problem: 'decode',
    });
    const empty = fakeDecoder({ width: 0, height: 0 });
    await expect(prepareFolderImage(file(), { decode: empty.decode })).rejects.toMatchObject({
      problem: 'decode',
    });
    expect(empty.close).toHaveBeenCalledTimes(1);
  });

  it('an encoder that throws (a tainted canvas) is a picture that cannot be read', async () => {
    const close = vi.fn();
    const decode = (): Promise<DecodedImage> =>
      Promise.resolve({
        width: 16,
        height: 16,
        close,
        encode: () => Promise.reject(new DOMException('tainted', 'SecurityError')),
      });
    await expect(prepareFolderImage(file(), { decode })).rejects.toMatchObject({ problem: 'decode' });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('a file may be a picture by its type, or without one (an .ico on some systems)', () => {
    expect(mayBeImage({ type: 'image/vnd.microsoft.icon' })).toBe(true);
    expect(mayBeImage({ type: 'image/svg+xml' })).toBe(true);
    expect(mayBeImage({ type: '' })).toBe(true);
    expect(mayBeImage({ type: 'application/pdf' })).toBe(false);
  });

  it('a drop or paste gives its first file that may be a picture', () => {
    const pdf = { type: 'application/pdf' };
    const ico = { type: '' };
    expect(pictureOf([pdf, ico, { type: 'image/png' }])).toBe(ico);
    expect(pictureOf([pdf])).toBeNull();
    expect(pictureOf([])).toBeNull();
  });
});
