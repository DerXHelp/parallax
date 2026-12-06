import type { TaskRow } from '@shared/tasks';
import { taskName } from '@web/lib/header-tasks';
import { requestShell } from '../requests';
import { focusSidePanelTask, openSidePanel } from '../side-panel/state';

/**
 * WP-147: what the task chips of the session header do – show a task in the task panel (the tab
 * scrolls to it and highlights it), open an agent's transcript. No stopping here (WP-155): that is the
 * task panel's "…" menu of the task (`stopTask` of `@web/state/tasks`).
 */

/** Opens the task tab of the session's side panel (without a host the panel state changes directly). */
export function openTaskPanel(sessionKey: string): void {
  if (requestShell({ kind: 'sidePanel', sessionKey, tab: 'tasks' })) return;
  openSidePanel(sessionKey, 'tasks');
}

/** Opens the task tab with `taskId` scrolled into view and highlighted. */
export function showTaskInPanel(sessionKey: string, taskId: string): void {
  focusSidePanelTask(sessionKey, taskId);
  openTaskPanel(sessionKey);
}

/** An agent's transcript in the subagent tab (its task id is its agent id, WP-69/74). */
export function openTaskTranscript(sessionKey: string, row: TaskRow): void {
  requestShell({
    kind: 'openSubagent',
    sessionKey,
    agentId: row.taskId,
    title: taskName(row),
    subagentType: row.subagentType,
  });
}
