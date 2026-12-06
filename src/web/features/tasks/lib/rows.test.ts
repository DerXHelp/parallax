import { describe, expect, it } from 'vitest';
import type { TaskInfo, ToolCallItem, TranscriptItem } from '@shared/model';
import { sampleItems, sampleSystemItems, sampleTime } from '@shared/samples';
import { buildTaskRows, type TaskRow } from '@shared/tasks';
import {
  canStopTask,
  commandRepeatsTitle,
  filterTaskRows,
  finishedDuration,
  summaryRepeatsTitle,
  taskFacets,
  taskState,
} from './rows';

/** Panel helpers; the row model itself is tested in `@shared/tasks.test.ts` (CR3-02, WP-71). */

function info(taskId: string, patch: Partial<TaskInfo> = {}): TaskInfo {
  return {
    taskId,
    taskType: 'local_agent',
    status: 'running',
    description: `Task ${taskId}`,
    subagentType: null,
    isBackgrounded: true,
    summary: null,
    usage: null,
    startedAt: sampleTime(1),
    endedAt: null,
    outputFile: null,
    activity: null,
    activityAt: null,
    ...patch,
  };
}

function toolWith(task: TaskInfo, patch: Partial<ToolCallItem> = {}): ToolCallItem {
  return sampleItems.toolCall({
    id: `tool:${task.taskId}`,
    toolUseId: `toolu_${task.taskId}`,
    toolName: task.taskType === 'local_bash' ? 'Bash' : 'Agent',
    status: 'background',
    result: null,
    task,
    ...patch,
  });
}

function notification(task: TaskInfo): TranscriptItem {
  return sampleSystemItems.task_notification({ id: `note:${task.taskId}`, task });
}

const ids = (rows: readonly TaskRow[]) =>
  rows.map((row) => `${row.taskId}:${row.running ? 'run' : row.status}`);

