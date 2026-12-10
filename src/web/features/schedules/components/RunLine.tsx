import { makeSessionKey, type EntryId, type HostId } from '@shared/common';
import type { ScheduleRun } from '@shared/schedules';
import { useI18n } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { sessionTitle } from '@web/lib/session-title';
import { useDisplayStatus, useSummariesLoaded, useSummary } from '@web/state/hooks';
import { Badge } from '@web/ui/badge';
import { Button } from '@web/ui/button';
import { StatusIcon } from '@web/ui/status-icon';
import { useScheduleT } from '../i18n-lazy';
import { runText, runTone, whenText, type WhenContext } from '../lib/run-text';

/**
 * The session of a run (WP-160 §4.9): its title as a link (selects it and closes the dialog) and its
 * status – live from the summaries of its computer, so "waiting for you" shows while the dialog is
 * open. A session that is gone says so; before the summaries arrived nothing shows.
 */
export function RunSession({
  hostId,
  entryId,
  onOpen,
}: {
  hostId: HostId;
  entryId: EntryId;
  onOpen: (sessionKey: string, archived: boolean) => void;
}) {
  const t = useScheduleT();
  const sessionKey = makeSessionKey(hostId, entryId);
  const loaded = useSummariesLoaded(hostId);
  const summary = useSummary(sessionKey);
  const status = useDisplayStatus(sessionKey);
  if (summary === null) {
    return loaded ? (
      <span data-slot="run-session-gone" className="text-muted-foreground">
        {t('run.sessionGone')}
      </span>
    ) : null;
  }
  return (
    <span data-slot="run-session" className="inline-flex max-w-full min-w-0 items-center gap-1.5">
      <Button
        variant="link"
        size="sm"
        data-action="schedule-open-session"
        className="h-auto max-w-56 min-w-0 px-0"
        onClick={() => {
          onOpen(sessionKey, summary.archived);
        }}
      >
        <span className="truncate">{sessionTitle(summary)}</span>
      </Button>
      {status === null ? null : <StatusIcon kind={status.kind} showLabel className="text-xs" />}
      {summary.archived ? <Badge variant="outline">{t('run.archived')}</Badge> : null}
    </span>
  );
}

/** One history entry: when, what happened (tone by outcome), the session if there is one. */
export function RunLine({
  run,
  hostId,
  context,
  onOpenSession,
  className,
}: {
  run: ScheduleRun;
  hostId: HostId;
  context: WhenContext;
  onOpenSession: (sessionKey: string, archived: boolean) => void;
  className?: string;
}) {
  const { tError } = useI18n();
  const tone = runTone(run);
  return (
    <span
      data-slot="schedule-run"
      data-outcome={run.outcome}
      className={cn('flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5', className)}
    >
      <span className="text-muted-foreground shrink-0 tabular-nums">{whenText(run.dueAt, context)}</span>
      <span
        className={cn(
          'min-w-0',
          tone === 'warning' && 'text-warning',
          tone === 'error' && 'text-destructive',
        )}
      >
        {runText(run, context, tError)}
      </span>
      {run.entryId === null ? null : (
        <RunSession hostId={hostId} entryId={run.entryId} onOpen={onOpenSession} />
      )}
    </span>
  );
}
