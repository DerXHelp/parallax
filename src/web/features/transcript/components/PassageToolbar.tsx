import { MessageSquareReplyIcon } from 'lucide-react';
import {
  useEffect,
  useEffectEvent,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { LIMITS } from '@shared/common';
import { useT } from '@web/i18n';
import { quoteAt, spanOfRange, type TextQuote } from '@web/lib/text-anchor';
import { isEditable } from '@web/shell/shortcuts';
import { Button } from '@web/ui/button';
import { Kbd } from '@web/ui/kbd';
import { addTextQuestionPassage, usePassagesFull } from '../state/text-questions';

/**
 * WP-159 (ADR-312, §3.4 "Beliebige Stelle beantworten"): text selected in Claude's answer since the
 * user's last message (an `assistant_text` row with `data-passage`) offers a small bar "Answer (C)";
 * the button or the key C adds the passage with its quote (`quoteAt`/`spanOfRange` over the rendered
 * text, like the plan annotations) to the card "Questions in text" at the composer
 * (`textQuestions.addPassage`) and focuses its answer field there. A selection is clipped to the item
 * it starts in. Mounted by the TranscriptView only while the feature is on.
 */

/** Approximate width of the bar (keeps it inside the transcript). */
const TOOLBAR_WIDTH = 180;
/** The key that answers the selection (no modifier; Ctrl+C stays "copy"). */
const PASSAGE_KEY = 'c';

interface SelectedPassage {
  itemId: string;
  quote: TextQuote;
  /** Position of the bar inside the transcript (px); null = the selection is out of view. */
  top: number | null;
  left: number;
}

/** The current selection as a passage of one item of `root` (clipped to the item it starts in). */
function readPassage(root: HTMLElement): SelectedPassage | null {
  const selection = window.getSelection();
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  const start = range.startContainer;
  const element = start instanceof Element ? start : start.parentElement;
  const row = element?.closest<HTMLElement>('[data-item-kind="assistant_text"][data-passage]') ?? null;
  const itemId = row?.dataset.itemId;
  const textRoot = row?.querySelector<HTMLElement>('[data-slot="markdown"]') ?? null;
  if (row === null || itemId === undefined || textRoot === null || !root.contains(row)) return null;
  const span = spanOfRange(textRoot, range);
  if (span === null) return null;
  const text = textRoot.textContent;
  let { start: from, end: to } = span;
  while (from < to && /\s/.test(text.charAt(from))) from += 1;
  while (to > from && /\s/.test(text.charAt(to - 1))) to -= 1;
  if (to <= from) return null;
  to = Math.min(to, from + LIMITS.textQuestionChars);
  const rect = range.getBoundingClientRect();
  const box = root.getBoundingClientRect();
  const visible = rect.bottom >= box.top && rect.top <= box.bottom;
  const left = Math.max(0, Math.min(rect.left - box.left, box.width - TOOLBAR_WIDTH));
  return {
    itemId,
    quote: quoteAt(text, { start: from, end: to }),
    top: visible ? rect.bottom - box.top + 6 : null,
    left,
  };
}

/** Keeps the text selection while the button is pressed. */
function keepSelection(event: ReactPointerEvent) {
  event.preventDefault();
}

export function PassageToolbar({
  sessionKey,
  rootRef,
}: {
  sessionKey: string;
  /** The transcript (list and cards); the bar is positioned inside it. */
  rootRef: RefObject<HTMLElement | null>;
}) {
  const t = useT();
  const full = usePassagesFull(sessionKey);
  const [selected, setSelected] = useState<SelectedPassage | null>(null);

  // The bar follows the user's selection inside the transcript (also while the list scrolls).
  useEffect(() => {
    const root = rootRef.current;
    if (root === null) return undefined;
    let frame = 0;
    const update = () => {
      frame = 0;
      setSelected(readPassage(root));
    };
    const later = () => {
      if (frame === 0) frame = requestAnimationFrame(update);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.shiftKey || event.key.startsWith('Arrow')) update();
    };
    // A selection that collapsed or moved elsewhere (the composer, the plan) hides the bar.
    const onSelectionChange = () => {
      const selection = window.getSelection();
      const range = selection === null || selection.rangeCount === 0 ? null : selection.getRangeAt(0);
      if (range === null || range.collapsed || !root.contains(range.startContainer)) setSelected(null);
    };
    root.addEventListener('pointerup', later);
    root.addEventListener('keyup', onKeyUp);
    root.addEventListener('scroll', later, true);
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      root.removeEventListener('pointerup', later);
      root.removeEventListener('keyup', onKeyUp);
      root.removeEventListener('scroll', later, true);
      document.removeEventListener('selectionchange', onSelectionChange);
    };
  }, [rootRef]);

  const answer = (passage: SelectedPassage) => {
    if (full) return;
    window.getSelection()?.removeAllRanges();
    setSelected(null);
    void addTextQuestionPassage(sessionKey, passage.itemId, passage.quote);
  };
  const answerByKey = useEffectEvent(answer);

  // Key C answers the selection (not while typing, never with a modifier or a held key).
  useEffect(() => {
    if (selected === null) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      if (event.key.toLowerCase() !== PASSAGE_KEY) return;
      if (isEditable(event.target instanceof Element ? event.target : null)) return;
      event.preventDefault();
      answerByKey(selected);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [selected]);

  const top = selected?.top ?? null;
  if (selected === null || top === null) return null;
  const passage = selected;
  return (
    <div
      role="toolbar"
      aria-label={t('transcript.textQuestions.toolbar')}
      data-slot="passage-toolbar"
      className="bg-popover text-popover-foreground border-text-questions-border absolute z-20 flex items-center rounded-md border border-dashed p-0.5 shadow-md"
      style={{ top, left: passage.left }}
      onPointerDown={keepSelection}
    >
      <Button
        variant="ghost"
        size="sm"
        data-action="answer-passage"
        disabled={full}
        title={
          full
            ? t('transcript.textQuestions.full', { max: LIMITS.textQuestionPassagesMax })
            : t('transcript.textQuestions.replyHint')
        }
        onClick={() => {
          answer(passage);
        }}
      >
        <MessageSquareReplyIcon aria-hidden className="text-text-questions" />
        {t('transcript.textQuestions.reply')}
        <Kbd>{t('transcript.textQuestions.replyKey')}</Kbd>
      </Button>
    </div>
  );
}
