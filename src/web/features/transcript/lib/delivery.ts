import { artifactFilePaths, isHttpUrl, sentFileResultPaths, type ToolCallItem } from '@shared/model';
import { WIN32_PATHS, type PathRules } from '@shared/paths';
import { resolveFilePath } from '@web/lib/file-refs';
import { VIEWER_IMAGE_EXTENSIONS } from '@web/lib/media-types';
import {
  artifactResultSchema,
  readArtifactInput,
  readArtifactResult,
  readArtifactSaveInput,
  readSendUserFileInput,
} from './tool-input';
import { resultText } from './text';

/**
 * WP-129: what the tools that hand something to the user delivered – SendUserFile (files) and an
 * Artifact publish (a page). Pure; the result text is the source in history (the live structured
 * result is missing there, A.3).
 */

/** The absolute paths the result of a SendUserFile call lists, in its order. */
export function deliveredPaths(item: ToolCallItem): string[] {
  return sentFileResultPaths(resultText(item).text);
}

/** One file of a SendUserFile call: as Claude named it, and the path to open (null: plain text). */
export interface SentFile {
  name: string;
  path: string | null;
}

/**
 * The files of a SendUserFile call, linked only where the viewer allows them: the session index
 * (`sent`, ADR-272: every absolute input and every path the result lists) or the project (cwd, a root
 * of ADR-141). The result lists the files resolved by the CLI in the order of `input.files`: when the
 * counts match, those paths win. Otherwise an absolute input stands for itself, a relative one takes
 * the one listed path with its file name, else the path below the cwd; anything else (`../…` without
 * a listed path) stays text. Duplicates (same key by the host's rules) count once.
 */
export function sentFiles(
  item: ToolCallItem,
  cwd: string | null,
  rules: PathRules = WIN32_PATHS,
): SentFile[] {
  const input = readSendUserFileInput(item.input);
  const names = (input?.files ?? []).filter((value): value is string => typeof value === 'string');
  const delivered = deliveredPaths(item).filter((path) => rules.issue(path) === null);
  const positional = delivered.length > 0 && delivered.length === names.length;
  const pathOf = (name: string, index: number): string | null => {
    if (positional) return delivered[index] ?? null;
    if (rules.issue(name) === null) return name;
    const base = rules.baseName(name);
    const matches = delivered.filter((path) => base !== '' && rules.baseName(path) === base);
    if (matches.length === 1) return matches[0] ?? null;
    const inProject = cwd === null ? null : resolveFilePath(name, cwd, rules);
    return inProject !== null && cwd !== null && rules.isInside(inProject, cwd) ? inProject : null;
  };
  const seen = new Set<string>();
  const files: SentFile[] = [];
  names.forEach((name, index) => {
    const path = pathOf(name, index);
    const key = path === null ? `raw:${name}` : rules.key(path);
    if (seen.has(key)) return;
    seen.add(key);
    files.push({ name, path });
  });
  return files;
}

/** Endings a SendUserFile card previews: what GET /api/file serves as an image (ADR-142). */
export function isImagePath(path: string, rules: PathRules = WIN32_PATHS): boolean {
  return VIEWER_IMAGE_EXTENSIONS.has(rules.extension(path));
}

/**
 * WP-169: tools of Claude Code's `claude-artifacts` server that save an artifact. They replace the
 * built-in Artifact tool; the server's other tools (guide, reads, comments …) stay ordinary steps.
 */
export const ARTIFACT_SAVE_TOOLS = [
  'mcp__claude-artifacts__publish_files',
  'mcp__claude-artifacts__publish_version',
  'mcp__claude-artifacts__edit_version',
  'mcp__claude-artifacts__create_from_type',
] as const;

export function isArtifactSave(item: ToolCallItem): boolean {
  return (ARTIFACT_SAVE_TOOLS as readonly string[]).includes(item.toolName);
}

/**
 * An Artifact call that publishes a page (the default action) – only once its input names the file,
 * like the server's index rule: while the input streams in, every Artifact call looks like `{}`.
 */
export function isArtifactPublish(item: ToolCallItem): boolean {
  const input = readArtifactInput(item.input);
  return (
    input !== null &&
    (input.action ?? 'publish') === 'publish' &&
    input.file_path !== undefined &&
    input.file_path !== ''
  );
}

/** The first http(s) URL of a text, without trailing punctuation. */
function firstUrl(text: string): string | null {
  const match = /https?:\/\/[^\s"'<>`]+/.exec(text);
  if (match === null) return null;
  const url = match[0].replace(/[.,;:!?)\]]+$/, '');
  return isHttpUrl(url) ? url : null;
}

/** What a publish produced: the page (its local files) and the published URL, when known. */
export interface PublishedPage {
  filePaths: string[];
  url: string | null;
  title: string | null;
}

/** The JSON answer (`url`, `title`) of an artifact save: the first text part that reads as one. */
function savedArtifact(item: ToolCallItem): { url: string; title?: string | undefined } | null {
  for (const part of item.result?.content ?? []) {
    if (part.type !== 'text') continue;
    try {
      const parsed = artifactResultSchema.safeParse(JSON.parse(part.text.text));
      if (parsed.success) return parsed.data;
    } catch {
      // Not JSON (a note of the server, a shortened text): the next part.
    }
  }
  return null;
}

function savedPage(item: ToolCallItem): PublishedPage {
  const input = readArtifactSaveInput(item.input);
  const saved = item.result?.isError === true ? null : savedArtifact(item);
  const title = (saved?.title ?? input?.title ?? input?.artifact_title ?? '').trim();
  return {
    filePaths: [...new Set(artifactFilePaths(item.input))],
    url: saved !== null && isHttpUrl(saved.url) ? saved.url : null,
    title: title === '' ? null : title,
  };
}

export function publishedPage(item: ToolCallItem): PublishedPage | null {
  if (isArtifactSave(item)) return savedPage(item);
  const input = readArtifactInput(item.input);
  if (input === null || (input.action ?? 'publish') !== 'publish') return null;
  const live = readArtifactResult(item.result?.structured ?? null);
  const failed = item.result?.isError === true;
  const url = failed
    ? null
    : live !== null && isHttpUrl(live.url)
      ? live.url
      : firstUrl(resultText(item).text);
  const title = live?.title ?? input.title ?? null;
  return {
    filePaths: input.file_path === undefined || input.file_path === '' ? [] : [input.file_path],
    url,
    title: title === null || title.trim() === '' ? null : title.trim(),
  };
}
