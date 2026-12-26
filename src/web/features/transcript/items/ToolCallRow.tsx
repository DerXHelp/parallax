import { CirclePauseIcon, HourglassIcon, ShieldEllipsisIcon } from 'lucide-react';
import { memo, type ReactNode } from 'react';
import type { DecisionId } from '@shared/common';
import type { ToolCallItem } from '@shared/model';
import { useI18n, useT } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { shortPath } from '@web/lib/path-display';
import { focusDecision } from '@web/shell/decision-focus';
import { useDecision } from '@web/state/hooks';
import { Button } from '@web/ui/button';
import { BackgroundButton } from '../components/BackgroundButton';
import { Disclosure } from '../components/Disclosure';
import { ToolFileLink } from '../components/ToolFileLink';
import { ToolStatus } from '../components/ToolStatus';
import { useTranscriptSettings } from '../context';
import { useLazyTranscriptT } from '../i18n-lazy';
import { isCheckingPermission } from '../lib/grouping';
import { getToolRenderer } from '../renderers';
import { GenericToolBody } from '../renderers/generic';
import { ToolResultImages, toolLabel } from '../renderers/parts';
import type { ToolRenderer } from '../renderers/types';
import { expansionKey } from '../state/expansion';
import { useSessionCwd } from '../state/tasks';
import { decisionOutcomeText, type OutcomeTone } from './decision-outcome';

const TONE_CLASS: Readonly<Record<OutcomeTone, string>> = {
  success: 'text-success',
  warning: 'text-warning',
  error: 'text-destructive',
  muted: 'text-muted-foreground',
};

/**
 * A decision without outcome: open (tool call `awaiting_decision`) or expired after a server
 * restart (tool call `interrupted`, ADR-016, R2W-14) – hint + "Go to decision" (the decision bar of
 * WP-16 is the only operable instance). `useDecision` does not subscribe (the list does).
 */
function PendingDecisionLine({
  item,
  sessionKey,
  decisionId,
}: {
  item: ToolCallItem;
  sessionKey: string;
  decisionId: DecisionId;
}) {
  const t = useT();
  const decision = useDecision(sessionKey, decisionId);
  const expired = decision?.state === 'expired';
  if (!expired && item.status !== 'awaiting_decision') return null;
  const Icon = expired ? CirclePauseIcon : HourglassIcon;
  return (
    <div
      data-slot="decision-line"
      data-state={expired ? 'expired' : 'open'}
      className={cn(
        'ml-5 flex flex-wrap items-center gap-2 text-xs',
        expired ? 'text-warning' : 'text-status-waiting',
      )}
    >
      <Icon aria-hidden className="size-3.5" />
      {/* Open: the line above says it waits, the card says for what – here only the way there. */}
      {expired ? <span>{t('transcript.tool.decisionExpired')}</span> : null}
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          focusDecision(sessionKey, decisionId);
        }}
      >
        {t('transcript.tool.goToDecision')}
      </Button>
    </div>
  );
}

/**
 * Decision of a gated tool call (architecture §2.3e): while open or expired a hint + "Go to
 * decision", afterwards the outcome from `tool_call.decision.outcome`.
 */
function DecisionLine({ item, sessionKey }: { item: ToolCallItem; sessionKey: string }) {
  const t = useT();
  const ref = item.decision;
  if (ref === null) return null;
  if (ref.outcome === null) {
    return <PendingDecisionLine item={item} sessionKey={sessionKey} decisionId={ref.decisionId} />;
  }
  const { text, tone } = decisionOutcomeText(ref.outcome, t);
  return <p className={cn('ml-5 text-2xs', TONE_CLASS[tone])}>{text}</p>;
}

/**
 * WP-95: the CLI's automatic permission check holds the call longer than usual – a quiet hint in
 * the line (no extra row: the line keeps its height when the check ends).
 */
function PermissionCheckHint() {
  const lt = useLazyTranscriptT();
  return (
    <span
      data-slot="permission-check"
      className="text-muted-foreground inline-flex shrink-0 items-center gap-1 text-2xs"
    >
      <ShieldEllipsisIcon aria-hidden className="size-3 motion-safe:animate-pulse" />
      {lt('tool.checkingPermission')}
    </span>
  );
}

/**
 * One tool call as one expandable line (Plan "Chat-Ansicht"); details from the renderer registry,
 * pictures of the result as thumbnails below the line – also while it is collapsed (R4W-03).
 * A call on a file (renderer `file`, WP-55) shows the path as a `FileLink` next to the toggle –
 * a link cannot sit inside the toggle button –, with the line where the change or read starts.
 */
