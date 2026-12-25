import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CornerDownLeftIcon,
  EyeIcon,
  EyeOffIcon,
  InfoIcon,
  ListIcon,
  MoreHorizontalIcon,
  XIcon,
} from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { LIMITS, parseSessionKey } from '@shared/common';
import type { TranscriptItem } from '@shared/model';
import type { Command } from '@shared/protocol';
import type { SessionViewState } from '@shared/sync';
import { isUnansweredTextQuestion, type TextQuestion } from '@shared/text-questions';
import { useT } from '@web/i18n';
import { clipText } from '@web/lib/plain-text';
import { requestShell } from '@web/shell/requests';
import { useTextQuestionFocusHandler } from '@web/shell/text-question-focus';
import { errorPayloadOf } from '@web/state/connection';
import { sendCommand, useSessionSelector } from '@web/state/hooks';
import { showErrorNotice } from '@web/state/notices';
import { Button } from '@web/ui/button';
import { CopyButton } from '@web/ui/copy-button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@web/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@web/ui/dropdown-menu';
import { IconButton } from '@web/ui/icon-button';
import { ParallaxBadge } from '@web/ui/parallax-badge';
import { Popover, PopoverContent, PopoverTrigger } from '@web/ui/popover';
import { Textarea } from '@web/ui/textarea';
import { sendableAnswerCount } from '../lib/text-question-answers';
import {
  blurTextQuestionAnswer,
  editTextQuestionAnswer,
  flushTextQuestionAnswers,
  focusTextQuestionAnswer,
  releaseTextQuestionFocus,
  setTextQuestionAnswerNow,
} from './state';

/**
 * WP-159 (ADR-312) / WP-166 (ADR-328): the card "Questions in text" at the message field – a Parallax
 * add-on, never one of Claude's cards: Parallax badge (app icon + name), dashed border and a calm surface
 * of its own (`text-questions*` tokens), never `card-shell`, never in the decision bar.
 *
 * - Header: badge, name, progress ("1 of 4 answered"), ⓘ with the explanation, ⋯ (preview, hide all,
 *   hidden ones), collapse. Collapsed it is that one line; it starts collapsed while Claude works or one
 *   of Claude's decisions waits (`autoCollapse`) – a click opens it until that reason changes.
 * - One line per entry; only the current one is open with its answer field (saved by `state.ts`), "Yes" /
 *   "No" / "Your call" while it is empty and "Next" / "Send" once it is answered. It starts with the
 *   first unanswered entry; a click on a line, a mark in the transcript or Enter changes it.
 * - Keys in the field: Enter → the next open entry (an empty field = skipped); when every entry is
 *   answered or skipped it sends, with nothing answered it goes to the message field. Shift+Enter a new
 *   line, Ctrl+Enter sends at once, Escape goes to the message field.
 * - There is no send button of its own: the answers go with the next message (the composer builds it).
 * - Focusing a field scrolls the transcript to its question (shell request `revealItem`) – only when
 *   the item is loaded; the focus stays in the field.
 * - ✕ "No question" (a marked passage is deleted) and "Hide all" can be undone for a while.
 * - At most 40 % of the window height; the body scrolls. The focus handler of
 *   `shell/text-question-focus.ts` (marks, send guard, walk-through) opens the card and focuses a field.
 */

export type AutoCollapse = 'working' | 'decision' | null;

export interface TextQuestionsCardProps {
  sessionKey: string;
  /** The merged entries (server list + this window's answers and marks). */
  entries: readonly TextQuestion[];
  autoCollapse: AutoCollapse;
  /** Sending the answers: disabled (offline, too long, nothing answered …) and a hint in the card. */
  send: { disabled: boolean; hint: string | null };
  onSend: () => void;
  /** Leaves the card for the message field. */
  onLeave: () => void;
  /** The exact text that would be sent now (null = nothing answered). */
  previewText: () => string | null;
}

type Undo =
  | { kind: 'hidden'; ids: readonly string[]; number: number }
  | { kind: 'hiddenAll'; ids: readonly string[] }
  | { kind: 'deleted'; entry: TextQuestion };

/** Longest question named in the label of its answer field. */
const LABEL_QUESTION_CHARS = 80;
/** How long the last ✕ / "Hide all" can be undone. */
const UNDO_MS = 10_000;
const NO_ITEMS: ReadonlySet<string> = new Set();
const loadedCache = new WeakMap<readonly TranscriptItem[], ReadonlySet<string>>();

