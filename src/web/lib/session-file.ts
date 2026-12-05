import type { EntryId } from '@shared/common';
import { errorPayloadSchema, makeError, type ErrorPayload } from '@shared/errors';
import { sessionFileUrl } from './host-urls';

/**
 * Text of a session's file over `GET /api/file?entryId&path` of this origin (cookie, Sec-Fetch-Site
 * same-origin, `no-store`) – WP-80: for another computer's session its forwarding route
 * (`sessionFileUrl`). The one reader of the file viewer and the plan tab (WP-152); both keep their
 * own seam for the playground and tests.
 */

/** Where a file lives: the session (host), its entry and the absolute path. */
export interface SessionFileTarget {
  sessionKey: string;
  entryId: EntryId;
  path: string;
}

/** A failed content request with the server's ErrorPayload (or a client-side substitute). */
export class SessionFileError extends Error {
  readonly error: ErrorPayload;
  constructor(error: ErrorPayload) {
    super(error.message ?? error.code);
    this.name = 'SessionFileError';
    this.error = error;
  }
}

async function errorOf(response: Response): Promise<ErrorPayload> {
  try {
    const parsed = errorPayloadSchema.safeParse(await response.json());
    if (parsed.success) return parsed.data;
  } catch {
    // Not a JSON error body.
  }
  return makeError(response.status === 404 ? 'FILE_NOT_FOUND' : 'INTERNAL_ERROR', {
    status: response.status,
  });
}

/**
 * The file's text as the server sends it (UTF-8, maybe cut). Rejects with a SessionFileError – a
 * network failure as `CONNECTION_LOST` – or with the abort reason once `signal` aborted.
 */
export async function readSessionFileText(file: SessionFileTarget, signal: AbortSignal): Promise<string> {
  let response: Response;
  try {
    response = await fetch(sessionFileUrl(file.sessionKey, file.entryId, file.path), {
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new SessionFileError(makeError('CONNECTION_LOST'));
  }
  if (!response.ok) throw new SessionFileError(await errorOf(response));
  return response.text();
}

/** ErrorPayload of anything a read threw (SessionFileError → its payload). */
export function sessionFileErrorOf(error: unknown): ErrorPayload {
  return error instanceof SessionFileError ? error.error : makeError('INTERNAL_ERROR');
}
