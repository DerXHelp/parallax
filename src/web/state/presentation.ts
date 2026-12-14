import { useCallback } from 'react';
import { useStore } from 'zustand';
import { LIMITS, LOCAL_HOST_ID, type HostId, type ScheduleId } from '@shared/common';
import type { HiddenProject, PresentationSettings, SessionSummary } from '@shared/model';
import type { PathRules } from '@shared/paths';
import { sessionProjectPath } from '@web/lib/session-order';
import { errorPayloadOf } from './connection';
import { selectHostPaths } from './host-platform';
import { showErrorNotice } from './notices';
import { selectSettings, updateSettings } from './settings';
import { clientStore, type ClientState } from './store';

/**
 * WP-164 (ADR-325): presentation mode – `settings.presentation` of THIS computer (the one whose
 * windows are shown). While it is active, the sessions of the marked projects (of any computer, a
 * project = sidebar group `worktree?.repoRoot ?? cwd`) are left out of `selectSummaryEntries` and
 * with it out of every list; panes, favorites, plans, search hits and notifications ask
 * `selectSessionHidden` / `selectFolderHidden`. Marks are kept while the mode is off.
 */

export function selectPresentation(state: ClientState): PresentationSettings {
  return selectSettings(state, LOCAL_HOST_ID).presentation;
}

/** True when the mode is on and hides at least one project. */
export function selectPresentationFilters(state: ClientState): boolean {
  const presentation = selectPresentation(state);
  return presentation.active && presentation.hiddenProjects.length > 0;
}

interface HostKeys {
  rules: PathRules;
  keys: ReadonlySet<string>;
}

/** Keys of the marked projects per computer – per settings object and path rules. */
const hiddenKeyCache = new WeakMap<PresentationSettings, Map<HostId, HostKeys>>();
/** Project key of a summary – per summary object and path rules. */
const projectKeyCache = new WeakMap<SessionSummary, { rules: PathRules; key: string }>();

function markedKeys(
  presentation: PresentationSettings,
  hostId: HostId,
  rules: PathRules,
): ReadonlySet<string> {
  let byHost = hiddenKeyCache.get(presentation);
  if (byHost === undefined) {
    byHost = new Map();
    hiddenKeyCache.set(presentation, byHost);
  }
  const cached = byHost.get(hostId);
  if (cached?.rules === rules) return cached.keys;
  const keys = new Set(
    presentation.hiddenProjects
      .filter((project) => project.hostId === hostId)
      .map((project) => rules.key(project.path)),
  );
  byHost.set(hostId, { rules, keys });
  return keys;
}

function projectKey(summary: SessionSummary, rules: PathRules): string {
  const cached = projectKeyCache.get(summary);
  if (cached?.rules === rules) return cached.key;
  const key = rules.key(sessionProjectPath(summary));
  projectKeyCache.set(summary, { rules, key });
  return key;
}

/** The project is marked "hide while presenting" (whether the mode is on or not). */
export function selectProjectMarked(state: ClientState, hostId: HostId, path: string): boolean {
  const presentation = selectPresentation(state);
  if (presentation.hiddenProjects.length === 0) return false;
  const rules = selectHostPaths(state, hostId);
  return markedKeys(presentation, hostId, rules).has(rules.key(path));
}

/** The session is hidden right now: its project is marked and the mode is on. */
export function selectSessionHidden(state: ClientState, hostId: HostId, summary: SessionSummary): boolean {
  if (!selectPresentationFilters(state)) return false;
  const rules = selectHostPaths(state, hostId);
  const keys = markedKeys(selectPresentation(state), hostId, rules);
  return keys.size > 0 && keys.has(projectKey(summary, rules));
}

/**
 * A folder is hidden right now: the mode is on and the folder is a marked project or lies inside one
 * (favorites, plans – their folder may be a subfolder of the project).
 */
export function selectFolderHidden(state: ClientState, hostId: HostId, path: string): boolean {
  if (!selectPresentationFilters(state)) return false;
  return folderHiddenBy(selectPresentation(state), hostId, selectHostPaths(state, hostId), path);
}

function folderHiddenBy(
  presentation: PresentationSettings,
  hostId: HostId,
  rules: PathRules,
  path: string,
): boolean {
  return (
    presentation.active &&
    presentation.hiddenProjects.some(
      (project) => project.hostId === hostId && rules.isInside(path, project.path),
    )
  );
}

