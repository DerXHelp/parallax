import { afterEach, describe, expect, it } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey, type HostId } from '@shared/common';
import { sampleId, sampleSummary } from '@shared/samples';
import { storageKey } from '@web/lib/storage';
import {
  installSessionCleanup,
  releaseSessionState,
  sweepOrphanedSessionState,
  type SessionStateOwner,
} from './session-cleanup';
import { createClientStore, updateHost, type ClientStore } from './store';

const KEPT = sampleId('en', 1);
const GONE = sampleId('en', 2);
const OTHER_HOST: HostId = 'desk-2';
const PREFIX = `${storageKey('test', 'draft')}.`;

const key = (entryId: typeof KEPT, hostId: HostId = LOCAL_HOST_ID) => makeSessionKey(hostId, entryId);

/** An owner with a storage prefix and a memory list; records what it released. */
function owner(memory: string[] = []): SessionStateOwner & { released: string[] } {
  const released: string[] = [];
  return {
    released,
    storagePrefixes: [PREFIX],
    sessionKeys: () => memory,
    release(sessionKey) {
      released.push(sessionKey);
      memory.splice(memory.indexOf(sessionKey), 1);
    },
  };
}

function loadSummaries(store: ClientStore, hostId: HostId, entryIds: readonly (typeof KEPT)[]): void {
  updateHost(store, hostId, () => ({
    summaries: Object.fromEntries(entryIds.map((entryId) => [entryId, sampleSummary({ entryId })])),
    summariesLoaded: true,
  }));
}

afterEach(() => {
  localStorage.clear();
});

describe('session cleanup (R5W-08, WP-152)', () => {
  it('releaseSessionState removes the prefixed keys of the session and calls release', () => {
    localStorage.setItem(`${PREFIX}${key(GONE)}`, 'draft');
    localStorage.setItem(`${PREFIX}${key(KEPT)}`, 'draft');
    const first = owner();
    releaseSessionState([first], key(GONE));
    expect(localStorage.getItem(`${PREFIX}${key(GONE)}`)).toBeNull();
    expect(localStorage.getItem(`${PREFIX}${key(KEPT)}`)).toBe('draft');
    expect(first.released).toEqual([key(GONE)]);
  });

  it('the sweep releases only sessions of that computer missing from its summaries', () => {
    localStorage.setItem(`${PREFIX}${key(KEPT)}`, 'a');
    localStorage.setItem(`${PREFIX}${key(GONE)}`, 'b');
    localStorage.setItem(`${PREFIX}${key(GONE, OTHER_HOST)}`, 'c');
    localStorage.setItem(`${PREFIX}new-session`, 'not a session key');
    const first = owner([key(GONE), key(KEPT)]);
    expect(sweepOrphanedSessionState([first], LOCAL_HOST_ID, new Set([KEPT]))).toEqual([key(GONE)]);
    expect(localStorage.getItem(`${PREFIX}${key(KEPT)}`)).toBe('a');
    expect(localStorage.getItem(`${PREFIX}${key(GONE)}`)).toBeNull();
    // Another computer's sessions wait for its own summaries; a key that is no session key stays.
    expect(localStorage.getItem(`${PREFIX}${key(GONE, OTHER_HOST)}`)).toBe('c');
    expect(localStorage.getItem(`${PREFIX}new-session`)).toBe('not a session key');
    expect(first.released).toEqual([key(GONE)]);
  });

  it('loaded summaries sweep orphans; a removed summary releases its session; archived ones stay', () => {
    const store = createClientStore();
    localStorage.setItem(`${PREFIX}${key(GONE)}`, 'left by a closed window');
    const first = owner([key(KEPT)]);
    const uninstall = installSessionCleanup([first], store);
    try {
      // Not loaded yet: nothing is guessed.
      updateHost(store, LOCAL_HOST_ID, () => ({ status: 'open' }));
      expect(first.released).toEqual([]);

      loadSummaries(store, LOCAL_HOST_ID, [KEPT]);
      expect(first.released).toEqual([key(GONE)]);
      expect(localStorage.getItem(`${PREFIX}${key(GONE)}`)).toBeNull();

      // Archiving changes the summary, the session stays.
      updateHost(store, LOCAL_HOST_ID, (host) => ({
        summaries: { ...host.summaries, [KEPT]: sampleSummary({ entryId: KEPT, archived: true }) },
      }));
      expect(first.released).toEqual([key(GONE)]);

      localStorage.setItem(`${PREFIX}${key(KEPT)}`, 'draft');
      updateHost(store, LOCAL_HOST_ID, () => ({ summaries: {} }));
      expect(first.released).toEqual([key(GONE), key(KEPT)]);
      expect(localStorage.getItem(`${PREFIX}${key(KEPT)}`)).toBeNull();
    } finally {
      uninstall();
    }
  });

  it('a full resync (summaries dropped and not loaded) releases nothing until the new snapshot', () => {
    const store = createClientStore();
    loadSummaries(store, LOCAL_HOST_ID, [KEPT, GONE]);
    const first = owner([key(KEPT), key(GONE)]);
    const uninstall = installSessionCleanup([first], store);
    try {
      expect(first.released).toEqual([]);
      updateHost(store, LOCAL_HOST_ID, () => ({ summaries: {}, summariesLoaded: false }));
      expect(first.released).toEqual([]);
      loadSummaries(store, LOCAL_HOST_ID, [KEPT]);
      expect(first.released).toEqual([key(GONE)]);
    } finally {
      uninstall();
    }
  });
});
