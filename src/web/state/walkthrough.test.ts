import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey } from '@shared/common';
import { sampleId } from '@shared/samples';
import { arriveAt, deferSession, EMPTY_ROUND } from '@web/lib/walkthrough';
import {
  beginRound,
  endRound,
  finishRound,
  getWalkthrough,
  resetWalkthrough,
  setIncludeUnread,
  setRound,
  setWalkthroughHint,
  useIncludeUnread,
  WALKTHROUGH_FINISHED_MS,
  WALKTHROUGH_HISTORY_MAX,
  WALKTHROUGH_STORAGE_KEYS,
} from './walkthrough';

const A = makeSessionKey(LOCAL_HOST_ID, sampleId('en', 1));
const B = makeSessionKey(LOCAL_HOST_ID, sampleId('en', 2));

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  resetWalkthrough();
});

afterEach(() => {
  vi.useRealTimers();
  sessionStorage.clear();
  localStorage.clear();
  resetWalkthrough();
});

describe('state/walkthrough (WP-159 §3.7)', () => {
  it('the round belongs to the window: kept in sessionStorage while active, back after a reload', () => {
    expect(getWalkthrough().phase).toBe('off');
    beginRound();
    setRound(deferSession(arriveAt(EMPTY_ROUND, A), A, 'sig-a'));
    const stored = sessionStorage.getItem(WALKTHROUGH_STORAGE_KEYS.round);
    expect(stored === null ? null : JSON.parse(stored)).toEqual({
      history: [A],
      index: 0,
      deferred: { [A]: 'sig-a' },
    });
    expect(localStorage.getItem(WALKTHROUGH_STORAGE_KEYS.round)).toBeNull();
    resetWalkthrough();
    expect(getWalkthrough()).toMatchObject({ phase: 'active', round: { history: [A], index: 0 } });
    endRound();
    expect(sessionStorage.getItem(WALKTHROUGH_STORAGE_KEYS.round)).toBeNull();
    expect(getWalkthrough().phase).toBe('off');
  });

  it('a broken or inconsistent stored round is ignored', () => {
    sessionStorage.setItem(WALKTHROUGH_STORAGE_KEYS.round, '{"history":["x"],"index":3,"deferred":{}}');
    resetWalkthrough();
    expect(getWalkthrough().phase).toBe('off');
    sessionStorage.setItem(WALKTHROUGH_STORAGE_KEYS.round, 'not json');
    resetWalkthrough();
    expect(getWalkthrough().phase).toBe('off');
  });

  it('setRound only while active; the history is capped (the index follows)', () => {
    setRound(arriveAt(EMPTY_ROUND, A));
    expect(getWalkthrough().round).toBe(EMPTY_ROUND);
    beginRound();
    const long = Array.from({ length: WALKTHROUGH_HISTORY_MAX + 5 }, (_, n) => (n % 2 === 0 ? A : B));
    setRound({ history: long, index: long.length - 1, deferred: {} });
    expect(getWalkthrough().round.history).toHaveLength(WALKTHROUGH_HISTORY_MAX);
    expect(getWalkthrough().round.index).toBe(WALKTHROUGH_HISTORY_MAX - 1);
  });

  it('"All done" closes by itself; the hint only while active', () => {
    vi.useFakeTimers();
    beginRound();
    setWalkthroughHint('next-manually');
    expect(getWalkthrough().hint).toBe('next-manually');
    finishRound();
    expect(getWalkthrough()).toMatchObject({ phase: 'finished', hint: null });
    setWalkthroughHint('next-manually');
    expect(getWalkthrough().hint).toBeNull();
    expect(sessionStorage.getItem(WALKTHROUGH_STORAGE_KEYS.round)).toBeNull();
    vi.advanceTimersByTime(WALKTHROUGH_FINISHED_MS);
    expect(getWalkthrough().phase).toBe('off');
  });

  it('"Include unread": on by default, remembered for every window (localStorage, storage event)', () => {
    const { result } = renderHook(() => useIncludeUnread());
    expect(result.current).toBe(true);
    act(() => {
      setIncludeUnread(false);
    });
    expect(result.current).toBe(false);
    expect(localStorage.getItem(WALKTHROUGH_STORAGE_KEYS.includeUnread)).toBe('false');
    // Another window switched it back on.
    localStorage.setItem(WALKTHROUGH_STORAGE_KEYS.includeUnread, 'true');
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: WALKTHROUGH_STORAGE_KEYS.includeUnread }));
    });
    expect(result.current).toBe(true);
  });
});
