import {
  BrushCleaningIcon,
  CalendarPlusIcon,
  GitBranchIcon,
  PencilIcon,
  PlayIcon,
  Trash2Icon,
} from 'lucide-react';
import { useState } from 'react';
import type { HostId } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import { isScheduleDone, type ScheduleSummary } from '@shared/schedules';
import { useI18n } from '@web/i18n';
import { shortPath } from '@web/lib/path-display';
import { errorPayloadOf } from '@web/state/connection';
import { sendHostCommand } from '@web/state/hosts';
import { Alert } from '@web/ui/alert';
import { Badge } from '@web/ui/badge';
import { Button } from '@web/ui/button';
import { Disclosure } from '@web/ui/disclosure';
import { Switch } from '@web/ui/switch';
import { useScheduleT } from '../i18n-lazy';
import { describeRecurrence, formatOnce } from '../lib/describe';
import { doneText, doneTone, whenText, type WhenContext } from '../lib/run-text';
import { RunLine } from './RunLine';
import { ScheduleHistory } from './ScheduleHistory';

type Pending = 'pause' | 'run' | 'delete' | null;

/**
 * One plan in the list (WP-160 §4.9): name, folder, rhythm in words, the next due time (or "deferred
 * until …", paused – by the emergency stop named as such), the last run with its session, a warning
 * when its profile is gone; the switch active/paused, "Run now", Edit, Delete (asks inline first)
 * and the history. Without `manage` (another computer below the level "Manage") only "Run now" and
 * the history – switch, Edit and Delete are hidden (§4.2). Errors of an action show in the row.
 *
 * WP-161: a one-off plan reads "One-off · Tue, 12/14 09:00"; once done ("Done · ran on …", "Missed on
 * …") it has no switch and "Schedule again" (the form with a new time) instead of Edit. "3 worktrees
 * of runs" with "Clean up…" while runs of the plan keep their worktree (§G).
 */
