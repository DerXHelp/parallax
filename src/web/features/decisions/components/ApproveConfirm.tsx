import { MessageSquareTextIcon, TriangleAlertIcon } from 'lucide-react';
import {
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { LIMITS } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import type { PlanDecision } from '@shared/model';
import { useI18n } from '@web/i18n';
import { planWithHints } from '@web/lib/plan-feedback';
import { Alert } from '@web/ui/alert';
import { Button } from '@web/ui/button';
import { Popover, PopoverAnchor, PopoverContent } from '@web/ui/popover';
import { useDraft } from '../../composer/state/drafts';
import {
  approvePlan,
  approveReporting,
  approveWithHints,
  needsApproveConfirm,
  type ApproveChoice,
} from '../lib/approve';
import type { RespondResult } from '../lib/respond';
import { revisePlanReporting, usePlanFeedback } from '../lib/revise';
import { useOpenPlanComment, usePlanAnnotations, usePlanAnnotationsToSend } from '../state/annotations';
import { useCardDisabled, useCardRespond, type CardAnswer } from './card-shell';

/**
 * WP-140 §1 (ADR-290): "Implement" with something unsent – annotations of the open version in this
 * window (made in the card, inline or in the plan tab: one list per decision) or text in the
 * composer – asks first, in a popover at the button (non-modal, never on its own). It names what
 * is unsent (icon and text) and offers:
 * - "Keep planning with N annotations" (first, gets the focus: the same answer as "Keep planning"),
 * - "Implement with notes · mode" (the chosen mode and fresh flag; the plan plus the notes as
 *   `editedPlan`; disabled with a hint when longer than `LIMITS.planChars`),
 * - "Discard and implement" (the answer of before: the server drops the annotations, the composer
 *   keeps its text).
 * WP-167: a comment still open in the plan's editor counts too; the first two save it and take it along.
 * A held Enter (key repeat of the Mod+Enter that opened it) never chooses anything.
 * Escape or a click elsewhere closes it without an answer; failures show in it (`role="alert"`).
 * Answers run through the card's guard (disabled while sending or offline).
 */

export interface ApproveGuard {
  /** The confirmation is open. */
  open: boolean;
  setOpen: (open: boolean) => void;
  /** Something would stay unsent (reactive; the button then announces the popup). */
  pending: boolean;
  /**
   * The main action (button and Mod+Enter): the confirmation when needed (`false`, nothing sent –
   * the card does not enter its sending state), else the answer.
   */
  request: CardAnswer;
}

/** The guard of the live card's "Implement" (`choice` null = no mode offered). */
export function useApproveGuard(
  sessionKey: string,
  decision: PlanDecision,
  choice: ApproveChoice | null,
): ApproveGuard {
  const [open, setOpen] = useState(false);
  const annotations = usePlanAnnotations(decision).length;
  const draft = useDraft(sessionKey);
  const openComment = useOpenPlanComment(decision);
  const pending = decision.state === 'open' && (annotations > 0 || openComment || draft.trim() !== '');
  const request: CardAnswer = () => {
    if (choice === null) return false;
    // Read now, not from the last render: the answer must see what this window holds right now.
    if (needsApproveConfirm(sessionKey, decision)) {
      setOpen(true);
      return false;
    }
    return approvePlan(sessionKey, decision, choice)();
  };
  return { open, setOpen, pending, request };
}

function UnsentLine({ children }: { children: ReactNode }) {
  return (
    <li className="flex items-start gap-1.5">
      <TriangleAlertIcon aria-hidden className="text-warning mt-0.5 size-3.5 shrink-0" />
      <span>{children}</span>
    </li>
  );
}

function ConfirmContent({
  sessionKey,
  decision,
  choice,
  headingId,
}: {
  sessionKey: string;
  decision: PlanDecision;
  choice: ApproveChoice;
  headingId: string;
}) {
  const { t, tError, format } = useI18n();
  const respond = useCardRespond();
  const disabled = useCardDisabled();
  const saved = usePlanAnnotations(decision).length;
  const openComment = useOpenPlanComment(decision);
  // With the comment still open in the plan's editor: the answers take it along.
  const annotations = usePlanAnnotationsToSend(decision);
  const draft = useDraft(sessionKey);
  const feedback = usePlanFeedback(sessionKey, decision);
  const [error, setError] = useState<ErrorPayload | null>(null);
  const count = annotations.length;
  const hasText = draft.trim() !== '';
  // Only while the confirmation is open (Radix unmounts the content when it closes).
  const hintsLength = useMemo(
    () => planWithHints(decision.plan, annotations, draft, t).length,
    [annotations, decision.plan, draft, t],
  );
  const hintsTooLong = hintsLength > LIMITS.planChars;
  const modeLabel = t(`shell.permissionMode.${choice.mode}`);

  const run = (action: () => Promise<RespondResult>) => {
    setError(null);
    respond(async () => {
      const result = await action();
      if (!result.ok && result.error.code !== 'DECISION_ALREADY_RESOLVED') setError(result.error);
      return result.ok;
    });
  };

  return (
    <div className="grid gap-2.5">
      <p id={headingId} className="text-ui font-semibold">
        {t('decisions.confirm.title')}
      </p>
      <ul className="grid gap-1 text-xs" data-slot="plan-approve-unsent">
        {saved > 0 ? <UnsentLine>{t('decisions.confirm.annotations', { count: saved })}</UnsentLine> : null}
        {openComment ? <UnsentLine>{t('decisions.confirm.openComment')}</UnsentLine> : null}
        {hasText ? <UnsentLine>{t('decisions.confirm.draft')}</UnsentLine> : null}
      </ul>
      {error === null ? null : (
        <Alert tone="error" title={t('decisions.confirm.failed')}>
          {tError(error)}
        </Alert>
      )}
      <div className="grid gap-1">
        <Button
          size="sm"
          data-action="confirm-revise"
          className="justify-start"
          disabled={disabled || !feedback.ready}
          onClick={() => {
            run(() => revisePlanReporting(sessionKey, decision, t));
          }}
        >
          <MessageSquareTextIcon aria-hidden />
          {count > 0
            ? t('decisions.confirm.keepPlanning', { count })
            : t('decisions.confirm.keepPlanningText')}
        </Button>
        {feedback.tooLong ? (
          <p className="text-destructive text-2xs">
            {t('decisions.annotations.tooLong', {
              length: format.number(feedback.length),
              max: format.number(LIMITS.planFeedbackChars),
            })}
          </p>
        ) : null}
      </div>
      <div className="grid gap-1">
        <Button
          size="sm"
          variant="outline"
          data-action="confirm-approve-hints"
          className="justify-start"
          disabled={disabled || hintsTooLong}
          onClick={() => {
            run(() => approveWithHints(sessionKey, decision, choice, t));
          }}
        >
          {t(choice.fresh ? 'decisions.confirm.approveHintsFresh' : 'decisions.confirm.approveHints', {
            mode: modeLabel,
          })}
        </Button>
        <p className={hintsTooLong ? 'text-destructive text-2xs' : 'text-muted-foreground text-2xs'}>
          {hintsTooLong
            ? t('decisions.confirm.hintsTooLong', {
                length: format.number(hintsLength),
                max: format.number(LIMITS.planChars),
              })
            : t('decisions.confirm.approveHintsHint')}
        </p>
      </div>
      <div className="grid gap-1">
        <Button
          size="sm"
          variant="ghost"
          data-action="confirm-approve-discard"
          className="justify-start"
          disabled={disabled}
          onClick={() => {
            run(() => approveReporting(sessionKey, decision, choice, null));
          }}
        >
          {count > 0 ? t('decisions.confirm.discard') : t('decisions.confirm.discardText')}
        </Button>
        <p className="text-muted-foreground text-2xs">
          {count > 0 ? t('decisions.confirm.discardHint') : t('decisions.confirm.discardTextHint')}
        </p>
      </div>
    </div>
  );
}

/**
 * The popover around the split button (its anchor). Escape returns the focus to "Implement"; a
 * click elsewhere leaves it where the user clicked.
 */
export function ApproveConfirmPopover({
  sessionKey,
  decision,
  choice,
  guard,
  children,
}: {
  sessionKey: string;
  decision: PlanDecision;
  choice: ApproveChoice;
  guard: ApproveGuard;
  children: ReactNode;
}) {
  const headingId = useId();
  const anchorRef = useRef<HTMLSpanElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const closedByEscape = useRef(false);
  const ignoreHeldEnter = (event: ReactKeyboardEvent) => {
    if (event.key !== 'Enter' || !event.repeat) return;
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <Popover open={guard.open} onOpenChange={guard.setOpen} modal={false}>
      <PopoverAnchor asChild>
        <span ref={anchorRef} className="inline-flex">
          {children}
        </span>
      </PopoverAnchor>
      <PopoverContent
        side="top"
        align="start"
        data-slot="plan-approve-confirm"
        aria-labelledby={headingId}
        className="w-80"
        ref={contentRef}
        onKeyDownCapture={ignoreHeldEnter}
        onOpenAutoFocus={(event) => {
          // The first choice that can answer ("Keep planning…" unless it is too long) – never the
          // container, so Tab and Enter work at once.
          event.preventDefault();
          contentRef.current
            ?.querySelector<HTMLButtonElement>('[data-action^="confirm-"]:not(:disabled)')
            ?.focus();
        }}
        onEscapeKeyDown={() => {
          closedByEscape.current = true;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!closedByEscape.current) return;
          closedByEscape.current = false;
          anchorRef.current?.querySelector<HTMLElement>('[data-action="approve"]')?.focus();
        }}
      >
        <ConfirmContent sessionKey={sessionKey} decision={decision} choice={choice} headingId={headingId} />
      </PopoverContent>
    </Popover>
  );
}
