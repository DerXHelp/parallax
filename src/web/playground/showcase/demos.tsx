import { useEffect, useState } from 'react';
import { LOCAL_HOST_ID } from '@shared/common';
import { retryUntil } from '@web/lib/retry-until';
import { currentOf } from '@web/lib/walkthrough';
import { AppShell } from '@web/shell/AppShell';
import { getSidebarMode, setSidebarMode } from '@web/shell/navigation/sidebar-view';
import { requestShell, type ShellRequest, type SidePanelTab } from '@web/shell/requests';
import { closeSidePanel, openSidePanel, setSidePanelFile } from '@web/shell/side-panel/state';
import { setSidebarWidth, sidebarWidth } from '@web/shell/sidebar-layout';
import { FeatureSlotsProvider } from '@web/shell/slots';
import {
  hasWalkthroughCandidates,
  startWalkthrough,
  stopWalkthrough,
  walkthroughNext,
} from '@web/shell/walkthrough/driver';
import { getSelectedSession, setSelectedSession } from '@web/state/selection';
import { clientStore } from '@web/state/store';
import { getWalkthrough } from '@web/state/walkthrough';
import { startScenario } from '../PlaygroundScenario';
import type { PlaygroundDemo } from '../types';
import { SHOWCASE_SESSION_KEYS } from './data';
import { SHOWCASE_FILE_PATHS } from './files';
import { SHOWCASE_SLOTS } from './slots';

/**
 * The README demos (WP-68, WP-118, WP-159, WP-160): the whole app over the showcase scenario, each with
 * its session selected and its side panel open (or a dialog – the full-text search, the schedules – or a
 * walk-through round); the
 * sidebar grouped by project and a little wider while mounted (the previous view comes back
 * afterwards). `data-showcase-ready` tells scripts/screenshots.ts that the scenario runs. Open them
 * with `#playground=showcase-overview&bare` (window-filling).
 */

interface Setup {
  select: string;
  panel: { tab: SidePanelTab; file?: string } | null;
  /**
   * Opens this window-wide dialog once it takes the request – the full-text search (WP-118, only once
   * the host is connected) or the schedules (WP-160).
   */
  dialog?: ShellRequest;
  /**
   * WP-159: starts a walk-through round once the list is there and goes on with "Weiter" from its
   * first session (the longest waiting one, set aside) to `select` – the next one by waiting time, so
   * the bar shows "2 von n" with Back enabled and the first unanswered question has the focus. Should
   * the round take another way, `select` is chosen by hand (it becomes the round's current one).
   */
  walkthrough?: boolean;
}

/** How long a dialog demo waits for the dialog to take its request (host state not there yet). */
const DIALOG_WAIT_MS = 10_000;
/** How long the questions demo waits for the round (summaries, the sidebar's driver). */
const WALKTHROUGH_WAIT_MS = 10_000;
/**
 * After arriving: the focused answer field shows its question in the transcript, which marks the row
 * for 2 s (`REVEAL_MARK_MS` of the transcript) – the shot waits until the mark is gone.
 */
const WALKTHROUGH_SETTLE_MS = 2500;
const DIALOG_RETRY_MS = 50;
/** Wider than the default 288 px: the German filter labels and the session titles fit. */
const SHOWCASE_SIDEBAR_WIDTH = 336;

