import { useStore } from 'zustand';
import { LOCAL_HOST_ID, type HostId } from '@shared/common';
import type { Favorite, Favorites } from '@shared/model';
import { pathRules, type PathFlavor, type PathRules } from '@shared/paths';
import { distinctFavorites, favoriteNames } from '@web/lib/favorites';
import { selectHostFlavor } from './host-platform';
import { canSendTo, selectHostFeature } from './hosts';
import { selectRemoteHosts } from './remote-hosts';
import { selectSettings } from './settings';
import { clientStore, type ClientState } from './store';

/**
 * Favorite folders of every computer of this window (WP-119, ADR-258): `settings.favorites` of this
 * computer first, then of the ones it controls, in their display order – the order of the bar and of
 * Alt+Shift+1…9. A favorite belongs to the computer its folder is on (like muted projects): starting a
 * session there needs no more than controlling it, changing the list needs `settings.update` there
 * (the level "Manage") and a server that knows the field (`features.favorites`).
 */

export interface HostFavorite {
  hostId: HostId;
  favorite: Favorite;
  /** What the UI calls it (`favoriteNames`). */
  name: string;
  /** `<hostId>|<folder key>` – stable while the folder stays. */
  key: string;
}

export interface FavoriteIndex {
  /** Every favorite in display order. */
  readonly list: readonly HostFavorite[];
  /** The favorite that is this folder; null = none. */
  find(hostId: HostId, path: string): HostFavorite | null;
}

interface HostItems {
  signature: string;
  rules: PathRules;
  items: readonly HostFavorite[];
}

function hostItems(hostId: HostId, favorites: Favorites, flavor: PathFlavor, signature: string): HostItems {
  const rules = pathRules(flavor);
  const distinct = distinctFavorites(favorites, rules);
  const names = favoriteNames(distinct, rules);
  const items = distinct.map((favorite, index): HostFavorite => ({
    hostId,
    favorite,
    name: names[index] ?? favorite.path,
    key: `${hostId}|${rules.key(favorite.path)}`,
  }));
  return { signature, rules, items };
}

function buildIndex(hosts: ReadonlyMap<HostId, HostItems>): FavoriteIndex {
  const byKey = new Map<string, HostFavorite>();
  const list: HostFavorite[] = [];
  for (const { items } of hosts.values()) {
    for (const item of items) {
      list.push(item);
      byKey.set(item.key, item);
    }
  }
  return {
    list,
    find: (hostId, path) => {
      const host = hosts.get(hostId);
      if (host === undefined || host.items.length === 0) return null;
      return byKey.get(`${hostId}|${host.rules.key(path)}`) ?? null;
    },
  };
}

/** Settings without favorites of a host that did not deliver any yet. */
const NO_FAVORITES: Favorites = Object.freeze([]);

/** The stored list of one computer. */
export function favoritesOf(state: ClientState, hostId: HostId): Favorites {
  // Another computer without a host state has none – not the ones of this window's local settings.
  if (hostId !== LOCAL_HOST_ID) return state.hosts[hostId]?.hostState?.settings.favorites ?? NO_FAVORITES;
  return selectSettings(state, hostId).favorites;
}

interface Memo {
  refs: readonly unknown[];
  hosts: ReadonlyMap<HostId, HostItems>;
  index: FavoriteIndex;
}

let memo: Memo | null = null;

/**
 * The favorites of every computer. Memoized twice: by the references in the state (a delta of a
 * session costs a short comparison) and by their content – every `host.state` message brings a new
 * list with the same entries, and the rows of the sidebar must not render again for it.
 */
export function selectFavorites(state: ClientState): FavoriteIndex {
  const hostIds = [LOCAL_HOST_ID, ...selectRemoteHosts(state).map((host) => host.hostId)];
  const refs: unknown[] = [];
  for (const hostId of hostIds)
    refs.push(hostId, favoritesOf(state, hostId), selectHostFlavor(state, hostId));
  const previous = memo;
  if (
    previous !== null &&
    previous.refs.length === refs.length &&
    refs.every((ref, index) => Object.is(ref, previous.refs[index]))
  ) {
    return previous.index;
  }
  const hosts = new Map<HostId, HostItems>();
  let same = previous !== null && previous.hosts.size === hostIds.length;
  for (const hostId of hostIds) {
    const favorites = favoritesOf(state, hostId);
    const flavor = selectHostFlavor(state, hostId);
    const signature = `${flavor}\n${JSON.stringify(favorites)}`;
    const before = previous?.hosts.get(hostId);
    const kept = before?.signature === signature;
    hosts.set(hostId, kept ? before : hostItems(hostId, favorites, flavor, signature));
    if (!kept) same = false;
  }
  if (same && previous !== null) same = [...previous.hosts.keys()].join('\n') === hostIds.join('\n');
  const index = same && previous !== null ? previous.index : buildIndex(hosts);
  memo = { refs, hosts, index };
  return index;
}

/** How many there are (the terminal: which Alt+Shift+n start something). */
export function favoriteCount(): number {
  return selectFavorites(clientStore.getState()).list.length;
}

export function useFavorites(): FavoriteIndex {
  return useStore(clientStore, selectFavorites);
}

/** The favorite that is this folder (re-renders only when it changes). */
export function useFavorite(hostId: HostId, path: string | null): HostFavorite | null {
  return useStore(clientStore, (state) => (path === null ? null : selectFavorites(state).find(hostId, path)));
}

/** This window may change the favorites of the computer. */
export function selectCanEditFavorites(state: ClientState, hostId: HostId): boolean {
  return selectHostFeature(state, hostId, 'favorites') && canSendTo(hostId, 'settings.update', state);
}

export function useCanEditFavorites(hostId: HostId): boolean {
  return useStore(clientStore, (state) => selectCanEditFavorites(state, hostId));
}

/** Computers whose favorites this window may change, in display order ("Add favorite…"). */
export function selectEditableHosts(state: ClientState): HostId[] {
  return [LOCAL_HOST_ID, ...selectRemoteHosts(state).map((host) => host.hostId)].filter((hostId) =>
    selectCanEditFavorites(state, hostId),
  );
}

/** Some favorites may change from here ("Add favorite…"). */
export function selectCanAddFavorites(state: ClientState): boolean {
  return selectEditableHosts(state).length > 0;
}
