/** `stream_event` deltas of the live adapter (split from live.ts in WP-167): items while Claude writes them. */
import { LIMITS } from '@shared/common';
import type { ToolCallItem } from '@shared/model';
import { blockItemId, bump, isStreamableBlock, streamingBlockItem, toJson } from './builders';
import { capText, fitToolCall } from './limits';
import type { PromptTracker } from './livePrompts';
import type { RetrySeries } from './liveRetry';
import type { LiveState, Out } from './liveState';
import type { ToolTracker } from './liveTools';
import { usageInput, type UsageSignals } from './liveUsage';
import {
  contentBlockDeltaEventSchema,
  contentBlockStartEventSchema,
  messageDeltaEventSchema,
  messageStartEventSchema,
  streamEventMessageSchema,
} from './sdk-schemas';

interface StreamInfo {
  messageId: string;
  model: string | null;
  parent: string | null;
  /** Input side of message_start's usage (`usageInput`); a later message_delta without one keeps it. */
  inputTokens: number | null;
}

export class StreamAdapter {
  /** api_message_id / message.id → stream state from message_start. */
  private readonly streams = new Map<string, StreamInfo>();
  private lastStreamMessageId: string | null = null;

  constructor(
    private readonly state: LiveState,
    private readonly usage: UsageSignals,
    private readonly retry: RetrySeries,
    private readonly prompts: PromptTracker,
    private readonly tools: ToolTracker,
  ) {}

  onStreamEvent(raw: unknown, receivedAt: Date, out: Out): void {
    const parsed = streamEventMessageSchema.safeParse(raw);
    if (!parsed.success) {
      this.state.countUnknown('invalid:stream_event');
      return;
    }
    const se = parsed.data;
    const event = se.event;
    const parent = se.parent_tool_use_id ?? null;
    switch (event.type) {
      case 'message_start': {
        const start = messageStartEventSchema.safeParse(event);
        if (!start.success) {
          this.state.countUnknown('invalid:stream_event/message_start');
          return;
        }
        const message = start.data.message;
        const info: StreamInfo = {
          messageId: message.id,
          model: message.model ?? null,
          parent,
          inputTokens: usageInput(message.usage),
        };
        this.streams.set(se.api_message_id ?? message.id, info);
        this.lastStreamMessageId = message.id;
        this.retry.end(out);
        if (parent === null) {
          this.usage.emitModel(info.model, out);
          this.usage.emitEstimate(info.inputTokens, message.usage, info.model, out);
        }
        this.prompts.fallbackPrompts(se.user_message_uuids, out);
        return;
      }
      case 'content_block_start': {
        const start = contentBlockStartEventSchema.safeParse(event);
        const messageId = se.api_message_id ?? this.lastStreamMessageId;
        if (!start.success || messageId === null) {
          this.state.countUnknown('invalid:stream_event/content_block_start');
          return;
        }
        const id = blockItemId(messageId, start.data.index);
        if (this.state.seen(id)) return;
        const block = start.data.content_block;
        if (!isStreamableBlock(block)) {
          // Not streamed as an item: the final assistant message creates it.
          bump(this.state.ignored, `stream/content_block:${block.type}`);
          return;
        }
        const stream = this.streams.get(messageId);
        const item = streamingBlockItem(
          this.state.base(id, receivedAt.toISOString(), parent ?? stream?.parent ?? null),
          block,
          {
            messageId,
            blockIndex: start.data.index,
            model: stream?.model ?? null,
            aborted: false,
            localCommand: null,
          },
        );
        if (item === null) return;
        if (item.kind === 'tool_call') {
          const decision = this.tools.pendingDecisions.get(item.toolUseId);
          if (decision !== undefined) this.tools.pendingDecisions.delete(item.toolUseId);
          this.state.streaming.add(id);
          this.state.put(decision === undefined ? item : { ...item, decision }, out);
          return;
        }
        this.state.streaming.add(id);
        this.state.put(item, out);
        return;
      }
      case 'content_block_delta': {
        const delta = contentBlockDeltaEventSchema.safeParse(event);
        const messageId = se.api_message_id ?? this.lastStreamMessageId;
        if (!delta.success || messageId === null) {
          this.state.countUnknown('invalid:stream_event/content_block_delta');
          return;
        }
        this.onDelta(blockItemId(messageId, delta.data.index), delta.data.delta, out);
        return;
      }
      case 'message_delta': {
        const md = messageDeltaEventSchema.safeParse(event);
        if (md.success && parent === null) {
          const stream = this.streams.get(se.api_message_id ?? this.lastStreamMessageId ?? '');
          // Full usage (Anthropic) carries the cumulative input; a delta with output tokens only
          // (gateways) keeps the input of its message_start.
          const input = usageInput(md.data.usage) ?? stream?.inputTokens ?? null;
          this.usage.emitEstimate(input, md.data.usage, stream?.model ?? null, out);
        }
        return;
      }
      case 'message_stop':
        this.streams.delete(se.api_message_id ?? this.lastStreamMessageId ?? '');
        return;
      case 'content_block_stop':
      case 'ping':
        return;
      default:
        bump(this.state.ignored, `stream/${event.type}`);
    }
  }

