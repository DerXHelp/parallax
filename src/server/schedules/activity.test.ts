import { describe, expect, it } from 'vitest';
import type { Entry, WorktreeSetup } from '@shared/model';
import {
  SAMPLE_IDS,
  sampleEntry,
  sampleExternalHandoff,
  sampleId,
  sampleStatusFacts,
  sampleTime,
} from '@shared/samples';
import type { StatusFacts } from '@shared/status';
import type { ScheduledRunState } from '../sessions/manager';
import { blockingRun, isOverdue, isRunActive, isWaiting, isWorking, runBlock } from './activity';

const NOW = new Date(sampleTime());
const RUN_OF = { scheduleId: SAMPLE_IDS.schedule, runId: SAMPLE_IDS.scheduleRun, dueAt: sampleTime(-600) };

function run(
  facts: Partial<StatusFacts> = {},
  extra: Partial<Omit<ScheduledRunState, 'entry' | 'facts'>> & { entry?: Partial<Entry> } = {},
): ScheduledRunState {
  const { entry, ...rest } = extra;
  return {
    entry: sampleEntry({
      createdAt: sampleTime(-600),
      lastActivityAt: sampleTime(-300),
      scheduledRun: {
        ...RUN_OF,
        autoContinues: 0,
        autoContinueEnded: false,
        attended: false,
        workStartedAt: null,
        deadlineAt: null,
        stopped: null,
      },
      ...entry,
    }),
    facts: sampleStatusFacts({ runState: 'idle', ...facts }),
    queued: 0,
    retryScheduled: false,
    worktreeSetup: null,
    heldStart: false,
    scheduledTurn: false,
    ...rest,
  };
}

const setup = (state: WorktreeSetup['state'], interrupted = false): WorktreeSetup => ({
  state,
  exitCode: state === 'failed' ? 1 : null,
  terminalId: null,
  interrupted,
});

const decisions = (p: Partial<StatusFacts['decisions']>): StatusFacts['decisions'] => ({
  ...sampleStatusFacts().decisions,
  ...p,
});

describe('isRunActive (WP-160 §4.4 step 3)', () => {
  it.each<[string, ScheduledRunState]>([
    ['starting', run({ runState: 'starting' })],
    ['working', run({ runState: 'working' })],
    ['background tasks', run({ backgroundTasks: 1 })],
    ["the CLI's queued prompts", run({ queuedPrompts: 1 })],
    ["Parallax's queued prompts", run({}, { queued: 1 })],
    [
      'a future wakeup (continue planned), also asleep after a restart',
      run({ runState: 'sleeping', wakeupAt: sampleTime(60) }),
    ],
    ['a planned continue (continueAt)', run({}, { entry: { continueAt: sampleTime(-1) } })],
    ['worktree being created', run({}, { worktreeSetup: setup('creating') })],
    ['worktree setup running', run({}, { worktreeSetup: setup('setup') })],
    [
      'setup failed, waiting for "Start anyway"',
      run({ runState: 'sleeping' }, { worktreeSetup: setup('failed') }),
    ],
    ['held start', run({ runState: 'sleeping' }, { heldStart: true })],
    ['an open permission', run({ decisions: decisions({ permission: 1, oldestKind: 'permission' }) })],
    ['an open question in text', run({ openTextQuestions: 2 })],
    ['needs-resume after a restart', run({ runState: 'interrupted', decisions: decisions({ expired: 1 }) })],
    [
      'external console (recorded)',
      run({ runState: 'sleeping' }, { entry: { external: sampleExternalHandoff() } }),
    ],
    ['external console (status)', run({ runState: 'external' })],
    [
      'an auto-retry armed',
      run({ runState: 'error', errorCode: 'CLAUDE_PROCESS_CRASHED' }, { retryScheduled: true }),
    ],
  ])('active: %s', (_name, state) => {
    expect(isRunActive(state, NOW)).toBe(true);
  });

  it.each<[string, ScheduledRunState]>([
    ['idle', run()],
    ['done (unread)', run({ unread: true })],
    ['asleep without work', run({ runState: 'sleeping' })],
    ['a past wakeup', run({ runState: 'sleeping', wakeupAt: sampleTime(-60) })],
    ['error without auto-retry', run({ runState: 'error', errorCode: 'CLAUDE_PROCESS_CRASHED' })],
    ['interrupted', run({ runState: 'interrupted' })],
    ['archived (even working)', run({ runState: 'working' }, { entry: { archived: true } })],
  ])('not active: %s', (_name, state) => {
    expect(isRunActive(state, NOW)).toBe(false);
  });

  it('says why: waiting since the oldest decision, working since its start', () => {
    expect(
      runBlock(
        run({
          runState: 'working',
          decisions: decisions({ question: 1, oldestKind: 'question', oldestAt: sampleTime(-120) }),
        }),
        NOW,
      ),
    ).toEqual({ reason: 'previous_waiting', since: sampleTime(-120), entryId: SAMPLE_IDS.entry });
    expect(
      runBlock(run({ runState: 'interrupted', decisions: decisions({ expired: 1 }) }), NOW),
    ).toMatchObject({
      reason: 'previous_waiting',
      since: sampleTime(-300),
    });
    expect(runBlock(run({ runState: 'working' }), NOW)).toEqual({
      reason: 'previous_working',
      since: sampleTime(-600),
      entryId: SAMPLE_IDS.entry,
    });
  });
});

