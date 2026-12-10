import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  EyeIcon,
  InfoIcon,
  SendHorizontalIcon,
  XIcon,
} from 'lucide-react';
import {
  memo,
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
import { shortcutKeyLabels } from '@web/shell/shortcuts';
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
import { Disclosure } from '@web/ui/disclosure';
import { IconButton } from '@web/ui/icon-button';
import { KbdGroup } from '@web/ui/kbd';
import { ParallaxBadge } from '@web/ui/parallax-badge';
import { Popover, PopoverContent, PopoverTrigger } from '@web/ui/popover';
import { Textarea } from '@web/ui/textarea';
import { answerCounts } from '../lib/text-question-answers';
import {
  blurTextQuestionAnswer,
  editTextQuestionAnswer,
  flushTextQuestionAnswers,
  focusTextQuestionAnswer,
  releaseTextQuestionFocus,
  setTextQuestionAnswerNow,
} from './state';

/**
 * WP-159 (ADR-312, docs/wp/WP-159.md §3.0/§3.3): the card "Questions in text" at the message field –
 * a Parallax add-on, never one of Claude's cards: Parallax badge (app icon + name), dashed border and
 * a calm surface of its own (`text-questions*` tokens), never `card-shell`, never in the decision bar.
 *
 * - Header: badge, name, progress ("1 of 4 answered"), ⓘ with the explanation, collapse. Collapsed it
 *   is that one line; it starts collapsed while Claude works or one of Claude's decisions waits
 *   (`autoCollapse`) – a click opens it until that reason changes.
 * - Per entry: number (a click shows the question in the transcript, loading earlier items), text,
 *   heading, context (opens), answer field (grows, saved by `state.ts`), "Yes" / "No" / "Your call"
 *   (put into the field, still editable), ✕ "No question" (a marked passage is deleted instead).
 *   Entries on their way in a queued prompt show "sent (queued)" and no field.
 * - Keys in a field: Enter → the next unanswered entry, after the last one "Send as message" (it does
 *   not send); Shift+Enter a new line; Ctrl+Enter sends.
 * - Focusing a field scrolls the transcript to its question (shell request `revealItem`) – only when
 *   the item is loaded; the focus stays in the field.
 * - Footer: "Hidden (n)" (show one again), "Hide all" (the visible detected ones), "Preview" (the exact
 *   text, read only, copy) and "Send as message" (the composer builds and sends the block). The last
 *   ✕ / "Hide all" can be undone.
 * - At most 40 % of the window height; the body scrolls. The focus handler of
 *   `shell/text-question-focus.ts` (marks, send guard, walk-through) opens the card and focuses a field.
 */

export type AutoCollapse = 'working' | 'decision' | null;

export interface TextQuestionsCardProps {
  sessionKey: string;
  /** The merged entries (server list + this window's answers and marks). */
  entries: readonly TextQuestion[];
  autoCollapse: AutoCollapse;
  /** "Send as message": disabled (offline, too long, nothing answered …) and a hint below it. */
  send: { disabled: boolean; hint: string | null };
  onSend: () => void;
  /** The exact text "Send as message" sends now (null = nothing answered). */
  previewText: () => string | null;
}

type Undo =
  | { kind: 'hidden'; ids: readonly string[]; number: number }
  | { kind: 'hiddenAll'; ids: readonly string[] }
  | { kind: 'deleted'; entry: TextQuestion };

/** Longest question named in the label of its answer field. */
const LABEL_QUESTION_CHARS = 80;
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

interface RowHandlers {
  register: (id: string, kind: 'field' | 'number', element: HTMLElement | null) => void;
  focusField: (entry: TextQuestion, shown: string) => void;
  blurField: (id: string) => void;
  change: (entry: TextQuestion, value: string) => void;
  quick: (entry: TextQuestion, value: string) => void;
  keyDown: (entry: TextQuestion, event: KeyboardEvent<HTMLTextAreaElement>) => void;
  reveal: (entry: TextQuestion) => void;
  dismiss: (entry: TextQuestion) => void;
}

const QuestionRow = memo(function QuestionRow({
  entry,
  handlers,
  fieldId,
}: {
  entry: TextQuestion;
  handlers: RowHandlers;
  fieldId: string;
}) {
  const t = useT();
  const passage = entry.source === 'passage';
  const pending = !editable(entry);
  const answered = entry.answer.trim() !== '';
  const quick = [
    t('composer.textQuestions.quick.yes'),
    t('composer.textQuestions.quick.no'),
    t('composer.textQuestions.quick.decide'),
  ];
  const showContext = entry.context.trim() !== '' && entry.context.trim() !== entry.text.trim();
  return (
    <li
      data-slot="text-question"
      data-id={entry.id}
      data-source={entry.source}
      data-answered={answered ? 'true' : undefined}
      data-pending={pending ? 'true' : undefined}
      className="grid min-w-0 gap-1"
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
          className="border-text-questions-border text-text-questions focus-visible:ring-ring mt-px inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full border px-1 text-2xs font-medium tabular-nums outline-none hover:bg-text-questions-mark focus-visible:ring-2"
          onClick={() => {
            handlers.reveal(entry);
          }}
        >
          {entry.number}
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-xs break-words">{entry.text}</p>
          {entry.section === null ? null : (
            <p className="text-muted-foreground text-2xs">
              {t('composer.textQuestions.section', { section: entry.section })}
            </p>
          )}
        </div>
        {pending ? (
          <span
            data-slot="text-question-queued"
            className="text-muted-foreground border-border shrink-0 rounded-sm border px-1 text-2xs whitespace-nowrap"
          >
            {t('composer.textQuestions.queued')}
          </span>
        ) : answered ? (
          <span data-slot="text-question-answered" className="text-text-questions mt-0.5 shrink-0">
            <CheckIcon aria-hidden className="size-3.5" />
            <span className="sr-only">{t('composer.textQuestions.answered')}</span>
          </span>
        ) : null}
        {pending ? null : (
          <IconButton
            size="icon-xs"
            data-action={passage ? 'text-question-delete' : 'text-question-dismiss'}
            label={
              passage
                ? t('composer.textQuestions.deletePassage', { number: entry.number })
                : t('composer.textQuestions.dismiss', { number: entry.number })
            }
            className="text-muted-foreground -my-0.5 shrink-0"
            onClick={() => {
              handlers.dismiss(entry);
            }}
          >
            <XIcon aria-hidden />
          </IconButton>
        )}
      </div>
      {showContext ? (
        <Disclosure
          header={<span className="text-2xs">{t('composer.textQuestions.context')}</span>}
          className="pl-6"
          triggerClassName="text-muted-foreground"
        >
          <p
            data-slot="text-question-context"
            className="text-muted-foreground pl-4 text-2xs break-words whitespace-pre-wrap"
          >
            {entry.context}
          </p>
        </Disclosure>
      ) : null}
      {pending ? (
        answered ? (
          <p className="text-muted-foreground pl-6 text-xs break-words whitespace-pre-wrap">{entry.answer}</p>
        ) : null
      ) : (
        <div className="grid gap-1 pl-6">
          <Textarea
            id={fieldId}
            ref={(element) => {
              handlers.register(entry.id, 'field', element);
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
            className="bg-background max-h-40 min-h-7 resize-none py-1 text-xs"
            onChange={(event) => {
              handlers.change(entry, event.target.value);
            }}
            onFocus={(event) => {
              handlers.focusField(entry, event.currentTarget.value);
            }}
            onBlur={() => {
              handlers.blurField(entry.id);
            }}
            onKeyDown={(event) => {
              handlers.keyDown(entry, event);
            }}
          />
          <div className="flex flex-wrap gap-1">
            {quick.map((label) => (
              <Button
                key={label}
                size="sm"
                variant="outline"
                data-action="text-question-quick"
                className="bg-background h-5 px-1.5 text-2xs"
                onClick={() => {
                  handlers.quick(entry, label);
                }}
              >
                {label}
              </Button>
            ))}
          </div>
        </div>
      )}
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
  previewText,
}: TextQuestionsCardProps) {
  const t = useT();
  const entryId = parseSessionKey(sessionKey)?.entryId ?? null;
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const bodyId = `${baseId}-body`;
  const fields = useRef(new Map<string, HTMLElement>());
  const numbers = useRef(new Map<string, HTMLElement>());
  const sendRef = useRef<HTMLButtonElement>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  const loaded = useSessionSelector(sessionKey, loadedTexts, NO_ITEMS);

  const reason = autoCollapse ?? 'none';
  const [manual, setManual] = useState<{ sessionKey: string; reason: string; expanded: boolean } | null>(
    null,
  );
  const expanded =
    manual !== null && manual.sessionKey === sessionKey && manual.reason === reason
      ? manual.expanded
      : autoCollapse === null;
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
  const sendable = answerCounts(entries).sendable;
  /** Progress of the card: sent (queued) ones count as answered. */
  const answeredCount = detected.filter(
    (entry) => entry.pendingPrompt !== null || entry.answer.trim() !== '',
  ).length;
  const limitReached =
    entries.filter((entry) => entry.source === 'detected').length >= LIMITS.textQuestionsMax;

  const latestRef = useLatest({ ordered, loaded, onSend, send, reason });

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

  useTextQuestionFocusHandler(sessionKey, (id) => {
    const list = latestRef.current.ordered;
    const target =
      id === null
        ? (list.find((entry) => isUnansweredTextQuestion(entry)) ?? list.find(editable) ?? list[0])
        : list.find((entry) => entry.id === id);
    if (target === undefined) return false;
    setManual({ sessionKey, reason: latestRef.current.reason, expanded: true });
    setFocusRequest((current) => ({ id: target.id, n: (current?.n ?? 0) + 1 }));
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

  const handlers = useMemo<RowHandlers>(
    () => ({
      register(id, kind, element) {
        const map = kind === 'field' ? fields.current : numbers.current;
        if (element === null) map.delete(id);
        else map.set(id, element);
      },
      focusField(entry, shown) {
        focusTextQuestionAnswer(sessionKey, entry, shown);
        // The transcript follows to the question – only a loaded item (earlier ones load on a click
        // on the number); the focus stays here.
        if (latestRef.current.loaded.has(entry.itemId)) {
          requestShell({ kind: 'revealItem', sessionKey, conversationId: null, itemId: entry.itemId });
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
        const field = fields.current.get(entry.id);
        if (field instanceof HTMLTextAreaElement) {
          field.focus();
          field.setSelectionRange(value.length, value.length);
        }
      },
      keyDown(entry, event) {
        if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.altKey) return;
        if (event.ctrlKey || event.metaKey) {
          event.preventDefault();
          event.stopPropagation();
          if (!latestRef.current.send.disabled) latestRef.current.onSend();
          return;
        }
        if (event.shiftKey) return;
        event.preventDefault();
        const list = latestRef.current.ordered;
        const at = list.findIndex((candidate) => candidate.id === entry.id);
        const next = list.slice(at + 1).find(needsAnswer);
        const target = next === undefined ? sendRef.current : fields.current.get(next.id);
        target?.focus();
      },
      reveal(entry) {
        requestShell({ kind: 'revealItem', sessionKey, conversationId: null, itemId: entry.itemId });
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
    }),
    [sessionKey, entryId, run, latestRef],
  );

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
    <ol className="grid gap-2.5">
      {list.map((entry) => (
        <QuestionRow
          key={entry.id}
          entry={entry}
          handlers={handlers}
          fieldId={`${baseId}-answer-${entry.id}`}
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
        <>
          <div id={bodyId} className="min-h-0 flex-1 overflow-y-auto px-2 pb-1.5">
            <p data-slot="text-questions-subline" className="text-muted-foreground mb-1.5 text-2xs">
              {t('composer.textQuestions.subline')}
            </p>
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
          <div className="border-text-questions-border flex flex-wrap items-center gap-1 border-t border-dashed px-2 py-1">
            {hidden.length === 0 ? null : (
              <Button
                size="sm"
                variant="ghost"
                data-action="text-questions-hidden"
                aria-expanded={hiddenOpen}
                className="text-muted-foreground"
                onClick={() => {
                  setHiddenOpen(!hiddenOpen);
                }}
              >
                {t('composer.textQuestions.hidden', { count: hidden.length })}
                {hiddenOpen ? <ChevronUpIcon aria-hidden /> : <ChevronDownIcon aria-hidden />}
              </Button>
            )}
            {undo === null ? null : (
              <span
                data-slot="text-questions-undo"
                role="status"
                className="flex items-center gap-1 text-2xs"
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
              </span>
            )}
            <span className="ml-auto flex flex-wrap items-center justify-end gap-1">
              <Button
                size="sm"
                variant="ghost"
                data-action="text-questions-hide-all"
                disabled={detected.length === 0}
                onClick={hideAll}
              >
                {t('composer.textQuestions.hideAll')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                data-action="text-questions-preview"
                className="bg-background"
                disabled={sendable === 0}
                onClick={() => {
                  setPreview(previewText());
                }}
              >
                <EyeIcon aria-hidden />
                {t('composer.textQuestions.preview')}
              </Button>
              <Button
                ref={sendRef}
                size="sm"
                data-action="text-questions-send"
                disabled={send.disabled}
                title={sendable === 0 ? t('composer.textQuestions.nothingToSend') : undefined}
                onClick={onSend}
              >
                <SendHorizontalIcon aria-hidden />
                {t('composer.textQuestions.send')}
                <KbdGroup
                  keys={shortcutKeyLabels('Ctrl+Enter', t)}
                  className="[&>kbd]:bg-primary-foreground/15 [&>kbd]:text-primary-foreground [&>kbd]:border-transparent"
                />
              </Button>
            </span>
            {send.hint === null ? null : (
              <p
                role="alert"
                data-slot="text-questions-hint"
                className="text-destructive w-full text-right text-2xs"
              >
                {send.hint}
              </p>
            )}
          </div>
        </>
      ) : null}
      <PreviewDialog
        text={preview}
        onClose={() => {
          setPreview(null);
        }}
      />
    </section>
  );
}
