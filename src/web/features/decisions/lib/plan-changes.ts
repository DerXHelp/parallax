import { useEffect, useMemo, useState } from 'react';
import { computeFallbackRows, diffStats, peekFallbackRows, type DiffStats } from '@web/lib/diff';
import { comparePlans, type PlanChanges } from '@web/lib/plan-compare';
import { SizedLru } from '@web/lib/sized-cache';

/**
 * WP-130 §2 (ADR-274): the changes of a plan version for the card and the plan tab – the block
 * comparison (`@web/lib/plan-compare`, once per pair of texts: cached, shared by the annotator, the
 * list of old annotations and the inline card) and "+N −M" (lines, jsdiff `structuredPatch` via
 * `@web/lib/diff` – the same cache as the line diff of "Changes").
 */

/** At most 20 pairs and ~4 Mi chars (key = both texts). */
const comparisons = new SizedLru<string, PlanChanges>({ maxEntries: 20, maxSize: 4 * 1024 * 1024 });

function pairKey(oldText: string, newText: string): string {
  return `${String(oldText.length)}:${oldText}\u0000${newText}`;
}

/** The comparison of two plan texts (cached). */
export function planChanges(oldText: string, newText: string): PlanChanges {
  const key = pairKey(oldText, newText);
  const cached = comparisons.get(key);
  if (cached !== undefined) return cached;
  const changes = comparePlans(oldText, newText);
  comparisons.set(key, changes, key.length);
  return changes;
}

/** The comparison of the previous text with `newText`; null without a previous text. */
export function usePlanChanges(oldText: string | null, newText: string | null): PlanChanges | null {
  return useMemo(
    () => (oldText === null || newText === null ? null : planChanges(oldText, newText)),
    [newText, oldText],
  );
}

interface ComputedStats {
  oldText: string;
  newText: string;
  stats: DiffStats;
}

/** Added and removed lines from `oldText` to `newText` (null while jsdiff loads or without both texts). */
export function usePlanLineStats(oldText: string | null, newText: string | null): DiffStats | null {
  const cached = oldText === null || newText === null ? null : peekFallbackRows(oldText, newText);
  const [computed, setComputed] = useState<ComputedStats | null>(null);
  const missing = oldText !== null && newText !== null && cached === null;
  useEffect(() => {
    if (!missing) return undefined;
    let current = true;
    void computeFallbackRows(oldText, newText).then((rows) => {
      if (current) setComputed({ oldText, newText, stats: diffStats(rows) });
    });
    return () => {
      current = false;
    };
  }, [missing, newText, oldText]);
  const fromCache = useMemo(() => (cached === null ? null : diffStats(cached)), [cached]);
  if (fromCache !== null) return fromCache;
  return computed !== null && computed.oldText === oldText && computed.newText === newText
    ? computed.stats
    : null;
}

/** A request to show a place of the plan (WP-130 §2: "Show in vN" of an old annotation). */
export interface PlanReveal {
  /** Block of the plan; with `removed` the removed passages standing before it. */
  block: number;
  removed: boolean;
  /** New for every request (the same place twice scrolls twice). */
  token: number;
}

/** Tests: forget cached comparisons. */
export function resetPlanChanges(): void {
  comparisons.clear();
}
