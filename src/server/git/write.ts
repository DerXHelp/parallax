/** Writes of the git service: commit, branches, push (WP-111; split from repo.ts in WP-167). */
import { makeError } from '@shared/errors';
import { isValidGitRefName } from '@shared/model';
import { CommandError } from '../sync/ports';
import { absoluteIn, call, headCommit, requireRoot, resolveCommit, type GitContext } from './context';
import { classifyPushFailure, parseStatusV2, type ParsedStatus } from './parse';
import { GIT_LONG_TIMEOUT_MS, scrubGitMessage } from './runner';
import { branchExists, readStatus } from './status';

const PATHS_FROM_STDIN = ['--pathspec-from-file=-', '--pathspec-file-nul'] as const;

/** What `git add` and `git commit` get for the chosen files. */
export interface CommitPlan {
  /**
   * Files with changes outside the index. The others are staged completely – `git add` would fail on one
   * that `git rm` or `git mv` took out of the index (exit 128).
   */
  add: string[];
  /** The chosen files plus the old path of every rename (else the old file would stay in the commit). */
  commit: string[];
  /**
   * Nothing else is changed: may be committed without paths, where git refuses them (a merge, `caseRename`). Else
   * always with paths: another session may stage a file meanwhile, and that one stays out.
   */
  everything: boolean;
  /** A chosen rename only changes upper/lower case: git refuses its paths ("will not add file alias"). */
  caseRename: boolean;
}

/** A merge or cherry-pick is waiting for its commit. */
async function commitInProgress(ctx: GitContext, root: string): Promise<boolean> {
  return (
    (await resolveCommit(ctx, root, 'MERGE_HEAD')) !== null ||
    (await resolveCommit(ctx, root, 'CHERRY_PICK_HEAD')) !== null
  );
}

/** WP-167: `paths` against the current status. Files without an entry there are left to git. */
export function planCommit(files: ParsedStatus['files'], paths: readonly string[]): CommitPlan {
  const byPath = new Map(files.map((file) => [file.path, file]));
  const chosen = new Set(paths);
  const partners = new Set<string>();
  for (const path of chosen) {
    const file = byPath.get(path);
    if (file?.kind !== 'renamed' || file.origPath === null) continue;
    // A new file at the old path is an entry of its own: only the user's choice takes it along.
    if (!byPath.has(file.origPath)) partners.add(file.origPath);
  }
  const add: string[] = [];
  for (const path of chosen) {
    const file = byPath.get(path);
    if (file === undefined || file.unstaged) add.push(path);
    // A rename only in the working tree (`git add -N`): the old path is still in the index.
    if (file?.kind === 'renamed' && !file.staged && file.origPath !== null && partners.has(file.origPath)) {
      add.push(file.origPath);
    }
  }
  return {
    add,
    commit: [...chosen, ...partners],
    everything: files.every((file) => chosen.has(file.path)),
    caseRename: files.some(
      (file) =>
        chosen.has(file.path) &&
        file.kind === 'renamed' &&
        file.origPath?.toLowerCase() === file.path.toLowerCase(),
    ),
  };
}

/**
 * Commit everything (`paths` null) or exactly the given files (repository-relative, `/`); the paths go
 * through stdin (WP-167: hundreds of them do not fit on a Windows command line; needs git ≥ 2.26).
 */
export async function commit(
  ctx: GitContext,
  cwd: string,
  message: string,
  paths: readonly string[] | null,
): Promise<string> {
  const root = await requireRoot(ctx, cwd);
  if (paths !== null) {
    for (const p of paths) {
      if (absoluteIn(root, p, ctx.rules) === null) {
        throw new CommandError(makeError('VALIDATION_FAILED', { field: 'paths', reason: 'outside' }));
      }
    }
  }
  // CR3: file names are literal (`[id].ts`, `*.md` are names, never globs).
  const write = (args: readonly string[], scope: readonly string[] | null) =>
    ctx.runner.ok(
      call(
        ctx,
        root,
        'commit',
        'write',
        ['--literal-pathspecs', ...args, ...(scope === null ? [] : PATHS_FROM_STDIN)],
        {
          timeoutMs: GIT_LONG_TIMEOUT_MS,
          ...(scope === null ? {} : { input: scope.map((path) => `${path}\0`).join('') }),
        },
      ),
    );
  const commitArgs = ['commit', '--no-edit', '-m', message];
  if (paths === null) {
    await write(['add', '-A'], null);
    await write(commitArgs, null);
  } else {
    const status = await ctx.runner.ok(
      call(ctx, root, 'commit', 'read', ['status', '--porcelain=v2', '-z', '--untracked-files=all'], {
        readsWorktree: true,
      }),
    );
    const plan = planCommit(parseStatusV2(status.stdout).files, paths);
    if (plan.add.length > 0) await write(['add', '-A'], plan.add);
    const whole =
      plan.everything && !status.truncated && (plan.caseRename || (await commitInProgress(ctx, root)));
    await write(commitArgs, whole ? null : plan.commit);
  }
  const sha = await headCommit(ctx, root);
  if (sha === null)
    throw new CommandError(makeError('GIT_FAILED', { op: 'commit', detail: 'no HEAD after commit' }));
  return sha;
}

