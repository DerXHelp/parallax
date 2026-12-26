/** WP-167: opening a session moves the focus to where the user goes on – and only then. */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey, parseSessionKey } from '@shared/common';
import { NAVIGATION_ENTRIES, NAVIGATION_SESSION_KEYS } from '@web/playground/navigation-scenario';
import { startScenario, type RunningScenario } from '@web/playground/PlaygroundScenario';
import { useDecisions } from '@web/state/hooks';
import { getSelectedSession } from '@web/state/selection';
import { resetClientStore } from '@web/state/store';
import { AppShell } from './AppShell';
import { focusSession } from './composer-focus';
import { closeNewSession } from './NewSessionDialog';
import { resetSidebarView, setSidebarMode } from './navigation/sidebar-view';
import { installShortcutListener } from './shortcuts';
import { FeatureSlotsProvider, type FeatureSlots } from './slots';

vi.setConfig({ testTimeout: 60_000 });

const KEYS = {
  release: makeSessionKey(LOCAL_HOST_ID, NAVIGATION_ENTRIES.release),
  colors: makeSessionKey(LOCAL_HOST_ID, NAVIGATION_ENTRIES.colors),
  ...NAVIGATION_SESSION_KEYS,
};

function TestComposer({ sessionKey }: { sessionKey: string }) {
  return <textarea aria-label="Message" data-composer={sessionKey} />;
}

function TestDecisionBar({ sessionKey }: { sessionKey: string }) {
  return useDecisions(sessionKey).map((decision) => (
    <div key={decision.id} data-decision-id={decision.id} tabIndex={-1} />
  ));
}

let running: RunningScenario | null = null;
const cleanups: (() => void)[] = [];

afterEach(() => {
  act(() => {
    closeNewSession();
    resetSidebarView();
    setSidebarMode('flat');
  });
  running?.stop();
  running = null;
  for (const cleanup of cleanups.splice(0)) cleanup();
  resetClientStore();
  window.history.replaceState(null, '', '/');
});

async function start(slots: Partial<FeatureSlots> = {}): Promise<RunningScenario> {
  running = startScenario('navigation');
  cleanups.push(installShortcutListener());
  render(
    <FeatureSlotsProvider slots={{ Composer: TestComposer, DecisionBar: TestDecisionBar, ...slots }}>
      <AppShell />
    </FeatureSlotsProvider>,
  );
  act(() => {
    setSidebarMode('flat');
  });
  await screen.findByRole('heading', { level: 1 });
  return running;
}

function row(sessionKey: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-session-row="${sessionKey}"]`);
  if (element === null) throw new Error(`row ${sessionKey} missing`);
  return element;
}

async function expectComposer(sessionKey: string): Promise<void> {
  await waitFor(() => {
    expect(document.activeElement?.getAttribute('data-composer')).toBe(sessionKey);
  });
}

describe('opening a session moves the focus into it (WP-167)', () => {
  it('a click and Enter on a row: the message field; the arrows only move through the list', async () => {
    await start();
    const user = userEvent.setup();
    await user.click(row(KEYS.release));
    await expectComposer(KEYS.release);

    act(() => {
      row(KEYS.release).focus();
    });
    await user.keyboard('{ArrowDown}');
    const next = document.activeElement?.getAttribute('data-session-row') ?? '';
    expect(next).not.toBe('');
    expect(getSelectedSession()).toBe(KEYS.release);
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(getSelectedSession()).toBe(next);
    });
    await waitFor(() => {
      expect(document.activeElement?.closest('[data-session-key]')?.getAttribute('data-session-key')).toBe(
        next,
      );
    });
  });

  it('Alt+1…9 and Alt+N: the message field, but an open decision goes first', async () => {
    const scenario = await start();
    // The colour question is open in this session; its card is what the user answers.
    fireEvent.keyDown(document.body, { key: 'n', code: 'KeyN', altKey: true });
    const waiting = getSelectedSession();
    const entryId = parseSessionKey(waiting ?? '')?.entryId;
    const summary = entryId === undefined ? undefined : scenario.host.summaries.get(entryId);
    expect(summary?.status.decisions.oldestKind).not.toBeNull();
    await waitFor(
      () => {
        const active = document.activeElement;
        expect(active?.closest('[data-session-key]')?.getAttribute('data-session-key')).toBe(waiting);
        const cards = document.querySelectorAll('[data-decision-id]').length;
        expect(active?.hasAttribute(cards > 0 ? 'data-decision-id' : 'data-composer')).toBe(true);
      },
      { timeout: 4000 },
    );

    fireEvent.keyDown(document.body, { key: '1', code: 'Digit1', altKey: true });
    const first = getSelectedSession();
    await waitFor(
      () => {
        expect(document.activeElement?.closest('[data-session-key]')?.getAttribute('data-session-key')).toBe(
          first,
        );
      },
      { timeout: 4000 },
    );
  });

  it('waits for a message field that appears later', async () => {
    let show: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      show = resolve;
    });
    const { lazy, Suspense } = await import('react');
    const Late = lazy(async () => {
      await gate;
      return { default: TestComposer };
    });
    await start({
      Composer: ({ sessionKey }) => (
        <Suspense fallback={null}>
          <Late sessionKey={sessionKey} />
        </Suspense>
      ),
    });
    await userEvent.setup().click(row(KEYS.release));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(document.activeElement?.hasAttribute('data-composer')).toBe(false);
    await act(async () => {
      show?.();
      await gate;
    });
    await expectComposer(KEYS.release);
  });

  it('gives up as soon as the user is somewhere else', async () => {
    let mounted = false;
    await start({
      Composer: ({ sessionKey }) => (mounted ? <TestComposer sessionKey={sessionKey} /> : null),
    });
    const user = userEvent.setup();
    await user.click(row(KEYS.release));
    const other = screen.getByRole('button', { name: 'New session' });
    act(() => {
      other.focus();
    });
    mounted = true;
    await new Promise((resolve) => setTimeout(resolve, 1800));
    expect(document.activeElement).toBe(other);
  });

  it('an archived session without a message field: the pane', async () => {
    await start({ Composer: () => null });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Archive (2)' }));
    const archived = await waitFor(() => {
      const nav = screen.getByRole('navigation', { name: 'Sessions' });
      const element = nav.querySelector<HTMLElement>('[data-session-row]');
      if (nav.dataset.view !== 'archive' || element === null) throw new Error('archive not shown');
      return element;
    });
    await user.click(archived);
    await waitFor(() => {
      expect(document.activeElement?.getAttribute('data-session-key')).toBe(archived.dataset.sessionRow);
    });
  });

  it('a request for a session that is not shown does nothing', async () => {
    await start();
    const before = document.activeElement;
    focusSession(KEYS.release);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(document.activeElement).toBe(before);
  });
});

describe('new shortcuts (WP-167)', () => {
  it('Alt+C opens "New session", Alt+I goes to the message field of the selected session', async () => {
    await start();
    fireEvent.keyDown(document.body, { key: 'i', code: 'KeyI', altKey: true });
    await expectComposer(KEYS.auth);
    // Also while typing.
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'c', code: 'KeyC', altKey: true });
    const dialog = await screen.findByRole('dialog', { name: 'New session' });
    expect(within(dialog).getByLabelText('Project folder')).toBeTruthy();
  });
});
