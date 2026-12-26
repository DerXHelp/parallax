/** `.worktreeinclude`: ignored files (e.g. `.env`) copied into a new worktree (split from repo.ts in WP-167). */
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, realpath } from 'node:fs/promises';
import type { PathRules } from '@shared/paths';
import { logger } from '../lib/logger';
import { fsErrorCode, pathModuleOf } from '../lib/paths';
import { absoluteIn, call, type GitContext } from './context';
import { splitNul } from './parse';
import { GIT_LONG_TIMEOUT_MS } from './runner';
import { plainFolderChain, WORKTREES_DIR } from './worktrees';

/** `.worktreeinclude`: at most this many files / bytes are copied into a new worktree. */
export const WORKTREE_INCLUDE_LIMITS = { files: 2_000, bytes: 512 * 1024 * 1024 } as const;

export interface IncludeResult {
  copied: number;
  skipped: number;
  /** A limit of WORKTREE_INCLUDE_LIMITS stopped the copy. */
  limited: boolean;
}

/** `rel` paths in batches whose argument text stays well below the Windows command line limit. */
function batches(paths: readonly string[], maxChars = 8_000): string[][] {
  const out: string[][] = [];
  let current: string[] = [];
  let size = 0;
  for (const p of paths) {
    if (current.length > 0 && size + p.length + 3 > maxChars) {
      out.push(current);
      current = [];
      size = 0;
    }
    current.push(p);
    size += p.length + 3;
  }
  if (current.length > 0) out.push(current);
  return out;
}

/** Where `folder` physically lies (it or its deepest existing ancestor, links resolved); null on errors. */
async function physicalAncestor(folder: string, rules: PathRules): Promise<string | null> {
  const p = pathModuleOf(rules);
  let current = folder;
  for (;;) {
    try {
      return await realpath(current);
    } catch (error) {
      if (fsErrorCode(error) !== 'ENOENT') return null;
      const parent = p.dirname(current);
      if (parent === current) return null;
      current = parent;
    }
  }
}

/** The repository-relative paths of `batch` git ignores in `worktree` (`check-ignore`, literal). */
async function ignoredIn(ctx: GitContext, worktree: string, batch: readonly string[]): Promise<string[]> {
  const result = await ctx.runner.run(
    call(ctx, worktree, 'status', 'read', [
      '-c',
      'core.quotePath=false',
      // No `--literal-pathspecs`: check-ignore refuses it; it takes its arguments as plain names anyway.
      'check-ignore',
      '--',
      ...batch,
    ]),
  );
  // 0 = some are ignored, 1 = none; a name git had to quote (control characters, `"`) is never copied.
  if (result.exitCode !== 0) return [];
  const asked = new Set(batch);
  return result.stdout
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter((rel) => asked.has(rel));
}

/**
 * `.worktreeinclude` (convention of Claude Code, `.gitignore` syntax) in the main worktree: every
 * untracked file matching it that git IGNORES in the new worktree (SR2: its checkout decides – a file
 * it would show as new is never copied in) is copied there (e.g. `.env`). Regular files only, never
 * over an existing file, never out of either root (SR2: the real folders of source and target are
 * checked right before each copy, a link in between skips the file), never from
 * `.claude/worktrees/`; at most WORKTREE_INCLUDE_LIMITS. No file → nothing.
 */
export async function copyWorktreeInclude(
  ctx: GitContext,
  repoRoot: string,
  worktreePath: string,
): Promise<IncludeResult> {
  const p = pathModuleOf(ctx.rules);
  const includeFile = p.join(repoRoot, '.worktreeinclude');
  const none: IncludeResult = { copied: 0, skipped: 0, limited: false };
  try {
    if (!(await lstat(includeFile)).isFile()) return none;
  } catch {
    return none;
  }
  const listed = await ctx.runner.ok(
    call(
      ctx,
      repoRoot,
      'status',
      'read',
      ['ls-files', '--others', '--ignored', `--exclude-from=${includeFile}`, '-z'],
      {
        timeoutMs: GIT_LONG_TIMEOUT_MS,
      },
    ),
  );
  const own = `${WORKTREES_DIR.join('/')}/`;
  const candidates = splitNul(listed.stdout).filter(
    (rel) => rel !== '' && !rel.endsWith('/') && !rel.startsWith(own),
  );
  // SR2: a file whose folder in the new worktree is reached through a link is never asked about (git
  // would refuse the whole batch) and never copied.
  const plainFolders = new Map<string, Promise<boolean>>();
  const reachable: string[] = [];
  for (const rel of candidates.slice(0, WORKTREE_INCLUDE_LIMITS.files * 4)) {
    const folder = rel.split('/').slice(0, -1);
    const key = folder.join('/');
    let plain = plainFolders.get(key);
    if (plain === undefined) {
      plain = plainFolderChain(worktreePath, folder, ctx.rules);
      plainFolders.set(key, plain);
    }
    if (await plain) reachable.push(rel);
  }
  const ignored: string[] = [];
  for (const batch of batches(reachable)) {
    ignored.push(...(await ignoredIn(ctx, worktreePath, batch)));
  }
  const out: IncludeResult = {
    copied: 0,
    skipped: candidates.length - ignored.length,
    limited: candidates.length > WORKTREE_INCLUDE_LIMITS.files * 4,
  };
  const realRepo = await physicalAncestor(repoRoot, ctx.rules);
  const realWorktree = await physicalAncestor(worktreePath, ctx.rules);
  if (realRepo === null || realWorktree === null) return { ...out, skipped: candidates.length };
  /** `folder` (or, while it does not exist yet, its deepest existing ancestor) really lies in `root`. */
  const inside = async (folder: string, root: string): Promise<boolean> => {
    const real = await physicalAncestor(folder, ctx.rules);
    return real !== null && ctx.rules.isInside(real, root);
  };
  let bytes = 0;
  for (const rel of ignored) {
    if (out.copied >= WORKTREE_INCLUDE_LIMITS.files) {
      out.limited = true;
      break;
    }
    const source = absoluteIn(repoRoot, rel, ctx.rules);
    const target = absoluteIn(worktreePath, rel, ctx.rules);
    if (source === null || target === null) {
      out.skipped += 1;
      continue;
    }
    try {
      const info = await lstat(source);
      if (!info.isFile() || !(await inside(p.dirname(source), realRepo))) {
        out.skipped += 1;
        continue;
      }
      if (bytes + info.size > WORKTREE_INCLUDE_LIMITS.bytes) {
        out.limited = true;
        break;
      }
      const folder = p.dirname(target);
      // Checked before the folders are made (a link must not get folders made through it) and after.
      if (!(await inside(folder, realWorktree))) {
        out.skipped += 1;
        continue;
      }
      await mkdir(folder, { recursive: true });
      if (!(await inside(folder, realWorktree))) {
        out.skipped += 1;
        continue;
      }
      await copyFile(source, target, constants.COPYFILE_EXCL);
      bytes += info.size;
      out.copied += 1;
    } catch (error) {
      out.skipped += 1;
      logger.debug({ code: fsErrorCode(error) }, 'worktree include file not copied');
    }
  }
  return out;
}