/** Ids of the loaded assistant texts (the focus follows only to loaded questions). */
function loadedTexts(view: SessionViewState): ReadonlySet<string> {
  const cached = loadedCache.get(view.items);
  if (cached !== undefined) return cached;
  const ids = new Set<string>();
  for (const item of view.items) if (item.kind === 'assistant_text') ids.add(item.id);
  loadedCache.set(view.items, ids);
  return ids;
}

function byNumber(a: TextQuestion, b: TextQuestion): number {
  return a.number - b.number;
}

/** Has an answer field (not on its way in a queued prompt). */
function editable(entry: TextQuestion): boolean {
  return entry.pendingPrompt === null;
}

function needsAnswer(entry: TextQuestion): boolean {
  return editable(entry) && entry.answer.trim() === '';
}

/** The entry Enter goes to: the next open one, then the earlier ones (skipped ones left out). */
function nextOpen(
  list: readonly TextQuestion[],
  currentId: string,
  skipped: ReadonlySet<string>,
): TextQuestion | undefined {
  const at = list.findIndex((entry) => entry.id === currentId);
  return [...list.slice(at + 1), ...list.slice(0, Math.max(at, 0))].find(
    (entry) => needsAnswer(entry) && !skipped.has(entry.id),
  );
}

interface RowHandlers {
  register: (id: string, kind: 'field' | 'number', element: HTMLElement | null) => void;
  open: (entry: TextQuestion) => void;
  focusField: (entry: TextQuestion, shown: string) => void;
  blurField: (id: string) => void;
  change: (entry: TextQuestion, value: string) => void;
  quick: (entry: TextQuestion, value: string) => void;
  advance: (entry: TextQuestion) => void;
  keyDown: (entry: TextQuestion, event: KeyboardEvent<HTMLTextAreaElement>) => void;
  reveal: (entry: TextQuestion) => void;
  dismiss: (entry: TextQuestion) => void;
}

/** The open entry: answer field, quick answers while it is empty, then "Next" or "Send". */
function AnswerField({
  entry,
  handlers,
  fieldId,
  last,
  sendDisabled,
}: {
  entry: TextQuestion;
  handlers: RowHandlers;
  fieldId: string;
  /** Nothing else is open: Enter sends. */
  last: boolean;
  sendDisabled: boolean;
}) {
  const t = useT();
  const { id } = entry;
  const answered = entry.answer.trim() !== '';
  // A field that goes while it has the focus fires no reliable blur: the waiting answer is saved here.
  useEffect(
    () => () => {
      handlers.blurField(id);
    },
    [handlers, id],
  );
  return (
    <div className="mt-1 flex flex-wrap items-start gap-1 pl-6">
      <Textarea
        id={fieldId}
        ref={(element) => {
          handlers.register(id, 'field', element);
        }}
        data-slot="text-question-answer"
        value={entry.answer}
        rows={1}
        maxLength={LIMITS.answerChars}
        aria-label={t('composer.textQuestions.answerLabel', {
          number: entry.number,
          question: clipText(entry.text, LABEL_QUESTION_CHARS),
        })}
        placeholder={t('composer.textQuestions.answerPlaceholder')}
        className="bg-background max-h-40 min-h-7 w-auto min-w-0 flex-1 basis-40 resize-none py-1 text-xs"
        onChange={(event) => {
          handlers.change(entry, event.target.value);
        }}
        onFocus={(event) => {
          handlers.focusField(entry, event.currentTarget.value);
        }}
        onBlur={() => {
          handlers.blurField(id);
        }}
        onKeyDown={(event) => {
          handlers.keyDown(entry, event);
        }}
      />
      {answered ? (
        <Button
          size="sm"
          variant="outline"
          data-action={last ? 'text-questions-send' : 'text-question-next'}
          className="bg-background h-7"
          disabled={last && sendDisabled}
          onClick={() => {
            handlers.advance(entry);
          }}
        >
          {last ? t('composer.textQuestions.send') : t('composer.textQuestions.next')}
          <CornerDownLeftIcon aria-hidden />
        </Button>
      ) : (
        [
          t('composer.textQuestions.quick.yes'),
          t('composer.textQuestions.quick.no'),
          t('composer.textQuestions.quick.decide'),
        ].map((label) => (
          <Button
            key={label}
            size="sm"
            variant="outline"
            data-action="text-question-quick"
            className="bg-background h-7 px-2"
            onClick={() => {
              handlers.quick(entry, label);
            }}
          >
            {label}
          </Button>
        ))
      )}
    </div>
  );
}

