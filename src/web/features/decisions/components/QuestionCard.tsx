import {
  ArrowRightIcon,
  CheckIcon,
  EyeIcon,
  MessageSquareTextIcon,
  PencilLineIcon,
  PlusIcon,
  XIcon,
} from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { LIMITS } from '@shared/common';
import type { QuestionDecision } from '@shared/model';
import { useT } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { useFeatureSlots } from '@web/shell/slots';
import { Badge } from '@web/ui/badge';
import { Button } from '@web/ui/button';
import { IconButton } from '@web/ui/icon-button';
import { Input } from '@web/ui/input';
import { Label } from '@web/ui/label';
import {
  CheckboxMark,
  CheckboxRow,
  OptionKey,
  OptionMark,
  optionRowClassName,
  RadioMark,
  RadioRow,
} from '@web/ui/option-row';
import { RadioGroup } from '@web/ui/radio-group';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@web/ui/tabs';
import {
  answerSummary,
  buildQuestionAnswer,
  draftAnswers,
  EMPTY_DRAFT,
  isAnswered,
  optionDisplay,
  optionIndexOfKey,
  previewOptionIndex,
  questionPrimary,
  type Question,
  type QuestionDraft,
  type QuestionOption,
} from '../lib/question';
import { respondToDecision } from '../lib/respond';
import { useDecisionDraft, type QuestionCardDraft } from '../state/decision-drafts';
import { AnswerKeys, DecisionAction, DecisionCardShell, useCardDisabled } from './card-shell';

/** Value of the "Other" radio item (never an option label: labels are compared exactly). */
const OTHER = '\u0000other';

const questionBaseId = (decisionId: string, index: number) => `q-${decisionId}-${String(index)}`;
const optionId = (base: string, index: number) => `${base}-o${String(index)}`;
const otherTextId = (base: string) => `${base}-other-text`;

/** A digit picks this option: single select chooses it, multi select toggles it. */
function pickOption(question: Question, draft: QuestionDraft, label: string): QuestionDraft {
  if (!question.multiSelect) return { ...draft, selected: [label], other: false };
  const selected = draft.selected.includes(label)
    ? draft.selected.filter((entry) => entry !== label)
    : [...draft.selected, label];
  return { ...draft, selected };
}

/**
 * Key cap and text of an option row (label, "Recommended" badge, description). The description
 * stands next to the label in a wide column and below it in a narrow one (next to the preview).
 */
function OptionText({ id, number, option }: { id: string; number: number; option: QuestionOption }) {
  const t = useT();
  const { text, recommended } = optionDisplay(option.label);
  return (
    <>
      {number <= 9 ? <OptionKey>{number}</OptionKey> : <span />}
      <span className="flex min-w-0 flex-col gap-0.5 @lg/options:flex-row @lg/options:flex-wrap @lg/options:items-baseline @lg/options:gap-x-2.5">
        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <span id={`${id}-label`} className="font-medium">
            {text}
          </span>
          {recommended ? (
            <Badge id={`${id}-rec`} variant="success">
              {t('decisions.question.recommended')}
            </Badge>
          ) : null}
        </span>
        {option.description === '' ? null : (
          <span id={`${id}-desc`} className="text-muted-foreground text-2xs">
            {option.description}
          </span>
        )}
      </span>
    </>
  );
}

function describedBy(id: string, option: QuestionOption): string | undefined {
  const ids = [
    optionDisplay(option.label).recommended ? `${id}-rec` : null,
    option.description === '' ? null : `${id}-desc`,
  ].filter((entry) => entry !== null);
  return ids.length === 0 ? undefined : ids.join(' ');
}

/**
 * "Other" as the last row: a text field (typing chooses it; in a single-select question that drops
 * the option chosen before – one answer only, R2W-02) and its radio/checkbox at the end. The row is
 * the field's label, so a click anywhere on it puts the caret there.
 */