describe('task panel helpers', () => {
  it('a pending tool call offers no Stop – the server would answer TASK_NOT_FOUND (CR3-07)', () => {
    const [pending] = buildTaskRows([toolWith(info('p'), { status: 'pending' })], []);
    expect(pending === undefined ? true : canStopTask(pending)).toBe(false);
    const [running] = buildTaskRows([toolWith(info('r'), { status: 'running' })], []);
    expect(running === undefined ? false : canStopTask(running)).toBe(true);
  });

  it('canStopTask: running only; shell commands only with TASK_STOP_BASH', () => {
    const [agent, bash] = buildTaskRows(
      [
        toolWith(info('a', { startedAt: sampleTime(1) })),
        toolWith(info('b', { taskType: 'local_bash', startedAt: sampleTime(2) })),
      ],
      [],
    );
    if (agent === undefined || bash === undefined) throw new Error('rows missing');
    expect(canStopTask(agent)).toBe(true);
    expect(canStopTask(bash)).toBe(true);
    expect(canStopTask(bash, false)).toBe(false);
    expect(canStopTask(agent, false)).toBe(true);
    expect(canStopTask({ ...agent, running: false })).toBe(false);
  });

  const mixed = () =>
    buildTaskRows(
      [
        toolWith(info('agent-run')),
        toolWith(info('shell-run', { taskType: 'local_bash', startedAt: sampleTime(2) })),
        notification(info('agent-done', { status: 'completed', endedAt: sampleTime(30) })),
        notification(info('agent-failed', { status: 'failed', endedAt: sampleTime(20) })),
        notification(
          info('shell-failed', { taskType: 'local_bash', status: 'failed', endedAt: sampleTime(40) }),
        ),
        notification(info('stopped', { status: 'stopped', endedAt: sampleTime(50) })),
      ],
      [],
    );

  it('WP-154: taskState – running, failed (the CLI says so), done (any other end, also stopped)', () => {
    const states = Object.fromEntries(mixed().map((row) => [row.taskId, taskState(row)]));
    expect(states).toEqual({
      'agent-run': 'running',
      'shell-run': 'running',
      'agent-done': 'done',
      'agent-failed': 'failed',
      'shell-failed': 'failed',
      stopped: 'done',
    });
  });

  it('WP-154: filterTaskRows keeps the model order (running first, then latest end) – no time windows', () => {
    const rows = mixed();
    expect(ids(filterTaskRows(rows, { status: 'all', kind: null }))).toEqual([
      'agent-run:run',
      'shell-run:run',
      'stopped:stopped',
      'shell-failed:failed',
      'agent-done:completed',
      'agent-failed:failed',
    ]);
    expect(ids(filterTaskRows(rows, { status: 'failed', kind: null }))).toEqual([
      'shell-failed:failed',
      'agent-failed:failed',
    ]);
    expect(ids(filterTaskRows(rows, { status: 'done', kind: 'agent' }))).toEqual([
      'stopped:stopped',
      'agent-done:completed',
    ]);
    expect(ids(filterTaskRows(rows, { status: 'running', kind: 'bash' }))).toEqual(['shell-run:run']);
    expect(filterTaskRows(rows, { status: 'running', kind: 'workflow' })).toEqual([]);
  });

  it('WP-154: taskFacets – each chip group counts within the other group’s choice; the kinds present', () => {
    const rows = mixed();
    expect(taskFacets(rows, { status: 'all', kind: null })).toEqual({
      status: { all: 6, running: 2, failed: 2, done: 2 },
      kind: { agent: 4, bash: 2, workflow: 0, other: 0 },
      kinds: ['agent', 'bash'],
    });
    const failedShells = taskFacets(rows, { status: 'failed', kind: 'bash' });
    expect(failedShells.status).toEqual({ all: 2, running: 1, failed: 1, done: 0 });
    expect(failedShells.kind).toEqual({ agent: 1, bash: 1, workflow: 0, other: 0 });
    expect(taskFacets([], { status: 'all', kind: null }).kinds).toEqual([]);
  });

  it('WP-154: a summary or command that only repeats the description adds nothing', () => {
    const [row] = buildTaskRows([toolWith(info('s', { description: 'Run the tests' }))], []);
    if (row === undefined) throw new Error('row missing');
    expect(summaryRepeatsTitle({ ...row, summary: 'Run the tests' })).toBe(true);
    expect(summaryRepeatsTitle({ ...row, summary: '  run the tests.  ' })).toBe(true);
    expect(summaryRepeatsTitle({ ...row, summary: 'All 42 tests passed' })).toBe(false);
    expect(summaryRepeatsTitle({ ...row, summary: null })).toBe(false);
    expect(commandRepeatsTitle({ ...row, command: 'run the tests' })).toBe(true);
    expect(commandRepeatsTitle({ ...row, command: 'pnpm test' })).toBe(false);
    expect(commandRepeatsTitle({ ...row, command: null })).toBe(false);
  });

  it('finishedDuration: usage first, else end − start, else null', () => {
    const [withUsage] = buildTaskRows(
      [
        notification(
          info('u', {
            status: 'completed',
            endedAt: sampleTime(30),
            usage: { totalTokens: 1, toolUses: 1, durationMs: 4200 },
          }),
        ),
      ],
      [],
    );
    const [fromTimes] = buildTaskRows(
      [notification(info('t', { status: 'completed', startedAt: sampleTime(10), endedAt: sampleTime(30) }))],
      [],
    );
    const [unknown] = buildTaskRows(
      [notification(info('n', { status: 'completed', startedAt: null, endedAt: sampleTime(30) }))],
      [],
    );
    expect(withUsage === undefined ? null : finishedDuration(withUsage)).toBe(4200);
    expect(fromTimes === undefined ? null : finishedDuration(fromTimes)).toBe(
      Date.parse(sampleTime(30)) - Date.parse(sampleTime(10)),
    );
    expect(unknown === undefined ? 0 : finishedDuration(unknown)).toBeNull();
  });
});
