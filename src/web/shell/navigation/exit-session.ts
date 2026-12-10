import { sessionAfterLeaving, type OrderedSession } from '@web/lib/session-order';
import { selectSummary, type SummaryEntry } from '@web/state/hooks';
import { getSelectedSession, setSelectedSession } from '@web/state/selection';
import { clientStore } from '@web/state/store';
import { focusSessionInput } from '../NewSessionForm';
import { useShellRequestHandler } from '../requests';
import { walkthroughAfterExit } from '../walkthrough/driver';
import { archiveSession } from './session-actions';

/**
 * WP-142: `/exit` of the composer (shell request `session.exit`) – the session is done. It is
 * archived like "Archive" of the menus (a worktree session asks the cleanup dialog first). Once it
 * is archived, the selection moves to the session after it in the sidebar's visible `order` (taken
 * at the request – the archived row is gone from it afterwards), after the last one to the one
 * before, without one to the empty start view; that session's field takes the focus. Nothing moves
 * when the window shows another session by then or the target left the list meanwhile (start view).
 * WP-159 (§3.7): during a walk-through the round's next session opens instead (the round's arrival
 * focus); with nothing left the round ends with "All done" and the selection moves on as without it.
 */
export function useExitSession(order: readonly OrderedSession<SummaryEntry>[]): void {
  useShellRequestHandler('session.exit', (request) => {
    const { sessionKey } = request;
    const summary = selectSummary(clientStore.getState(), sessionKey);
    if (summary === null || summary.archived) return false;
    const next = sessionAfterLeaving(order, sessionKey, (entry) => entry.sessionKey)?.sessionKey ?? null;
    archiveSession(sessionKey, summary, () => {
      moveOn(sessionKey, next);
    });
    return true;
  });
}

function moveOn(leaving: string, next: string | null): void {
  if (getSelectedSession() !== leaving) return;
  // WP-159: in a walk-through the round's next session (with its focus); nothing left = "All done" here.
  if (walkthroughAfterExit(leaving)) return;
  const summary = selectSummary(clientStore.getState(), next);
  const target = summary !== null && !summary.archived ? next : null;
  setSelectedSession(target);
  if (target !== null) focusSessionInput(target);
}
