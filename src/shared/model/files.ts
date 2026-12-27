/** Folder browser, files, plan versions (part of `@shared/model`; import from there). */
import { z } from 'zod';
import { LIMITS, conversationIdSchema, decisionIdSchema, isoDateTimeSchema } from '../common';
import { errorPayloadSchema } from '../errors';
import { decisionOutcomeSchema } from './entries';

// =====================================================================================
// 5.12 Folder browser (Phase 2, ADR-119)
// =====================================================================================

export const fsEntrySchema = z.object({
  name: z.string(),
  /** Absolute path (listed path + name) – usable as session.create.cwd as is. */
  path: z.string(),
  /** 'drive' and 'home' only in the roots; 'link' = junction/symlink to a directory. */
  kind: z.enum(['drive', 'home', 'directory', 'link']),
  /** Heuristic: name starts with '.' or is a known system folder ($Recycle.Bin, System Volume Information …). */
  hidden: z.boolean(),
});
export type FsEntry = z.infer<typeof fsEntrySchema>;

export const fsListingSchema = z.object({
  /** null = the roots (drives + user folder). */
  path: z.string().nullable(),
  /** null at a drive root and for the roots. */
  parent: z.string().nullable(),
  /** Directories only, sorted case-insensitively by name. */
  entries: z.array(fsEntrySchema),
  /** More than LIMITS.fsListMax directories. */
  truncated: z.boolean(),
});
export type FsListing = z.infer<typeof fsListingSchema>;

// =====================================================================================
// 5.13 Files (Phase 3, ADR-141 … ADR-146)
// =====================================================================================

export const FILE_KINDS = ['text', 'markdown', 'image', 'pdf', 'binary', 'directory'] as const;
export const fileKindSchema = z.enum(FILE_KINDS);
export type FileKind = z.infer<typeof fileKindSchema>;

/** Source encoding of a text file; GET /api/file always answers UTF-8 (ADR-142). */
export const TEXT_ENCODINGS = ['utf-8', 'utf-16le', 'utf-16be', 'windows-1252'] as const;
export const textEncodingSchema = z.enum(TEXT_ENCODINGS);
export type TextEncoding = z.infer<typeof textEncodingSchema>;

/** Why the path may be read (ADR-141): below a root, or listed in the session file index. */
export const FILE_ACCESS = ['cwd', 'additional', 'attachments', 'session'] as const;
export const fileAccessSchema = z.enum(FILE_ACCESS);
export type FileAccess = z.infer<typeof fileAccessSchema>;

export const fileInfoSchema = z.object({
  /** As requested (absolute) – used for display and actions. */
  path: z.string(),
  /** After links (realpath); equals `path` without links. */
  realPath: z.string(),
  kind: fileKindSchema,
  /** Content-Type of GET /api/file (text/markdown: 'text/plain; charset=utf-8'); null = not served. */
  mediaType: z.string().nullable(),
  bytes: z.number().int().nonnegative(),
  mtimeMs: z.number().nonnegative(),
  encoding: textEncodingSchema.nullable(),
  /** The viewer can show it (text/markdown always, image/pdf up to LIMITS.fileBinaryBytes). */
  previewable: z.boolean(),
  /** Text larger than LIMITS.fileTextBytes: GET /api/file sends the first part (cut at a line end). */
  truncated: z.boolean(),
  access: fileAccessSchema,
});
export type FileInfo = z.infer<typeof fileInfoSchema>;

/** One answer of file.statMany – never throws per path. */
export const fileStatResultSchema = z.discriminatedUnion('ok', [
  z.object({ path: z.string(), ok: z.literal(true), file: fileInfoSchema }),
  z.object({ path: z.string(), ok: z.literal(false), error: errorPayloadSchema }),
]);
export type FileStatResult = z.infer<typeof fileStatResultSchema>;

/** file.open targets (ADR-144). */
export const FILE_OPEN_TARGETS = ['editor', 'explorer', 'default'] as const;
export const fileOpenTargetSchema = z.enum(FILE_OPEN_TARGETS);
export type FileOpenTarget = z.infer<typeof fileOpenTargetSchema>;

