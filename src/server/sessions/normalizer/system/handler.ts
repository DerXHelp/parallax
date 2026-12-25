/** What a handler of a `system/*` message gets (split from live.ts in WP-167). */
import type { z } from 'zod';
import type { PromptTracker } from '../livePrompts';
import type { RetrySeries } from '../liveRetry';
import type { LiveState, Out } from '../liveState';
import type { ToolTracker } from '../liveTools';
import type { TurnTracker } from '../liveTurns';

/** What only `system/*` messages set. */
export class SystemState {
  compacting = false;
  /** WP-71: the last `background_tasks_changed` listed tasks (cleared when the process ends). */
  backgroundListed = false;
  lastInitJson: string | null = null;
  notApprovedKey = '';
  /** hook_id → item id (one hook item, upserted). */
  readonly hooks = new Map<string, string>();
  /** WP-95: peer `message_uuid` → item id (one peer_message_hold item per message, upserted). */
  readonly peerHolds = new Map<string, string>();
}

/** The parts of the live adapter a handler works on. */
export interface LiveParts {
  readonly state: LiveState;
  readonly prompts: PromptTracker;
  readonly tools: ToolTracker;
  readonly retry: RetrySeries;
  readonly turns: TurnTracker;
  readonly system: SystemState;
}

export interface SystemMessage {
  readonly raw: unknown;
  readonly subtype: string;
  readonly uuid: string | undefined;
  /** Receive time (ISO). */
  readonly at: string;
  readonly out: Out;
}

export type SystemHandler = (message: SystemMessage, live: LiveParts) => void;

/** A handler behind its schema: an invalid message is only counted (`invalid:system/<subtype>`). */
export function handler<T>(
  schema: z.ZodType<T>,
  run: (data: T, message: SystemMessage, live: LiveParts) => void,
): SystemHandler {
  return (message, live) => {
    const parsed = schema.safeParse(message.raw);
    if (!parsed.success) {
      live.state.countUnknown(`invalid:system/${message.subtype}`);
      return;
    }
    run(parsed.data, message, live);
  };
}
