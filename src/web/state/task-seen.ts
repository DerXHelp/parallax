import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { z } from 'zod';
import { readStorage, STORAGE_KEYS, writeStorage } from '@web/lib/storage';
import type { SessionStateOwner } from './session-cleanup';

/**
 * WP-147: failed tasks the user has seen – the task panel of the session was open while the task was
 * shown there. The header stops showing them as red chips (`@web/lib/header-tasks`). Kept in
 * localStorage (STORAGE_KEYS.seenTasks) so a reload does not bring them back; at most SEEN_TASKS_MAX
 * ids in all, the oldest go first. Storage errors are swallowed (then it lives in memory only).
 */

export const SEEN_TASKS_MAX = 200;

type SeenMap = Readonly<Record<string, readonly string[]>>;

const seenSchema = z.record(z.string(), z.array(z.string()));

function load(raw = readStorage('local', STORAGE_KEYS.seenTasks)): SeenMap {
  if (raw === null) return {};
  try {
    const parsed = seenSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

const store = createStore<{ seen: SeenMap }>(() => ({ seen: load() }));

const EMPTY: ReadonlySet<string> = new Set();
const setCache = new WeakMap<readonly string[], ReadonlySet<string>>();

function asSet(ids: readonly string[] | undefined): ReadonlySet<string> {
  if (ids === undefined) return EMPTY;
  let set = setCache.get(ids);
  if (set === undefined) {
    set = new Set(ids);
    setCache.set(ids, set);
  }
  return set;
}

/** Drops the oldest ids (first sessions, first ids) beyond SEEN_TASKS_MAX. */
function capped(seen: SeenMap): SeenMap {
  let total = 0;
  for (const ids of Object.values(seen)) total += ids.length;
  if (total <= SEEN_TASKS_MAX) return seen;
  let drop = total - SEEN_TASKS_MAX;
  const next: Record<string, readonly string[]> = {};
  for (const [key, ids] of Object.entries(seen)) {
    const cut = Math.min(drop, ids.length);
    drop -= cut;
    if (ids.length > cut) next[key] = ids.slice(cut);
  }
  return next;
}

/** WP-167: what other windows wrote since then, with this window's own ids (nobody's marks get lost). */
function merged(): Record<string, readonly string[]> {
  const result: Record<string, readonly string[]> = { ...load() };
  for (const [key, ids] of Object.entries(store.getState().seen)) {
    const stored = result[key];
    if (stored === undefined) {
      result[key] = ids;
      continue;
    }
    const known = new Set(stored);
    const own = ids.filter((id) => !known.has(id));
    if (own.length > 0) result[key] = [...stored, ...own];
  }
  return result;
}

// Another window marked or released tasks (the event never fires in the window that wrote).
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== null && event.key !== STORAGE_KEYS.seenTasks) return;
    store.setState({ seen: load() });
  });
}

/** Marks `taskIds` of the session as seen (no change, no write when all are known). */
export function markTasksSeen(sessionKey: string, taskIds: readonly string[]): void {
  const own = new Set(store.getState().seen[sessionKey]);
  if (taskIds.every((id) => id === '' || own.has(id))) return;
  const { [sessionKey]: current = [], ...others } = merged();
  const known = new Set(current);
  const added = taskIds.filter((id) => id !== '' && !known.has(id));
  // The session moves to the end: the cap drops other sessions' old ids first.
  const seen = capped({ ...others, [sessionKey]: [...current, ...added] });
  store.setState({ seen });
  writeStorage('local', STORAGE_KEYS.seenTasks, JSON.stringify(seen));
}

export function useSeenTasks(sessionKey: string): ReadonlySet<string> {
  return useStore(store, (state) => asSet(state.seen[sessionKey]));
}

/** WP-152 (R5W-08): a removed session's seen tasks leave the shared key. */
export const SEEN_TASKS_SESSION_STATE: SessionStateOwner = {
  sessionKeys: () => Object.keys(store.getState().seen),
  release(sessionKey) {
    const { [sessionKey]: gone, ...seen } = merged();
    if (gone === undefined) return;
    store.setState({ seen });
    writeStorage(
      'local',
      STORAGE_KEYS.seenTasks,
      Object.keys(seen).length === 0 ? null : JSON.stringify(seen),
    );
  },
};

/** Test seam: forget everything (memory and storage). */
export function resetSeenTasksForTests(): void {
  store.setState({ seen: {} });
  writeStorage('local', STORAGE_KEYS.seenTasks, null);
}
