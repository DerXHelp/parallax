/** Model and in-turn context estimate of the live adapter (split from live.ts in WP-167). */
import type { Out } from './liveState';
import { modelContextWindow } from './context';
import type { SdkUsage } from './sdk-schemas';

const SYNTHETIC_MODEL = '<synthetic>';

/**
 * Input side of a usage block (input + cache creation + cache read); null when none of them is there
 * or they add up to 0. Anthropic-compatible gateways send `input_tokens: 0` in message_start (known
 * only at the end) or only `output_tokens` in message_delta – a real prompt never has 0 input tokens,
 * so such a block says nothing about the context and must not pull the gauge to 0.
 */
export function usageInput(usage: SdkUsage | undefined): number | null {
  if (usage === undefined) return null;
  const input =
    (usage.input_tokens ?? 0) +
    (usage.cache_creation_input_tokens ?? 0) +
    (usage.cache_read_input_tokens ?? 0);
  return input > 0 ? input : null;
}

export class UsageSignals {
  private lastModel: string | null = null;
  private lastEstimate: number | null = null;
  /** Last valid raw `result` (its modelUsage[model].contextWindow goes into context_estimate, R1-07). */
  lastResult: unknown = null;

  emitModel(model: string | null, out: Out): void {
    if (model === null || model === '' || model === SYNTHETIC_MODEL || model === this.lastModel) return;
    this.lastModel = model;
    out.signals.push({ type: 'assistant_model', model });
  }

  /**
   * In-turn context estimate (C.1): `input` (usageInput, null = unknown → no estimate) plus the
   * output tokens of the same usage block. `<synthetic>` messages are no API calls.
   */
  emitEstimate(input: number | null, usage: SdkUsage | undefined, model: string | null, out: Out): void {
    if (input === null || model === SYNTHETIC_MODEL) return;
    const total = input + (usage?.output_tokens ?? 0);
    if (total === this.lastEstimate) return;
    this.lastEstimate = total;
    out.signals.push({
      type: 'context_estimate',
      totalTokens: total,
      model,
      contextWindow: modelContextWindow(this.lastResult, model),
    });
  }
}
