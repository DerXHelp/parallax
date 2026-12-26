/** Git service, worktrees, search (part of `@shared/model`; import from there). */
import { z } from 'zod';
import { LIMITS, conversationIdSchema, entryIdSchema, isoDateTimeSchema, itemIdSchema } from '../common';
import { gitShaSchema } from './entries';

// =====================================================================================
// 5.16 Git service, worktrees, search (WP-110; ADR-250 … ADR-255)
// =====================================================================================

/** `conflicted` = unmerged; `type_changed` = file ↔ link. */
export const GIT_FILE_KINDS = [
  'modified',
  'added',
  'deleted',
  'renamed',
  'copied',
  'type_changed',
  'untracked',
  'conflicted',
] as const;
export const gitFileKindSchema = z.enum(GIT_FILE_KINDS);
export type GitFileKind = z.infer<typeof gitFileKindSchema>;

/** One changed file of `git status` (paths relative to the repository root, `/`-separated). */
export const gitFileChangeSchema = z.object({
  path: z.string().min(1).max(LIMITS.pathChars),
  /** Renamed/copied: the old path; null otherwise. */
  origPath: z.string().min(1).max(LIMITS.pathChars).nullable(),
  kind: gitFileKindSchema,
  /** Has changes in the index. */
  staged: z.boolean(),
  /** Has changes in the working tree (always true for untracked files). */
  unstaged: z.boolean(),
});
export type GitFileChange = z.infer<typeof gitFileChangeSchema>;

/** WP-151: one local branch (`git.branches`). */
export const gitBranchSchema = z.object({
  name: z.string().min(1).max(LIMITS.gitRefChars),
  /** Checked out in the entry's working directory. */
  current: z.boolean(),
  /** Checked out in another worktree (`git branch-switch` refuses it there); null = none. */
  worktreePath: z.string().min(1).max(LIMITS.pathChars).nullable(),
});
export type GitBranch = z.infer<typeof gitBranchSchema>;

export const gitStatusSchema = z.object({
  /** false: `cwd` is in no repository – every other field is empty. */
  isRepo: z.boolean(),
  /** Root of this worktree (`git rev-parse --show-toplevel`, host spelling); null = no repository. */
  root: z.string().min(1).max(LIMITS.pathChars).nullable(),
  /** Current branch; null = detached or no repository. */
  branch: z.string().min(1).max(LIMITS.gitRefChars).nullable(),
  detached: z.boolean(),
  /** Commit of `HEAD`; null = no commit yet. */
  head: gitShaSchema.nullable(),
  /** Upstream (e.g. `origin/main`); null = none. */
  upstream: z.string().min(1).max(LIMITS.gitRefChars).nullable(),
  /**
   * WP-117: the remote a push without an upstream goes to (`origin`, else the only remote); null = none
   * (no remote, several without `origin`, or a name git ref rules refuse) – Push cannot work then. Only
   * filled on a branch without an upstream (with one, `git push` knows its target).
   */
  pushRemote: z.string().min(1).max(LIMITS.gitRefChars).nullable().default(null),
  ahead: z.number().int().nonnegative(),
  behind: z.number().int().nonnegative(),
  files: z.array(gitFileChangeSchema).max(LIMITS.gitFilesMax),
  /** More than LIMITS.gitFilesMax changed files. */
  truncated: z.boolean(),
});
export type GitStatus = z.infer<typeof gitStatusSchema>;

/**
 * Scope of a diff: `session` = since the session's base (ADR-253: merge base with `worktree.baseRef`,
 * else `Entry.baseSha`) up to the working tree including untracked files; `uncommitted` = `HEAD` to the
 * working tree; `staged` = `HEAD` to the index.
 */
export const GIT_DIFF_SCOPES = ['session', 'uncommitted', 'staged'] as const;
export const gitDiffScopeSchema = z.enum(GIT_DIFF_SCOPES);
export type GitDiffScope = z.infer<typeof gitDiffScopeSchema>;

/** One file of a diff. */
export const gitDiffFileSchema = z.object({
  path: z.string().min(1).max(LIMITS.pathChars),
  origPath: z.string().min(1).max(LIMITS.pathChars).nullable(),
  kind: gitFileKindSchema,
  binary: z.boolean(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  /**
   * Unified diff of this file (hunks with their `@@` headers, no `diff --git` header); null = not
   * loaded (the list of `git.diff`) or binary.
   */
  patch: z.string().nullable(),
  /** The patch was cut at LIMITS.gitPatchBytes. */
  truncated: z.boolean(),
});
export type GitDiffFile = z.infer<typeof gitDiffFileSchema>;

/** One worktree of `git worktree list`. */
export const gitWorktreeSchema = z.object({
  path: z.string().min(1).max(LIMITS.pathChars),
  /** null = detached. */
  branch: z.string().min(1).max(LIMITS.gitRefChars).nullable(),
  /** null = no commit yet. */
  head: gitShaSchema.nullable(),
  /** The main worktree (the repository root). */
  main: z.boolean(),
});
export type GitWorktree = z.infer<typeof gitWorktreeSchema>;

/** What deleting a session's worktree would lose (the cleanup dialog, ADR-250). */
export const worktreeInspectionSchema = z.object({
  /** Uncommitted changes (including untracked files). */
  dirtyFiles: z.number().int().nonnegative(),
  /** Commits on its branch that are in no remote branch and not in the base. */
  unpushedCommits: z.number().int().nonnegative(),
  /** The branch is contained in `baseRef` (deleting it with `-d` works). */
  branchMerged: z.boolean(),
});
export type WorktreeInspection = z.infer<typeof worktreeInspectionSchema>;

/** Where a search hit was found (ADR-255). */
export const SEARCH_HIT_KINDS = ['prompt', 'answer', 'tool', 'title', 'plan', 'summary'] as const;
export const searchHitKindSchema = z.enum(SEARCH_HIT_KINDS);
export type SearchHitKind = z.infer<typeof searchHitKindSchema>;

/** `[start, end)` of a match in `snippet` (UTF-16 code units). */
export const searchRangeSchema = z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]);

export const searchHitSchema = z.object({
  entryId: entryIdSchema,
  /** null for the title and the turn summary. */
  conversationId: conversationIdSchema.nullable(),
  /** The transcript item (`transcript.loadAround` jumps there); null = no item (title, summary, plan). */
  itemId: itemIdSchema.nullable(),
  kind: searchHitKindSchema,
  /** Text around the match (a single line). */
  snippet: z.string().max(LIMITS.searchSnippetChars),
  ranges: z.array(searchRangeSchema).max(LIMITS.searchRangesMax),
  /** Time of the item (or the entry's last activity). */
  at: isoDateTimeSchema,
  /** WP-151: version of the plan of a `plan` hit (opens the plan panel there); null for other kinds. */
  planVersion: z.number().int().positive().nullable().default(null),
});
export type SearchHit = z.infer<typeof searchHitSchema>;