function OtherRow({
  base,
  number,
  question,
  draft,
  onChange,
}: {
  base: string;
  number: number;
  question: Question;
  draft: QuestionDraft;
  onChange: (draft: QuestionDraft) => void;
}) {
  const t = useT();
  const disabled = useCardDisabled();
  return (
    <label
      htmlFor={otherTextId(base)}
      data-slot="question-other"
      data-state={draft.other ? 'checked' : 'unchecked'}
      data-disabled={disabled ? '' : undefined}
      className={cn(optionRowClassName, 'cursor-text items-center')}
    >
      {number <= 9 ? <OptionKey>{number}</OptionKey> : <span />}
      <span className="flex min-w-0 items-center gap-1.5">
        <PencilLineIcon aria-hidden className="text-muted-foreground size-3 shrink-0" />
        <Input
          id={otherTextId(base)}
          name={otherTextId(base)}
          aria-label={t('decisions.question.otherOption')}
          placeholder={t('decisions.question.otherPlaceholder')}
          value={draft.otherText}
          maxLength={LIMITS.answerChars}
          disabled={disabled}
          className="focus-visible:border-input focus-visible:bg-background h-6 border-transparent px-1 focus-visible:ring-0"
          onChange={(event) => {
            const selected = question.multiSelect ? draft.selected : [];
            onChange({ ...draft, selected, other: true, otherText: event.target.value });
          }}
        />
      </span>
      {question.multiSelect ? (
        <CheckboxMark
          id={`${base}-other`}
          aria-label={t('decisions.question.otherOption')}
          checked={draft.other}
          disabled={disabled}
          onCheckedChange={(value) => {
            onChange({ ...draft, other: value === true });
          }}
        />
      ) : (
        <RadioMark id={`${base}-other`} value={OTHER} aria-label={t('decisions.question.otherOption')} />
      )}
    </label>
  );
}

/** Preview column: the option under the pointer or focus, else the chosen one, else the first. */
function OptionPreview({ sessionKey, option }: { sessionKey: string; option: QuestionOption }) {
  const t = useT();
  const { Markdown } = useFeatureSlots();
  const { text } = optionDisplay(option.label);
  return (
    <section
      data-slot="option-preview"
      aria-label={t('decisions.question.preview', { label: text })}
      className="flex min-w-0 flex-col gap-1"
    >
      <div className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-2xs">
        <EyeIcon aria-hidden className="size-3 shrink-0" />
        <span>{t('decisions.question.previewTitle')}</span>
        <span className="text-foreground min-w-0 truncate font-medium">{text}</span>
      </div>
      <div className="max-h-72 min-h-0 overflow-auto">
        {option.preview === null ? (
          <p className="text-muted-foreground text-2xs">{t('decisions.question.noPreview')}</p>
        ) : (
          <Markdown text={option.preview} sessionKey={sessionKey} />
        )}
      </div>
    </section>
  );
}

/** "Note for Claude": folded behind a quiet button; open with its label and ×. */
function QuestionNotes({
  base,
  draft,
  open,
  onOpenChange,
  onChange,
}: {
  base: string;
  draft: QuestionDraft;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChange: (draft: QuestionDraft) => void;
}) {
  const t = useT();
  const disabled = useCardDisabled();
  const inputRef = useRef<HTMLInputElement>(null);
  /** Set by "Note for Claude": the field takes the focus once it is there. */
  const focusOnOpen = useRef(false);
  const shown = open || draft.notes !== '';

  useEffect(() => {
    if (!shown || !focusOnOpen.current) return;
    focusOnOpen.current = false;
    inputRef.current?.focus();
  }, [shown]);

  if (!shown) {
    return (
      <Button
        variant="ghost"
        size="sm"
        data-slot="question-add-note"
        disabled={disabled}
        className="text-muted-foreground -ms-1.5 w-fit"
        onClick={() => {
          focusOnOpen.current = true;
          onOpenChange(true);
        }}
      >
        <PlusIcon aria-hidden />
        {t('decisions.question.addNote')}
      </Button>
    );
  }
  const id = `${base}-notes`;
  return (
    <div data-slot="question-notes" className="grid gap-1 pt-0.5">
      <div className="text-muted-foreground flex items-center gap-1.5 text-2xs">
        <MessageSquareTextIcon aria-hidden className="size-3" />
        <Label htmlFor={id} className="text-2xs font-normal">
          {t('decisions.question.notes')}
        </Label>
        <IconButton
          label={t('decisions.question.removeNote')}
          size="icon-xs"
          className="ms-auto"
          disabled={disabled}
          onClick={() => {
            onChange({ ...draft, notes: '' });
            onOpenChange(false);
          }}
        >
          <XIcon aria-hidden />
        </IconButton>
      </div>
      <Input
        ref={inputRef}
        id={id}
        name={id}
        placeholder={t('decisions.question.notesPlaceholder')}
        value={draft.notes}
        maxLength={LIMITS.answerChars}
        disabled={disabled}
        onChange={(event) => {
          onChange({ ...draft, notes: event.target.value });
        }}
      />
    </div>
  );
}

