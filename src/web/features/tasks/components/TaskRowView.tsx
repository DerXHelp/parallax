import {
  BotIcon,
  CircleXIcon,
  ClockIcon,
  LayersIcon,
  LoaderCircleIcon,
  LocateFixedIcon,
  MoreHorizontalIcon,
  ScrollTextIcon,
  SquareIcon,
  SquareTerminalIcon,
  WorkflowIcon,
  type LucideIcon,
} from 'lucide-react';
import { Fragment, memo, useState, type ReactNode } from 'react';
import { useI18n } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { elapsedClock, roundedElapsed } from '@web/lib/elapsed';
import { resolveFilePath } from '@web/lib/file-refs';
import { isFailedTask, taskName, taskQuietFor } from '@web/lib/header-tasks';
import { pathTail } from '@web/lib/path-display';
import { isInterruptedTask, type TaskKind, type TaskRow } from '@shared/tasks';
import { requestShell } from '@web/shell/requests';
import { useFeatureSlots } from '@web/shell/slots';
import { useNow } from '@web/state/clock';
import { useSessionPaths } from '@web/state/host-platform';
import { Button } from '@web/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@web/ui/dropdown-menu';
import { IconButton } from '@web/ui/icon-button';
import { Spinner } from '@web/ui/spinner';
import { canStopTask, commandRepeatsTitle, finishedDuration, summaryRepeatsTitle } from '../lib/rows';

/** A summary longer than this (or with more lines) starts folded to SUMMARY_FOLD_LINES lines. */
const SUMMARY_FOLD_CHARS = 280;
const SUMMARY_FOLD_LINES = 4;
const NEWLINE = '\n';

const KIND_ICON: Readonly<Record<TaskKind, LucideIcon>> = {
  agent: BotIcon,
  bash: SquareTerminalIcon,
  workflow: WorkflowIcon,
  other: LayersIcon,
};

const KNOWN_STATUSES = ['started', 'running', 'pending', 'completed', 'failed', 'stopped', 'killed'] as const;
type KnownStatus = (typeof KNOWN_STATUSES)[number];

function isKnownStatus(status: string): status is KnownStatus {
  return (KNOWN_STATUSES as readonly string[]).includes(status);
}

/** Runtime of a running task as a clock ("3:01"), ticking once per second. */
function LiveRuntime({ since }: { since: string }) {
  const now = useNow(1000);
  const start = Date.parse(since);
  if (!Number.isFinite(start)) return null;
  return <span className="tabular-nums">{elapsedClock(now - start)}</span>;
}

/**
 * WP-147: what a running task does right now (the CLI's progress text) and when it last reported –
 * after TASK_QUIET_MS without a report the time turns into a warning ("no activity for 3 min"; a
 * long tool call reports nothing meanwhile, so it never says "stuck").
 */
function Activity({ row }: { row: TaskRow }) {
  const { t, format } = useI18n();
  const now = useNow(1000);
  if (row.activity === null) return null;
  const quiet = taskQuietFor(row, now);
  return (
    <div
      data-slot="task-activity"
      data-quiet={quiet === null ? undefined : 'true'}
      className="grid gap-0.5 text-xs"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        {quiet === null ? (
          <LoaderCircleIcon aria-hidden className="text-status-working size-3 shrink-0" />
        ) : (
          <ClockIcon aria-hidden className="text-warning size-3 shrink-0" />
        )}
        <span className="shrink-0">{t('tasks.row.now')}</span>
        <span className="min-w-0 truncate font-mono text-2xs" title={row.activity}>
          {row.activity}
        </span>
        {quiet !== null || row.activityAt === null ? null : (
          <span className="text-muted-foreground ml-auto shrink-0 text-2xs tabular-nums">
            {t('tasks.row.ago', { time: format.duration(roundedElapsed(now - Date.parse(row.activityAt))) })}
          </span>
        )}
      </div>
      {quiet === null ? null : (
        <p data-slot="task-quiet" className="text-warning pl-4.5 text-2xs">
          {t('tasks.row.quiet', { time: format.duration(roundedElapsed(quiet)) })}
        </p>
      )}
    </div>
  );
}

/**
 * WP-154: the summary of a task – long ones (an agent's report) folded to four lines with "Show more".
 */
