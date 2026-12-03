import { parseSessionKey } from '@shared/common';
import { effectiveCwd, type SessionSummary } from '@shared/model';
import { errorPayloadOf } from '@web/state/connection';
import { sendCommand, useSummarySelector } from '@web/state/hooks';
import { showErrorNotice } from '@web/state/notices';

/**
 * Session facts the transcript's file links and task controls need (WP-55): the cwd (relative paths
 * of tool inputs and search hits) and stopping one background task (`session.stopTask`, ADR-149);
 * WP-65 §1.5: moving a running Bash call or subagent to the background (`session.backgroundTasks`).
 */

/** WP-130 (ADR-275): the CLI's worktree while it works there, else the session's cwd. */
const selectCwd = (summary: SessionSummary): string | null => effectiveCwd(summary);

/** The session's working directory, null while its summary is unknown. */
export function useSessionCwd(sessionKey: string | null): string | null {
  return useSummarySelector(sessionKey, selectCwd, null);
}

/**
 * WP-65 §1.5: "Move to background" of one running Bash call or subagent (like Ctrl+B in the
 * terminal). Every refusal (`CLAUDE_CONTROL_FAILED`, `TASK_NOT_FOUND`, `SESSION_NOT_RUNNING`) shows
 * as a notice. Resolves whether the command succeeded.
 */
export async function moveToBackground(sessionKey: string, toolUseId: string): Promise<boolean> {
  const parsed = parseSessionKey(sessionKey);
  if (parsed === null) return false;
  try {
    await sendCommand(sessionKey, { name: 'session.backgroundTasks', entryId: parsed.entryId, toolUseId });
    return true;
  } catch (error: unknown) {
    showErrorNotice(errorPayloadOf(error), { sessionKey, id: `transcript-background-${toolUseId}` });
    return false;
  }
}

/**
 * Stops one background task. An error shows as a notice – except `TASK_NOT_FOUND`: the task
 * finished meanwhile, which is what the user wanted anyway. Resolves whether the command succeeded.
 */
export async function stopTask(sessionKey: string, taskId: string): Promise<boolean> {
  const parsed = parseSessionKey(sessionKey);
  if (parsed === null) return false;
  try {
    await sendCommand(sessionKey, { name: 'session.stopTask', entryId: parsed.entryId, taskId });
    return true;
  } catch (error: unknown) {
    const payload = errorPayloadOf(error);
    if (payload.code !== 'TASK_NOT_FOUND') {
      showErrorNotice(payload, { sessionKey, id: `transcript-stop-task-${taskId}` });
    }
    return false;
  }
}
