/** WP-164 (ADR-325): presentation mode – marks, filtered lists, folders, plans, favorites. */
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LIMITS, LOCAL_HOST_ID } from '@shared/common';
import { NO_HOST_FEATURES, type HiddenProject, type PresentationSettings } from '@shared/model';
import { POSIX_PATHS, WIN32_PATHS } from '@shared/paths';
import {
  sampleFavorite,
  sampleHostState,
  sampleId,
  sampleRemoteHost,
  sampleScheduleSummary,
  sampleSettings,
  sampleStatusFacts,
  sampleSummary,
  sampleWorktreeRef,
} from '@shared/samples';
import { INITIAL_STATUS_FACTS } from '@shared/status';
import { selectFavorites } from './favorites';
import {
  selectSessionKeyHidden,
  selectSummaryEntries,
  useHiddenAttentionCount,
  useSessionHidden,
} from './hooks';
import {
  selectFolderHidden,
  selectProjectMarked,
  selectScheduleHidden,
  selectVisibleByFolder,
  toggledHiddenProjects,
} from './presentation';
import { clientStore, resetClientStore, updateHost } from './store';

const B = 'computer-b';
const SHOP = 'D:\\work\\shop';
const API = 'D:\\work\\api';
const LAB = '/srv/lab';

afterEach(() => {
  resetClientStore();
});

function summary(id: number, cwd: string, waiting = false) {
  return sampleSummary({
    entryId: sampleId('en', id),
    cwd,
    status: waiting
      ? sampleStatusFacts({
          runState: 'idle',
          decisions: { ...INITIAL_STATUS_FACTS.decisions, permission: 1, oldestKind: 'permission' },
        })
      : sampleStatusFacts(),
  });
}

/** This computer (Windows) with sessions in shop, api and a worktree of shop; computer B (Linux) with lab. */
function setUp(presentation: PresentationSettings): void {
  const shopWorktree = sampleSummary({
    ...summary(3, 'D:\\work\\shop-wt\\feature'),
    worktree: sampleWorktreeRef({ repoRoot: 'd:\\WORK\\shop' }),
  });
  updateHost(clientStore, LOCAL_HOST_ID, () => ({
    phase: 'open',
    hostState: sampleHostState({
      features: { ...NO_HOST_FEATURES, favorites: true, schedules: true },
      remoteHosts: [sampleRemoteHost({ hostId: B, name: 'Computer B' })],
      multiHost: { ...sampleHostState().multiHost, role: 'control' },
      settings: sampleSettings({
        presentation,
        favorites: [
          sampleFavorite({ path: `${SHOP}\\web`, name: '' }),
          sampleFavorite({ path: API, name: '' }),
        ],
      }),
      schedules: [
        sampleScheduleSummary({ id: sampleId('sc', 1), cwd: SHOP }),
        sampleScheduleSummary({ id: sampleId('sc', 2), cwd: API }),
      ],
    }),
    summaries: Object.fromEntries(
      [summary(1, SHOP, true), summary(2, API), shopWorktree].map((s) => [s.entryId, s]),
    ),
    summariesLoaded: true,
  }));
  updateHost(clientStore, B, () => ({
    phase: 'open',
    hostState: sampleHostState({ platform: 'linux' }),
    summaries: Object.fromEntries([summary(4, LAB)].map((s) => [s.entryId, s])),
    summariesLoaded: true,
  }));
}

const marks: HiddenProject[] = [
  { hostId: LOCAL_HOST_ID, path: 'd:\\work\\SHOP' },
  { hostId: B, path: LAB },
];

const cwds = () => selectSummaryEntries(clientStore.getState()).map((entry) => entry.summary.cwd);

describe('toggledHiddenProjects', () => {
  const project = { hostId: LOCAL_HOST_ID, path: SHOP };

  it('adds the exact string once; removing takes every spelling of the same computer', () => {
    const added = toggledHiddenProjects([], project, WIN32_PATHS, true);
    expect(added).toEqual([project]);
    expect(
      toggledHiddenProjects(added ?? [], { ...project, path: 'd:/work/shop/' }, WIN32_PATHS, true),
    ).toBeNull();
    const list = [project, { hostId: LOCAL_HOST_ID, path: 'D:\\WORK\\SHOP' }, { hostId: B, path: SHOP }];
    expect(toggledHiddenProjects(list, project, WIN32_PATHS, false)).toEqual([{ hostId: B, path: SHOP }]);
    expect(toggledHiddenProjects([], project, WIN32_PATHS, false)).toBeNull();
  });

  it('compares exactly under Linux rules and keeps the cap', () => {
    const lab = { hostId: B, path: LAB };
    expect(toggledHiddenProjects([lab], { hostId: B, path: '/srv/Lab' }, POSIX_PATHS, true)).toHaveLength(2);
    const full = Array.from({ length: LIMITS.projectsMax }, (_, index) => ({
      hostId: B,
      path: `/srv/p${String(index)}`,
    }));
    expect(toggledHiddenProjects(full, lab, POSIX_PATHS, true)).toBeNull();
  });
});

