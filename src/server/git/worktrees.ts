/** Worktrees of the git service (WP-111, ADR-250; split from repo.ts in WP-167). */
import { appendFile, lstat, mkdir, readFile } from 'node:fs/promises';
import { LIMITS } from '@shared/common';
import { makeError } from '@shared/errors';
import type { GitWorktree, WorktreeInspection } from '@shared/model';
import type { PathRules } from '@shared/paths';
import { fsErrorCode, pathModuleOf } from '../lib/paths';
import { CommandError } from '../sync/ports';
import { call, firstLine, isFolder, resolveCommit, worktreeRoot, type GitContext } from './context';
import { hostPath, parseStatusV2, parseWorktreeList, rootInCwdSpelling } from './parse';
import { GIT_LONG_TIMEOUT_MS, isNotARepoMessage, scrubGitMessage } from './runner';

/** The folder of Parallax's worktrees below the repository root (like `claude --worktree`). */
export const WORKTREES_DIR = ['.claude', 'worktrees'] as const;

/** A folder itself, not a link to one – the check before a worktree is removed. */
async function isRealFolder(folder: string): Promise<boolean> {
  try {
    return (await lstat(folder)).isDirectory();
  } catch {
    return false;
  }
}

export interface WorktreeListResult {
  /** Root of the main worktree (host spelling); null = `cwd` is in no repository. */
  repoRoot: string | null;
  worktrees: GitWorktree[];
}

/** `git worktree list` of the repository of `cwd` (the main worktree first). */
export async function listWorktrees(ctx: GitContext, cwd: string): Promise<WorktreeListResult> {
  const root = await worktreeRoot(ctx, cwd);
  if (root === null) return { repoRoot: null, worktrees: [] };
  const result = await ctx.runner.ok(
    call(ctx, root, 'worktree_list', 'read', ['worktree', 'list', '--porcelain', '-z']),
  );
  const worktrees = parseWorktreeList(result.stdout, ctx.rules)
    .slice(0, LIMITS.worktreesMax)
    .map((w) => ({ ...w, path: rootInCwdSpelling(w.path, cwd, ctx.rules) }));
  const main = worktrees.find((w) => w.main);
  return { repoRoot: main?.path ?? null, worktrees };
}

/**
 * `git worktree add -b <branch> <path> <base>` from the main worktree (a new branch at a commit – never
 * at a remote branch name: the new branch must not get that upstream, a push would go there).
 */
export async function addWorktree(
  ctx: GitContext,
  repoRoot: string,
  path: string,
  branch: string,
  baseSha: string,
): Promise<void> {
  await ctx.runner.ok(
    call(ctx, repoRoot, 'worktree_add', 'write', ['worktree', 'add', '-b', branch, '--', path, baseSha], {
      timeoutMs: GIT_LONG_TIMEOUT_MS,
    }),
  );
}

/** `git worktree remove [--force] <path>`; a folder that is gone already is pruned instead. */
export async function removeWorktree(
  ctx: GitContext,
  repoRoot: string,
  path: string,
  force: boolean,
): Promise<void> {
  if (!(await isRealFolder(path))) {
    await ctx.runner.ok(call(ctx, repoRoot, 'worktree_remove', 'write', ['worktree', 'prune']));
    return;
  }
  const args = ['worktree', 'remove', ...(force ? ['--force', '--force'] : []), '--', path];
  await ctx.runner.ok(
    call(ctx, repoRoot, 'worktree_remove', 'write', args, { timeoutMs: GIT_LONG_TIMEOUT_MS }),
  );
}

/** `WorktreeInspection` with `unpushedCommits: null` = they could not be counted (CR4). */
export interface WorktreeLoss extends Omit<WorktreeInspection, 'unpushedCommits'> {
  unpushedCommits: number | null;
}

/**
 * What deleting a worktree would lose (ADR-250): uncommitted files (incl. untracked), commits on
 * `branch` that are in no remote branch and not in `base` (ref, else the commit), and whether
 * `branch` is contained in `base`. CR4: a count that fails is unknown, never 0 – `worktree.inspect`
 * answers GIT_FAILED, `worktree.remove` treats it as open work (`inspectWorktreeLoss`).
 */
export async function inspectWorktree(
  ctx: GitContext,
  worktreePath: string,
  repoRoot: string,
  branch: string,
  base: { ref: string; sha: string },
): Promise<WorktreeInspection> {
  const loss = await inspectWorktreeLoss(ctx, worktreePath, repoRoot, branch, base);
  if (loss.unpushedCommits === null) {
    throw new CommandError(makeError('GIT_FAILED', { op: 'status', detail: 'unpushed commits unknown' }));
  }
  return { ...loss, unpushedCommits: loss.unpushedCommits };
}

