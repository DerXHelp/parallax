/**
 * Diffs of the git service (WP-111, ADR-253; split from repo.ts in WP-167): the changed files of a scope
 * and the patch of one file; untracked files are read here and count as added.
 */
import { lstat } from 'node:fs/promises';
import { LIMITS } from '@shared/common';
import { makeError } from '@shared/errors';
import type { GitDiffFile, GitDiffScope } from '@shared/model';
import { readFileHead } from '../lib/fileRead';
import { logger } from '../lib/logger';
import { fsErrorCode } from '../lib/paths';
import { CommandError } from '../sync/ports';
import { absoluteIn, call, firstLine, headCommit, requireRoot, type GitContext } from './context';
import { countPatchLines, parseRawNumstat, patchBody, splitNul, type DiffEntry } from './parse';

/** Empty tree of a sha1 / sha256 repository (diff base before the first commit). */
const EMPTY_TREE = {
  sha1: '4b825dc642cb6eb9a060e54bf8d69288fbee4904',
  sha256: '6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321',
} as const;

/** git's binary rule: a NUL byte in the first 8000 bytes. */
const BINARY_SNIFF_BYTES = 8000;

/** Content of untracked files read for one diff list (line counts); beyond it additions stay 0. */
export const UNTRACKED_LIST_BUDGET_BYTES = 32 * 1024 * 1024;

const DIFF_OPTIONS = ['--no-color', '--no-ext-diff', '--no-textconv', '--no-relative', '-M'] as const;

async function emptyTree(ctx: GitContext, root: string): Promise<string> {
  const result = await ctx.runner.run(call(ctx, root, 'diff', 'read', ['rev-parse', '--show-object-format']));
  return firstLine(result.stdout) === 'sha256' ? EMPTY_TREE.sha256 : EMPTY_TREE.sha1;
}

/** What a diff compares (ADR-253): `base` null = HEAD/index scopes (the answer's `base`). */
export interface DiffSpec {
  scope: GitDiffScope;
  /** `session`: the session's base commit (null = no commit yet → the empty tree). */
  base: string | null;
}

/** The arguments selecting the two sides of `spec` (`staged` = index vs HEAD). */
async function sides(ctx: GitContext, root: string, spec: DiffSpec): Promise<string[]> {
  if (spec.scope === 'staged') return ['--cached'];
  const from = spec.scope === 'session' ? spec.base : await headCommit(ctx, root);
  return [from ?? (await emptyTree(ctx, root))];
}

/** Untracked files (relative, `/`), without nested repositories (git lists those as `dir/`). */
async function untrackedFiles(ctx: GitContext, root: string): Promise<string[]> {
  const result = await ctx.runner.ok(
    call(ctx, root, 'diff', 'read', ['ls-files', '--others', '--exclude-standard', '-z']),
  );
  return splitNul(result.stdout).filter((p) => p !== '' && !p.endsWith('/'));
}

interface UntrackedContent {
  binary: boolean;
  /** Text (only for text files), cut at `max` bytes. */
  text: string | null;
  truncated: boolean;
}

/** Content of an untracked file: regular files only (never through a link), at most `max` bytes. */
async function readUntracked(full: string, max: number): Promise<UntrackedContent | null> {
  try {
    const info = await lstat(full);
    if (!info.isFile()) return null;
    const bytes = await readFileHead(full, max + 1);
    const truncated = bytes.length > max;
    const head = bytes.subarray(0, Math.min(bytes.length, BINARY_SNIFF_BYTES));
    if (head.includes(0)) return { binary: true, text: null, truncated };
    return {
      binary: false,
      text: bytes.subarray(0, Math.min(bytes.length, max)).toString('utf8'),
      truncated,
    };
  } catch (error) {
    logger.debug({ code: fsErrorCode(error) }, 'untracked file unreadable');
    return null;
  }
}

function lineCount(text: string): number {
  if (text === '') return 0;
  const lines = text.split('\n').length;
  return text.endsWith('\n') ? lines - 1 : lines;
}

