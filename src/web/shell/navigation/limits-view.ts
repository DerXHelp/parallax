import { useSyncExternalStore } from 'react';
import { z } from 'zod';
import { LIMITS } from '@shared/common';
import { readStorage, storageKey, writeStorage } from '@web/lib/storage';

/**
 * View state of the limit bar at the bottom of the sidebar (WP-163), in localStorage like the other
 * sidebar choices: whether it is collapsed to one line, the sign-in pinned for that line (its
 * account key; missing = the fullest sign-in) and the hidden sign-ins (account keys, oldest first).
 * A pinned or hidden sign-in that is gone (computer offline) stays stored and returns with it.
 */
export const LIMITS_VIEW_KEYS = {
  collapsed: storageKey('sidebar', 'limits', 'collapsed'),
  pinned: storageKey('sidebar', 'limits', 'pinned'),
  hidden: storageKey('sidebar', 'limits', 'hidden'),
} as const;

/** Most hidden sign-ins kept (the oldest go first). */
export const HIDDEN_ACCOUNTS_MAX = 100;

const hiddenSchema = z.array(z.string().min(1).max(LIMITS.accountKeyChars)).max(HIDDEN_ACCOUNTS_MAX);

export interface LimitsView {
  collapsed: boolean;
  pinned: string | null;
  hidden: readonly string[];
}

function storedHidden(): string[] {
  const raw = readStorage('local', LIMITS_VIEW_KEYS.hidden);
  if (raw === null) return [];
  try {
    return hiddenSchema.safeParse(JSON.parse(raw)).data ?? [];
  } catch {
    return [];
  }
}

function stored(): LimitsView {
  const pinned = readStorage('local', LIMITS_VIEW_KEYS.pinned);
  return {
    collapsed: readStorage('local', LIMITS_VIEW_KEYS.collapsed) === 'true',
    pinned: pinned === null || pinned === '' || pinned.length > LIMITS.accountKeyChars ? null : pinned,
    hidden: storedHidden(),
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

function writeHidden(hidden: readonly string[]): void {
  writeStorage('local', LIMITS_VIEW_KEYS.hidden, hidden.length === 0 ? null : JSON.stringify(hidden));
}

/** Hides a sign-in from the limit display; a pinned one is unpinned. */
export function hideAccount(key: string): void {
  const hidden = [...view.hidden.filter((known) => known !== key), key].slice(-HIDDEN_ACCOUNTS_MAX);
  writeHidden(hidden);
  if (view.pinned === key) writeStorage('local', LIMITS_VIEW_KEYS.pinned, null);
  update({ ...view, hidden, pinned: view.pinned === key ? null : view.pinned });
}

/** Shows hidden sign-ins again – the given ones, or all (also those of computers not connected now). */
export function showAccounts(keys?: readonly string[]): void {
  const hidden = keys === undefined ? [] : view.hidden.filter((known) => !keys.includes(known));
  writeHidden(hidden);
  update({ ...view, hidden });
}

/** Tests: read the storage again (after clearing it). */
export function resetLimitsView(): void {
  update(stored());
}
