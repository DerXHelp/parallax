import {
  CheckIcon,
  ChevronRightIcon,
  CopyPlusIcon,
  MessageSquareIcon,
  MessageSquareTextIcon,
  ReplaceIcon,
  StrikethroughIcon,
} from 'lucide-react';
import { useId, useMemo, useState, type ReactNode } from 'react';
import { LIMITS } from '@shared/common';
import type { PlanAnnotation, PlanDecision, PlanReview } from '@shared/model';
import { useI18n, useT } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { newAnnotationId } from '@web/lib/ids';
import { splitPlanBlocks } from '@web/lib/plan-blocks';
import {
  carryAnchor,
  carryOf,
  isCarried,
  type AnnotationCarry,
  type CarryStatus,
} from '@web/lib/plan-compare';
import { annotationLines, sortAnnotations, struckSectionEnd } from '@web/lib/plan-feedback';
import type { TextQuote } from '@web/lib/text-anchor';
import { useFeatureSlots } from '@web/shell/slots';
import { useSessionFeature } from '@web/state/hosts';
import { Badge, type BadgeProps } from '@web/ui/badge';
import { Button } from '@web/ui/button';
import { usePlanChanges, type PlanReveal } from '../lib/plan-changes';
import { hasPlanNavigation, usePlanNavigation } from '../lib/plan-navigation';
import { revisePlan, usePlanFeedback } from '../lib/revise';
import { getPlanAnnotations, savePlanAnnotations, usePlanAnnotations } from '../state/annotations';
import { ReplacementLine } from './annotation-parts';
import { usePlanVersionAnnotations } from '../state/plan-data';
import { FeedbackPreview } from './FeedbackPreview';
import { PlanAnnotator } from './PlanAnnotator';
import { ReviewPlanBarButton, usePlanAnnotatorReview, useRememberPlanReview } from './plan-review';

/**
 * WP-93 (ADR-234): the annotation views of the plan tab – the open version (editable, with
 * "Keep planning" and, WP-140 §1, "View feedback"), an answered version (what was sent – as
 * feedback or as notes – read-only) and the previous version's annotations above the diff of the
 * next one. WP-140 §2 (ADR-291): every view of a version after v1 shows its changes, and the
 * previous version's annotations say what became of them (status, "Show in vN", "Take over").
 * WP-140 §3 (ADR-292): in the plan tab both views show the checkpoints and the outline.
 * WP-140 §4 (ADR-293): a replacement shows its struck quote and "→ replacement" here too.
 * WP-141 (ADR-294): in the plan tab the open version offers "Review plan" and shows the plan review
 * above the checkpoints; an answered version shows its review read-only.
 */

/** "(3)" next to "Keep planning" when the plan has annotations. */
export function AnnotationCount({ count }: { count: number }) {
  const t = useT();
  if (count === 0) return null;
  return (
    <Badge variant="secondary" data-slot="plan-annotation-badge" className="px-1.5">
      <span aria-hidden>{count}</span>
      <span className="sr-only">{t('decisions.annotations.count', { count })}</span>
    </Badge>
  );
}

/** "Keep planning (3)" of the plan tab: sends the annotations plus the composer text. */
function ReviseButton({ sessionKey, decision }: { sessionKey: string; decision: PlanDecision }) {
  const t = useT();
  const { format } = useI18n();
  const feedback = usePlanFeedback(sessionKey, decision);
  const [sending, setSending] = useState(false);
  return (
    <span className="inline-flex items-center gap-2">
      {feedback.tooLong ? (
        <span role="alert" className="text-destructive text-2xs">
          {t('decisions.annotations.tooLong', {
            length: format.number(feedback.length),
            max: format.number(LIMITS.planFeedbackChars),
          })}
        </span>
      ) : null}
      <Button
        variant={feedback.count > 0 ? 'default' : 'outline'}
        size="sm"
        data-action="revise-annotations"
        title={t('decisions.annotations.sendHint')}
        disabled={sending || feedback.tooLong}
        onClick={() => {
          setSending(true);
          void revisePlan(sessionKey, decision, t).finally(() => {
            setSending(false);
          });
        }}
      >
        <MessageSquareTextIcon aria-hidden />
        {t('decisions.plan.keepPlanning')}
        <AnnotationCount count={feedback.count} />
      </Button>
    </span>
  );
}

const NO_ANNOTATIONS: readonly PlanAnnotation[] = [];