/** Unified diff of a new file (`@@ -0,0 +1,N @@`), cut at `max` bytes. */
export function addedFilePatch(
  text: string,
  max: number = LIMITS.gitPatchBytes,
): { patch: string; truncated: boolean } {
  const n = lineCount(text);
  if (n === 0) return { patch: '', truncated: false };
  const lines = text.split('\n');
  if (text.endsWith('\n')) lines.pop();
  // Bytes are counted along (WP-167): measuring the whole patch per line blocked the server for seconds.
  const parts = [`@@ -0,0 +1${n === 1 ? '' : `,${n}`} @@\n`];
  let size = Buffer.byteLength(parts[0] ?? '', 'utf8');
  let truncated = false;
  for (const line of lines) {
    const next = `+${line}\n`;
    size += Buffer.byteLength(next, 'utf8');
    if (size > max) {
      truncated = true;
      break;
    }
    parts.push(next);
  }
  if (!truncated && !text.endsWith('\n')) parts.push('\\ No newline at end of file\n');
  return { patch: parts.join(''), truncated };
}

export interface DiffListResult {
  root: string;
  files: GitDiffFile[];
  truncated: boolean;
}

interface CollectedDiff {
  root: string;
  items: { file: GitDiffFile; untracked: boolean }[];
  truncated: boolean;
}

type KeepFn = (path: string, origPath: string | null) => boolean;

/** `root` is the root of the worktree (callers resolved it with `requireRoot`). */
async function collectDiff(
  ctx: GitContext,
  root: string,
  spec: DiffSpec,
  keep: KeepFn | null,
): Promise<CollectedDiff> {
  const result = await ctx.runner.ok(
    call(
      ctx,
      root,
      'diff',
      'read',
      ['diff', '--raw', '--numstat', '-z', ...DIFF_OPTIONS, ...(await sides(ctx, root, spec)), '--'],
      { readsWorktree: spec.scope !== 'staged' },
    ),
  );
  let truncated = result.truncated;
  const items: CollectedDiff['items'] = parseRawNumstat(result.stdout)
    .filter((e) => keep === null || keep(e.path, e.origPath))
    .map((e) => ({ file: toDiffFile(e), untracked: false }));
  if (spec.scope !== 'staged') {
    const known = new Set(items.map((i) => i.file.path));
    let budget = UNTRACKED_LIST_BUDGET_BYTES;
    for (const path of await untrackedFiles(ctx, root)) {
      if (known.has(path) || (keep !== null && !keep(path, null))) continue;
      if (items.length > LIMITS.gitFilesMax) break;
      const full = absoluteIn(root, path, ctx.rules);
      if (full === null) continue;
      let additions = 0;
      let binary = false;
      if (budget > 0) {
        const content = await readUntracked(full, Math.min(LIMITS.gitPatchBytes, budget));
        if (content !== null) {
          binary = content.binary;
          additions = content.text === null ? 0 : lineCount(content.text);
          budget -= content.text === null ? BINARY_SNIFF_BYTES : Buffer.byteLength(content.text, 'utf8');
        }
      }
      items.push({
        file: {
          path,
          origPath: null,
          kind: 'added',
          binary,
          additions,
          deletions: 0,
          patch: null,
          truncated: false,
        },
        untracked: true,
      });
    }
  }
  if (items.length > LIMITS.gitFilesMax) truncated = true;
  return { root, items: items.slice(0, LIMITS.gitFilesMax), truncated };
}

/**
 * The changed files of `spec` without patches; untracked files as `added` (except for `staged`).
 * `keep` filters by repository-relative path (only files of the session, ADR-253).
 */
export async function diffList(
  ctx: GitContext,
  cwd: string,
  spec: DiffSpec,
  keep: KeepFn | null = null,
): Promise<DiffListResult> {
  return diffListAt(ctx, await requireRoot(ctx, cwd), spec, keep);
}

/** `diffList` for a root the caller resolved already (CR9: one `rev-parse` per command). */
export async function diffListAt(
  ctx: GitContext,
  root: string,
  spec: DiffSpec,
  keep: KeepFn | null = null,
): Promise<DiffListResult> {
  const collected = await collectDiff(ctx, root, spec, keep);
  return { root: collected.root, files: collected.items.map((i) => i.file), truncated: collected.truncated };
}

function toDiffFile(e: DiffEntry): GitDiffFile {
  return {
    path: e.path,
    origPath: e.origPath,
    kind: e.kind,
    binary: e.binary,
    additions: e.additions,
    deletions: e.deletions,
    patch: null,
    truncated: false,
  };
}