function QuestionBlock({
  sessionKey,
  decisionId,
  index,
  question,
  draft,
  notesOpen,
  onNotesOpenChange,
  onChange,
}: {
  sessionKey: string;
  decisionId: string;
  index: number;
  question: Question;
  draft: QuestionDraft;
  notesOpen: boolean;
  onNotesOpenChange: (open: boolean) => void;
  onChange: (draft: QuestionDraft) => void;
}) {
  const t = useT();
  const disabled = useCardDisabled();
  const base = questionBaseId(decisionId, index);
  const [peek, setPeek] = useState<number | null>(null);
  const shown = previewOptionIndex(question, draft, peek);
  const previewOption = shown === null ? undefined : question.options[shown];
  const otherNumber = question.options.length + 1;

  const rowProps = (optionIndex: number, option: QuestionOption) => {
    const id = optionId(base, optionIndex);
    return {
      id,
      'aria-labelledby': `${id}-label`,
      'aria-describedby': describedBy(id, option),
      onPointerEnter: () => {
        setPeek(optionIndex);
      },
      onFocus: () => {
        setPeek(optionIndex);
      },
    };
  };

  const options = question.multiSelect ? (
    <div role="group" aria-labelledby={`${base}-q`} className="grid gap-1.5">
      {question.options.map((option, optionIndex) => (
        <CheckboxRow
          key={option.label}
          {...rowProps(optionIndex, option)}
          checked={draft.selected.includes(option.label)}
          disabled={disabled}
          onCheckedChange={(value) => {
            const selected =
              value === true
                ? [...draft.selected, option.label]
                : draft.selected.filter((label) => label !== option.label);
            onChange({ ...draft, selected });
          }}
        >
          <OptionText id={optionId(base, optionIndex)} number={optionIndex + 1} option={option} />
          <OptionMark kind="checkbox" />
        </CheckboxRow>
      ))}
      <OtherRow base={base} number={otherNumber} question={question} draft={draft} onChange={onChange} />
    </div>
  ) : (
    <RadioGroup
      aria-labelledby={`${base}-q`}
      value={draft.other ? OTHER : (draft.selected[0] ?? '')}
      disabled={disabled}
      className="gap-1.5"
      onValueChange={(next) => {
        if (next === OTHER) onChange({ ...draft, selected: [], other: true });
        else onChange({ ...draft, selected: [next], other: false });
      }}
    >
      {question.options.map((option, optionIndex) => (
        <RadioRow key={option.label} {...rowProps(optionIndex, option)} value={option.label}>
          <OptionText id={optionId(base, optionIndex)} number={optionIndex + 1} option={option} />
          <OptionMark kind="radio" />
        </RadioRow>
      ))}
      <OtherRow base={base} number={otherNumber} question={question} draft={draft} onChange={onChange} />
    </RadioGroup>
  );

  return (
    <div className="@container">
      <fieldset data-slot="question" className="grid min-w-0 gap-2 pb-1">
        <legend id={`${base}-q`} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 pb-2">
          <span className="text-sm font-semibold text-balance">{question.question}</span>
          {question.multiSelect ? (
            <span className="text-muted-foreground text-2xs">{t('decisions.question.multiSelect')}</span>
          ) : null}
        </legend>
        <div
          className={cn(
            'grid min-w-0 gap-3',
            previewOption !== undefined && '@xl:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]',
          )}
        >
          <div
            className="@container/options grid min-w-0 content-start gap-1.5"
            onPointerLeave={() => {
              setPeek(null);
            }}
            onBlur={(event) => {
              const next = event.relatedTarget;
              if (!(next instanceof Node) || !event.currentTarget.contains(next)) setPeek(null);
            }}
          >
            {options}
            <QuestionNotes
              base={base}
              draft={draft}
              open={notesOpen}
              onOpenChange={onNotesOpenChange}
              onChange={onChange}
            />
          </div>
          {previewOption === undefined ? null : (
            <OptionPreview sessionKey={sessionKey} option={previewOption} />
          )}
        </div>
      </fieldset>
    </div>
  );
}

