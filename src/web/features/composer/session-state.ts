import type { SessionStateOwner } from '@web/state/session-cleanup';
import { attachmentSessionKeys, forgetAttachments } from './state/attachments';
import { DRAFT_SYNC_STORAGE_PREFIX, draftSyncSessionKeys, forgetDraftSync } from './state/draft-sync';
import { DRAFT_STORAGE_PREFIX, draftSessionKeys, forgetDraft, PASTES_STORAGE_PREFIX } from './state/drafts';
import { forgetTextQuestionAnswers, textQuestionSessionKeys } from './text-questions/state';

/**
 * WP-152 (R5W-08): what the composer keeps per session – text, pastes and sync mark in localStorage,
 * the draft and its sync state in memory, the chips with their uploads and previews, WP-159 the local
 * answers to "Questions in text" (with their save timers). The
 * composition hands it to `installSessionCleanup`; a removed session releases all of it.
 */
export const COMPOSER_SESSION_STATE: SessionStateOwner = {
  storagePrefixes: [DRAFT_STORAGE_PREFIX, PASTES_STORAGE_PREFIX, DRAFT_SYNC_STORAGE_PREFIX],
  sessionKeys: () => [
    ...draftSessionKeys(),
    ...draftSyncSessionKeys(),
    ...attachmentSessionKeys(),
    ...textQuestionSessionKeys(),
  ],
  release(sessionKey) {
    forgetDraftSync(sessionKey);
    forgetDraft(sessionKey);
    forgetAttachments(sessionKey);
    forgetTextQuestionAnswers(sessionKey);
  },
};
