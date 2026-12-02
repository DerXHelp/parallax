/**
 * Context gauge (C.1): after each turn `getContextUsage({detail:'summary'})` (no API call) →
 * `normalizeContextUsage`; during the turn an estimate from the last main-thread usage
 * (input + cache_creation + cache_read + output, signal `context_estimate`) → `estimateContextGauge`.
 * `maxTokens` is the MODEL window: the profile override `contextWindow` (100k–1M) wins; else
 * `modelUsage[model].contextWindow` of the results (`turn_result.contextWindows`); else the CLI's
 * `rawMaxTokens`. The CLI lowers `rawMaxTokens` to an `autoCompactWindow` setting (CLI 2.1.333:
 * window = min(model window, setting)), `modelUsage` keeps the model's own window. WP-63: every
 * gauge carries the autocompact threshold of the last measurement (`autoCompactThreshold`,
 * `isAutoCompactEnabled`).
 */
import { z } from 'zod';
import type { ContextBreakdown, ContextGauge } from '@shared/model';
import type { NormalizeContextUsage, StatusSignal } from '../ports';
import { contextUsageSchema, opt } from './sdk-schemas';

type Category = ContextBreakdown['categories'][number];

/**
 * Stable SDK category ids (SDK 0.3.322 `SDKControlGetContextUsageResponse.categories[].id`) and
 * what they are. The SDK may add ids: an unknown id classifies like an absent one.
 */
const CATEGORY_KIND_BY_ID: Readonly<Record<string, Category['kind']>> = {
  system_prompt: 'used',
  system_tools: 'used',
  mcp_tools: 'used',
  mcp_instructions: 'used',
  custom_agents: 'used',
  memory_files: 'used',
  skills: 'used',
  messages: 'used',
  mcp_tools_deferred: 'deferred',
  system_tools_deferred: 'deferred',
  autocompact_buffer: 'buffer',
  compact_buffer: 'buffer',
  free_space: 'free',
};

/** Longest id passed through; longer values are not ids (WP-52). */
const MAX_CATEGORY_ID_CHARS = 100;

function categoryId(id: string | undefined): string | null {
  return id !== undefined && id !== '' && id.length <= MAX_CATEGORY_ID_CHARS ? id : null;
}

/** Classification: known `id` first, then the SDK `kind`, then `isDeferred` (WP-52). */
function categoryKind(
  id: string | null,
  kind: string | undefined,
  isDeferred: boolean | undefined,
): Category['kind'] {
  const byId = id === null || !Object.hasOwn(CATEGORY_KIND_BY_ID, id) ? undefined : CATEGORY_KIND_BY_ID[id];
  if (byId !== undefined) return byId;
  if (kind === 'used' || kind === 'free' || kind === 'buffer' || kind === 'deferred') return kind;
  return isDeferred === true ? 'deferred' : 'used';
}

function validWindow(value: number | null | undefined): number | null {
  return value !== null && value !== undefined && Number.isFinite(value) && value >= 1
    ? Math.round(value)
    : null;
}

function percentage(totalTokens: number, maxTokens: number): number {
  return Math.round((totalTokens / maxTokens) * 100);
}

/** WP-63: the autocompact threshold is a token count – whole, not negative; anything else → null. */
function validThreshold(value: number | null | undefined): number | null {
  return value !== null && value !== undefined && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : null;
}

/** WP-63: the autocompact fields of a gauge (last known values, carried into estimates). */
export interface AutoCompactInfo {
  autoCompactThreshold: number | null;
  isAutoCompactEnabled: boolean | null;
}

export const UNKNOWN_AUTO_COMPACT: AutoCompactInfo = {
  autoCompactThreshold: null,
  isAutoCompactEnabled: null,
};

/** Model id for a loose comparison: lower case, without a `[1m]`-like suffix. */
function looseModelKey(model: string): string {
  return model
    .trim()
    .toLowerCase()
    .replace(/\[[^\]]*\]$/u, '');
}

/**
 * The model window of `model` in `windows` (`turn_result.contextWindows`): the exact key, else the
 * largest window of the keys that only differ in case or a `[1m]`-like suffix; null = unknown.
 */
export function modelWindowFor(
  windows: Readonly<Record<string, number>> | undefined,
  model: string | null | undefined,
): number | null {
  if (windows === undefined || model === null || model === undefined || model.trim() === '') return null;
  const exact = Object.hasOwn(windows, model) ? validWindow(windows[model]) : null;
  if (exact !== null) return exact;
  const key = looseModelKey(model);
  const loose = Object.entries(windows)
    .filter(([name]) => looseModelKey(name) === key)
    .map(([, window]) => validWindow(window))
    .filter((window): window is number => window !== null);
  return loose.length === 0 ? null : Math.max(...loose);
}

/**
 * Raw `getContextUsage` answer → ContextBreakdown (null if unusable). `maxTokens` = override ??
 * the model window of `usage.model` (never below the CLI's window) ?? rawMaxTokens ?? maxTokens; the
 * percentage is always total/max. Categories keep their stable SDK `id` (absent → null) and are
 * classified by id, then by their SDK `kind` (unknown kinds: deferred/used); they stay as the CLI
 * counts them (its free space ends at its own window).
 */
