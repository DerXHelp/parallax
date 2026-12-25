/** The CLI's API retries: one `api_retry` item per series (split from live.ts in WP-167). */
import type { z } from 'zod';
import { assistantErrorPayload, nonNegativeInt } from './builders';
import type { LiveState, Out } from './liveState';
import type { apiRetryMessageSchema } from './sdk-schemas';

export class RetrySeries {
  /** The item of the running series. */
  private itemId: string | null = null;

  constructor(private readonly state: LiveState) {}

  /** system/api_retry: a new series, or the next attempt of the running one (same item). */
  update(data: z.infer<typeof apiRetryMessageSchema>, uuid: string | undefined, at: string, out: Out): void {
    if (this.state.staleUpdate(this.itemId)) return;
    const existing = this.itemId === null ? undefined : this.state.items.get(this.itemId);
    if (this.itemId === null) out.signals.push({ type: 'retry', active: true });
    const base =
      existing === undefined
        ? this.state.uuidBase(uuid, at)
        : {
            id: existing.id,
            order: existing.order,
            at: existing.at,
            parentToolUseId: null,
          };
    this.itemId = base.id;
    this.state.put(
      {
        ...base,
        kind: 'system',
        event: 'api_retry',
        attempt: nonNegativeInt(data.attempt, 1),
        maxRetries: nonNegativeInt(data.max_retries),
        retryDelayMs: Math.max(0, data.retry_delay_ms ?? 0),
        errorStatus: data.error_status ?? null,
        errorCode: assistantErrorPayload(data.error ?? 'unknown').code,
        active: true,
      },
      out,
    );
  }

  end(out: Out): void {
    const id = this.itemId;
    if (id === null) return;
    this.itemId = null;
    const item = this.state.items.get(id);
    if (item?.kind === 'system' && item.event === 'api_retry')
      this.state.put({ ...item, active: false }, out);
    out.signals.push({ type: 'retry', active: false });
  }
}
