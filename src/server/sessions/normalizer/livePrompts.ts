/**
 * Prompts in the live adapter (split from live.ts in WP-167): those Parallax sent (shown once the CLI took them),
 * those typed in the Claude app, and the prompt suggestion.
 */
import type { PendingPrompt } from '../ports';
import { classifyUserText, isoTime, userContent, userMessageItem } from './builders';
import { capText } from './limits';
import type { LiveState, Out } from './liveState';
import {
  commandLifecycleMessageSchema,
  promptSuggestionMessageSchema,
  type SdkUserMessage,
} from './sdk-schemas';

/** WP-64: own prompt uuids kept for the replay filter (far more than a session sends per process). */
const OWN_PROMPTS_LIMIT = 5_000;

export class PromptTracker {
  readonly pendingPrompts = new Map<string, PendingPrompt>();
  /**
   * WP-64: uuids of every prompt Parallax sent through this normalizer (never cleared, bounded). With
   * --replay-user-messages each of them comes back as an `isReplay` echo – also with origin human
   * (toSdkUserMessage) – so the uuid, not the origin, tells an own echo from a Claude-app prompt.
   */
  private readonly ownPrompts = new Set<string>();
  lifecycleSupported: boolean | null = null;
  private promptSuggestion: string | null = null;

  constructor(private readonly state: LiveState) {}

  register(prompt: PendingPrompt): void {
    this.pendingPrompts.set(prompt.messageUuid, prompt);
    this.ownPrompts.add(prompt.messageUuid);
    if (this.ownPrompts.size > OWN_PROMPTS_LIMIT) {
      const oldest = this.ownPrompts.values().next();
      if (oldest.done !== true) this.ownPrompts.delete(oldest.value);
    }
  }

  createPrompt(uuid: string, out: Out): void {
    const prompt = this.pendingPrompts.get(uuid);
    if (prompt === undefined) return;
    this.pendingPrompts.delete(uuid);
    if (this.state.seen(uuid)) return;
    this.state.put(
      userMessageItem(
        this.state.base(uuid, prompt.at.toISOString(), null),
        capText(prompt.text, this.state.ctx),
        {
          attachments: prompt.attachments,
          origin: 'human',
          priority: prompt.priority,
        },
      ),
      out,
    );
  }

  /** R0-29: without `msg_lifecycle_v1` the prompt item appears with its first `user_message_uuids`. */
  fallbackPrompts(uuids: string[] | undefined, out: Out): void {
    if (this.lifecycleSupported !== false || uuids === undefined) return;
    for (const uuid of uuids) this.createPrompt(uuid, out);
  }

  /**
   * WP-64: a replayed prompt with origin human whose uuid Parallax never sent was typed in the Claude
   * app (Remote Control, spike 12.11.2026: replay after `command_lifecycle started`, foreign uuid). It
   * becomes a user_message with source 'remote'; every other replay (own echoes, tool results,
   * subagent prompts) stays ignored. Returns whether the replay was taken.
   */
  remotePrompt(u: SdkUserMessage, receivedAt: Date, out: Out): boolean {
    const uuid = u.uuid;
    if (u.origin?.kind !== 'human' || uuid === undefined || (u.parent_tool_use_id ?? null) !== null)
      return false;
    if (this.ownPrompts.has(uuid) || this.pendingPrompts.has(uuid) || this.state.seen(uuid)) return false;
    const content = userContent(u.message.content, this.state.ctx);
    if (content.toolResults.length > 0 || (content.text.trim() === '' && content.images.length === 0))
      return false;
    const kind = classifyUserText(content.text, { originKind: 'human', parentToolUseId: null });
    if (kind.kind !== 'prompt') return false;
    this.state.put(
      userMessageItem(
        this.state.uuidBase(uuid, isoTime(u.timestamp, receivedAt)),
        capText(kind.text, this.state.ctx),
        {
          attachments: content.images,
          origin: 'human',
          priority: null,
          source: 'remote',
        },
      ),
      out,
    );
    return true;
  }

  // ---- command_lifecycle (untyped, F.9) ----

  onLifecycle(raw: unknown, out: Out): void {
    const parsed = commandLifecycleMessageSchema.safeParse(raw);
    if (!parsed.success) {
      this.state.countUnknown('invalid:command_lifecycle');
      return;
    }
    const { command_uuid: uuid, state } = parsed.data;
    if (state !== 'queued' && state !== 'started' && state !== 'completed' && state !== 'cancelled') {
      this.state.countUnknown(`command_lifecycle/${state.slice(0, 50)}`);
      return;
    }
    if (state === 'started') {
      this.createPrompt(uuid, out);
      if (this.promptSuggestion !== null) {
        this.promptSuggestion = null;
        out.detail.promptSuggestion = null;
      }
    }
    if (state === 'cancelled' || state === 'completed') this.pendingPrompts.delete(uuid);
    out.signals.push({ type: 'prompt_lifecycle', messageUuid: uuid, state });
  }

  onSuggestion(message: unknown, out: Out): void {
    const parsed = promptSuggestionMessageSchema.safeParse(message);
    if (!parsed.success) this.state.countUnknown('invalid:prompt_suggestion');
    else if (parsed.data.suggestion !== this.promptSuggestion) {
      this.promptSuggestion = parsed.data.suggestion;
      out.detail.promptSuggestion = parsed.data.suggestion;
    }
  }
}
