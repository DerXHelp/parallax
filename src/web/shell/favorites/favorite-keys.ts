/** Alt+Shift+1…9: the n-th favorite of the bar (WP-119; registered by the Sidebar). */
export const FAVORITE_KEYS = [
  'Alt+Shift+1',
  'Alt+Shift+2',
  'Alt+Shift+3',
  'Alt+Shift+4',
  'Alt+Shift+5',
  'Alt+Shift+6',
  'Alt+Shift+7',
  'Alt+Shift+8',
  'Alt+Shift+9',
] as const;

/** How the help shows them. */
export const FAVORITE_KEYS_DISPLAY = 'Alt+Shift+1–9';

/** The shortcut of the favorite at `index` of the list; null from the tenth on. */
export function favoriteKeys(index: number): string | null {
  return FAVORITE_KEYS[index] ?? null;
}