export const normalizeContextUsage: NormalizeContextUsage = (raw, override, at, detail) => {
  const parsed = contextUsageSchema.safeParse(raw);
  if (!parsed.success) return null;
  const usage = parsed.data;
  const cliWindow = validWindow(usage.rawMaxTokens) ?? validWindow(usage.maxTokens);
  const modelWindow = modelWindowFor(override.modelWindows, usage.model);
  // A model window below the CLI's window cannot be (the CLI caps its window by the model's):
  // another model's entry or an older result – the CLI's window is right then.
  const maxTokens =
    validWindow(override.contextWindow) ??
    (modelWindow !== null && (cliWindow === null || modelWindow >= cliWindow) ? modelWindow : cliWindow);
  if (maxTokens === null || !Number.isFinite(usage.totalTokens) || usage.totalTokens < 0) return null;
  const totalTokens = Math.round(usage.totalTokens);
  return {
    percentage: percentage(totalTokens, maxTokens),
    totalTokens,
    maxTokens,
    source: 'sdk',
    model: usage.model ?? null,
    at: at.toISOString(),
    detail,
    categories: (usage.categories ?? []).map((c) => {
      const id = categoryId(c.id);
      return { name: c.name, tokens: c.tokens, kind: categoryKind(id, c.kind, c.isDeferred), id };
    }),
    autoCompactThreshold: validThreshold(usage.autoCompactThreshold),
    isAutoCompactEnabled: usage.isAutoCompactEnabled ?? null,
  };
};

export interface ContextWindowSources {
  /** Profile override (C.1). */
  override: number | null;
  /** `maxTokens` of the last ContextBreakdown (its model window, else rawMaxTokens of getContextUsage). */
  lastSdkMaxTokens: number | null;
  /** Model windows of the results (`turn_result.contextWindows`, collected by the engine). */
  modelWindows?: Readonly<Record<string, number>>;
  /**
   * `modelUsage[model].contextWindow` of the last result. Default (absent or null): the
   * signal's own `contextWindow` (the normalizer fills it, R1-07).
   */
  modelContextWindow?: number | null;
  /**
   * WP-63: the autocompact fields of the last measured gauge (getContextUsage) – an estimate keeps
   * them, so the display of "autocompact soon" does not flicker during a turn. Default: unknown.
   */
  autoCompact?: AutoCompactInfo | null;
}

/**
 * Gauge during the turn from a `context_estimate` signal (C.1): source 'estimate', window =
 * override ?? the model window of the estimate's model ?? last getContextUsage maxTokens ??
 * modelUsage contextWindow; null without a window. The autocompact fields are the last known ones
 * (WP-63).
 */
export function estimateContextGauge(
  estimate: Extract<StatusSignal, { type: 'context_estimate' }>,
  windows: ContextWindowSources,
  at: Date,
): ContextGauge | null {
  const maxTokens =
    validWindow(windows.override) ??
    modelWindowFor(windows.modelWindows, estimate.model) ??
    validWindow(windows.lastSdkMaxTokens) ??
    validWindow(windows.modelContextWindow ?? estimate.contextWindow);
  if (maxTokens === null || estimate.totalTokens < 0) return null;
  const totalTokens = Math.round(estimate.totalTokens);
  const autoCompact = windows.autoCompact ?? UNKNOWN_AUTO_COMPACT;
  return {
    percentage: percentage(totalTokens, maxTokens),
    totalTokens,
    maxTokens,
    source: 'estimate',
    model: estimate.model,
    at: at.toISOString(),
    autoCompactThreshold: validThreshold(autoCompact.autoCompactThreshold),
    isAutoCompactEnabled: autoCompact.isAutoCompactEnabled,
  };
}

const modelUsageOnlySchema = z.looseObject({
  type: z.literal('result'),
  modelUsage: opt(z.record(z.string(), z.looseObject({ contextWindow: opt(z.number()) }))),
});

/**
 * Every valid `modelUsage[model].contextWindow` of a raw `result` message, by model ({} = none:
 * no `modelUsage`, or a model without a window).
 */
export function contextWindowsOf(resultMessage: unknown): Record<string, number> {
  const parsed = modelUsageOnlySchema.safeParse(resultMessage);
  if (!parsed.success) return {};
  const windows: Record<string, number> = {};
  for (const [model, entry] of Object.entries(parsed.data.modelUsage ?? {})) {
    const window = validWindow(entry.contextWindow);
    if (window !== null && model.trim() !== '') windows[model] = window;
  }
  return windows;
}

/**
 * `modelUsage[model].contextWindow` of a raw `result` message (the engine passes the raw
 * message it also pushed). Without `model` (or no entry for it) the largest window is used.
 */
export function modelContextWindow(resultMessage: unknown, model: string | null): number | null {
  const parsed = modelUsageOnlySchema.safeParse(resultMessage);
  if (!parsed.success) return null;
  const entries = parsed.data.modelUsage ?? {};
  const exact = model === null ? undefined : entries[model]?.contextWindow;
  if (exact !== undefined) return validWindow(exact);
  const windows = Object.values(entries)
    .map((e) => validWindow(e.contextWindow))
    .filter((w): w is number => w !== null);
  return windows.length === 0 ? null : Math.max(...windows);
}