/** Like `inspectWorktree`, with `unpushedCommits: null` when git could not count them. */
export async function inspectWorktreeLoss(
  ctx: GitContext,
  worktreePath: string,
  repoRoot: string,
  branch: string,
  base: { ref: string; sha: string },
): Promise<WorktreeLoss> {
  let dirtyFiles = 0;
  if (await isFolder(worktreePath, ctx.rules)) {
    const result = await ctx.runner.run(
      call(ctx, worktreePath, 'status', 'read', ['status', '--porcelain=v2', '-z', '--untracked-files=all'], {
        readsWorktree: true,
      }),
    );
    if (result.exitCode === 0) dirtyFiles = parseStatusV2(result.stdout).files.length;
    else if (!isNotARepoMessage(result.stderr))
      throw new CommandError(
        makeError('GIT_FAILED', { op: 'status', detail: scrubGitMessage(result.stderr) }),
      );
  }
  const tip = await resolveCommit(ctx, repoRoot, `refs/heads/${branch}`);
  if (tip === null) return { dirtyFiles, unpushedCommits: 0, branchMerged: true };
  const baseCommit =
    (await resolveCommit(ctx, repoRoot, base.ref)) ?? (await resolveCommit(ctx, repoRoot, base.sha));
  const count = await ctx.runner.run(
    call(ctx, repoRoot, 'status', 'read', [
      'rev-list',
      '--count',
      tip,
      '--not',
      '--remotes',
      ...(baseCommit === null ? [] : [baseCommit]),
    ]),
  );
  const counted = count.exitCode === 0 ? firstLine(count.stdout) : '';
  const unpushedCommits = /^\d+$/.test(counted) ? Number(counted) : null;
  let branchMerged = false;
  if (baseCommit !== null) {
    const merged = await ctx.runner.run(
      call(ctx, repoRoot, 'status', 'read', ['merge-base', '--is-ancestor', tip, baseCommit]),
    );
    branchMerged = merged.exitCode === 0;
  }
  return { dirtyFiles, unpushedCommits, branchMerged };
}

/**
 * Keeps `<repoRoot>/<relative>` out of the main worktree's status: unless git ignores it already, a
 * line `/<relative>/` goes into `<common git dir>/info/exclude` (local; no file of the repository
 * changes, ADR-250). `relative` is `/`-separated. Returns whether a line was added.
 */
export async function ensureExcluded(ctx: GitContext, repoRoot: string, relative: string): Promise<boolean> {
  const ignored = await ctx.runner.run(
    call(ctx, repoRoot, 'status', 'read', ['check-ignore', '-q', '--', `${relative}/`]),
  );
  if (ignored.exitCode === 0) return false;
  const dir = await ctx.runner.ok(
    call(ctx, repoRoot, 'status', 'read', ['rev-parse', '--path-format=absolute', '--git-common-dir']),
  );
  const common = hostPath(firstLine(dir.stdout), ctx.rules);
  if (ctx.rules.issue(common) !== null) return false;
  const p = pathModuleOf(ctx.rules);
  const file = p.join(common, 'info', 'exclude');
  const line = `/${relative}/`;
  let text = '';
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (fsErrorCode(error) !== 'ENOENT') throw error;
  }
  if (text.split(/\r?\n/).some((l) => l.trim() === line)) return false;
  await mkdir(p.dirname(file), { recursive: true });
  const prefix = text === '' || text.endsWith('\n') ? '' : '\n';
  await appendFile(file, `${prefix}${line}\n`, 'utf8');
  return true;
}

/**
 * SR2: `<root>/<segments…>` leads through no link – every segment that exists is a real folder
 * (`lstat`: a symbolic link or a Windows junction counts as a link). Missing segments are fine (git
 * creates them). False = a link or a file is in the way (a folder of the repository could point the
 * new worktree – and later its deletion – anywhere).
 */
export async function plainFolderChain(
  root: string,
  segments: readonly string[],
  rules: PathRules,
): Promise<boolean> {
  const p = pathModuleOf(rules);
  let current = root;
  for (const segment of segments) {
    current = p.join(current, segment);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink() || !info.isDirectory()) return false;
    } catch (error) {
      return fsErrorCode(error) === 'ENOENT';
    }
  }
  return true;
}
