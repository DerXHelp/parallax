import { describe, expect, it } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey, type HostId } from '@shared/common';
import type { SessionSummary } from '@shared/model';
import {
  SAMPLE_REMOTE_HOST_ID,
  sampleId,
  sampleStatusFacts,
  sampleSummary,
  sampleTime,
  sampleWorktreeInspection,
  sampleWorktreeRef,
} from '@shared/samples';
import type { SummaryEntry } from '@web/state/hooks';
import { isPreselected, isRunActive, runCleanupPlan, runWorktreeCounts, runWorktreesOf } from './run-cleanup';

/** WP-161 §G: which run worktrees count, which run still works, the preselection, what removing does. */

const PLAN = sampleId('sc', 1);
const OTHER_PLAN = sampleId('sc', 2);
const REMOTE: HostId = SAMPLE_REMOTE_HOST_ID;
const NOW = Date.parse(sampleTime());

function entry(n: number, patch: Partial<SessionSummary>, hostId: HostId = LOCAL_HOST_ID): SummaryEntry {
  const summary = sampleSummary({ entryId: sampleId('en', n), ...patch });
  return { sessionKey: makeSessionKey(hostId, summary.entryId), hostId, summary };
}

const run = (n: number, dueSeconds: number, patch: Partial<SessionSummary> = {}, scheduleId = PLAN) =>
  entry(n, {
    scheduledRun: { scheduleId, dueAt: sampleTime(dueSeconds), stopped: null },
    worktree: sampleWorktreeRef({ branch: `scheduled/check-${String(n)}` }),
    ...patch,
  });

describe('run worktrees of a plan', () => {
  it('runs of the plan on that computer with a worktree that still exists, newest first', () => {
    const entries = [
      run(1, -7200),
      run(2, -3600),
      run(3, -1800, { worktree: sampleWorktreeRef({ removedAt: sampleTime() }) }),
      run(4, -600, { worktree: null }),
      run(5, -300, {}, OTHER_PLAN),
      entry(6, { worktree: sampleWorktreeRef() }),
      { ...run(7, -60), hostId: REMOTE },
    ];
    expect(runWorktreesOf(entries, LOCAL_HOST_ID, PLAN).map((e) => e.summary.entryId)).toEqual([
      sampleId('en', 2),
      sampleId('en', 1),
    ]);
    const counts = runWorktreeCounts(entries, LOCAL_HOST_ID);
    expect(counts.get(PLAN)).toBe(2);
    expect(counts.get(OTHER_PLAN)).toBe(1);
    expect(runWorktreeCounts(entries, REMOTE).get(PLAN)).toBe(1);
  });

  it('a run works while it starts, works or waits for something – not when idle and done, asleep or archived', () => {
    const facts = (patch: Parameters<typeof sampleStatusFacts>[0]) => ({
      archived: false,
      status: sampleStatusFacts(patch),
    });
    expect(isRunActive(facts({ runState: 'working' }), NOW)).toBe(true);
    expect(isRunActive(facts({ runState: 'starting' }), NOW)).toBe(true);
    expect(isRunActive(facts({ runState: 'idle' }), NOW)).toBe(false);
    expect(isRunActive(facts({ runState: 'sleeping' }), NOW)).toBe(false);
    expect(isRunActive(facts({ runState: 'idle', backgroundTasks: 1 }), NOW)).toBe(true);
    expect(isRunActive(facts({ runState: 'idle', wakeupAt: sampleTime(600) }), NOW)).toBe(true);
    expect(
      isRunActive(
        facts({
          runState: 'idle',
          decisions: {
            permission: 1,
            question: 0,
            plan: 0,
            elicitation: 0,
            oldestKind: 'permission',
            oldestAt: null,
            expired: 0,
          },
        }),
        NOW,
      ),
    ).toBe(true);
    expect(isRunActive({ archived: true, status: sampleStatusFacts({ runState: 'working' }) }, NOW)).toBe(
      false,
    );
  });

  it('preselected only merged, clean runs that do not work any more', () => {
    const clean = sampleWorktreeInspection({ dirtyFiles: 0, unpushedCommits: 0, branchMerged: true });
    expect(isPreselected(clean, false)).toBe(true);
    expect(isPreselected(clean, true)).toBe(false);
    expect(isPreselected({ ...clean, branchMerged: false }, false)).toBe(false);
    expect(isPreselected({ ...clean, dirtyFiles: 1 }, false)).toBe(false);
    expect(isPreselected({ ...clean, unpushedCommits: 2, branchMerged: false }, false)).toBe(false);
    expect(isPreselected(null, false)).toBe(false);
  });

  it('removing: the branch only when merged; force only for uncommitted files; unknown never forces', () => {
    expect(
      runCleanupPlan(sampleWorktreeInspection({ dirtyFiles: 0, unpushedCommits: 0, branchMerged: true })),
    ).toEqual({
      option: 'all',
      deleteBranch: true,
      force: false,
      loss: { files: 0, commits: 0 },
    });
    // Unmerged with commits: the branch stays, so the commits are not lost – no force needed.
    expect(
      runCleanupPlan(sampleWorktreeInspection({ dirtyFiles: 0, unpushedCommits: 3, branchMerged: false })),
    ).toEqual({
      option: 'worktree',
      deleteBranch: false,
      force: false,
      loss: { files: 0, commits: 0 },
    });
    expect(
      runCleanupPlan(sampleWorktreeInspection({ dirtyFiles: 2, unpushedCommits: 1, branchMerged: false })),
    ).toEqual({
      option: 'worktree',
      deleteBranch: false,
      force: true,
      loss: { files: 2, commits: 0 },
    });
    expect(runCleanupPlan(null)).toEqual({
      option: 'worktree',
      deleteBranch: false,
      force: false,
      loss: { files: 0, commits: 0 },
    });
  });
});
