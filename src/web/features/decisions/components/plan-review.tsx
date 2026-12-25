import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CopyPlusIcon,
  RotateCwIcon,
  ScanSearchIcon,
  XIcon,
} from 'lucide-react';
import {
  Fragment,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from 'react';
import { LIMITS, parseSessionKey } from '@shared/common';
import { makeError } from '@shared/errors';
import type {
  ModelOption,
  PlanDecision,
  PlanReview,
  PlanReviewFinding,
  PlanReviewSeverity,
} from '@shared/model';
import { useI18n, useT } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { splitPlanBlocks, type PlanBlock } from '@web/lib/plan-blocks';
import { requestShell } from '@web/shell/requests';
import { isSidePanelHostMounted } from '@web/shell/side-panel/state';
import { useNow } from '@web/state/clock';
import {
  sendCommand,
  useSessionConnectionStatus,
  useSessionSelector,
  useSummarySelector,
} from '@web/state/hooks';
import { useSessionFeature } from '@web/state/hosts';
import { showErrorNotice } from '@web/state/notices';
import { Alert } from '@web/ui/alert';
import { Badge, type BadgeProps } from '@web/ui/badge';
import { Button } from '@web/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@web/ui/dropdown-menu';
import { Spinner } from '@web/ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@web/ui/tooltip';
import {
  findingAnchor,
  findingMarks,
  findingQuoteText,
  reviewCardStatus,
  reviewModelChoices,
  reviewModelLabel,
  reviewModelName,
  reviewTextParts,
  sessionReviewModel,
  sortFindings,
  type FindingMark,
  type ReviewCardStatus,
} from '../lib/plan-review';
import { TOOL_LABEL } from '../lib/plan-toolbar';
import { usePlanAnnotations } from '../state/annotations';
import { setPanelPlan } from '../state/bar-store';
import {
  adoptPlanFindings,
  cancelPlanReview,
  clearPlanReviewStartError,
  dismissPlanFinding,
  rememberPlanReview,
  startPlanReview,
  usePlanReviewStartError,
  usePlanReviewStarting,
  useReviewFindings,
} from '../state/plan-review';
import type { PlanAnnotatorReview } from './PlanAnnotator';

/**
 * WP-141 (ADR-294): the plan review in the plan tab and the card. "Review plan ▾" starts a fresh,
 * read-only Claude (the session's model, another one from the menu – only for this run); while it
 * runs a row with its time and "Cancel"; then the block "Plan review" above the checkpoints: verdict,
 * model and cost, the open findings (severity, comment, quote – a click shows the place) with "Adopt"
 * (a comment at the place, `state/plan-review.ts`) and "Dismiss", "Adopt all", the handled ones
 * folded, "Review again". Open findings are marked in the plan (dashed, `plan-finding`) with a marker
 * at their passage (hover/focus shows the finding). An answered version shows its review read-only.
 * The card names the state in its summary row (a click opens the tab) and offers a small "Review
 * plan" (session's model). Open findings are suggestions: they never count as unsent.
 */

const SEVERITY_BADGE: Readonly<Record<PlanReviewSeverity, NonNullable<BadgeProps['variant']>>> = {
  high: 'destructive',
  medium: 'warning',
  low: 'info',
};

const SEVERITY_TONE: Readonly<Record<PlanReviewSeverity, string>> = {
  high: 'text-destructive',
  medium: 'text-warning',
  low: 'text-info',
};

const NO_MODELS: readonly ModelOption[] | null = null;

/** The session's model list and the model it runs on (the review's choices and default). */
function useSessionModels(sessionKey: string): {
  models: readonly ModelOption[] | null;
  model: string | null;
} {
  const models = useSessionSelector(sessionKey, (view) => view.detail.models, NO_MODELS);
  const initModel = useSessionSelector<string | null>(
    sessionKey,
    (view) => view.detail.init?.model ?? null,
    null,
  );
  const modelSetting = useSummarySelector<string | null>(sessionKey, (s) => s.modelSetting, null);
  const claudeModel = useSummarySelector<string | null>(sessionKey, (s) => s.claudeModel, null);
  return { models, model: sessionReviewModel(modelSetting, claudeModel, initModel) };
}

/** "Sonnet 5.5 · 0.12 USD" (the cost only when the CLI reported one). */
function useReviewMeta(sessionKey: string, review: PlanReview): string {
  const { t, format } = useI18n();
  const { models } = useSessionModels(sessionKey);
  const model = reviewModelLabel(review.model, models) ?? t('decisions.review.cliDefault');
  if (review.costUsd === null) return model;
  const cost = format.number(review.costUsd, {
    style: 'currency',
    currency: 'USD',
    currencyDisplay: 'code',
    minimumFractionDigits: 2,
    maximumFractionDigits: review.costUsd > 0 && review.costUsd < 0.01 ? 3 : 2,
  });
  return t('decisions.review.meta', { model, cost });
}

/** Remembers the decision's review for its version (the version shows it read-only once answered). */
export function useRememberPlanReview(sessionKey: string, decision: PlanDecision): void {
  const { review, version } = decision;
  useEffect(() => {
    rememberPlanReview(sessionKey, version, review);
  }, [review, sessionKey, version]);
}

/**
 * "Review plan ▾" (`again`: "Review again"): the button runs the review on the session's model, the
 * menu on another one of the session's list – the choice counts for this run only.
 */
export function ReviewPlanButton({
  sessionKey,
  decision,
  again = false,
}: {
  sessionKey: string;
  decision: PlanDecision;
  again?: boolean;
}) {
  const { t, language } = useI18n();
  const { models, model: sessionModel } = useSessionModels(sessionKey);
  const starting = usePlanReviewStarting(decision.id);
  const online = useSessionConnectionStatus(sessionKey) === 'open';
  const [loading, setLoading] = useState(false);
  const choices = useMemo(() => reviewModelChoices(models, sessionModel), [models, sessionModel]);
  const disabled = starting || !online;
  const start = (model: string | null) => {
    void startPlanReview(sessionKey, decision, reviewModelName(model), language);
  };
  // The session's model list may not be loaded yet (the composer's picker loads it the same way).
  const refreshModels = () => {
    const parsed = parseSessionKey(sessionKey);
    if (parsed === null || models !== null || loading) return;
    setLoading(true);
    void sendCommand(sessionKey, { name: 'session.refreshModels', entryId: parsed.entryId })
      .catch(() => undefined)
      .finally(() => {
        setLoading(false);
      });
  };
  const label = again ? t('decisions.review.again') : t('decisions.review.button');
  return (
    <span className="inline-flex items-center gap-px" data-slot="plan-review-button">
      <Button
        variant="outline"
        size="sm"
        data-action={again ? 'rerun-plan-review' : 'review-plan'}
        title={t('decisions.review.buttonHint')}
        disabled={disabled}
        onClick={() => {
          start(choices[0]?.model ?? null);
        }}
      >
        {starting ? (
          <Spinner label={t('decisions.review.starting')} className="size-3" />
        ) : again ? (
          <RotateCwIcon aria-hidden />
        ) : (
          <ScanSearchIcon aria-hidden />
        )}
        <span className={TOOL_LABEL}>{label}</span>
      </Button>
      <DropdownMenu
        modal={false}
        onOpenChange={(open) => {
          if (open) refreshModels();
        }}
      >
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="icon-sm"
            data-action="review-plan-menu"
            aria-label={t('decisions.review.menu')}
            title={t('decisions.review.menu')}
            disabled={disabled}
          >
            <ChevronDownIcon aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-w-80 min-w-56" data-slot="plan-review-models">
          <DropdownMenuLabel>{t('decisions.review.menuLabel')}</DropdownMenuLabel>
          {choices.map((choice) => (
            <DropdownMenuItem
              key={choice.key}
              data-model={choice.model ?? ''}
              className="items-start"
              onSelect={() => {
                start(choice.model);
              }}
            >
              <span className="grid min-w-0 gap-0.5">
                <span>{choice.label ?? t('decisions.review.cliDefault')}</span>
                {choice.session ? (
                  <span className="text-muted-foreground text-2xs">{t('decisions.review.sessionModel')}</span>
                ) : choice.description === '' ? null : (
                  <span className="text-muted-foreground text-2xs">{choice.description}</span>
                )}
              </span>
            </DropdownMenuItem>
          ))}
          {models === null ? (
            <DropdownMenuItem disabled>
              {loading ? t('decisions.review.modelsLoading') : t('decisions.review.modelsUnknown')}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

/** The bar of the plan tab: "Review plan ▾" while no review runs or stands (then the block has it). */
export function ReviewPlanBarButton({
  sessionKey,
  decision,
}: {
  sessionKey: string;
  decision: PlanDecision;
}) {
  const enabled = useSessionFeature(sessionKey, 'planReview');
  if (!enabled || decision.state !== 'open') return null;
  if (decision.review !== null && decision.review.state !== 'cancelled') return null;
  return <ReviewPlanButton sessionKey={sessionKey} decision={decision} />;
}

/** "The reviewer is reading the plan and the code… 0:42 · Cancel". */
function RunningRow({
  sessionKey,
  decision,
  review,
}: {
  sessionKey: string;
  decision: PlanDecision | null;
  review: PlanReview;
}) {
  const { t, format } = useI18n();
  const now = useNow(1000);
  const [cancelling, setCancelling] = useState(false);
  const started = Date.parse(review.startedAt);
  const elapsed = Number.isFinite(started) ? Math.max(0, now - started) : 0;
  return (
    <div
      data-slot="plan-review-running"
      className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs"
    >
      <Spinner label={t('decisions.review.running')} className="text-muted-foreground size-3.5" />
      <span className="min-w-0">{t('decisions.review.running')}</span>
      <span data-slot="plan-review-elapsed" className="text-muted-foreground text-2xs tabular-nums">
        {format.duration(Math.max(1000, Math.floor(elapsed / 1000) * 1000))}
      </span>
      <span className="flex-1" />
      {decision === null ? null : (
        <Button
          variant="ghost"
          size="sm"
          data-action="cancel-plan-review"
          disabled={cancelling}
          onClick={() => {
            setCancelling(true);
            void cancelPlanReview(sessionKey, decision).finally(() => {
              setCancelling(false);
            });
          }}
        >
          <XIcon aria-hidden />
          {t('decisions.review.cancel')}
        </Button>
      )}
    </div>
  );
}

/** The reviewer's text with its code spans as code (`reviewTextParts`). */
function ReviewText({ text }: { text: string }) {
  return reviewTextParts(text).map((part, index) =>
    part.code ? (
      <code key={index} className="bg-muted/60 rounded-sm px-1 font-mono text-[0.95em]">
        {part.text}
      </code>
    ) : (
      <Fragment key={index}>{part.text}</Fragment>
    ),
  );
}

function SeverityBadge({ severity }: { severity: PlanReviewSeverity }) {
  const t = useT();
  const label = t(`decisions.review.severity.${severity}`);
  return (
    <Badge variant={SEVERITY_BADGE[severity]} data-slot="plan-finding-severity" className="shrink-0">
      <span aria-hidden>{label}</span>
      <span className="sr-only">{t('decisions.review.severityLabel', { severity: label })}</span>
    </Badge>
  );
}

/** The quote of a finding: a jump to its place, else where it belongs. */
function FindingQuote({
  finding,
  blocks,
  onJump,
}: {
  finding: PlanReviewFinding;
  blocks: readonly PlanBlock[];
  onJump: (block: number) => void;
}) {
  const t = useT();
  if (finding.quote.trim() === '') {
    return <span className="text-muted-foreground text-2xs">{t('decisions.review.wholePlan')}</span>;
  }
  const anchor = findingAnchor(blocks, finding.quote);
  const quote = (
    <span className="line-clamp-2 italic">
      {t('decisions.review.quote', { quote: findingQuoteText(finding.quote) })}
    </span>
  );
  if (anchor.found === 'none') {
    return (
      <span className="text-muted-foreground grid gap-0.5 text-2xs">
        {quote}
        <span>{t('decisions.review.notFound')}</span>
      </span>
    );
  }
  return (
    <button
      type="button"
      data-action="finding-jump"
      title={t('decisions.review.jump')}
      className="focus-visible:ring-ring text-muted-foreground min-w-0 rounded-sm text-left text-2xs break-words outline-none hover:underline focus-visible:ring-2"
      onClick={() => {
        onJump(anchor.block);
      }}
    >
      {quote}
      <span className="sr-only">{t('decisions.review.jump')}</span>
    </button>
  );
}

function FindingItem({
  finding,
  blocks,
  editable,
  full,
  busy,
  onJump,
  onAdopt,
  onDismiss,
}: {
  finding: PlanReviewFinding;
  blocks: readonly PlanBlock[];
  /** Adopt / dismiss (an open finding of the open version). */
  editable: boolean;
  full: boolean;
  busy: boolean;
  onJump: (block: number) => void;
  onAdopt: () => void;
  onDismiss: () => void;
}) {
  const t = useT();
  const open = finding.state === 'open';
  return (
    <li
      data-slot="plan-finding"
      data-finding-id={finding.id}
      data-severity={finding.severity}
      data-state={finding.state}
      tabIndex={-1}
      className="focus-visible:ring-ring grid min-w-0 gap-1 rounded-sm outline-none focus-visible:ring-2"
    >
      <div className="flex min-w-0 items-start gap-2">
        <SeverityBadge severity={finding.severity} />
        <p
          data-slot="plan-finding-comment"
          className={cn(
            'min-w-0 flex-1 text-xs break-words whitespace-pre-wrap',
            !open && 'text-muted-foreground',
          )}
        >
          <ReviewText text={finding.comment.trim()} />
        </p>
        {open ? null : (
          <span
            data-slot="plan-finding-state"
            className="text-muted-foreground inline-flex shrink-0 items-center gap-1 text-2xs"
          >
            {finding.state === 'adopted' ? (
              <CheckIcon aria-hidden className="size-3" />
            ) : (
              <XIcon aria-hidden className="size-3" />
            )}
            {t(`decisions.review.state.${finding.state}`)}
          </span>
        )}
      </div>
      <div className="flex min-w-0 flex-wrap items-end gap-x-2 gap-y-1 pl-1">
        <span className="min-w-0 flex-1">
          <FindingQuote finding={finding} blocks={blocks} onJump={onJump} />
        </span>
        {editable && open ? (
          <span className="flex shrink-0 gap-1">
            <Button
              variant="outline"
              size="sm"
              className="h-5 px-1.5 text-2xs"
              data-action="adopt-finding"
              disabled={busy || full}
              title={
                full
                  ? t('decisions.annotations.full', { max: LIMITS.planAnnotations })
                  : t('decisions.review.adoptHint')
              }
              onClick={onAdopt}
            >
              <CopyPlusIcon aria-hidden className="size-3" />
              {t('decisions.review.adopt')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-5 px-1.5 text-2xs"
              data-action="dismiss-finding"
              disabled={busy}
              title={t('decisions.review.dismissHint')}
              onClick={onDismiss}
            >
              <XIcon aria-hidden className="size-3" />
              {t('decisions.review.dismiss')}
            </Button>
          </span>
        ) : null}
      </div>
    </li>
  );
}

/** The open finding `id` in the list (null: none). */
function nextFindingItem(list: HTMLElement | null, id: string | null): HTMLElement | null {
  if (list === null || id === null) return null;
  return list.querySelector<HTMLElement>(`[data-slot="plan-finding"][data-finding-id="${id}"]`);
}

/** "2 adopted · 1 dismissed". */
function handledSummary(findings: readonly PlanReviewFinding[], t: ReturnType<typeof useT>): string {
  const adopted = findings.filter((finding) => finding.state === 'adopted').length;
  const dismissed = findings.filter((finding) => finding.state === 'dismissed').length;
  const parts: string[] = [];
  if (adopted > 0) parts.push(t('decisions.review.handled.adopted', { count: adopted }));
  if (dismissed > 0) parts.push(t('decisions.review.handled.dismissed', { count: dismissed }));
  return parts.join(' · ');
}

/** The findings of a finished review: open ones with their actions, handled ones folded. */
function FindingList({
  sessionKey,
  decision,
  review,
  findings,
  blocks,
  onJump,
  sectionRef,
}: {
  sessionKey: string;
  /** The open decision; null = read-only. */
  decision: PlanDecision | null;
  review: PlanReview;
  findings: readonly PlanReviewFinding[];
  blocks: readonly PlanBlock[];
  onJump: (block: number) => void;
  sectionRef: RefObject<HTMLElement | null>;
}) {
  const t = useT();
  const listRef = useRef<HTMLOListElement>(null);
  const handledId = useId();
  const [handledOpen, setHandledOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const annotations = usePlanAnnotations(decision);
  const sorted = useMemo(() => sortFindings(findings), [findings]);
  const editable = decision !== null;
  const open = sorted.filter((finding) => finding.state === 'open');
  const handled = sorted.filter((finding) => finding.state !== 'open');
  const full = annotations.length >= LIMITS.planAnnotations;
  const allFit = annotations.length + open.length <= LIMITS.planAnnotations;

  /**
   * After a finding left the list the focus goes to the next open one at once (its buttons wait while
   * the action runs), then – once they are enabled again – to its "Adopt", unless the focus moved on
   * meanwhile. Without a next one: the block. `undefined` = nothing to do.
   */
  const focusAfter = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const nextId = focusAfter.current;
    if (busy || nextId === undefined) return;
    focusAfter.current = undefined;
    const item = nextFindingItem(listRef.current, nextId);
    const active = document.activeElement;
    const lost = active === null || active === document.body;
    if (!lost && active !== item && active !== sectionRef.current) return;
    // Two queries: a selector list returns the first match in document order – the item, never its button.
    const adopt = item?.querySelector<HTMLElement>('[data-action="adopt-finding"]:not(:disabled)');
    (adopt ?? item ?? sectionRef.current)?.focus({ preventScroll: true });
  }, [busy, sectionRef]);
  const nextAfter = (finding: PlanReviewFinding): string | null => {
    const index = open.findIndex((candidate) => candidate.id === finding.id);
    return (open[index + 1] ?? open[index - 1])?.id ?? null;
  };
  const run = (action: () => Promise<boolean>, nextId: string | null) => {
    setBusy(true);
    focusAfter.current = nextId;
    // The clicked button left with its finding: keep the focus in the block until the action settled.
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active !== null && active !== document.body) return;
      (nextFindingItem(listRef.current, nextId) ?? sectionRef.current)?.focus({ preventScroll: true });
    });
    void action().finally(() => {
      setBusy(false);
    });
  };

  if (sorted.length === 0) {
    return (
      <p data-slot="plan-review-clean" className="text-success flex items-center gap-1.5 text-xs font-medium">
        <CircleCheckIcon aria-hidden className="size-3.5 shrink-0" />
        {t('decisions.review.noFindings')}
      </p>
    );
  }
  const item = (finding: PlanReviewFinding) => (
    <FindingItem
      key={finding.id}
      finding={finding}
      blocks={blocks}
      editable={editable}
      full={full}
      busy={busy}
      onJump={onJump}
      onAdopt={() => {
        if (decision === null) return;
        run(() => adoptPlanFindings(sessionKey, decision, review, [finding]), nextAfter(finding));
      }}
      onDismiss={() => {
        if (decision === null) return;
        run(() => dismissPlanFinding(sessionKey, decision, review, finding.id), nextAfter(finding));
      }}
    />
  );
  // Read-only (an answered version): every finding with its state.
  if (!editable) {
    return (
      <ol data-slot="plan-findings" className="grid gap-2" aria-label={t('decisions.review.findingsLabel')}>
        {sorted.map(item)}
      </ol>
    );
  }
  return (
    <div className="grid gap-2">
      {open.length === 0 ? null : (
        <ol
          ref={listRef}
          data-slot="plan-findings"
          className="grid gap-2"
          aria-label={t('decisions.review.findingsLabel')}
        >
          {open.map(item)}
        </ol>
      )}
      {open.length > 1 ? (
        <div>
          <Button
            variant="outline"
            size="sm"
            data-action="adopt-all-findings"
            disabled={busy || !allFit}
            title={
              allFit
                ? t('decisions.review.adoptAllHint')
                : t('decisions.annotations.full', { max: LIMITS.planAnnotations })
            }
            onClick={() => {
              run(() => adoptPlanFindings(sessionKey, decision, review, open), null);
            }}
          >
            <CopyPlusIcon aria-hidden />
            {t('decisions.review.adoptAll')}
          </Button>
        </div>
      ) : null}
      {handled.length === 0 ? null : (
        <div className="grid gap-1.5">
          <button
            type="button"
            data-action="toggle-handled-findings"
            aria-expanded={handledOpen}
            aria-controls={handledOpen ? handledId : undefined}
            title={handledOpen ? t('decisions.review.hideHandled') : t('decisions.review.showHandled')}
            className="focus-visible:ring-ring text-muted-foreground inline-flex w-fit items-center gap-1 rounded-sm text-left text-2xs outline-none focus-visible:ring-2"
            onClick={() => {
              setHandledOpen((value) => !value);
            }}
          >
            <ChevronRightIcon
              aria-hidden
              className={cn('size-3 shrink-0 transition-transform', handledOpen && 'rotate-90')}
            />
            <span data-slot="plan-review-handled">{handledSummary(handled, t)}</span>
          </button>
          {handledOpen ? (
            <ol id={handledId} className="grid gap-2 pl-4">
              {handled.map(item)}
            </ol>
          ) : null}
        </div>
      )}
    </div>
  );
}

/**
 * The block "Plan review" above the checkpoints. `decision` = the open decision (start, cancel, adopt,
 * dismiss); null = read-only (an answered or expired version shows what the review found).
 */
export function PlanReviewBlock({
  sessionKey,
  decision,
  review,
  blocks,
  onJump,
}: {
  sessionKey: string;
  decision: PlanDecision | null;
  review: PlanReview | null;
  blocks: readonly PlanBlock[];
  onJump: (block: number) => void;
}) {
  const { t, tError } = useI18n();
  const titleId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const findings = useReviewFindings(review);
  const startError = usePlanReviewStartError(decision);
  if (review === null && startError === null) return null;
  const meta =
    review === null || review.state === 'running' ? null : (
      <ReviewMeta sessionKey={sessionKey} review={review} />
    );
  const again =
    decision !== null && review !== null && (review.state === 'done' || review.state === 'failed') ? (
      <ReviewPlanButton sessionKey={sessionKey} decision={decision} again />
    ) : null;
  return (
    <section
      ref={sectionRef}
      data-slot="plan-review"
      data-state={review?.state ?? 'none'}
      aria-labelledby={titleId}
      tabIndex={-1}
      className="bg-muted/30 mb-3 grid gap-2 rounded-md border p-2 outline-none"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <h3 id={titleId} className="flex min-w-0 items-center gap-1.5 text-xs font-medium">
          <ScanSearchIcon aria-hidden className="size-3.5 shrink-0" />
          {t('decisions.review.title')}
        </h3>
        {meta}
        <span className="flex-1" />
        {review?.state === 'done' ? again : null}
      </div>
      {startError === null ? null : (
        <Alert tone="error" data-slot="plan-review-start-error" title={t('decisions.review.startFailed')}>
          {tError(startError)}
        </Alert>
      )}
      {review === null ? null : review.state === 'running' ? (
        <RunningRow sessionKey={sessionKey} decision={decision} review={review} />
      ) : review.state === 'cancelled' ? (
        <p data-slot="plan-review-cancelled" className="text-muted-foreground text-xs">
          {t('decisions.review.cancelled')}
        </p>
      ) : review.state === 'failed' ? (
        <Alert
          tone="error"
          data-slot="plan-review-failed"
          title={t('decisions.review.failed')}
          actions={again ?? undefined}
        >
          {tError(review.error ?? makeError('PLAN_REVIEW_FAILED', { reason: 'failed' }))}
        </Alert>
      ) : (
        <>
          {review.verdict.trim() === '' ? null : (
            <p data-slot="plan-review-verdict" className="text-xs break-words whitespace-pre-wrap">
              <ReviewText text={review.verdict.trim()} />
            </p>
          )}
          <FindingList
            sessionKey={sessionKey}
            decision={decision}
            review={review}
            findings={findings}
            blocks={blocks}
            onJump={onJump}
            sectionRef={sectionRef}
          />
        </>
      )}
    </section>
  );
}

function ReviewMeta({ sessionKey, review }: { sessionKey: string; review: PlanReview }) {
  const meta = useReviewMeta(sessionKey, review);
  return (
    <span data-slot="plan-review-meta" className="text-muted-foreground text-2xs">
      {meta}
    </span>
  );
}

/**
 * The review of a plan view for the annotator: the block above the checkpoints and the marks of the
 * open findings (only on the open version). `decision` = the open decision; null = read-only.
 */
export function usePlanAnnotatorReview(
  sessionKey: string,
  text: string,
  decision: PlanDecision | null,
  review: PlanReview | null,
): PlanAnnotatorReview | null {
  const enabled = useSessionFeature(sessionKey, 'planReview');
  const open = decision?.state === 'open' && enabled ? decision : null;
  // Read-only: what a finished review said (a running or cancelled one has nothing to show).
  const shown = open !== null || review?.state === 'done' || review?.state === 'failed' ? review : null;
  const startError = usePlanReviewStartError(open);
  const findings = useReviewFindings(shown);
  const blocks = useMemo(() => splitPlanBlocks(text), [text]);
  const marks = useMemo(
    () => (open !== null && shown?.state === 'done' ? findingMarks(blocks, findings) : []),
    [blocks, findings, open, shown?.state],
  );
  return useMemo(() => {
    if (shown === null && startError === null) return null;
    return {
      marks,
      render: (jump: (block: number) => void) => (
        <PlanReviewBlock
          sessionKey={sessionKey}
          decision={open}
          review={shown}
          blocks={blocks}
          onJump={jump}
        />
      ),
    };
  }, [blocks, marks, open, shown, sessionKey, startError]);
}

/**
 * The marker at a passage with open findings (most severe first): its color is the highest severity,
 * hover or focus shows the findings, a click goes to the first one in the block.
 */
export function FindingMarker({ marks }: { marks: readonly FindingMark[] }) {
  const t = useT();
  const first = marks[0];
  if (first === undefined) return null;
  const goTo = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const root = event.currentTarget.closest('[data-slot="plan-annotator"]');
    const target = root?.querySelector<HTMLElement>(
      `[data-slot="plan-finding"][data-finding-id="${first.id}"]`,
    );
    if (target === null || target === undefined) return;
    target.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    target.focus({ preventScroll: true });
  };
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-slot="plan-finding-marker"
          data-severity={first.severity}
          aria-label={t('decisions.review.marker', { count: marks.length })}
          className="focus-visible:ring-ring hover:bg-accent absolute top-0.5 right-0 inline-flex size-5 items-center justify-center rounded-sm outline-none focus-visible:ring-2"
          onClick={goTo}
        >
          <ScanSearchIcon aria-hidden className={cn('size-3.5', SEVERITY_TONE[first.severity])} />
        </button>
      </TooltipTrigger>
      <TooltipContent side="left" className="grid max-w-80 gap-1 text-left" data-slot="plan-finding-tooltip">
        {marks.map((mark) => (
          <p key={mark.id} className="break-words">
            {t('decisions.review.markerLine', {
              severity: t(`decisions.review.severity.${mark.severity}`),
              comment: mark.comment.trim(),
            })}
          </p>
        ))}
      </TooltipContent>
    </Tooltip>
  );
}