/** A version and its text (the previous one of a plan view, WP-140 §2). */
export interface VersionText {
  version: number;
  text: string;
}

/** v(n−1) of an open decision when it carries its text (`previousVersionPlan`). */
function previousOf(decision: PlanDecision): VersionText | null {
  return decision.previousVersionPlan === null || decision.version <= 1
    ? null
    : { version: decision.version - 1, text: decision.previousVersionPlan };
}

/** The open version: annotate, then "Keep planning". */
export function OpenPlanAnnotations({
  sessionKey,
  decision,
  inline = false,
  previous,
  header,
  reveal,
}: {
  sessionKey: string;
  decision: PlanDecision;
  /** Inside the card (no side panel): no sticky bar, no own send button (the card has one). */
  inline?: boolean;
  /** WP-140 §2: the version compared with (default: v(n−1) from the decision); null = none. */
  previous?: VersionText | null;
  /** WP-140 §2: above the plan (the previous version's annotations). */
  header?: ReactNode;
  reveal?: PlanReveal | null;
}) {
  const t = useT();
  const annotations = usePlanAnnotations(decision);
  // WP-141: the plan review (tab only; the card names its state).
  const review = usePlanAnnotatorReview(sessionKey, decision.plan, inline ? null : decision, decision.review);
  useRememberPlanReview(sessionKey, decision);
  return (
    <PlanAnnotator
      sessionKey={sessionKey}
      decisionId={decision.id}
      text={decision.plan}
      annotations={annotations}
      onChange={(next) => {
        void savePlanAnnotations(sessionKey, decision, next);
      }}
      emptyHint={t('decisions.annotations.hint')}
      actions={
        inline ? undefined : (
          <>
            <ReviewPlanBarButton sessionKey={sessionKey} decision={decision} />
            {/* WP-140 §1: what "Keep planning" / "Implement with notes" would send. */}
            <FeedbackPreview sessionKey={sessionKey} decision={decision} />
            <ReviseButton sessionKey={sessionKey} decision={decision} />
          </>
        )
      }
      stickyBar={!inline}
      previous={previous === undefined ? previousOf(decision) : previous}
      header={header}
      reveal={reveal}
      navigation={!inline}
      review={inline ? null : review}
    />
  );
}

/**
 * An answered (or expired) version: its annotations read-only (WP-140 §2: also its changes to the
 * previous version; §3: its checkpoints with their answers and its outline), else just the Markdown.
 */
export function VersionAnnotations({
  sessionKey,
  version,
  text,
  known,
  previous = null,
  header,
  reveal,
  review = null,
}: {
  sessionKey: string;
  version: number;
  text: string;
  /** Annotations the client has already (an expired decision); null = ask `plan.read`. */
  known: readonly PlanAnnotation[] | null;
  previous?: VersionText | null;
  header?: ReactNode;
  reveal?: PlanReveal | null;
  /** WP-141: the version's plan review (read-only); null = none known. */
  review?: PlanReview | null;
}) {
  const { Markdown } = useFeatureSlots();
  const loaded = usePlanVersionAnnotations(sessionKey, known === null ? version : null);
  const annotations = known ?? loaded ?? NO_ANNOTATIONS;
  const navigation = hasPlanNavigation(usePlanNavigation(text));
  const reviewView = usePlanAnnotatorReview(sessionKey, text, null, review);
  if (annotations.length === 0 && previous === null && !navigation && reviewView === null) {
    return <Markdown text={text} sessionKey={sessionKey} />;
  }
  return (
    <PlanAnnotator
      sessionKey={sessionKey}
      decisionId={null}
      text={text}
      annotations={annotations}
      onChange={null}
      stickyBar
      previous={previous}
      header={header}
      reveal={reveal}
      navigation
      review={reviewView}
    />
  );
}

const CARRY_BADGE: Readonly<Record<CarryStatus, NonNullable<BadgeProps['variant']>>> = {
  unchanged: 'warning',
  changed: 'info',
  removed: 'outline',
};

interface PreviousRow {
  annotation: PlanAnnotation;
  lines: { from: number; to: number } | null;
  carry: AnnotationCarry | null;
  /**
   * The anchor "Take over" uses (null: nothing to take over – a removed block, a strike or a
   * replacement whose quote is gone, a replacement for a host without `features.planReplace`).
   */
  anchor: TextQuote | null;
  /** WP-140 §4: a strike of a whole heading (its section) in the old version. */
  section: boolean;
}

