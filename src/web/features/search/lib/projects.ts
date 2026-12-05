import type { HostId } from '@shared/common';
import type { SessionSummary } from '@shared/model';
import { sessionProjectPath } from '@web/lib/session-order';
import type { HostPathKey } from '@web/state/host-platform';

/**
 * The project filter of the search (WP-151, `search.query.projects`) – pure. A project is
 * `worktree.repoRoot ?? cwd` of a session (`sessionProjectPath`, like the sidebar groups) on one computer;
 * the dialog sends it only to that computer, which compares by its own path rules.
 */

export interface SearchProjectRef {
  hostId: HostId;
  /** The folder as one of its sessions spells it (the computer compares by its rules). */
  path: string;
}

export interface SearchProject extends SearchProjectRef {
  /** The computer and the path's comparison key there (stable across spellings). */
  key: string;
  /** Newest `lastActivityAt` of its sessions (ms). */
  lastActivity: number;
}

/** Host ids never contain `|` (`hostIdSchema`). */
export function projectKey(ref: SearchProjectRef, pathKey: HostPathKey): string {
  return `${ref.hostId}|${pathKey(ref.hostId, ref.path)}`;
}

/**
 * The projects of the sessions on the computers that search (`hosts`), archived ones included (the search
 * can include them), newest activity first; a project takes the spelling of its newest session.
 */
export function searchProjects(
  entries: readonly { hostId: HostId; summary: SessionSummary }[],
  hosts: readonly HostId[],
  pathKey: HostPathKey,
): SearchProject[] {
  const searching = new Set(hosts);
  const byKey = new Map<string, SearchProject>();
  for (const { hostId, summary } of entries) {
    if (!searching.has(hostId)) continue;
    const path = sessionProjectPath(summary);
    const key = projectKey({ hostId, path }, pathKey);
    const activity = Date.parse(summary.lastActivityAt);
    const known = byKey.get(key);
    if (known === undefined) byKey.set(key, { key, hostId, path, lastActivity: activity });
    else if (activity > known.lastActivity) byKey.set(key, { ...known, path, lastActivity: activity });
  }
  return [...byKey.values()].sort((a, b) => b.lastActivity - a.lastActivity || a.path.localeCompare(b.path));
}

/** The remembered choice among the current projects; gone (or its computer no longer searches) = all. */
export function chosenProject(
  ref: SearchProjectRef | null,
  projects: readonly SearchProject[],
  pathKey: HostPathKey,
): SearchProject | null {
  if (ref === null) return null;
  const key = projectKey(ref, pathKey);
  return projects.find((project) => project.key === key) ?? null;
}
