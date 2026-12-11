import { useEffect, useState } from 'react';
import type { HostId } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import type { ScheduleRun, ScheduleSummary } from '@shared/schedules';
import { useI18n } from '@web/i18n';
import { errorPayloadOf } from '@web/state/connection';
import { sendHostCommand } from '@web/state/hosts';
import { Alert } from '@web/ui/alert';
import { Spinner } from '@web/ui/spinner';
import { useScheduleT } from '../i18n-lazy';
import type { WhenContext } from '../lib/run-text';
import { RunLine } from './RunLine';

type Loaded = { runs: readonly ScheduleRun[] } | { error: ErrorPayload };

/**
 * The history of one plan (WP-160 §4.9), open below its row: the last 50 due times from
 * `schedule.get`, newest first – loaded again when the plan's summary changes (a new run, a changed
 * outcome), the old list stays while it loads. Seeing it marks the plan's problems as seen
 * (`schedule.markSeen`, also for a problem that arrives while it is open).
 */
export function ScheduleHistory({
  hostId,
  schedule,
  context,
  onOpenSession,
}: {
  hostId: HostId;
  schedule: ScheduleSummary;
  context: WhenContext;
  onOpenSession: (sessionKey: string, archived: boolean) => void;
}) {
  const t = useScheduleT();
  const { tError } = useI18n();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const { id, problems } = schedule;
  const version = `${schedule.updatedAt}|${schedule.lastRun?.id ?? ''}|${schedule.lastRun?.outcome ?? ''}|${schedule.lastRun?.at ?? ''}`;

  useEffect(() => {
    let active = true;
    sendHostCommand(hostId, { name: 'schedule.get', scheduleId: id }).then(
      (result) => {
        if (active) setLoaded({ runs: result.runs });
      },
      (error: unknown) => {
        if (active) setLoaded({ error: errorPayloadOf(error) });
      },
    );
    return () => {
      active = false;
    };
  }, [hostId, id, version]);

  useEffect(() => {
    if (problems === 0) return;
    // Best effort: a refusal (connection lost) leaves the marker for the next look.
    sendHostCommand(hostId, { name: 'schedule.markSeen', scheduleId: id }).catch(() => undefined);
  }, [hostId, id, problems]);

  if (loaded === null) {
    return (
      <p
        data-slot="schedule-history-loading"
        className="text-muted-foreground flex items-center gap-1.5 py-1 text-xs"
      >
        <Spinner className="size-3" />
        {t('history.loading')}
      </p>
    );
  }
  if ('error' in loaded) {
    return (
      <Alert tone="error" className="my-1">
        {tError(loaded.error)}
      </Alert>
    );
  }
  if (loaded.runs.length === 0) {
    return <p className="text-muted-foreground py-1 text-xs">{t('history.empty')}</p>;
  }
  return (
    <ol
      data-slot="schedule-history"
      aria-label={t('history.label', { name: schedule.name })}
      className="grid gap-1 py-1 text-xs"
    >
      {[...loaded.runs].reverse().map((run) => (
        <li key={run.id}>
          <RunLine run={run} hostId={hostId} context={context} onOpenSession={onOpenSession} />
        </li>
      ))}
    </ol>
  );
}
