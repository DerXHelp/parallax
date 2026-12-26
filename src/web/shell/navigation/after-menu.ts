import { focusElement, focusedElement } from '@web/lib/return-focus';
import { sessionFocusTarget } from './focus';
import { takePendingRename, type RenamePlace } from './rename';

/** An action queued by a menu item for the moment its menu has closed (see sessionMenuCloseAutoFocus). */
let afterMenu: { sessionKey: string; action: () => void } | null = null;

/**
 * Runs `action` once the session's menu has closed and the focus is back on its "…" (header) or
 * row (sidebar) – for actions that move the focus themselves (opening the side panel: its opener
 * must be the "…" button, not the menu item that is gone by then). Only the next close of a menu
 * of the same session runs it; any other close drops it.
 */
export function runAfterMenu(sessionKey: string, action: () => void): void {
  afterMenu = { sessionKey, action };
}

/**
 * `onCloseAutoFocus` of every menu with session actions (`place`: where the menu belongs):
 * - a chosen "Rename" opens its field now and keeps the focus there (instead of Radix returning it
 *   to the menu trigger);
 * - an action queued with `runAfterMenu` runs now, after the focus went back to the session's "…"
 *   (header) or row (sidebar) – e.g. opening the side panel, which then returns the focus there;
 * - otherwise Radix returns the focus to the trigger – but the row's "…" exists only on hover or
 *   focus, and a pinned row has moved meanwhile: if the focus ended on `<body>`, it goes to the
 *   session's row (sidebar) or the header's "…" (V3-04 "Anheften"). A dialog the action opened
 *   keeps it.
 */
export function sessionMenuCloseAutoFocus(sessionKey: string, place: RenamePlace): (event: Event) => void {
  return (event) => {
    if (takePendingRename()) {
      event.preventDefault();
      return;
    }
    const queued = afterMenu;
    afterMenu = null;
    if (queued?.sessionKey === sessionKey) {
      event.preventDefault();
      focusElement(sessionFocusTarget(sessionKey, place));
      queued.action();
      return;
    }
    // After Radix' own attempt (same task) and React's re-render of a moved row.
    setTimeout(() => {
      if (focusedElement() === null) focusElement(sessionFocusTarget(sessionKey, place));
    }, 0);
  };
}