function emptyCardDraft(questions: readonly Question[]): QuestionCardDraft {
  return { drafts: questions.map(() => EMPTY_DRAFT), notesOpen: questions.map(() => false), active: 0 };
}

/**
 * Question card (AskUserQuestion, F.5). Options are whole rows with a key cap (the digit selects
 * the option while the focus is in the card, outside text fields – selecting never answers),
 * "(Recommended)" as a badge, "Other" as the last row with its text field, the note folded behind
 * "Note for Claude". A question with option previews gets a preview column that follows pointer and
 * focus. Several questions are tabs (header and current answer, tick or "open"); the drafts of all
 * questions are kept per decision (state/decision-drafts.ts), so switching tabs or sessions keeps them. The main button is "Answer" once every
 * question is answered, "Next: <question>" while another one is open (switches the tab, never
 * answers – card-shell: Mod+Enter on another button of the card does nothing), else a disabled
 * "Answer". "Skip" declines.
 */
export function QuestionCard({
  sessionKey,
  decision,
  headerExtra,
}: {
  sessionKey: string;
  decision: QuestionDecision;
  headerExtra?: ReactNode;
}) {
  const t = useT();
  const { questions } = decision;
  const count = questions.length;
  // WP-167: kept per decision (another session or decision shown meanwhile), not in the card.
  const [stored, setStored] = useDecisionDraft(sessionKey, decision.id, 'question');
  const { drafts, notesOpen, active } = stored ?? emptyCardDraft(questions);
  const update = (change: (current: QuestionCardDraft) => Partial<QuestionCardDraft>) => {
    setStored((current) => {
      const base = current ?? emptyCardDraft(questions);
      return { ...base, ...change(base) };
    });
  };
  const setActive = (index: number) => {
    update(() => ({ active: index }));
  };
  const shownIndex = count < 2 ? 0 : active;
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  /** Set by "Next": the new tab takes the focus (the pressed button is gone or renamed). */
  const focusActiveTab = useRef(false);

  useEffect(() => {
    if (!focusActiveTab.current) return;
    focusActiveTab.current = false;
    tabRefs.current[active]?.focus();
  }, [active]);

  const response = buildQuestionAnswer(questions, drafts);
  const answer =
    response === null ? null : () => respondToDecision(sessionKey, decision, { kind: 'question', response });
  const decline = () =>
    respondToDecision(sessionKey, decision, {
      kind: 'question',
      response: { behavior: 'decline', message: '' },
    });
  const primary = questionPrimary(drafts, shownIndex);
  const answeredCount = drafts.filter(isAnswered).length;

  const setDraft = (index: number, draft: QuestionDraft) => {
    update((current) => ({ drafts: current.drafts.map((entry, i) => (i === index ? draft : entry)) }));
  };
  const tabName = (index: number): string => {
    const header = questions[index]?.header ?? '';
    return header === '' ? t('decisions.question.tab', { number: index + 1 }) : header;
  };

  /** Digits pick an option of the shown question (never inside a text field, never an answer). */
  const onCardKeyDown = (event: ReactKeyboardEvent, state: { disabled: boolean }) => {
    if (state.disabled || event.defaultPrevented || event.nativeEvent.isComposing) return;
    const optionIndex = optionIndexOfKey(event);
    if (optionIndex === null) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target !== null && target.closest('input, textarea, select, [contenteditable]') !== null) return;
    const question = questions[shownIndex];
    if (question === undefined) return;
    const draft = drafts[shownIndex] ?? EMPTY_DRAFT;
    const base = questionBaseId(decision.id, shownIndex);
    const option = question.options[optionIndex];
    if (option !== undefined) {
      event.preventDefault();
      setDraft(shownIndex, pickOption(question, draft, option.label));
      document.getElementById(optionId(base, optionIndex))?.focus();
    } else if (optionIndex === question.options.length) {
      event.preventDefault();
      setDraft(
        shownIndex,
        question.multiSelect ? { ...draft, other: true } : { ...draft, selected: [], other: true },
      );
      document.getElementById(otherTextId(base))?.focus();
    }
  };

  const block = (question: Question, index: number) => (
    <QuestionBlock
      key={question.question}
      sessionKey={sessionKey}
      decisionId={decision.id}
      index={index}
      question={question}
      draft={drafts[index] ?? EMPTY_DRAFT}
      notesOpen={notesOpen[index] ?? false}
      onNotesOpenChange={(open) => {
        update((current) => ({
          notesOpen: current.notesOpen.map((entry, i) => (i === index ? open : entry)),
        }));
      }}
      onChange={(draft) => {
        setDraft(index, draft);
      }}
    />
  );

  const body =
    count < 2 ? (
      questions.map((question, index) => block(question, index))
    ) : (
      <Tabs
        data-slot="question-tabs"
        value={String(active)}
        onValueChange={(value) => {
          setActive(Number(value));
        }}
        className="gap-2"
      >
        <TabsList
          aria-label={t('decisions.question.tabs')}
          className="bg-card sticky top-0 z-10 h-8 w-full justify-start gap-2 overflow-x-auto"
        >
          {questions.map((question, index) => {
            const draft = drafts[index] ?? EMPTY_DRAFT;
            const answered = isAnswered(draft);
            const answers = draftAnswers(question, draft);
            const { shown, more } = answerSummary(answers);
            const label = tabName(index);
            const value = !answered
              ? t('decisions.question.open')
              : more === 0
                ? shown.join(', ')
                : t('decisions.question.answersMore', { answers: shown.join(', '), count: more });
            return (
              <TabsTrigger
                key={question.question}
                ref={(element) => {
                  tabRefs.current[index] = element;
                }}
                value={String(index)}
                data-answered={answered ? 'true' : 'false'}
                aria-label={
                  answered
                    ? t('decisions.question.tabAnswered', { label, answer: answers.join(', ') })
                    : t('decisions.question.tabOpen', { label })
                }
                className="h-8 px-1"
              >
                {answered ? (
                  <CheckIcon aria-hidden className="text-success size-3" />
                ) : (
                  <span aria-hidden className="bg-status-waiting size-1.5 shrink-0 rounded-full" />
                )}
                <span>{label}</span>
                <span className="text-muted-foreground max-w-44 truncate font-normal">{value}</span>
              </TabsTrigger>
            );
          })}
        </TabsList>
        {questions.map((question, index) => (
          <TabsContent key={question.question} value={String(index)}>
            {block(question, index)}
          </TabsContent>
        ))}
      </Tabs>
    );

  const header = questions[0]?.header ?? '';
  const title =
    count === 1 && header !== '' ? (
      <>
        {t('decisions.question.title', { count })}
        <Badge variant="outline" className="ms-2 align-middle">
          {header}
        </Badge>
      </>
    ) : (
      t('decisions.question.title', { count })
    );

  return (
    <DecisionCardShell
      sessionKey={sessionKey}
      decision={decision}
      title={title}
      headerExtra={headerExtra}
      primary={answer}
      onCardKeyDown={onCardKeyDown}
      actions={
        <>
          {primary.kind === 'next' ? (
            <Button
              size="sm"
              data-slot="question-next"
              onClick={() => {
                focusActiveTab.current = true;
                setActive(primary.index);
              }}
            >
              {t('decisions.question.nextTo', { label: tabName(primary.index) })}
              <ArrowRightIcon aria-hidden />
            </Button>
          ) : (
            <DecisionAction
              data-action="answer"
              disabled={answer === null}
              onAnswer={answer ?? (() => Promise.resolve(false))}
            >
              {t('decisions.question.answer')}
              <AnswerKeys />
            </DecisionAction>
          )}
          <DecisionAction variant="outline" data-action="decline" onAnswer={decline}>
            {t('decisions.question.decline')}
          </DecisionAction>
          {count < 2 ? null : (
            <span
              data-slot="question-progress"
              className={cn(
                'ms-auto inline-flex items-center gap-1 text-2xs',
                answeredCount === count ? 'text-success' : 'text-muted-foreground',
              )}
            >
              {answeredCount === count ? <CheckIcon aria-hidden className="size-3" /> : null}
              {t('decisions.question.progress', { answered: answeredCount, count })}
            </span>
          )}
        </>
      }
    >
      {body}
    </DecisionCardShell>
  );
}