export function ScheduleRow({
  hostId,
  schedule,
  manage,
  online,
  profileMissing,
  runWorktrees,
  context,
  expanded,
  onExpandedChange,
  onEdit,
  onReschedule,
  onCleanup,
  onOpenSession,
}: {
  hostId: HostId;
  schedule: ScheduleSummary;
  manage: boolean;
  online: boolean;
  profileMissing: boolean;
  /** Sessions of runs of this plan that still have their worktree. */
  runWorktrees: number;
  context: WhenContext;
  expanded: boolean;
  onExpandedChange: (open: boolean) => void;
  onEdit: () => void;
  /** "Schedule again" of a done one-off plan. */
  onReschedule: () => void;
  /** "Clean up…" of the run worktrees. */
  onCleanup: () => void;
  onOpenSession: (sessionKey: string, archived: boolean) => void;
}) {
  const t = useScheduleT();
  const { tError, language } = useI18n();
  const [pending, setPending] = useState<Pending>(null);
  const [error, setError] = useState<ErrorPayload | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { id, name } = schedule;
  const done = isScheduleDone(schedule);
  const tone = done ? doneTone(schedule) : 'ok';

  const act = (kind: Exclude<Pending, null>, run: () => Promise<unknown>) => {
    setPending(kind);
    setError(null);
    run().then(
      () => {
        setPending(null);
      },
      (caught: unknown) => {
        setPending(null);
        setError(errorPayloadOf(caught));
      },
    );
  };

  let next: string;
  if (done) next = doneText(schedule, context);
  else if (schedule.paused) next = schedule.pausedBy === 'stop' ? t('row.pausedByStop') : t('row.paused');
  else if (schedule.deferred !== null)
    next = t('row.deferred', { when: whenText(schedule.deferred.until, context) });
  else if (schedule.nextDueAt !== null) next = t('row.next', { when: whenText(schedule.nextDueAt, context) });
  else next = t('row.noNext');

  return (
    <li
      data-slot="schedule-row"
      data-schedule-id={id}
      data-paused={schedule.paused ? (schedule.pausedBy ?? 'user') : undefined}
      data-done={done ? 'true' : undefined}
      className="grid gap-1.5 rounded-md border px-3 py-2.5"
    >
      <div className="flex items-start gap-3">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="truncate text-sm font-medium">{name}</span>
            {schedule.problems > 0 ? (
              <Badge variant="warning" data-slot="schedule-problems">
                {t('row.problems', { count: schedule.problems })}
              </Badge>
            ) : null}
            {schedule.worktree === null ? null : (
              <Badge variant="outline">
                <GitBranchIcon aria-hidden />
                {t('row.worktree')}
              </Badge>
            )}
          </div>
          <span title={schedule.cwd} className="text-muted-foreground truncate font-mono text-2xs">
            {shortPath(schedule.cwd, 3)}
          </span>
          <span data-slot="schedule-rhythm-text" className="text-xs">
            {schedule.once === null
              ? describeRecurrence(schedule.recurrence, t, language)
              : t('row.once', {
                  when: formatOnce(schedule.once, context.now, context.zone, t, language),
                })}
          </span>
          <span
            data-slot={done ? 'schedule-done' : 'schedule-next'}
            className={
              (schedule.paused && schedule.pausedBy === 'stop' && !done) || tone === 'warning'
                ? 'text-warning text-xs'
                : tone === 'error'
                  ? 'text-destructive text-xs'
                  : 'text-muted-foreground text-xs'
            }
          >
            {next}
          </span>
        </div>
        {manage && !done ? (
          <Switch
            checked={!schedule.paused}
            disabled={!online || pending !== null}
            aria-label={t('row.active', { name })}
            data-action="schedule-active"
            onCheckedChange={(active) => {
              act('pause', () =>
                sendHostCommand(hostId, { name: 'schedule.setPaused', scheduleId: id, paused: !active }),
              );
            }}
            className="mt-0.5"
          />
        ) : null}
      </div>

      {profileMissing ? (
        <Alert tone="warning" data-slot="schedule-profile-missing">
          {t('row.missingProfile')}
        </Alert>
      ) : null}

      <div className="flex min-w-0 items-baseline gap-1.5 text-xs" data-slot="schedule-last-run">
        <span className="text-muted-foreground shrink-0">{t('row.lastRun')}</span>
        {schedule.lastRun === null ? (
          <span className="text-muted-foreground">{t('row.neverRun')}</span>
        ) : (
          <RunLine run={schedule.lastRun} hostId={hostId} context={context} onOpenSession={onOpenSession} />
        )}
      </div>

      {runWorktrees === 0 ? null : (
        <div
          className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs"
          data-slot="schedule-run-worktrees"
        >
          <GitBranchIcon aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
          <span className="text-muted-foreground">{t('row.runWorktrees', { count: runWorktrees })}</span>
          <Button
            size="sm"
            variant="link"
            data-action="schedule-cleanup"
            className="h-auto px-0"
            disabled={!online}
            onClick={onCleanup}
          >
            <BrushCleaningIcon aria-hidden />
            {t('row.cleanup')}
          </Button>
        </div>
      )}

      <div role="group" aria-label={t('row.actionsFor', { name })} className="flex flex-wrap gap-1.5">
        <Button
          size="sm"
          variant="outline"
          data-action="schedule-run-now"
          disabled={!online || pending !== null}
          onClick={() => {
            act('run', () => sendHostCommand(hostId, { name: 'schedule.runNow', scheduleId: id }));
          }}
        >
          <PlayIcon aria-hidden />
          {t('row.runNow')}
        </Button>
        {manage ? (
          <>
            {done ? (
              <Button
                size="sm"
                variant="ghost"
                data-action="schedule-reschedule"
                disabled={!online}
                onClick={onReschedule}
              >
                <CalendarPlusIcon aria-hidden />
                {t('row.reschedule')}
              </Button>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                data-action="schedule-edit"
                disabled={!online}
                onClick={onEdit}
              >
                <PencilIcon aria-hidden />
                {t('row.edit')}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              data-action="schedule-delete"
              disabled={!online || pending !== null}
              onClick={() => {
                setConfirmDelete(true);
              }}
            >
              <Trash2Icon aria-hidden />
              {t('row.delete')}
            </Button>
          </>
        ) : null}
      </div>

      {confirmDelete ? (
        <Alert
          tone="warning"
          data-slot="schedule-delete-confirm"
          title={t('row.deleteConfirm', { name })}
          actions={
            <>
              <Button
                size="sm"
                variant="outline"
                // The harmless choice takes the focus (a repeated Enter deletes nothing).
                autoFocus
                data-action="schedule-delete-keep"
                onClick={() => {
                  setConfirmDelete(false);
                }}
              >
                {t('row.keep')}
              </Button>
              <Button
                size="sm"
                variant="destructive"
                data-action="schedule-delete-confirm"
                disabled={pending !== null}
                onClick={() => {
                  setConfirmDelete(false);
                  act('delete', () => sendHostCommand(hostId, { name: 'schedule.delete', scheduleId: id }));
                }}
              >
                {t('row.delete')}
              </Button>
            </>
          }
        />
      ) : null}

      {error === null ? null : <Alert tone="error">{tError(error)}</Alert>}

      <Disclosure
        open={expanded}
        onOpenChange={onExpandedChange}
        header={<span className="text-xs font-medium">{t('row.history')}</span>}
        triggerClassName="-mx-1 self-start"
      >
        <div className="pl-5">
          <ScheduleHistory
            hostId={hostId}
            schedule={schedule}
            context={context}
            onOpenSession={onOpenSession}
          />
        </div>
      </Disclosure>
    </li>
  );
}
