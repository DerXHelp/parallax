/**
 * Live adapter (A.3): raw SDK messages incl. `stream_event` deltas → `{ops, signals}`
 * (port `LiveNormalizer`, src/server/sessions/ports.ts). Rules: docs/architecture.md §6 table and
 * "Normalizer-Regeln aus R0"; details and decisions: docs/wp/WP-12.md. Pure apart from
 * `ctx.storeBlob`; one instance per CLI process.
 *
 * WP-167: this file dispatches the messages and handles assistant and user messages, resets and rate
 * limits; the other parts live next to it (`liveState.ts` … `liveTurns.ts`) and in `system/`.
 */
import type { ConversationId } from '@shared/common';
import { errorCodeForRateLimitError, makeError } from '@shared/errors';
import type { SystemItem, ToolDecisionRef } from '@shared/model';
import type { LiveNormalizer, NormalizerContext, NormalizerOutput, PendingPrompt } from '../ports';
import {
  assistantErrorPayload,
  blockItemId,
  bump,
  classifyUserText,
  errorItem,
  finalBlockItem,
  foreignOriginKind,
  isoTime,
  pxItemId,
  toRateLimitInfo,
  unknownItem,
  userContent,
  userMessageItem,
} from './builders';
import { capText } from './limits';
import { PromptTracker } from './livePrompts';
import { RetrySeries } from './liveRetry';
import { LiveState, type Out } from './liveState';
import { StreamAdapter } from './liveStream';
import { ToolTracker } from './liveTools';
import { TurnTracker } from './liveTurns';
import { UsageSignals } from './liveUsage';
import {
  assistantMessageSchema,
  conversationResetMessageSchema,
  rateLimitEventSchema,
  sdkMessageBaseSchema,
  toolResultBlockSchema,
  userMessageSchema,
  type SdkMessageBase,
} from './sdk-schemas';
import { onSystem, SystemState, type LiveParts } from './system';

/** Known types without an item or signal (WP-02 §5.6): only counted in ignoredCounts. */
const IGNORED_TYPES: ReadonlySet<string> = new Set(['tool_use_summary', 'auth_status', 'active_goal']);

class LiveNormalizerImpl implements LiveNormalizer, LiveParts {
  readonly state: LiveState;
  readonly usage = new UsageSignals();
  readonly prompts: PromptTracker;
  readonly tools: ToolTracker;
  readonly retry: RetrySeries;
  readonly stream: StreamAdapter;
  readonly turns: TurnTracker;
  readonly system = new SystemState();
  /** The memory test (`live.test.ts`) reads what is kept: the current items and the waiting results. */
  readonly items: LiveState['items'];
  readonly pendingResults: ToolTracker['pendingResults'];
  /** message.id → number of content blocks seen in final assistant messages (blockIndex). */
  private readonly blockOrdinals = new Map<string, number>();
  private pendingReset: { id: string | null; trigger: string | null; at: string } | null = null;

  constructor(ctx: NormalizerContext) {
    this.state = new LiveState(ctx);
    this.prompts = new PromptTracker(this.state);
    this.tools = new ToolTracker(this.state);
    this.retry = new RetrySeries(this.state);
    this.stream = new StreamAdapter(this.state, this.usage, this.retry, this.prompts, this.tools);
    this.turns = new TurnTracker(this.state, this.usage, this.retry, this.prompts, this.stream);
    this.items = this.state.items;
    this.pendingResults = this.tools.pendingResults;
  }

  get unknownCounts(): Readonly<Record<string, number>> {
    return this.state.unknownCounts;
  }

  get ignoredCounts(): Readonly<Record<string, number>> {
    return this.state.ignoredCounts;
  }

  // ---- Port methods ----

  push(message: unknown, receivedAt: Date): NormalizerOutput {
    const out = this.state.begin();
    const base = sdkMessageBaseSchema.safeParse(message);
    if (!base.success) {
      this.state.countUnknown('invalid');
      return this.state.end(out);
    }
    const msg = base.data;
    this.state.trackSessionId(msg.session_id, out);
    switch (msg.type) {
      case 'stream_event':
        this.stream.onStreamEvent(message, receivedAt, out);
        break;
      case 'assistant':
        this.onAssistant(message, receivedAt, out);
        break;
      case 'user':
        this.onUser(message, receivedAt, out);
        break;
      case 'result':
        this.turns.onResult(message, receivedAt, out);
        break;
      case 'system':
        onSystem(message, msg, receivedAt, this, out);
        break;
      case 'command_lifecycle':
        this.prompts.onLifecycle(message, out);
        break;
      case 'conversation_reset':
        this.onReset(message, receivedAt, out);
        break;
      case 'rate_limit_event':
        this.onRateLimit(message, msg, receivedAt, out);
        break;
      case 'prompt_suggestion':
        this.prompts.onSuggestion(message, out);
        break;
      case 'tool_progress':
        this.tools.onToolProgress(message, out);
        break;
      case 'keep_alive':
        break;
      default:
        if (IGNORED_TYPES.has(msg.type)) bump(this.state.ignored, msg.type);
        else this.state.unknownMessage(message, msg, receivedAt, out);
    }
    return this.state.end(out);
  }

