import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BlobRef } from '@shared/model';
import { setAttachmentUploader } from '@web/lib/upload';
import { COMPOSER_SESSION_STATE } from './session-state';
import { addAttachmentFiles, getAttachments, resetAttachments } from './state/attachments';
import { draftSyncStorageKey } from './state/draft-sync';
import { draftStorageKey, getDraftInput, pastesStorageKey, resetDraftStore, setDraft } from './state/drafts';

const GONE = 'local:en_00000000000000000000000000000002';
const KEPT = 'local:en_00000000000000000000000000000001';

afterEach(() => {
  setAttachmentUploader(null);
  resetAttachments();
  resetDraftStore();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('composer state of a removed session (R5W-08, WP-152)', () => {
  it('names every storage prefix the composer writes', () => {
    const keys = [draftStorageKey(GONE), pastesStorageKey(GONE), draftSyncStorageKey(GONE)];
    const prefixes = COMPOSER_SESSION_STATE.storagePrefixes ?? [];
    for (const key of keys) expect(prefixes.some((prefix) => key === `${prefix}${GONE}`)).toBe(true);
  });

  it('release aborts the uploads, drops the chips and forgets the draft – other sessions stay', () => {
    const signals: AbortSignal[] = [];
    setAttachmentUploader(
      (_request, signal) =>
        new Promise<BlobRef>(() => {
          signals.push(signal);
        }),
    );
    addAttachmentFiles(GONE, [new File(['a'], 'notes.txt', { type: 'text/plain' })]);
    addAttachmentFiles(KEPT, [new File(['b'], 'other.txt', { type: 'text/plain' })]);
    setDraft(GONE, 'unsent');
    setDraft(KEPT, 'keep me');
    expect([...new Set(COMPOSER_SESSION_STATE.sessionKeys?.() ?? [])].sort()).toEqual([KEPT, GONE].sort());

    return vi
      .waitFor(() => {
        expect(signals).toHaveLength(2);
      })
      .then(() => {
        localStorage.removeItem(draftStorageKey(GONE));
        COMPOSER_SESSION_STATE.release?.(GONE);
        expect(getAttachments(GONE)).toEqual([]);
        expect(signals[0]?.aborted).toBe(true);
        expect(signals[1]?.aborted).toBe(false);
        expect(getDraftInput(GONE)).toBe('');
        expect(getDraftInput(KEPT)).toBe('keep me');
        expect(getAttachments(KEPT)).toHaveLength(1);
      });
  });
});
