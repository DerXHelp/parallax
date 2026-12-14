import { afterEach, describe, expect, it } from 'vitest';
import {
  HIDDEN_ACCOUNTS_MAX,
  LIMITS_VIEW_KEYS,
  hideAccount,
  resetLimitsView,
  setPinnedAccount,
  showAccounts,
  useLimitsView,
} from './limits-view';
import { renderHook } from '@testing-library/react';

afterEach(() => {
  localStorage.clear();
  resetLimitsView();
});

const current = () => renderHook(() => useLimitsView()).result.current;

describe('hidden sign-ins of the limit display (WP-163)', () => {
  it('hides once per key, newest last, and unpins a hidden pinned sign-in', () => {
    setPinnedAccount('id:b');
    hideAccount('id:a');
    hideAccount('id:b');
    hideAccount('id:a');
    expect(current()).toMatchObject({ hidden: ['id:b', 'id:a'], pinned: null });
    expect(JSON.parse(localStorage.getItem(LIMITS_VIEW_KEYS.hidden) ?? 'null')).toEqual(['id:b', 'id:a']);
    expect(localStorage.getItem(LIMITS_VIEW_KEYS.pinned)).toBeNull();
  });

  it('keeps the newest beyond the cap; shows given keys or all again', () => {
    for (let index = 0; index <= HIDDEN_ACCOUNTS_MAX; index++) hideAccount(`id:${String(index)}`);
    expect(current().hidden).toHaveLength(HIDDEN_ACCOUNTS_MAX);
    expect(current().hidden[0]).toBe('id:1');
    showAccounts(['id:1', 'id:2']);
    expect(current().hidden[0]).toBe('id:3');
    showAccounts();
    expect(current().hidden).toEqual([]);
    expect(localStorage.getItem(LIMITS_VIEW_KEYS.hidden)).toBeNull();
  });

  it('ignores a damaged stored list', () => {
    localStorage.setItem(LIMITS_VIEW_KEYS.hidden, '{not json');
    resetLimitsView();
    expect(current().hidden).toEqual([]);
    localStorage.setItem(LIMITS_VIEW_KEYS.hidden, JSON.stringify([1, 2]));
    resetLimitsView();
    expect(current().hidden).toEqual([]);
  });
});
