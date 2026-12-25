import { useLayoutEffect, useRef, useState } from 'react';
import type { DecisionId } from '@shared/common';
import type { Decision } from '@shared/model';
import { useT } from '@web/i18n';
import { reportTyping } from '@web/state/presence';
import type { ComposerDecision } from '../lib/commands';
import { joinDrafts, lineCount, type DraftPaste } from '../lib/pastes';
import { useDraftSync } from '../state/draft-sync';
import { getDraftInput, getPastes, setDraft, useDraftInput, usePastes } from '../state/drafts';
import type { FieldRef } from './types';

/** The text of the message field: caret, programmatic changes, the target lock, what a failed send brings back. */
export function useDraftField({
  sessionKey,
  inputRef,
  target,
  lockedId,
  setLockedId,
  isArmed,
  clearNotes,
}: {
  sessionKey: string;
  inputRef: FieldRef;
  target: ComposerDecision | null;
  lockedId: DecisionId | null;
  setLockedId: (change: DecisionId | null | ((locked: DecisionId | null) => DecisionId | null)) => void;
  isArmed: (decision: Decision) => boolean;
  /** Errors and hints of the last command: gone with the next change. */
  clearNotes: () => void;
}) {
  const t = useT();
  const text = useDraftInput(sessionKey);
  const pastes = usePastes(sessionKey);
  // WP-77 (ADR-210): the draft in step with the server and the other windows.
  useDraftSync(sessionKey);
  /** Caret to set after a programmatic draft change (menu pick, suggestion). */
  const pendingCaretRef = useRef<number | null>(null);
  const [caret, setCaret] = useState(0);

  useLayoutEffect(() => {
    const position = pendingCaretRef.current;
    const field = inputRef.current;
    if (position === null || field === null) return;
    pendingCaretRef.current = null;
    field.setSelectionRange(position, position);
  }, [text, inputRef]);

  // WP41-07: a draft in a new field (remount – e.g. back from the external console, with a refused
  // prompt restored meanwhile) is continued at its end; Chrome leaves the caret at the start of a
  // textarea whose value React set on mount, and new text landed in front of the old one.
  useLayoutEffect(() => {
    const field = inputRef.current;
    if (field === null || field.value === '') return;
    field.setSelectionRange(field.value.length, field.value.length);
  }, [inputRef]);

  /** Sets the field text (and, when given, the kept pastes); `nextCaret` after a programmatic change. */
  const changeText = (next: string, nextCaret?: number, nextPastes?: readonly DraftPaste[]) => {
    if (getDraftInput(sessionKey) === '' && next !== '') {
      // The draft begins: fix its Enter target (an explicit choice for the same decision stays).
      let lock: DecisionId | null = null;
      if (
        target !== null &&
        (lockedId === target.id || (target.requester.kind === 'main' && isArmed(target)))
      ) {
        lock = target.id;
      }
      setLockedId(lock);
    } else if (next === '') {
      setLockedId(null);
    }
    if (nextCaret !== undefined) {
      pendingCaretRef.current = nextCaret;
      setCaret(nextCaret);
    }
    clearNotes();
    setDraft(sessionKey, next, nextPastes);
    reportTyping();
  };

  /**
   * What a failed send took out of the field comes back; true = the field was empty. Text written
   * meanwhile stays behind it as a new paragraph – then Enter answers a decision only if both were for it.
   */
  const restoreDraft = (
    previous: string,
    lock: DecisionId | null,
    previousPastes: readonly DraftPaste[],
  ): boolean => {
    const current = getDraftInput(sessionKey);
    if (current.trim() !== '') {
      if (previous === '') return false;
      const field = inputRef.current;
      const joined = joinDrafts(
        { text: previous, pastes: previousPastes },
        { text: current, pastes: getPastes(sessionKey) },
        (id, paste) => t('composer.pastes.token', { id: String(id), count: lineCount(paste) }),
      );
      // The caret stays where the user writes.
      if (field !== null) {
        pendingCaretRef.current = Math.max(0, joined.text.length - (current.length - field.selectionEnd));
      }
      setDraft(sessionKey, joined.text, joined.pastes);
      setLockedId((locked) => (locked === lock ? locked : null));
      return false;
    }
    // WP41-07: the caret goes to the end of the text that comes back (a field mounted later does
    // the same in its mount effect).
    if (previous !== '' && inputRef.current !== null) pendingCaretRef.current = previous.length;
    setDraft(sessionKey, previous, previousPastes);
    setLockedId(lock);
    return true;
  };

  const updateCaret = (field: HTMLTextAreaElement) => {
    setCaret(field.selectionStart);
  };

  return { text, pastes, caret, updateCaret, changeText, restoreDraft };
}