/**
 * The patch of one file of `spec` (`path` relative to the root, `/`). VALIDATION_FAILED {field: 'path'}
 * when the file is not part of the diff (committed meanwhile, never changed).
 */
export async function fileDiff(
  ctx: GitContext,
  cwd: string,
  spec: DiffSpec,
  path: string,
): Promise<GitDiffFile> {
  return fileDiffAt(ctx, await requireRoot(ctx, cwd), spec, path);
}

/** `path` is an untracked, not ignored file of the worktree (literal pathspec). */
async function isUntracked(ctx: GitContext, root: string, path: string): Promise<boolean> {
  const result = await ctx.runner.ok(
    call(ctx, root, 'diff', 'read', [
      '--literal-pathspecs',
      'ls-files',
      '--others',
      '--exclude-standard',
      '-z',
      '--',
      path,
    ]),
  );
  return splitNul(result.stdout).includes(path);
}

/** The diff of a new (untracked) file, built from its content. */
async function untrackedFileDiff(ctx: GitContext, root: string, path: string): Promise<GitDiffFile> {
  const entry: GitDiffFile = {
    path,
    origPath: null,
    kind: 'added',
    binary: false,
    additions: 0,
    deletions: 0,
    patch: null,
    truncated: false,
  };
  const full = absoluteIn(root, path, ctx.rules);
  const content = full === null ? null : await readUntracked(full, LIMITS.gitPatchBytes);
  const text = content?.text ?? null;
  if (content === null || text === null) return { ...entry, binary: content?.binary ?? false };
  const built = addedFilePatch(text);
  return {
    ...entry,
    additions: lineCount(text),
    patch: built.patch,
    truncated: built.truncated || content.truncated,
  };
}

/**
 * `fileDiff` for a root the caller resolved already. CR9: kind and rename partner come from the
 * name status of the diff (`--raw`, no line counts of the other files, no untracked listing); the
 * patch and – when it was cut – the line counts from calls limited to the file (literal pathspecs).
 */
export async function fileDiffAt(
  ctx: GitContext,
  root: string,
  spec: DiffSpec,
  path: string,
): Promise<GitDiffFile> {
  const notInDiff = (): CommandError =>
    new CommandError(makeError('VALIDATION_FAILED', { field: 'path', reason: 'not_in_diff' }));
  if (absoluteIn(root, path, ctx.rules) === null) throw notInDiff();
  const worktree = spec.scope !== 'staged';
  const from = await sides(ctx, root, spec);
  const raw = await ctx.runner.ok(
    call(ctx, root, 'diff', 'read', ['diff', '--raw', '-z', ...DIFF_OPTIONS, ...from, '--'], {
      readsWorktree: worktree,
    }),
  );
  const entries = parseRawNumstat(raw.stdout);
  const entry = entries.find((e) => e.path === path) ?? entries.find((e) => e.origPath === path);
  if (entry === undefined) {
    if (worktree && (await isUntracked(ctx, root, path))) return untrackedFileDiff(ctx, root, path);
    throw notInDiff();
  }
  const base = toDiffFile(entry);
  const paths = entry.origPath === null ? [entry.path] : [entry.path, entry.origPath];
  const limited = (args: readonly string[]): string[] => [
    '--literal-pathspecs',
    'diff',
    ...args,
    ...DIFF_OPTIONS,
    ...from,
    '--',
    ...paths,
  ];
  const result = await ctx.runner.ok(
    call(ctx, root, 'diff', 'read', limited([]), {
      maxOutputBytes: LIMITS.gitPatchBytes,
      readsWorktree: worktree,
    }),
  );
  const body = patchBody(result.stdout);
  if (body.binary) return { ...base, binary: true, patch: null };
  let counts = countPatchLines(body.patch);
  if (result.truncated) {
    const stat = await ctx.runner.ok(
      call(ctx, root, 'diff', 'read', limited(['--raw', '--numstat', '-z']), { readsWorktree: worktree }),
    );
    const whole = parseRawNumstat(stat.stdout).find((e) => e.path === entry.path);
    if (whole !== undefined) counts = { additions: whole.additions, deletions: whole.deletions };
  }
  return { ...base, ...counts, patch: body.patch, truncated: result.truncated };
}