function ToolCallFrame({
  item,
  sessionKey,
  renderer,
  hideImages,
}: {
  item: ToolCallItem;
  sessionKey: string;
  renderer: ToolRenderer;
  hideImages: boolean;
}) {
  const { t, format } = useI18n();
  const Icon = renderer.icon;
  const label = toolLabel(item.toolName, t);
  const summary = renderer.summary?.(item, t) ?? null;
  const meta = item.status === 'streaming_input' ? null : (renderer.meta?.(item, t) ?? null);
  const Body = renderer.Body ?? GenericToolBody;
  const running = item.status === 'running' || item.status === 'background';
  const cwd = useSessionCwd(sessionKey);
  // While the input streams the path may still be incomplete.
  const file = item.status === 'streaming_input' ? null : (renderer.file?.(item) ?? null);
  // WP-65 §1.5: a running Bash call can move to the background (Ctrl+B in the terminal) – not in a
  // read-only transcript (WP-69: the subagent panel).
  const readOnly = useTranscriptSettings()?.readOnly === true;
  const background =
    item.toolName === 'Bash' && item.status === 'running' && !readOnly ? (
      <BackgroundButton sessionKey={sessionKey} toolUseId={item.toolUseId} title={summary ?? label} />
    ) : null;
  const metaParts: ReactNode = (
    <>
      {isCheckingPermission(item) ? <PermissionCheckHint /> : null}
      {meta === null ? null : (
        <span className="text-muted-foreground max-w-[40%] shrink-0 truncate font-mono text-2xs">{meta}</span>
      )}
      {running && item.elapsedSeconds !== null ? (
        <span className="text-muted-foreground shrink-0 text-2xs tabular-nums">
          {t('transcript.tool.elapsed', { seconds: format.number(item.elapsedSeconds) })}
        </span>
      ) : null}
    </>
  );
  return (
    <div
      data-item-kind="tool_call"
      data-tool={item.toolName}
      data-status={item.status}
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-0.5"
    >
      <Disclosure
        stateKey={expansionKey(sessionKey, item.id)}
        defaultOpen={renderer.defaultOpen?.(item) ?? false}
        triggerClassName={file === null ? undefined : 'flex-none max-w-[60%]'}
        header={
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs">
            <ToolStatus status={item.status} />
            <Icon aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
            <span className="shrink-0 font-medium">{label}</span>
            {file !== null ? null : (
              <>
                {summary === null ? null : (
                  <span className="text-muted-foreground min-w-0 truncate">{summary}</span>
                )}
                <span className="flex-1" />
                {metaParts}
              </>
            )}
          </span>
        }
        actions={
          file === null ? (
            (background ?? undefined)
          ) : (
            <span data-slot="tool-file" className="flex min-w-0 flex-1 items-center gap-1.5 text-xs">
              <span className="min-w-0 truncate *:max-w-full *:truncate *:align-bottom">
                <ToolFileLink sessionKey={sessionKey} path={file.path} line={file.line} cwd={cwd}>
                  {summary ?? shortPath(file.path, 3)}
                </ToolFileLink>
              </span>
              <span className="flex-1" />
              {metaParts}
            </span>
          )
        }
      >
        <div className="mt-1 mb-1.5 ml-5 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
          {item.status === 'streaming_input' ? (
            <p className="text-muted-foreground text-xs italic">{t('transcript.tool.preparing')}</p>
          ) : (
            <Body item={item} sessionKey={sessionKey} />
          )}
        </div>
      </Disclosure>
      {/* Pictures of the result without expanding the line, exactly once (R4W-03, Plan) – or in the
          gallery of its group / image run (WP-63 §1.5). */}
      {hideImages ? null : <ToolResultImages item={item} className="mb-1 ml-5" />}
      <DecisionLine item={item} sessionKey={sessionKey} />
    </div>
  );
}

export const ToolCallRow = memo(function ToolCallRow({
  item,
  sessionKey,
  hideImages = false,
}: {
  item: ToolCallItem;
  sessionKey: string;
  /** WP-63 §1.5: the pictures stand in a gallery (group, image run) – not again below the line. */
  hideImages?: boolean;
}) {
  const renderer = getToolRenderer(item.toolName);
  const Row = renderer.Row;
  if (Row !== undefined && (renderer.rowFor?.(item) ?? true))
    return <Row item={item} sessionKey={sessionKey} />;
  return <ToolCallFrame item={item} sessionKey={sessionKey} renderer={renderer} hideImages={hideImages} />;
});
