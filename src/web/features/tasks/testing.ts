import { LOCAL_HOST_ID, makeSessionKey, type EntryId } from '@shared/common';
import type { BackgroundTask, TaskInfo, TodoList, ToolCallItem, TranscriptItem } from '@shared/model';
import {
  sampleDetail,
  sampleId,
  sampleItems,
  sampleSessionSnapshot,
  sampleSummary,
  sampleSystemItems,
} from '@shared/samples';
import { startScenario, type RunningScenario } from '@web/playground/PlaygroundScenario';

/**
 * Fixtures of the tasks feature (tests and playground; never imported by production code): task
 * infos, the tool calls and notifications that carry them, and a FakeHost scenario with one
 * session. Times are relative to `now` (runtimes and "ago" texts work with the real clock).
 */

export const TASKS_ENTRY: EntryId = sampleId('en', 551);
export const TASKS_SESSION_KEY = makeSessionKey(LOCAL_HOST_ID, TASKS_ENTRY);

const MINUTE = 60_000;

export function ago(now: number, ms: number): string {
  return new Date(now - ms).toISOString();
}

export function taskInfo(taskId: string, patch: Partial<TaskInfo> = {}): TaskInfo {
  return {
    taskId,
    taskType: 'local_agent',
    status: 'running',
    description: taskId,
    subagentType: null,
    isBackgrounded: true,
    summary: null,
    usage: null,
    startedAt: null,
    endedAt: null,
    outputFile: null,
    activity: null,
    activityAt: null,
    ...patch,
  };
}

export function taskTool(order: number, task: TaskInfo, patch: Partial<ToolCallItem> = {}): ToolCallItem {
  const bash = task.taskType === 'local_bash';
  return sampleItems.toolCall({
    id: `msg_task_${task.taskId}:0`,
    messageId: `msg_task_${task.taskId}`,
    blockIndex: 0,
    order,
    toolUseId: `toolu_task_${task.taskId}`,
    toolName: bash ? 'Bash' : 'Agent',
    input: bash
      ? { command: 'pnpm test --watch', description: task.description, run_in_background: true }
      : {
          description: task.description,
          prompt: task.description,
          subagent_type: task.subagentType ?? 'general-purpose',
        },
    status: task.endedAt === null ? 'background' : 'done',
    result: null,
    task,
    ...patch,
  });
}

export function taskNotification(order: number, task: TaskInfo): TranscriptItem {
  return sampleSystemItems.task_notification({ id: `note_${task.taskId}`, order, task });
}

export function backgroundTask(taskId: string, patch: Partial<BackgroundTask> = {}): BackgroundTask {
  return {
    taskId,
    taskType: 'local_agent',
    description: taskId,
    subagentType: null,
    parentTaskId: null,
    ambient: false,
    ...patch,
  };
}

/**
 * A session with every kind of row: agent, Bash and workflow running, finished ones (one older, one
 * failed), plus what never shows: an ambient task and a failed foreground shell of the main agent.
 */
export function mixedTaskSession(now: number): {
  items: TranscriptItem[];
  backgroundTasks: BackgroundTask[];
} {
  const agent = taskInfo('task_agent', {
    description: 'Review the sync tests',
    subagentType: 'Explore',
    startedAt: ago(now, 3 * MINUTE),
    summary: 'Read 4 of 7 test files; one flaky timeout in hub.test.ts',
    usage: { totalTokens: 18_200, toolUses: 9, durationMs: 0 },
    outputFile: 'C:\\Users\\user\\AppData\\Local\\Temp\\claude\\tasks\\task_agent.output',
    activity: 'Running pnpm vitest run src/server/sync',
    activityAt: ago(now, 20_000),
  });
  const bash = taskInfo('task_bash', {
    taskType: 'local_bash',
    description: 'Watch the tests',
    startedAt: ago(now, 2 * MINUTE),
    outputFile: 'C:\\Users\\user\\AppData\\Local\\Temp\\claude\\tasks\\task_bash.output',
  });
  const done = taskInfo('task_done', {
    description: 'Find usages of applySeqOps',
    status: 'completed',
    startedAt: ago(now, 6 * MINUTE),
    endedAt: ago(now, 2 * MINUTE),
    summary: 'Used in 3 files',
    usage: { totalTokens: 22_609, toolUses: 2, durationMs: 9_400 },
  });
  const failed = taskInfo('task_failed', {
    taskType: 'local_workflow',
    description: 'Nightly checks',
    status: 'failed',
    startedAt: ago(now, 5 * MINUTE),
    endedAt: ago(now, MINUTE),
  });
  const old = taskInfo('task_old', {
    description: 'An old task',
    status: 'completed',
    startedAt: ago(now, 3 * 60 * MINUTE),
    endedAt: ago(now, 2 * 60 * MINUTE),
    // The CLI repeats the description as the summary: the card leaves it out (WP-154).
    summary: 'An old task',
  });
  // A command of the turn that exited non-zero: a step in the transcript, no task (WP-154).
  const foreground = taskInfo('task_fg', {
    taskType: 'local_bash',
    isBackgrounded: false,
    description: 'Run the build',
    status: 'failed',
    summary: 'Run the build',
    startedAt: ago(now, 4 * MINUTE),
    endedAt: ago(now, 3 * MINUTE),
  });
  return {
    items: [
      sampleItems.userMessage({ id: 'px:tasks:prompt', order: 1 }),
      taskTool(2, old),
      taskTool(3, done),
      taskTool(4, foreground, {
        status: 'error',
        input: { command: 'pnpm build', description: 'Run the build' },
      }),
      taskTool(5, agent),
      taskTool(6, bash),
      taskNotification(7, failed),
    ],
    backgroundTasks: [
      backgroundTask('task_agent', { subagentType: 'Explore' }),
      backgroundTask('task_bash', { taskType: 'local_bash' }),
      backgroundTask('task_deploy', { taskType: 'local_workflow', description: 'Deploy preview' }),
      backgroundTask('task_ambient', { ambient: true, description: 'Ambient indexer' }),
    ],
  };
}

export interface TasksSessionSetup {
  entryId?: EntryId;
  items?: TranscriptItem[];
  backgroundTasks?: BackgroundTask[];
  todos?: TodoList | null;
}

/** Starts the "empty" scenario with tasks sessions (FakeHost + real HostConnection); default entry TASKS_ENTRY. */
export function startTasksScenario(...sessions: TasksSessionSetup[]): RunningScenario {
  const running = startScenario('empty', { select: null });
  for (const session of sessions) {
    const entryId = session.entryId ?? TASKS_ENTRY;
    running.host.addSession(
      sampleSessionSnapshot({
        entryId,
        seq: 0,
        items: session.items ?? [],
        detail: sampleDetail({
          entryId,
          backgroundTasks: session.backgroundTasks ?? [],
          todos: session.todos ?? null,
        }),
      }),
    );
    running.host.upsertSummary(sampleSummary({ entryId, title: 'Tasks' }));
  }
  return running;
}
