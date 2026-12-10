import { useEffect, useEffectEvent } from 'react';
import type { DecisionId } from '@shared/common';

/**
 * WP-159 (ADR-313): the user acted in a session – answered a decision (`decision`, with the ids it
 * resolved) or sent a message (`message`, also the answers of "Questions in text"). The walk-through
 * (shell/walkthrough) listens and moves on; it never reads the decision bar's own state. Reported by
 * features/decisions and features/composer after the server accepted the action.
 */
export type OwnActionKind = 'decision' | 'message';

export interface OwnAction {
  sessionKey: string;
  kind: OwnActionKind;
  /** For `decision`: the decisions just answered (already resolved locally). */
  decisionIds: readonly DecisionId[];
}

export type OwnActionListener = (action: OwnAction) => void;

const listeners = new Set<OwnActionListener>();

export function reportOwnAction(
  sessionKey: string,
  kind: OwnActionKind,
  decisionIds: readonly DecisionId[] = [],
): void {
  const action: OwnAction = { sessionKey, kind, decisionIds };
  for (const listener of [...listeners]) listener(action);
}

export function subscribeOwnActions(listener: OwnActionListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Hook form: listens while the component is mounted. */
export function useOwnActions(listener: OwnActionListener): void {
  const run = useEffectEvent((action: OwnAction) => {
    listener(action);
  });
  useEffect(
    () =>
      subscribeOwnActions((action) => {
        run(action);
      }),
    [],
  );
}
