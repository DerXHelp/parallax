import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react';
import {
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { LIMITS, type DecisionId } from '@shared/common';
import type { PlanAnnotation, PlanAnnotationKind } from '@shared/model';
import { useT } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { newAnnotationId } from '@web/lib/ids';
import { splitPlanBlocks, type PlanBlock } from '@web/lib/plan-blocks';
import { mapSpans } from '@web/lib/plan-compare';
import { sortAnnotations, struckSectionEnd } from '@web/lib/plan-feedback';
import {
  enclosingHeadings,
  hiddenBlocks,
  isFoldable,
  planOutline,
  type PlanHeading,
} from '@web/lib/plan-outline';
import { findQuote, quoteAt, rangeOfSpan, spanOfRange, type TextQuote } from '@web/lib/text-anchor';
import { isEditable, useShortcut } from '@web/shell/shortcuts';
import { useSidePanelWide } from '@web/shell/side-panel/state';
import { useFeatureSlots } from '@web/shell/slots';
import { useSessionFeature } from '@web/state/hosts';
import { Button } from '@web/ui/button';
import {
  applyAnnotationDraft,
  canSaveDraft,
  isDraftDirty,
  type AnnotationDraft,
} from '../lib/annotation-draft';
import { setHighlights, supportsHighlights, type HighlightRanges } from '../lib/highlights';
import { usePlanChanges, type PlanReveal } from '../lib/plan-changes';
import type { PlanLabel } from '../lib/plan-labels';
import { usePlanNavigation } from '../lib/plan-navigation';
import type { FindingMark } from '../lib/plan-review';
import { PLAN_KEYS, PlanShortcutScope } from '../lib/plan-shortcuts';
import { PlanToolbarPlace, TOOL_LABEL } from '../lib/plan-toolbar';
import { useHighlightChanges } from '../state/bar-store';
import { useDecisionDraft } from '../state/decision-drafts';
import { BlockMenu, SelectionToolbar } from './annotation-menus';
import { AnnotationEditor, AnnotationNote } from './annotation-parts';
import { ChangeMark, HighlightChangesToggle, RemovedPassages, RemovedWords } from './plan-changes';
import { PlanCheckpointsBlock } from './plan-checkpoints';
import { FoldedSection, PlanOutlineNav, SectionFoldButton } from './plan-outline';
import { FindingMarker } from './plan-review';

/**
 * WP-93 (ADR-234): a plan version with annotations. The plan is rendered block by block
 * (`splitPlanBlocks`, list items on their own); selecting text in a block offers "Comment" (key C)
 * and "Strike", the + at a block's left edge annotates the whole block. Annotations stand right
 * below their block and are marked in the text (Custom Highlight API, lib/highlights.ts). A bar on
 * top counts them, jumps between them and carries `actions` (the plan tab's "Keep planning").
 * `onChange` null = read-only (an answered version: what was sent). WP-140 §2 (ADR-291): with the
 * previous version, bars mark changed/new/moved blocks, removed passages stand folded where they
 * were, and "Highlight changes" marks new words (Custom Highlight API `plan-inserted`), lists
 * removed ones and dims unchanged blocks; `reveal` scrolls to a place and marks it briefly.
 * WP-140 §3 (ADR-292): with `navigation` (the plan tab) the checkpoints stand above the plan (a click
 * shows the place, an open question takes an answer = a comment on its block), an outline of the
 * headings jumps (a row below the bar; with the panel "Wide" a narrow column on the left), and a
 * section folds at its heading (this view only; jumps unfold what they need).
 * WP-140 §4 (ADR-293): the selection also offers "Replace…" (marked `plan-replace`, "→ replacement"
 * in the note) and labels (a prefilled comment); the + opens a menu (comment, strike – a heading's
 * whole section –, label); in the plan tab J / K jump between the annotations.
 * WP-141 (ADR-294): with `review` the block of the plan review stands above the checkpoints, and the
 * open findings are marked in the text (Custom Highlight API `plan-finding`, dashed) with a marker at
 * their passage.
 */

interface Selected extends TextQuote {
  block: number;
  /** Position of the selection toolbar inside the annotator (px). */
  top: number;
  left: number;
}

type Anchor = TextQuote & { block: number };

const TOOLBAR_WIDTH = 380;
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
const NO_MARKS: readonly FindingMark[] = [];

/** WP-141: the plan review of a plan view (components/plan-review.tsx builds it). */
export interface PlanAnnotatorReview {
  /** The block above the checkpoints; `jump` shows a passage of the plan. */
  render: (jump: (block: number) => void) => ReactNode;
  /** Open findings with a place in this plan (marks in the text, a marker at their passage). */
  marks: readonly FindingMark[];
}

function blockRoot(container: HTMLElement, block: number): HTMLElement | null {
  return container.querySelector<HTMLElement>(`[data-plan-text="${String(block)}"]`);
}

function rangeOf(container: HTMLElement, anchor: Anchor): Range | null {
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

function anchorOf(anchor: Anchor): Anchor {
  return { block: anchor.block, quote: anchor.quote, prefix: anchor.prefix, suffix: anchor.suffix };
}

export interface PlanAnnotatorProps {
  sessionKey: string;
  /** WP-167: the open decision – its open editor survives the view (state/decision-drafts.ts); null = read-only. */
  decisionId?: DecisionId | null;
  text: string;
  annotations: readonly PlanAnnotation[];
  /** null = read-only. */
  onChange: ((next: readonly PlanAnnotation[]) => void) | null;
  /** Right side of the bar (the plan tab's "Keep planning"). */
  actions?: ReactNode;
  /** Shown in the bar when there are no annotations (editable: how to make one). */
  emptyHint?: string;
  /** The bar sticks to the top of the scrolling panel. */
  stickyBar?: boolean;
  /** WP-140 §2: the previous version (bars, removed passages, "Highlight changes"); null = none. */
  previous?: { version: number; text: string } | null;
  /** WP-140 §2: between the bar and the plan (the previous version's annotations with their status). */
  header?: ReactNode;
  /** WP-140 §2: scroll to a place of the plan and mark it briefly. */
  reveal?: PlanReveal | null;
  /** WP-140 §3: the plan tab – checkpoints above the plan, an outline, sections fold at their heading. */
  navigation?: boolean;
  /** WP-141: the plan review (block above the checkpoints, marks of the open findings); null = none. */
  review?: PlanAnnotatorReview | null;
}

export function PlanAnnotator({
  sessionKey,
  decisionId = null,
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
  review = null,
}: PlanAnnotatorProps) {
  const t = useT();
  const { Markdown } = useFeatureSlots();
  const owner = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  // WP-140 §2: the comparison is cached per pair of texts; its new blocks are this text's blocks.
  const changes = usePlanChanges(previous?.text ?? null, text);
  const highlightChanges = useHighlightChanges() && changes !== null;
  const blocks = useMemo(() => changes?.newBlocks ?? splitPlanBlocks(text), [changes, text]);
  const sorted = useMemo(() => sortAnnotations(text, annotations, blocks), [annotations, blocks, text]);
  const [draft, setDraft] = useDecisionDraft(sessionKey, decisionId, 'planComment');
  /** The user opened an editor in this view: it takes the focus (one that only shows again does not). */
  const focusNewEditor = useRef(false);
  const [selected, setSelected] = useState<Selected | null>(null);
  // WP-140 §4: the passage the label menu of the toolbar was opened for (kept while it is open).
  const [labelFor, setLabelFor] = useState<Selected | null>(null);
  const toolbarPlace = useContext(PlanToolbarPlace);
  const [active, setActive] = useState<string | null>(null);
  const editable = onChange !== null;
  const full = annotations.length >= LIMITS.planAnnotations;
  // WP-140 review: "Replace…" only for a host that knows the kind (an older one refuses it).
  const canReplace = useSessionFeature(sessionKey, 'planReplace');
  // WP-140 §3: checkpoints and outline (cached per text; same blocks as `splitPlanBlocks`).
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
  // WP-140 §4: the sections of the plan (a strike of a whole heading strikes its section) – the
  // plan's title not (WP-140 review: that would strike the whole plan; there it is just its line).
  const structure = useMemo(() => outline ?? planOutline(blocks), [blocks, outline]);
  const sectionHeadings = useMemo(
    () =>
      new Set(
        structure.headings
          .filter((heading) => isFoldable(structure, heading))
          .map((heading) => heading.block),
      ),
    [structure],
  );
  const struckSections = useMemo(
    () =>
      annotations.flatMap((annotation) => {
        const end = struckSectionEnd(blocks, annotation, structure);
        return end === null ? [] : [{ from: annotation.block, end }];
      }),
    [annotations, blocks, structure],
  );
  const [scroll, setScroll] = useState<ScrollRequest | null>(null);
  // WP-141: the open findings of the plan review per block (the marker at the passage).
  const marks = review?.marks ?? NO_MARKS;
  const marksByBlock = useMemo(() => {
    const byBlock = new Map<number, FindingMark[]>();
    for (const mark of marks) {
      const list = byBlock.get(mark.block) ?? [];
      list.push(mark);
      byBlock.set(mark.block, list);
    }
    return byBlock;
  }, [marks]);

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

  // WP-140 §2: "Show in vN" of the plan tab – unfolds the place (while rendering, so the scroll below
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
        'plan-replace': [],
        'plan-finding': [],
      };
      for (const annotation of annotations) {
        const range = rangeOf(container, annotation);
        if (range === null) continue;
        if (annotation.kind === 'strike') ranges['plan-strike'].push(range);
        else if (annotation.kind === 'replace') ranges['plan-replace'].push(range);
        else ranges['plan-annotation'].push(range);
        if (annotation.id === active) ranges['plan-annotation-active'].push(range);
      }
      const pending = anchor === null ? null : rangeOf(container, anchor);
      if (pending !== null) ranges['plan-annotation-active'].push(pending);
      // WP-141: the quotes of open findings of the plan review (a mark without quote: only the marker).
      for (const mark of marks) {
        const range = rangeOf(container, mark);
        if (range !== null) ranges['plan-finding'].push(range);
      }
      // WP-140 §2: the new words of changed blocks, found again in the rendered text.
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
    marks,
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

  /** The open editor's first field (an open editor with unsaved text takes the focus back). */
  const focusEditor = useCallback(() => {
    containerRef.current
      ?.querySelector<HTMLTextAreaElement>('[data-slot="plan-annotation-editor"] textarea')
      ?.focus();
  }, []);

  // An open editor with unsaved text is never replaced: the focus goes back to it instead.
  const openDraft = useCallback(
    (next: AnnotationDraft): boolean => {
      if (draft !== null && isDraftDirty(draft)) {
        focusEditor();
        return false;
      }
      focusNewEditor.current = true;
      setDraft(next);
      return true;
    },
    [draft, focusEditor, setDraft],
  );

  /**
   * A new annotation on `anchor`: a strike right away, a comment (`text` = a label's text) or a
   * replacement (WP-140 §4; it starts as the quote) in the editor.
   */
  const create = useCallback(
    (kind: PlanAnnotationKind, anchor: Anchor, text = '') => {
      if (onChange === null || full) return;
      const at = anchorOf(anchor);
      if (kind !== 'strike') {
        const replacement = kind === 'replace' ? at.quote : '';
        if (!openDraft({ id: null, kind, ...at, text, replacement, initial: { text, replacement } })) return;
      }
      window.getSelection()?.removeAllRanges();
      setSelected(null);
      setLabelFor(null);
      if (kind === 'strike') {
        const annotation: PlanAnnotation = {
          id: newAnnotationId(),
          kind,
          ...at,
          comment: '',
          replacement: '',
          createdAt: new Date().toISOString(),
        };
        onChange([...annotations, annotation]);
        setActive(annotation.id);
      }
    },
    [annotations, full, onChange, openDraft],
  );

  const label = (chosen: PlanLabel, anchor: Anchor) => {
    create('comment', anchor, t(`decisions.labels.${chosen}.comment`));
  };

  // Key C comments on the selection (not while typing; Ctrl+C stays "copy").
  useEffect(() => {
    if (selected === null) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      if (event.key.toLowerCase() !== PLAN_KEYS.comment.toLowerCase()) return;
      if (isEditable(event.target instanceof Element ? event.target : null)) return;
      event.preventDefault();
      create('comment', selected);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [create, selected]);

  /**
   * Closes the editor; when the focus went with it (the field is gone), it lands on the passage of the
   * plan tab (focusable there) – the plan's shortcuts keep working.
   */
  const closeDraft = (block: number) => {
    setDraft(null);
    requestAnimationFrame(() => {
      const current = document.activeElement;
      if (current !== null && current !== document.body && current.isConnected) return;
      containerRef.current
        ?.querySelector<HTMLElement>(`[data-plan-block="${String(block)}"][tabindex]`)
        ?.focus({ preventScroll: true });
    });
  };

  const saveDraft = () => {
    if (draft === null || onChange === null || !canSaveDraft(draft)) return;
    const saved = applyAnnotationDraft(annotations, draft);
    onChange(saved.annotations);
    if (draft.id === null) setActive(saved.id);
    closeDraft(draft.block);
  };

  const edit = (annotation: PlanAnnotation) => {
    openDraft({
      id: annotation.id,
      kind: annotation.kind,
      ...anchorOf(annotation),
      text: annotation.comment,
      replacement: annotation.replacement,
      initial: { text: annotation.comment, replacement: annotation.replacement },
    });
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

  // WP-140 §4: J / K in the plan tab (focus inside it, not in a text field; shell/shortcuts.ts).
  const shortcutScope = useContext(PlanShortcutScope);
  const withShortcuts = navigation && shortcutScope !== null;
  useShortcut(
    {
      id: 'decisions.plan.nextAnnotation',
      keys: PLAN_KEYS.next,
      description: 'decisions.shortcuts.nextAnnotation',
      scopeRef: shortcutScope ?? undefined,
      run: () => {
        if (sorted.length === 0) return false;
        jump(1);
        return true;
      },
    },
    withShortcuts,
  );
  useShortcut(
    {
      id: 'decisions.plan.previousAnnotation',
      keys: PLAN_KEYS.previous,
      description: 'decisions.shortcuts.previousAnnotation',
      scopeRef: shortcutScope ?? undefined,
      run: () => {
        if (sorted.length === 0) return false;
        jump(-1);
        return true;
      },
    },
    withShortcuts,
  );

  // WP-140 §3: an answer to an open question is a comment on the question's whole block.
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
      replacement: '',
      createdAt: new Date().toISOString(),
    };
    onChange([...annotations, annotation]);
    setActive(annotation.id);
  };

  /** Folds or unfolds the section of `heading`; an editor with unsaved text in it keeps it open. */
  const toggleFold = (heading: PlanHeading) => {
    const folding = !folded.has(heading.block);
    if (folding && draft !== null && draft.block > heading.block && draft.block < heading.end) {
      if (isDraftDirty(draft)) {
        focusEditor();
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
  // WP-140 §3: the outline (a row below the bar; "Wide": a column on the left when there is room).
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
  const note = (annotation: PlanAnnotation) => (
    <AnnotationNote
      key={annotation.id}
      annotation={annotation}
      section={struckSectionEnd(blocks, annotation, structure) !== null}
      active={annotation.id === active}
      editable={editable}
      onActivate={() => {
        setActive(annotation.id);
      }}
      onEdit={() => {
        edit(annotation);
      }}
      onRemove={() => {
        remove(annotation.id);
      }}
    />
  );
  const editor = (open: AnnotationDraft) => (
    <AnnotationEditor
      // A new draft is a new editor (it focuses its field when it opens).
      key={`${open.id ?? 'new'}|${open.kind}|${open.quote}|${open.initial.text}`}
      draft={open}
      focusRequestRef={focusNewEditor}
      onChange={setDraft}
      onSave={saveDraft}
      onCancel={() => {
        closeDraft(open.block);
      }}
    />
  );
  // The toolbar stays while its label menu is open (the click there may end the selection).
  const toolbarFor = selected ?? labelFor;

  const bar = showBar ? (
    <div
      data-slot="plan-annotation-bar"
      className={cn(
        'flex min-h-8 min-w-0 flex-1 items-center gap-x-2',
        toolbarPlace === undefined && 'flex-wrap gap-y-1',
      )}
    >
      {count > 0 ? (
        <>
          <span
            // In the plan tab the number stands on "Keep planning", too.
            className={cn('shrink-0 text-xs font-medium', toolbarPlace !== undefined && TOOL_LABEL)}
            data-slot="plan-annotation-count"
          >
            {t('decisions.annotations.count', { count })}
          </span>
          <span className={cn('inline-flex', toolbarPlace !== undefined && '@max-md/planhead:hidden')}>
            <Button
              variant="ghost"
              size="icon"
              className="size-6"
              aria-label={t('decisions.annotations.previous')}
              title={
                withShortcuts
                  ? t('decisions.annotations.withKey', {
                      label: t('decisions.annotations.previous'),
                      key: PLAN_KEYS.previous,
                    })
                  : t('decisions.annotations.previous')
              }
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
              title={
                withShortcuts
                  ? t('decisions.annotations.withKey', {
                      label: t('decisions.annotations.next'),
                      key: PLAN_KEYS.next,
                    })
                  : t('decisions.annotations.next')
              }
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
        <span
          className={cn(
            'text-muted-foreground flex-1 text-xs',
            toolbarPlace === undefined ? 'min-w-48' : 'min-w-0 truncate',
          )}
          title={toolbarPlace === undefined ? undefined : emptyHint}
        >
          {emptyHint}
        </span>
      )}
      {count > 0 || emptyHint === undefined ? <span className="flex-1" /> : null}
      {changes === null ? null : <HighlightChangesToggle />}
      {actions}
    </div>
  ) : null;
  // WP-167: in the plan tab the bar goes into the header's row of tools, only the outline stays here.
  const inlineBar = showBar && toolbarPlace === undefined;

  const main = (
    <div className="min-w-0">
      {toolbarPlace === null || toolbarPlace === undefined ? null : createPortal(bar, toolbarPlace)}
      {inlineBar || hasOutline ? (
        <div
          data-slot="plan-annotator-top"
          className={cn(
            'mb-3 grid gap-1.5 border-b pb-2',
            // -top-3: the scroll container's padding counts for `sticky`.
            stickyBar && 'bg-background/95 sticky -top-3 z-10 -mx-4 -mt-3 px-4 pt-2 backdrop-blur',
            // Wide tab: the outline is the column at the left.
            !inlineBar && sidebar && '@2xl/plan:hidden',
          )}
        >
          {toolbarPlace === undefined ? bar : null}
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
      {review?.render((block) => {
        showBlock(block, 'center');
      })}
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
          const struckWhole = notes.some((item) => item.kind === 'strike' && item.quote === '');
          // WP-140 §4: inside a struck section every passage reads struck.
          const struck =
            struckWhole || struckSections.some((section) => index > section.from && index < section.end);
          const marked = notes.some((item) => item.quote === '');
          const change = changes?.comparison.changes[index] ?? 'same';
          const removedWords = highlightChanges ? changes.words.get(index)?.removed : undefined;
          const at: Anchor = { block: index, quote: '', prefix: '', suffix: '' };
          const findings = marksByBlock.get(index);
          return (
            <Fragment key={index}>
              {removedAt(index)}
              <div
                data-plan-block={index}
                data-change={change === 'same' ? undefined : change}
                data-folded={isFolded ? 'true' : undefined}
                data-struck={struck ? 'true' : undefined}
                data-findings={findings === undefined ? undefined : findings.length}
                // A target of "Show in vN" (WP-140 §2), a checkpoint or the outline (§3) takes the focus.
                tabIndex={changes === null && !navigation ? undefined : -1}
                className={cn(
                  'group/block data-[revealed=true]:ring-ring relative pl-6 outline-none data-[revealed=true]:rounded-sm data-[revealed=true]:ring-2',
                  blockSpacing(blocks, index),
                  // Below the sticky bar when the outline jumps to a heading.
                  heading !== undefined && navigation && 'scroll-mt-24',
                  // WP-141: room for the marker of the plan review's findings.
                  findings !== undefined && 'pr-6',
                )}
              >
                {findings === undefined ? null : <FindingMarker marks={findings} />}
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
                  <BlockMenu
                    section={sectionHeadings.has(index)}
                    struck={struckWhole}
                    full={full}
                    onComment={() => {
                      create('comment', at);
                    }}
                    onStrike={() => {
                      create('strike', at);
                    }}
                    onLabel={(chosen) => {
                      label(chosen, at);
                    }}
                  />
                ) : null}
                <div
                  data-plan-text={index}
                  className={cn(
                    marked && '-ml-2 border-l-2 pl-1.5',
                    marked && (struckWhole ? 'border-destructive/60' : 'border-warning/70'),
                    struck && 'text-muted-foreground decoration-destructive line-through',
                    highlightChanges && change === 'same' && 'opacity-50',
                  )}
                >
                  <Markdown text={block.text} sessionKey={sessionKey} />
                </div>
                {removedWords === undefined ? null : <RemovedWords removed={removedWords} />}
                {notes.map((annotation) => (draft?.id === annotation.id ? editor(draft) : note(annotation)))}
                {draft !== null && draft.id === null && draft.block === index ? editor(draft) : null}
                {isFolded ? (
                  <FoldedSection
                    title={heading.text}
                    hidden={heading.end - index - 1}
                    annotations={
                      sorted.filter((item) => item.block > index && item.block < heading.end).length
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
        {orphans.map(note)}
        {editable && toolbarFor !== null && draft === null ? (
          <SelectionToolbar
            position={{ top: toolbarFor.top, left: toolbarFor.left }}
            full={full}
            onComment={() => {
              create('comment', toolbarFor);
            }}
            onStrike={() => {
              create('strike', toolbarFor);
            }}
            onReplace={
              canReplace
                ? () => {
                    create('replace', toolbarFor);
                  }
                : null
            }
            onLabel={(chosen) => {
              label(chosen, toolbarFor);
            }}
            onLabelMenu={(open) => {
              setLabelFor(open ? selected : null);
            }}
          />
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
