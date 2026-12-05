import { describe, expect, it } from 'vitest';
import { LOCAL_HOST_ID } from '@shared/common';
import { POSIX_PATHS, WIN32_PATHS } from '@shared/paths';
import { sampleSummary, sampleTime, sampleWorktreeRef } from '@shared/samples';
import type { HostPathKey } from '@web/state/host-platform';
import { chosenProject, projectKey, searchProjects } from './projects';

/** WP-151: the projects of the search filter. */

const REMOTE = 'pc-2';
/** This computer compares as on Windows, the other one as on Linux. */
const pathKey: HostPathKey = (hostId, path) => (hostId === REMOTE ? POSIX_PATHS : WIN32_PATHS).key(path);

const worktree = sampleWorktreeRef();
const entries = [
  {
    hostId: LOCAL_HOST_ID,
    summary: sampleSummary({ cwd: 'D:\\work\\sample', lastActivityAt: sampleTime(10) }),
  },
  // A worktree session belongs to its main repository (another spelling, newer: its spelling wins).
  {
    hostId: LOCAL_HOST_ID,
    summary: sampleSummary({
      cwd: worktree.path,
      worktree: { ...worktree, repoRoot: 'd:\\work\\Sample' },
      lastActivityAt: sampleTime(20),
    }),
  },
  { hostId: LOCAL_HOST_ID, summary: sampleSummary({ cwd: 'D:\\docs', lastActivityAt: sampleTime(5) }) },
  // Linux: case counts.
  { hostId: REMOTE, summary: sampleSummary({ cwd: '/srv/shop', lastActivityAt: sampleTime(30) }) },
  { hostId: REMOTE, summary: sampleSummary({ cwd: '/srv/Shop', lastActivityAt: sampleTime(1) }) },
  // A computer that does not search contents adds nothing.
  { hostId: 'pc-3', summary: sampleSummary({ cwd: 'D:\\other', lastActivityAt: sampleTime(40) }) },
];

describe('searchProjects', () => {
  it('one project per folder and computer (by its path rules), newest first, the newest spelling', () => {
    const projects = searchProjects(entries, [LOCAL_HOST_ID, REMOTE], pathKey);
    expect(projects.map((project) => [project.hostId, project.path])).toEqual([
      [REMOTE, '/srv/shop'],
      [LOCAL_HOST_ID, 'd:\\work\\Sample'],
      [LOCAL_HOST_ID, 'D:\\docs'],
      [REMOTE, '/srv/Shop'],
    ]);
    expect(projects[1]?.key).toBe(projectKey({ hostId: LOCAL_HOST_ID, path: 'D:\\WORK\\sample' }, pathKey));
  });

  it('a remembered project is found again in any spelling; gone or not searching = all', () => {
    const projects = searchProjects(entries, [LOCAL_HOST_ID, REMOTE], pathKey);
    expect(chosenProject({ hostId: LOCAL_HOST_ID, path: 'D:\\WORK\\SAMPLE' }, projects, pathKey)?.path).toBe(
      'd:\\work\\Sample',
    );
    expect(chosenProject({ hostId: REMOTE, path: '/srv/SHOP' }, projects, pathKey)).toBeNull();
    expect(chosenProject({ hostId: 'pc-3', path: 'D:\\other' }, projects, pathKey)).toBeNull();
    expect(chosenProject(null, projects, pathKey)).toBeNull();
  });
});
