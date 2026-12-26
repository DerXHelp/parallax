import { BotIcon, ChevronDownIcon, CircleXIcon, LayersIcon, SquareTerminalIcon } from 'lucide-react';
import {
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import type { BackgroundTask, TranscriptItem } from '@shared/model';
import type { SessionViewState } from '@shared/sync';
import { buildTaskRows } from '@shared/tasks';
import { useFormat, useT } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { elapsedClock } from '@web/lib/elapsed';
import {
  FAILED_TASK_VISIBLE_MS,
  fittingChipCount,
  headerTaskCounts,
  headerTasks,
  isFailedTask,
  taskName,
  type HeaderTask,
  type HeaderTaskCounts,
} from '@web/lib/header-tasks';
import { selectTaskSources } from '@web/lib/task-rows';
import { useNow, useNowUntil } from '@web/state/clock';
import { useSessionSelector } from '@web/state/hooks';
import { useSeenTasks } from '@web/state/task-seen';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@web/ui/hover-card';
import { Popover, PopoverContent, PopoverTrigger } from '@web/ui/popover';
import { TASK_KIND_ICON } from '../running-tasks';
import { openTaskPanel, showTaskInPanel } from './actions';
import { TaskDetails } from './TaskDetails';

/**
 * WP-147 (ADR-301): the running and failed tasks of the session header. One chip per task (failed
 * ones first, red, until seen in the task panel – `@web/lib/header-tasks`): symbol, name, runtime;
 * hover or focus shows the details card, a click shows the task in the task panel. As many chips as
 * fit (measured on an invisible copy, `fittingChipCount`), the rest behind "+N" – a list of all
 * tasks. Not even one chip fits: a counter pill (agents, shells, other, failed) opens that list.
 *
 * The zone claims the natural width of all chips (`flex-basis`, measured) and grows into free width
 * (clipped); it shrinks after the paths of the header and before the title (flex-shrink 10^5 between 10^8
 * and 1, `SessionHeader`); `children` (the session line)
 * follow the chips – outside their group – and claim `childrenBasis` (WP-167: what the session does goes before
 * the folder it is in), then what is left. Nothing in the zone changes its width while
 * time passes: the runtime keeps the width of "00:00", a count of the pill that of two digits.
 */

const EMPTY_ITEMS: readonly TranscriptItem[] = Object.freeze([]);
const EMPTY_BACKGROUND: readonly BackgroundTask[] = Object.freeze([]);
const selectBackground = (view: SessionViewState): readonly BackgroundTask[] => view.detail.backgroundTasks;

// The zone clips (nothing runs over the facts while it re-measures): focus rings stay inside.
const CHIP_CLASS =
  'inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-1.5 text-xs whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring';
const RUNNING_CHIP = 'border-status-working/30 bg-status-working/10 hover:bg-status-working/15';
const FAILED_CHIP = 'border-destructive/45 bg-destructive/10 hover:bg-destructive/15';
const QUIET_CHIP =
  'inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-1.5 text-xs whitespace-nowrap text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring';

/** What decides the chips' widths: a transcript update without a change here does not re-measure. */
function chipsKey(tasks: readonly HeaderTask[]): string {
  return JSON.stringify(
    tasks.map((task) => [task.row.taskId, task.state, task.row.kind, taskName(task.row)]),
  );
}

function useHeaderTasks(sessionKey: string): readonly HeaderTask[] {
  const sources = useSessionSelector(sessionKey, selectTaskSources, EMPTY_ITEMS);
  const background = useSessionSelector(sessionKey, selectBackground, EMPTY_BACKGROUND);
  const rows = useMemo(() => buildTaskRows(sources, background), [sources, background]);
  const seen = useSeenTasks(sessionKey);
  // Re-render for the clock only when a failure leaves the header (not on the runtimes' ticks).
  const deadlines = useMemo(
    () =>
      rows.flatMap((row) =>
        isFailedTask(row) && row.endedAt !== null ? [Date.parse(row.endedAt) + FAILED_TASK_VISIBLE_MS] : [],
      ),
    [rows],
  );
  const now = useNowUntil(deadlines);
  return useMemo(() => headerTasks(rows, seen, now), [rows, seen, now]);
}

/** Accessible name of a task in the header – chip and list row (no runtime: it would tick). */
function useTaskLabel({ row, state }: HeaderTask): string {
  const t = useT();
  const kind = t(`navigation.running.kind.${row.kind === 'other' ? 'task' : row.kind}`);
  return t(`navigation.headerTasks.${state === 'failed' ? 'chipFailed' : 'chipRunning'}`, {
    kind,
    name: taskName(row),
  });
}

/** Widest runtime below an hour: the runtime keeps this width (invisible, never shown as text). */
const CLOCK_RESERVE = '00:00';

/** Runtime since `since`, ticking, as wide as "00:00" at least (the chip never grows by a second). */
function Runtime({ since }: { since: string }) {
  const now = useNow(1000);
  const start = Date.parse(since);
  if (!Number.isFinite(start)) return null;
  return (
    <span className="text-muted-foreground inline-grid justify-items-end text-2xs tabular-nums">
      <span aria-hidden className="invisible col-start-1 row-start-1">
        {CLOCK_RESERVE}
      </span>
      <span className="col-start-1 row-start-1">{elapsedClock(now - start)}</span>
    </span>
  );
}

/** What a chip shows – the same in the measuring copy and in the real chip. */
function ChipFace({ task }: { task: HeaderTask }) {
  const { row, state } = task;
  const Icon = state === 'failed' ? CircleXIcon : TASK_KIND_ICON[row.kind];
  return (
    <>
      <Icon
        aria-hidden
        className={cn('size-3 shrink-0', state === 'failed' ? 'text-destructive' : 'text-status-working')}
      />
      <span className="max-w-36 truncate">{taskName(row)}</span>
      {state === 'running' && row.startedAt !== null ? <Runtime since={row.startedAt} /> : null}
    </>
  );
}

function TaskChip({ sessionKey, task }: { sessionKey: string; task: HeaderTask }) {
  const { row, state } = task;
  const label = useTaskLabel(task);
  return (
    <HoverCard>
      <HoverCardTrigger asChild>
        <button
          type="button"
          data-slot="header-task"
          data-state={state}
          data-task-id={row.taskId}
          aria-label={label}
          className={cn(CHIP_CLASS, state === 'failed' ? FAILED_CHIP : RUNNING_CHIP)}
          onClick={() => {
            showTaskInPanel(sessionKey, row.taskId);
          }}
        >
          <ChipFace task={task} />
        </button>
      </HoverCardTrigger>
      <HoverCardContent>
        <TaskDetails sessionKey={sessionKey} task={task} />
      </HoverCardContent>
    </HoverCard>
  );
}

/** The counters of the pill: running agents, shells, the rest, failures (only the ones above 0). */
function PillFace({ counts }: { counts: HeaderTaskCounts }) {
  const parts: { key: string; icon: typeof BotIcon; count: number; failed?: boolean }[] = [];
  if (counts.agents > 0) parts.push({ key: 'agents', icon: BotIcon, count: counts.agents });
  if (counts.shells > 0) parts.push({ key: 'shells', icon: SquareTerminalIcon, count: counts.shells });
  if (counts.other > 0) parts.push({ key: 'other', icon: LayersIcon, count: counts.other });
  if (counts.failed > 0) parts.push({ key: 'failed', icon: CircleXIcon, count: counts.failed, failed: true });
  return (
    <>
      {parts.map(({ key, icon: Icon, count, failed }) => (
        <span
          key={key}
          data-group={key}
          className={cn(
            'flex items-center gap-0.5',
            failed === true ? 'text-destructive' : 'text-status-working',
          )}
        >
          <Icon aria-hidden className="size-3 shrink-0" />
          {/* Two digits wide from the start: 9 → 10 does not widen the pill (the zone's minimum). */}
          <span className="min-w-[2ch] tabular-nums">{count}</span>
        </span>
      ))}
      <ChevronDownIcon aria-hidden className="text-muted-foreground size-3 shrink-0" />
    </>
  );
}

/** The words of the pill's label ("2 agents, 1 shell and 1 failed"). */
function usePillWords(counts: HeaderTaskCounts): string {
  const t = useT();
  const format = useFormat();
  const words: string[] = [];
  if (counts.agents > 0) words.push(t('navigation.running.agents', { count: counts.agents }));
  if (counts.shells > 0) words.push(t('navigation.running.shells', { count: counts.shells }));
  if (counts.other > 0) words.push(t('navigation.running.misc', { count: counts.other }));
  if (counts.failed > 0) words.push(t('navigation.headerTasks.failedCount', { count: counts.failed }));
  return format.list(words);
}

/** One row of the "+N" list: symbol, name, activity or state, runtime – a click shows it in the panel. */
function ListRow({ sessionKey, task, onPick }: { sessionKey: string; task: HeaderTask; onPick: () => void }) {
  const t = useT();
  const label = useTaskLabel(task);
  const { row, state } = task;
  const failed = state === 'failed';
  const Icon = failed ? CircleXIcon : TASK_KIND_ICON[row.kind];
  const detail = failed ? t('navigation.headerTasks.failed') : (row.activity ?? row.subagentType);
  return (
    <li>
      <button
        type="button"
        data-slot="header-task-row"
        data-state={state}
        data-task-id={row.taskId}
        aria-label={label}
        className="hover:bg-accent focus-visible:bg-accent grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-2 rounded-sm px-2 py-1.5 text-left outline-none"
        onClick={() => {
          onPick();
          showTaskInPanel(sessionKey, row.taskId);
        }}
      >
        <Icon
          aria-hidden
          className={cn('mt-0.5 size-3.5', failed ? 'text-destructive' : 'text-status-working')}
        />
        <span className="min-w-0">
          <span className={cn('block truncate font-medium', failed && 'text-destructive')}>
            {taskName(row)}
          </span>
          {detail === null ? null : (
            <span className="text-muted-foreground block truncate text-2xs">{detail}</span>
          )}
        </span>
        {!failed && row.startedAt !== null ? (
          <span className="mt-0.5">
            <Runtime since={row.startedAt} />
          </span>
        ) : (
          <span />
        )}
      </button>
    </li>
  );
}

/** The list behind "+N" and the pill: every task of the header, then "Open the task panel". */
function TaskList({
  sessionKey,
  tasks,
  label,
  children,
}: {
  sessionKey: string;
  tasks: readonly HeaderTask[];
  /** Accessible name of the trigger. */
  label: string;
  /** The trigger's face ("+3" or the pill's counters). */
  children: ReactNode;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const close = () => {
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" data-slot="header-tasks-more" aria-label={label} className={QUIET_CHIP}>
          {children}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-1 text-xs">
        <ul aria-label={t('navigation.headerTasks.list')} className="grid max-h-80 gap-0.5 overflow-y-auto">
          {tasks.map((task) => (
            <ListRow key={task.row.taskId} sessionKey={sessionKey} task={task} onPick={close} />
          ))}
        </ul>
        <div className="border-border mt-1 border-t pt-1">
          <button
            type="button"
            data-slot="header-tasks-panel"
            className="text-muted-foreground hover:bg-accent focus-visible:bg-accent w-full rounded-sm px-2 py-1.5 text-left outline-none"
            onClick={() => {
              close();
              openTaskPanel(sessionKey);
            }}
          >
            {t('navigation.headerTasks.openPanel')}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

interface Fit {
  /** Chips shown; -1 = not measured yet (all are shown once, then measured). */
  visible: number;
  /** Width of the pill (screen px): the zone's minimum while tasks exist. */
  pill: number;
  /** Width of all chips side by side, plus the gap before a visible session line (screen px). */
  natural: number;
  /** The session line follows the chips (wide enough bar). */
  line: boolean;
}

/** Flex-shrink of the zone: after the header's paths (10^8), before its title (1). */
const ZONE_SHRINK = 100_000;

/**
 * The zone of the header between the badges and the facts. Without tasks it only holds `children`.
 */
export const HeaderTasks = memo(function HeaderTasks({
  sessionKey,
  children,
  childrenBasis = '0px',
}: {
  sessionKey: string;
  children?: ReactNode;
  /** WP-167: width the session line claims before the paths of the header get theirs (CSS length). */
  childrenBasis?: string;
}) {
  const t = useT();
  const tasks = useHeaderTasks(sessionKey);
  const counts = headerTaskCounts(tasks);
  const pillWords = usePillWords(counts);
  const zoneRef = useRef<HTMLDivElement>(null);
  const groupRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<Fit>({ visible: -1, pill: 0, natural: 0, line: false });
  const measuredKey = chipsKey(tasks);

  const measure = useCallback(() => {
    const zone = zoneRef.current;
    const layer = measureRef.current;
    if (zone === null || layer === null) return;
    const chips = [...layer.querySelectorAll<HTMLElement>('[data-measure="chip"]')];
    const more = layer.querySelector<HTMLElement>('[data-measure="more"]');
    const pill = layer.querySelector<HTMLElement>('[data-measure="pill"]');
    const gap = Number.parseFloat(getComputedStyle(zone).columnGap) || 0;
    const widths = chips.map((chip) => chip.getBoundingClientRect().width);
    // A visible session line after the chips costs one more gap.
    const after = groupRef.current?.nextElementSibling;
    const lineGap = after !== null && after !== undefined && after.getClientRects().length > 0 ? gap : 0;
    const available = zone.getBoundingClientRect().width - lineGap;
    const visible = fittingChipCount(widths, available, gap, more?.getBoundingClientRect().width ?? 0);
    const pillWidth = pill?.getBoundingClientRect().width ?? 0;
    const natural =
      widths.reduce((sum, width) => sum + width, 0) + gap * Math.max(0, widths.length - 1) + lineGap;
    setFit((current) =>
      current.visible === visible &&
      Math.abs(current.pill - pillWidth) < 0.5 &&
      current.line === lineGap > 0 &&
      Math.abs(current.natural - natural) < 0.5
        ? current
        : { visible, pill: pillWidth, natural, line: lineGap > 0 },
    );
  }, []);

  // Measure after every change of the tasks (names, count) and whenever the zone or a chip resizes.
  useLayoutEffect(() => {
    measure();
  }, [measure, measuredKey, pillWords]);
  useLayoutEffect(() => {
    const zone = zoneRef.current;
    const layer = measureRef.current;
    if (zone === null || layer === null || typeof ResizeObserver === 'undefined') return undefined;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      // In the next frame, not inside the callback: a size change of an observed element within the callback
      // loops ("ResizeObserver loop completed with undelivered notifications"). Rendered before that frame's
      // paint; until then the zone clips – nothing runs over the facts.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        flushSync(measure);
      });
    });
    observer.observe(zone);
    observer.observe(layer);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [measure, tasks.length]);

  const total = tasks.length;
  const visible = fit.visible < 0 ? total : Math.min(fit.visible, total);
  const hidden = total - visible;
  return (
    <div
      ref={zoneRef}
      data-slot="header-tasks"
      data-line-basis={childrenBasis}
      className={cn(
        'relative flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden',
        // Only while the line shows (the same bar width as `header-line`); shrink = ZONE_SHRINK.
        total === 0 && '@3xl/bar:[flex:1_100000_var(--line-basis)]',
      )}
      style={
        total === 0 || fit.pill === 0
          ? ({ '--line-basis': childrenBasis } as CSSProperties)
          : {
              flex: `1 ${String(ZONE_SHRINK)} ${fit.line ? `calc(${String(fit.natural)}px + ${childrenBasis})` : `${String(fit.natural)}px`}`,
              minWidth: fit.pill,
            }
      }
    >
      {total === 0 ? null : (
        // The measuring copy: laid out at its own width, clipped to nothing, invisible and inert.
        <div aria-hidden inert className="pointer-events-none absolute top-0 left-0 size-0 overflow-hidden">
          <div ref={measureRef} className="invisible flex w-max gap-1.5">
            {tasks.map((task) => (
              <span key={task.row.taskId} data-measure="chip" className={CHIP_CLASS}>
                <ChipFace task={task} />
              </span>
            ))}
            <span data-measure="more" className={QUIET_CHIP}>
              {t('navigation.headerTasks.moreShort', { count: total })}
            </span>
            <span data-measure="pill" className={QUIET_CHIP}>
              <PillFace counts={counts} />
            </span>
          </div>
        </div>
      )}
      {total === 0 ? null : (
        // The session line (`children`) stays outside the group: it is not a task.
        <div
          ref={groupRef}
          role="group"
          aria-label={t('navigation.headerTasks.label')}
          data-slot="header-tasks-group"
          className="flex shrink-0 items-center gap-1.5"
        >
          {tasks.slice(0, visible).map((task) => (
            <TaskChip key={task.row.taskId} sessionKey={sessionKey} task={task} />
          ))}
          {hidden > 0 && visible > 0 ? (
            <TaskList
              sessionKey={sessionKey}
              tasks={tasks}
              label={t('navigation.headerTasks.more', { count: hidden })}
            >
              {t('navigation.headerTasks.moreShort', { count: hidden })}
            </TaskList>
          ) : null}
          {hidden > 0 && visible === 0 ? (
            <TaskList
              sessionKey={sessionKey}
              tasks={tasks}
              label={t('navigation.headerTasks.pill', { list: pillWords })}
            >
              <PillFace counts={counts} />
            </TaskList>
          ) : null}
        </div>
      )}
      {children}
    </div>
  );
});
