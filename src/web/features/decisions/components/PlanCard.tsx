import { MessageSquareTextIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { LIMITS } from '@shared/common';
import type { PlanDecision } from '@shared/model';
import { useI18n, useT } from '@web/i18n';
import { Button } from '@web/ui/button';
import { requestComposerFocus } from '../../composer/state/focus';
import { planSummary, planTitle } from '../lib/plan';
import { usePlanLineStats } from '../lib/plan-changes';
import { usePlanNavigation } from '../lib/plan-navigation';
import { revisePlan, usePlanFeedback } from '../lib/revise';
import { usePlanAnnotations } from '../state/annotations';
import { useApproveGuard } from './ApproveConfirm';
import { DecisionAction, DecisionCardShell } from './card-shell';
import { AnnotationCount, OpenPlanAnnotations } from './plan-annotations';
import { PlanChangeStats } from './plan-changes';
import { CheckpointSummary } from './plan-checkpoints';
import { CardReviewButton, openPlanReview, PlanReviewCardStatus, useRememberPlanReview } from './plan-review';
import {
  ApproveSplit,
  FreshContextAlert,
  OpenPlanButton,
  PlanContextGauge,
  useApproveChoice,
} from './plan-parts';

/**
 * Plan card in the bar (Plan "Plan-Modus & Plan-Freigabe"):
 * `Plan v2 bereit · [Umsetzen ▾] [Weiter planen] [Plan öffnen] · Kontext 78 %`.
 * "Implement" sends only the chosen mode (C.4); "Keep planning" sends the composer text as
 * feedback (deny + message, F.6) or – without text – moves the focus into the composer and makes
 * this plan the composer's Enter target (R2W-01). Its label never changes with the draft (R2W-16:
 * the buttons to its right do not move while the user types); "…with feedback" is the composer's.
 * WP-93: the plan's annotations go along (lib/revise.ts) and their number stands on the button.
 * WP-140 §1: with unsent annotations or composer text "Implement" asks first (ApproveConfirm).
 * WP-140 §2: "+N −M to v(n−1)" (lines) in the header when the decision carries v(n−1).
 * WP-140 §3: a plan with checkpoints shows "1 decision · 2 open questions · 1 risk" instead of its
 * first paragraph.
 * WP-141 (ADR-294): the state of the plan review in the summary row (a click opens the plan tab) and a
 * small "Review plan" next to "Open plan"; open findings are suggestions, never "unsent".
 */
export function PlanCard({
  sessionKey,
  decision,
  headerExtra,
}: {
  sessionKey: string;
  decision: PlanDecision;
  headerExtra?: ReactNode;
}) {
  const t = useT();
  const { format } = useI18n();
  const [choice, setChoice] = useApproveChoice(decision.approveModes);
  const [inlineOpen, setInlineOpen] = useState(false);
  const title = planTitle(decision.plan);
  const titleSuffix = title === null ? null : ` · ${title}`;
  // WP-140 §3: the checkpoints (answered questions count) instead of the first paragraph.
  const checkpoints = usePlanNavigation(decision.plan)?.checkpoints ?? null;
  const hasCheckpoints = checkpoints !== null && checkpoints.entries.length > 0;
  const annotations = usePlanAnnotations(decision);
  const summary = hasCheckpoints ? null : planSummary(decision.plan);
  const feedback = usePlanFeedback(sessionKey, decision);
  // WP-140 §1: "Implement" (button and Mod+Enter) asks first when something would stay unsent.
  const guard = useApproveGuard(sessionKey, decision, choice);
  const stats = usePlanLineStats(decision.previousVersionPlan, decision.plan);
  useRememberPlanReview(sessionKey, decision);

  const revise = () => revisePlan(sessionKey, decision, t);
  const summaryRow =
    checkpoints !== null && hasCheckpoints ? (
      <CheckpointSummary checkpoints={checkpoints} annotations={annotations} />
    ) : summary === null ? null : (
      <p className="text-muted-foreground line-clamp-2 text-xs">{summary}</p>
    );

  return (
    <DecisionCardShell
      sessionKey={sessionKey}
      decision={decision}
      title={
        <>
          {t('decisions.plan.ready', { version: decision.version })}
          {titleSuffix === null ? null : (
            <span className="text-muted-foreground font-normal">{titleSuffix}</span>
          )}
        </>
      }
      headerExtra={
        <>
          {stats === null || decision.version <= 1 ? null : (
            <PlanChangeStats stats={stats} version={decision.version - 1} />
          )}
          <PlanContextGauge sessionKey={sessionKey} />
          {headerExtra}
        </>
      }
      primary={choice === null ? null : guard.request}
      actions={
        <>
          {choice === null ? null : (
            <ApproveSplit
              sessionKey={sessionKey}
              decision={decision}
              choice={choice}
              onChoiceChange={setChoice}
              label={(modeLabel, fresh) =>
                t(fresh ? 'decisions.plan.approveFresh' : 'decisions.plan.approve', { mode: modeLabel })
              }
              guard={guard}
            />
          )}
          {feedback.ready ? (
            <DecisionAction
              variant="outline"
              data-action="revise"
              title={
                feedback.count > 0
                  ? t('decisions.annotations.sendHint')
                  : t('decisions.plan.keepPlanningSendHint')
              }
              onAnswer={revise}
            >
              <MessageSquareTextIcon aria-hidden />
              {t('decisions.plan.keepPlanning')}
              <AnnotationCount count={feedback.count} />
            </DecisionAction>
          ) : (
            <Button
              variant="outline"
              size="sm"
              data-action="keep-planning"
              title={t('decisions.plan.keepPlanningHint')}
              onClick={() => {
                requestComposerFocus(sessionKey, decision.id);
              }}
            >
              <MessageSquareTextIcon aria-hidden />
              {t('decisions.plan.keepPlanning')}
              <AnnotationCount count={feedback.count} />
            </Button>
          )}
          <OpenPlanButton
            sessionKey={sessionKey}
            decision={decision}
            inlineOpen={inlineOpen}
            onInlineToggle={() => {
              setInlineOpen((open) => !open);
            }}
          />
          <CardReviewButton sessionKey={sessionKey} decision={decision} />
        </>
      }
    >
      {decision.review === null ? (
        summaryRow
      ) : (
        <div className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-0.5">
          <div className="min-w-0 flex-1">{summaryRow}</div>
          <PlanReviewCardStatus
            decision={decision}
            onOpen={() => {
              openPlanReview(sessionKey, decision, () => {
                setInlineOpen(true);
              });
            }}
          />
        </div>
      )}
      {feedback.tooLong ? (
        <p role="alert" data-slot="plan-feedback-too-long" className="text-destructive text-2xs">
          {t('decisions.annotations.tooLong', {
            length: format.number(feedback.length),
            max: format.number(LIMITS.planFeedbackChars),
          })}
        </p>
      ) : null}
      <FreshContextAlert sessionKey={sessionKey} decision={decision} />
      {inlineOpen ? (
        <div
          data-slot="plan-inline"
          className="bg-background/60 mt-1 max-h-[30vh] overflow-auto rounded-md border p-2"
        >
          <OpenPlanAnnotations sessionKey={sessionKey} decision={decision} inline />
        </div>
      ) : null}
    </DecisionCardShell>
  );
}