function Summary({ text }: { text: string }) {
  const { t } = useI18n();
  const long = text.length > SUMMARY_FOLD_CHARS || text.split(NEWLINE).length > SUMMARY_FOLD_LINES;
  const [open, setOpen] = useState(false);
  return (
    <div className="grid justify-items-start gap-0.5 pl-5">
      <p
        data-slot="task-summary"
        className={cn('text-xs break-words whitespace-pre-wrap', long && !open && 'line-clamp-4')}
      >
        {text}
      </p>
      {long ? (
        <Button
          size="sm"
          variant="link"
          data-slot="task-summary-toggle"
          aria-expanded={open}
          className="text-muted-foreground h-auto p-0 text-2xs"
          onClick={() => {
            setOpen((value) => !value);
          }}
        >
          {open ? t('tasks.row.less') : t('tasks.row.more')}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * One task of the panel (WP-55; WP-147 layout; WP-154): the description over the full width (up to two
 * lines) with "Show in transcript" and "Transcript" (agents) as symbols and – while it runs – a "…" menu
 * with "Stop" (WP-155: never a direct click on the card), the command of a shell,
 * then kind, agent type, runtime, tokens and tool uses with the status and end time of a finished task,
 * what a running task does right now, the summary (not when it only repeats the description) and the
 * output file (`FileLink`, no `verify` – the CLI named it). A failed task has a red frame and status.
 * `highlighted`: a header chip asked for this task.
 */
export const TaskRowView = memo(function TaskRowView({
  sessionKey,
  row,
  stopping,
  disabled,
  highlighted = false,
  onStop,
}: {
  sessionKey: string;
  row: TaskRow;
  stopping: boolean;
  /** "Stop all" runs: single stops wait. */
  disabled: boolean;
  highlighted?: boolean;
  onStop: (row: TaskRow) => void;
}) {
  const { t, format } = useI18n();
  const { FileLink } = useFeatureSlots();
  const rules = useSessionPaths(sessionKey);
  const failed = isFailedTask(row);
  const Icon = failed ? CircleXIcon : KIND_ICON[row.kind];
  // The same name as the task's chip in the header (WP-147).
  const title = taskName(row);
  const duration = row.running ? null : finishedDuration(row);
  // WP-74 (ADR-203): an agent opens its transcript (the agent id is its task id, WP-69); its output
  // file only holds the raw transcript JSON, so the link stays for shells and other tasks.
  const isAgent = row.kind === 'agent' && row.taskId !== '';
  const output = row.outputFile === null || isAgent ? null : resolveFilePath(row.outputFile, null, rules);
  const command = row.command === null || commandRepeatsTitle(row) ? null : row.command;
  const summary = row.summary === null || summaryRepeatsTitle(row) ? null : row.summary;
  const itemId = row.itemId;
  // WP-154: cut off while open (process exit, restart) – no end time, no final status.
  const status = isInterruptedTask(row)
    ? t('tasks.status.interrupted')
    : isKnownStatus(row.status)
      ? t(`tasks.status.${row.status}`)
      : row.status;
  const kind = row.kind === 'other' ? (row.taskType ?? '') : t(`tasks.kind.${row.kind}`);
  const facts: { key: string; node: ReactNode }[] = [];
  if (kind !== '') facts.push({ key: 'kind', node: kind });
  if (row.subagentType !== null) facts.push({ key: 'type', node: row.subagentType });
  if (row.running && row.startedAt !== null)
    facts.push({ key: 'runtime', node: <LiveRuntime since={row.startedAt} /> });
  if (duration !== null) {
    facts.push({
      key: 'runtime',
      node: (
        <span className="tabular-nums">
          {t('tasks.row.runtime', { duration: format.duration(duration) })}
        </span>
      ),
    });
  }
  if (row.usage !== null) {
    facts.push({
      key: 'tokens',
      node: t('tasks.row.tokens', { count: format.compact(row.usage.totalTokens) }),
    });
    facts.push({ key: 'tools', node: t('tasks.row.toolUses', { count: row.usage.toolUses }) });
  }
  return (
    <li
      data-slot="task-row"
      data-task-id={row.taskId}
      data-state={row.running ? 'running' : 'finished'}
      data-failed={failed ? 'true' : undefined}
      data-highlighted={highlighted ? 'true' : undefined}
      // WP-147: a header chip moves the focus here (keyboard users land on the task).
      tabIndex={-1}
      className={cn(
        'bg-card focus-visible:ring-ring grid min-w-0 scroll-my-2 grid-cols-[minmax(0,1fr)] gap-1 rounded-md border px-3 py-2 transition-shadow outline-none focus-visible:ring-2',
        failed && 'border-destructive/45',
        highlighted && 'ring-ring ring-2',
      )}
    >
      <div className="flex min-w-0 items-start gap-1.5">
        <Icon
          aria-hidden
          className={cn(
            'mt-0.5 size-3.5 shrink-0',
            failed ? 'text-destructive' : row.running ? 'text-status-working' : 'text-muted-foreground',
          )}
        />
        <span className="text-ui line-clamp-2 min-w-0 flex-1 font-medium break-words" title={title}>
          {title}
        </span>
        {itemId === null ? null : (
          <IconButton
            size="icon-xs"
            variant="ghost"
            data-slot="task-reveal"
            label={t('tasks.row.revealLabel', { description: title })}
            className="text-muted-foreground -my-0.5"
            onClick={() => {
              requestShell({ kind: 'revealItem', sessionKey, conversationId: null, itemId });
            }}
          >
            <LocateFixedIcon aria-hidden />
          </IconButton>
        )}
        {isAgent ? (
          <IconButton
            size="icon-xs"
            variant="ghost"
            data-slot="task-transcript"
            label={t('tasks.row.transcriptLabel', { description: title })}
            className="text-muted-foreground -my-0.5"
            onClick={() => {
              requestShell({
                kind: 'openSubagent',
                sessionKey,
                agentId: row.taskId,
                title,
                subagentType: row.subagentType,
              });
            }}
          >
            <ScrollTextIcon aria-hidden />
          </IconButton>
        ) : null}
        {canStopTask(row) ? (
          // WP-155: Stop is rarely wanted – behind "…", never a direct click on the card.
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton
                size="icon-xs"
                variant="ghost"
                data-slot="task-menu"
                disabled={stopping}
                label={t('tasks.row.moreLabel', { description: title })}
                className="text-muted-foreground -my-0.5"
              >
                {stopping ? <Spinner label={t('tasks.row.stopping')} /> : <MoreHorizontalIcon aria-hidden />}
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                variant="destructive"
                data-slot="task-stop"
                disabled={disabled}
                aria-label={t('tasks.row.stopLabel', { description: title })}
                onSelect={() => {
                  onStop(row);
                }}
              >
                <SquareIcon aria-hidden />
                {t('tasks.row.stop')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      {command === null ? null : (
        <code
          data-slot="task-command"
          className="text-muted-foreground block truncate pl-5 font-mono text-2xs"
          title={command}
        >
          {command.split(NEWLINE, 1)[0]}
        </code>
      )}
      {facts.length === 0 && row.running ? null : (
        <div className="text-muted-foreground flex flex-wrap items-center gap-x-1 pl-5 text-2xs">
          {facts.map((fact, index) => (
            <Fragment key={fact.key}>
              {index === 0 ? null : <span aria-hidden>·</span>}
              <span>{fact.node}</span>
            </Fragment>
          ))}
          {row.running ? null : (
            <span data-slot="task-status" className={cn('ml-auto shrink-0', failed && 'text-destructive')}>
              {row.endedAt === null
                ? status
                : t('tasks.row.ended', { status, time: format.time(row.endedAt) })}
            </span>
          )}
        </div>
      )}
      {row.running ? (
        <div className="pl-5">
          <Activity row={row} />
        </div>
      ) : null}
      {summary === null ? null : <Summary text={summary} />}
      {output === null ? null : (
        <p
          data-slot="task-output"
          className="text-muted-foreground flex min-w-0 items-center gap-1 pl-5 text-2xs"
        >
          <span className="shrink-0">{t('tasks.row.output')}</span>
          <span className="min-w-0 truncate *:max-w-full *:truncate *:align-bottom">
            <FileLink sessionKey={sessionKey} path={output} verify={false}>
              {pathTail(output, 3)}
            </FileLink>
          </span>
        </p>
      )}
    </li>
  );
});
