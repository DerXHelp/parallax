import { useSyncExternalStore } from 'react';
import { LIMITS } from '@shared/common';
import { readStorage, storageKey, writeStorage } from '@web/lib/storage';

/**
 * View state of the limit bar at the bottom of the sidebar (WP-163), in localStorage like the other
 * sidebar choices: whether it is collapsed to one line, and the sign-in pinned for that line (its
 * account key; missing = the fullest sign-in). A pinned sign-in that is gone (computer offline) stays
 * stored and returns with it.
 */
export const LIMITS_VIEW_KEYS = {
  collapsed: storageKey('sidebar', 'limits', 'collapsed'),
  pinned: storageKey('sidebar', 'limits', 'pinned'),
} as const;

export interface LimitsView {
  collapsed: boolean;
  pinned: string | null;
}

function stored(): LimitsView {
  const pinned = readStorage('local', LIMITS_VIEW_KEYS.pinned);
  return {
    collapsed: readStorage('local', LIMITS_VIEW_KEYS.collapsed) === 'true',
    pinned: pinned === null || pinned === '' || pinned.length > LIMITS.accountKeyChars ? null : pinned,
  };
}

let view: LimitsView = stored();
const listeners = new Set<() => void>();

function update(next: LimitsView): void {
  view = next;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const current = (): LimitsView => view;

export function useLimitsView(): LimitsView {
  return useSyncExternalStore(subscribe, current, current);
}

export function setLimitsCollapsed(collapsed: boolean): void {
  writeStorage('local', LIMITS_VIEW_KEYS.collapsed, collapsed ? 'true' : null);
  update({ ...view, collapsed });
}

/** `null` unpins: the collapsed bar shows the fullest sign-in again. */
export function setPinnedAccount(key: string | null): void {
  writeStorage('local', LIMITS_VIEW_KEYS.pinned, key);
  update({ ...view, pinned: key });
}

/** Tests: read the storage again (after clearing it). */
export function resetLimitsView(): void {
  update(stored());
}
