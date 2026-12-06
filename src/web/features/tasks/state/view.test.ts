import { renderHook, act } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_TASKS_VIEW,
  clearTaskHighlight,
  releaseTasksView,
  resetTasksViews,
  setFinishedFolded,
  setTaskHighlight,
  setTaskKindFilter,
  setTaskStatusFilter,
  showAllTasks,
  tasksViewSessionKeys,
  useTasksView,
} from './view';

afterEach(() => {
  resetTasksViews();
});

describe('tasks view per session (WP-154)', () => {
  it('keeps filter and fold per session; "show all" lifts both', () => {
    const a = renderHook(() => useTasksView('local:a'));
    const b = renderHook(() => useTasksView('local:b'));
    act(() => {
      setTaskStatusFilter('local:a', 'failed');
      setTaskKindFilter('local:a', 'bash');
      setFinishedFolded('local:a', true);
    });
    expect(a.result.current).toEqual({
      filter: { status: 'failed', kind: 'bash' },
      finishedFolded: true,
      highlight: null,
    });
    expect(b.result.current).toBe(DEFAULT_TASKS_VIEW);
    act(() => {
      showAllTasks('local:a');
    });
    expect(a.result.current.filter).toEqual({ status: 'all', kind: null });
    expect(a.result.current.finishedFolded).toBe(false);
  });

  it('a highlight ends only for its own request', () => {
    const view = renderHook(() => useTasksView('local:a'));
    act(() => {
      setTaskHighlight('local:a', { taskId: 't1', revision: 1 });
      setTaskHighlight('local:a', { taskId: 't2', revision: 2 });
      clearTaskHighlight('local:a', 1);
    });
    expect(view.result.current.highlight).toEqual({ taskId: 't2', revision: 2 });
    act(() => {
      clearTaskHighlight('local:a', 2);
    });
    expect(view.result.current.highlight).toBeNull();
  });

  it('R5W-08: lists the sessions it holds and frees one', () => {
    setFinishedFolded('local:a', true);
    setTaskStatusFilter('local:b', 'running');
    expect(tasksViewSessionKeys().sort()).toEqual(['local:a', 'local:b']);
    releaseTasksView('local:a');
    releaseTasksView('local:unknown');
    expect(tasksViewSessionKeys()).toEqual(['local:b']);
  });
});
