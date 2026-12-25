/** Reads of the git service: `git.status` and the branches (WP-111, WP-151; split from repo.ts in WP-167). */
import { LIMITS } from '@shared/common';
import { gitBranchSchema, isValidGitRefName, type GitBranch, type GitStatus } from '@shared/model';
import { logger } from '../lib/logger';
import { call, requireRoot, worktreeRoot, type GitContext } from './context';
import { parseBranchList, parseStatusV2 } from './parse';

const NO_REPO_STATUS: GitStatus = {
  isRepo: false,
  root: null,
  branch: null,
  detached: false,
  head: null,
  upstream: null,
  pushRemote: null,
  ahead: 0,
  behind: 0,
  files: [],
  truncated: false,
};

/** `git.status` of `cwd`: `isRepo: false` (not an error) when `cwd` is in no repository. */
export async function readStatus(ctx: GitContext, cwd: string): Promise<GitStatus> {
  const root = await worktreeRoot(ctx, cwd);
  if (root === null) return { ...NO_REPO_STATUS, files: [] };
  const result = await ctx.runner.ok(
    call(
      ctx,
      root,
      'status',
      'read',
      ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'],
      { readsWorktree: true },
    ),
  );
  const parsed = parseStatusV2(result.stdout);
  const truncated = result.truncated || parsed.files.length > LIMITS.gitFilesMax;
  // Only a branch without an upstream needs it: Push then sets the upstream on this remote.
  const pushRemote =
    parsed.branch !== null && parsed.upstream === null ? await defaultPushRemote(ctx, root) : null;
  return {
    isRepo: true,
    root,
    branch: parsed.branch === null ? null : parsed.branch.slice(0, LIMITS.gitRefChars),
    detached: parsed.detached,
    head: parsed.head,
    upstream: parsed.upstream === null ? null : parsed.upstream.slice(0, LIMITS.gitRefChars),
    pushRemote,
    ahead: parsed.ahead,
    behind: parsed.behind,
    files: parsed.files.slice(0, LIMITS.gitFilesMax),
    truncated,
  };
}

/**
 * The remote a new upstream goes to (`GitStatus.pushRemote`): `origin`, else the only remote; null =
 * none, ambiguous, or a name that is no valid ref name or too long (SR4: such a name never reaches git).
 */
async function defaultPushRemote(ctx: GitContext, root: string): Promise<string | null> {
  const result = await ctx.runner.ok(call(ctx, root, 'status', 'read', ['remote']));
  const remotes = result.stdout
    .split(/\r?\n/)
    .map((r) => r.trim())
    .filter((r) => r !== '');
  const remote = remotes.includes('origin') ? 'origin' : remotes.length === 1 ? (remotes[0] ?? null) : null;
  return remote !== null && remote.length <= LIMITS.gitRefChars && isValidGitRefName(remote) ? remote : null;
}

/** `refs/heads/<name>` exists. */
export async function branchExists(ctx: GitContext, cwd: string, name: string): Promise<boolean> {
  const result = await ctx.runner.run(
    call(ctx, cwd, 'branch_create', 'read', ['show-ref', '--verify', '--quiet', `refs/heads/${name}`]),
  );
  return result.exitCode === 0;
}

export interface BranchListResult {
  branches: GitBranch[];
  /** More than LIMITS.gitBranchesMax local branches. */
  truncated: boolean;
}

/**
 * WP-151 (`git.branches`): the local branches of the repository of `cwd`, newest commit first, at most
 * LIMITS.gitBranchesMax. `current` = checked out in the worktree of `cwd`; `worktreePath` = checked out
 * in another worktree (`git switch` refuses it here). `%(worktreepath)` needs git ≥ 2.23. NOT_A_GIT_REPO;
 * GIT_FAILED {op: 'branch_list'}.
 */
export async function listBranches(ctx: GitContext, cwd: string): Promise<BranchListResult> {
  const root = await requireRoot(ctx, cwd);
  const max = LIMITS.gitBranchesMax;
  const result = await ctx.runner.ok(
    call(ctx, root, 'branch_list', 'read', [
      'for-each-ref',
      '--sort=-committerdate',
      `--count=${String(max + 1)}`,
      '--format=%(refname)%00%(HEAD)%00%(worktreepath)%00',
      'refs/heads',
    ]),
  );
  const refs = parseBranchList(result.stdout, ctx.rules);
  const branches: GitBranch[] = [];
  let skipped = 0;
  for (const ref of refs.slice(0, max)) {
    const elsewhere =
      ref.head || ref.worktreePath === null || ctx.rules.equal(ref.worktreePath, root)
        ? null
        : ref.worktreePath;
    const branch = gitBranchSchema.safeParse({ name: ref.name, current: ref.head, worktreePath: elsewhere });
    if (branch.success) branches.push(branch.data);
    else skipped += 1;
  }
  // A name or path beyond the limits of the contract cannot be shown or switched to.
  if (skipped > 0) logger.warn({ skipped }, 'git.branches: branches beyond the limits skipped');
  return { branches, truncated: refs.length > max || result.truncated };
}
