import type { GitBranch } from '@shared/model';

/**
 * The branch list of the branch menu (WP-151, `git.branches`) – pure: the filter of the name field and
 * which branch a click may switch to.
 */

/** Branches whose name contains `filter` (case-insensitive, trimmed); the server's order stays (newest commit first). */
export function filterBranches(branches: readonly GitBranch[], filter: string): readonly GitBranch[] {
  const needle = filter.trim().toLowerCase();
  if (needle === '') return branches;
  return branches.filter((branch) => branch.name.toLowerCase().includes(needle));
}

/** Not the current branch and not checked out in another worktree (`git switch` refuses it there). */
export function canSwitchTo(branch: GitBranch): boolean {
  return !branch.current && branch.worktreePath === null;
}
