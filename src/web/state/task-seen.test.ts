import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { STORAGE_KEYS } from '@web/lib/storage';
import { SEEN_TASKS_MAX, markTasksSeen, resetSeenTasksForTests, useSeenTasks } from './task-seen';

afterEach(() => {
  resetSeenTasksForTests();
});

describe('seen failed tasks (WP-147)', () => {
  it('per session, kept in localStorage; the same set until something changes', () => {
    const { result } = renderHook(() => useSeenTasks('local:a'));
    const empty = result.current;
    expect(empty.size).toBe(0);
    act(() => {
      markTasksSeen('local:a', ['t1', 't2']);
    });
    expect([...result.current]).toEqual(['t1', 't2']);
    const once = result.current;
    act(() => {
      markTasksSeen('local:a', ['t2', '']);
    });
    expect(result.current).toBe(once);
    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.seenTasks) ?? 'null')).toEqual({
      'local:a': ['t1', 't2'],
    });
  });

  it(`at most ${String(SEEN_TASKS_MAX)} ids: other sessions' oldest go first`, () => {
    markTasksSeen('local:old', ['o1', 'o2', 'o3']);
    markTasksSeen(
      'local:new',
      Array.from({ length: SEEN_TASKS_MAX - 1 }, (_, index) => `n${String(index)}`),
    );
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEYS.seenTasks) ?? '{}') as Record<
      string,
      string[]
    >;
    expect(stored['local:old']).toEqual(['o3']);
    expect(stored['local:new']).toHaveLength(SEEN_TASKS_MAX - 1);
  });
});
