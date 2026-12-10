/**
 * WP-159: repeats `attempt` until it returns true or `timeoutMs` passed – e.g. a focus request for a
 * view that is still loading (the walk-through arrives before the session pane rendered its decision
 * bar or card). A new request with the same `key` cancels the older one. Returns the cancel function.
 */
const pending = new Map<string, () => void>();

export function retryUntil(
  key: string,
  attempt: () => boolean,
  options: { timeoutMs?: number; intervalMs?: number } = {},
): () => void {
  pending.get(key)?.();
  const timeoutMs = options.timeoutMs ?? 3000;
  const intervalMs = options.intervalMs ?? 100;
  const deadline = Date.now() + timeoutMs;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (pending.get(key) === cancel) pending.delete(key);
  };
  const run = (): void => {
    timer = null;
    if (attempt() || Date.now() >= deadline) {
      cancel();
      return;
    }
    timer = setTimeout(run, intervalMs);
  };
  pending.set(key, cancel);
  run();
  return cancel;
}
