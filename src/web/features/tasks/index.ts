import { createElement, lazy, memo, Suspense } from 'react';
import type { SessionViewState } from '@shared/sync';
import type { FeatureSlots } from '@web/shell/slots';
import { useSessionSelector } from '@web/state/hooks';
import type { SessionStateOwner } from '@web/state/session-cleanup';
import { todoProgress } from './lib/todo-progress';
import { STRIP_STORAGE_PREFIX } from './state/strip';
import { releaseTasksView, tasksViewSessionKeys } from './state/view';

/**
 * Feature `tasks` (WP-55): the slots `TasksPanel` (side panel tab "Tasks") and `TaskStrip` (above
 * the composer). Both are lazy chunks; the strip slot first checks for open todos with a cheap
 * selector, so a session without a task list loads nothing. Only `lib/todo-progress.ts` is static
 * here (R5W-01: the panel rows `lib/rows.ts` stay in the panel chunk). WP-60 wires them in App.tsx
 * (`...TASKS_SLOTS`); tests and the playground import the modules directly.
 */

const LazyTasksPanel = lazy(() => import('./TasksPanel'));
const LazyTaskStrip = lazy(() => import('./TaskStrip'));

const selectHasOpenTodos = (view: SessionViewState): boolean => todoProgress(view.detail.todos).open;

const TasksPanelSlot = memo(function TasksPanelSlot(props: { sessionKey: string }) {
  return createElement(Suspense, { fallback: null }, createElement(LazyTasksPanel, props));
});

const TaskStripSlot = memo(function TaskStripSlot(props: { sessionKey: string }) {
  const open = useSessionSelector(props.sessionKey, selectHasOpenTodos, false);
  if (!open) return null;
  return createElement(Suspense, { fallback: null }, createElement(LazyTaskStrip, props));
});

export const TASKS_SLOTS: Pick<FeatureSlots, 'TasksPanel' | 'TaskStrip'> = {
  TasksPanel: TasksPanelSlot,
  TaskStrip: TaskStripSlot,
};

/**
 * WP-152 (R5W-08): the strip's open/closed state per session goes with the session; WP-154: so does the
 * panel's view (filter, fold – memory only).
 */
export const TASKS_SESSION_STATE: SessionStateOwner = {
  storagePrefixes: [STRIP_STORAGE_PREFIX],
  sessionKeys: tasksViewSessionKeys,
  release: releaseTasksView,
};
