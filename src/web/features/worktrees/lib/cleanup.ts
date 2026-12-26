import { liveWorktree, type HostState, type SessionSummary } from '@shared/model';

/**
 * The request `worktree.cleanup` is taken for a session with a worktree on a host with the git service
 * (WP-117 CR5: not once the worktree was removed – the record stays for the project only). The pure rules
 * of the dialog are in `@web/lib/worktree-cleanup` (WP-161).
 */
export function wantsCleanup(summary: SessionSummary, hostState: HostState | undefined): boolean {
  return liveWorktree(summary.worktree) !== null && hostState?.features.git === true;
}
