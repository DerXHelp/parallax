import { FilterXIcon, LayersIcon, SquareIcon } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useT } from '@web/i18n';
import { runningTaskCount, type TaskRow } from '@shared/tasks';
import { isFailedTask } from '@web/lib/header-tasks';
import { clearSidePanelTaskFocus, useSidePanelTaskFocus } from '@web/shell/side-panel/state';
import { markTasksSeen } from '@web/state/task-seen';
import { Alert } from '@web/ui/alert';
import { Button } from '@web/ui/button';
import { Disclosure } from '@web/ui/disclosure';
import { Spinner } from '@web/ui/spinner';
import { TaskFilterBar } from './components/TaskFilterBar';
import { TaskRowView } from './components/TaskRowView';
import { TodoItems } from './components/TodoItems';
import { canStopTask, filterTaskRows, taskFacets } from './lib/rows';
import { todoProgress } from './lib/todo-progress';
import { stopTask } from '@web/state/tasks';
import { stopTasks, useTaskRows } from './state/tasks';
import { useTodos } from './state/todos';
import {
  clearTaskHighlight,
  setFinishedFolded,
  setTaskHighlight,
  showAllTasks,
  useTasksView,
} from './state/view';

/**
 * Slot `TasksPanel` (WP-55, ADR-149/150): tab "Tasks" of the side panel. The session's task list
 * (detail.todos) on top, then its tasks – running ones with Stop (the composer's Stop ends only the
 * turn, F4) – and "Stop all" with an inline confirmation (tasks are stopped one after the other).
 * When the confirmation closes, the focus goes back to "Stop all", or to the panel when that button
 * is gone (R5W-07).
 *
 * WP-154 (ADR-305): every task of the conversation stays – no time windows. Filter chips by status and
 * kind (with counts, per session); the running ones on top, below "Finished" (latest end first,
 * foldable while no status is chosen). Foreground shells are no tasks (`@shared/tasks`).
 *
 * WP-147: failed tasks count as seen while the panel shows them (the header drops their red chips); a
 * header chip asks for a task (`useSidePanelTaskFocus`) – a filter or fold that hides it is lifted, it
 * scrolls into view, takes the focus and is highlighted for TASK_HIGHLIGHT_MS.
 */

/** How long a task asked for by the header stays highlighted. */
const TASK_HIGHLIGHT_MS = 2000;

interface StopAllState {
  done: number;
  total: number;
}

