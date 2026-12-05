import { PRODUCT_ID } from '@shared/product';

/**
 * Safe access to localStorage/sessionStorage: both can be missing or throw (privacy settings,
 * quota). Callers get `null` instead of an exception.
 */
export type StorageArea = 'local' | 'session';

/** All keys of the shell/state (one place, prefixed with the product id). Features: `storageKey`. */
export const STORAGE_KEYS = {
  /** sessionStorage: window id (`cl_…`), stable across reloads of this window. */
  clientId: `${PRODUCT_ID}.clientId`,
  /** sessionStorage: time of the last automatic reload after a new build id (loop guard). */
  reloadAt: `${PRODUCT_ID}.reloadAt`,
  /** localStorage: last applied theme setting, so a reload starts without a flash. */
  theme: `${PRODUCT_ID}.theme`,
  /** WP-92: localStorage: last applied zoom in percent, so a reload starts at that size. */
  zoom: `${PRODUCT_ID}.zoom`,
  /**
   * localStorage: last requested UI language other than English (`de`); its lazy dictionary is
   * fetched at start (ADR-153, i18n/language.ts). Missing = English.
   */
  language: `${PRODUCT_ID}.language`,
  /**
   * localStorage: sidebar grouping `flat` | `grouped` (WP-35, Plan "Sidebar"; by folder) – WP-80
   * also `host` | `host+folder` ("Group by" computer).
   */
  sidebarMode: `${PRODUCT_ID}.sidebar.mode`,
  /**
   * WP-80: sessionStorage (this window) + localStorage (default of new windows): collapsed sidebar
   * groups as a JSON array of group keys (`host:<id>`, `folder:<id>|<path>`).
   */
  sidebarCollapsedGroups: `${PRODUCT_ID}.sidebar.collapsedGroups`,
  /** WP-80: localStorage: computer of the last "New session" (host id; missing/unknown = this computer). */
  newSessionHost: `${PRODUCT_ID}.newSession.host`,
  /**
   * sessionStorage (this window) + localStorage (default of new windows): the sidebar is collapsed
   * into the rail in a wide window – `true` | `false` (V3-14, WP-58).
   */
  sidebarCollapsed: `${PRODUCT_ID}.sidebar.collapsed`,
  /**
   * sessionStorage (this window) + localStorage (default of new windows): width of the expanded
   * sidebar in px (WP-90, GitHub #4; missing/invalid = the default 288 px).
   */
  sidebarWidth: `${PRODUCT_ID}.sidebar.width`,
  /** localStorage: transcript view `all` (missing = `compact`, the default; WP-63 §1.5). */
  transcriptView: `${PRODUCT_ID}.transcript.view`,
  /**
   * sessionStorage (this window) + localStorage (default of new windows): last tab of the session
   * info dialog (WP-67; missing/unknown = overview).
   */
  sessionInfoTab: `${PRODUCT_ID}.sessionInfo.tab`,
  /**
   * WP-147: localStorage: failed tasks the user saw in the task panel, as a JSON object session key →
   * task ids (the header stops showing them as red chips; state/task-seen.ts).
   */
  seenTasks: `${PRODUCT_ID}.tasks.seen`,
} as const;

/**
 * Storage key of a feature (R1W-21): `parallax.<namespace>.<part>.<part>…`, namespace = feature
 * folder. Example WP-16: `storageKey('composer', 'draft', sessionKey)` →
 * `parallax.composer.draft.local:en_…`. Parts must not be empty.
 */
export function storageKey(namespace: string, ...parts: readonly string[]): string {
  if (namespace === '' || parts.some((part) => part === '')) {
    throw new Error('storageKey: namespace and parts must not be empty');
  }
  return [PRODUCT_ID, namespace, ...parts].join('.');
}

function area(kind: StorageArea): Storage | null {
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

/** True when the area exists and accepts writes (probe key, removed again). */
export function storageAvailable(kind: StorageArea): boolean {
  try {
    const storage = area(kind);
    if (storage === null) return false;
    const probe = `${PRODUCT_ID}.probe`;
    storage.setItem(probe, '1');
    storage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

export function readStorage(kind: StorageArea, key: string): string | null {
  try {
    return area(kind)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** WP-152: every key of the area that starts with `prefix` (none when the area is missing or throws). */
export function storageKeysWithPrefix(kind: StorageArea, prefix: string): string[] {
  try {
    const storage = area(kind);
    if (storage === null) return [];
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (key?.startsWith(prefix) === true) keys.push(key);
    }
    return keys;
  } catch {
    return [];
  }
}

/** `null` removes the key. Errors (quota, disabled storage) are swallowed. */
export function writeStorage(kind: StorageArea, key: string, value: string | null): void {
  try {
    const storage = area(kind);
    if (storage === null) return;
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
  } catch {
    // Storage is a convenience only.
  }
}
