import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { z } from 'zod';
import { readStorage, storageKey, writeStorage } from '@web/lib/storage';
import { EMPTY_ROUND, type WalkthroughRound } from '@web/lib/walkthrough';

/**
 * WP-159 §3.7 (ADR-313): the walk-through of this window. The round itself belongs to the window –
 * kept in sessionStorage, so a reload continues it and another window (a session window opened without
 * opener) starts without one: active, history, set-aside sessions with their signature. "Include
 * unread" of the bar's menu is remembered for every window (localStorage, default on; other windows
 * follow through the `storage` event). The logic of the round lives in `@web/lib/walkthrough`, the
 * driver in `shell/walkthrough`.
 */

export const WALKTHROUGH_STORAGE_KEYS = {
  /** sessionStorage: the active round of this window (JSON). */
  round: storageKey('walkthrough', 'round'),
  /** localStorage: "Include unread" – `true` | `false` (missing = on). */
  includeUnread: storageKey('walkthrough', 'includeUnread'),
} as const;

/** `off` – no round; `active` – the bar steers the window; `finished` – "All done ✓" until it closes. */
export type WalkthroughPhase = 'off' | 'active' | 'finished';

/** Why the round did not move on by itself: text in the field or the user is typing ("Next with Alt+N"). */
export type WalkthroughHint = 'next-manually';

export interface WalkthroughState {
  phase: WalkthroughPhase;
  round: WalkthroughRound;
  hint: WalkthroughHint | null;
  includeUnread: boolean;
}

/** How long "All done ✓" stays before the bar closes. */
export const WALKTHROUGH_FINISHED_MS = 4000;
/** At most this many entries of the history and set-aside sessions are kept (oldest go first). */
export const WALKTHROUGH_HISTORY_MAX = 200;
export const WALKTHROUGH_DEFERRED_MAX = 500;

const KEY_MAX = 400;
const storedRoundSchema = z.object({
  history: z.array(z.string().min(1).max(KEY_MAX)).max(WALKTHROUGH_HISTORY_MAX),
  index: z.number().int().min(-1),
  deferred: z.record(z.string().min(1).max(KEY_MAX), z.string().max(KEY_MAX)),
});

function capRound(round: WalkthroughRound): WalkthroughRound {
  let { history, index, deferred } = round;
  if (history.length > WALKTHROUGH_HISTORY_MAX) {
    const drop = history.length - WALKTHROUGH_HISTORY_MAX;
    history = history.slice(drop);
    index = Math.max(-1, index - drop);
  }
  const keys = Object.keys(deferred);
  if (keys.length > WALKTHROUGH_DEFERRED_MAX) {
    deferred = Object.fromEntries(
      keys.slice(keys.length - WALKTHROUGH_DEFERRED_MAX).map((key) => [key, deferred[key] ?? '']),
    );
  }
  return history === round.history && deferred === round.deferred ? round : { history, index, deferred };
}

function loadRound(): WalkthroughRound | null {
  const raw = readStorage('session', WALKTHROUGH_STORAGE_KEYS.round);
  if (raw === null) return null;
  try {
    const parsed = storedRoundSchema.safeParse(JSON.parse(raw));
    if (!parsed.success || parsed.data.index >= parsed.data.history.length) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function loadIncludeUnread(): boolean {
  return readStorage('local', WALKTHROUGH_STORAGE_KEYS.includeUnread) !== 'false';
}

function initialState(): WalkthroughState {
  const round = loadRound();
  return {
    phase: round === null ? 'off' : 'active',
    round: round ?? EMPTY_ROUND,
    hint: null,
    includeUnread: loadIncludeUnread(),
  };
}

const store = createStore<WalkthroughState>(initialState);
let finishTimer: ReturnType<typeof setTimeout> | null = null;

function clearFinishTimer(): void {
  if (finishTimer !== null) clearTimeout(finishTimer);
  finishTimer = null;
}

function persist(state: WalkthroughState): void {
  writeStorage(
    'session',
    WALKTHROUGH_STORAGE_KEYS.round,
    state.phase === 'active' ? JSON.stringify(state.round) : null,
  );
}

function update(next: Partial<WalkthroughState>): void {
  const merged = { ...store.getState(), ...next };
  store.setState(merged, true);
  persist(merged);
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== WALKTHROUGH_STORAGE_KEYS.includeUnread) return;
    const includeUnread = loadIncludeUnread();
    if (store.getState().includeUnread !== includeUnread) store.setState({ includeUnread });
  });
}

export function getWalkthrough(): WalkthroughState {
  return store.getState();
}

/** A new round (the history empty, nothing set aside). */
export function beginRound(): void {
  clearFinishTimer();
  update({ phase: 'active', round: EMPTY_ROUND, hint: null });
}

/** Replaces the round of an active walk-through (no effect otherwise). */
export function setRound(round: WalkthroughRound): void {
  const state = store.getState();
  if (state.phase !== 'active' || state.round === round) return;
  update({ round: capRound(round) });
}

export function setWalkthroughHint(hint: WalkthroughHint | null): void {
  const state = store.getState();
  if (state.hint === hint || (hint !== null && state.phase !== 'active')) return;
  store.setState({ hint });
}

/** Nothing left: "All done ✓", the bar closes after WALKTHROUGH_FINISHED_MS. */
export function finishRound(): void {
  clearFinishTimer();
  update({ phase: 'finished', round: EMPTY_ROUND, hint: null });
  finishTimer = setTimeout(() => {
    finishTimer = null;
    if (store.getState().phase === 'finished') update({ phase: 'off' });
  }, WALKTHROUGH_FINISHED_MS);
}

/** ✕ or a new start elsewhere: the round ends at once. */
export function endRound(): void {
  clearFinishTimer();
  if (store.getState().phase === 'off') return;
  update({ phase: 'off', round: EMPTY_ROUND, hint: null });
}

export function setIncludeUnread(includeUnread: boolean): void {
  writeStorage('local', WALKTHROUGH_STORAGE_KEYS.includeUnread, includeUnread ? 'true' : 'false');
  if (store.getState().includeUnread !== includeUnread) store.setState({ includeUnread });
}

export function useWalkthrough<T>(select: (state: WalkthroughState) => T): T {
  return useStore(store, select);
}

export function useWalkthroughPhase(): WalkthroughPhase {
  return useStore(store, (state) => state.phase);
}

export function useIncludeUnread(): boolean {
  return useStore(store, (state) => state.includeUnread);
}

/** Tests: back to the stored state (reads the storages again). */
export function resetWalkthrough(): void {
  clearFinishTimer();
  store.setState(initialState(), true);
}