// ---- the card ----

/** Opens the plan tab on the decision (without a side panel host: the plan inside the card). */
export function openPlanReview(sessionKey: string, decision: PlanDecision, inline: () => void): void {
  if (!isSidePanelHostMounted(sessionKey)) {
    inline();
    return;
  }
  setPanelPlan(sessionKey, decision);
  requestShell({ kind: 'sidePanel', sessionKey, tab: 'plan' });
}

const STATUS_TONE: Readonly<Record<ReviewCardStatus['kind'], string>> = {
  running: 'text-muted-foreground',
  findings: 'text-warning',
  clean: 'text-success',
  failed: 'text-destructive',
};

/** The state of the review in the card's summary row; a click opens the plan tab. */
export function PlanReviewCardStatus({ decision, onOpen }: { decision: PlanDecision; onOpen: () => void }) {
  const t = useT();
  const findings = useReviewFindings(decision.review);
  const status = reviewCardStatus(decision.review, findings);
  if (status === null) return null;
  let text: string;
  if (status.kind === 'running') text = t('decisions.review.card.running');
  else if (status.kind === 'findings') text = t('decisions.review.card.findings', { count: status.count });
  else if (status.kind === 'clean') text = t('decisions.review.card.clean');
  else text = t('decisions.review.card.failed');
  return (
    <button
      type="button"
      data-slot="plan-review-status"
      data-status={status.kind}
      title={t('decisions.review.card.open')}
      className={cn(
        'focus-visible:ring-ring inline-flex shrink-0 items-center gap-1 rounded-sm text-xs outline-none hover:underline focus-visible:ring-2',
        STATUS_TONE[status.kind],
      )}
      onClick={onOpen}
    >
      {status.kind === 'running' ? (
        <Spinner label={text} className="size-3" />
      ) : status.kind === 'clean' ? (
        <CircleCheckIcon aria-hidden className="size-3.5" />
      ) : status.kind === 'failed' ? (
        <CircleAlertIcon aria-hidden className="size-3.5" />
      ) : (
        <ScanSearchIcon aria-hidden className="size-3.5" />
      )}
      {text}
      <span className="sr-only">{t('decisions.review.card.open')}</span>
    </button>
  );
}