const QuestionRow = memo(function QuestionRow({
  entry,
  handlers,
  fieldId,
  active,
  last,
  sendDisabled,
}: {
  entry: TextQuestion;
  handlers: RowHandlers;
  fieldId: string;
  active: boolean;
  last: boolean;
  sendDisabled: boolean;
}) {
  const t = useT();
  const passage = entry.source === 'passage';
  const pending = !editable(entry);
  const answer = entry.answer.trim();
  const answered = answer !== '';
  const showContext = entry.context.trim() !== '' && entry.context.trim() !== entry.text.trim();
  const shownAnswer = answered ? (
    <span
      data-slot="text-question-answered"
      className="text-text-questions flex max-w-[45%] min-w-0 shrink-0 items-center gap-1"
    >
      <CheckIcon aria-hidden className="size-3.5 shrink-0" />
      <span className="sr-only">{t('composer.textQuestions.answered')}</span>
      <span className="truncate">{answer}</span>
    </span>
  ) : null;
  return (
    <li
      data-slot="text-question"
      data-id={entry.id}
      data-source={entry.source}
      data-active={active ? 'true' : undefined}
      data-answered={answered ? 'true' : undefined}
      data-pending={pending ? 'true' : undefined}
      className={active ? 'min-w-0 py-1' : 'min-w-0'}
    >
      <div className="flex min-w-0 items-start gap-1.5">
        <button
          ref={(element) => {
            handlers.register(entry.id, 'number', element);
          }}
          type="button"
          data-action="text-question-reveal"
          aria-label={t('composer.textQuestions.reveal', { number: entry.number })}
          title={t('composer.textQuestions.reveal', { number: entry.number })}
          className="border-text-questions-border text-text-questions focus-visible:ring-ring mt-0.5 inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full border px-1 text-2xs font-medium tabular-nums outline-none hover:bg-text-questions-mark focus-visible:ring-2"
          onClick={() => {
            handlers.reveal(entry);
          }}
        >
          {entry.number}
        </button>
        {active ? (
          <p
            className="min-w-0 flex-1 py-0.5 text-xs font-medium break-words"
            title={showContext ? entry.context : undefined}
          >
            {entry.text}
            {entry.section === null ? null : (
              <span className="text-muted-foreground ms-1.5 text-2xs font-normal">
                {t('composer.textQuestions.section', { section: entry.section })}
              </span>
            )}
          </p>
        ) : pending ? (
          <span className="flex min-w-0 flex-1 items-center gap-2 py-0.5 text-xs">
            <span className="text-muted-foreground min-w-0 flex-1 truncate">{entry.text}</span>
            {shownAnswer}
            <span
              data-slot="text-question-queued"
              className="text-muted-foreground border-border shrink-0 rounded-sm border px-1 text-2xs whitespace-nowrap"
            >
              {t('composer.textQuestions.queued')}
            </span>
          </span>
        ) : (
          <button
            type="button"
            data-action="text-question-open"
            title={entry.text}
            className="focus-visible:ring-ring flex min-w-0 flex-1 items-center gap-2 rounded-sm py-0.5 text-left text-xs outline-none hover:bg-text-questions-mark focus-visible:ring-2"
            onClick={() => {
              handlers.open(entry);
            }}
          >
            <span className="min-w-0 flex-1 truncate">{entry.text}</span>
            {shownAnswer}
          </button>
        )}
        {pending ? null : (
          <IconButton
            size="icon-xs"
            data-action={passage ? 'text-question-delete' : 'text-question-dismiss'}
            label={
              passage
                ? t('composer.textQuestions.deletePassage', { number: entry.number })
                : t('composer.textQuestions.dismiss', { number: entry.number })
            }
            className="text-muted-foreground shrink-0"
            onClick={() => {
              handlers.dismiss(entry);
            }}
          >
            <XIcon aria-hidden />
          </IconButton>
        )}
      </div>
      {active ? (
        <AnswerField
          entry={entry}
          handlers={handlers}
          fieldId={fieldId}
          last={last}
          sendDisabled={sendDisabled}
        />
      ) : null}
    </li>
  );
});

