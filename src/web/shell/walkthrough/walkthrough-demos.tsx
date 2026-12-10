import { useEffect, type ReactNode } from 'react';
import { LOCAL_HOST_ID } from '@shared/common';
import { NAVIGATION_ENTRIES } from '@web/playground/navigation-scenario';
import { startScenario } from '@web/playground/PlaygroundScenario';
import type { PlaygroundDemo } from '@web/playground/types';
import { retryUntil } from '@web/lib/retry-until';
import { clientStore } from '@web/state/store';
import { AppShell } from '../AppShell';
import { hasWalkthroughCandidates, startWalkthrough, stopWalkthrough } from './driver';

/**
 * Playground demo of the walk-through (WP-159 §3.7, `durchgehen`): the navigation scenario with one
 * session that ended with "questions in text" (sidebar line in its own tone); the round starts as soon
 * as the list is there – bar "Go through · 1 of n", Next/Back, the menu "Include unread". To be listed
 * in `playground/demos.tsx` (`...walkthroughDemos`).
 */
function WalkthroughScenario({ children }: { children: ReactNode }) {
  useEffect(() => {
    const running = startScenario('navigation');
    const at = new Date(Date.now() - 6 * 60_000).toISOString();
    running.host.patchSummary(
      NAVIGATION_ENTRIES.landing,
      { textQuestionPreview: 'Should the hero keep the old tagline?' },
      { openTextQuestions: 3, lastTurn: { outcome: 'success', endedAt: at, durationMs: 42_000 } },
    );
    const cancel = retryUntil(
      'walkthrough-demo',
      () =>
        clientStore.getState().hosts[LOCAL_HOST_ID]?.summariesLoaded === true &&
        hasWalkthroughCandidates() &&
        startWalkthrough(),
      { timeoutMs: 5000 },
    );
    return () => {
      cancel();
      stopWalkthrough();
      running.stop();
    };
  }, []);
  return children;
}

export const walkthroughDemos: readonly PlaygroundDemo[] = [
  {
    id: 'shell-walkthrough',
    title: 'Walk-through – one round through everything waiting (WP-159, durchgehen)',
    description:
      'Waiting sessions first (longest waiting first), then unread ones; Alt+N moves on, Alt+Shift+N starts again.',
    render: () => (
      <WalkthroughScenario>
        <AppShell />
      </WalkthroughScenario>
    ),
  },
];