/**
 * The card's small "Review plan" (the session's model; the tab offers the others): on an open
 * decision while no review runs or stands, and after a failed one (an expired card – e.g. after a
 * restart – has none: the server would refuse). Never an answer to the decision.
 */
export function CardReviewButton({ sessionKey, decision }: { sessionKey: string; decision: PlanDecision }) {
  const { t, language } = useI18n();
  const enabled = useSessionFeature(sessionKey, 'planReview');
  const { model } = useSessionModels(sessionKey);
  const starting = usePlanReviewStarting(decision.id);
  const online = useSessionConnectionStatus(sessionKey) === 'open';
  const state = decision.review?.state ?? null;
  if (!enabled || decision.state !== 'open') return null;
  if (state !== null && state !== 'cancelled' && state !== 'failed') return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      data-action="card-review-plan"
      title={t('decisions.review.buttonHint')}
      disabled={starting || !online}
      onClick={() => {
        void startPlanReview(sessionKey, decision, reviewModelName(model), language).then((error) => {
          if (error === null) return;
          clearPlanReviewStartError(decision.id);
          showErrorNotice(error, { sessionKey, id: `decisions.review.${decision.id}` });
        });
      }}
    >
      {starting ? (
        <Spinner label={t('decisions.review.starting')} className="size-3" />
      ) : (
        <ScanSearchIcon aria-hidden />
      )}
      {state === 'failed' ? t('decisions.review.again') : t('decisions.review.button')}
    </Button>
  );
}
