import { SearchCheckIcon } from 'lucide-react';
import { memo } from 'react';
import { resolveFilePath } from '@web/lib/file-refs';
import { useFeatureSlots } from '@web/shell/slots';
import { useSessionPaths } from '@web/state/host-platform';
import { Badge, type BadgeProps } from '@web/ui/badge';
import { useLazyTranscriptT, type LazyTranscriptKey, type LazyTranscriptT } from '../i18n-lazy';
import { countBy, reviewReport, type ReviewFinding } from '../lib/findings';
import { firstLine } from '../lib/text';
import { expansionKey, useExpanded } from '../state/expansion';
import { useSessionCwd } from '../state/tasks';
import {
  CARD_CLASS,
  CardHeader,
  FailureText,
  deliveryState,
  failureText,
  type DeliveryState,
} from './delivery';
import type { ToolBodyProps, ToolRenderer } from './types';

/**
 * WP-131: the findings of a code review (`ReportFindings`) as a card of their own, always visible
 * (never in a step group, ADR-276). The CLI tells Claude not to print them as text – without the card
 * they would hide in a collapsed tool line. Each finding: severity, verdict and outcome as badges, the
 * headline, the file as a chip (opens the viewer at the line), the full statement and the failure
 * scenario. A long list shows its first findings and a button for the rest.
 */

type BadgeVariant = NonNullable<BadgeProps['variant']>;

interface BadgeSpec {
  key: LazyTranscriptKey;
  variant: BadgeVariant;
}

/** Known values in words and colors; any other value shows as it is (outline). */
const SEVERITIES = new Map<string, BadgeSpec>([
  ['important', { key: 'findings.severity.important', variant: 'destructive' }],
  ['pre_existing', { key: 'findings.severity.pre_existing', variant: 'warning' }],
  ['nit', { key: 'findings.severity.nit', variant: 'outline' }],
]);
const VERDICTS = new Map<string, BadgeSpec>([
  ['confirmed', { key: 'findings.verdict.confirmed', variant: 'outline' }],
  ['plausible', { key: 'findings.verdict.plausible', variant: 'outline' }],
]);
const OUTCOMES = new Map<string, BadgeSpec>([
  ['fixed', { key: 'findings.outcome.fixed', variant: 'success' }],
  ['skipped', { key: 'findings.outcome.skipped', variant: 'outline' }],
  ['no_change_needed', { key: 'findings.outcome.no_change_needed', variant: 'outline' }],
]);

/** Above this many findings the card shows `FINDINGS_PREVIEW` of them and a button for the rest. */
export const FINDINGS_COLLAPSE_ABOVE = 7;
export const FINDINGS_PREVIEW = 5;

function badgeOf(
  specs: ReadonlyMap<string, BadgeSpec>,
  value: string,
  lt: LazyTranscriptT,
): { variant: BadgeVariant; text: string } {
  // Verdicts come in capitals (CONFIRMED); the other fields in lower case.
  const spec = specs.get(value.toLowerCase());
  return spec === undefined
    ? { variant: 'outline', text: value }
    : { variant: spec.variant, text: lt(spec.key) };
}

function FindingBadge({
  specs,
  value,
  slot,
}: {
  specs: ReadonlyMap<string, BadgeSpec>;
  value: string | null;
  slot: string;
}) {
  const lt = useLazyTranscriptT();
  if (value === null) return null;
  const { variant, text } = badgeOf(specs, value, lt);
  return (
    <Badge variant={variant} data-slot={slot} data-value={value}>
      {text}
    </Badge>
  );
}

/** The file of a finding: a chip at the line when it resolves on the session's host, else text. */
function FindingFile({ sessionKey, finding }: { sessionKey: string; finding: ReviewFinding }) {
  const { FileLink } = useFeatureSlots();
  const rules = useSessionPaths(sessionKey);
  const cwd = useSessionCwd(sessionKey);
  if (finding.file === null) return null;
  const path = resolveFilePath(finding.file, cwd, rules);
  if (path === null) {
    const where = finding.line === null ? finding.file : `${finding.file}:${String(finding.line)}`;
    return <span className="text-muted-foreground font-mono text-xs break-all">{where}</span>;
  }
  return <FileLink sessionKey={sessionKey} path={path} line={finding.line} verify={false} variant="chip" />;
}

