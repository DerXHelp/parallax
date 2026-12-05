/**
 * WP-147: elapsed time as a clock – "0:07", "3:01", "1:02:03" (digits and colons in every language,
 * like a stopwatch). Negative or not finite → "0:00". For a running task's runtime in the header chips
 * and the task panel; longer texts ("3 min 1 s") stay `format.duration`.
 */
export function elapsedClock(ms: number): string {
  const total = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const two = (value: number) => String(value).padStart(2, '0');
  return hours > 0
    ? `${String(hours)}:${two(minutes)}:${two(seconds)}`
    : `${String(minutes)}:${two(seconds)}`;
}

/**
 * WP-147: `ms` rounded for "12 s ago" / "3 min ago" texts (`format.duration`): whole seconds below a
 * minute (at least one), else whole minutes – a ticking clock never shows "3 min 7 s ago".
 */
export function roundedElapsed(ms: number): number {
  const safe = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  if (safe < 59_500) return Math.max(1000, Math.round(safe / 1000) * 1000);
  return Math.floor(Math.max(60_000, safe) / 60_000) * 60_000;
}
