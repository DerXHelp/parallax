import {
  ArrowDownToLineIcon,
  ChevronDownIcon,
  ClipboardListIcon,
  FileTextIcon,
  GitCompareArrowsIcon,
} from 'lucide-react';
import { lazy, memo, Suspense, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { PlanDecision } from '@shared/model';
import { useI18n, useT } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { countPlanLines } from '@web/lib/plan-compare';
import { focusDecision } from '@web/shell/decision-focus';
import { useShortcut } from '@web/shell/shortcuts';
import { useFeatureSlots } from '@web/shell/slots';
import {
  useDecisions,
  useItem,
  useSessionDetail,
  useSessionSelector,
  useSummarySelector,
} from '@web/state/hooks';
import { Alert } from '@web/ui/alert';
import { Badge, type BadgeProps } from '@web/ui/badge';
import { Button } from '@web/ui/button';
import { CopyButton } from '@web/ui/copy-button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@web/ui/dropdown-menu';
import { Skeleton } from '@web/ui/skeleton';
import { Spinner } from '@web/ui/spinner';
import { ToggleGroup, ToggleGroupItem } from '@web/ui/toggle-group';
import { NO_OUTCOMES, selectDecisionOutcomes } from '../lib/outcomes';
import { usePlanLineStats, type PlanReveal } from '../lib/plan-changes';
import { liveWriteContent } from '../lib/plan-file';
import { PLAN_KEYS, PlanShortcutScope } from '../lib/plan-shortcuts';
import { PlanToolbarPlace, TOOL_LABEL } from '../lib/plan-toolbar';
import {
  isPendingStatus,
  mergePlanVersions,
  planStatusLabel,
  previousPlanVersion,
  resolvePlanView,
  type PlanPanelView,
  type PlanVersionEntry,
  type PlanVersionStatus,
} from '../lib/plan-versions';
import { choosePlanView, settlePlanBasis, usePlanPanel, usePlanViewChoice } from '../state/bar-store';
import { rememberPlanReview, useSeenPlanReview } from '../state/plan-review';
import {
  usePlanFileActivity,
  usePlanFileText,
  usePlanText,
  usePlanVersions,
  type TextState,
} from '../state/plan-data';
import { PlanChangeStats } from './plan-changes';
import { PlanShortcutsHelp } from './PlanShortcutsHelp';
import {
  OpenPlanAnnotations,
  PreviousAnnotations,
  VersionAnnotations,
  type VersionText,
} from './plan-annotations';

/** The line diff is a chunk of its own (loaded when the user switches to "Changes"). */
const PlanDiff = lazy(() => import('./PlanDiff'));

type PanelMode = 'plan' | 'changes';

const STATUS_BADGE: Readonly<Record<PlanVersionStatus['kind'], NonNullable<BadgeProps['variant']>>> = {
  open: 'warning',
  waiting: 'warning',
  revised: 'secondary',
  approved: 'success',
  cancelled: 'outline',
  expired: 'outline',
  closed: 'outline',
};

function viewKey(view: PlanPanelView): string {
  return view === 'current' ? 'current' : `v${String(view)}`;
}

function parseViewKey(key: string): PlanPanelView | null {
  if (key === 'current') return 'current';
  const version = Number(key.slice(1));
  return key.startsWith('v') && Number.isInteger(version) && version > 0 ? version : null;
}

function isPlanDecision(decision: { kind: string }): decision is PlanDecision {
  return decision.kind === 'plan';
}

/** A place to show ("Show in vN", WP-140 §2) – for the view it was asked in. */
type RevealTarget = Omit<PlanReveal, 'token'>;

/**
 * The text of `other` the client already has: v(n−1) from the open decision of `version`
 * (`previousVersionPlan`), else its own known text.
 */
function knownTextOf(
  entry: PlanVersionEntry | null,
  other: PlanVersionEntry | null,
  version: number,
): string | null {
  if (other === null) return null;
  return (other.version === version - 1 ? entry?.knownPreviousText : null) ?? other.knownText;
}

function parseTime(iso: string | null | undefined): number | null {
  if (iso === null || iso === undefined) return null;
  const at = Date.parse(iso);
  return Number.isFinite(at) ? at : null;
}

function newest(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

function LoadingRows({ label }: { label: string }) {
  return (
    <div data-slot="plan-loading" role="status" aria-label={label} className="grid gap-2">
      <Skeleton className="h-5 w-2/3" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-5/6" />
      <Skeleton className="h-4 w-3/4" />
    </div>
  );
}

function EmptyState() {
  const t = useT();
  return (
    <div
      data-slot="plan-empty"
      className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center"
    >
      <ClipboardListIcon aria-hidden className="text-muted-foreground size-6" />
      <p className="text-sm font-medium">{t('decisions.panel.empty')}</p>
      <p className="text-muted-foreground max-w-72 text-xs">{t('decisions.panel.emptyHint')}</p>
    </div>
  );
}

/** "Plan" or the line diff to the previous text (both texts may still load). */
function PlanBody({
  sessionKey,
  text,
  mode,
  previous,
  renderPlan,
  onShown,
  shownVersion = null,
  openDecision = null,
  onReveal,
}: {
  sessionKey: string;
  text: TextState;
  mode: PanelMode;
  /** The compared version and its text (diff mode only). */
  previous: { version: number; text: TextState } | null;
  /** WP-93: the plan view of a version (annotations); default the plain Markdown. */
  renderPlan?: (text: string) => ReactNode;
  /** WP-140 §1: the text of the shown version for "Copy plan" in the header (null while loading). */
  onShown?: (text: string | null) => void;
  /** WP-140 §2: the shown version (status of the compared version's annotations); null = the file. */
  shownVersion?: number | null;
  /** WP-140 §2: its open decision ("Take over"). */
  openDecision?: PlanDecision | null;
  /** WP-140 §2: "Show in vN" of an old annotation. */
  onReveal?: (target: RevealTarget) => void;
}) {
  const { t, tError } = useI18n();
  const { Markdown } = useFeatureSlots();
  const shown = text.text;
  useEffect(() => {
    onShown?.(shown);
  }, [onShown, shown]);
  const loading = <LoadingRows label={t('decisions.panel.loading')} />;
  if (text.text === null) {
    if (text.error !== null) {
      return (
        <Alert tone="error" title={t('decisions.panel.loadError')}>
          {tError(text.error)}
        </Alert>
      );
    }
    return loading;
  }
  if (mode === 'changes' && previous !== null) {
    if (previous.text.text === null) {
      if (previous.text.error !== null) {
        return (
          <Alert tone="error" title={t('decisions.panel.loadError')}>
            {tError(previous.text.error)}
          </Alert>
        );
      }
      return <LoadingRows label={t('decisions.panel.diffLoading')} />;
    }
    return (
      <>
        {/* WP-93: what the user annotated on the version before, next to what changed since. */}
        <PreviousAnnotations
          sessionKey={sessionKey}
          version={previous.version}
          text={previous.text.text}
          next={shownVersion === null ? null : { version: shownVersion, text: text.text }}
          openDecision={openDecision}
          onReveal={onReveal}
        />
        <Suspense fallback={<LoadingRows label={t('decisions.panel.diffLoading')} />}>
          <PlanDiff oldText={previous.text.text} newText={text.text} previousVersion={previous.version} />
        </Suspense>
      </>
    );
  }
  if (renderPlan !== undefined) return renderPlan(text.text);
  return <Markdown text={text.text} sessionKey={sessionKey} />;
}

/**
 * A stored version (`plan.read`, or the text the client already knows). WP-140 §2: the plan view
 * compares it with v(n−1) (`prior`), "Changes" with the chosen base (default v(n−1)).
 */
function VersionContent({
  sessionKey,
  version,
  entry,
  prior,
  base,
  mode,
  decision,
  onShown,
  reveal,
  onReveal,
}: {
  sessionKey: string;
  version: number;
  entry: PlanVersionEntry | null;
  /** The version before (usually v(n−1)). */
  prior: PlanVersionEntry | null;
  /** The base of "Changes" (default `prior`). */
  base: PlanVersionEntry | null;
  mode: PanelMode;
  /** The open or expired decision of this version (WP-93: its annotations), else null. */
  decision: PlanDecision | null;
  onShown: (text: string | null) => void;
  reveal: PlanReveal | null;
  onReveal: (target: RevealTarget) => void;
}) {
  const text = usePlanText(sessionKey, version, entry?.knownText ?? null);
  const priorText = usePlanText(sessionKey, prior?.version ?? null, knownTextOf(entry, prior, version));
  const compared = base ?? prior;
  const baseText = usePlanText(
    sessionKey,
    mode === 'changes' && compared !== null ? compared.version : null,
    knownTextOf(entry, compared, version),
  );
  const previous: VersionText | null =
    prior === null || priorText.text === null ? null : { version: prior.version, text: priorText.text };
  const openDecision = decision?.state === 'open' ? decision : null;
  // WP-141: an answered version shows the review this window saw on it (an expired one its own).
  const seenReview = useSeenPlanReview(sessionKey, decision === null ? version : null);
  // WP-93: the open version takes annotations; an answered or expired one shows what it carries.
  // WP-140 §2: above the plan what became of the annotations on v(n−1).
  const renderPlan = (plan: string) => {
    const header =
      previous === null ? null : (
        <PreviousAnnotations
          sessionKey={sessionKey}
          version={previous.version}
          text={previous.text}
          next={{ version, text: plan }}
          openDecision={openDecision}
          onReveal={onReveal}
        />
      );
    return openDecision !== null ? (
      <OpenPlanAnnotations
        sessionKey={sessionKey}
        decision={openDecision}
        previous={previous}
        header={header}
        reveal={reveal}
      />
    ) : (
      <VersionAnnotations
        sessionKey={sessionKey}
        version={version}
        text={plan}
        known={decision === null ? null : decision.annotations}
        previous={previous}
        header={header}
        reveal={reveal}
        review={decision === null ? seenReview : decision.review}
      />
    );
  };
  return (
    <PlanBody
      sessionKey={sessionKey}
      text={text}
      mode={mode}
      previous={compared === null ? null : { version: compared.version, text: baseText }}
      renderPlan={renderPlan}
      onShown={onShown}
      shownVersion={version}
      openDecision={openDecision}
      onReveal={onReveal}
    />
  );
}

/**
 * The plan file: live from the running `Write` (Markdown of the streamed `content`, "being
 * written…"), else its content from `GET /api/file` (again after every finished write); a failed
 * load shows the plan of the decision instead.
 */
function CurrentContent({
  sessionKey,
  path,
  liveItemId,
  stamp,
  fallback,
  latest,
  mode,
  onShown,
}: {
  sessionKey: string;
  path: string | null;
  liveItemId: string | null;
  stamp: string;
  fallback: string | null;
  latest: PlanVersionEntry | null;
  mode: PanelMode;
  onShown: (text: string | null) => void;
}) {
  const t = useT();
  const live = liveItemId !== null;
  const file = usePlanFileText(sessionKey, path, stamp, !live);
  const latestText = usePlanText(
    sessionKey,
    mode === 'changes' && latest !== null && !live ? latest.version : null,
    latest?.knownText ?? null,
  );
  if (live) return <LivePreview sessionKey={sessionKey} itemId={liveItemId} />;
  if (path === null) {
    // The file is gone (e.g. a new conversation) – the plan of the decision, if there is one.
    return fallback === null ? (
      <EmptyState />
    ) : (
      <PlanBody
        sessionKey={sessionKey}
        text={{ text: fallback, error: null, loading: false }}
        mode="plan"
        previous={null}
        onShown={onShown}
      />
    );
  }
  let text: TextState = file;
  let note: ReactNode = null;
  if (file.text === null && file.error !== null && fallback !== null) {
    text = { text: fallback, error: null, loading: false };
    note = (
      <p data-slot="plan-file-fallback" className="text-muted-foreground mb-2 text-2xs">
        {t('decisions.panel.fileFallback')}
      </p>
    );
  }
  return (
    <>
      {note}
      <PlanBody
        sessionKey={sessionKey}
        text={text}
        mode={mode}
        previous={latest === null ? null : { version: latest.version, text: latestText }}
        onShown={onShown}
      />
    </>
  );
}

/** Markdown of the streamed `Write` input – re-renders with every delta of that one item. */
function LivePreview({ sessionKey, itemId }: { sessionKey: string; itemId: string }) {
  const { Markdown } = useFeatureSlots();
  const item = useItem(sessionKey, itemId);
  const text = item?.kind === 'tool_call' ? liveWriteContent(item) : '';
  return (
    <div data-slot="plan-live">
      <Markdown text={text} sessionKey={sessionKey} />
    </div>
  );
}

function VersionMenu({
  view,
  entries,
  hasFile,
  live,
  onChoose,
}: {
  view: PlanPanelView;
  entries: readonly PlanVersionEntry[];
  hasFile: boolean;
  live: boolean;
  onChoose: (view: PlanPanelView) => void;
}) {
  const { t, format } = useI18n();
  const value =
    view === 'current' ? t('decisions.panel.current') : t('decisions.panel.versionItem', { version: view });
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="icon-sm"
          data-slot="plan-version-menu"
          aria-label={t('decisions.panel.versionMenuValue', { value })}
          title={t('decisions.panel.versionMenu')}
          className="shrink-0"
        >
          <ChevronDownIcon aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-w-96 min-w-60">
        <DropdownMenuLabel>{t('decisions.panel.versionMenu')}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={viewKey(view)}
          onValueChange={(key) => {
            const next = parseViewKey(key);
            if (next !== null) onChoose(next);
          }}
        >
          {hasFile || live ? (
            <DropdownMenuRadioItem value="current" className="items-start">
              <span className="grid min-w-0 gap-0.5">
                <span className="font-medium">{t('decisions.panel.current')}</span>
                <span className="text-muted-foreground text-2xs">
                  {live ? t('decisions.panel.currentWriting') : t('decisions.panel.currentHint')}
                </span>
              </span>
            </DropdownMenuRadioItem>
          ) : null}
          {entries.map((entry) => (
            <DropdownMenuRadioItem key={entry.version} value={viewKey(entry.version)} className="items-start">
              <span className="grid min-w-0 gap-0.5">
                <span className="flex flex-wrap items-baseline gap-x-1.5">
                  <span className="font-medium">
                    {t('decisions.panel.versionItem', { version: entry.version })}
                  </span>
                  <span className="text-muted-foreground text-2xs">{planStatusLabel(entry.status, t)}</span>
                </span>
                {entry.createdAt === null && entry.stored ? null : (
                  <span className="text-muted-foreground text-2xs">
                    {entry.createdAt === null ? null : (
                      <time dateTime={entry.createdAt}>{format.dateTime(entry.createdAt)}</time>
                    )}
                    {entry.stored ? null : (
                      <span className={cn(entry.createdAt !== null && 'ml-1.5')}>
                        {t('decisions.panel.notStored')}
                      </span>
                    )}
                  </span>
                )}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** WP-140 §2: the base of "Changes" – v(n−1) or any older stored version. */
function CompareBaseMenu({
  base,
  previous,
  options,
  onChoose,
}: {
  base: PlanVersionEntry;
  /** The default base (v(n−1)). */
  previous: PlanVersionEntry;
  /** Older versions, newest first. */
  options: readonly PlanVersionEntry[];
  onChoose: (version: number) => void;
}) {
  const t = useT();
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          data-slot="plan-compare-base"
          aria-label={t('decisions.changes.baseValue', { version: base.version })}
        >
          <GitCompareArrowsIcon aria-hidden />
          {t('decisions.changes.baseButton')}
          <ChevronDownIcon aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-48">
        <DropdownMenuLabel>{t('decisions.changes.base')}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={String(base.version)}
          onValueChange={(value) => {
            const version = Number(value);
            if (Number.isInteger(version)) onChoose(version);
          }}
        >
          {options.map((option) => (
            <DropdownMenuRadioItem
              key={option.version}
              value={String(option.version)}
              className="items-start"
            >
              <span className="flex flex-wrap items-baseline gap-x-1.5">
                <span className="font-medium">
                  {t('decisions.changes.baseItem', { version: option.version })}
                </span>
                <span className="text-muted-foreground text-2xs">
                  {option.version === previous.version
                    ? t('decisions.changes.basePrevious')
                    : planStatusLabel(option.status, t)}
                </span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Content of the side panel tab "Plan" (slot `PlanPanel`, ADR-148/150; lazy chunk of
 * PlanSidePanel): the plan file live while Claude writes it, every stored version (`plan.list`,
 * newest first, with its status) as Markdown or as the line diff to the version before, the plan
 * file as a `FileLink`, and "Go to decision" while a plan decision waits. It stays usable after the
 * approval (header "Plan", WP-58) and never answers anything. Which version shows: the user's
 * pick, else the automatic rule (lib/plan-versions.ts). WP-140 §2 (ADR-291): "+N −M to v(n−1)" and
 * the plan's length in the header (WP-167: title row and one row of tools, lib/plan-toolbar.ts), changes in the readable plan, a base for "Changes" (v(n−1) or
 * any older stored version) and "Show in vN" of the previous annotations (switches to the plan).
 * WP-140 §4 (ADR-293): shortcuts while the focus is inside the tab – D switches "Plan"/"Changes",
 * ? opens the overview (keyboard button in the header); J / K belong to the annotator.
 */
const PlanPanel = memo(function PlanPanel({ sessionKey }: { sessionKey: string }) {
  const { t, tError } = useI18n();
  const { FileLink } = useFeatureSlots();
  const detail = useSessionDetail(sessionKey);
  const decisions = useDecisions(sessionKey);
  const copy = usePlanPanel(sessionKey);
  const choice = usePlanViewChoice(sessionKey);
  const planMode = useSummarySelector(sessionKey, (summary) => summary.permissionMode === 'plan', false);
  const outcomes = useSessionSelector(sessionKey, selectDecisionOutcomes, NO_OUTCOMES);
  const [mode, setMode] = useState<PanelMode>('plan');
  // WP-140 §2: "Show in vN" and the base of "Changes", each for the view it was chosen in.
  const [reveal, setReveal] = useState<(PlanReveal & { view: string }) | null>(null);
  const [baseChoice, setBaseChoice] = useState<{ view: string; version: number } | null>(null);
  // WP-140 §4: the tab is the scope of its shortcuts (focusable, so a click into it counts).
  const sectionRef = useRef<HTMLElement>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // WP-167: where the plan view renders its bar (lib/plan-toolbar.ts).
  const [toolbarPlace, setToolbarPlace] = useState<HTMLElement | null>(null);

  const planDecisions = decisions.filter(isPlanDecision);
  const newestDecision = planDecisions.at(-1) ?? null;
  // WP-141: the reviews of the plan decisions, for their versions once answered.
  useEffect(() => {
    for (const decision of decisions) {
      if (isPlanDecision(decision)) rememberPlanReview(sessionKey, decision.version, decision.review);
    }
  }, [decisions, sessionKey]);
  const refreshKey = `${String(detail?.latestPlanVersion ?? '')}|${planDecisions.map((d) => `${d.id}:${d.state}`).join(',')}`;
  const list = usePlanVersions(sessionKey, refreshKey);
  const entries = useMemo(
    () => mergePlanVersions(list.versions, decisions, outcomes, copy),
    [copy, decisions, list.versions, outcomes],
  );
  // The plan file: the engine's, else the open decision's, the copy's or the newest version's.
  const knownPath =
    detail?.planFile?.path ??
    newestDecision?.planFilePath ??
    copy?.planFilePath ??
    entries[0]?.planFilePath ??
    null;
  const activity = usePlanFileActivity(sessionKey, { planPath: knownPath, planMode });
  const filePath = knownPath ?? activity.path;
  const fileWrittenAt = newest(activity.writtenAt, parseTime(detail?.planFile?.updatedAt));
  const view = resolvePlanView(choice, {
    liveItemId: activity.liveItemId,
    hasFile: filePath !== null,
    fileWrittenAt,
    entries,
  });
  const live = view === 'current' && activity.liveItemId !== null;
  // WP-151: a version opened from the search learns, once the list is here, what was current then.
  const basisPending = choice?.basisPending === true;
  const newestVersion = entries[0]?.version ?? null;
  useEffect(() => {
    if (basisPending && !list.loading) settlePlanBasis(sessionKey, newestVersion, activity.liveItemId);
  }, [basisPending, list.loading, newestVersion, activity.liveItemId, sessionKey]);
  const entry =
    typeof view === 'number' ? (entries.find((candidate) => candidate.version === view) ?? null) : null;
  const previous = typeof view === 'number' ? previousPlanVersion(entries, view) : (entries[0] ?? null);
  const shownKey = view === null ? null : viewKey(view);
  const baseOptions =
    view === null
      ? []
      : entries.filter(
          (candidate) =>
            (view === 'current' || candidate.version < view) &&
            (candidate.stored || candidate.knownText !== null),
        );
  const chosenBase =
    baseChoice?.view === shownKey
      ? baseOptions.find((candidate) => candidate.version === baseChoice.version)
      : undefined;
  const base = chosenBase ?? previous;
  const canDiff = previous !== null && !live;
  const effectiveMode: PanelMode = mode === 'changes' && canDiff ? 'changes' : 'plan';
  const pending = entries.find((candidate) => isPendingStatus(candidate.status)) ?? null;
  const headingId = useId();
  const fallback = newestDecision?.plan ?? copy?.plan ?? entries[0]?.knownText ?? null;
  const viewDecision =
    typeof view === 'number' ? (planDecisions.find((decision) => decision.version === view) ?? null) : null;
  const stamp = `${detail?.planFile?.updatedAt ?? ''}|${String(activity.writtenAt ?? '')}`;
  // WP-140 §1: "Copy plan" copies the Markdown of what the content shows (reported by PlanBody,
  // tagged with its view; nothing while Claude writes the file).
  const [shown, setShown] = useState<{ view: string; text: string } | null>(null);
  const reportShown = (text: string | null) => {
    setShown((previousShown) => {
      if (text === null || shownKey === null) return null;
      return previousShown?.view === shownKey && previousShown.text === text
        ? previousShown
        : { view: shownKey, text };
    });
  };
  const copyText = !live && shown !== null && shown.view === shownKey ? shown.text : null;
  // WP-140 §2: "+N −M to v(n−1)" of a version (always to the version before it) and its length.
  const priorText = usePlanText(
    sessionKey,
    typeof view === 'number' && previous !== null ? previous.version : null,
    typeof view === 'number' ? knownTextOf(entry, previous, view) : null,
  );
  const stats = usePlanLineStats(typeof view === 'number' ? priorText.text : null, copyText);
  const lineCount = copyText === null ? null : countPlanLines(copyText);

  const revealAt = (target: RevealTarget) => {
    if (shownKey === null) return;
    setMode('plan');
    setReveal((current) => ({ ...target, token: (current?.token ?? 0) + 1, view: shownKey }));
  };
  const shownReveal = reveal !== null && reveal.view === shownKey ? reveal : null;

  // WP-140 §4: D switches "Plan" / "Changes"; the focus stays in the tab when its element goes away.
  useShortcut(
    {
      id: 'decisions.plan.toggleChanges',
      keys: PLAN_KEYS.changes,
      description: 'decisions.shortcuts.toggleChanges',
      scopeRef: sectionRef,
      run: () => {
        if (!canDiff) return false;
        setReveal(null);
        setMode(effectiveMode === 'changes' ? 'plan' : 'changes');
        requestAnimationFrame(() => {
          const section = sectionRef.current;
          if (section !== null && !section.contains(document.activeElement)) {
            section.focus({ preventScroll: true });
          }
        });
        return true;
      },
    },
    previous !== null,
  );
  // `?` inside the tab: the overview of its shortcuts (it links to the window's help).
  useShortcut({
    id: 'decisions.plan.shortcuts',
    keys: PLAN_KEYS.help,
    description: 'decisions.shortcuts.overview',
    scopeRef: sectionRef,
    hidden: true,
    run: () => {
      setShortcutsOpen((open) => !open);
      return true;
    },
  });

  const choose = (next: PlanPanelView) => {
    setReveal(null);
    choosePlanView(sessionKey, {
      view: next,
      decisionId: null,
      basisVersion: entries[0]?.version ?? null,
      basisLiveItemId: activity.liveItemId,
    });
  };

  let title: string;
  if (view === null) title = t('decisions.kind.plan');
  else if (view === 'current') title = t('decisions.panel.currentTitle');
  else title = t('decisions.panel.title', { version: view });

  return (
    <section
      ref={sectionRef}
      data-plan-panel={sessionKey}
      data-slot="plan-panel"
      data-plan-view={view === null ? 'none' : viewKey(view)}
      data-plan-mode={effectiveMode}
      aria-labelledby={headingId}
      aria-busy={list.loading}
      // WP-140 §4: a click into the tab puts the focus here (scope of its shortcuts), never a ring.
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col outline-none"
    >
      {/* WP-167: two rows (title, version and file; tools) – the plan's outline is the third. */}
      <header className="@container/planhead shrink-0 border-b px-3 py-1.5">
        <div className="flex min-h-7 min-w-0 items-center gap-1.5" data-slot="plan-title-row">
          <h2 id={headingId} className="text-ui min-w-0 shrink-0 truncate font-semibold">
            {title}
          </h2>
          {view === null ? null : (
            <VersionMenu
              view={view}
              entries={entries}
              hasFile={filePath !== null}
              live={activity.liveItemId !== null}
              onChoose={choose}
            />
          )}
          {entry === null ? null : (
            <Badge
              variant={STATUS_BADGE[entry.status.kind]}
              data-slot="plan-status"
              className="min-w-0 truncate"
            >
              {planStatusLabel(entry.status, t)}
            </Badge>
          )}
          {live ? (
            <Badge variant="info" data-slot="plan-writing">
              <Spinner label={t('decisions.panel.writing')} className="size-3" />
              {t('decisions.panel.currentWriting')}
            </Badge>
          ) : null}
          {filePath === null ? null : (
            <span className="text-muted-foreground min-w-0 flex-1 truncate text-2xs" data-slot="plan-file">
              <span className="sr-only">{t('decisions.panel.file')}</span>
              <FileLink sessionKey={sessionKey} path={filePath} verify={false} variant="chip" />
            </span>
          )}
          <span className="ml-auto inline-flex shrink-0 items-center">
            {copyText === null ? null : (
              <CopyButton text={copyText} label={t('decisions.panel.copyPlan')} className="shrink-0" />
            )}
            <PlanShortcutsHelp open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
            {pending === null ? null : (
              <Button
                variant="ghost"
                size="sm"
                title={t('decisions.panel.goTo')}
                onClick={() => {
                  focusDecision(sessionKey, pending.decisionId);
                }}
              >
                <ArrowDownToLineIcon aria-hidden />
                <span className={TOOL_LABEL}>{t('decisions.panel.goTo')}</span>
              </Button>
            )}
          </span>
        </div>
        {view === null ? null : (
          // One row whatever the width: secondary tools drop their labels, then the row scrolls.
          <div
            className="relative mt-1 flex min-w-0 items-center gap-1.5 overflow-x-auto empty:hidden"
            data-slot="plan-tools-row"
          >
            {previous === null ? null : (
              <ToggleGroup
                type="single"
                size="sm"
                variant="outline"
                value={effectiveMode}
                aria-label={t('decisions.panel.view')}
                className="shrink-0"
                onValueChange={(next) => {
                  if (next !== 'plan' && next !== 'changes') return;
                  setReveal(null);
                  setMode(next);
                }}
              >
                <ToggleGroupItem
                  value="plan"
                  className="flex-none px-2"
                  title={t('decisions.panel.viewPlan')}
                >
                  <FileTextIcon aria-hidden />
                  <span className={TOOL_LABEL}>{t('decisions.panel.viewPlan')}</span>
                </ToggleGroupItem>
                {/* No diff while the file is being written (it changes with every delta). */}
                <ToggleGroupItem
                  value="changes"
                  className="flex-none px-2"
                  disabled={!canDiff}
                  title={t('decisions.panel.viewChanges', { version: (base ?? previous).version })}
                >
                  <GitCompareArrowsIcon aria-hidden />
                  <span className={TOOL_LABEL}>
                    {t('decisions.panel.viewChanges', { version: (base ?? previous).version })}
                  </span>
                </ToggleGroupItem>
              </ToggleGroup>
            )}
            {effectiveMode === 'changes' && previous !== null && base !== null && baseOptions.length > 1 ? (
              <CompareBaseMenu
                base={base}
                previous={previous}
                options={baseOptions}
                onChoose={(version) => {
                  if (shownKey !== null) setBaseChoice({ view: shownKey, version });
                }}
              />
            ) : null}
            {stats === null || previous === null ? null : (
              <PlanChangeStats
                stats={stats}
                version={previous.version}
                className="shrink-0 @max-md/planhead:hidden"
              />
            )}
            {lineCount === null ? null : (
              <span
                data-slot="plan-size"
                className={cn('text-muted-foreground shrink-0 text-2xs tabular-nums', TOOL_LABEL)}
              >
                {t('decisions.changes.lines', { count: lineCount })}
              </span>
            )}
            {/* The bar of the plan view (annotations, review, "Keep planning"). */}
            <div ref={setToolbarPlace} className="flex min-w-0 flex-1 items-center empty:hidden" />
          </div>
        )}
      </header>
      {list.error === null ? null : (
        <div className="shrink-0 px-3 pt-2">
          <Alert tone="warning" title={t('decisions.panel.listError')}>
            {tError(list.error)}
          </Alert>
        </div>
      )}
      {view === null ? (
        list.loading ? (
          <div className="px-4 py-3">
            <LoadingRows label={t('decisions.panel.loading')} />
          </div>
        ) : (
          <EmptyState />
        )
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3" data-slot="plan-content">
          <PlanToolbarPlace value={toolbarPlace}>
            <PlanShortcutScope value={sectionRef}>
              {view === 'current' ? (
                <CurrentContent
                  sessionKey={sessionKey}
                  path={filePath}
                  liveItemId={activity.liveItemId}
                  stamp={stamp}
                  fallback={fallback}
                  latest={base}
                  mode={effectiveMode}
                  onShown={reportShown}
                />
              ) : (
                <VersionContent
                  key={view}
                  sessionKey={sessionKey}
                  version={view}
                  entry={entry}
                  prior={previous}
                  base={base}
                  mode={effectiveMode}
                  decision={viewDecision}
                  onShown={reportShown}
                  reveal={shownReveal}
                  onReveal={revealAt}
                />
              )}
            </PlanShortcutScope>
          </PlanToolbarPlace>
        </div>
      )}
    </section>
  );
});

export default PlanPanel;
