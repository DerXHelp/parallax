import {
  ChevronDownIcon,
  ChevronUpIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  PencilIcon,
  StrikethroughIcon,
  Trash2Icon,
} from 'lucide-react';
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { LIMITS } from '@shared/common';
import type { PlanAnnotation, PlanAnnotationKind } from '@shared/model';
import { useT } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { newAnnotationId } from '@web/lib/ids';
import { splitPlanBlocks, type PlanBlock } from '@web/lib/plan-blocks';
import { mapSpans } from '@web/lib/plan-compare';
import { sortAnnotations } from '@web/lib/plan-feedback';
import { enclosingHeadings, hiddenBlocks, isFoldable, type PlanHeading } from '@web/lib/plan-outline';
import { findQuote, quoteAt, rangeOfSpan, spanOfRange, type TextQuote } from '@web/lib/text-anchor';
import { isEditable } from '@web/shell/shortcuts';
import { useSidePanelWide } from '@web/shell/side-panel/state';
import { useFeatureSlots } from '@web/shell/slots';
import { Button } from '@web/ui/button';
import { Kbd } from '@web/ui/kbd';
import { Textarea } from '@web/ui/textarea';
import { setHighlights, supportsHighlights, type HighlightRanges } from '../lib/highlights';
import { usePlanChanges, type PlanReveal } from '../lib/plan-changes';
import { usePlanNavigation } from '../lib/plan-navigation';
import { useHighlightChanges } from '../state/bar-store';
import { ChangeMark, HighlightChangesToggle, RemovedPassages, RemovedWords } from './plan-changes';
import { PlanCheckpointsBlock } from './plan-checkpoints';
import { FoldedSection, PlanOutlineNav, SectionFoldButton } from './plan-outline';

/**
 * WP-93 (ADR-234): a plan version with annotations. The plan is rendered block by block
 * (`splitPlanBlocks`, list items on their own); selecting text in a block offers "Comment" (key C)
 * and "Strike", the + at a block's left edge comments on the whole block. Annotations stand right
 * below their block and are marked in the text (Custom Highlight API, lib/highlights.ts). A bar on
 * top counts them, jumps between them and carries `actions` (the plan tab's "Keep planning").
 * `onChange` null = read-only (an answered version: what was sent). WP-130 §2 (ADR-274): with the
 * previous version, bars mark changed/new/moved blocks, removed passages stand folded where they
 * were, and "Highlight changes" marks new words (Custom Highlight API `plan-inserted`), lists
 * removed ones and dims unchanged blocks; `reveal` scrolls to a place and marks it briefly.
 * WP-130 §3 (ADR-275): with `navigation` (the plan tab) the checkpoints stand above the plan (a click
 * shows the place, an open question takes an answer = a comment on its block), an outline of the
 * headings jumps (a row below the bar; with the panel "Wide" a narrow column on the left), and a
 * section folds at its heading (this view only; jumps unfold what they need).
 */

interface Draft extends TextQuote {
  /** The annotation being edited; null = a new one. */
  id: string | null;
  kind: PlanAnnotationKind;
  block: number;
  text: string;
}

interface Selected extends TextQuote {
  block: number;
  /** Position of the selection toolbar inside the annotator (px). */
  top: number;
  left: number;
}

const TOOLBAR_WIDTH = 240;
/** How long a revealed place stays marked (ms). */
const REVEAL_MS = 1_600;

/** A request to scroll to a place of the plan (from the tab's `reveal` or from inside). */
interface ScrollRequest {
  selector: string;
  /** New for every request (the same place twice scrolls twice). */
  token: number;
  position: ScrollLogicalPosition;
  /** Focus the place and mark it briefly. */
  mark: boolean;
}

const NOTHING_FOLDED: ReadonlySet<number> = new Set();

/** The editor holds text the user would lose: a new comment with text, or a changed comment. */
function isDirty(draft: Draft, annotations: readonly PlanAnnotation[]): boolean {
  const text = draft.text.trim();
  if (draft.id === null) return text !== '';
  const saved = annotations.find((annotation) => annotation.id === draft.id)?.comment.trim() ?? '';
  return text !== saved;
}

