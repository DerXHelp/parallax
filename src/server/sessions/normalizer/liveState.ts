/**
 * Common state of the live adapter (split from live.ts in WP-167): the items of the current
 * conversation, the ids of ended ones, item bases and orders, counters and the output of one call.
 */
import type { ConversationId } from '@shared/common';
import type { SessionDetailPatch, ToolCallItem, TranscriptItem } from '@shared/model';
import type { SessionOp } from '@shared/protocol';
import type { NormalizerContext, NormalizerOutput, StatusSignal } from '../ports';
import { bump, pxItemId, unknownItem, type ItemBase } from './builders';
import type { SdkMessageBase } from './sdk-schemas';

/** What one message (or call of the port) produces. */
export interface Out {
  ops: SessionOp[];
  signals: StatusSignal[];
  detail: SessionDetailPatch;
}

export class LiveState {
  conversationId: ConversationId;
  nextOrder: number;
  /** The items of the current conversation. */
  readonly items = new Map<string, TranscriptItem>();
  /**
   * WP-167: ids of the items of conversations ended by a reset (`/clear`) – only the ids, so the memory
   * of a long process does not grow with its finished conversations. Late updates of them are dropped.
   */
  readonly retiredItems = new Set<string>();
  /** WP-167: toolUseId → parentToolUseId of their tool calls. */
  readonly retiredCalls = new Map<string, string | null>();
  /** toolUseId → item id of the tool_call. */
  readonly toolCalls = new Map<string, string>();
  /** Ids of items that are still streaming (`streaming: true` / `streaming_input`). */
  readonly streaming = new Set<string>();
  /** Wire uuid of an assistant/system frame → item ids (model refusal fallback retractions). */
  readonly frames = new Map<string, string[]>();
  sessionId: string | null = null;
  /** Session ids of conversations ended by a conversation_reset. */
  readonly retiredSessionIds = new Set<string>();
  /** Ops emitted at the start of the next output (reset marker after startConversation). */
  queued: SessionOp[] = [];
  private readonly unknown: Record<string, number> = {};
  readonly ignored: Record<string, number> = {};
  private unknownDirty = false;

  constructor(readonly ctx: NormalizerContext) {
    this.conversationId = ctx.conversationId;
    this.nextOrder = ctx.nextOrder;
  }

  get unknownCounts(): Readonly<Record<string, number>> {
    return { ...this.unknown };
  }

  get ignoredCounts(): Readonly<Record<string, number>> {
    return { ...this.ignored };
  }

  /** The conversation is over: its items stay known by id only. */
  retireItems(): void {
    for (const [id, item] of this.items) {
      this.retiredItems.add(id);
      if (item.kind === 'tool_call') this.retiredCalls.set(item.toolUseId, item.parentToolUseId);
    }
    this.items.clear();
    this.toolCalls.clear();
  }

  /** An item with this id was seen – in this conversation or an ended one. */
  seen(id: string): boolean {
    return this.items.has(id) || this.retiredItems.has(id);
  }

  // ---- Output plumbing ----

  begin(): Out {
    const out: Out = { ops: this.queued, signals: [], detail: {} };
    this.queued = [];
    return out;
  }

  end(out: Out): NormalizerOutput {
    if (this.unknownDirty) {
      out.detail.unknownCounts = { ...this.unknown };
      this.unknownDirty = false;
    }
    if (Object.keys(out.detail).length > 0) out.ops.push({ op: 'detail.patch', patch: out.detail });
    return { ops: out.ops, signals: out.signals };
  }

  countUnknown(key: string): void {
    bump(this.unknown, key);
    this.unknownDirty = true;
  }

  /** Item base; keeps the `order` of an existing item of the current conversation. */
  base(id: string, at: string, parentToolUseId: string | null): ItemBase {
    const order = this.items.get(id)?.order ?? this.nextOrder++;
    return { id, order, at, parentToolUseId };
  }

  /** Base for a Parallax-made item without SDK uuid: `px:<conversationId>:<order>`. */
  pxBase(at: string, parentToolUseId: string | null = null): ItemBase {
    const order = this.nextOrder++;
    return { id: pxItemId(this.conversationId, order), order, at, parentToolUseId };
  }

  /** Base keyed by the SDK uuid, else a px id. */
  uuidBase(uuid: string | undefined, at: string, parentToolUseId: string | null = null): ItemBase {
    return uuid === undefined || uuid === ''
      ? this.pxBase(at, parentToolUseId)
      : this.base(uuid, at, parentToolUseId);
  }

  /** Store an item and emit `item.upsert` – unless it belongs to an older conversation (R0-05f). */
  put(item: TranscriptItem, out: Out): void {
    if (this.retiredItems.has(item.id)) {
      if (item.kind === 'tool_call') this.retiredCalls.set(item.toolUseId, item.parentToolUseId);
      bump(this.ignored, 'staleConversation');
      return;
    }
    this.items.set(item.id, item);
    if (item.kind === 'tool_call') this.toolCalls.set(item.toolUseId, item.id);
    out.ops.push({ op: 'item.upsert', item });
  }

  /** An update of an item of an ended conversation (retry series, hook, held message): dropped, counted. */
  staleUpdate(id: string | null | undefined): boolean {
    if (id === null || id === undefined || !this.retiredItems.has(id)) return false;
    bump(this.ignored, 'staleConversation');
    return true;
  }

  toolCall(toolUseId: string): ToolCallItem | null {
    const id = this.toolCalls.get(toolUseId);
    const item = id === undefined ? undefined : this.items.get(id);
    return item?.kind === 'tool_call' ? item : null;
  }

  /**
   * `session_id` signal for every new session id (F.7: after /clear the id comes with the next
   * frames/init, not from new_conversation_id). Ids retired by a reset never come back: a late
   * frame of the old conversation must not switch the new conversation back.
   */
  trackSessionId(sessionId: string | undefined, out: Out): void {
    if (sessionId === undefined || sessionId === '' || sessionId.length > 100 || sessionId === this.sessionId)
      return;
    if (this.retiredSessionIds.has(sessionId)) return;
    this.sessionId = sessionId;
    out.signals.push({ type: 'session_id', sessionId });
  }

  /** model_refusal_fallback / supersedes: evict the items of these wire uuids (idempotent). */
  retract(uuids: string[], out: Out): void {
    for (const uuid of uuids) {
      const ids = this.frames.get(uuid) ?? [uuid];
      this.frames.delete(uuid);
      for (const id of ids) {
        this.retiredItems.delete(id);
        const item = this.items.get(id);
        if (item === undefined) continue;
        this.items.delete(id);
        this.streaming.delete(id);
        if (item.kind === 'tool_call') this.toolCalls.delete(item.toolUseId);
        out.ops.push({ op: 'item.remove', itemId: id });
      }
    }
  }

  unknownMessage(raw: unknown, msg: SdkMessageBase, receivedAt: Date, out: Out): void {
    const subtype = msg.subtype ?? null;
    this.countUnknown(subtype === null ? msg.type : `${msg.type}/${subtype}`);
    const item = unknownItem(this.uuidBase(msg.uuid, receivedAt.toISOString()), msg.type, subtype, raw);
    if (msg.uuid !== undefined) this.frames.set(msg.uuid, [item.id]);
    this.put(item, out);
  }
}
