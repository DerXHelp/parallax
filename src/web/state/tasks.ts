import { parseSessionKey } from '@shared/common';
import { errorPayloadOf } from './connection';
import { sendCommand } from './hooks';
import { showErrorNotice } from './notices';

/**
 * Stops one background task (`session.stopTask`, ADR-149) – the one rule of the task panel, the
 * transcript's agent card and the header's task chips (WP-152). An error shows as a notice (one per
 * task, whoever asked) – except `TASK_NOT_FOUND`: the task ended meanwhile, which is what the user
 * wanted. Resolves whether the command succeeded.
 */
export async function stopTask(sessionKey: string, taskId: string): Promise<boolean> {
  const parsed = parseSessionKey(sessionKey);
  if (parsed === null) return false;
  try {
    await sendCommand(sessionKey, { name: 'session.stopTask', entryId: parsed.entryId, taskId });
    return true;
  } catch (error: unknown) {
    const payload = errorPayloadOf(error);
    if (payload.code !== 'TASK_NOT_FOUND')
      showErrorNotice(payload, { sessionKey, id: `stop-task-${taskId}` });
    return false;
  }
}
