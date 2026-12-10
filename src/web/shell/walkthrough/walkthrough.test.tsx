/**
 * WP-159 §3.7 (ADR-313): the walk-through as UI – start (button, rail, Alt+Shift+N), the bar with
 * "n of m", Next/Back, arriving (decision bar, card "Questions in text", "Since you were last here" –
 * stub handlers of the registries), moving on after an own action and its exceptions, `/exit` in the
 * round, Alt+N in and outside the round, "All done", "Nothing to do", the sidebar line of "questions
 * in text" in its own tone. Runs against the FakeHost over the in-memory transport.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey, type DecisionId } from '@shared/common';
import type { SessionSummary } from '@shared/model';
import type { SessionSnapshot } from '@shared/protocol';
import {
  sampleDecisions,
  sampleDetail,
  sampleDraft,
  sampleHostState,
  sampleId,
  sampleSessionSnapshot,
  sampleStatusFacts,
  sampleSummary,
  sampleTime,
} from '@shared/samples';
import type { StatusFacts } from '@shared/status';
import { setLanguage } from '@web/i18n';
import { createHostConnection, registerConnection, unregisterConnection } from '@web/state/connection';
import { FakeHost } from '@web/state/fake-host';
import { getSelectedSession, setSelectedSession } from '@web/state/selection';
import { clientStore, resetClientStore } from '@web/state/store';
import { createMemoryTransport } from '@web/state/transport';
import { getWalkthrough, resetWalkthrough, setIncludeUnread } from '@web/state/walkthrough';
import { TooltipProvider } from '@web/ui/tooltip';
import { registerDecisionFocusHandler } from '../decision-focus';
import {
  getSidebarFilter,
  isArchiveView,
  resetSidebarView,
  setArchiveView,
  setSidebarFilter,
} from '../navigation/sidebar-view';
import { reportOwnAction } from '../own-actions';
import { PaneLayout } from '../PaneLayout';
import { registerShellRequestHandler, requestShell } from '../requests';
import { installShortcutListener } from '../shortcuts';
import { resetSidebarLayout } from '../sidebar-layout';
import { SidebarFrame } from '../SidebarFrame';
import { registerTextQuestionFocusHandler } from '../text-question-focus';
import { stopWalkthrough } from './driver';
import { WalkthroughBar } from './WalkthroughBar';

vi.setConfig({ testTimeout: 60_000 });

const entryOf = (n: number) => sampleId('en', n);
const keyOf = (n: number) => makeSessionKey(LOCAL_HOST_ID, entryOf(n));

const P = keyOf(1);
const Q = keyOf(2);
const U = keyOf(3);
const W = keyOf(4);
const DECISION_1: DecisionId = sampleId('dc', 11);
const DECISION_2: DecisionId = sampleId('dc', 12);

function summary(
  n: number,
  title: string,
  status: Partial<StatusFacts>,
  patch: Partial<SessionSummary> = {},
): SessionSummary {
  return sampleSummary({
    entryId: entryOf(n),
    title,
    lastActivityAt: sampleTime(100 - n),
    status: sampleStatusFacts(status),
    ...patch,
  });
}

function snapshot(n: number, patch: Partial<SessionSnapshot> = {}): SessionSnapshot {
  return sampleSessionSnapshot({
    entryId: entryOf(n),
    detail: sampleDetail({ entryId: entryOf(n) }),
    ...patch,
  });
}

const permission = (count: number) => ({
  ...sampleStatusFacts().decisions,
  permission: count,
  oldestKind: 'permission' as const,
  oldestAt: sampleTime(10),
});

interface Data {
  summaries: SessionSummary[];
  sessions: SessionSnapshot[];
}

function defaultData(options: { decisions?: number; draft?: boolean } = {}): Data {
  const count = options.decisions ?? 1;
  const decisions = [
    sampleDecisions.permission({ id: DECISION_1 }),
    sampleDecisions.permission({ id: DECISION_2 }),
  ].slice(0, count);
  return {
    summaries: [
      summary(1, 'Permission session', { decisions: permission(count) }),
      summary(
        2,
        'Questions session',
        { openTextQuestions: 2, lastTurn: { outcome: 'success', endedAt: sampleTime(20), durationMs: 1000 } },
        { textQuestionPreview: 'Should unread sessions be included?' },
      ),
      summary(3, 'Unread session', {
        unread: true,
        lastTurn: { outcome: 'success', endedAt: sampleTime(5), durationMs: 1000 },
      }),
      summary(4, 'Working session', { runState: 'working' }),
      summary(5, 'Archived session', { unread: true }, { archived: true }),
    ],
    sessions: [
      snapshot(1, {
        decisions,
        detail: sampleDetail({
          entryId: entryOf(1),
          draft: options.draft === true ? sampleDraft({ text: 'half written' }) : null,
        }),
      }),
      snapshot(2),
      snapshot(3),
      snapshot(4),
    ],
  };
}

let host: FakeHost | null = null;
const cleanups: (() => void)[] = [];
const originalWidth = window.innerWidth;

function setWindowWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true, writable: true });
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetWalkthrough();
  resetSidebarView();
  resetSidebarLayout();
  setWindowWidth(1280);
});

afterEach(() => {
  act(() => {
    stopWalkthrough();
    resetSidebarView();
    setLanguage('en');
  });
  for (const cleanup of cleanups.splice(0)) cleanup();
  unregisterConnection(LOCAL_HOST_ID);
  host?.dispose();
  host = null;
  resetClientStore();
  localStorage.clear();
  sessionStorage.clear();
  resetWalkthrough();
  resetSidebarLayout();
  setWindowWidth(originalWidth);
});

async function start(data: Data = defaultData(), select: string | null = W): Promise<FakeHost> {
  unregisterConnection(LOCAL_HOST_ID);
  resetClientStore();
  const transport = createMemoryTransport();
  const fake = new FakeHost({ transport, hostState: sampleHostState(), ...data });
  host = fake;
  const connection = createHostConnection({
    hostId: LOCAL_HOST_ID,
    store: clientStore,
    createTransport: () => transport,
    reload: () => undefined,
    reloadGuard: { read: () => null, write: () => undefined },
  });
  registerConnection(connection);
  connection.start();
  setSelectedSession(select, { updateHash: false });
  cleanups.push(installShortcutListener());
  render(
    <TooltipProvider>
      <div className="flex">
        <SidebarFrame />
        <main>
          <PaneLayout />
        </main>
      </div>
    </TooltipProvider>,
  );
  await waitFor(() => {
    expect(clientStore.getState().hosts[LOCAL_HOST_ID]?.summariesLoaded).toBe(true);
    expect(document.querySelector('[data-session-row]')).not.toBeNull();
  });
  return fake;
}

/** Stub handlers of the three arrival targets; returns what they were asked. */
function stubArrivals(): {
  decisions: [string, DecisionId][];
  questions: [string, string | null][];
  reveals: string[];
} {
  const calls = {
    decisions: [] as [string, DecisionId][],
    questions: [] as [string, string | null][],
    reveals: [] as string[],
  };
  cleanups.push(
    registerDecisionFocusHandler(P, (id) => {
      calls.decisions.push([P, id]);
      return true;
    }),
    registerTextQuestionFocusHandler(Q, (id) => {
      calls.questions.push([Q, id]);
      return true;
    }),
    registerShellRequestHandler('transcript.revealSinceLastVisit', (request) => {
      calls.reveals.push(request.sessionKey);
      return true;
    }),
  );
  return calls;
}

