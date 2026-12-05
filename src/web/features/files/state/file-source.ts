import type { FileView } from '@shared/http';
import { sessionFileUrl } from '@web/lib/host-urls';
import { readSessionFileText, sessionFileErrorOf, type SessionFileTarget } from '@web/lib/session-file';

/**
 * Where the viewer gets file CONTENT from (WP-54, ADR-142): by default `GET /api/file` of the own
 * origin (`fetch` same-origin, `no-store`; `<img>`/`<iframe>` use the same URL). Playground and tests
 * replace it with `setFileSource` – no server needed (the "loader seam" for wave 2).
 * WP-80: a file of another computer's session comes through this server's forwarding route
 * (`sessionFileUrl`, same origin).
 * Metadata never comes from here: `file.stat` goes over the WebSocket like every command.
 */

/** A failed content request (the one class of `@web/lib/session-file`, WP-152). */
export { SessionFileError as FileLoadError } from '@web/lib/session-file';

/** Where a file lives: the session (host), its entry and the absolute path. */
export type FileRef = SessionFileTarget;

export interface FileSource {
  /** Text of a text/Markdown file as GET /api/file sends it (UTF-8, maybe cut); rejects with FileLoadError. */
  text(file: FileRef, signal: AbortSignal): Promise<string>;
  /**
   * URL of the content for `<img>`, `<iframe>` and "Download"; WP-129: `view` `html` – the HTML
   * page as a sandboxed document (ADR-271).
   */
  url(file: FileRef, view?: FileView): string;
}

/** The real source: `GET /api/file?entryId&path` of this origin (`readSessionFileText`). */
export const httpFileSource: FileSource = {
  text: readSessionFileText,
  url: (file, view) => sessionFileUrl(file.sessionKey, file.entryId, file.path, view),
};

let current: FileSource = httpFileSource;

/** Replaces the content source (playground, tests); `null` restores GET /api/file. */
export function setFileSource(source: FileSource | null): void {
  current = source ?? httpFileSource;
}

export function getFileSource(): FileSource {
  return current;
}

/** ErrorPayload of anything a load threw (FileLoadError → its payload). */
export const loadErrorOf = sessionFileErrorOf;