function InfoButton() {
  const t = useT();
  const titleId = useId();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          data-action="text-questions-info"
          aria-label={t('composer.textQuestions.info.label')}
          title={t('composer.textQuestions.info.label')}
          className="text-muted-foreground"
        >
          <InfoIcon aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        side="top"
        data-slot="text-questions-info"
        aria-labelledby={titleId}
        className="grid w-80 gap-2 text-xs"
      >
        <p id={titleId} className="flex items-center gap-1.5 font-medium">
          <ParallaxBadge />
          {t('composer.textQuestions.title')}
        </p>
        <p>{t('composer.textQuestions.info.what')}</p>
        <p>{t('composer.textQuestions.info.how')}</p>
        <p className="text-muted-foreground">{t('composer.textQuestions.info.off')}</p>
      </PopoverContent>
    </Popover>
  );
}

function PreviewDialog({ text, onClose }: { text: string | null; onClose: () => void }) {
  const t = useT();
  return (
    <Dialog
      open={text !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent data-slot="text-questions-preview" className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-1.5">
            <ParallaxBadge />
            {t('composer.textQuestions.previewDialog.title')}
          </DialogTitle>
          <DialogDescription>{t('composer.textQuestions.previewDialog.description')}</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <pre
            data-slot="text-questions-preview-text"
            className="bg-muted max-h-[60vh] overflow-auto rounded-md p-3 pr-9 font-mono text-xs break-words whitespace-pre-wrap"
          >
            {text}
          </pre>
          <CopyButton
            text={text ?? ''}
            label={t('composer.textQuestions.previewDialog.copy')}
            className="absolute top-2 right-2"
          />
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline" size="sm">
              {t('composer.textQuestions.previewDialog.close')}
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}

export function TextQuestionsCard({
  sessionKey,
  entries,
  autoCollapse,
  send,
  onSend,
  onLeave,
  previewText,
}: TextQuestionsCardProps) {
  const t = useT();
  const entryId = parseSessionKey(sessionKey)?.entryId ?? null;
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const bodyId = `${baseId}-body`;
  const fields = useRef(new Map<string, HTMLElement>());
  const numbers = useRef(new Map<string, HTMLElement>());
  const undoRef = useRef<HTMLButtonElement>(null);
  const loaded = useSessionSelector(sessionKey, loadedTexts, NO_ITEMS);

  const reason = autoCollapse ?? 'none';
  const [manual, setManual] = useState<{ sessionKey: string; reason: string; expanded: boolean } | null>(
    null,
  );
  const expanded =
    manual !== null && manual.sessionKey === sessionKey && manual.reason === reason
      ? manual.expanded
      : autoCollapse === null && entries.some((entry) => !entry.dismissed && editable(entry));
  const [current, setCurrent] = useState<string | null>(null);
  /** Skipped entries count as done for "Send" – state, since the button shows it. */
  const [skippedIds, setSkippedIds] = useState<ReadonlySet<string>>(NO_ITEMS);
  const [undoState, setUndoState] = useState<{ sessionKey: string; undo: Undo } | null>(null);
  const undo = undoState?.sessionKey === sessionKey ? undoState.undo : null;
  const [hiddenOpen, setHiddenOpen] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ id: string; n: number } | null>(null);

  const visible = useMemo(() => entries.filter((entry) => !entry.dismissed), [entries]);
  const detected = useMemo(
    () => visible.filter((entry) => entry.source === 'detected').sort(byNumber),
    [visible],
  );
  const passages = useMemo(
    () => visible.filter((entry) => entry.source === 'passage').sort(byNumber),
    [visible],
  );
  const hidden = useMemo(
    () => entries.filter((entry) => entry.source === 'detected' && entry.dismissed).sort(byNumber),
    [entries],
  );
  /** Display order: the detected questions, then the marked passages. */
  const ordered = useMemo(() => [...detected, ...passages], [detected, passages]);
  const sendable = sendableAnswerCount(entries);
  const activeId =
    ordered.find((entry) => entry.id === current && editable(entry))?.id ?? ordered.find(needsAnswer)?.id;
  /** Progress of the card: sent (queued) ones count as answered. */
  const answeredCount = detected.filter(
    (entry) => entry.pendingPrompt !== null || entry.answer.trim() !== '',
  ).length;
  const limitReached =
    entries.filter((entry) => entry.source === 'detected').length >= LIMITS.textQuestionsMax;

  const latestRef = useLatest({ ordered, loaded, onSend, onLeave, send, sendable, skippedIds, reason });

  // A field loses the focus when the card goes (session switch): the waiting answers go now.
  useEffect(
    () => () => {
      releaseTextQuestionFocus(sessionKey);
      flushTextQuestionAnswers(sessionKey);
    },
    [sessionKey],
  );

  useLayoutEffect(() => {
    if (focusRequest === null) return;
    const target = fields.current.get(focusRequest.id) ?? numbers.current.get(focusRequest.id);
    target?.focus();
  }, [focusRequest]);

  useLayoutEffect(() => {
    if (undo !== null) undoRef.current?.focus();
  }, [undo]);

  useEffect(() => {
    if (undoState === null) return;
    const timer = setTimeout(() => {
      if (undoRef.current !== null && undoRef.current === document.activeElement) {
        latestRef.current.onLeave();
      }
      setUndoState(null);
    }, UNDO_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [undoState, latestRef]);

  /** Opens the entry and puts the focus into its field. */
  const goTo = useCallback((id: string) => {
    setCurrent(id);
    setFocusRequest((request) => ({ id, n: (request?.n ?? 0) + 1 }));
  }, []);

  useTextQuestionFocusHandler(sessionKey, (id) => {
    const list = latestRef.current.ordered;
    const target =
      id === null
        ? (list.find((entry) => isUnansweredTextQuestion(entry)) ?? list.find(editable) ?? list[0])
        : list.find((entry) => entry.id === id);
    if (target === undefined) return false;
    setManual({ sessionKey, reason: latestRef.current.reason, expanded: true });
    goTo(target.id);
    return true;
  });

  const run = useMemo(
    () =>
      (cmd: Command): Promise<boolean> =>
        sendCommand(sessionKey, cmd).then(
          () => true,
          (caught: unknown) => {
            showErrorNotice(errorPayloadOf(caught), {
              sessionKey,
              id: `composer.textQuestions.${sessionKey}`,
            });
            return false;
          },
        ),
    [sessionKey],
  );

  const handlers = useMemo<RowHandlers>(() => {
    const sendNow = () => {
      if (!latestRef.current.send.disabled) latestRef.current.onSend();
    };
    const advance = (entry: TextQuestion) => {
      const { ordered: list, sendable: answers, skippedIds: before } = latestRef.current;
      let skips = before;
      if (entry.answer.trim() === '') {
        skips = new Set(before).add(entry.id);
        setSkippedIds(skips);
      }
      const next = nextOpen(list, entry.id, skips);
      if (next !== undefined) goTo(next.id);
      else if (answers > 0) sendNow();
      else {
        // Everything skipped, nothing to send: the message field – the next round starts afresh.
        setSkippedIds(NO_ITEMS);
        latestRef.current.onLeave();
      }
    };
    return {
      register(id, kind, element) {
        const map = kind === 'field' ? fields.current : numbers.current;
        if (element === null) map.delete(id);
        else map.set(id, element);
      },
      open(entry) {
        goTo(entry.id);
      },
      focusField(entry, shown) {
        setCurrent(entry.id);
        focusTextQuestionAnswer(sessionKey, entry, shown);
        // The transcript follows to the question – only a loaded item (earlier ones load on a click
        // on the number); the focus stays here.
        if (latestRef.current.loaded.has(entry.itemId)) {
          requestShell({
            kind: 'revealItem',
            sessionKey,
            conversationId: null,
            itemId: entry.itemId,
            textQuestionId: entry.id,
          });
        }
      },
      blurField(id) {
        blurTextQuestionAnswer(sessionKey, id);
      },
      change(entry, value) {
        editTextQuestionAnswer(sessionKey, entry, value);
      },
      quick(entry, value) {
        setTextQuestionAnswerNow(sessionKey, entry, value);
        // On to the next open one; the last one stays, "Send" (Enter) is right there.
        const { ordered: list, skippedIds: skips } = latestRef.current;
        goTo(nextOpen(list, entry.id, skips)?.id ?? entry.id);
      },
      advance,
      keyDown(entry, event) {
        if (event.nativeEvent.isComposing || event.altKey) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          latestRef.current.onLeave();
          return;
        }
        if (event.key !== 'Enter' || event.shiftKey) return;
        event.preventDefault();
        event.stopPropagation();
        // A held key never runs through the questions into sending.
        if (event.repeat) return;
        if (event.ctrlKey || event.metaKey) sendNow();
        else advance(entry);
      },
      reveal(entry) {
        requestShell({
          kind: 'revealItem',
          sessionKey,
          conversationId: null,
          itemId: entry.itemId,
          textQuestionId: entry.id,
        });
      },
      dismiss(entry) {
        if (entryId === null) return;
        void run({
          name: 'textQuestions.update',
          entryId,
          textQuestionId: entry.id,
          dismissed: true,
        }).then((ok) => {
          if (!ok) return;
          setUndoState({
            sessionKey,
            undo:
              entry.source === 'passage'
                ? { kind: 'deleted', entry }
                : { kind: 'hidden', ids: [entry.id], number: entry.number },
          });
        });
      },
    };
  }, [sessionKey, entryId, run, latestRef, goTo]);

  if (visible.length === 0 && undo === null) return null;

  const hideAll = () => {
    if (entryId === null) return;
    const ids = detected.map((entry) => entry.id);
    if (ids.length === 0) return;
    void run({ name: 'textQuestions.dismissMany', entryId, textQuestionIds: ids, dismissed: true }).then(
      (ok) => {
        if (ok) setUndoState({ sessionKey, undo: { kind: 'hiddenAll', ids } });
      },
    );
  };

  const runUndo = (current: Undo) => {
    if (entryId === null) return;
    setUndoState(null);
    if (current.kind === 'deleted') {
      const { entry } = current;
      void run({
        name: 'textQuestions.addPassage',
        entryId,
        itemId: entry.itemId,
        quote: entry.quote ?? { quote: entry.text, prefix: '', suffix: '' },
        answer: entry.answer,
      });
      return;
    }
    void run({
      name: 'textQuestions.dismissMany',
      entryId,
      textQuestionIds: [...current.ids],
      dismissed: false,
    });
  };

  const showAgain = (entry: TextQuestion) => {
    if (entryId === null) return;
    void run({ name: 'textQuestions.update', entryId, textQuestionId: entry.id, dismissed: false });
  };

  let undoText = '';
  if (undo?.kind === 'hidden') undoText = t('composer.textQuestions.undo.hidden', { number: undo.number });
  else if (undo?.kind === 'hiddenAll') {
    undoText = t('composer.textQuestions.undo.hiddenAll', { count: undo.ids.length });
  } else if (undo?.kind === 'deleted') {
    undoText = t('composer.textQuestions.undo.deleted', { number: undo.entry.number });
  }

  const progress =
    detected.length > 0
      ? t('composer.textQuestions.progress', { answered: answeredCount, total: detected.length })
      : t('composer.textQuestions.passagesOnly', { count: passages.length });

  const renderList = (list: readonly TextQuestion[]) => (
    <ol className="grid gap-0.5">
      {list.map((entry) => (
        <QuestionRow
          key={entry.id}
          entry={entry}
          handlers={handlers}
          fieldId={`${baseId}-answer-${entry.id}`}
          active={entry.id === activeId}
          last={entry.id === activeId && nextOpen(ordered, entry.id, skippedIds) === undefined}
          sendDisabled={send.disabled}
        />
      ))}
    </ol>
  );

  return (
    <section
      data-slot="text-questions-card"
      data-expanded={expanded ? 'true' : 'false'}
      aria-labelledby={titleId}
      className="border-text-questions-border bg-text-questions-surface mb-1.5 flex max-h-[40vh] min-h-0 flex-col rounded-md border border-dashed"
    >
      <div className="flex min-w-0 items-center gap-1.5 px-2 py-1">
        <ParallaxBadge />
        <h3 id={titleId} className="text-text-questions min-w-0 truncate text-xs font-medium">
          {t('composer.textQuestions.title')}
          {expanded ? null : (
            <span data-slot="text-questions-count" className="ms-1 tabular-nums">
              {t('composer.textQuestions.count', { count: detected.length })}
            </span>
          )}
        </h3>
        <span data-slot="text-questions-progress" className="text-muted-foreground truncate text-2xs">
          {progress}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-0.5">
          <InfoButton />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                data-action="text-questions-menu"
                aria-label={t('composer.textQuestions.more')}
                title={t('composer.textQuestions.more')}
                className="text-muted-foreground"
              >
                <MoreHorizontalIcon aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                data-action="text-questions-preview"
                disabled={sendable === 0}
                onSelect={() => {
                  setPreview(previewText());
                }}
              >
                <EyeIcon aria-hidden />
                {t('composer.textQuestions.preview')}
              </DropdownMenuItem>
              <DropdownMenuItem
                data-action="text-questions-hide-all"
                disabled={detected.length === 0}
                onSelect={hideAll}
              >
                <EyeOffIcon aria-hidden />
                {t('composer.textQuestions.hideAll')}
              </DropdownMenuItem>
              {hidden.length === 0 ? null : (
                <DropdownMenuItem
                  data-action="text-questions-hidden"
                  onSelect={() => {
                    setHiddenOpen(!hiddenOpen);
                    setManual({ sessionKey, reason, expanded: true });
                  }}
                >
                  <ListIcon aria-hidden />
                  {t(hiddenOpen ? 'composer.textQuestions.hiddenClose' : 'composer.textQuestions.hidden', {
                    count: hidden.length,
                  })}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <IconButton
            size="icon-xs"
            data-action="text-questions-toggle"
            label={expanded ? t('composer.textQuestions.collapse') : t('composer.textQuestions.expand')}
            aria-expanded={expanded}
            aria-controls={expanded ? bodyId : undefined}
            className="text-muted-foreground"
            onClick={() => {
              setManual({ sessionKey, reason, expanded: !expanded });
            }}
          >
            {expanded ? <ChevronDownIcon aria-hidden /> : <ChevronUpIcon aria-hidden />}
          </IconButton>
        </span>
      </div>
      {expanded ? (
        <div id={bodyId} className="min-h-0 flex-1 overflow-y-auto px-2 pb-1.5">
          {detected.length === 0 ? null : renderList(detected)}
          {passages.length === 0 ? null : (
            <div data-slot="text-questions-passages" className="mt-2.5 grid gap-1.5">
              <h4 className="text-muted-foreground text-2xs font-medium">
                {t('composer.textQuestions.passages')}
              </h4>
              {renderList(passages)}
            </div>
          )}
          {limitReached ? (
            <p className="text-muted-foreground mt-2 text-2xs">
              {t('composer.textQuestions.limitReached', { max: LIMITS.textQuestionsMax })}
            </p>
          ) : null}
          {hiddenOpen && hidden.length > 0 ? (
            <ul data-slot="text-questions-hidden" className="mt-2 grid gap-1 border-t border-dashed pt-1.5">
              {hidden.map((entry) => (
                <li key={entry.id} className="flex min-w-0 items-center gap-1.5 text-2xs">
                  <span className="text-muted-foreground shrink-0 tabular-nums">{entry.number}</span>
                  <span className="text-muted-foreground min-w-0 flex-1 truncate">{entry.text}</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    data-action="text-question-show"
                    className="h-5 px-1.5 text-2xs"
                    onClick={() => {
                      showAgain(entry);
                    }}
                  >
                    {t('composer.textQuestions.showAgain')}
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {undo === null ? null : (
        <p
          data-slot="text-questions-undo"
          role="status"
          className="flex items-center gap-1 px-2 pb-1 text-2xs"
        >
          <span className="text-muted-foreground">{undoText}</span>
          <Button
            ref={undoRef}
            size="sm"
            variant="ghost"
            data-action="text-questions-undo"
            className="h-5 px-1.5 text-2xs"
            onClick={() => {
              runUndo(undo);
            }}
          >
            {t('composer.textQuestions.undo.action')}
          </Button>
        </p>
      )}
      {send.hint === null ? null : (
        <p role="alert" data-slot="text-questions-hint" className="text-destructive px-2 pb-1 text-2xs">
          {send.hint}
        </p>
      )}
      <PreviewDialog
        text={preview}
        onClose={() => {
          setPreview(null);
        }}
      />
    </section>
  );
}
