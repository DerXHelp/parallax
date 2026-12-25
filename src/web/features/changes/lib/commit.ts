import type { GitDiffFile, GitFileChange } from '@shared/model';

/**
 * What a commit from the tab "Changes" takes (WP-167): exactly the files the list shows, or the picked
 * ones – never one that is changed but hidden by the filter or the compared scope. Pure.
 */
export interface CommitOffer {
  /** Listed files with uncommitted changes, in list order. */
  files: readonly GitDiffFile[];
  /** The picked ones of them. */
  selected: readonly GitDiffFile[];
  /** Picked paths that are not among `files` any more (committed meanwhile, or hidden). */
  lost: number;
  /** Files with uncommitted changes the list does not show. */
  hidden: number;
}

export const NO_OFFER: CommitOffer = Object.freeze({ files: [], selected: [], lost: 0, hidden: 0 });

export function commitOffer(
  changed: readonly GitFileChange[],
  listed: readonly GitDiffFile[],
  picked: readonly string[],
): CommitOffer {
  const paths = new Set(changed.map((file) => file.path));
  const files = listed.filter(
    (file) =>
      paths.has(file.path) || (file.kind === 'renamed' && file.origPath !== null && paths.has(file.origPath)),
  );
  const available = new Set(files.map((file) => file.path));
  const shown = new Set(listed.flatMap((file) => [file.path, file.origPath]));
  const wanted = new Set(picked);
  return {
    files,
    selected: files.filter((file) => wanted.has(file.path)),
    lost: picked.filter((path) => !available.has(path)).length,
    hidden: changed.filter((file) => !shown.has(file.path)).length,
  };
}

/**
 * The paths of `git.commit` for these files: a rename git's status lists as two files (deleted and new)
 * takes its old path along. A rename in the status itself is completed by the server.
 */
export function commitPaths(files: readonly GitDiffFile[], changed: readonly GitFileChange[]): string[] {
  const paths = new Set(changed.map((file) => file.path));
  const out = new Set<string>();
  for (const file of files) {
    if (paths.has(file.path)) out.add(file.path);
    if (file.kind === 'renamed' && file.origPath !== null && paths.has(file.origPath)) out.add(file.origPath);
  }
  return [...out];
}