function Showcase({ setup }: { setup: Setup }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const previousMode = getSidebarMode();
    const previousWidth = sidebarWidth();
    setSidebarMode('grouped');
    setSidebarWidth(SHOWCASE_SIDEBAR_WIDTH);
    const running = startScenario('showcase', { select: setup.select });
    const { panel, dialog, walkthrough } = setup;
    if (panel !== null) {
      if (panel.file !== undefined) {
        setSidePanelFile(setup.select, { path: panel.file, line: null, col: null });
      }
      openSidePanel(setup.select, panel.tab);
    }
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelRound: (() => void) | null = null;
    if (walkthrough === true) {
      let movedOn = false;
      cancelRound = retryUntil(
        'showcase-walkthrough',
        () => {
          if (!active) return true;
          const state = getWalkthrough();
          if (state.phase !== 'active') {
            const loaded = clientStore.getState().hosts[LOCAL_HOST_ID]?.summariesLoaded === true;
            if (loaded && hasWalkthroughCandidates()) startWalkthrough();
            return false;
          }
          const current = currentOf(state.round);
          if (current === setup.select) {
            timer = setTimeout(() => {
              timer = null;
              if (active) setReady(true);
            }, WALKTHROUGH_SETTLE_MS);
            return true;
          }
          // The round shows its first session (since a tick, so the window rendered it): "Weiter",
          // or – should that lead elsewhere – the showcase session by hand.
          if (current !== null && getSelectedSession() === current) {
            if (movedOn) setSelectedSession(setup.select);
            else walkthroughNext();
            movedOn = true;
          }
          return false;
        },
        { timeoutMs: WALKTHROUGH_WAIT_MS },
      );
    } else if (dialog === undefined) {
      queueMicrotask(() => {
        if (active) setReady(true);
      });
    } else {
      // The search takes the request only once a connected host searches contents.
      const started = Date.now();
      const tryOpen = () => {
        timer = null;
        if (!active) return;
        if (requestShell(dialog)) setReady(true);
        else if (Date.now() - started < DIALOG_WAIT_MS) timer = setTimeout(tryOpen, DIALOG_RETRY_MS);
      };
      tryOpen();
    }
    return () => {
      active = false;
      if (timer !== null) clearTimeout(timer);
      cancelRound?.();
      if (walkthrough === true) stopWalkthrough();
      closeSidePanel(setup.select);
      running.stop();
      setSidebarMode(previousMode);
      setSidebarWidth(previousWidth);
    };
  }, [setup]);
  return (
    <FeatureSlotsProvider slots={SHOWCASE_SLOTS}>
      <div className="h-full" data-showcase-ready={ready ? '' : undefined}>
        <AppShell />
      </div>
    </FeatureSlotsProvider>
  );
}

const OVERVIEW: Setup = { select: SHOWCASE_SESSION_KEYS.paypal, panel: null };
const PLAN: Setup = { select: SHOWCASE_SESSION_KEYS.rateLimit, panel: { tab: 'plan' } };
const FILES: Setup = {
  select: SHOWCASE_SESSION_KEYS.push,
  panel: { tab: 'file', file: SHOWCASE_FILE_PATHS.reminder },
};
const REVIEW: Setup = { select: SHOWCASE_SESSION_KEYS.filter, panel: { tab: 'changes' } };
const SEARCH: Setup = {
  select: SHOWCASE_SESSION_KEYS.paypal,
  panel: null,
  dialog: { kind: 'search.open', text: 'Zeitzone' },
};
const SCHEDULES: Setup = { select: SHOWCASE_SESSION_KEYS.paypal, panel: null, dialog: { kind: 'schedules' } };
const QUESTIONS: Setup = { select: SHOWCASE_SESSION_KEYS.attendance, panel: null, walkthrough: true };

export const showcaseDemos: readonly PlaygroundDemo[] = [
  {
    id: 'showcase-overview',
    title: 'Showcase – Overview: many sessions, PayPal session working (README)',
    description:
      'README screenshot 1: sidebar with every state and the filter, transcript with steps, diff, running Bash, to-dos.',
    render: () => <Showcase setup={OVERVIEW} />,
  },
  {
    id: 'showcase-plan',
    title: 'Showcase – Plan v2 waiting for approval, plan in the side panel (README)',
    description: 'README screenshot 2: plan decision in the bar, plan versions in the side panel.',
    render: () => <Showcase setup={PLAN} />,
  },
  {
    id: 'showcase-review',
    title: 'Showcase – Changes tab: session diff, review comments, git bar (README)',
    description:
      'README screenshot 3: worktree session, three changed files, an open and a sent comment, 2 commits to push.',
    render: () => <Showcase setup={REVIEW} />,
  },
  {
    id: 'showcase-files',
    title: 'Showcase – File viewer, side question, background agent (README)',
    description:
      'README screenshot 4: Dart file in the viewer, FileLinks, side question card, Explore agent.',
    render: () => <Showcase setup={FILES} />,
  },
  {
    id: 'showcase-search',
    title: 'Showcase – Full-text search over every session (README)',
    description: 'README screenshot 5: hits from four sessions, archived ones included.',
    render: () => <Showcase setup={SEARCH} />,
  },
  {
    id: 'showcase-questions',
    title: 'Showcase – Questions in text: card, marks, walk-through (README)',
    description:
      'README screenshot 6: the attendance session ended with questions in its text – the card at the message field, numbered marks, the sidebar line, the walk-through bar.',
    render: () => <Showcase setup={QUESTIONS} />,
  },
  {
    id: 'showcase-schedules',
    title: 'Showcase – Scheduled sessions: the dialog "Pläne", runs in the sidebar (README)',
    description:
      'README screenshot 7: four plans (weekly, every two hours, paused, a missed run), the sidebar line and the run badges.',
    render: () => <Showcase setup={SCHEDULES} />,
  },
];
