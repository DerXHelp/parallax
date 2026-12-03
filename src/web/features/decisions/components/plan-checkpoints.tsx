import {
  CheckIcon,
  ChevronRightIcon,
  CircleHelpIcon,
  ListChecksIcon,
  SignpostIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from 'lucide-react';
import { useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { LIMITS } from '@shared/common';
import type { PlanAnnotation } from '@shared/model';
import { useT } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { clipText } from '@web/lib/plain-text';
import {
  CHECKPOINT_GROUPS,
  checkpointAnswers,
  type CheckpointGroup,
  type PlanCheckpoint,
  type PlanCheckpoints,
} from '@web/lib/plan-checkpoints';
import { Input } from '@web/ui/input';
import { setCheckpointsOpen, useCheckpointsOpen } from '../state/bar-store';

/**
 * WP-140 §3 (ADR-292): the checkpoints of a plan – the block "Checkpoints" above the plan in the tab
 * (groups "To decide", "Open questions", "Risks"; a click shows the place in the plan; an open
 * question of the open version takes an answer, which becomes a comment on the question's block;
 * folded or not per window) and the summary "1 decision · 2 open questions · 1 risk" (card, folded
 * block). Nothing here holds back the approval.
 */

type Translate = ReturnType<typeof useT>;

const GROUP_ICON: Readonly<Record<CheckpointGroup, LucideIcon>> = {
  decisions: SignpostIcon,
  questions: CircleHelpIcon,
  risks: TriangleAlertIcon,
};

const GROUP_TONE: Readonly<Record<CheckpointGroup, string>> = {
  decisions: 'text-info',
  questions: 'text-warning',
  risks: 'text-destructive',
};

/** Longest question named in the label of its answer field. */
const LABEL_QUESTION_CHARS = 80;

/** Answered open questions (a comment on their block). */
function answeredCount(checkpoints: PlanCheckpoints, annotations: readonly PlanAnnotation[]): number {
  return checkpoints.entries.filter(
    (entry) => entry.group === 'questions' && checkpointAnswers(annotations, entry).length > 0,
  ).length;
}

/** "1 decision · 1 of 2 questions answered · 1 risk". */
export function checkpointSummary(
  checkpoints: PlanCheckpoints,
  annotations: readonly PlanAnnotation[],
  t: Translate,
): string {
  const { counts } = checkpoints;
  const parts: string[] = [];
  if (counts.decisions > 0)
    parts.push(t('decisions.checkpoints.count.decisions', { count: counts.decisions }));
  if (counts.questions > 0) {
    const answered = answeredCount(checkpoints, annotations);
    parts.push(
      answered === 0
        ? t('decisions.checkpoints.count.questions', { count: counts.questions })
        : t('decisions.checkpoints.count.questionsAnswered', { count: counts.questions, answered }),
    );
  }
  if (counts.risks > 0) parts.push(t('decisions.checkpoints.count.risks', { count: counts.risks }));
  return parts.join(' · ');
}

/** The summary in the card of the bar (instead of the plan's first paragraph). */
export function CheckpointSummary({
  checkpoints,
  annotations,
}: {
  checkpoints: PlanCheckpoints;
  annotations: readonly PlanAnnotation[];
}) {
  const t = useT();
  return (
    <p
      data-slot="plan-checkpoint-summary"
      className="text-muted-foreground flex items-center gap-1.5 text-xs"
    >
      <ListChecksIcon aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">{checkpointSummary(checkpoints, annotations, t)}</span>
    </p>
  );
}

function AnswerField({
  checkpoint,
  full,
  hintId,
  onAnswer,
}: {
  checkpoint: PlanCheckpoint;
  full: boolean;
  hintId: string;
  onAnswer: (checkpoint: PlanCheckpoint, answer: string) => void;
}) {
  const t = useT();
  const [value, setValue] = useState('');
  // The comment is "Answer: …" – the answer gets what is left of the limit.
  const maxLength =
    LIMITS.planAnnotationChars - t('decisions.checkpoints.answerComment', { answer: '' }).length;
  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      const answer = value.trim();
      if (answer === '' || full) return;
      onAnswer(checkpoint, answer);
      setValue('');
    } else if (event.key === 'Escape' && value !== '') {
      // Clears the field (the panel keeps Escape only while the field is empty).
      event.preventDefault();
      event.stopPropagation();
      setValue('');
    }
  };
  return (
    <Input
      data-slot="plan-checkpoint-answer-field"
      value={value}
      maxLength={maxLength}
      disabled={full}
      aria-label={t('decisions.checkpoints.answerLabel', {
        question: clipText(checkpoint.text, LABEL_QUESTION_CHARS),
      })}
      aria-describedby={hintId}
      placeholder={t('decisions.checkpoints.answerPlaceholder')}
      title={
        full
          ? t('decisions.annotations.full', { max: LIMITS.planAnnotations })
          : t('decisions.checkpoints.answerHint')
      }
      className="h-6 px-1.5 text-xs"
      onChange={(event) => {
        setValue(event.target.value);
      }}
      onKeyDown={onKeyDown}
    />
  );
}

