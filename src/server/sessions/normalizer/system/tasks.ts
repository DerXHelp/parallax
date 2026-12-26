/** `system/*` messages about tasks and tool calls (split from live.ts in WP-167). */
import type { BackgroundTask } from '@shared/model';
import { millisToIso, taskActivity, taskOutputFile, taskUsage } from '../builders';
import {
  backgroundTasksMessageSchema,
  permissionCheckStatusMessageSchema,
  taskNotificationMessageSchema,
  taskProgressMessageSchema,
  taskStartedMessageSchema,
  taskUpdatedMessageSchema,
} from '../sdk-schemas';
import { handler, type SystemHandler } from './handler';

const taskStarted: SystemHandler = handler(taskStartedMessageSchema, (data, { at, out }, live) => {
  live.tools.updateTask(
    data.task_id,
    data.tool_use_id,
    (task) => ({
      ...task,
      taskType: data.task_type ?? task.taskType,
      description: data.description ?? task.description,
      subagentType: data.subagent_type ?? task.subagentType,
      isBackgrounded: data.is_backgrounded ?? task.isBackgrounded,
      status: 'running',
      startedAt: task.startedAt ?? at,
    }),
    out,
  );
});

const taskUpdated: SystemHandler = handler(taskUpdatedMessageSchema, (data, { out }, live) => {
  const patch = data.patch ?? {};
  live.tools.updateTask(
    data.task_id,
    undefined,
    (task) => ({
      ...task,
      status: patch.status ?? task.status,
      description: patch.description ?? task.description,
      isBackgrounded: patch.is_backgrounded ?? task.isBackgrounded,
      endedAt: millisToIso(patch.end_time) ?? task.endedAt,
    }),
    out,
  );
});

const taskProgress: SystemHandler = handler(taskProgressMessageSchema, (data, { at, out }, live) => {
  // WP61-07: `description` here is the CLI's current activity ("Running <tool description>",
  // CLI 2.1.322), not the task's name – WP-147 keeps it as `activity`, the name stays.
  const activity = taskActivity(data.description);
  live.tools.updateTask(
    data.task_id,
    data.tool_use_id,
    (task) => ({
      ...task,
      subagentType: data.subagent_type ?? task.subagentType,
      summary: data.summary ?? task.summary,
      usage: taskUsage(data.usage) ?? task.usage,
      activity: activity ?? task.activity,
      activityAt: at,
    }),
    out,
  );
});

const taskNotification: SystemHandler = handler(
  taskNotificationMessageSchema,
  (data, { uuid, at, out }, live) => {
    const matched = live.tools.updateTask(
      data.task_id,
      data.tool_use_id,
      (task) => ({
        ...task,
        // SDK 0.3.337 (unfinished_at_resume): the only source of the type when no task_started came.
        taskType: task.taskType ?? data.task_type ?? null,
        status: data.status ?? 'completed',
        summary: data.summary ?? task.summary,
        usage: taskUsage(data.usage) ?? task.usage,
        endedAt: task.endedAt ?? at,
        outputFile: taskOutputFile(data.output_file) ?? task.outputFile,
      }),
      out,
    );
    if (!matched.matched) {
      live.state.put(
        {
          ...live.state.uuidBase(uuid, at),
          kind: 'system',
          event: 'task_notification',
          task: matched.task,
        },
        out,
      );
    }
  },
);

const backgroundTasksChanged: SystemHandler = handler(backgroundTasksMessageSchema, (data, { out }, live) => {
  const tasks: BackgroundTask[] = data.tasks.map((t) => ({
    taskId: t.task_id,
    taskType: t.task_type ?? '',
    description: t.description ?? '',
    subagentType: t.subagent_type ?? null,
    parentTaskId: t.parent_task_id ?? null,
    ambient: t.ambient ?? false,
  }));
  out.detail.backgroundTasks = tasks;
  live.system.backgroundListed = tasks.length > 0;
  out.signals.push({ type: 'background_tasks', count: tasks.filter((t) => !t.ambient).length });
});

const permissionCheckStatus: SystemHandler = handler(
  permissionCheckStatusMessageSchema,
  (data, { out }, live) => {
    live.tools.onPermissionCheck(data.tool_use_id, data.status, out);
  },
);

export const TASK_HANDLERS: Readonly<Record<string, SystemHandler>> = {
  task_started: taskStarted,
  task_updated: taskUpdated,
  task_progress: taskProgress,
  task_notification: taskNotification,
  background_tasks_changed: backgroundTasksChanged,
  permission_check_status: permissionCheckStatus,
};
