import { useCallback, useMemo, useSyncExternalStore } from 'react';

/**
 * One shared clock for time-dependent UI (relative times, `deriveDisplayStatus` with
 * `rateLimitedUntil`/`wakeupAt`). Components never call `Date.now()` while rendering; they read
 * this clock, which ticks only while someone needs it:
 * - `useNow(intervalMs)`: re-render about every `intervalMs` (never more often).
 * - `useNowUntil(deadlines)`: re-render only when one of the deadlines passes.
 */

let now = Date.now();
const listeners = new Set<() => void>();
const intervalRequests = new Map<symbol, number>();
const deadlineRequests = new Map<symbol, readonly number[]>();
let intervalTimer: ReturnType<typeof setInterval> | null = null;
let intervalMs: number | null = null;
let deadlineTimer: ReturnType<typeof setTimeout> | null = null;

function tick(): void {
  now = Date.now();
  for (const listener of [...listeners]) listener();
  scheduleDeadline();
}

function scheduleInterval(): void {
  const wanted = intervalRequests.size === 0 ? null : Math.min(...intervalRequests.values());
  if (wanted === intervalMs) return;
  if (intervalTimer !== null) clearInterval(intervalTimer);
  intervalTimer = null;
  intervalMs = wanted;
  if (wanted !== null) intervalTimer = setInterval(tick, wanted);
}

function scheduleDeadline(): void {
  if (deadlineTimer !== null) clearTimeout(deadlineTimer);
  deadlineTimer = null;
  const current = Date.now();
  let next = Number.POSITIVE_INFINITY;
  for (const deadlines of deadlineRequests.values()) {
    for (const deadline of deadlines) {
      // Deadlines the clock has not passed yet (also if the real time already did).
      if (deadline > now && deadline < next) next = deadline;
    }
  }
  if (next === Number.POSITIVE_INFINITY) return;
  deadlineTimer = setTimeout(tick, Math.max(0, next - current) + 5);
}

/** Current clock value (epoch ms); stable between ticks. */
export function getClockNow(): number {
  return now;
}

/** Advances the clock to the real time and notifies (tests after `vi.setSystemTime`). */
export function refreshClock(): void {
  heldValues.clear();
  tick();
}

function subscribeClock(
  listener: () => void,
  id: symbol,
  request: { intervalMs?: number; deadlines?: readonly number[] },
) {
  listeners.add(listener);
  if (request.intervalMs !== undefined) intervalRequests.set(id, request.intervalMs);
  if (request.deadlines !== undefined) deadlineRequests.set(id, request.deadlines);
  scheduleInterval();
  scheduleDeadline();
  // A component mounted after a quiet period starts with a fresh time.
  if (Date.now() - now >= 1000) tick();
  return () => {
    listeners.delete(listener);
    intervalRequests.delete(id);
    deadlineRequests.delete(id);
    scheduleInterval();
    scheduleDeadline();
  };
}

/** The value of each `useNow` interval in use (one per interval: every user of 30 s sees the same time). */
const heldValues = new Map<number, number>();
/** Timer jitter: a tick this share of the interval early still counts as its tick. */
const INTERVAL_TOLERANCE = 0.9;

/**
 * WP-167: the clock at the pace of ONE interval. The shared clock ticks at the fastest pace anybody asked
 * for (a turn's seconds); the 30 s users (sidebar) must not re-render with every one of those ticks.
 */
function clockAtPace(intervalMs: number): number {
  const held = heldValues.get(intervalMs);
  if (held !== undefined && now >= held && now - held < intervalMs * INTERVAL_TOLERANCE) return held;
  heldValues.set(intervalMs, now);
  return now;
}

/** Epoch ms, updated about every `intervalMs` while mounted – not on the ticks of faster users. */
export function useNow(intervalMs = 1000): number {
  const subscribe = useCallback(
    (listener: () => void) => subscribeClock(listener, Symbol('useNow'), { intervalMs }),
    [intervalMs],
  );
  const snapshot = useCallback(() => clockAtPace(intervalMs), [intervalMs]);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

function toEpoch(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const ms = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Epoch ms; re-renders ONLY when one of the (ISO or epoch) deadlines passes – not on the ticks of
 * other `useNow` users (R1W-10). The value is the shared clock at render time.
 */
export function useNowUntil(deadlines: readonly (string | number | null | undefined)[]): number {
  const key = deadlines.map((deadline) => String(toEpoch(deadline))).join('|');
  const epochs = useMemo(
    () =>
      key
        .split('|')
        .map(Number)
        .filter((value) => Number.isFinite(value)),
    [key],
  );
  const subscribe = useCallback(
    (listener: () => void) => subscribeClock(listener, Symbol('useNowUntil'), { deadlines: epochs }),
    [epochs],
  );
  // Snapshot = number of passed deadlines: it changes only when a deadline passes.
  const passedDeadlines = useCallback(() => epochs.filter((deadline) => deadline <= now).length, [epochs]);
  useSyncExternalStore(subscribe, passedDeadlines, passedDeadlines);
  return getClockNow();
}
