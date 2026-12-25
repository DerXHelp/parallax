import { liveWorktree, type SessionSummary } from '@shared/model';
import { errorPayloadOf } from '@web/state/connection';
import { sendCommand } from '@web/state/hooks';
import { showErrorNotice } from '@web/state/notices';
import { requestShell } from '../requests';
import { requestRemoveSession } from './remove-session';

/**
 * "Archive" / "Restore" of the menus. WP-115 (ADR-250): archiving a worktree session first asks the
 * cleanup dialog (shell request `worktree.cleanup`, WP-114) what happens to its worktree and branch –
 * the dialog archives then; nobody takes the request → archived as before. WP-142 (`/exit`):
 * `onArchived` runs once the session is archived (not after a failure or a cancelled dialog).
 */
export function archiveSession(sessionKey: string, summary: SessionSummary, onArchived?: () => void): void {
  if (
    !summary.archived &&
    liveWorktree(summary.worktree) !== null &&
    requestShell({ kind: 'worktree.cleanup', sessionKey, then: 'archive', onDone: onArchived })
  ) {
    return;
  }
  const archived = !summary.archived;
  sendCommand(sessionKey, { name: 'session.setArchived', entryId: summary.entryId, archived }).then(
    () => {
      if (archived) onArchived?.();
    },
    (error: unknown) => {
      showErrorNotice(errorPayloadOf(error), { sessionKey });
    },
  );
}

/**
 * "Remove from Parallax…" of the menus. WP-115: a worktree session goes through the cleanup dialog
 * (`worktree.cleanup {then: 'remove'}`, WP-114), which removes the entry afterwards; nobody takes the
 * request → the confirmation dialog of WP-63 as before. WP-117 (CR5): a removed worktree
 * (`removedAt`) never asks again.
 */
export function requestRemove(sessionKey: string, summary: SessionSummary): void {
  if (
    liveWorktree(summary.worktree) !== null &&
    requestShell({ kind: 'worktree.cleanup', sessionKey, then: 'remove' })
  ) {
    return;
  }
  requestRemoveSession(sessionKey);
}