/** New branch at HEAD (BRANCH_EXISTS {branch}); `switchTo` checks it out. */
export async function createBranch(
  ctx: GitContext,
  cwd: string,
  name: string,
  switchTo: boolean,
): Promise<void> {
  const root = await requireRoot(ctx, cwd);
  if (await branchExists(ctx, root, name))
    throw new CommandError(makeError('BRANCH_EXISTS', { branch: name }));
  if (switchTo) {
    await ctx.runner.ok(call(ctx, root, 'branch_create', 'write', ['switch', '--no-guess', '-c', name]));
  } else {
    await ctx.runner.ok(call(ctx, root, 'branch_create', 'write', ['branch', '--no-track', name]));
  }
}

/** Switches to a branch; git refuses when local changes would be overwritten (GIT_FAILED {op: 'branch_switch'}). */
export async function switchBranch(ctx: GitContext, cwd: string, name: string): Promise<void> {
  const root = await requireRoot(ctx, cwd);
  await ctx.runner.ok(
    call(ctx, root, 'branch_switch', 'write', ['switch', name], { timeoutMs: GIT_LONG_TIMEOUT_MS }),
  );
}

/** `git branch -d|-D <branch>`. */
export async function deleteBranch(
  ctx: GitContext,
  repoRoot: string,
  branch: string,
  force: boolean,
): Promise<void> {
  await ctx.runner.ok(
    call(ctx, repoRoot, 'branch_delete', 'write', ['branch', force ? '-D' : '-d', '--', branch]),
  );
}

function pushFailed(reason: 'auth' | 'rejected' | 'network' | 'other', detail: string): CommandError {
  return new CommandError(makeError('GIT_PUSH_FAILED', { reason, ...(detail === '' ? {} : { detail }) }));
}

/** `git push` (without an upstream `-u <remote> <branch>`). GIT_PUSH_FAILED {reason}. */
export async function push(ctx: GitContext, cwd: string): Promise<void> {
  const status = await readStatus(ctx, cwd);
  if (!status.isRepo || status.root === null)
    throw new CommandError(makeError('NOT_A_GIT_REPO', { path: cwd }));
  if (status.branch === null) throw pushFailed('other', 'detached HEAD');
  const root = status.root;
  let args: string[];
  if (status.upstream === null) {
    // The status checked the remote's name (defaultPushRemote); the UI disables Push without one.
    const remote = status.pushRemote;
    if (remote === null) throw pushFailed('other', 'no remote');
    // SR4: names from the repository's configuration never become options (`--`, ref name rules).
    if (!isValidGitRefName(status.branch)) throw pushFailed('other', 'invalid name');
    args = ['push', '--porcelain', '-u', '--', remote, status.branch];
  } else {
    args = ['push', '--porcelain'];
  }
  let result;
  try {
    result = await ctx.runner.run(call(ctx, root, 'push', 'write', args, { timeoutMs: GIT_LONG_TIMEOUT_MS }));
  } catch (error) {
    if (
      error instanceof CommandError &&
      error.error.code === 'GIT_FAILED' &&
      error.error.params.detail === 'timeout'
    ) {
      throw pushFailed('network', 'timeout');
    }
    throw error;
  }
  if (result.exitCode === 0) return;
  const text = `${result.stderr}\n${result.stdout}`;
  throw pushFailed(
    classifyPushFailure(text),
    scrubGitMessage(result.stderr === '' ? result.stdout : result.stderr),
  );
}
