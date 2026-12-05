import { parseSessionKey } from '@shared/common';
import type { TaskRow } from '@shared/tasks';
import { taskName } from '@web/lib/header-tasks';
import { errorPayloadOf } from '@web/state/connection';
import { sendCommand } from '@web/state/hooks';
import { showErrorNotice } from '@web/state/notices';
import { requestShell } from '../requests';
import { focusSidePanelTask, openSidePanel } from '../side-panel/state';

/**
 * WP-147: what the task chips of the session header do – show a task in the task panel (the tab
 * scrolls to it and highlights it), open an agent's transcript, stop a task. The task panel has its
 * own stop (features never share code with the shell's chips, ADR-126).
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

/**
 * Stops one task (`session.stopTask`). An error shows as a notice – except `TASK_NOT_FOUND`: the task
 * ended meanwhile, which is what the user wanted. Resolves whether the command succeeded.
 */
export async function stopHeaderTask(sessionKey: string, taskId: string): Promise<boolean> {
  const parsed = parseSessionKey(sessionKey);
  if (parsed === null) return false;
  try {
    await sendCommand(sessionKey, { name: 'session.stopTask', entryId: parsed.entryId, taskId });
    return true;
  } catch (error: unknown) {
    const payload = errorPayloadOf(error);
    if (payload.code !== 'TASK_NOT_FOUND')
      showErrorNotice(payload, { sessionKey, id: `header-stop-${taskId}` });
    return false;
  }
}
