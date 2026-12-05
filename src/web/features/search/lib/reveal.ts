import { requestShell, type ShellRequestOf } from '@web/shell/requests';

/**
 * The jump to a hit (WP-115): the dialog selects the session, then asks for `revealItem` – WP-151: for a
 * plan hit `openPlan` (the plan tab at the hit's version). The transcript (or the decision bar) of that
 * session mounts a moment later (React render, lazy chunk), so the request is repeated until a handler
 * takes it – at most `REVEAL_TIMEOUT_MS`. A newer jump cancels an older one that is still waiting.
 */

export const REVEAL_RETRY_MS = 100;
export const REVEAL_TIMEOUT_MS = 10_000;

export type HitRequest = ShellRequestOf<'revealItem'> | ShellRequestOf<'openPlan'>;

let cancelPending: (() => void) | null = null;

/** Stops a jump that still waits for its handler (tests; a new jump does it itself). */
export function cancelPendingReveal(): void {
  cancelPending?.();
}

export function revealSearchHit(
  request: HitRequest,
  send: (request: HitRequest) => boolean = requestShell,
): void {
  cancelPendingReveal();
  if (send(request)) return;
  const started = Date.now();
  const timer = setInterval(() => {
    if (send(request) || Date.now() - started >= REVEAL_TIMEOUT_MS) cancel();
  }, REVEAL_RETRY_MS);
  const cancel = () => {
    clearInterval(timer);
    if (cancelPending === cancel) cancelPending = null;
  };
  cancelPending = cancel;
}
