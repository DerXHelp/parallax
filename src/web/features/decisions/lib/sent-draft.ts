import { clearDraft, getDraft } from '../../composer/state/drafts';

/**
 * WP-167: empties the composer after its text went out with an answer – only while it still holds exactly
 * that text. What the user typed while the answer was on its way stays.
 */
export function clearSentDraft(sessionKey: string, sent: string): void {
  if (getDraft(sessionKey) === sent) clearDraft(sessionKey);
}