describe('blockingRun (every run of the plan)', () => {
  it('looks at every not archived run of the plan – a waiting one first, then the oldest', () => {
    const other = {
      ...RUN_OF,
      scheduleId: sampleId('sc', 9),
      autoContinues: 0,
      autoContinueEnded: false,
      attended: false,
      workStartedAt: null,
      deadlineAt: null,
      stopped: null,
    };
    const otherPlan = run({ runState: 'working' }, { entry: { id: sampleId('en', 3), scheduledRun: other } });
    const runs = [
      run({ runState: 'working' }, { entry: { id: sampleId('en', 1), createdAt: sampleTime(-100) } }),
      run({ runState: 'working' }, { entry: { id: sampleId('en', 2), createdAt: sampleTime(-900) } }),
      otherPlan,
    ];
    expect(blockingRun(runs, SAMPLE_IDS.schedule, NOW)).toMatchObject({ entryId: sampleId('en', 2) });
    const waiting = run(
      { decisions: decisions({ permission: 1, oldestKind: 'permission', oldestAt: sampleTime(-10) }) },
      { entry: { id: sampleId('en', 4) } },
    );
    expect(blockingRun([...runs, waiting], SAMPLE_IDS.schedule, NOW)).toMatchObject({
      reason: 'previous_waiting',
      entryId: sampleId('en', 4),
    });
    expect(blockingRun([otherPlan, run()], SAMPLE_IDS.schedule, NOW)).toBeNull();
  });
});

describe('isWorking / isWaiting (WP-161)', () => {
  it('a sleeping "continue" works, a decision waits, questions in text wait, idle does neither', () => {
    expect(isWorking(run({ runState: 'sleeping', wakeupAt: sampleTime(60) }), NOW)).toBe(true);
    expect(isWaiting(run({ runState: 'sleeping', wakeupAt: sampleTime(60) }))).toBe(false);
    const decision = run({
      runState: 'working',
      decisions: decisions({ permission: 1, oldestKind: 'permission' }),
    });
    expect(isWaiting(decision)).toBe(true);
    expect(isWorking(decision, NOW)).toBe(true);
    expect(isWaiting(run({ openTextQuestions: 1 }))).toBe(true);
    expect(isWorking(run(), NOW)).toBe(false);
    expect(isWaiting(run())).toBe(false);
  });
});

describe('isOverdue (WP-161 §2 D)', () => {
  const overdue = (
    facts: Partial<StatusFacts>,
    scheduled: Partial<NonNullable<Entry['scheduledRun']>> = {},
    extra: Partial<Omit<ScheduledRunState, 'entry' | 'facts'>> & { entry?: Partial<Entry> } = {},
  ): ScheduledRunState =>
    run(facts, {
      ...extra,
      entry: {
        scheduledRun: {
          ...RUN_OF,
          autoContinues: 0,
          autoContinueEnded: false,
          attended: false,
          workStartedAt: sampleTime(-3600),
          deadlineAt: sampleTime(-1),
          stopped: null,
          ...scheduled,
        },
        ...extra.entry,
      },
    });

  it('past the deadline, unattended and still working (a planned /loop turn counts)', () => {
    expect(isOverdue(overdue({ runState: 'working' }), NOW)).toBe(true);
    expect(isOverdue(overdue({ backgroundTasks: 1 }), NOW)).toBe(true);
    expect(isOverdue(overdue({ runState: 'sleeping', wakeupAt: sampleTime(60) }), NOW)).toBe(true);
    expect(isOverdue(overdue({ runState: 'idle' }, {}, { scheduledTurn: true }), NOW)).toBe(true);
  });

  it('never: attended, stopped, no or a future deadline, idle, archived, external', () => {
    expect(isOverdue(overdue({ runState: 'working' }, { attended: true }), NOW)).toBe(false);
    expect(
      isOverdue(overdue({ runState: 'working' }, { stopped: { at: sampleTime(-10), minutes: 60 } }), NOW),
    ).toBe(false);
    expect(isOverdue(overdue({ runState: 'working' }, { deadlineAt: null }), NOW)).toBe(false);
    expect(isOverdue(overdue({ runState: 'working' }, { deadlineAt: sampleTime(1) }), NOW)).toBe(false);
    expect(isOverdue(overdue({ runState: 'idle' }), NOW)).toBe(false);
    expect(isOverdue(overdue({ runState: 'working' }, {}, { entry: { archived: true } }), NOW)).toBe(false);
    expect(isOverdue(overdue({ runState: 'external' }), NOW)).toBe(false);
    expect(
      isOverdue(overdue({ runState: 'working' }, {}, { entry: { external: sampleExternalHandoff() } }), NOW),
    ).toBe(false);
  });
});
