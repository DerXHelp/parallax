import { ArchiveIcon, ListChecksIcon, SendHorizontalIcon } from 'lucide-react';
import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import type { ErrorPayload } from '@shared/errors';
import { useI18n } from '@web/i18n';
import { Alert } from '@web/ui/alert';
import { Button } from '@web/ui/button';
import { ParallaxBadge } from '@web/ui/parallax-badge';
import { sendGuardTitle, type AnswerCounts, type SendGuardVariant } from '../lib/text-question-answers';

/**
 * WP-159 (ADR-312, docs/wp/WP-159.md §3.5): the content of the send guard – a popover at the send
 * button (non-modal, like the confirmation at "Implement"; the composer holds the popover and its
 * anchor). It names what is open and offers, per variant:
 * - `answered`: "Send with answers" (first; the unanswered ones go along under "Not answered yet") and
 *   "Review answers";
 * - `unanswered`: "Review answers" (first, focuses the first unanswered question) and "Send anyway";
 * - `command` (never mixed into the answers): "Send answers first" (the answers, then the command
 *   queued), "Review answers", "Send anyway";
 * - `exit`: "Archive" (first, Enter) and "Review answers".
 * The first choice gets the focus. A held Enter (key repeat) never chooses anything; Escape or a click
 * elsewhere closes without sending; failures show here (`role="alert"`).
 */

export interface SendGuardContentProps {
  headingId: string;
  variant: SendGuardVariant;
  counts: AnswerCounts;
  /** The answers would make the message too long: the hint, and the choices that send them are off. */
  tooLong: string | null;
  /** A choice is on its way (the buttons wait). */
  busy: boolean;
  error: ErrorPayload | null;
  onSendWithAnswers: () => void;
  onAnswersFirst: () => void;
  onSendAnyway: () => void;
  onReview: () => void;
  onArchive: () => void;
}

interface Choice {
  action: string;
  label: string;
  run: () => void;
  icon?: typeof SendHorizontalIcon;
  disabled?: boolean;
}

export function SendGuardContent({
  headingId,
  variant,
  counts,
  tooLong,
  busy,
  error,
  onSendWithAnswers,
  onAnswersFirst,
  onSendAnyway,
  onReview,
  onArchive,
}: SendGuardContentProps) {
  const { t, tError } = useI18n();
  const rootRef = useRef<HTMLDivElement>(null);

  // The first choice that can act gets the focus – also when this chunk arrives after the opening.
  useLayoutEffect(() => {
    rootRef.current?.querySelector<HTMLButtonElement>('[data-action^="guard-"]:not(:disabled)')?.focus();
  }, []);

  const review: Choice = {
    action: 'guard-review',
    label: t('composer.textQuestions.guard.review'),
    run: onReview,
    icon: ListChecksIcon,
  };
  const anyway: Choice = {
    action: 'guard-send-anyway',
    label: t('composer.textQuestions.guard.sendAnyway'),
    run: onSendAnyway,
  };
  let choices: Choice[];
  let description: string;
  switch (variant) {
    case 'answered':
      description = t('composer.textQuestions.guard.answered');
      choices = [
        {
          action: 'guard-send-answers',
          label: t('composer.textQuestions.guard.sendWithAnswers'),
          run: onSendWithAnswers,
          icon: SendHorizontalIcon,
          disabled: tooLong !== null,
        },
        review,
        ...(tooLong === null ? [] : [anyway]),
      ];
      break;
    case 'unanswered':
      description = t('composer.textQuestions.guard.unanswered');
      choices = [review, anyway];
      break;
    case 'command':
      description = t('composer.textQuestions.guard.command');
      choices =
        counts.sendable > 0
          ? [
              {
                action: 'guard-answers-first',
                label: t('composer.textQuestions.guard.answersFirst'),
                run: onAnswersFirst,
                icon: SendHorizontalIcon,
                disabled: tooLong !== null,
              },
              review,
              anyway,
            ]
          : [review, anyway];
      break;
    case 'exit':
      description = t('composer.textQuestions.guard.exit');
      choices = [
        {
          action: 'guard-archive',
          label: t('composer.textQuestions.guard.archive'),
          run: onArchive,
          icon: ArchiveIcon,
        },
        review,
      ];
      break;
  }

  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    // A held Enter (from the message field) must not pick a choice: only a fresh key press counts.
    if (event.key === 'Enter' && event.repeat) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  return (
    <div
      ref={rootRef}
      data-slot="text-questions-guard"
      data-variant={variant}
      className="grid gap-2.5"
      onKeyDownCapture={onKeyDownCapture}
    >
      <div className="grid gap-1">
        <ParallaxBadge className="justify-self-start" />
        <p id={headingId} className="text-ui font-semibold">
          {sendGuardTitle(counts, t)}
        </p>
        <p className="text-muted-foreground text-xs">{description}</p>
      </div>
      {tooLong === null ? null : <p className="text-destructive text-2xs">{tooLong}</p>}
      {error === null ? null : (
        <Alert tone="error" title={t('composer.textQuestions.guard.failed')}>
          {tError(error)}
        </Alert>
      )}
      <div className="grid gap-1">
        {choices.map((choice, index) => {
          const Icon = choice.icon;
          return (
            <Button
              key={choice.action}
              size="sm"
              variant={index === 0 ? 'default' : index === 1 ? 'outline' : 'ghost'}
              data-action={choice.action}
              className="justify-start"
              disabled={busy || choice.disabled === true}
              onClick={choice.run}
            >
              {Icon === undefined ? null : <Icon aria-hidden />}
              {choice.label}
            </Button>
          );
        })}
      </div>
    </div>
  );
}
