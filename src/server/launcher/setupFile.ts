/**
 * WP-146 (ADR-299): reads the setup file of `parallax setup <file>` – JSON (a leading BOM is fine),
 * checked with `setupDocumentSchema`, every finding with its place – and the pictures it names
 * (absolute, or relative to the setup file; every format the UI takes, brought to the stored size by
 * `setup/picture.ts`), as the body of `POST /api/launcher/setup`. Only regular files are
 * read (`openRegularFile`, never a FIFO or device); the server checks the document and the pictures again.
 */
import path from 'node:path';
import { LAUNCHER_SETUP_BODY_LIMIT_BYTES } from '@shared/http';
import type { PathRules } from '@shared/paths';
import { setupDocumentSchema, type SetupDocument } from '@shared/setup';
import { openRegularFile } from '../lib/fileRead';
import { HOST_PATH_RULES, fsErrorCode } from '../lib/paths';
import {
  SETUP_PICTURE_INPUT_MAX_BYTES,
  SETUP_PICTURE_INPUT_MAX_EDGE_PX,
  SETUP_PICTURE_INPUT_MAX_PIXELS,
  prepareFolderPicture,
  type PreparedPicture,
} from '../setup/picture';
import { CommandError } from '../sync/ports';

/** Largest setup file (200 projects with long commands fit). */
export const SETUP_FILE_MAX_BYTES = 4 * 1024 * 1024;
/** Schema findings listed at most. */
const MAX_LISTED_ISSUES = 50;

/** Reads at most `maxBytes` of a regular file; `too_big` when there is more. */
export type ReadLimited = (file: string, maxBytes: number) => Promise<Buffer | 'too_big'>;

export interface SetupFileBody {
  document: SetupDocument;
  /** `image` value as written in the file → the prepared PNG as base64. */
  images: Record<string, string>;
}

export type SetupFileResult =
  { kind: 'ok'; file: string; body: SetupFileBody } | { kind: 'error'; lines: string[] };

export const readLimited: ReadLimited = async (file, maxBytes) => {
  const handle = await openRegularFile(file);
  try {
    const buffer = Buffer.alloc(maxBytes + 1);
    let total = 0;
    while (total < buffer.length) {
      const { bytesRead } = await handle.read(buffer, total, buffer.length - total, total);
      if (bytesRead === 0) break;
      total += bytesRead;
    }
    return total > maxBytes ? 'too_big' : buffer.subarray(0, total);
  } finally {
    await handle.close();
  }
};

/** Why a file could not be read, in words. */
function readProblem(error: unknown): string {
  if (error instanceof CommandError) {
    const reason = error.error.params.reason;
    return `not readable (${typeof reason === 'string' ? reason : error.error.code})`;
  }
  const code = fsErrorCode(error);
  if (code === 'ENOENT') return 'not there';
  if (code === 'EACCES' || code === 'EPERM') return 'not readable (no permission)';
  if (code === 'EISDIR') return 'a folder, not a file';
  return `not readable (${code ?? (error instanceof Error ? error.message : String(error))})`;
}

/** The place of a schema finding: `favorites[2].profile`, `projects["/srv/app"].setup`. */
export function issuePath(segments: readonly PropertyKey[]): string {
  let text = '';
  for (const segment of segments) {
    if (typeof segment === 'number') text += `[${String(segment)}]`;
    else if (typeof segment === 'string' && /^[A-Za-z_$][\w$]*$/u.test(segment))
      text += text === '' ? segment : `.${segment}`;
    else text += `[${JSON.stringify(String(segment))}]`;
  }
  return text === '' ? '(top level)' : text;
}

/** Why a picture cannot be used, in words (after "the picture <path>"). */
function pictureProblem(problem: Exclude<PreparedPicture, { kind: 'ok' }>): string {
  switch (problem.kind) {
    case 'unknown_format':
      return 'is in no format Parallax reads (PNG, JPEG, GIF, WebP, AVIF, BMP, ICO, SVG)';
    case 'unsupported':
      return 'is a CMYK JPEG, which Parallax cannot convert - save it in RGB or as PNG';
    case 'damaged':
      return `is damaged (${problem.reason})`;
    case 'too_large':
      return (
        `has ${String(problem.width)} x ${String(problem.height)} px - at most ` +
        `${String(SETUP_PICTURE_INPUT_MAX_EDGE_PX)} px per edge and ` +
        `${String(SETUP_PICTURE_INPUT_MAX_PIXELS / 1_000_000)} megapixels`
      );
    case 'too_big':
      return 'is too large even after scaling';
  }
}

