import { liveWorktree } from '@shared/model';
import { selectSummary } from '@web/state/hooks';
import { selectSessionFeature } from '@web/state/hosts';
import type { ClientState } from '@web/state/store';

/**
 * The request `worktree.cleanup` is taken for a session with a worktree on a host with the git service
 * (WP-117 CR5: not once the worktree was removed – the record stays for the project only). The pure rules
 * of the dialog are in `@web/lib/worktree-cleanup` (WP-161).
 */
export function wantsCleanup(state: ClientState, sessionKey: string): boolean {
  const summary = selectSummary(state, sessionKey);
  if (liveWorktree(summary?.worktree) === null) return false;
  return selectSessionFeature(state, sessionKey, 'git');
}
