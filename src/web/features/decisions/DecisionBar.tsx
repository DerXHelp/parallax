import { memo, useEffect, useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import type { DecisionId } from '@shared/common';
import type { Decision } from '@shared/model';
import { useT, type t as translateFn } from '@web/i18n';
import { useDecisionFocusHandler } from '@web/shell/decision-focus';
import { requestShell, useShellRequestHandler } from '@web/shell/requests';
import { useDecisions } from '@web/state/hooks';
import { showErrorNotice } from '@web/state/notices';
import { DecisionView } from './components/DecisionView';
import { QueueMenu } from './components/QueueMenu';
import { focusAfterAnswer, isFocusLost } from './lib/focus-next';
import { failsBeforeResolving } from './lib/respond';
import { useResolvedElsewhereNotices } from './lib/use-resolved-notices';
import {
  clearFreshContextError,
  isLocalResolution,
  openPlanVersion,
  pickDisplayedDecision,
  selectDecision,
  useFreshContextError,
  useSelectedDecisionId,
} from './state/bar-store';
import { useDropResolvedDrafts } from './state/decision-drafts';

function announcement(decision: Decision | null, t: typeof translateFn): string {
  if (decision === null) return '';
  if (decision.state === 'expired') return t('decisions.bar.announce.expired');
  switch (decision.kind) {
    case 'permission':
      return t('decisions.bar.announce.permission', {
        title: decision.title ?? decision.displayName ?? decision.toolName,
      });
    case 'question':
      return t('decisions.bar.announce.question');
    case 'plan':
      return t('decisions.bar.announce.plan', { version: decision.version });
    case 'elicitation':
      return t('decisions.elicitation.announce', { server: decision.displayName ?? decision.serverName });
  }
}

/**
 * A failed "fresh context" answer whose card is gone (WP-56): the start of the new conversation
 * failed after the server had closed the decision, so the card cannot show it – a notice does
 * (the session's error status and transcript line come from the server). Errors the server checks
 * before closing (SESSION_BUSY …) stay with their card and are only dropped.
 */
function useOrphanedFreshContextError(sessionKey: string, decisions: readonly Decision[]): void {
  const failure = useFreshContextError(sessionKey);
  useEffect(() => {
    if (failure === null || decisions.some((decision) => decision.id === failure.decisionId)) return;
    clearFreshContextError(sessionKey);
    if (failsBeforeResolving(failure.error.code)) return;
    showErrorNotice(failure.error, { sessionKey, id: `decisions.fresh.${failure.decisionId}` });
  }, [decisions, failure, sessionKey]);
}

function findCard(root: HTMLElement | null, decisionId: DecisionId): HTMLElement | null {
  if (root === null) return null;
  for (const card of root.querySelectorAll<HTMLElement>('[data-decision-id]')) {
    if (card.dataset.decisionId === decisionId) return card;
  }
  return null;
}

/**
 * Slot `DecisionBar` (Plan "Plan-Modus & Plan-Freigabe", Review A.6): a narrow, docked,
 * NON-modal bar above the composer. It shows the oldest open decision (or the one picked from
 * "+n more") as the ONLY operable card of the session (architecture §2.3e) and names who asks.
 * Nothing here ever takes the focus by itself: a new decision is announced politely
 * (`role="status"`), the focus moves into the bar only through "Go to decision"
 * (`useDecisionFocusHandler`) or the user's own clicks. WP-167: when the card the user worked in goes
 * away and the focus with it, the next waiting decision's card gets it (never one of its buttons, its arm
 * delay stays), else the message field (`lib/focus-next.ts`).
 */
export const DecisionBar = memo(function DecisionBar({ sessionKey }: { sessionKey: string }) {
  const t = useT();
  const decisions = useDecisions(sessionKey);
  const selectedId = useSelectedDecisionId(sessionKey);
  const displayed = pickDisplayedDecision(decisions, selectedId);
  // WP-151: a plan hit of the search – the plan tab shows its version (`openPlanVersion`) and opens; until
  // the side panel of the session is mounted the request stays unhandled (the search asks again).
  useShellRequestHandler('openPlan', (request) => {
    if (request.sessionKey !== sessionKey) return false;
    openPlanVersion(sessionKey, request.version);
    return requestShell({ kind: 'sidePanel', sessionKey, tab: 'plan' });
  });
  const rootRef = useRef<HTMLElement>(null);
  /** The user is working inside the bar (pointer/keys there, focus not moved elsewhere). */
  const interacting = useRef(false);

  useResolvedElsewhereNotices(sessionKey, decisions);
  useOrphanedFreshContextError(sessionKey, decisions);
  useDropResolvedDrafts(sessionKey, decisions);

  useDecisionFocusHandler(sessionKey, (decisionId) => {
    if (!decisions.some((decision) => decision.id === decisionId)) return false;
    flushSync(() => {
      selectDecision(sessionKey, decisionId);
    });
    const card = findCard(rootRef.current, decisionId);
    if (card === null) return false;
    card.focus();
    card.scrollIntoView({ block: 'nearest' });
    return true;
  });

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const root = rootRef.current;
      if (root === null || !(event.target instanceof Node) || !root.contains(event.target)) {
        interacting.current = false;
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, []);

  const displayedId = displayed?.id ?? null;
  const shown = useRef<{ sessionKey: string; id: DecisionId | null } | null>(null);
  useLayoutEffect(() => {
    const previous = shown.current;
    shown.current = { sessionKey, id: displayedId };
    if (previous?.sessionKey !== sessionKey || previous.id === null) return;
    // The shown decision went away: the user worked in its card, or answered it in this window (the plan
    // tab's "Keep planning"). Never move a focus that is somewhere else.
    const worked = interacting.current || isLocalResolution(previous.id);
    interacting.current = false;
    if (worked && isFocusLost()) focusAfterAnswer(sessionKey, displayedId);
  }, [displayedId, sessionKey]);

  const pick = (decisionId: DecisionId) => {
    flushSync(() => {
      selectDecision(sessionKey, decisionId);
    });
    findCard(rootRef.current, decisionId)?.focus();
  };

  return (
    <>
      <div role="status" aria-live="polite" className="sr-only">
        {announcement(displayed, t)}
      </div>
      {displayed === null ? null : (
        <section
          ref={rootRef}
          data-slot="decision-bar"
          aria-label={t('decisions.bar.label')}
          tabIndex={-1}
          // As wide as the transcript's rows (WP-167).
          className="focus-visible:ring-ring mx-auto w-full max-w-4xl rounded-md px-4 pb-2 outline-none focus-visible:ring-2 focus-visible:ring-inset"
          onPointerDownCapture={() => {
            interacting.current = true;
          }}
          onKeyDownCapture={() => {
            interacting.current = true;
          }}
          onFocusCapture={() => {
            interacting.current = true;
          }}
          onBlurCapture={(event) => {
            const next = event.relatedTarget;
            // Focus moved to another element: the user left the bar (null = nowhere, keep it).
            if (next instanceof Node && !event.currentTarget.contains(next)) interacting.current = false;
          }}
        >
          <DecisionView
            key={displayed.id}
            sessionKey={sessionKey}
            decision={displayed}
            headerExtra={
              decisions.length > 1 ? (
                <QueueMenu decisions={decisions} displayedId={displayed.id} onPick={pick} />
              ) : null
            }
          />
        </section>
      )}
    </>
  );
});
