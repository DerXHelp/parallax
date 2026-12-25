/**
 * Tool calls of the live adapter (split from live.ts in WP-167): pairing with decisions, results and tasks (F.11),
 * whichever comes first.
 */
import type { TaskInfo, ToolCallItem, ToolDecisionRef } from '@shared/model';
import {
  agentResultOutputFile,
  buildToolResult,
  bump,
  emptyTask,
  statusAfterDecision,
  statusAfterResult,
  statusWithTask,
  taskFromAgentInput,
  type TaskNotificationText,
} from './builders';
import { fitToolCall } from './limits';
import type { LiveState, Out } from './liveState';
import { toolProgressMessageSchema, type SdkToolResultBlock, type SdkToolResultMeta } from './sdk-schemas';

export interface PendingResult {
  block: SdkToolResultBlock;
  structured: unknown;
  meta: SdkToolResultMeta | undefined;
  at: string;
}

export class ToolTracker {
  readonly pendingDecisions = new Map<string, ToolDecisionRef>();
  readonly pendingResults = new Map<string, PendingResult>();
  /** task_id → task and its tool_use_id. */
  private readonly tasks = new Map<string, { toolUseId: string | null; task: TaskInfo }>();
  /** tool_use_id → `AgentOutput.outputFile` of a result that arrived before its task (WP-52). */
  private readonly pendingOutputFiles = new Map<string, string>();
  /** tool_use_ids auto-denied by the CLI (system/permission_denied). */
  readonly deniedByCli = new Set<string>();

  constructor(private readonly state: LiveState) {}

  /** A decision of the user; the call may still be unknown (applied once it appears). */
  attachDecision(toolUseId: string, ref: ToolDecisionRef, out: Out): void {
    const call = this.state.toolCall(toolUseId);
    if (call === null) {
      if (this.state.retiredCalls.has(toolUseId)) bump(this.state.ignored, 'staleConversation');
      else this.pendingDecisions.set(toolUseId, ref);
      return;
    }
    this.state.put({ ...call, decision: ref, status: statusAfterDecision(call, ref) }, out);
  }

  /** A (new or final) tool_call: applies a decision or result that arrived before the item. */
  putToolCall(call: ToolCallItem, out: Out): void {
    let item = call;
    const decision = this.pendingDecisions.get(item.toolUseId);
    if (decision !== undefined) {
      this.pendingDecisions.delete(item.toolUseId);
      item = { ...item, decision, status: statusAfterDecision(item, decision) };
    }
    if (item.task === null) {
      const known = [...this.tasks.values()].find((t) => t.toolUseId === item.toolUseId);
      if (known !== undefined) item = { ...item, task: known.task };
    }
    const result = this.pendingResults.get(item.toolUseId);
    if (result !== undefined) {
      this.pendingResults.delete(item.toolUseId);
      item = this.withResult(item, result);
    }
    this.state.put(fitToolCall(item, this.state.ctx), out);
  }

  private withResult(call: ToolCallItem, pending: PendingResult): ToolCallItem {
    const result = buildToolResult(
      pending.block,
      pending.structured,
      call.toolName,
      pending.at,
      this.state.ctx,
    );
    const status = statusAfterResult(
      call,
      result,
      pending.meta,
      pending.structured,
      this.deniedByCli.has(call.toolUseId),
    );
    return {
      ...call,
      task: this.taskWithResultOutputFile(call, pending.structured),
      result,
      status,
      inputPartial: null,
      // WP-95: a result ends any permission check (its 'done' may come later or never).
      permissionCheck: false,
    };
  }

  /**
   * `AgentOutput.outputFile` (async/remote launch, WP-52) → the call's task. Without a task yet
   * (task_started still to come) the path waits in `pendingOutputFiles` for `updateTask`.
   */
  private taskWithResultOutputFile(call: ToolCallItem, structured: unknown): TaskInfo | null {
    const outputFile = agentResultOutputFile(call.toolName, structured);
    if (outputFile === null) return call.task;
    if (call.task === null) {
      this.pendingOutputFiles.set(call.toolUseId, outputFile);
      return null;
    }
    const task: TaskInfo = { ...call.task, outputFile };
    const known = this.tasks.get(task.taskId);
    this.tasks.set(task.taskId, {
      toolUseId: known?.toolUseId ?? call.toolUseId,
      task: known === undefined ? task : { ...known.task, outputFile },
    });
    return task;
  }

