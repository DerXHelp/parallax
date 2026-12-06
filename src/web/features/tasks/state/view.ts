import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { TaskKind } from '@shared/tasks';
import type { TaskFilter, TaskStatusFilter } from '../lib/rows';

/**
 * View state of the tab "Tasks" per session (WP-154): the filter (status, kind), whether the finished
 * tasks are folded and the task a header chip asked for (highlighted for a moment, WP-147). Global per
 * window like the side panel state, so it survives switching tabs or sessions; a reload starts with
 * everything shown.
 */

export interface TaskHighlight {
  taskId: string;
  /** The revision of the header's request (`useSidePanelTaskFocus`). */
  revision: number;
}

export interface TasksView {
  filter: TaskFilter;
  /** The section "Finished" is folded. */
  finishedFolded: boolean;
  /** WP-147: the task a header chip asked for, highlighted for a moment. */
  highlight: TaskHighlight | null;
}

export const DEFAULT_TASKS_VIEW: TasksView = Object.freeze({
  filter: Object.freeze({ status: 'all', kind: null }),
  finishedFolded: false,
  highlight: null,
});

const store = createStore<{ views: Readonly<Record<string, TasksView>> }>(() => ({ views: {} }));

function update(sessionKey: string, change: (view: TasksView) => Partial<TasksView>): void {
  store.setState((state) => {
    const current = state.views[sessionKey] ?? DEFAULT_TASKS_VIEW;
    return { views: { ...state.views, [sessionKey]: { ...current, ...change(current) } } };
  });
}

export function useTasksView(sessionKey: string): TasksView {
  return useStore(store, (state) => state.views[sessionKey] ?? DEFAULT_TASKS_VIEW);
}

export function setTaskStatusFilter(sessionKey: string, status: TaskStatusFilter): void {
  update(sessionKey, (view) => ({ filter: { ...view.filter, status } }));
}

/** null = every kind. */
export function setTaskKindFilter(sessionKey: string, kind: TaskKind | null): void {
  update(sessionKey, (view) => ({ filter: { ...view.filter, kind } }));
}

export function setFinishedFolded(sessionKey: string, finishedFolded: boolean): void {
  update(sessionKey, () => ({ finishedFolded }));
}

export function setTaskHighlight(sessionKey: string, highlight: TaskHighlight): void {
  update(sessionKey, () => ({ highlight }));
}

/** Ends the highlight of this request (a newer request keeps its own). */
export function clearTaskHighlight(sessionKey: string, revision: number): void {
  update(sessionKey, (view) => (view.highlight?.revision === revision ? { highlight: null } : {}));
}

/** Show every task again: no filter, "Finished" unfolded (a header chip asks for a hidden task). */
export function showAllTasks(sessionKey: string): void {
  update(sessionKey, () => ({ filter: DEFAULT_TASKS_VIEW.filter, finishedFolded: false }));
}

/** R5W-08: the sessions with a view, and freeing one when its session goes away. */
export function tasksViewSessionKeys(): string[] {
  return Object.keys(store.getState().views);
}

export function releaseTasksView(sessionKey: string): void {
  store.setState((state) => {
    if (!(sessionKey in state.views)) return state;
    const { [sessionKey]: _released, ...views } = state.views;
    return { views };
  });
}

/** Tests: forget every view. */
export function resetTasksViews(): void {
  store.setState({ views: {} });
}
