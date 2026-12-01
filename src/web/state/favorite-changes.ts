import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import type { HostId } from '@shared/common';
import type { Favorite, Favorites, Settings } from '@shared/model';
import type { PathRules } from '@shared/paths';
import { findFavorite } from '@web/lib/favorites';
import { favoritesOf, selectEditableHosts } from './favorites';
import { selectHostPaths } from './host-platform';
import { updateSettings } from './settings';
import { clientStore } from './store';

/** Changing favorites (WP-119): only in the lazy chunks of the bar and the dialog. */

export function useEditableHosts(): HostId[] {
  return useStore(clientStore, useShallow(selectEditableHosts));
}

/** The stored list of one computer (dialog). */
export function useHostFavorites(hostId: HostId): Favorites {
  return useStore(clientStore, (state) => favoritesOf(state, hostId));
}

type Change = (favorites: Favorites, rules: PathRules) => Favorite[] | null;

/** The last change under way of each computer. */
const running = new Map<HostId, Promise<unknown>>();

/**
 * Changes the list of a computer: `change` gets the current list and its path rules and returns the new
 * one (null = nothing to do). The whole list goes out (`settings.update`, optimistic, rolled back on a
 * refusal) – one change after the other: the ack of an earlier one takes a later optimistic one back,
 * and a list computed in between would bring a removed favorite back. Rejects with what the server said.
 */
export function changeFavorites(hostId: HostId, change: Change): Promise<Settings | null> {
  const run = async (): Promise<Settings | null> => {
    const state = clientStore.getState();
    const next = change(favoritesOf(state, hostId), selectHostPaths(state, hostId));
    return next === null ? null : await updateSettings({ favorites: next }, hostId);
  };
  const before = running.get(hostId);
  const result = before === undefined ? run() : before.then(run, run);
  const done = () => {
    if (running.get(hostId) === result) running.delete(hostId);
  };
  running.set(hostId, result);
  result.then(done, done);
  return result;
}

/** The stored favorite of a folder (dialog); null = none. */
export function getFavorite(hostId: HostId, path: string): Favorite | null {
  const state = clientStore.getState();
  return findFavorite(favoritesOf(state, hostId), path, selectHostPaths(state, hostId));
}