function blockRoot(container: HTMLElement, block: number): HTMLElement | null {
  return container.querySelector<HTMLElement>(`[data-plan-text="${String(block)}"]`);
}

function rangeOf(container: HTMLElement, anchor: TextQuote & { block: number }): Range | null {
  if (anchor.quote === '') return null;
  const root = blockRoot(container, anchor.block);
  if (root === null) return null;
  const span = findQuote(root.textContent, anchor);
  return span === null ? null : rangeOfSpan(root, span);
}

/** The current selection as a quote in one block of `container` (clipped to the block it starts in). */
function readSelection(container: HTMLElement): Selected | null {
  const selection = window.getSelection();
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  const start = range.startContainer;
  const element = start instanceof Element ? start : start.parentElement;
  const root = element?.closest<HTMLElement>('[data-plan-text]') ?? null;
  if (root === null || !container.contains(root)) return null;
  const block = Number(root.dataset.planText);
  const span = spanOfRange(root, range);
  if (!Number.isInteger(block) || span === null) return null;
  const text = root.textContent;
  let { start: from, end: to } = span;
  while (from < to && /\s/.test(text[from] ?? '')) from += 1;
  while (to > from && /\s/.test(text[to - 1] ?? '')) to -= 1;
  if (to <= from) return null;
  to = Math.min(to, from + LIMITS.planAnnotationQuoteChars);
  const rect = range.getBoundingClientRect();
  const box = container.getBoundingClientRect();
  const left = Math.max(0, Math.min(rect.left - box.left, box.width - TOOLBAR_WIDTH));
  return { block, ...quoteAt(text, { start: from, end: to }), top: rect.bottom - box.top + 6, left };
}

function blockSpacing(blocks: readonly PlanBlock[], index: number): string {
  if (index === 0) return '';
  const block = blocks[index];
  if (block?.kind === 'heading') return 'mt-4';
  if (block?.kind === 'item' && blocks[index - 1]?.kind === 'item') return 'mt-0.5';
  return 'mt-2';
}

function AnnotationEditor({
  draft,
  onText,
  onSave,
  onCancel,
}: {
  draft: Draft;
  onText: (text: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const canSave = draft.kind === 'strike' || draft.text.trim() !== '';
  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    } else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (canSave) onSave();
    }
  };
  return (
    <div data-slot="plan-annotation-editor" className="bg-muted/40 mt-1.5 grid gap-1.5 rounded-md border p-2">
      {draft.quote === '' ? null : (
        <p className="text-muted-foreground line-clamp-2 border-l-2 pl-2 text-xs italic">{draft.quote}</p>
      )}
      <Textarea
        autoFocus
        value={draft.text}
        maxLength={LIMITS.planAnnotationChars}
        aria-label={t('decisions.annotations.editorLabel')}
        placeholder={
          draft.kind === 'strike'
            ? t('decisions.annotations.reasonPlaceholder')
            : t('decisions.annotations.placeholder')
        }
        className="max-h-48 min-h-10 bg-background"
        onChange={(event) => {
          onText(event.target.value);
        }}
        onKeyDown={onKeyDown}
      />
      <div className="flex justify-end gap-1.5">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          {t('decisions.annotations.cancel')}
        </Button>
        <Button size="sm" data-action="save-annotation" disabled={!canSave} onClick={onSave}>
          {t('decisions.annotations.save')}
        </Button>
      </div>
    </div>
  );
}

