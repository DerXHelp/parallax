import { createContext } from 'react';

/**
 * WP-167: the plan tab has one row of tools. Its header offers a place for the bar of the plan view
 * (annotations, plan review, "Keep planning"), which only the view itself can fill (`PlanAnnotator` renders
 * into it). undefined = no such place: the bar stays above the plan (the card); null = not mounted yet.
 */
export const PlanToolbarPlace = createContext<HTMLElement | null | undefined>(undefined);

/** Secondary tools of that row show only their icon in a narrow tab (the name stays for screen readers). */
export const TOOL_LABEL = '@max-2xl/planhead:sr-only';
