import { useMemo } from 'react';
import { LIMITS } from '@shared/common';
import { useT } from '@web/i18n';
import { showTextNotice } from '@web/state/notices';
import {
  activePastes,
  convertPaste,
  insertAt,
  isLargePaste,
  lineCount,
  nextPasteId,
  normalizePastedText,
  pasteRefusal,
  removePasteToken,
  type DraftPaste,
} from '../lib/pastes';
import { getDraftInput, getPastes } from '../state/drafts';
import type { FieldRef } from './types';

/** Between a draft and text appended from outside (`composerText`): a new paragraph. */
const PARAGRAPH = '\n\n';

/** Paste chips (ADR-146): large pasted texts as a token in the field plus a chip above it. */
export function usePasteChips({
  sessionKey,
  text,
  pastes,
  sideMode,
  setSideMode,
  inputRef,
  changeText,
}: {
  sessionKey: string;
  text: string;
  pastes: readonly DraftPaste[];
  sideMode: boolean;
  setSideMode: (on: boolean) => void;
  inputRef: FieldRef;
  changeText: (next: string, nextCaret?: number, nextPastes?: readonly DraftPaste[]) => void;
}) {
  const t = useT();
  const visiblePastes = useMemo(() => activePastes(text, pastes), [text, pastes]);

  /** True (with a notice that says why) when `pasted` cannot become one more chip. */
  const refused = (current: string, kept: readonly DraftPaste[], pasted: string): boolean => {
    const refusal = pasteRefusal(current, kept, pasted);
    if (refusal !== null) {
      showTextNotice(
        refusal === 'count' ? 'composer.pastes.asTextCount' : 'composer.pastes.asTextSize',
        refusal === 'count' ? { max: LIMITS.pastesMax } : undefined,
        { sessionKey, id: `composer.paste.${sessionKey}` },
      );
      return true;
    }
    return false;
  };

  /**
   * WP-114: a text from outside (the review package, ADR-254) as a paste chip – whatever its size; its
   * token goes at the end of the draft (a new paragraph). False = refused (the notice says why) or
   * empty: the caller puts it in as text.
   */
  const appendAsPaste = (raw: string): boolean => {
    const pasted = normalizePastedText(raw);
    if (pasted.trim() === '') return false;
    const current = getDraftInput(sessionKey);
    const kept = getPastes(sessionKey);
    if (refused(current, kept, pasted)) return false;
    // The package is a message to Claude, not a side question.
    if (sideMode) setSideMode(false);
    const id = nextPasteId(kept);
    const token = t('composer.pastes.token', { id: String(id), count: lineCount(pasted) });
    const next = current.trim() === '' ? token : `${current.trimEnd()}${PARAGRAPH}${token}`;
    changeText(next, next.length, [...activePastes(current, kept), { id, token, text: pasted }]);
    return true;
  };

  /** A large pasted text becomes a token + chip (ADR-146); false = paste it as text. */
  const pasteAsChip = (field: HTMLTextAreaElement, plain: string): boolean => {
    const pasted = normalizePastedText(plain);
    // WP-66: a side question takes no paste chips – the text goes in as it is.
    if (sideMode || !isLargePaste(pasted)) return false;
    const current = getDraftInput(sessionKey);
    const kept = getPastes(sessionKey);
    if (refused(current, kept, pasted)) return false;
    const id = nextPasteId(kept);
    const token = t('composer.pastes.token', { id: String(id), count: lineCount(pasted) });
    const next = insertAt(current, field.selectionStart, field.selectionEnd, token);
    // Pastes whose token was deleted earlier go now (they were only kept for undo).
    changeText(next.text, next.caret, [...activePastes(current, kept), { id, token, text: pasted }]);
    return true;
  };

  const removePaste = (paste: DraftPaste) => {
    const current = getDraftInput(sessionKey);
    const at = current.indexOf(paste.token);
    const next = removePasteToken(current, paste);
    changeText(
      next,
      at < 0 ? next.length : at,
      getPastes(sessionKey).filter((candidate) => candidate.id !== paste.id),
    );
    inputRef.current?.focus();
  };

  const convertToText = (paste: DraftPaste) => {
    const next = convertPaste(getDraftInput(sessionKey), paste);
    changeText(
      next.text,
      next.caret,
      getPastes(sessionKey).filter((candidate) => candidate.id !== paste.id),
    );
    inputRef.current?.focus();
  };

  return { visiblePastes, appendAsPaste, pasteAsChip, removePaste, convertToText };
}