function AnnotationNote({
  annotation,
  active,
  editable,
  onActivate,
  onEdit,
  onRemove,
}: {
  annotation: PlanAnnotation;
  active: boolean;
  editable: boolean;
  onActivate: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const t = useT();
  const strike = annotation.kind === 'strike';
  const comment = annotation.comment.trim();
  return (
    <div
      data-slot="plan-annotation"
      data-annotation-id={annotation.id}
      data-kind={annotation.kind}
      data-active={active ? 'true' : undefined}
      className={cn(
        'group/note mt-1.5 flex gap-2 rounded-md border px-2 py-1.5 text-xs transition-colors',
        strike ? 'border-destructive/30 bg-destructive/5' : 'border-warning/40 bg-warning/10',
        active && 'ring-ring ring-2',
      )}
      onClick={onActivate}
    >
      {strike ? (
        <StrikethroughIcon aria-hidden className="text-destructive mt-0.5 size-3.5 shrink-0" />
      ) : (
        <MessageSquareIcon aria-hidden className="text-warning mt-0.5 size-3.5 shrink-0" />
      )}
      <div className="grid min-w-0 flex-1 gap-0.5">
        <p className="text-muted-foreground line-clamp-1 italic">
          {annotation.quote === '' ? t('decisions.annotations.wholeBlock') : annotation.quote}
        </p>
        {strike ? <p className="font-medium">{t('decisions.annotations.struck')}</p> : null}
        {comment === '' ? null : <p className="break-words whitespace-pre-wrap">{comment}</p>}
      </div>
      {editable ? (
        <div className="flex shrink-0 items-start gap-0.5 opacity-60 group-hover/note:opacity-100 focus-within:opacity-100">
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            aria-label={t('decisions.annotations.edit')}
            title={t('decisions.annotations.edit')}
            onClick={(event) => {
              event.stopPropagation();
              onEdit();
            }}
          >
            <PencilIcon aria-hidden className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            data-action="remove-annotation"
            aria-label={t('decisions.annotations.remove')}
            title={t('decisions.annotations.remove')}
            onClick={(event) => {
              event.stopPropagation();
              onRemove();
            }}
          >
            <Trash2Icon aria-hidden className="size-3.5" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export interface PlanAnnotatorProps {
  sessionKey: string;
  text: string;
  annotations: readonly PlanAnnotation[];
  /** null = read-only. */
  onChange: ((next: readonly PlanAnnotation[]) => void) | null;
  /** Right side of the bar (the plan tab's "Keep planning"). */
  actions?: ReactNode;
  /** Shown in the bar when there are no annotations (editable: how to make one). */
  emptyHint?: ReactNode;
  /** The bar sticks to the top of the scrolling panel. */
  stickyBar?: boolean;
  /** WP-130 §2: the previous version (bars, removed passages, "Highlight changes"); null = none. */
  previous?: { version: number; text: string } | null;
  /** WP-130 §2: between the bar and the plan (the previous version's annotations with their status). */
  header?: ReactNode;
  /** WP-130 §2: scroll to a place of the plan and mark it briefly. */
  reveal?: PlanReveal | null;
  /** WP-130 §3: the plan tab – checkpoints above the plan, an outline, sections fold at their heading. */
  navigation?: boolean;
}

export function PlanAnnotator({
  sessionKey,
  text,
  annotations,
  onChange,
  actions,
  emptyHint,
  stickyBar = false,
  previous = null,
  header,
  reveal = null,
  navigation = false,
}: PlanAnnotatorProps) {
  const t = useT();
  const { Markdown } = useFeatureSlots();
  const owner = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  // WP-130 §2: the comparison is cached per pair of texts; its new blocks are this text's blocks.
  const changes = usePlanChanges(previous?.text ?? null, text);
  const highlightChanges = useHighlightChanges() && changes !== null;
  const blocks = useMemo(() => changes?.newBlocks ?? splitPlanBlocks(text), [changes, text]);
  const sorted = useMemo(() => sortAnnotations(text, annotations, blocks), [annotations, blocks, text]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const editable = onChange !== null;
  const full = annotations.length >= LIMITS.planAnnotations;
  // WP-130 §3: checkpoints and outline (cached per text; same blocks as `splitPlanBlocks`).
  const planNavigation = usePlanNavigation(navigation ? text : null);
  const outline = planNavigation?.outline ?? null;
  const checkpoints = planNavigation?.checkpoints ?? null;
  const wide = useSidePanelWide(sessionKey);
  const [folded, setFolded] = useState<ReadonlySet<number>>(NOTHING_FOLDED);
  const hidden = useMemo(
    () => (outline === null ? null : hiddenBlocks(outline, folded, blocks.length)),
    [blocks.length, folded, outline],
  );
  const headingAt = useMemo(
    () => new Map<number, PlanHeading>(outline?.headings.map((heading) => [heading.block, heading]) ?? []),
    [outline],
  );
  const [scroll, setScroll] = useState<ScrollRequest | null>(null);

  const requestScroll = (selector: string, position: ScrollLogicalPosition, mark: boolean) => {
    setScroll((current) => ({ selector, position, mark, token: (current?.token ?? 0) + 1 }));
  };
  /** Unfolds the sections around `block` (a jump there must find it). */
  const unfoldTo = (block: number) => {
    if (outline === null) return;
    const around = new Set(enclosingHeadings(outline, block).map((heading) => heading.block));
    setFolded((current) =>
      [...current].some((heading) => around.has(heading))
        ? new Set([...current].filter((heading) => !around.has(heading)))
        : current,
    );
  };
  const showBlock = (block: number, position: ScrollLogicalPosition) => {
    unfoldTo(block);
    requestScroll(`[data-plan-block="${String(block)}"]`, position, true);
  };

  // WP-130 §2: "Show in vN" of the plan tab – unfolds the place (while rendering, so the scroll below
  // finds it) and scrolls there once per request.
  const [seenReveal, setSeenReveal] = useState<number | null>(null);
  if (reveal !== null && reveal.token !== seenReveal) {
    setSeenReveal(reveal.token);
    unfoldTo(Math.min(reveal.block, blocks.length - 1));
    requestScroll(
      reveal.removed
        ? `[data-plan-removed="${String(reveal.block)}"]`
        : `[data-plan-block="${String(reveal.block)}"]`,
      'center',
      true,
    );
  }

  // Marks in the text: every annotation, the active one and the passage of an open draft.
  const draftBlock = draft?.block ?? null;
  const draftQuote = draft?.quote ?? '';
  const draftPrefix = draft?.prefix ?? '';
  const draftSuffix = draft?.suffix ?? '';
  useEffect(() => {
    const container = containerRef.current;
    if (container === null || !supportsHighlights()) return undefined;
    const anchor =
      draftBlock === null
        ? null
        : { block: draftBlock, quote: draftQuote, prefix: draftPrefix, suffix: draftSuffix };
    let frame = 0;
    const draw = () => {
      frame = 0;
      const ranges: { [K in keyof HighlightRanges]: Range[] } = {
        'plan-annotation': [],
        'plan-strike': [],
        'plan-annotation-active': [],
        'plan-inserted': [],
      };
      for (const annotation of annotations) {
        const range = rangeOf(container, annotation);
        if (range === null) continue;
        ranges[annotation.kind === 'strike' ? 'plan-strike' : 'plan-annotation'].push(range);
        if (annotation.id === active) ranges['plan-annotation-active'].push(range);
      }
      const pending = anchor === null ? null : rangeOf(container, anchor);
      if (pending !== null) ranges['plan-annotation-active'].push(pending);
      // WP-130 §2: the new words of changed blocks, found again in the rendered text.
      if (highlightChanges) {
        for (const [index, words] of changes.words) {
          if (words.inserted.length === 0) continue;
          const root = blockRoot(container, index);
          if (root === null) continue;
          for (const span of mapSpans(words.plain, words.inserted, root.textContent)) {
            const range = rangeOfSpan(root, span);
            if (range !== null) ranges['plan-inserted'].push(range);
          }
        }
      }
      setHighlights(owner, ranges);
    };
    draw();
    // The Markdown of a block renders lazily: draw again when the text arrives.
    const observer = new MutationObserver(() => {
      if (frame === 0) frame = requestAnimationFrame(draw);
    });
    observer.observe(container, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      if (frame !== 0) cancelAnimationFrame(frame);
      setHighlights(owner, null);
    };
  }, [
    active,
    annotations,
    changes,
    draftBlock,
    draftPrefix,
    draftQuote,
    draftSuffix,
    highlightChanges,
    owner,
  ]);

  // Scroll to a requested place; "Show in vN", a checkpoint or an outline entry also focus it and mark
  // it briefly (a DOM mark React does not own).
  useEffect(() => {
    const container = containerRef.current;
    if (scroll === null || container === null) return undefined;
    const target = container.querySelector<HTMLElement>(scroll.selector);
    if (target === null) return undefined;
    target.scrollIntoView({ block: scroll.position, behavior: 'smooth' });
    if (!scroll.mark) return undefined;
    target.focus({ preventScroll: true });
    target.dataset.revealed = 'true';
    const timer = setTimeout(() => {
      delete target.dataset.revealed;
    }, REVEAL_MS);
    return () => {
      clearTimeout(timer);
      delete target.dataset.revealed;
    };
  }, [scroll]);

  // The selection toolbar follows the user's selection inside the plan.
  useEffect(() => {
    const container = containerRef.current;
    if (!editable || container === null) return undefined;
    const update = () => {
      setSelected(readSelection(container));
    };
    const onPointerUp = () => {
      requestAnimationFrame(update);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.shiftKey || event.key.startsWith('Arrow')) update();
    };
    // A selection that collapsed or moved elsewhere (the transcript, the composer) hides the toolbar.
    // Its start counts, like `readSelection` (a triple click on the last block ends past the plan).
    const onSelectionChange = () => {
      const selection = window.getSelection();
      const range = selection === null || selection.rangeCount === 0 ? null : selection.getRangeAt(0);
      if (range === null || range.collapsed || !container.contains(range.startContainer)) setSelected(null);
    };
    container.addEventListener('pointerup', onPointerUp);
    container.addEventListener('keyup', onKeyUp);
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      container.removeEventListener('pointerup', onPointerUp);
      container.removeEventListener('keyup', onKeyUp);
      document.removeEventListener('selectionchange', onSelectionChange);
    };
  }, [editable]);

  // An open editor with unsaved text is never replaced: the focus goes back to it instead.
  const openDraft = useCallback(
    (next: Draft): boolean => {
      if (draft !== null && isDirty(draft, annotations)) {
        containerRef.current
          ?.querySelector<HTMLTextAreaElement>('[data-slot="plan-annotation-editor"] textarea')
          ?.focus();
        return false;
      }
      setDraft(next);
      return true;
    },
    [annotations, draft],
  );

  const create = useCallback(
    (kind: PlanAnnotationKind, anchor: TextQuote & { block: number }) => {
      if (onChange === null || full) return;
      if (kind === 'comment' && !openDraft({ id: null, kind, ...anchor, text: '' })) return;
      window.getSelection()?.removeAllRanges();
      setSelected(null);
      if (kind === 'strike') {
        const annotation: PlanAnnotation = {
          id: newAnnotationId(),
          kind,
          block: anchor.block,
          quote: anchor.quote,
          prefix: anchor.prefix,
          suffix: anchor.suffix,
          comment: '',
          createdAt: new Date().toISOString(),
        };
        onChange([...annotations, annotation]);
        setActive(annotation.id);
      }
    },
    [annotations, full, onChange, openDraft],
  );

  // Key C comments on the selection (not while typing; Ctrl+C stays "copy").
  useEffect(() => {
    if (selected === null) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      if (event.key.toLowerCase() !== 'c') return;
      if (isEditable(event.target instanceof Element ? event.target : null)) return;
      event.preventDefault();
      create('comment', selected);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [create, selected]);

  const saveDraft = () => {
    if (draft === null || onChange === null) return;
    const comment = draft.text.trim();
    if (draft.kind === 'comment' && comment === '') return;
    if (draft.id === null) {
      const annotation: PlanAnnotation = {
        id: newAnnotationId(),
        kind: draft.kind,
        block: draft.block,
        quote: draft.quote,
        prefix: draft.prefix,
        suffix: draft.suffix,
        comment,
        createdAt: new Date().toISOString(),
      };
      onChange([...annotations, annotation]);
      setActive(annotation.id);
    } else {
      const id = draft.id;
      onChange(
        annotations.map((annotation) => (annotation.id === id ? { ...annotation, comment } : annotation)),
      );
    }
    setDraft(null);
  };

  const remove = (id: string) => {
    if (onChange === null) return;
    onChange(annotations.filter((annotation) => annotation.id !== id));
    if (active === id) setActive(null);
    if (draft?.id === id) setDraft(null);
  };

  const jump = (step: 1 | -1) => {
    if (sorted.length === 0) return;
    const index = sorted.findIndex((annotation) => annotation.id === active);
    const next =
      index < 0 ? (step === 1 ? 0 : sorted.length - 1) : (index + step + sorted.length) % sorted.length;
    const target = sorted[next];
    if (target === undefined) return;
    setActive(target.id);
    unfoldTo(target.block);
    requestScroll(`[data-annotation-id="${target.id}"]`, 'center', false);
  };

  // WP-130 §3: an answer to an open question is a comment on the question's whole block.
  const answer = (block: number, value: string) => {
    if (onChange === null || full) return;
    const annotation: PlanAnnotation = {
      id: newAnnotationId(),
      kind: 'comment',
      block,
      quote: '',
      prefix: '',
      suffix: '',
      comment: t('decisions.checkpoints.answerComment', { answer: value }),
      createdAt: new Date().toISOString(),
    };
    onChange([...annotations, annotation]);
    setActive(annotation.id);
  };

  /** Folds or unfolds the section of `heading`; an editor with unsaved text in it keeps it open. */
  const toggleFold = (heading: PlanHeading) => {
    const folding = !folded.has(heading.block);
    if (folding && draft !== null && draft.block > heading.block && draft.block < heading.end) {
      if (isDirty(draft, annotations)) {
        containerRef.current
          ?.querySelector<HTMLTextAreaElement>('[data-slot="plan-annotation-editor"] textarea')
          ?.focus();
        return;
      }
      setDraft(null);
    }
    if (folding) setSelected(null);
    setFolded((current) => {
      const next = new Set(current);
      if (folding) next.add(heading.block);
      else next.delete(heading.block);
      return next;
    });
  };

  const byBlock = new Map<number, PlanAnnotation[]>();
  for (const annotation of sorted) {
    const list = byBlock.get(annotation.block) ?? [];
    list.push(annotation);
    byBlock.set(annotation.block, list);
  }
  // Annotations whose block no longer exists (never expected: a version's text is fixed).
  const orphans = sorted.filter((annotation) => annotation.block >= blocks.length);
  const count = annotations.length;
  const showBar = count > 0 || emptyHint !== undefined || actions !== undefined || changes !== null;
  // WP-130 §3: the outline (a row below the bar; "Wide": a column on the left when there is room).
  const hasOutline = outline !== null && outline.entries.length > 0;
  const sidebar = hasOutline && wide;
  const jumpToHeading = (block: number) => {
    showBlock(block, 'start');
  };
  const removedAt = (before: number) => {
    const removed = changes?.comparison.removedBefore.get(before);
    if (changes === null || previous === null || removed === undefined) return null;
    // Removed passages belong to the section they stood in.
    if (hidden?.[Math.min(before, blocks.length - 1)] === true) return null;
    const removedBlocks = removed.flatMap((index) => {
      const block = changes.oldBlocks[index];
      return block === undefined ? [] : [block];
    });
    return (
      <RemovedPassages
        sessionKey={sessionKey}
        blocks={removedBlocks}
        before={before}
        version={previous.version}
      />
    );
  };

  const main = (
    <div className="min-w-0">
      {showBar || hasOutline ? (
        <div
          data-slot="plan-annotator-top"
          className={cn(
            'mb-3 grid gap-1.5 border-b pb-2',
            stickyBar && 'bg-background/95 sticky top-0 z-10 -mx-4 -mt-3 px-4 pt-2 backdrop-blur',
          )}
        >
          {showBar ? (
            <div
              data-slot="plan-annotation-bar"
              className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1"
            >
              {count > 0 ? (
                <>
                  <span className="text-xs font-medium" data-slot="plan-annotation-count">
                    {t('decisions.annotations.count', { count })}
                  </span>
                  <span className="inline-flex">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-6"
                      aria-label={t('decisions.annotations.previous')}
                      title={t('decisions.annotations.previous')}
                      onClick={() => {
                        jump(-1);
                      }}
                    >
                      <ChevronUpIcon aria-hidden />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-6"
                      aria-label={t('decisions.annotations.next')}
                      title={t('decisions.annotations.next')}
                      onClick={() => {
                        jump(1);
                      }}
                    >
                      <ChevronDownIcon aria-hidden />
                    </Button>
                  </span>
                </>
              ) : (
                // Wraps the buttons to the next line rather than squeezing into a narrow column.
                <span className="text-muted-foreground min-w-48 flex-1 text-xs">{emptyHint}</span>
              )}
              {count > 0 || emptyHint === undefined ? <span className="flex-1" /> : null}
              {changes === null ? null : <HighlightChangesToggle />}
              {actions}
            </div>
          ) : null}
          {outline !== null && hasOutline ? (
            <PlanOutlineNav
              outline={outline}
              folded={folded}
              variant="row"
              className={sidebar ? '@2xl/plan:hidden' : undefined}
              onJump={jumpToHeading}
            />
          ) : null}
        </div>
      ) : null}
      {checkpoints === null || checkpoints.entries.length === 0 ? null : (
        <PlanCheckpointsBlock
          checkpoints={checkpoints}
          annotations={annotations}
          full={full}
          onJump={(block) => {
            showBlock(block, 'center');
          }}
          onAnswer={editable ? answer : null}
        />
      )}
      {header}
      <div
        ref={containerRef}
        className="relative"
        data-highlight-changes={highlightChanges ? 'true' : undefined}
      >
        {blocks.map((block, index) => {
          if (hidden?.[index] === true) return null;
          const notes = byBlock.get(index) ?? [];
          const heading = headingAt.get(index);
          const foldable = outline !== null && heading !== undefined && isFoldable(outline, heading);
          const isFolded = foldable && folded.has(index);
          const struck = notes.some((note) => note.kind === 'strike' && note.quote === '');
          const marked = notes.some((note) => note.quote === '');
          const change = changes?.comparison.changes[index] ?? 'same';
          const removedWords = highlightChanges ? changes.words.get(index)?.removed : undefined;
          return (
            <Fragment key={index}>
              {removedAt(index)}
              <div
                data-plan-block={index}
                data-change={change === 'same' ? undefined : change}
                data-folded={isFolded ? 'true' : undefined}
                // A target of "Show in vN" (WP-130 §2), a checkpoint or the outline (§3) takes the focus.
                tabIndex={changes === null && !navigation ? undefined : -1}
                className={cn(
                  'group/block data-[revealed=true]:ring-ring relative pl-6 outline-none data-[revealed=true]:rounded-sm data-[revealed=true]:ring-2',
                  blockSpacing(blocks, index),
                  // Below the sticky bar when the outline jumps to a heading.
                  heading !== undefined && navigation && 'scroll-mt-24',
                )}
              >
                {foldable ? (
                  <SectionFoldButton
                    title={heading.text}
                    folded={isFolded}
                    onToggle={() => {
                      toggleFold(heading);
                    }}
                  />
                ) : null}
                {change === 'same' || previous === null ? null : (
                  <ChangeMark
                    change={change}
                    version={previous.version}
                    labelled={changes?.comparison.changes[index - 1] !== change}
                  />
                )}
                {editable ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground absolute top-0 left-0 size-5 opacity-0 group-hover/block:opacity-100 focus-visible:opacity-100"
                    data-action="annotate-block"
                    aria-label={t('decisions.annotations.addBlock')}
                    title={
                      full
                        ? t('decisions.annotations.full', { max: LIMITS.planAnnotations })
                        : t('decisions.annotations.addBlock')
                    }
                    disabled={full}
                    onClick={() => {
                      create('comment', { block: index, quote: '', prefix: '', suffix: '' });
                    }}
                  >
                    <MessageSquarePlusIcon aria-hidden className="size-3.5" />
                  </Button>
                ) : null}
                <div
                  data-plan-text={index}
                  className={cn(
                    marked && '-ml-2 border-l-2 pl-1.5',
                    marked && (struck ? 'border-destructive/60' : 'border-warning/70'),
                    struck && 'text-muted-foreground decoration-destructive line-through',
                    highlightChanges && change === 'same' && 'opacity-50',
                  )}
                >
                  <Markdown text={block.text} sessionKey={sessionKey} />
                </div>
                {removedWords === undefined ? null : <RemovedWords removed={removedWords} />}
                {notes.map((annotation) =>
                  draft?.id === annotation.id ? (
                    <AnnotationEditor
                      key={annotation.id}
                      draft={draft}
                      onText={(value) => {
                        setDraft({ ...draft, text: value });
                      }}
                      onSave={saveDraft}
                      onCancel={() => {
                        setDraft(null);
                      }}
                    />
                  ) : (
                    <AnnotationNote
                      key={annotation.id}
                      annotation={annotation}
                      active={annotation.id === active}
                      editable={editable}
                      onActivate={() => {
                        setActive(annotation.id);
                      }}
                      onEdit={() => {
                        openDraft({ ...annotation, text: annotation.comment });
                      }}
                      onRemove={() => {
                        remove(annotation.id);
                      }}
                    />
                  ),
                )}
                {draft !== null && draft.id === null && draft.block === index ? (
                  <AnnotationEditor
                    draft={draft}
                    onText={(value) => {
                      setDraft({ ...draft, text: value });
                    }}
                    onSave={saveDraft}
                    onCancel={() => {
                      setDraft(null);
                    }}
                  />
                ) : null}
                {isFolded ? (
                  <FoldedSection
                    title={heading.text}
                    hidden={heading.end - index - 1}
                    annotations={
                      sorted.filter((note) => note.block > index && note.block < heading.end).length
                    }
                    onUnfold={() => {
                      toggleFold(heading);
                    }}
                  />
                ) : null}
              </div>
            </Fragment>
          );
        })}
        {removedAt(blocks.length)}
        {orphans.map((annotation) => (
          <AnnotationNote
            key={annotation.id}
            annotation={annotation}
            active={annotation.id === active}
            editable={editable}
            onActivate={() => {
              setActive(annotation.id);
            }}
            onEdit={() => {
              openDraft({ ...annotation, text: annotation.comment });
            }}
            onRemove={() => {
              remove(annotation.id);
            }}
          />
        ))}
        {editable && selected !== null && draft === null ? (
          <div
            role="toolbar"
            aria-label={t('decisions.annotations.comment')}
            data-slot="plan-selection-toolbar"
            className="bg-popover text-popover-foreground absolute z-20 flex items-center gap-0.5 rounded-md border p-0.5 shadow-md"
            style={{ top: selected.top, left: selected.left }}
            onPointerDown={(event) => {
              // Keep the selection while clicking a button.
              event.preventDefault();
            }}
          >
            <Button
              variant="ghost"
              size="sm"
              data-action="comment-selection"
              disabled={full}
              title={full ? t('decisions.annotations.full', { max: LIMITS.planAnnotations }) : undefined}
              onClick={() => {
                create('comment', selected);
              }}
            >
              <MessageSquarePlusIcon aria-hidden />
              {t('decisions.annotations.comment')}
              <Kbd>{t('decisions.annotations.commentKey')}</Kbd>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              data-action="strike-selection"
              disabled={full}
              onClick={() => {
                create('strike', selected);
              }}
            >
              <StrikethroughIcon aria-hidden />
              {t('decisions.annotations.strike')}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );

  return (
    <div
      data-slot="plan-annotator"
      data-annotations={count}
      className={cn('relative', sidebar && '@container/plan')}
    >
      {outline !== null && sidebar ? (
        <div className="grid gap-x-4 @2xl/plan:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
          <PlanOutlineNav
            outline={outline}
            folded={folded}
            variant="sidebar"
            className="sticky top-0 hidden max-h-[calc(100vh-8rem)] self-start overflow-y-auto pb-2 @2xl/plan:block"
            onJump={jumpToHeading}
          />
          {main}
        </div>
      ) : (
        main
      )}
    </div>
  );
}