function FindingRow({ sessionKey, finding }: { sessionKey: string; finding: ReviewFinding }) {
  const lt = useLazyTranscriptT();
  return (
    <li
      data-slot="finding"
      data-severity={finding.severity ?? undefined}
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1 border-t pt-2 first:border-t-0 first:pt-0"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <FindingBadge specs={SEVERITIES} value={finding.severity} slot="finding-severity" />
        <FindingBadge specs={OUTCOMES} value={finding.outcome} slot="finding-outcome" />
        <FindingBadge specs={VERDICTS} value={finding.verdict} slot="finding-verdict" />
        <span data-slot="finding-title" className="min-w-0 text-sm font-medium break-words">
          {finding.title}
        </span>
      </div>
      {finding.file === null && finding.category === null ? null : (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <FindingFile sessionKey={sessionKey} finding={finding} />
          {finding.category === null ? null : (
            <span data-slot="finding-category" className="text-muted-foreground text-xs">
              {finding.category}
            </span>
          )}
        </div>
      )}
      {finding.summary === null ? null : (
        <p className="text-sm break-words whitespace-pre-wrap">{finding.summary}</p>
      )}
      {finding.scenario === null ? null : (
        <p
          data-slot="finding-scenario"
          className="text-muted-foreground text-xs break-words whitespace-pre-wrap"
        >
          <span className="font-medium">{lt('findings.scenario')}</span> {finding.scenario}
        </p>
      )}
    </li>
  );
}

const TITLES: Readonly<Record<Exclude<DeliveryState, 'sent'>, LazyTranscriptKey>> = {
  sending: 'findings.reporting',
  failed: 'findings.failed',
  stopped: 'findings.stopped',
};

const ReportFindingsCard = memo(function ReportFindingsCard({ item, sessionKey }: ToolBodyProps) {
  const lt = useLazyTranscriptT();
  // Kept outside the row: the virtual list unmounts rows that scroll away.
  const [showAll, setShowAll] = useExpanded(expansionKey(sessionKey, item.id, 'findings'), false);
  const state = deliveryState(item);
  const report = reviewReport(item.input);
  const findings = report?.findings ?? [];
  const title =
    state !== 'sent'
      ? lt(TITLES[state])
      : findings.length === 0
        ? lt('findings.none')
        : lt('findings.reported', { count: findings.length });
  const meta = [
    ...(report?.level === null || report?.level === undefined
      ? []
      : [lt('findings.level', { level: report.level })]),
    ...countBy(findings, 'outcome').map(
      ({ value, count }) => `${badgeOf(OUTCOMES, value, lt).text} ${String(count)}`,
    ),
  ].join(' · ');
  const collapsed = !showAll && findings.length > FINDINGS_COLLAPSE_ABOVE;
  const shown = collapsed ? findings.slice(0, FINDINGS_PREVIEW) : findings;
  return (
    <div
      data-item-kind="tool_call"
      data-tool={item.toolName}
      data-status={item.status}
      data-delivery={state}
      className={CARD_CLASS}
    >
      <CardHeader
        item={item}
        state={state}
        icon={SearchCheckIcon}
        title={title}
        meta={meta === '' ? null : meta}
      />
      {shown.length === 0 ? null : (
        <ol className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2" aria-label={lt('findings.listLabel')}>
          {shown.map((finding, index) => (
            // Findings carry no id; the list only grows while the input streams in (stable order).
            <FindingRow key={index} sessionKey={sessionKey} finding={finding} />
          ))}
        </ol>
      )}
      {findings.length > FINDINGS_COLLAPSE_ABOVE ? (
        <button
          type="button"
          data-slot="findings-toggle"
          aria-expanded={!collapsed}
          className="text-link focus-visible:ring-ring w-fit cursor-pointer rounded-sm text-xs underline-offset-2 outline-none hover:underline focus-visible:ring-2"
          onClick={() => {
            setShowAll(!showAll);
          }}
        >
          {collapsed ? lt('findings.showAll', { count: findings.length }) : lt('findings.showFewer')}
        </button>
      ) : null}
      <FailureText text={failureText(item, state)} />
    </div>
  );
});

export const reportFindingsRenderer: ToolRenderer = {
  icon: SearchCheckIcon,
  summary: (item) => {
    const first = reviewReport(item.input)?.findings[0];
    return first === undefined ? null : firstLine(first.title, 120);
  },
  Row: ReportFindingsCard,
};
