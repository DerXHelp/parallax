import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import type { HostId } from '@shared/common';
import type { Favorite, Favorites, FolderIcons, Settings } from '@shared/model';
import type { PathRules } from '@shared/paths';
import type { FolderLists, FolderListsPatch } from '@web/lib/favorite-list';
import { findFavorite } from '@web/lib/favorites';
import { favoritesOf, folderIconsOf, selectEditableHosts } from './favorites';
import { selectHostPaths } from './host-platform';
import { updateSettings } from './settings';
import { clientStore } from './store';

/** Changing favorites (WP-119) and looks of folders (WP-128): only in the lazy chunks of the bar and the dialog. */

export function useEditableHosts(): HostId[] {
  return useStore(clientStore, useShallow(selectEditableHosts));
}

/** The stored list of one computer (dialog). */
export function useHostFavorites(hostId: HostId): Favorites {
  return useStore(clientStore, (state) => favoritesOf(state, hostId));
}

/** WP-128: the stored looks of folders of one computer (dialog). */
export function useHostFolderIcons(hostId: HostId): FolderIcons {
  return useStore(clientStore, (state) => folderIconsOf(state, hostId));
}

type ListsChange = (lists: FolderLists, rules: PathRules) => FolderListsPatch | null;
type Change = (favorites: Favorites, rules: PathRules) => Favorite[] | null;

/** The last change under way of each computer. */
const running = new Map<HostId, Promise<unknown>>();

/**
 * Changes the lists of a computer: `change` gets both current lists and their path rules and returns
 * the lists that change (null or nothing = nothing to do). They go out whole in one `settings.update`
 * (optimistic, rolled back on a refusal) – one change after the other: the ack of an earlier one takes
 * a later optimistic one back, and a list computed in between would bring a removed entry back. Rejects
 * with what the server said.
 */
export function changeFolderLists(hostId: HostId, change: ListsChange): Promise<Settings | null> {
  const run = async (): Promise<Settings | null> => {
    const state = clientStore.getState();
    const lists: FolderLists = {
      favorites: favoritesOf(state, hostId),
      folderIcons: folderIconsOf(state, hostId),
    };
    const patch = change(lists, selectHostPaths(state, hostId));
    if (patch === null || (patch.favorites === undefined && patch.folderIcons === undefined)) return null;
    return await updateSettings(patch, hostId);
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

/** Changes only the favorites of a computer (`changeFolderLists`, WP-119). */
export function changeFavorites(hostId: HostId, change: Change): Promise<Settings | null> {
  return changeFolderLists(hostId, (lists, rules) => {
    const favorites = change(lists.favorites, rules);
    return favorites === null ? null : { favorites };
  });
}

/** The stored favorite of a folder; null = none. */
export function getFavorite(hostId: HostId, path: string): Favorite | null {
  const state = clientStore.getState();
  return findFavorite(favoritesOf(state, hostId), path, selectHostPaths(state, hostId));
}

/**
 * WP-128: the stored look of a folder (dialog) – its favorite, else its look without one (`pinned`
 * false, no profile); null = neither.
 */
export function getFolderLook(hostId: HostId, path: string): { look: Favorite; pinned: boolean } | null {
  const state = clientStore.getState();
  const rules = selectHostPaths(state, hostId);
  const favorite = findFavorite(favoritesOf(state, hostId), path, rules);
  if (favorite !== null) return { look: favorite, pinned: true };
  const icon = findFavorite(folderIconsOf(state, hostId), path, rules);
  return icon === null ? null : { look: { ...icon, profileId: null }, pinned: false };
}