  private onDelta(
    id: string,
    delta: {
      type: string;
      text?: string | undefined;
      thinking?: string | undefined;
      partial_json?: string | undefined;
    },
    out: Out,
  ): void {
    const item = this.state.items.get(id);
    if (item === undefined || !this.state.streaming.has(id)) return;
    switch (delta.type) {
      case 'text_delta': {
        const append = delta.text ?? '';
        if (append === '' || item.kind !== 'assistant_text') return;
        this.state.items.set(id, { ...item, text: item.text + append });
        out.ops.push({ op: 'item.delta', itemId: id, field: 'text', append });
        return;
      }
      case 'thinking_delta': {
        if (item.kind !== 'thinking') return;
        const append = this.clip(item.text.text.length, delta.thinking ?? '');
        if (append === '') return;
        this.state.items.set(id, { ...item, text: { ...item.text, text: item.text.text + append } });
        out.ops.push({ op: 'item.delta', itemId: id, field: 'thinking', append });
        return;
      }
      case 'input_json_delta': {
        if (item.kind !== 'tool_call' || item.status !== 'streaming_input') return;
        const partial = item.inputPartial ?? '';
        const append = this.clip(partial.length, delta.partial_json ?? '');
        if (append === '') return;
        this.state.items.set(id, { ...item, inputPartial: partial + append });
        out.ops.push({ op: 'item.delta', itemId: id, field: 'inputPartial', append });
        return;
      }
      case 'signature_delta':
        return;
      default:
        bump(this.state.ignored, `stream/delta:${delta.type}`);
    }
  }

  /** Streamed thinking/partial input stays within LIMITS.itemTextChars (the final item is capped). */
  private clip(current: number, append: string): string {
    const room = LIMITS.itemTextChars - current;
    return room <= 0 ? '' : append.length <= room ? append : append.slice(0, room);
  }

  /** Close every streaming item of the current conversation (turn end, process exit). */
  closeStreaming(out: Out): void {
    for (const id of [...this.state.streaming]) {
      this.state.streaming.delete(id);
      const item = this.state.items.get(id);
      if (item === undefined) continue;
      if (item.kind === 'assistant_text') this.state.put({ ...item, streaming: false, aborted: true }, out);
      else if (item.kind === 'thinking')
        this.state.put({ ...item, streaming: false, text: capText(item.text.text, this.state.ctx) }, out);
      else if (item.kind === 'tool_call' && item.status === 'streaming_input') {
        this.state.put(
          fitToolCall({ ...item, status: 'interrupted', ...this.partialInput(item) }, this.state.ctx),
          out,
        );
      }
    }
  }

  /** Aborted tool input: parsed partial JSON if complete, else the raw partial stays. */
  private partialInput(item: ToolCallItem): Pick<ToolCallItem, 'input' | 'inputPartial'> {
    const partial = item.inputPartial;
    if (partial === null || partial === '') return { input: item.input, inputPartial: null };
    try {
      const parsed: unknown = JSON.parse(partial);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return { input: toJson(parsed), inputPartial: null };
      }
    } catch {
      // incomplete JSON: keep the raw partial for the renderer
    }
    return { input: item.input, inputPartial: partial };
  }
}
