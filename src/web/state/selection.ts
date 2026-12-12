import { LOCAL_HOST_ID, entryIdSchema, makeSessionKey, parseSessionKey } from '@shared/common';
import {
  SCHEDULES_HASH_PARAM,
  SESSION_HASH_PARAM,
  parseSchedulesHashValue,
  type SchedulesTarget,
} from '@shared/http';
import { getHashParam, setHashParam } from '@web/lib/hash';
import { clientStore, type ClientStore } from './store';

/**
 * Session shown in this window, mirrored in the URL (`#session=local:en_…`, Plan "Web-UI": a new
 * window can open with a given session). A bare entry id (`#session=en_…`) means the local host –
 * that is what the launcher opens for the protocol handler (Phase 2, `appUrlWithCode`).
 */
export { SESSION_HASH_PARAM };

/** Session key from the hash, or null if absent/invalid. */
export function sessionKeyFromHash(hash: string): string | null {
  const value = getHashParam(hash, SESSION_HASH_PARAM);
  if (typeof value !== 'string' || value === '') return null;
  if (parseSessionKey(value) !== null) return value;
  const entryId = entryIdSchema.safeParse(value);
  return entryId.success ? makeSessionKey(LOCAL_HOST_ID, entryId.data) : null;
}

/** WP-161: the target of `#schedules=<hostId>[:<scheduleId>]` (dialog "Plans"), or null if absent/invalid. */
export function schedulesTargetFromHash(hash: string): SchedulesTarget | null {
  const value = getHashParam(hash, SCHEDULES_HASH_PARAM);
  return typeof value === 'string' && value !== '' ? parseSchedulesHashValue(value) : null;
}

/**
 * WP-161: takes `#schedules=` out of the URL and returns its target – one-shot (a reload must not open the
 * dialog again); the click on a plan notice opens a window with it (launcher, `appUrlWithCode`).
 */
export function takeSchedulesFromHash(win: Window = window): SchedulesTarget | null {
  const target = schedulesTargetFromHash(win.location.hash);
  const next = setHashParam(win.location.hash, SCHEDULES_HASH_PARAM, undefined);
  if (next !== win.location.hash) {
    win.history.replaceState(win.history.state, '', `${win.location.pathname}${win.location.search}${next}`);
  }
  return target;
}

/** The hash with the session parameter set (or removed for null); other parameters stay. */
export function hashWithSession(hash: string, sessionKey: string | null): string {
  return setHashParam(hash, SESSION_HASH_PARAM, sessionKey ?? undefined);
}

export interface SelectionOptions {
  store?: ClientStore;
  /** Mirror into `location.hash` via history.replaceState (default true in the browser). */
  updateHash?: boolean;
}

export function getSelectedSession(store: ClientStore = clientStore): string | null {
  return store.getState().selectedSession;
}

export function setSelectedSession(sessionKey: string | null, options: SelectionOptions = {}): void {
  const store = options.store ?? clientStore;
  if (sessionKey !== null && parseSessionKey(sessionKey) === null) return;
  if (store.getState().selectedSession !== sessionKey) store.setState({ selectedSession: sessionKey });
  if ((options.updateHash ?? true) && typeof window !== 'undefined') {
    const next = hashWithSession(window.location.hash, sessionKey);
    if (next !== window.location.hash) {
      const url = `${window.location.pathname}${window.location.search}${next}`;
      window.history.replaceState(window.history.state, '', url);
    }
  }
}

/** Reads the selection from the hash now and on every `hashchange`; returns the cleanup. */
export function startSelectionSync(store: ClientStore = clientStore, win: Window = window): () => void {
  const read = () => {
    const key = sessionKeyFromHash(win.location.hash);
    if (store.getState().selectedSession !== key) store.setState({ selectedSession: key });
  };
  read();
  win.addEventListener('hashchange', read);
  return () => {
    win.removeEventListener('hashchange', read);
  };
}
