/** Turns of the live adapter (split from live.ts in WP-167): the `result` message and which turn is the latest. */
import { errorCodeForStartupFailure, makeError, type ErrorPayload } from '@shared/errors';
import type { TurnResultItem } from '@shared/model';
import { errorItem, nonNegativeInt, resultErrors, termsUrlOf } from './builders';
import { contextWindowsOf } from './context';
import type { PromptTracker } from './livePrompts';
import type { RetrySeries } from './liveRetry';
import type { LiveState, Out } from './liveState';
import type { StreamAdapter } from './liveStream';
import type { UsageSignals } from './liveUsage';
import { resultMessageSchema, type SdkResultMessage } from './sdk-schemas';

function turnOutcome(r: SdkResultMessage): TurnResultItem['outcome'] {
  if (r.terminal_reason?.startsWith('aborted_') === true) return 'interrupted';
  return r.subtype === 'success' && r.is_error !== true ? 'success' : 'error';
}

export class TurnTracker {
  lastCostTotal: number | null = null;
  turnAssistantError: ErrorPayload | null = null;
  /**
   * WP-65: uuids of the main-thread assistant messages of the running turn and of the last finished
   * one – a `post_turn_summary` counts only for the latest turn (`summarizes_uuid`).
   */
  turnUuids = new Set<string>();
  private lastTurnUuids = new Set<string>();

  constructor(
    private readonly state: LiveState,
    private readonly usage: UsageSignals,
    private readonly retry: RetrySeries,
    private readonly prompts: PromptTracker,
    private readonly stream: StreamAdapter,
  ) {}

  startConversation(): void {
    this.lastCostTotal = null;
    this.turnUuids = new Set();
    this.lastTurnUuids = new Set();
  }

  /**
   * WP-65: the summarized assistant message belongs to the running turn, or to the last finished one
   * while the next turn has no assistant message yet. Anything else (an older turn, unknown) is late.
   */
  isLatestTurn(uuid: string | null): boolean {
    if (uuid === null) return false;
    if (this.turnUuids.has(uuid)) return true;
    return this.turnUuids.size === 0 && this.lastTurnUuids.has(uuid);
  }

  onResult(raw: unknown, receivedAt: Date, out: Out): void {
    const parsed = resultMessageSchema.safeParse(raw);
    if (!parsed.success) {
      this.state.countUnknown('invalid:result');
      return;
    }
    const r = parsed.data;
    const at = receivedAt.toISOString();
    this.usage.lastResult = raw;
    this.stream.closeStreaming(out);
    this.retry.end(out);

    const listed =
      r.user_message_uuids ?? (r.user_message_uuid === undefined ? undefined : [r.user_message_uuid]);
    if (this.prompts.lifecycleSupported !== true) {
      // R0-29: at the latest with the turn_result (no list at all: every pending prompt).
      for (const uuid of listed ?? [...this.prompts.pendingPrompts.keys()])
        this.prompts.createPrompt(uuid, out);
    }

    const numTurns = nonNegativeInt(r.num_turns);
    const outcome = turnOutcome(r);
    const startupFailure = r.startup_failure_reason !== undefined;
    const startupReason = r.startup_failure_reason ?? '';
    // WP-156: where the account accepts the Consumer Terms (the link from the CLI's message).
    const termsUrl = startupReason === 'consumer_terms_accept_on_web' ? termsUrlOf(r.errors) : null;
    const error: ErrorPayload | null =
      outcome !== 'error'
        ? null
        : startupFailure
          ? makeError(errorCodeForStartupFailure(startupReason), {
              reason: startupReason.slice(0, 200),
              ...(termsUrl === null ? {} : { url: termsUrl }),
            })
          : (this.turnAssistantError ??
            (r.api_error_status !== undefined && r.api_error_status !== null
              ? makeError('API_ERROR', { status: r.api_error_status })
              : makeError('TURN_FAILED', { subtype: r.subtype.slice(0, 100) })));

    const total = r.total_cost_usd !== undefined && r.total_cost_usd >= 0 ? r.total_cost_usd : null;
    // Difference to the previous result of this query segment (none yet → unknown: a resumed
    // session's first total already contains the earlier turns, F.14). Rounded against float noise.
    const costTurn =
      total !== null && this.lastCostTotal !== null
        ? Math.max(0, Math.round((total - this.lastCostTotal) * 1e9) / 1e9)
        : null;
    if (total !== null) this.lastCostTotal = total;

    const usage = r.usage;
    const item: TurnResultItem = {
      ...this.state.uuidBase(r.uuid, at),
      kind: 'turn_result',
      outcome,
      subtype: r.subtype,
      terminalReason: r.terminal_reason ?? null,
      stopReason: r.stop_reason ?? null,
      durationMs: Math.max(0, r.duration_ms ?? 0),
      durationApiMs: r.duration_api_ms !== undefined && r.duration_api_ms >= 0 ? r.duration_api_ms : null,
      numTurns,
      usage: {
        input: usage?.input_tokens ?? 0,
        output: usage?.output_tokens ?? 0,
        cacheRead: usage?.cache_read_input_tokens ?? 0,
        cacheCreation: usage?.cache_creation_input_tokens ?? 0,
      },
      costUsdTotal: total,
      costUsdTurn: costTurn,
      permissionDenials: r.permission_denials?.length ?? 0,
      errors: resultErrors(r.errors),
      userMessageUuids: listed ?? [],
      synthetic: numTurns === 0,
    };
    this.state.put(item, out);
    // A result error without an assistant error of this turn gets its own error item.
    if (error !== null && (startupFailure || this.turnAssistantError === null)) {
      this.state.put(errorItem(this.state.pxBase(at), error), out);
    }
    // WP-65: this turn is the latest finished one (its post_turn_summary may still follow).
    if (this.turnUuids.size > 0) {
      this.lastTurnUuids = this.turnUuids;
      this.turnUuids = new Set();
    }
    const excerpt = (r.result ?? '').trim();
    out.signals.push({
      type: 'turn_result',
      outcome,
      durationMs: item.durationMs,
      costUsdTotal: total,
      error,
      resultExcerpt: excerpt === '' ? null : excerpt.slice(0, 500),
      userMessageUuids: item.userMessageUuids,
      synthetic: item.synthetic,
      startupFailure,
      contextWindows: contextWindowsOf(raw),
    });
    this.turnAssistantError = null;
  }
}
