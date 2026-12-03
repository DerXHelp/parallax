import { useMemo } from 'react';
import { splitPlanBlocks } from '@web/lib/plan-blocks';
import { findPlanCheckpoints, type PlanCheckpoints } from '@web/lib/plan-checkpoints';
import { planOutline, type PlanOutline } from '@web/lib/plan-outline';
import { SizedLru } from '@web/lib/sized-cache';

/**
 * WP-130 §3 (ADR-275): what helps to find the important parts of a plan – its checkpoints
 * (`@web/lib/plan-checkpoints`) and its outline (`@web/lib/plan-outline`), once per plan text
 * (cached, shared by the card in the bar, the plan tab and the annotator).
 */

export interface PlanNavigation {
  checkpoints: PlanCheckpoints;
  outline: PlanOutline;
}

/** At most 20 plans and ~4 Mi chars (key = the plan text). */
const navigations = new SizedLru<string, PlanNavigation>({ maxEntries: 20, maxSize: 4 * 1024 * 1024 });

export function planNavigation(text: string): PlanNavigation {
  const cached = navigations.get(text);
  if (cached !== undefined) return cached;
  const blocks = splitPlanBlocks(text);
  const navigation = { checkpoints: findPlanCheckpoints(blocks), outline: planOutline(blocks) };
  navigations.set(text, navigation, text.length);
  return navigation;
}

/** The checkpoints and outline of `text`; null without a text. */
export function usePlanNavigation(text: string | null): PlanNavigation | null {
  return useMemo(() => (text === null ? null : planNavigation(text)), [text]);
}

/** The plan tab has something to show for it: checkpoints or an outline. */
export function hasPlanNavigation(navigation: PlanNavigation | null): boolean {
  return (
    navigation !== null &&
    (navigation.checkpoints.entries.length > 0 || navigation.outline.entries.length > 0)
  );
}

/** Tests: forget cached plans. */
export function resetPlanNavigation(): void {
  navigations.clear();
}