interface VisibleMemo {
  presentation: PresentationSettings;
  rules: PathRules;
  items: readonly unknown[];
}

const visibleCache = new WeakMap<readonly unknown[], VisibleMemo>();

/**
 * `items` of a computer without those in hidden folders (plans: `cwd`) – the same array while nothing
 * is hidden, and the same result for the same list and marks (stable for `useShallow` selectors).
 */
export function selectVisibleByFolder<T extends { cwd: string }>(
  state: ClientState,
  hostId: HostId,
  items: readonly T[],
): readonly T[] {
  if (items.length === 0 || !selectPresentationFilters(state)) return items;
  const presentation = selectPresentation(state);
  const rules = selectHostPaths(state, hostId);
  const cached = visibleCache.get(items);
  // Lists in the store are never changed in place: the same list and marks give the same result.
  if (cached?.presentation === presentation && cached.rules === rules) return cached.items as readonly T[];
  const filtered = items.filter((item) => !selectFolderHidden(state, hostId, item.cwd));
  const result = filtered.length === items.length ? items : filtered;
  visibleCache.set(items, { presentation, rules, items: result });
  return result;
}

/** A plan of a computer is hidden right now (its folder is). An unknown plan is not. */
export function selectScheduleHidden(state: ClientState, hostId: HostId, scheduleId: ScheduleId): boolean {
  if (!selectPresentationFilters(state)) return false;
  const plan = state.hosts[hostId]?.hostState?.schedules.find((schedule) => schedule.id === scheduleId);
  return plan !== undefined && selectFolderHidden(state, hostId, plan.cwd);
}

export function usePresentation(): PresentationSettings {
  return useStore(clientStore, selectPresentation);
}

/** Mark of a project group (its menu and marker). */
export function useProjectMarked(hostId: HostId, path: string): boolean {
  return useStore(clientStore, (state) => selectProjectMarked(state, hostId, path));
}

/** `selectVisibleByFolder` as a hook (lists of plans). */
export function useVisibleByFolder<T extends { cwd: string }>(
  hostId: HostId,
  items: readonly T[],
): readonly T[] {
  return useStore(clientStore, (state) => selectVisibleByFolder(state, hostId, items));
}

/** `selectFolderHidden` for lists built while rendering (project roots); new when the marks change. */
export function useFolderHiddenCheck(hostId: HostId): (path: string) => boolean {
  const presentation = usePresentation();
  const rules = useStore(clientStore, (state) => selectHostPaths(state, hostId));
  return useCallback(
    (path: string) => folderHiddenBy(presentation, hostId, rules, path),
    [presentation, hostId, rules],
  );
}

/** `list` with the project added (exact string) or every spelling of it removed; null = no change. */
export function toggledHiddenProjects(
  list: readonly HiddenProject[],
  project: HiddenProject,
  rules: PathRules,
  hide: boolean,
): HiddenProject[] | null {
  const key = rules.key(project.path);
  const same = (entry: HiddenProject): boolean =>
    entry.hostId === project.hostId && (entry.path === project.path || rules.key(entry.path) === key);
  const present = list.some(same);
  if (present === hide) return null;
  if (hide) return list.length >= LIMITS.projectsMax ? null : [...list, project];
  return list.filter((entry) => !same(entry));
}

function save(presentation: PresentationSettings): void {
  updateSettings({ presentation }).catch((error: unknown) => {
    showErrorNotice(errorPayloadOf(error));
  });
}

/** Turns the mode on or off (every window of this computer follows). */
export function setPresentationActive(active: boolean): void {
  const presentation = selectPresentation(clientStore.getState());
  if (presentation.active === active) return;
  save({ ...presentation, active });
}

export function togglePresentation(): void {
  setPresentationActive(!selectPresentation(clientStore.getState()).active);
}

/** Marks or unmarks a project of a computer (`hostId` as this window knows it). */
export function setProjectHiddenWhilePresenting(hostId: HostId, path: string, hide: boolean): void {
  const state = clientStore.getState();
  const presentation = selectPresentation(state);
  const next = toggledHiddenProjects(
    presentation.hiddenProjects,
    { hostId, path },
    selectHostPaths(state, hostId),
    hide,
  );
  if (next === null) return;
  save({ ...presentation, hiddenProjects: next });
}
