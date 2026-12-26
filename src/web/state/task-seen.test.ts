import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { STORAGE_KEYS } from '@web/lib/storage';
import {
  SEEN_TASKS_MAX,
  SEEN_TASKS_SESSION_STATE,
  markTasksSeen,
  resetSeenTasksForTests,
  useSeenTasks,
} from './task-seen';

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

describe('seen tasks go with a removed session (R5W-08, WP-152)', () => {
  it('release drops the session from the shared key; the last one removes the key', () => {
    markTasksSeen('local:a', ['t1']);
    markTasksSeen('local:b', ['t2']);
    expect([...(SEEN_TASKS_SESSION_STATE.sessionKeys?.() ?? [])]).toEqual(['local:a', 'local:b']);
    SEEN_TASKS_SESSION_STATE.release?.('local:a');
    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.seenTasks) ?? 'null')).toEqual({ 'local:b': ['t2'] });
    SEEN_TASKS_SESSION_STATE.release?.('local:b');
    expect(localStorage.getItem(STORAGE_KEYS.seenTasks)).toBeNull();
  });
});

describe('several windows (WP-167)', () => {
  const stored = () => JSON.parse(localStorage.getItem(STORAGE_KEYS.seenTasks) ?? 'null') as unknown;

  it('writing keeps what another window marked meanwhile', () => {
    markTasksSeen('local:a', ['t1']);
    localStorage.setItem(
      STORAGE_KEYS.seenTasks,
      JSON.stringify({ 'local:a': ['t1', 't2'], 'local:b': ['t3'] }),
    );
    markTasksSeen('local:a', ['t4']);
    expect(stored()).toEqual({ 'local:b': ['t3'], 'local:a': ['t1', 't2', 't4'] });
    localStorage.setItem(STORAGE_KEYS.seenTasks, JSON.stringify({ 'local:a': ['t1'], 'local:c': ['t5'] }));
    SEEN_TASKS_SESSION_STATE.release?.('local:a');
    expect(stored()).toMatchObject({ 'local:c': ['t5'] });
  });

  it('a mark of another window shows here at once', () => {
    const { result } = renderHook(() => useSeenTasks('local:a'));
    act(() => {
      localStorage.setItem(STORAGE_KEYS.seenTasks, JSON.stringify({ 'local:a': ['t1'] }));
      window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEYS.seenTasks }));
    });
    expect([...result.current]).toEqual(['t1']);
  });
});