describe('filtered lists', () => {
  it('mode off: marks change nothing, the marker still shows', () => {
    setUp({ active: false, hiddenProjects: marks });
    expect(cwds()).toHaveLength(4);
    expect(selectProjectMarked(clientStore.getState(), LOCAL_HOST_ID, SHOP)).toBe(true);
    expect(selectFolderHidden(clientStore.getState(), LOCAL_HOST_ID, SHOP)).toBe(false);
  });

  it('mode on: sessions of marked projects (also worktrees and other computers) leave every list', () => {
    setUp({ active: true, hiddenProjects: marks });
    expect(cwds()).toEqual([API]);
    const state = clientStore.getState();
    const shopKey = `${LOCAL_HOST_ID}:${sampleId('en', 1)}`;
    expect(selectSessionKeyHidden(state, shopKey)).toBe(true);
    expect(renderHook(() => useSessionHidden(shopKey)).result.current).toBe(true);
    // The hint counts the waiting shop session, without a name.
    expect(renderHook(() => useHiddenAttentionCount()).result.current).toBe(1);
  });

  it('mode on without marks hides nothing', () => {
    setUp({ active: true, hiddenProjects: [] });
    expect(cwds()).toHaveLength(4);
    expect(renderHook(() => useHiddenAttentionCount()).result.current).toBe(0);
  });
});

describe('folders, plans and favorites', () => {
  it('a subfolder of a marked project is hidden, the same path on another computer is not', () => {
    setUp({ active: true, hiddenProjects: marks });
    const state = clientStore.getState();
    expect(selectFolderHidden(state, LOCAL_HOST_ID, `${SHOP}\\web`)).toBe(true);
    expect(selectFolderHidden(state, LOCAL_HOST_ID, 'D:\\work\\shop-old')).toBe(false);
    expect(selectFolderHidden(state, B, SHOP)).toBe(false);
  });

  it('plans: hidden ones leave the list; the same list and marks give the same array', () => {
    setUp({ active: true, hiddenProjects: marks });
    const state = clientStore.getState();
    const plans = state.hosts[LOCAL_HOST_ID]?.hostState?.schedules ?? [];
    const visible = selectVisibleByFolder(state, LOCAL_HOST_ID, plans);
    expect(visible.map((plan) => plan.cwd)).toEqual([API]);
    expect(selectVisibleByFolder(state, LOCAL_HOST_ID, plans)).toBe(visible);
    expect(selectScheduleHidden(state, LOCAL_HOST_ID, sampleId('sc', 1))).toBe(true);
    expect(selectScheduleHidden(state, LOCAL_HOST_ID, sampleId('sc', 2))).toBe(false);
  });

  it('favorites: the list leaves out favorites inside a hidden project, `find` still knows them', () => {
    setUp({ active: false, hiddenProjects: marks });
    expect(selectFavorites(clientStore.getState()).list.map((item) => item.favorite.path)).toEqual([
      `${SHOP}\\web`,
      API,
    ]);
    setUp({ active: true, hiddenProjects: marks });
    const index = selectFavorites(clientStore.getState());
    expect(index.list.map((item) => item.favorite.path)).toEqual([API]);
    expect(index.find(LOCAL_HOST_ID, `${SHOP}\\web`)).not.toBeNull();
    expect(selectFavorites(clientStore.getState())).toBe(index);
  });
});

describe('lists per store state (WP-167)', () => {
  it('the same arrays until a computer changes – filtered and unfiltered', () => {
    for (const active of [false, true]) {
      setUp({ active, hiddenProjects: [{ hostId: LOCAL_HOST_ID, path: SHOP }] });
      const first = selectSummaryEntries(clientStore.getState());
      clientStore.setState({ selectedSession: null });
      expect(selectSummaryEntries(clientStore.getState())).toBe(first);
      updateHost(clientStore, LOCAL_HOST_ID, () => ({ phase: 'reconnecting' }));
      expect(selectSummaryEntries(clientStore.getState())).not.toBe(first);
      expect(selectSummaryEntries(clientStore.getState())).toEqual(first);
    }
  });
});
