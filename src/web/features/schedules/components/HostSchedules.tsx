import { MonitorIcon } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import type { HostId } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import type { ScheduleId } from '@shared/schedules';
import { useI18n } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { HOST_BG } from '@web/lib/host-colors';
import { useNow } from '@web/state/clock';
import { errorPayloadOf } from '@web/state/connection';
import { useConnectionStatus, useSummaries } from '@web/state/hooks';
import { sendHostCommand } from '@web/state/hosts';
import { useVisibleByFolder } from '@web/state/presentation';
import { Alert } from '@web/ui/alert';
import { Button } from '@web/ui/button';
import { useScheduleT } from '../i18n-lazy';
import { shownTimeZone } from '../lib/describe';
import { runWorktreeCounts } from '../lib/run-cleanup';
import type { WhenContext } from '../lib/run-text';
import type { ScheduleHost } from '../lib/use-schedule-hosts';
import { ScheduleRow } from './ScheduleRow';

/** The clock of the list: due times read "09:00" / "tomorrow 09:00", updated each half minute. */
const LIST_TICK_MS = 30_000;

/** Key of a plan across computers (expanded histories). */
export function planKey(hostId: HostId, scheduleId: ScheduleId): string {
  return `${hostId}|${scheduleId}`;
}

/**
 * "Pause all" / "Resume all" of one computer (`schedule.setAllPaused`): "Resume all" once every plan
 * is paused (also after the emergency stop), else "Pause all". Only with `manage`.
 */
export function PauseAllButton({ host }: { host: ScheduleHost }) {
  const t = useScheduleT();
  const { tError } = useI18n();
  const online = useConnectionStatus(host.hostId) === 'open';
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ErrorPayload | null>(null);
  const plans = host.hostState.schedules;
  if (!host.manage || plans.length === 0) return null;
  const resume = plans.every((plan) => plan.paused);
  return (
    <span className="flex flex-col items-end gap-1">
      <Button
        size="sm"
        variant="outline"
        data-action={resume ? 'schedules-resume-all' : 'schedules-pause-all'}
        disabled={!online || pending}
        onClick={() => {
          setPending(true);
          setError(null);
          sendHostCommand(host.hostId, { name: 'schedule.setAllPaused', paused: !resume }).then(
            () => {
              setPending(false);
            },
            (caught: unknown) => {
              setPending(false);
              setError(errorPayloadOf(caught));
            },
          );
        }}
      >
        {resume ? t('dialog.resumeAll') : t('dialog.pauseAll')}
      </Button>
      {error === null ? null : <Alert tone="error">{tError(error)}</Alert>}
    </span>
  );
}

/**
 * The plans of one computer (WP-160 §4.9, §4.11): with several computers under its name (and its own
 * "Pause all"), the zone when it differs from the window's, a note when this window may only look.
 * WP-161: per plan the number of its runs' worktrees (sessions of this computer with `scheduledRun`
 * of the plan and a worktree that still exists).
 */
export function HostSchedules({
  host,
  withHeading,
  expanded,
  onExpandedChange,
  onEdit,
  onReschedule,
  onCleanup,
  onOpenSession,
}: {
  host: ScheduleHost;
  withHeading: boolean;
  expanded: ReadonlySet<string>;
  onExpandedChange: (key: string, open: boolean) => void;
  onEdit: (hostId: HostId, scheduleId: ScheduleId) => void;
  onReschedule: (hostId: HostId, scheduleId: ScheduleId) => void;
  onCleanup: (hostId: HostId, scheduleId: ScheduleId) => void;
  onOpenSession: (sessionKey: string, archived: boolean) => void;
}) {
  const t = useScheduleT();
  const { language } = useI18n();
  const headingId = useId();
  const now = useNow(LIST_TICK_MS);
  const online = useConnectionStatus(host.hostId) === 'open';
  const { hostState, hostId, label } = host;
  const entries = useSummaries();
  const runWorktrees = useMemo(() => runWorktreeCounts(entries, hostId), [entries, hostId]);
  const zone = hostState.timeZone;
  const shownZone = shownTimeZone(zone);
  const context: WhenContext = { now, zone, t, language };
  const profiles = new Set(hostState.profiles.map((profile) => profile.id));
  // WP-164: plans in projects hidden while presenting are left out ("Pause all" still means all).
  const plans = useVisibleByFolder(hostId, hostState.schedules);
  const name = label?.name ?? t('dialog.thisComputer');
  return (
    <section
      data-slot="schedule-host"
      data-host-id={hostId}
      aria-labelledby={withHeading ? headingId : undefined}
      aria-label={withHeading ? undefined : name}
      className="grid gap-2"
    >
      {withHeading ? (
        <div className="flex items-center gap-2">
          {label === null ? (
            <MonitorIcon aria-hidden className="text-muted-foreground size-3.5" />
          ) : (
            <span aria-hidden className={cn('size-2 rounded-full', HOST_BG[label.color])} />
          )}
          <h3 id={headingId} className="flex-1 text-sm font-semibold">
            {name}
          </h3>
          <PauseAllButton host={host} />
        </div>
      ) : null}
      {shownZone === null ? null : (
        <p data-slot="schedule-zone" className="text-muted-foreground text-2xs">
          {t('dialog.zone', { zone: shownZone })}
        </p>
      )}
      {host.manage ? null : (
        <p data-slot="schedule-read-only" className="text-muted-foreground text-2xs">
          {t('dialog.readOnly')}
        </p>
      )}
      {online ? null : <p className="text-warning text-2xs">{t('dialog.offline')}</p>}
      {plans.length === 0 ? (
        <p className="text-muted-foreground text-xs">{t('dialog.empty')}</p>
      ) : (
        <ul className="grid gap-2">
          {plans.map((schedule) => {
            const key = planKey(hostId, schedule.id);
            return (
              <ScheduleRow
                key={schedule.id}
                hostId={hostId}
                schedule={schedule}
                manage={host.manage}
                online={online}
                profileMissing={!profiles.has(schedule.profileId)}
                runWorktrees={runWorktrees.get(schedule.id) ?? 0}
                context={context}
                expanded={expanded.has(key)}
                onExpandedChange={(open) => {
                  onExpandedChange(key, open);
                }}
                onEdit={() => {
                  onEdit(hostId, schedule.id);
                }}
                onReschedule={() => {
                  onReschedule(hostId, schedule.id);
                }}
                onCleanup={() => {
                  onCleanup(hostId, schedule.id);
                }}
                onOpenSession={onOpenSession}
              />
            );
          })}
        </ul>
      )}
    </section>
  );
}
