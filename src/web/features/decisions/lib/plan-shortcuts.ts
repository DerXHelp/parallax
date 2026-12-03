import { createContext, type RefObject } from 'react';

/**
 * WP-140 §4 (ADR-293): keyboard shortcuts of the plan tab. They fire through the window's shortcut
 * registry (shell/shortcuts.ts) only while the focus is inside the plan tab of their session and not
 * in a text field: J / K next and previous annotation, C comments on the marked text (as before,
 * only with a selection), D switches between "Plan" and "Changes", ? shows the overview. No global
 * shortcut uses a plain letter; `?` (global help) is answered by the overview inside the tab, which
 * links to the full help.
 */
export const PLAN_KEYS = {
  next: 'J',
  previous: 'K',
  comment: 'C',
  changes: 'D',
  help: '?',
} as const;

/** The plan tab's element (the scope of its shortcuts); null outside the plan tab (inline card). */
export const PlanShortcutScope = createContext<RefObject<HTMLElement | null> | null>(null);
