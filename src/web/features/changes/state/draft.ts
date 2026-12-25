import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { ReviewComment } from '@shared/model';
import type { LineAnchor } from '../lib/anchor';
import { setFileExpanded } from './view';

/**
 * The one open comment editor of the tab "Changes" per session (WP-113): a new comment at a line
 * range of a file, or the text of an existing comment. An editor with unsaved text is never replaced
 * by another one – `openReviewDraft` says no and leads back to it (WP-167): the file of the draft opens,
 * its editor takes the focus (a draft without a place in the list shows at the end of the panel).
 */

export type ReviewDraftTarget =
  | { kind: 'new'; path: string; anchor: LineAnchor }
  | { kind: 'edit'; path: string; commentId: ReviewComment['id'] };

export interface ReviewDraft {
  target: ReviewDraftTarget;
  text: string;
  /** The text it started with (unchanged = may be replaced). */
  initial: string;
  /** The editor takes the focus once (the user opened it or was led back to it), then drops the flag. */
  focus: boolean;
}

const store = createStore<{ drafts: Readonly<Record<string, ReviewDraft>> }>(() => ({ drafts: {} }));

export function useReviewDraft(sessionKey: string): ReviewDraft | null {
  return useStore(store, (state) => state.drafts[sessionKey] ?? null);
}

export function isDraftDirty(draft: ReviewDraft | null): boolean {
  return draft !== null && draft.text.trim() !== draft.initial.trim();
}

/** Opens an editor; false while another one holds unsaved text (it stays, is shown and focused). */
export function openReviewDraft(sessionKey: string, target: ReviewDraftTarget, text = ''): boolean {
  const current = store.getState().drafts[sessionKey] ?? null;
  if (current !== null && isDraftDirty(current)) {
    setFileExpanded(sessionKey, current.target.path, true);
    patchDraft(sessionKey, { focus: true });
    return false;
  }
  store.setState((state) => ({
    drafts: { ...state.drafts, [sessionKey]: { target, text, initial: text, focus: true } },
  }));
  return true;
}

function patchDraft(sessionKey: string, change: Partial<ReviewDraft>): void {
  store.setState((state) => {
    const draft = state.drafts[sessionKey];
    return draft === undefined
      ? state
      : { drafts: { ...state.drafts, [sessionKey]: { ...draft, ...change } } };
  });
}

/** The editor has the focus now. */
export function reviewDraftFocused(sessionKey: string): void {
  patchDraft(sessionKey, { focus: false });
}

export function setReviewDraftText(sessionKey: string, text: string): void {
  patchDraft(sessionKey, { text });
}

export function closeReviewDraft(sessionKey: string): void {
  store.setState((state) => {
    if (state.drafts[sessionKey] === undefined) return state;
    const { [sessionKey]: _closed, ...rest } = state.drafts;
    return { drafts: rest };
  });
}

/** Tests: close every editor. */
export function resetReviewDrafts(): void {
  store.setState({ drafts: {} });
}
