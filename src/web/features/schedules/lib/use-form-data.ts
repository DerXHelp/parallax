import { useEffect, useMemo, useState } from 'react';
import type { HostId, ProfileId } from '@shared/common';
import type { GitWorktree, ModelOption } from '@shared/model';
import type { PathRules } from '@shared/paths';
import { useSummaries } from '@web/state/hooks';
import { sendHostCommand } from '@web/state/hosts';

/**
 * Data the form of a plan asks its computer for (WP-160 §4.2): the stored model catalog of the
 * profile (`profile.models`) and the branches a worktree per run may start from.
 */

/** `loading` until the computer answered; `models: null` = no catalog yet (or the question failed). */
export type CatalogState =
  { status: 'off' } | { status: 'loading' } | { status: 'done'; models: readonly ModelOption[] | null };

const OFF: CatalogState = { status: 'off' };
const LOADING: CatalogState = { status: 'loading' };

export function useProfileModels(hostId: HostId, profileId: ProfileId | null): CatalogState {
  const key = profileId === null ? null : `${hostId}\n${profileId}`;
  const [answer, setAnswer] = useState<{ key: string; state: CatalogState } | null>(null);
  useEffect(() => {
    if (key === null || profileId === null) return;
    let active = true;
    sendHostCommand(hostId, { name: 'profile.models', profileId }).then(
      (result) => {
        if (active) setAnswer({ key, state: { status: 'done', models: result.models } });
      },
      () => {
        if (active) setAnswer({ key, state: { status: 'done', models: null } });
      },
    );
    return () => {
      active = false;
    };
  }, [key, hostId, profileId]);
  if (key === null) return OFF;
  return answer?.key === key ? answer.state : LOADING;
}

/**
 * The branches offered as the base of a run's worktree: the branch of the main worktree first (the
 * "current branch"), the branches of the other worktrees, and – since `git.branches` reads the
 * repository of a session – the local branches via a session of the same repository on that
 * computer, if there is one. Sorted as git lists them, without duplicates.
 */
export function useBaseBranches(
  hostId: HostId,
  repoRoot: string | null,
  worktrees: readonly GitWorktree[],
  rules: PathRules,
): readonly string[] {
  const entries = useSummaries();
  const repoKey = repoRoot === null ? null : rules.key(repoRoot);
  const entryId = useMemo(() => {
    if (repoKey === null) return null;
    const match = entries.find(
      (entry) =>
        entry.hostId === hostId &&
        rules.key(entry.summary.worktree?.repoRoot ?? entry.summary.cwd) === repoKey,
    );
    return match?.summary.entryId ?? null;
  }, [entries, hostId, repoKey, rules]);
  const [listed, setListed] = useState<{ entryId: string; branches: readonly string[] } | null>(null);
  useEffect(() => {
    if (entryId === null) return;
    let active = true;
    sendHostCommand(hostId, { name: 'git.branches', entryId }).then(
      (result) => {
        if (active) setListed({ entryId, branches: result.branches.map((branch) => branch.name) });
      },
      () => {
        if (active) setListed({ entryId, branches: [] });
      },
    );
    return () => {
      active = false;
    };
  }, [hostId, entryId]);
  return useMemo(() => {
    const names: string[] = [];
    const add = (name: string | null) => {
      if (name !== null && !names.includes(name)) names.push(name);
    };
    add(worktrees.find((worktree) => worktree.main)?.branch ?? null);
    for (const worktree of worktrees) add(worktree.branch);
    if (listed !== null && listed.entryId === entryId) for (const name of listed.branches) add(name);
    return names;
  }, [worktrees, listed, entryId]);
}