const START_LABEL = 'Go through – everything waiting, one after the other';

function bar(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-slot="walkthrough-bar"]');
}

function progress(): string {
  return document.querySelector('[data-slot="walkthrough-progress"]')?.textContent ?? '';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('walk-through (WP-159 §3.7)', () => {
  it('starts from "Go through": waiting first, then unread; Next and Back arrive with the focus', async () => {
    await start();
    const calls = stubArrivals();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: START_LABEL }));
    await waitFor(() => {
      expect(getSelectedSession()).toBe(P);
    });
    expect(within(bar() ?? document.body).getByText('Go through')).toBeTruthy();
    expect(progress()).toBe('1 of 3');
    await waitFor(() => {
      expect(calls.decisions).toEqual([[P, DECISION_1]]);
    });

    await user.click(screen.getByRole('button', { name: /^Next/ }));
    expect(getSelectedSession()).toBe(Q);
    expect(progress()).toBe('2 of 3');
    await waitFor(() => {
      expect(calls.questions).toEqual([[Q, null]]);
    });

    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(getSelectedSession()).toBe(P);
    expect(progress()).toBe('1 of 3');

    await user.click(screen.getByRole('button', { name: /^Next/ }));
    expect(getSelectedSession()).toBe(Q);
    await user.click(screen.getByRole('button', { name: /^Next/ }));
    expect(getSelectedSession()).toBe(U);
    expect(progress()).toBe('3 of 3');
    await waitFor(() => {
      expect(calls.reveals).toEqual([U]);
    });

    await user.click(screen.getByRole('button', { name: /^Next/ }));
    await waitFor(() => {
      expect(bar()?.dataset.state).toBe('finished');
    });
    expect(within(bar() ?? document.body).getByText('All done')).toBeTruthy();
    expect(getWalkthrough().phase).toBe('finished');
  });

  it('a set-aside session comes back once it changes; "Include unread" off leaves the unread out', async () => {
    const fake = await start();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: START_LABEL }));
    await user.click(screen.getByRole('button', { name: /^Next/ }));
    expect(getSelectedSession()).toBe(Q);
    act(() => {
      setIncludeUnread(false);
    });
    await waitFor(() => {
      expect(progress()).toBe('2 of 2');
    });
    // A new decision in P: it is back in the round (a new signature).
    act(() => {
      fake.patchSummary(entryOf(1), {}, { decisions: { ...permission(2), oldestAt: sampleTime(40) } });
    });
    await waitFor(() => {
      expect(progress()).toBe('2 of 3');
    });
    await user.click(screen.getByRole('button', { name: /^Next/ }));
    expect(getSelectedSession()).toBe(P);
  });

  it('resets the filter, the archive view and collapsed groups to reach the next session', async () => {
    await start();
    act(() => {
      setSidebarFilter({ status: 'working' });
    });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: START_LABEL }));
    expect(getSidebarFilter().status).toBe('all');
    expect(getSelectedSession()).toBe(P);
    // Grouped by folder (the default): collapse the group, show the archive – Next opens both again.
    const toggle = document.querySelector<HTMLElement>('[data-group-toggle]');
    expect(toggle).not.toBeNull();
    if (toggle !== null) await user.click(toggle);
    expect(document.querySelector('[data-group-toggle]')?.getAttribute('aria-expanded')).toBe('false');
    act(() => {
      setArchiveView(true);
    });
    await user.keyboard('{Alt>}n{/Alt}');
    expect(getSelectedSession()).toBe(Q);
    expect(isArchiveView()).toBe(false);
    await waitFor(() => {
      expect(document.querySelector('[data-group-toggle]')?.getAttribute('aria-expanded')).toBe('true');
    });
  });

  it('moves on by itself after an own action – not with a decision left, text in the field or while typing', async () => {
    await start(defaultData({ decisions: 2 }));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: START_LABEL }));
    expect(getSelectedSession()).toBe(P);
    await waitFor(() => {
      expect(clientStore.getState().sessions[P]?.view?.decisions).toHaveLength(2);
    });
    // One of two decisions answered: the other one keeps the round here.
    act(() => {
      reportOwnAction(P, 'decision', [DECISION_1]);
    });
    await sleep(500);
    expect(getSelectedSession()).toBe(P);
    // The second one answered (counted locally – the server still lists both): on to the next.
    act(() => {
      reportOwnAction(P, 'decision', [DECISION_2]);
    });
    await waitFor(() => {
      expect(getSelectedSession()).toBe(Q);
    });
    // Typing in a filled text field: no move, the hint instead.
    const field = document.createElement('input');
    field.value = 'typing';
    document.body.append(field);
    cleanups.push(() => {
      field.remove();
    });
    field.focus();
    act(() => {
      reportOwnAction(Q, 'message');
    });
    await waitFor(() => {
      expect(document.querySelector('[data-slot="walkthrough-hint"]')?.textContent).toBe('Next with Alt+N');
    });
    expect(getSelectedSession()).toBe(Q);
    // An action in another session does nothing.
    act(() => {
      reportOwnAction(U, 'message');
    });
    await sleep(400);
    expect(getSelectedSession()).toBe(Q);
  });

  it('text in the message field (the draft in the store): "Next with Alt+N" instead of moving on', async () => {
    await start(defaultData({ draft: true }));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: START_LABEL }));
    await waitFor(() => {
      expect(clientStore.getState().sessions[P]?.view?.detail.draft?.text).toBe('half written');
    });
    act(() => {
      reportOwnAction(P, 'decision', [DECISION_1]);
    });
    await waitFor(
      () => {
        expect(document.querySelector('[data-slot="walkthrough-hint"]')).not.toBeNull();
      },
      { timeout: 4000 },
    );
    expect(getSelectedSession()).toBe(P);
    await user.keyboard('{Alt>}n{/Alt}');
    expect(getSelectedSession()).toBe(Q);
    expect(document.querySelector('[data-slot="walkthrough-hint"]')).toBeNull();
  });

  it('/exit in the round archives and opens the next session of the round', async () => {
    await start();
    const calls = stubArrivals();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: START_LABEL }));
    expect(getSelectedSession()).toBe(P);
    act(() => {
      requestShell({ kind: 'session.exit', sessionKey: P });
    });
    await waitFor(() => {
      expect(getSelectedSession()).toBe(Q);
    });
    expect(clientStore.getState().hosts[LOCAL_HOST_ID]?.summaries[entryOf(1)]?.archived).toBe(true);
    await waitFor(() => {
      expect(calls.questions).toEqual([[Q, null]]);
    });
    expect(progress()).toBe('2 of 3');
  });

  it('a waiting session chosen by hand becomes the current one; another one leaves the round as it is', async () => {
    await start();
    const user = userEvent.setup();
    await user.keyboard('{Alt>}{Shift>}n{/Shift}{/Alt}');
    expect(getSelectedSession()).toBe(P);
    act(() => {
      setSelectedSession(W, { updateHash: false });
    });
    // W is not part of the round: an own action there does not move on.
    act(() => {
      reportOwnAction(W, 'message');
    });
    await sleep(400);
    expect(getSelectedSession()).toBe(W);
    expect(progress()).toBe('1 of 3');
    act(() => {
      setSelectedSession(U, { updateHash: false });
    });
    // U joins the history; P was left without being set aside and still counts as to come.
    await waitFor(() => {
      expect(progress()).toBe('2 of 4');
    });
    // Next goes on with the round: P was left without being set aside.
    await user.keyboard('{Alt>}n{/Alt}');
    expect(getSelectedSession()).toBe(P);
  });

  it('Alt+N outside the round counts "questions in text"; the row line in its own tone', async () => {
    await start(defaultData(), P);
    const user = userEvent.setup();
    const waiting = document.querySelector('[data-filter="waiting"] [data-slot="filter-count"]');
    expect(waiting?.textContent).toBe('2');
    await user.keyboard('{Alt>}n{/Alt}');
    expect(getSelectedSession()).toBe(Q);
    expect(getWalkthrough().phase).toBe('off');
    expect(bar()).toBeNull();
    const line = document
      .querySelector<HTMLElement>(`[data-session-row="${Q}"]`)
      ?.closest('li')
      ?.querySelector<HTMLElement>('[data-slot="session-line"]');
    expect(line?.dataset.line).toBe('text-questions');
    expect(line?.textContent).toContain('2 questions in text: Should unread sessions be included?');
    expect(line?.className).toContain('text-status-text-questions');
    expect(line?.className).not.toContain('text-status-waiting');
  });

  it('nothing open: "Nothing to do" and no round; the rail starts one in a narrow window', async () => {
    await start({
      summaries: [summary(4, 'Working session', { runState: 'working' })],
      sessions: [snapshot(4)],
    });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: START_LABEL }));
    expect(getWalkthrough().phase).toBe('off');
    expect(clientStore.getState().notices.map((notice) => notice.content)).toContainEqual({
      text: 'walkthrough.nothing',
    });
    act(() => {
      host?.patchSummary(entryOf(4), {}, { runState: 'idle', unread: true });
    });
    setWindowWidth(800);
    const rail = await waitFor(() => {
      const button = document.querySelector<HTMLElement>('[data-action="rail-walkthrough-start"]');
      expect(button).not.toBeNull();
      return button;
    });
    if (rail !== null) await user.click(rail);
    expect(getSelectedSession()).toBe(W);
    expect(getWalkthrough().phase).toBe('active');
  });

  it('the bar shows only in the pane of the selected session; ✕ ends the round', async () => {
    await start();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: START_LABEL }));
    const other = render(<WalkthroughBar sessionKey={Q} />);
    expect(other.container.querySelector('[data-slot="walkthrough-bar"]')).toBeNull();
    other.unmount();
    await user.click(screen.getByRole('button', { name: 'End the walk-through' }));
    expect(bar()).toBeNull();
    expect(getWalkthrough().phase).toBe('off');
  });

  it('German texts', async () => {
    await start();
    act(() => {
      setLanguage('de');
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Durchgehen – alles Wartende nacheinander' }));
    await waitFor(() => {
      expect(progress()).toBe('1 von 3');
    });
    expect(screen.getByRole('button', { name: 'Zurück' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Weiter/ })).toBeTruthy();
  });
});
