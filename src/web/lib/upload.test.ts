import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey } from '@shared/common';
import { makeError } from '@shared/errors';
import { API_PATHS, hostAttachmentsPath } from '@shared/http';
import { SAMPLE_IDS, SAMPLE_REMOTE_HOST_ID, sampleBlobRef } from '@shared/samples';
import {
  httpUploader,
  UPLOAD_NAME_MAX,
  UploadError,
  uploadName,
  uploadQuery,
  type UploadRequest,
} from './upload';

const IMAGE = {
  blob: new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }),
  type: 'image/png',
  name: 'Bildschirmfoto 1.png',
  width: 1568,
  height: 882,
} as const satisfies UploadRequest;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('httpUploader (ADR-103, WP-33 route)', () => {
  it('posts the raw bytes with type, name and size and parses the blob ref', async () => {
    const ref = sampleBlobRef({ name: IMAGE.name, width: 1568, height: 882 });
    const fetchMock = vi.fn((_url: string, _init: RequestInit) =>
      Promise.resolve(json(200, { attachment: ref })),
    );
    vi.stubGlobal('fetch', fetchMock);
    const result = await httpUploader(IMAGE, new AbortController().signal);
    expect(result).toEqual(ref);
    const call = fetchMock.mock.calls[0];
    expect(call?.[0]).toBe(`${API_PATHS.attachments}?name=Bildschirmfoto+1.png&width=1568&height=882`);
    expect(call?.[1]).toMatchObject({
      method: 'POST',
      body: IMAGE.blob,
      headers: { 'Content-Type': 'image/png' },
      credentials: 'same-origin',
    });
    expect(uploadQuery({ ...IMAGE, name: 'x'.repeat(300) })).toContain(`name=${'x'.repeat(260)}&`);
  });

  it('sends the upload to the computer of the session (WP-80)', () => {
    const local = uploadQuery({ ...IMAGE, sessionKey: makeSessionKey(LOCAL_HOST_ID, SAMPLE_IDS.entry) });
    expect(local.startsWith(`${API_PATHS.attachments}?`)).toBe(true);
    expect(uploadQuery({ ...IMAGE, sessionKey: null }).startsWith(`${API_PATHS.attachments}?`)).toBe(true);
    const remote = uploadQuery({
      ...IMAGE,
      sessionKey: makeSessionKey(SAMPLE_REMOTE_HOST_ID, SAMPLE_IDS.entry),
    });
    expect(remote.startsWith(`${hostAttachmentsPath(SAMPLE_REMOTE_HOST_ID)}?`)).toBe(true);
    expect(remote).toContain('name=');
  });

  it('WP-128: without a session, to the given computer', () => {
    expect(
      uploadQuery({ ...IMAGE, hostId: SAMPLE_REMOTE_HOST_ID }).startsWith(
        `${hostAttachmentsPath(SAMPLE_REMOTE_HOST_ID)}?`,
      ),
    ).toBe(true);
    expect(uploadQuery({ ...IMAGE, hostId: LOCAL_HOST_ID }).startsWith(`${API_PATHS.attachments}?`)).toBe(
      true,
    );
  });

  it.each([
    ['application/pdf', 'Architecture review.pdf'],
    ['application/octet-stream', 'build output.zip'],
  ] as const)('ADR-146: %s goes raw with its type and name, without a size', async (type, name) => {
    const ref = sampleBlobRef({ mediaType: type, name, width: null, height: null });
    const fetchMock = vi.fn((_url: string, _init: RequestInit) =>
      Promise.resolve(json(200, { attachment: ref })),
    );
    vi.stubGlobal('fetch', fetchMock);
    const blob = new Blob([new Uint8Array([37, 80, 68, 70])]);
    await expect(httpUploader({ blob, type, name }, new AbortController().signal)).resolves.toEqual(ref);
    const call = fetchMock.mock.calls[0];
    expect(call?.[0]).toBe(`${API_PATHS.attachments}?${new URLSearchParams({ name }).toString()}`);
    expect(call?.[1]).toMatchObject({ body: blob, headers: { 'Content-Type': type } });
  });

  it('a long name keeps its extension when cut', () => {
    const name = uploadName(`${'n'.repeat(300)}.pdf`);
    expect(name).toHaveLength(UPLOAD_NAME_MAX);
    expect(name.endsWith('.pdf')).toBe(true);
  });

  it.each([
    [413, makeError('PAYLOAD_TOO_LARGE')],
    [415, makeError('UNSUPPORTED_MEDIA_TYPE')],
  ])('HTTP %i → the server error payload', async (status, payload) => {
    vi.stubGlobal('fetch', () => Promise.resolve(json(status, payload)));
    await expect(httpUploader(IMAGE, new AbortController().signal)).rejects.toEqual(new UploadError(payload));
  });

  it('without a payload the status decides; a failed request is CONNECTION_LOST', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('', { status: 413 })));
    await expect(httpUploader(IMAGE, new AbortController().signal)).rejects.toMatchObject({
      payload: { code: 'PAYLOAD_TOO_LARGE' },
    });
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    await expect(httpUploader(IMAGE, new AbortController().signal)).rejects.toMatchObject({
      payload: { code: 'CONNECTION_LOST' },
    });
    vi.stubGlobal('fetch', () => Promise.resolve(json(200, { attachment: { blobId: 'nope' } })));
    await expect(httpUploader(IMAGE, new AbortController().signal)).rejects.toMatchObject({
      payload: { code: 'INVALID_MESSAGE' },
    });
  });
});