  registerPrompt(prompt: PendingPrompt): void {
    this.prompts.register(prompt);
  }

  attachDecision(toolUseId: string, ref: ToolDecisionRef): NormalizerOutput {
    const out = this.state.begin();
    this.tools.attachDecision(toolUseId, ref, out);
    return this.state.end(out);
  }

  finalizeOpen(reason: 'turn_end' | 'process_exit'): NormalizerOutput {
    const out = this.state.begin();
    this.stream.closeStreaming(out);
    if (reason === 'process_exit') {
      for (const item of [...this.state.items.values()]) {
        if (item.kind !== 'tool_call') continue;
        if (['pending', 'awaiting_decision', 'running', 'background'].includes(item.status)) {
          this.state.put({ ...item, status: 'interrupted' }, out);
        }
      }
      this.retry.end(out);
      if (this.system.compacting) {
        this.system.compacting = false;
        out.signals.push({ type: 'compacting', active: false });
      }
      // WP-71: the CLI's background tasks end with its process – no stale list (header, task panel,
      // `SessionSummary.runningTasks` after the next start). No signal: `process_exit` zeroes the
      // count anyway, an extra step before it could look like "done" to the notifier.
      if (this.system.backgroundListed) {
        this.system.backgroundListed = false;
        out.detail.backgroundTasks = [];
      }
    }
    return this.state.end(out);
  }

  startConversation(conversationId: ConversationId, nextOrder: number): void {
    this.state.retireItems();
    this.state.conversationId = conversationId;
    this.state.nextOrder = nextOrder;
    this.turns.startConversation();
    this.state.streaming.clear();
    const reset = this.pendingReset;
    this.pendingReset = null;
    if (reset !== null) {
      const order = this.state.nextOrder++;
      const item: SystemItem = {
        id: reset.id ?? pxItemId(conversationId, order),
        order,
        at: reset.at,
        parentToolUseId: null,
        kind: 'system',
        event: 'conversation_reset',
        trigger: reset.trigger,
      };
      this.state.retiredItems.delete(item.id);
      this.state.items.set(item.id, item);
      this.state.queued.push({ op: 'item.upsert', item });
    }
  }

  claimOrder(): number {
    return this.state.nextOrder++;
  }

  // ---- assistant ----

  private onAssistant(raw: unknown, receivedAt: Date, out: Out): void {
    const parsed = assistantMessageSchema.safeParse(raw);
    if (!parsed.success) {
      this.state.countUnknown('invalid:assistant');
      return;
    }
    const a = parsed.data;
    const parent = a.parent_tool_use_id ?? null;
    const messageId = a.message.id ?? a.uuid ?? pxItemId(this.state.conversationId, this.state.nextOrder);
    const model = a.message.model ?? null;
    const at = isoTime(a.timestamp, receivedAt);
    if (parent === null) {
      this.retry.end(out);
      this.usage.emitModel(model, out);
      if (a.uuid !== undefined && a.uuid !== '') this.turns.turnUuids.add(a.uuid);
    }
    if (a.supersedes !== undefined) this.state.retract(a.supersedes, out);

    let ordinal = this.blockOrdinals.get(messageId) ?? 0;
    const ids: string[] = [];
    for (const block of a.message.content) {
      const blockIndex = ordinal++;
      const id = blockItemId(messageId, blockIndex);
      const existing = this.state.items.get(id);
      this.state.streaming.delete(id);
      const final = finalBlockItem(
        this.state.base(id, at, parent),
        block,
        {
          messageId,
          blockIndex,
          model,
          aborted: a.aborted === true,
          localCommand:
            a.local_command_run === undefined
              ? null
              : { command: a.local_command_run.command, args: a.local_command_run.args ?? '' },
        },
        this.state.ctx,
        existing,
      );
      if (final.kind === 'unknown') {
        this.state.countUnknown(`assistant/block:${final.blockType}`);
        this.state.put(
          unknownItem(this.state.base(id, at, parent), 'assistant', final.blockType, block),
          out,
        );
      } else if (final.item.kind === 'tool_call') {
        this.tools.putToolCall(final.item, out);
      } else {
        this.state.put(final.item, out);
      }
      ids.push(id);
    }
    this.blockOrdinals.set(messageId, ordinal);
    if (a.uuid !== undefined) this.state.frames.set(a.uuid, ids);

    if (a.error !== undefined) {
      const error = assistantErrorPayload(a.error);
      const item = errorItem(this.state.uuidBase(a.uuid, at, parent), error);
      this.state.put(item, out);
      if (parent === null) {
        this.turns.turnAssistantError = error;
        out.signals.push({ type: 'assistant_error', error });
      }
    }
    this.prompts.fallbackPrompts(a.user_message_uuids, out);
  }

  // ---- user ----