/**
 * "Dateien dieser Session" (ADR-145). WP-129 (ADR-272): `sent` – a file Claude handed to the user
 * (SendUserFile, the local file of an Artifact publish).
 */
export const SESSION_FILE_OPS = ['read', 'written', 'edited', 'plan', 'output', 'attached', 'sent'] as const;
export const sessionFileOpSchema = z.enum(SESSION_FILE_OPS);
export type SessionFileOp = z.infer<typeof sessionFileOpSchema>;

/**
 * One line per delivered file in the result text of SendUserFile (CLI 2.1.3xx):
 * `  <absolute path> → file_uuid: <uuid>` below `n file(s) delivered to user.`
 */
const SENT_FILE_LINE = /^\s+(\S.*?)\s+→\s+file_uuid:/;

/**
 * WP-129 (ADR-272): the paths a SendUserFile result text lists, in its order (the CLI resolved them
 * against its cwd). The session index (`sent`) and the card in the transcript read it alike, so the
 * card links exactly what the index allows.
 */
export function sentFileResultPaths(text: string): string[] {
  const paths: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = SENT_FILE_LINE.exec(line);
    if (match?.[1] !== undefined) paths.push(match[1]);
  }
  return paths;
}

/**
 * WP-169: the tool of Claude Code's `claude-artifacts` server that saves an artifact from local files
 * (`files: [{ as, path }]`). The session index (`sent`) and the card in the transcript read it alike.
 */
export const ARTIFACT_PUBLISH_FILES_TOOL = 'mcp__claude-artifacts__publish_files';

const artifactFilesInput = z.object({ files: z.array(z.unknown()) });
const artifactFile = z.object({ path: z.string().min(1) });

/** The local paths of a `publish_files` input, in its order; broken entries are skipped. */
export function artifactFilePaths(input: unknown): string[] {
  const parsed = artifactFilesInput.safeParse(input);
  if (!parsed.success) return [];
  return parsed.data.files.flatMap((value) => {
    const file = artifactFile.safeParse(value);
    return file.success ? [file.data.path] : [];
  });
}

export const sessionFileSchema = z.object({
  path: z.string(),
  /** Distinct, in first-seen order. */
  ops: z.array(sessionFileOpSchema).min(1),
  count: z.number().int().positive(),
  firstAt: isoDateTimeSchema,
  lastAt: isoDateTimeSchema,
  /** Last tool call that touched it (jump to the transcript row); null for attachments. */
  lastToolUseId: z.string().nullable(),
  conversationId: conversationIdSchema.nullable(),
});
export type SessionFile = z.infer<typeof sessionFileSchema>;

/**
 * 2 (WP-129, ADR-272): op `sent`. The migration from 1 clears `backfilled`, so the index reads the
 * transcripts once more and finds the files sent before the update.
 */
export const SESSION_FILES_SCHEMA_VERSION = 2;

/** `entries/<entryId>/files.json` (only the file service writes it, ADR-145). */
export const sessionFilesFileSchema = z.object({
  schemaVersion: z.literal(SESSION_FILES_SCHEMA_VERSION),
  /** The history before the index existed was read once from the transcript logs. */
  backfilled: z.boolean().default(false),
  files: z.array(sessionFileSchema).max(LIMITS.sessionFilesMax),
});
export type SessionFilesFile = z.infer<typeof sessionFilesFileSchema>;

// =====================================================================================
// 5.14 Plan versions (Phase 3, ADR-148; task list and plan file: see 5.11)
// =====================================================================================

export const planVersionInfoSchema = z.object({
  version: z.number().int().positive(),
  decisionId: decisionIdSchema,
  conversationId: conversationIdSchema,
  createdAt: isoDateTimeSchema,
  resolvedAt: isoDateTimeSchema.nullable(),
  outcome: decisionOutcomeSchema.nullable(),
  planFilePath: z.string().nullable(),
  /** plans/v<N>.md exists (false: the write failed or an older install). */
  stored: z.boolean(),
});
export type PlanVersionInfo = z.infer<typeof planVersionInfoSchema>;