/**
 * What the user annotated on an earlier version (with its old lines) – above the diff to it and,
 * WP-140 §2, above the plan of the next version: per entry its status there ("unchanged" = probably
 * skipped, "changed", "removed"), "Show in vN" and – while that version is open – "Take over".
 */
export function PreviousAnnotations({
  sessionKey,
  version,
  text,
  next = null,
  openDecision = null,
  onReveal,
}: {
  sessionKey: string;
  version: number;
  text: string;
  /** WP-140 §2: the version shown (status per entry); null = just the list. */
  next?: VersionText | null;
  /** WP-140 §2: the shown version's open decision ("Take over" adds there). */
  openDecision?: PlanDecision | null;
  /** WP-140 §2: "Show in vN" (the plan tab scrolls there). */
  onReveal?: (target: Omit<PlanReveal, 'token'>) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(true);
  const listId = useId();
  const annotations = usePlanVersionAnnotations(sessionKey, version);
  const target = openDecision?.state === 'open' ? openDecision : null;
  const current = usePlanAnnotations(target);
  const changes = usePlanChanges(next === null ? null : text, next?.text ?? null);
  // WP-140 review: a replacement is taken over only to a host that knows the kind.
  const canReplace = useSessionFeature(sessionKey, 'planReplace');
  const rows = useMemo<PreviousRow[]>(() => {
    if (annotations === null || annotations.length === 0) return [];
    const blocks = changes?.oldBlocks ?? splitPlanBlocks(text);
    return sortAnnotations(text, annotations, blocks).map((annotation) => {
      const carry = changes === null ? null : carryOf(changes.comparison, annotation);
      const newBlock = carry === null ? undefined : changes?.newBlocks[carry.block];
      return {
        annotation,
        lines: annotationLines(blocks, annotation),
        carry,
        anchor:
          carry === null || newBlock === undefined || (annotation.kind === 'replace' && !canReplace)
            ? null
            : carryAnchor(annotation, carry.status, newBlock.text),
        section: struckSectionEnd(blocks, annotation) !== null,
      };
    });
  }, [annotations, canReplace, changes, text]);
  if (rows.length === 0) return null;
  const unchanged = rows.filter((row) => row.carry?.status === 'unchanged').length;
  const full = current.length >= LIMITS.planAnnotations;

  const takeOver = (row: PreviousRow) => {
    if (target === null || row.carry === null || row.anchor === null) return;
    const { annotation } = row;
    const added: PlanAnnotation = {
      id: newAnnotationId(),
      kind: annotation.kind,
      block: row.carry.block,
      ...row.anchor,
      comment: annotation.comment,
      replacement: annotation.replacement,
      createdAt: new Date().toISOString(),
    };
    void savePlanAnnotations(sessionKey, target, [...getPlanAnnotations(target), added]);
  };

  return (
    <section
      data-slot="plan-previous-annotations"
      className="bg-muted/30 mb-3 grid gap-1.5 rounded-md border p-2"
    >
      <h3 className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium">
        <button
          type="button"
          className="focus-visible:ring-ring inline-flex min-w-0 items-center gap-1 rounded-sm text-left outline-none focus-visible:ring-2"
          aria-expanded={open}
          aria-controls={listId}
          title={open ? t('decisions.changes.carry.collapse') : t('decisions.changes.carry.expand')}
          onClick={() => {
            setOpen((value) => !value);
          }}
        >
          <ChevronRightIcon
            aria-hidden
            className={cn('size-3 shrink-0 transition-transform', open && 'rotate-90')}
          />
          {t('decisions.annotations.previousTitle', { count: rows.length, version })}
        </button>
        {next === null || unchanged === 0 ? null : (
          <span className="text-warning text-2xs font-normal" data-slot="plan-previous-unchanged">
            {t('decisions.changes.carry.unchangedCount', { count: unchanged })}
          </span>
        )}
      </h3>
      {open ? (
        <ol id={listId} className="grid gap-1.5">
          {rows.map((row) => (
            <PreviousRowItem
              key={row.annotation.id}
              row={row}
              version={version}
              next={next}
              canTakeOver={target !== null}
              takenOver={
                row.carry !== null &&
                row.anchor !== null &&
                isCarried(
                  // WP-140 §4: a replacement counts as taken over only with the same replacement.
                  current.filter((candidate) => candidate.replacement === row.annotation.replacement),
                  row.annotation,
                  row.carry.block,
                  row.anchor,
                )
              }
              full={full}
              onReveal={onReveal}
              onTakeOver={() => {
                takeOver(row);
              }}
            />
          ))}
        </ol>
      ) : null}
    </section>
  );
}

function PreviousRowItem({
  row,
  version,
  next,
  canTakeOver,
  takenOver,
  full,
  onReveal,
  onTakeOver,
}: {
  row: PreviousRow;
  version: number;
  next: VersionText | null;
  canTakeOver: boolean;
  takenOver: boolean;
  full: boolean;
  onReveal: ((target: Omit<PlanReveal, 'token'>) => void) | undefined;
  onTakeOver: () => void;
}) {
  const t = useT();
  const { annotation, lines, carry, section } = row;
  let quoted = annotation.quote;
  if (quoted === '') {
    quoted = section ? t('decisions.annotations.wholeSection') : t('decisions.annotations.wholeBlock');
  }
  const quote = (
    <span className="text-muted-foreground line-clamp-1 italic">
      <span className={cn(annotation.kind === 'replace' && 'decoration-success line-through')}>{quoted}</span>
      {lines === null ? null : (
        <span className="ml-1.5 not-italic">
          {t('decisions.annotations.oldLine', { line: lines.from, version })}
        </span>
      )}
    </span>
  );
  return (
    <li
      className="flex gap-2 text-xs"
      data-kind={annotation.kind}
      data-carry={carry?.status}
      data-slot="plan-previous-annotation"
    >
      {annotation.kind === 'strike' ? (
        <StrikethroughIcon aria-hidden className="text-destructive mt-0.5 size-3.5 shrink-0" />
      ) : annotation.kind === 'replace' ? (
        <ReplaceIcon aria-hidden className="text-success mt-0.5 size-3.5 shrink-0" />
      ) : (
        <MessageSquareIcon aria-hidden className="text-warning mt-0.5 size-3.5 shrink-0" />
      )}
      <span className="grid min-w-0 flex-1 gap-0.5">
        {carry === null || next === null || onReveal === undefined ? (
          quote
        ) : (
          <button
            type="button"
            data-action="reveal-annotation"
            className="focus-visible:ring-ring min-w-0 rounded-sm text-left outline-none hover:underline focus-visible:ring-2"
            title={t('decisions.changes.carry.goTo', { version: next.version })}
            onClick={() => {
              onReveal({ block: carry.block, removed: carry.status === 'removed' });
            }}
          >
            {quote}
            <span className="sr-only">{t('decisions.changes.carry.goTo', { version: next.version })}</span>
          </button>
        )}
        {annotation.kind === 'strike' ? (
          <span className="font-medium">
            {section ? t('decisions.annotations.struckSection') : t('decisions.annotations.struck')}
          </span>
        ) : null}
        {annotation.kind === 'replace' ? <ReplacementLine replacement={annotation.replacement} /> : null}
        {annotation.comment.trim() === '' ? null : (
          <span className="break-words whitespace-pre-wrap">{annotation.comment.trim()}</span>
        )}
      </span>
      {carry === null || next === null ? null : (
        <span className="flex shrink-0 flex-col items-end gap-1">
          <Badge
            variant={CARRY_BADGE[carry.status]}
            data-slot="plan-carry-status"
            title={t(`decisions.changes.carry.statusHint.${carry.status}`, { version: next.version })}
          >
            {t(`decisions.changes.carry.status.${carry.status}`)}
            <span className="sr-only">
              {t(`decisions.changes.carry.statusHint.${carry.status}`, { version: next.version })}
            </span>
          </Badge>
          {canTakeOver && row.anchor !== null ? (
            takenOver ? (
              <span className="text-muted-foreground inline-flex items-center gap-1 text-2xs">
                <CheckIcon aria-hidden className="size-3" />
                {t('decisions.changes.carry.takenOver')}
              </span>
            ) : (
              <Button
                variant="outline"
                size="sm"
                className="h-5 px-1.5 text-2xs"
                data-action="take-over-annotation"
                disabled={full}
                title={
                  full
                    ? t('decisions.annotations.full', { max: LIMITS.planAnnotations })
                    : t('decisions.changes.carry.takeOverHint', { version: next.version })
                }
                onClick={onTakeOver}
              >
                <CopyPlusIcon aria-hidden className="size-3" />
                {t('decisions.changes.carry.takeOver')}
              </Button>
            )
          ) : null}
        </span>
      )}
    </li>
  );
}