  private onUser(raw: unknown, receivedAt: Date, out: Out): void {
    const parsed = userMessageSchema.safeParse(raw);
    if (!parsed.success) {
      this.state.countUnknown('invalid:user');
      return;
    }
    const u = parsed.data;
    if (u.isReplay === true) {
      if (!this.prompts.remotePrompt(u, receivedAt, out)) bump(this.state.ignored, 'user/replay');
      return;
    }
    const at = isoTime(u.timestamp, receivedAt);
    const parent = u.parent_tool_use_id ?? null;
    const content = userContent(u.message.content, this.state.ctx);
    for (const block of content.toolResults) {
      const tr = toolResultBlockSchema.safeParse(block);
      if (!tr.success) {
        this.state.countUnknown('invalid:user/tool_result');
        continue;
      }
      const meta = u.tool_result_meta?.find((m) => m.id === tr.data.tool_use_id);
      const structured = content.toolResults.length === 1 ? u.tool_use_result : undefined;
      this.tools.applyToolResult({ block: tr.data, structured, meta, at }, out);
    }
    if (content.text.trim() === '' && content.images.length === 0) return;

    // ADR-152: a task notification needs the CLI's origin and the main agent.
    const kind = classifyUserText(content.text, {
      originKind: u.origin?.kind ?? null,
      parentToolUseId: parent,
    });
    switch (kind.kind) {
      case 'interrupted':
        this.state.put(
          {
            ...this.state.uuidBase(u.uuid, at, parent),
            kind: 'system',
            event: 'interrupted',
            forToolUse: kind.forToolUse,
          },
          out,
        );
        return;
      case 'task_notification':
        this.tools.applyTaskNotificationText(kind.task, u.uuid, at, out);
        return;
      case 'local_output':
        this.state.put(
          {
            ...this.state.uuidBase(u.uuid, at, parent),
            kind: 'system',
            event: 'local_command_output',
            text: capText(kind.text, this.state.ctx),
          },
          out,
        );
        return;
      case 'caveat':
        bump(this.state.ignored, 'user/local_command_caveat');
        return;
      case 'prompt': {
        if (parent !== null) {
          bump(this.state.ignored, 'user/subagent_prompt');
          return;
        }
        const uuid = u.uuid;
        if (uuid !== undefined && this.prompts.pendingPrompts.has(uuid)) {
          this.prompts.createPrompt(uuid, out);
          return;
        }
        if (uuid !== undefined && this.state.seen(uuid)) return;
        this.state.put(
          userMessageItem(this.state.uuidBase(uuid, at), capText(kind.text, this.state.ctx), {
            attachments: content.images,
            origin: u.origin?.kind === 'human' ? 'human' : 'other',
            originKind: foreignOriginKind(u.origin?.kind),
            priority: null,
          }),
          out,
        );
      }
    }
  }

  // ---- conversation_reset, rate limits ----

  private onReset(raw: unknown, receivedAt: Date, out: Out): void {
    const parsed = conversationResetMessageSchema.safeParse(raw);
    if (!parsed.success) {
      this.state.countUnknown('invalid:conversation_reset');
      return;
    }
    const r = parsed.data;
    const trigger = r.trigger ?? null;
    this.pendingReset = { id: r.uuid ?? null, trigger, at: isoTime(r.timestamp, receivedAt) };
    this.turns.lastCostTotal = null;
    if (this.state.sessionId !== null) this.state.retiredSessionIds.add(this.state.sessionId);
    out.signals.push({
      type: 'conversation_reset',
      trigger,
      correlationId: r.new_conversation_id ?? r.uuid ?? '',
    });
  }

  private onRateLimit(raw: unknown, msg: SdkMessageBase, receivedAt: Date, out: Out): void {
    const parsed = rateLimitEventSchema.safeParse(raw);
    const info = parsed.success ? toRateLimitInfo(parsed.data.rate_limit_info, receivedAt) : null;
    if (!parsed.success || info === null) {
      this.state.countUnknown('invalid:rate_limit_event');
      return;
    }
    out.detail.rateLimit = info;
    out.signals.push({ type: 'rate_limit', info });
    // WP-63: `allowed`/`allowed_warning` only feed the limit bar (signal above) – no transcript item
    // for any window; only `rejected` ("limit reached", the session stops) stays a notice.
    if (info.status !== 'rejected') return;
    this.state.put(
      { ...this.state.uuidBase(msg.uuid, info.at), kind: 'system', event: 'rate_limit', info },
      out,
    );
    // C.5: only `rejected` is an error (credits_required → CLAUDE_BILLING, a setup error).
    const code = errorCodeForRateLimitError(parsed.data.rate_limit_info.errorCode ?? '');
    out.signals.push({
      type: 'assistant_error',
      error: makeError(code, { rateLimitType: info.rateLimitType }),
    });
  }
}

/** Live adapter factory (port `CreateLiveNormalizer`). */
export function createLiveNormalizer(ctx: NormalizerContext): LiveNormalizer {
  return new LiveNormalizerImpl(ctx);
}
