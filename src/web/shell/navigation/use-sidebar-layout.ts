import { useMemo } from 'react';
import { LOCAL_HOST_ID } from '@shared/common';
import type { RemoteHost } from '@shared/model';
import {
  sessionProjectPath,
  sidebarFilterActive,
  sidebarLayout,
  type SidebarFilter,
  type SidebarGrouping,
  type SidebarLayout,
} from '@web/lib/session-order';
import { useFavorites, type FavoriteIndex } from '@web/state/favorites';
import type { SummaryEntry } from '@web/state/hooks';
import { useHostPathKey, type HostPathKey } from '@web/state/host-platform';
import { useRemoteHosts } from '@web/state/hosts';
import { effectiveGrouping, useSidebarFilter, useSidebarGrouping } from './sidebar-view';

export interface SidebarLayoutView {
  /** WP-115: only the entries the filter keeps (`layout.unfiltered` = all, while a filter is active). */
  layout: SidebarLayout<SummaryEntry>;
  /** The grouping in effect ("by computer" only while other computers are part of the window). */
  grouping: SidebarGrouping;
  /** This computer first, then the computers of the list (fixed order, WP-75 §4.4). */
  hostOrder: readonly string[];
  /** Other computers are part of the window (badge and "Group by computer" only then). */
  hasRemoteHosts: boolean;
  /** WP-115: the filter of this window and whether it narrows the list. */
  filter: SidebarFilter;
  filterActive: boolean;
}

interface LayoutInput {
  entries: readonly SummaryEntry[];
  now: number;
  stored: SidebarGrouping;
  remoteHosts: readonly RemoteHost[];
  pathKey: HostPathKey;
  filter: SidebarFilter;
  favorites: FavoriteIndex;
}

type LayoutResult = Pick<SidebarLayoutView, 'layout' | 'grouping' | 'hostOrder' | 'hasRemoteHosts'>;

function compute({
  entries,
  now,
  stored,
  remoteHosts,
  pathKey,
  filter,
  favorites,
}: LayoutInput): LayoutResult {
  const hasRemoteHosts = remoteHosts.length > 0;
  const grouping = effectiveGrouping(stored, hasRemoteHosts);
  const hostOrder = [LOCAL_HOST_ID, ...remoteHosts.map((host) => host.hostId)];
  const nameOf = ({ hostId, summary }: SummaryEntry) =>
    favorites.find(hostId, sessionProjectPath(summary))?.name ?? '';
  const layout = sidebarLayout(entries, new Date(now), grouping, hostOrder, pathKey, filter, nameOf);
  return { layout, grouping, hostOrder, hasRemoteHosts };
}

let last: { input: LayoutInput; result: LayoutResult } | null = null;

function sameEntries(a: readonly SummaryEntry[], b: readonly SummaryEntry[]): boolean {
  return a === b || (a.length === b.length && a.every((entry, index) => entry === b[index]));
}

/**
 * WP-167: the last layout for the same input – while the sidebar is collapsed, the hidden Sidebar and the
 * rail both ask for it, but it is worked out once.
 */
export function sharedLayout(input: LayoutInput): LayoutResult {
  const before = last?.input;
  if (
    last !== null &&
    before?.now === input.now &&
    before.stored === input.stored &&
    before.remoteHosts === input.remoteHosts &&
    before.pathKey === input.pathKey &&
    before.filter === input.filter &&
    before.favorites === input.favorites &&
    sameEntries(before.entries, input.entries)
  ) {
    return last.result;
  }
  const result = compute(input);
  last = { input, result };
  return result;
}

/**
 * The sidebar layout of this window (WP-80): one source for the sidebar (Alt+1…9, groups) and the
 * collapsed rail (same order). WP-115: the filter of the sidebar applies to both – the rail shows
 * what the sidebar lists (with its own hint that a filter is active, `RailFilterIndicator`). WP-119:
 * its text also finds the short name of a favorite folder.
 */
export function useSidebarLayout(entries: readonly SummaryEntry[], now: number): SidebarLayoutView {
  const stored = useSidebarGrouping();
  const filter = useSidebarFilter();
  const remoteHosts = useRemoteHosts();
  const pathKey = useHostPathKey();
  const favorites = useFavorites();
  const result = useMemo(
    () => sharedLayout({ entries, now, stored, remoteHosts, pathKey, filter, favorites }),
    [entries, now, stored, remoteHosts, pathKey, filter, favorites],
  );
  return { ...result, filter, filterActive: sidebarFilterActive(filter) };
}
