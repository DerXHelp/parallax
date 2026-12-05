import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey } from '@shared/common';
import { makeError } from '@shared/errors';
import { SAMPLE_IDS } from '@shared/samples';
import { readSessionFileText, SessionFileError, sessionFileErrorOf } from './session-file';

const FILE = {
  sessionKey: makeSessionKey(LOCAL_HOST_ID, SAMPLE_IDS.entry),
  entryId: SAMPLE_IDS.entry,
  path: 'C:\\work\\plan.md',
};

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error: unknown) {
    return error;
  }
  throw new Error('expected a rejection');
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('readSessionFileText (WP-152: one /api/file reader)', () => {
  it('fetches the file of this origin without cache and returns its text', async () => {
    const fetchMock = vi.fn((_url: string, _init: RequestInit) => Promise.resolve(new Response('# Plan')));
    vi.stubGlobal('fetch', fetchMock);
    await expect(readSessionFileText(FILE, new AbortController().signal)).resolves.toBe('# Plan');
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url?.startsWith('/api/file?')).toBe(true);
    expect(init).toMatchObject({ credentials: 'same-origin', cache: 'no-store' });
  });

  it("an error answer rejects with the server's payload, a bare 404 as FILE_NOT_FOUND", async () => {
    const payload = makeError('FILE_NOT_READABLE');
    vi.stubGlobal('fetch', () => Promise.resolve(Response.json(payload, { status: 403 })));
    expect(
      sessionFileErrorOf(await failure(readSessionFileText(FILE, new AbortController().signal))),
    ).toEqual(payload);
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('gone', { status: 404 })));
    const error = await failure(readSessionFileText(FILE, new AbortController().signal));
    expect(error).toBeInstanceOf(SessionFileError);
    expect(sessionFileErrorOf(error).code).toBe('FILE_NOT_FOUND');
  });

  it('a network failure is CONNECTION_LOST, an abort keeps its reason', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
    const lost = await failure(readSessionFileText(FILE, new AbortController().signal));
    expect(sessionFileErrorOf(lost).code).toBe('CONNECTION_LOST');

    const controller = new AbortController();
    const reason = new DOMException('aborted', 'AbortError');
    vi.stubGlobal('fetch', () => {
      controller.abort(reason);
      return Promise.reject(reason);
    });
    expect(await failure(readSessionFileText(FILE, controller.signal))).toBe(reason);
  });

  it('anything else maps to INTERNAL_ERROR', () => {
    expect(sessionFileErrorOf(new Error('boom')).code).toBe('INTERNAL_ERROR');
  });
});