export const TasksPanel = memo(function TasksPanel({ sessionKey }: { sessionKey: string }) {
  const t = useT();
  const rows = useTaskRows(sessionKey);
  const todos = useTodos(sessionKey);
  const view = useTasksView(sessionKey);
  const filtered = useMemo(() => filterTaskRows(rows, view.filter), [rows, view.filter]);
  const facets = useMemo(() => taskFacets(rows, view.filter), [rows, view.filter]);
  const runningRows = useMemo(() => filtered.filter((row) => row.running), [filtered]);
  const finishedRows = useMemo(() => filtered.filter((row) => !row.running), [filtered]);
  // Folding is for the full list: a chosen status shows its rows.
  const foldable = view.filter.status === 'all';
  const folded = foldable && view.finishedFolded;
  const visible = useMemo(
    () => (folded ? runningRows : [...runningRows, ...finishedRows]),
    [folded, runningRows, finishedRows],
  );
  const stoppable = useMemo(() => rows.filter((row) => canStopTask(row)), [rows]);
  const running = runningTaskCount(rows);
  const finished = rows.length - running;
  const [stopping, setStopping] = useState<ReadonlySet<string>>(() => new Set());
  const [confirming, setConfirming] = useState(false);
  const [stopAll, setStopAll] = useState<StopAllState | null>(null);
  const regionRef = useRef<HTMLDivElement>(null);
  const stopAllRef = useRef<HTMLButtonElement>(null);
  /** The confirmation just closed: its focused button is gone (the trigger was disabled meanwhile). */
  const refocusRef = useRef(false);
  const focus = useSidePanelTaskFocus(sessionKey);
  const failedIds = useMemo(
    () => visible.filter((row) => isFailedTask(row)).map((row) => row.taskId),
    [visible],
  );

  useEffect(() => {
    if (failedIds.length > 0) markTasksSeen(sessionKey, failedIds);
  }, [sessionKey, failedIds]);

  // A header chip asked for a task: show it once it is there (the row may arrive a moment later) –
  // a filter or the fold that hides it gives way.
  const focusVisible = focus !== null && visible.some((row) => row.taskId === focus.taskId);
  const focusHidden = focus !== null && !focusVisible && rows.some((row) => row.taskId === focus.taskId);
  useEffect(() => {
    if (focusHidden) showAllTasks(sessionKey);
  }, [sessionKey, focusHidden]);
  useEffect(() => {
    if (focus === null || !focusVisible) return;
    clearSidePanelTaskFocus(sessionKey, focus.revision);
    const row = regionRef.current?.querySelector<HTMLElement>(`[data-task-id="${CSS.escape(focus.taskId)}"]`);
    row?.scrollIntoView({ block: 'nearest' });
    row?.focus({ preventScroll: true });
    setTaskHighlight(sessionKey, { taskId: focus.taskId, revision: focus.revision });
  }, [sessionKey, focus, focusVisible]);

  const highlighted = view.highlight;
  useEffect(() => {
    if (highlighted === null) return;
    const timer = setTimeout(() => {
      clearTaskHighlight(sessionKey, highlighted.revision);
    }, TASK_HIGHLIGHT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [sessionKey, highlighted]);

  useEffect(() => {
    if (!refocusRef.current) return;
    refocusRef.current = false;
    (stopAllRef.current ?? regionRef.current)?.focus();
  });

  const closeConfirmation = () => {
    refocusRef.current = true;
    setConfirming(false);
  };

  const markStopping = useCallback((taskId: string, on: boolean) => {
    setStopping((current) => {
      const next = new Set(current);
      if (on) next.add(taskId);
      else next.delete(taskId);
      return next;
    });
  }, []);

  const onStop = useCallback(
    (row: TaskRow) => {
      markStopping(row.taskId, true);
      stopTask(sessionKey, row.taskId).then(
        () => {
          // Success: the row turns finished with the next store update; failure: Stop again.
          markStopping(row.taskId, false);
        },
        () => {
          markStopping(row.taskId, false);
        },
      );
    },
    [sessionKey, markStopping],
  );

  const runStopAll = () => {
    const ids = stoppable.map((row) => row.taskId);
    closeConfirmation();
    setStopAll({ done: 0, total: ids.length });
    stopTasks(sessionKey, ids, (done) => {
      setStopAll({ done, total: ids.length });
    }).then(
      () => {
        setStopAll(null);
      },
      () => {
        setStopAll(null);
      },
    );
  };

  const progress = todoProgress(todos);
  const runningText = t('tasks.panel.running', { count: running });
  // The separator belongs to the language (R5W-06): a key with placeholders, not a join.
  const summary =
    finished === 0
      ? runningText
      : t('tasks.panel.summary', {
          running: runningText,
          finished: t('tasks.panel.finished', { count: finished }),
        });
  const renderRows = (list: readonly TaskRow[]) => (
    <ul className="grid gap-2">
      {list.map((row) => (
        <TaskRowView
          key={row.taskId}
          sessionKey={sessionKey}
          row={row}
          stopping={stopping.has(row.taskId)}
          disabled={stopAll !== null}
          highlighted={highlighted?.taskId === row.taskId}
          onStop={onStop}
        />
      ))}
    </ul>
  );
  return (
    <div
      ref={regionRef}
      data-slot="tasks-panel"
      role="region"
      aria-label={t('tasks.panel.label')}
      tabIndex={-1}
      className="flex h-full min-h-0 flex-col outline-none"
    >
      <div className="flex min-h-9 items-center gap-2 border-b px-3 py-1.5 text-xs">
        <span className="text-muted-foreground min-w-0 truncate">{summary}</span>
        <span className="flex-1" />
        {stopAll !== null ? (
          <span className="text-muted-foreground inline-flex items-center gap-1.5">
            <Spinner className="size-3" label={t('tasks.panel.stoppingAll', { ...stopAll })} />
            {t('tasks.panel.stoppingAll', { ...stopAll })}
          </span>
        ) : stoppable.length > 0 ? (
          <Button
            ref={stopAllRef}
            size="sm"
            variant="outline"
            data-slot="tasks-stop-all"
            disabled={confirming}
            onClick={() => {
              setConfirming(true);
            }}
          >
            <SquareIcon aria-hidden className="size-3" />
            {t('tasks.panel.stopAll')}
          </Button>
        ) : null}
      </div>
      {confirming && stopAll === null && stoppable.length > 0 ? (
        <div className="border-b p-3">
          <Alert
            tone="warning"
            data-slot="tasks-stop-all-confirm"
            title={t('tasks.panel.confirmTitle', { count: stoppable.length })}
            actions={
              <>
                <Button size="sm" variant="destructive" onClick={runStopAll}>
                  {t('tasks.panel.confirmStop')}
                </Button>
                <Button size="sm" variant="outline" autoFocus onClick={closeConfirmation}>
                  {t('tasks.panel.cancel')}
                </Button>
              </>
            }
          >
            {t('tasks.panel.confirmText')}
          </Alert>
        </div>
      ) : null}
      <div className="grid min-h-0 flex-1 auto-rows-max gap-4 overflow-auto p-3">
        {todos === null || todos.items.length === 0 ? null : (
          <section aria-label={t('tasks.panel.todos')} data-slot="tasks-todos" className="grid gap-1.5">
            <h3 className="text-muted-foreground flex items-center gap-2 text-2xs font-medium uppercase">
              {t('tasks.panel.todos')}
              <span className="font-normal normal-case">
                {t('tasks.strip.progress', { done: progress.done, total: progress.total })}
              </span>
            </h3>
            <TodoItems items={todos.items} />
          </section>
        )}
        <section aria-label={t('tasks.panel.background')} className="grid gap-2">
          <h3 className="text-muted-foreground text-2xs font-medium uppercase">
            {t('tasks.panel.background')}
          </h3>
          {rows.length === 0 ? (
            <div
              data-slot="tasks-empty"
              className="text-muted-foreground flex items-start gap-2 py-2 text-xs"
            >
              <LayersIcon aria-hidden className="mt-px size-4 shrink-0" />
              <div className="grid gap-0.5">
                <p className="text-foreground font-medium">{t('tasks.panel.empty')}</p>
                <p>{t('tasks.panel.emptyHint')}</p>
              </div>
            </div>
          ) : (
            <>
              <TaskFilterBar sessionKey={sessionKey} filter={view.filter} facets={facets} />
              {filtered.length === 0 ? (
                <div
                  data-slot="tasks-filter-empty"
                  className="text-muted-foreground flex flex-wrap items-center gap-2 py-2 text-xs"
                >
                  <span>{t('tasks.filter.empty')}</span>
                  <Button
                    size="sm"
                    variant="outline"
                    data-slot="tasks-filter-reset"
                    onClick={() => {
                      showAllTasks(sessionKey);
                    }}
                  >
                    <FilterXIcon aria-hidden className="size-3" />
                    {t('tasks.filter.reset')}
                  </Button>
                </div>
              ) : null}
              {runningRows.length === 0 ? null : (
                <TaskGroup
                  slot="tasks-running"
                  title={t('tasks.panel.runningGroup', { count: runningRows.length })}
                >
                  {renderRows(runningRows)}
                </TaskGroup>
              )}
              {finishedRows.length === 0 ? null : foldable ? (
                <Disclosure
                  open={!folded}
                  onOpenChange={(open) => {
                    setFinishedFolded(sessionKey, !open);
                  }}
                  className="grid gap-1.5"
                  triggerClassName="-mx-1 flex-none"
                  contentClassName="grid"
                  header={
                    <span
                      data-slot="tasks-finished-toggle"
                      className="text-muted-foreground text-2xs font-medium"
                    >
                      {t('tasks.panel.finishedGroup', { count: finishedRows.length })}
                    </span>
                  }
                >
                  <div data-slot="tasks-finished">{renderRows(finishedRows)}</div>
                </Disclosure>
              ) : (
                <TaskGroup
                  slot="tasks-finished"
                  title={t('tasks.panel.finishedGroup', { count: finishedRows.length })}
                >
                  {renderRows(finishedRows)}
                </TaskGroup>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
});

/** A group of rows under a small heading (running ones; finished ones of a chosen status). */
function TaskGroup({ slot, title, children }: { slot: string; title: string; children: ReactNode }) {
  return (
    <div data-slot={slot} className="grid gap-1.5">
      <h4 className="text-muted-foreground text-2xs font-medium">{title}</h4>
      {children}
    </div>
  );
}

export default TasksPanel;