function CheckpointItem({
  checkpoint,
  annotations,
  editable,
  full,
  hintId,
  onJump,
  onAnswer,
}: {
  checkpoint: PlanCheckpoint;
  annotations: readonly PlanAnnotation[];
  editable: boolean;
  full: boolean;
  hintId: string;
  onJump: (block: number) => void;
  onAnswer: (checkpoint: PlanCheckpoint, answer: string) => void;
}) {
  const t = useT();
  const question = checkpoint.group === 'questions';
  const answers = question ? checkpointAnswers(annotations, checkpoint) : [];
  return (
    <li
      data-slot="plan-checkpoint"
      data-group={checkpoint.group}
      data-block={checkpoint.block}
      data-answered={answers.length > 0 ? 'true' : undefined}
      className="grid min-w-0 gap-1"
    >
      <button
        type="button"
        data-action="checkpoint-jump"
        title={t('decisions.checkpoints.jump')}
        className="focus-visible:ring-ring line-clamp-2 min-w-0 rounded-sm text-left break-words outline-none hover:underline focus-visible:ring-2"
        onClick={() => {
          onJump(checkpoint.block);
        }}
      >
        {checkpoint.text}
      </button>
      {!question ? null : answers.length > 0 ? (
        answers.map((answer) => (
          <p
            key={answer.id}
            data-slot="plan-checkpoint-answer"
            className="text-success flex min-w-0 items-start gap-1 text-2xs"
          >
            <CheckIcon aria-hidden className="mt-px size-3 shrink-0" />
            <span className="sr-only">{t('decisions.checkpoints.answered')}</span>
            <span className="text-foreground min-w-0 break-words whitespace-pre-wrap">
              {answer.comment.trim()}
            </span>
          </p>
        ))
      ) : editable ? (
        <AnswerField checkpoint={checkpoint} full={full} hintId={hintId} onAnswer={onAnswer} />
      ) : (
        <p className="text-muted-foreground text-2xs">{t('decisions.checkpoints.unanswered')}</p>
      )}
    </li>
  );
}

/**
 * The block "Checkpoints" above the plan. `onAnswer` null = read-only (an answered version: its
 * answers show, open questions say "Not answered").
 */
export function PlanCheckpointsBlock({
  checkpoints,
  annotations,
  full,
  onJump,
  onAnswer,
}: {
  checkpoints: PlanCheckpoints;
  annotations: readonly PlanAnnotation[];
  /** The plan holds the most annotations allowed (no new answer). */
  full: boolean;
  onJump: (block: number) => void;
  onAnswer: ((block: number, answer: string) => void) | null;
}) {
  const t = useT();
  const open = useCheckpointsOpen();
  const titleId = useId();
  const listId = useId();
  const hintId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const groups = useMemo(
    () =>
      CHECKPOINT_GROUPS.map((group) => ({
        group,
        entries: checkpoints.entries.filter((entry) => entry.group === group),
      })).filter((part) => part.entries.length > 0),
    [checkpoints],
  );
  const answer = (checkpoint: PlanCheckpoint, text: string) => {
    if (onAnswer === null) return;
    onAnswer(checkpoint.block, text);
    // The field goes away with the answer: on to the next open question (else the answered one).
    requestAnimationFrame(() => {
      const list = listRef.current;
      if (list === null) return;
      const next = [
        ...list.querySelectorAll<HTMLElement>('[data-slot="plan-checkpoint"][data-group="questions"]'),
      ]
        .filter((item) => Number(item.dataset.block) > checkpoint.block)
        .map((item) => item.querySelector<HTMLInputElement>('[data-slot="plan-checkpoint-answer-field"]'))
        .find((field) => field !== null);
      const own = list.querySelector<HTMLElement>(
        `[data-slot="plan-checkpoint"][data-block="${String(checkpoint.block)}"] [data-action="checkpoint-jump"]`,
      );
      (next ?? own)?.focus();
    });
  };
  return (
    <section
      data-slot="plan-checkpoints"
      aria-labelledby={titleId}
      className="bg-muted/30 mb-3 grid gap-2 rounded-md border p-2"
    >
      <h3 id={titleId} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium">
        <button
          type="button"
          data-action="toggle-checkpoints"
          className="focus-visible:ring-ring inline-flex items-center gap-1 rounded-sm text-left outline-none focus-visible:ring-2"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          title={open ? t('decisions.checkpoints.collapse') : t('decisions.checkpoints.expand')}
          onClick={() => {
            setCheckpointsOpen(!open);
          }}
        >
          <ChevronRightIcon
            aria-hidden
            className={cn('size-3 shrink-0 transition-transform', open && 'rotate-90')}
          />
          <ListChecksIcon aria-hidden className="size-3.5 shrink-0" />
          {t('decisions.checkpoints.title')}
        </button>
        <span data-slot="plan-checkpoints-summary" className="text-muted-foreground text-2xs font-normal">
          {checkpointSummary(checkpoints, annotations, t)}
        </span>
      </h3>
      {open ? (
        <div id={listId} ref={listRef} className="grid gap-2.5">
          {onAnswer === null ? null : (
            <p id={hintId} className="sr-only">
              {t('decisions.checkpoints.answerHint')}
            </p>
          )}
          {groups.map(({ group, entries }) => {
            const Icon = GROUP_ICON[group];
            return (
              <div key={group} data-slot="plan-checkpoint-group" data-group={group} className="grid gap-1">
                <h4 className="text-muted-foreground flex items-center gap-1.5 text-2xs font-medium">
                  <Icon aria-hidden className={cn('size-3.5 shrink-0', GROUP_TONE[group])} />
                  {t(`decisions.checkpoints.groups.${group}`)}
                </h4>
                <ol className="grid list-none gap-1.5 pl-5 text-xs">
                  {entries.map((checkpoint) => (
                    <CheckpointItem
                      key={checkpoint.block}
                      checkpoint={checkpoint}
                      annotations={annotations}
                      editable={onAnswer !== null}
                      full={full}
                      hintId={hintId}
                      onJump={onJump}
                      onAnswer={answer}
                    />
                  ))}
                </ol>
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
