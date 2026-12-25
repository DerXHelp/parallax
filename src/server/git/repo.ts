/**
 * Repository operations of the git service (WP-111; ADR-250, ADR-252, ADR-253). Every function takes a
 * `GitContext` (runner, the session's env, the host's path rules) and a folder; git runs through the
 * runner only (absolute `git`, argument arrays, paths after `--`, reads hardened).
 *
 * - Lists run in the repository root (`--show-toplevel`): porcelain and diff paths are relative to it
 *   and `/`-separated; `ls-files` would list relative to the folder it runs in.
 * - Diffs: `--no-color --no-ext-diff --no-textconv --no-relative -M` – an external diff tool or a
 *   textconv filter from a foreign repository's configuration never runs on a read. Untracked files
 *   count as added (`ls-files --others --exclude-standard`); their content is read here (regular files
 *   only, never through a link, at most LIMITS.gitPatchBytes, binary when a NUL byte appears in the
 *   first 8000 bytes – git's own rule).
 * - Limits: LIMITS.gitFilesMax files per list (`truncated`), LIMITS.gitPatchBytes per patch.
 *
 * WP-167: this file only collects the public functions; they live in context.ts, status.ts (reads),
 * diff.ts, write.ts, worktrees.ts and worktreeInclude.ts.
 */
export {
  absoluteIn,
  currentBranch,
  headCommit,
  isFolder,
  mergeBase,
  requireRoot,
  resolveCommit,
  worktreeRoot,
  type GitContext,
} from './context';
export {
  addedFilePatch,
  diffList,
  diffListAt,
  fileDiff,
  fileDiffAt,
  UNTRACKED_LIST_BUDGET_BYTES,
  type DiffListResult,
  type DiffSpec,
} from './diff';
export { branchExists, listBranches, readStatus, type BranchListResult } from './status';
export { copyWorktreeInclude, WORKTREE_INCLUDE_LIMITS, type IncludeResult } from './worktreeInclude';
export {
  addWorktree,
  ensureExcluded,
  inspectWorktree,
  inspectWorktreeLoss,
  listWorktrees,
  plainFolderChain,
  removeWorktree,
  WORKTREES_DIR,
  type WorktreeListResult,
  type WorktreeLoss,
} from './worktrees';
export { commit, createBranch, deleteBranch, planCommit, push, switchBranch, type CommitPlan } from './write';