export async function loadSetupFile(
  file: string,
  options: {
    cwd: string;
    read?: ReadLimited;
    rules?: PathRules;
    /** Test seam: decode and scale a picture (default `prepareFolderPicture`). */
    prepare?: (bytes: Uint8Array) => Promise<PreparedPicture>;
  },
): Promise<SetupFileResult> {
  const read = options.read ?? readLimited;
  const prepare = options.prepare ?? prepareFolderPicture;
  const rules = options.rules ?? HOST_PATH_RULES;
  const paths = rules.flavor === 'win32' ? path.win32 : path.posix;
  const absolute = paths.resolve(options.cwd, file);
  let bytes: Buffer | 'too_big';
  try {
    bytes = await read(absolute, SETUP_FILE_MAX_BYTES);
  } catch (error) {
    return { kind: 'error', lines: [`The setup file ${absolute} is ${readProblem(error)}.`] };
  }
  if (bytes === 'too_big') {
    return {
      kind: 'error',
      lines: [`The setup file ${absolute} is larger than ${String(SETUP_FILE_MAX_BYTES >> 20)} MB.`],
    };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/u, ''));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { kind: 'error', lines: [`The setup file ${absolute} is no valid JSON: ${reason}`] };
  }
  const parsed = setupDocumentSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues;
    return {
      kind: 'error',
      lines: [
        `The setup file ${absolute} does not fit the format (README "Einrichtung per Datei"):`,
        ...issues.slice(0, MAX_LISTED_ISSUES).map((issue) => `  ${issuePath(issue.path)}: ${issue.message}`),
        ...(issues.length > MAX_LISTED_ISSUES
          ? [`  … and ${String(issues.length - MAX_LISTED_ISSUES)} more`]
          : []),
      ],
    };
  }
  const document = parsed.data;
  const images: Record<string, string> = {};
  const problems: string[] = [];
  for (const list of ['favorites', 'folderIcons'] as const) {
    for (const [index, entry] of (document[list] ?? []).entries()) {
      const key = entry.image;
      if (key === null || Object.hasOwn(images, key)) continue;
      const field = `${list}[${String(index)}].image`;
      const target = rules.isAbsolute(key) ? key : paths.resolve(paths.dirname(absolute), key);
      const issue = rules.issue(target);
      if (issue !== null) {
        problems.push(`  ${field}: the picture path ${target} is not allowed (${issue}).`);
        continue;
      }
      let picture: Buffer | 'too_big';
      try {
        picture = await read(target, SETUP_PICTURE_INPUT_MAX_BYTES);
      } catch (error) {
        problems.push(`  ${field}: the picture ${target} is ${readProblem(error)}.`);
        continue;
      }
      if (picture === 'too_big') {
        problems.push(
          `  ${field}: the picture ${target} is larger than ${String(SETUP_PICTURE_INPUT_MAX_BYTES >> 20)} MB.`,
        );
        continue;
      }
      let prepared: PreparedPicture;
      try {
        prepared = await prepare(picture);
      } catch (error) {
        // A decoder that does not load (a broken installation), not the picture.
        const reason = error instanceof Error ? error.message : String(error);
        problems.push(`  ${field}: the picture ${target} cannot be decoded here (${reason}).`);
        continue;
      }
      if (prepared.kind === 'ok') images[key] = prepared.png.toString('base64');
      else problems.push(`  ${field}: the picture ${target} ${pictureProblem(prepared)}.`);
    }
  }
  if (problems.length > 0) {
    return { kind: 'error', lines: [`The pictures of ${absolute} cannot be read:`, ...problems] };
  }
  const body: SetupFileBody = { document, images };
  // Room for force/check and the JSON around it.
  if (Buffer.byteLength(JSON.stringify(body)) + 100 > LAUNCHER_SETUP_BODY_LIMIT_BYTES) {
    return {
      kind: 'error',
      lines: [
        `The setup file ${absolute} and its pictures are larger than ${String(LAUNCHER_SETUP_BODY_LIMIT_BYTES >> 20)} MB together - use smaller pictures.`,
      ],
    };
  }
  return { kind: 'ok', file: absolute, body };
}