  applyToolResult(pending: PendingResult, out: Out): void {
    const call = this.state.toolCall(pending.block.tool_use_id);
    if (call === null) {
      if (this.state.retiredCalls.has(pending.block.tool_use_id))
        bump(this.state.ignored, 'staleConversation');
      else this.pendingResults.set(pending.block.tool_use_id, pending);
      return;
    }
    this.state.streaming.delete(call.id);
    this.state.put(fitToolCall(this.withResult(call, pending), this.state.ctx), out);
  }

  /**
   * WP-95: 'checking' marks the call while the auto-mode classifier keeps it waiting, 'done' clears
   * it. A call that already has its result stays as it is; an unknown call is only counted.
   */
  onPermissionCheck(toolUseId: string, status: string, out: Out): void {
    if (status !== 'checking' && status !== 'done') {
      this.state.countUnknown(`permission_check_status:${status.slice(0, 50)}`);
      return;
    }
    const call = this.state.toolCall(toolUseId);
    if (call === null) {
      bump(this.state.ignored, 'system/permission_check_status:unmatched');
      return;
    }
    const checking = status === 'checking' && call.result === null;
    if (call.permissionCheck !== checking) this.state.put({ ...call, permissionCheck: checking }, out);
  }

  onToolProgress(raw: unknown, out: Out): void {
    const parsed = toolProgressMessageSchema.safeParse(raw);
    if (!parsed.success) {
      this.state.countUnknown('invalid:tool_progress');
      return;
    }
    const call = this.state.toolCall(parsed.data.tool_use_id);
    if (call === null) return;
    const seconds = Math.max(0, Math.floor(parsed.data.elapsed_time_seconds));
    if (seconds === call.elapsedSeconds) return;
    const status = call.status === 'pending' ? 'running' : call.status;
    this.state.put({ ...call, elapsedSeconds: seconds, status }, out);
  }

  // ---- tasks (F.11) ----

  updateTask(
    taskId: string,
    toolUseId: string | undefined,
    patch: (task: TaskInfo) => TaskInfo,
    out: Out,
  ): { matched: boolean; task: TaskInfo } {
    const known = this.tasks.get(taskId);
    const tuid = toolUseId ?? known?.toolUseId ?? null;
    const call = tuid === null ? null : this.state.toolCall(tuid);
    const previous = known?.task ?? (call?.task?.taskId === taskId ? call.task : null);
    let base = previous ?? (call === null ? emptyTask(taskId) : taskFromAgentInput(call, taskId));
    const pendingOutputFile = tuid === null ? undefined : this.pendingOutputFiles.get(tuid);
    if (tuid !== null && pendingOutputFile !== undefined) {
      this.pendingOutputFiles.delete(tuid);
      base = { ...base, outputFile: base.outputFile ?? pendingOutputFile };
    }
    const task = patch(base);
    this.tasks.set(taskId, { toolUseId: tuid, task });
    if (call === null) {
      // The call of an ended conversation: its late notification belongs to no item of this one.
      const stale = tuid !== null && this.state.retiredCalls.has(tuid);
      if (stale) bump(this.state.ignored, 'staleConversation');
      return { matched: stale, task };
    }
    this.state.put({ ...call, task, status: statusWithTask(call, task) }, out);
    return { matched: true, task };
  }

  applyTaskNotificationText(n: TaskNotificationText, uuid: string | undefined, at: string, out: Out): void {
    const matched = this.updateTask(
      n.taskId,
      n.toolUseId ?? undefined,
      (task) => ({
        ...task,
        status: n.status,
        summary: n.summary ?? task.summary,
        usage: n.usage ?? task.usage,
        endedAt: task.endedAt ?? at,
        outputFile: n.outputFile ?? task.outputFile,
      }),
      out,
    );
    if (!matched.matched) {
      this.state.put(
        { ...this.state.uuidBase(uuid, at), kind: 'system', event: 'task_notification', task: matched.task },
        out,
      );
    }
  }
}
