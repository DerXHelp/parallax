import { CircleXIcon, ClockIcon, LoaderCircleIcon, ScrollTextIcon, SquareIcon } from 'lucide-react';
import { Fragment, useState, type ReactNode } from 'react';
import type { TaskRow } from '@shared/tasks';
import { useI18n } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { elapsedClock, roundedElapsed } from '@web/lib/elapsed';
import { taskName, taskQuietFor, type HeaderTask } from '@web/lib/header-tasks';
import { canStopTask } from '@web/lib/task-rows';
import { useNow } from '@web/state/clock';
import { stopTask } from '@web/state/tasks';
import { Button } from '@web/ui/button';
import { Spinner } from '@web/ui/spinner';
import { TASK_KIND_ICON } from '../running-tasks';
import { openTaskTranscript } from './actions';

/**
 * WP-147: the details card of a header task chip (hover or focus): name and runtime, agent type,
 * tokens and tool uses, what the agent does right now with the time of its last report ("no activity
 * for 3 min" as a warning, TASK_QUIET_MS), the progress summary – and "Transcript" (agents) and "Stop"
 * (running tasks). Ticks once per second while open.
 */
export function TaskDetails({ sessionKey, task }: { sessionKey: string; task: HeaderTask }) {
  const { t, format } = useI18n();
  const now = useNow(1000);
  const { row, state } = task;
  const failed = state === 'failed';
  const Icon = failed ? CircleXIcon : TASK_KIND_ICON[row.kind];
  const name = taskName(row);
  const quiet = taskQuietFor(row, now);
  const start = row.startedAt === null ? Number.NaN : Date.parse(row.startedAt);
  const facts: string[] = [];
  if (row.subagentType !== null) facts.push(row.subagentType);
  if (row.usage !== null) {
    facts.push(t('navigation.headerTasks.tokens', { count: format.compact(row.usage.totalTokens) }));
    facts.push(t('navigation.headerTasks.toolUses', { count: row.usage.toolUses }));
  }
  return (
    <div data-slot="header-task-card" data-state={state} className="grid min-w-0 gap-1.5">
      <div className="flex min-w-0 items-start gap-1.5">
        <Icon
          aria-hidden
          className={cn('mt-0.5 size-3.5 shrink-0', failed ? 'text-destructive' : 'text-status-working')}
        />
        <span className="text-ui min-w-0 flex-1 font-medium break-words">{name}</span>
        {!failed && Number.isFinite(start) ? (
          <span className="text-muted-foreground shrink-0 tabular-nums">{elapsedClock(now - start)}</span>
        ) : null}
      </div>
      {facts.length === 0 ? null : (
        <div className="text-muted-foreground flex flex-wrap gap-x-1 pl-5 text-2xs">
          {facts.map((fact, index) => (
            <Fragment key={fact}>
              {index === 0 ? null : <span aria-hidden>·</span>}
              <span>{fact}</span>
            </Fragment>
          ))}
        </div>
      )}
      {failed ? (
        <p className="text-destructive pl-5">
          {row.endedAt === null
            ? t('navigation.headerTasks.failed')
            : t('navigation.headerTasks.failedAt', { time: format.relative(row.endedAt, now, 'short') })}
        </p>
      ) : null}
      {!failed && row.activity !== null ? (
        <div data-slot="header-task-activity" className="flex min-w-0 items-center gap-1.5">
          {quiet === null ? (
            <LoaderCircleIcon aria-hidden className="text-status-working size-3 shrink-0" />
          ) : (
            <ClockIcon aria-hidden className="text-warning size-3 shrink-0" />
          )}
          <span className="shrink-0">{t('navigation.headerTasks.now')}</span>
          <span className="min-w-0 truncate font-mono text-2xs" title={row.activity}>
            {row.activity}
          </span>
          {row.activityAt === null || quiet !== null ? null : (
            <span className="text-muted-foreground ml-auto shrink-0 text-2xs tabular-nums">
              {t('navigation.headerTasks.ago', {
                time: format.duration(roundedElapsed(now - Date.parse(row.activityAt))),
              })}
            </span>
          )}
        </div>
      ) : null}
      {quiet === null ? null : (
        <p data-slot="header-task-quiet" className="text-warning pl-5 text-2xs">
          {t('navigation.headerTasks.quiet', { time: format.duration(roundedElapsed(quiet)) })}
        </p>
      )}
      {row.summary === null ? null : <p className="pl-5 break-words whitespace-pre-wrap">{row.summary}</p>}
      <TaskActions sessionKey={sessionKey} row={row} name={name} stoppable={!failed && canStopTask(row)} />
    </div>
  );
}

function TaskActions({
  sessionKey,
  row,
  name,
  stoppable,
}: {
  sessionKey: string;
  row: TaskRow;
  name: string;
  /** Running and stoppable like in the task panel (`canStopTask`, `TASK_STOP_BASH`). */
  stoppable: boolean;
}) {
  const { t } = useI18n();
  const [stopping, setStopping] = useState(false);
  const buttons: ReactNode[] = [];
  if (row.kind === 'agent' && row.taskId !== '') {
    buttons.push(
      <Button
        key="transcript"
        size="sm"
        variant="outline"
        data-slot="header-task-transcript"
        aria-label={t('navigation.headerTasks.transcriptLabel', { name })}
        onClick={() => {
          openTaskTranscript(sessionKey, row);
        }}
      >
        <ScrollTextIcon aria-hidden className="size-3" />
        {t('navigation.headerTasks.transcript')}
      </Button>,
    );
  }
  if (stoppable) {
    buttons.push(
      <Button
        key="stop"
        size="sm"
        variant="outline"
        data-slot="header-task-stop"
        disabled={stopping}
        aria-label={t('navigation.headerTasks.stopLabel', { name })}
        onClick={() => {
          setStopping(true);
          void stopTask(sessionKey, row.taskId).finally(() => {
            setStopping(false);
          });
        }}
      >
        {stopping ? <Spinner className="size-3" /> : <SquareIcon aria-hidden className="size-3" />}
        {t('navigation.headerTasks.stop')}
      </Button>,
    );
  }
  if (buttons.length === 0) return null;
  return <div className="border-border -mx-3 mt-1 flex gap-1.5 border-t px-3 pt-2">{buttons}</div>;
}
