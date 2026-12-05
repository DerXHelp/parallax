import { makeSessionKey, parseSessionKey, type EntryId, type HostId } from '@shared/common';
import { storageKeysWithPrefix, writeStorage } from '@web/lib/storage';
import { clientStore, type ClientStore, type HostRecord } from './store';

/**
 * R5W-08 (WP-152): what a window keeps per session outside the client store – drafts and pastes in
 * localStorage, attachment previews, the side panel's opener – is released when the session goes
 * away. A session goes away when its summary is removed (`summary.remove`: deleted, not archived –
 * archived sessions stay in the summaries and keep their drafts). Keys a closed window left behind
 * are swept once a computer's summaries are loaded: a key of that computer whose session is not
 * among them is an orphan. Computers whose summaries never load (unreachable, uncoupled) keep their
 * keys – nothing is guessed.
 *
 * The owners (features, shell, state) describe their state as a `SessionStateOwner`; the composition
 * (`main.tsx`) hands the list to `installSessionCleanup`.
 */
export interface SessionStateOwner {
  /** localStorage keys `<prefix><sessionKey>`; each prefix ends with '.' (`storageKey(ns, part) + '.'`). */
  readonly storagePrefixes?: readonly string[];
  /** Sessions the owner keeps something for beyond those keys (memory, entries of a shared key). */
  sessionKeys?(): Iterable<string>;
  /** Frees that state of a removed session (abort uploads, revoke previews, drop references). */
  release?(sessionKey: string): void;
}

/** Releases everything the owners keep for `sessionKey` (storage keys first, then memory). */
export function releaseSessionState(owners: readonly SessionStateOwner[], sessionKey: string): void {
  for (const owner of owners) {
    for (const prefix of owner.storagePrefixes ?? []) writeStorage('local', `${prefix}${sessionKey}`, null);
    owner.release?.(sessionKey);
  }
}

/** Every session key the owners hold state for (from their storage keys and their own lists). */
function heldSessionKeys(owners: readonly SessionStateOwner[]): Set<string> {
  const keys = new Set<string>();
  for (const owner of owners) {
    for (const prefix of owner.storagePrefixes ?? []) {
      for (const key of storageKeysWithPrefix('local', prefix)) keys.add(key.slice(prefix.length));
    }
    for (const key of owner.sessionKeys?.() ?? []) keys.add(key);
  }
  return keys;
}

/**
 * Releases the state of every session of `hostId` that is not in `known` (its loaded summaries).
 * Keys that are no session key (e.g. a draft of the "New session" form) stay. Returns the released
 * session keys.
 */
export function sweepOrphanedSessionState(
  owners: readonly SessionStateOwner[],
  hostId: HostId,
  known: ReadonlySet<EntryId>,
): string[] {
  const released: string[] = [];
  for (const sessionKey of heldSessionKeys(owners)) {
    const parsed = parseSessionKey(sessionKey);
    if (parsed?.hostId !== hostId || known.has(parsed.entryId)) continue;
    releaseSessionState(owners, sessionKey);
    released.push(sessionKey);
  }
  return released;
}

function entryIds(host: HostRecord): Set<EntryId> {
  return new Set(Object.values(host.summaries).map((summary) => summary.entryId));
}

/**
 * Watches the hosts of the store: a removed summary releases its session, freshly loaded summaries
 * sweep that computer's orphans (also for computers loaded before the call). Returns the uninstall.
 */
export function installSessionCleanup(
  owners: readonly SessionStateOwner[],
  store: ClientStore = clientStore,
): () => void {
  let previous = store.getState().hosts;
  for (const host of Object.values(previous)) {
    if (host.summariesLoaded) sweepOrphanedSessionState(owners, host.hostId, entryIds(host));
  }
  return store.subscribe((state) => {
    const hosts = state.hosts;
    if (hosts === previous) return;
    const before = previous;
    previous = hosts;
    for (const host of Object.values(hosts)) {
      if (!host.summariesLoaded) continue;
      const earlier = before[host.hostId];
      if (earlier?.summariesLoaded !== true) {
        sweepOrphanedSessionState(owners, host.hostId, entryIds(host));
        continue;
      }
      if (earlier.summaries === host.summaries) continue;
      for (const summary of Object.values(earlier.summaries)) {
        if (host.summaries[summary.entryId] === undefined) {
          releaseSessionState(owners, makeSessionKey(host.hostId, summary.entryId));
        }
      }
    }
  });
}
