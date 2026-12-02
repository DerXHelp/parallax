import type { ContextGauge } from '@shared/model';

/**
 * Context display of the sidebar, the session header and the composer (WP-63 §1.4, WP-126 §2,
 * ADR-266, rule confirmed by the user):
 * - the FILL and the visible PERCENT run up to the autocompact: scaled to `autoCompactThreshold` when
 *   the autocompact is on and known, else to `maxTokens`;
 * - the COLOR always weighs the model window: danger from 90 % of the window ("really full");
 *   warning from 50 % of the window ("large") or from AUTOCOMPACT_SOON_RATIO of the threshold
 *   ("autocompact soon"); else neutral;
 * - "autocompact soon" also has a symbol of its own, so a warning tells which of the two it is.
 * Gauges without a threshold (older ones, `null`) are scaled to `maxTokens` with the same colors.
 */

/**
 * Color thresholds in percent of the model window. Warning from half the window: every turn reads
 * the whole context again (slower, the plan's limits go faster). Danger from 90 %: about 100 k left
 * of a 1 M window – and it has to come after the warning of the default autocompact (967 k of 1 M:
 * 85 % of the threshold is 82 % of the window).
 */
export const CONTEXT_FULL_THRESHOLDS = { warning: 50, danger: 90 } as const;

/**
 * "Autocompact soon" (warning and symbol) from 85 % of the threshold on: a turn with tools easily
 * takes 20–50 k tokens; with a threshold of 400 k this leaves about 60 k (two or three turns, time to
 * finish a step, compact by hand or start a fresh context), with 167 k (200 k windows) about 25 k.
 */
export const AUTOCOMPACT_SOON_RATIO = 0.85;

export type ContextLevel = 'normal' | 'warning' | 'danger';

export interface ContextDisplay {
  usedTokens: number;
  /** Model window (`maxTokens`). */
  maxTokens: number;
  /** The autocompact threshold the bar is scaled to; null = scaled to `maxTokens`. */
  autoCompactAt: number | null;
  /** Fill of the bar and the visible percent, 0–100 (relative to the threshold or the window). */
  fill: number;
  /** Share of the model window, 0–100 (rounded down to whole percent only for the text). */
  windowPercent: number;
  /** Color: `windowPercent` and `compactSoon` (CONTEXT_FULL_THRESHOLDS). */
  level: ContextLevel;
  /** At least AUTOCOMPACT_SOON_RATIO of the threshold is used. */
  compactSoon: boolean;
  /** Tokens left until the autocompact (null without a threshold). */
  tokensUntilCompact: number | null;
}

export function contextLevel(windowPercent: number, compactSoon = false): ContextLevel {
  if (windowPercent >= CONTEXT_FULL_THRESHOLDS.danger) return 'danger';
  if (compactSoon || windowPercent >= CONTEXT_FULL_THRESHOLDS.warning) return 'warning';
  return 'normal';
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

/** The autocompact threshold that applies, or null (off, unknown, or not inside the window). */
function activeThreshold(gauge: ContextGauge): number | null {
  const threshold = gauge.autoCompactThreshold;
  if (gauge.isAutoCompactEnabled !== true || threshold === null || threshold <= 0) return null;
  // A threshold beyond the window (profile override smaller than the CLI's window) cannot be reached.
  return threshold < gauge.maxTokens ? threshold : null;
}

export function contextDisplay(gauge: ContextGauge): ContextDisplay {
  const used = Math.max(0, gauge.totalTokens);
  const max = gauge.maxTokens > 0 ? gauge.maxTokens : 1;
  const threshold = activeThreshold(gauge);
  const windowPercent = (used / max) * 100;
  const scale = threshold ?? max;
  const compactSoon = threshold !== null && used >= threshold * AUTOCOMPACT_SOON_RATIO;
  return {
    usedTokens: used,
    maxTokens: gauge.maxTokens,
    autoCompactAt: threshold,
    fill: clampPercent((used / scale) * 100),
    windowPercent,
    level: contextLevel(windowPercent, compactSoon),
    compactSoon,
    tokensUntilCompact: threshold === null ? null : Math.max(0, threshold - used),
  };
}
