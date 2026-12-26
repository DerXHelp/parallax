/** WP-164 (ADR-325): presentation mode in the shell – mark a project, Alt+Shift+P, line, pane, menu. */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey } from '@shared/common';
import type { CommandOf } from '@shared/protocol';
import { NAVIGATION_ENTRIES } from '@web/playground/navigation-scenario';
import { startScenario, type RunningScenario } from '@web/playground/PlaygroundScenario';
import { setSelectedSession } from '@web/state/selection';
import { resetClientStore } from '@web/state/store';
import { AppShell } from '../AppShell';
import { installShortcutListener } from '../shortcuts';
import { getCollapsedGroups, resetSidebarView, setGroupCollapsed, setSidebarMode } from './sidebar-view';

vi.setConfig({ testTimeout: 60_000 });

const MIGRATION = makeSessionKey(LOCAL_HOST_ID, NAVIGATION_ENTRIES.migration);
const PROJECT = 'D:\\work\\db\\migrations';

let running: RunningScenario | null = null;
const cleanups: (() => void)[] = [];

afterEach(() => {
  act(() => {
    resetSidebarView();
    setSidebarMode('flat');
  });
  running?.stop();
  running = null;
  for (const cleanup of cleanups.splice(0)) cleanup();
  resetClientStore();
  window.history.replaceState(null, '', '/');
});

async function start(): Promise<RunningScenario> {
  const scenario = startScenario('navigation');
  running = scenario;
  // Folder groups and their menu need the WP-110 features of this computer.
  act(() => {
    scenario.host.setHostState({
      ...scenario.host.hostState,
      features: { ...scenario.host.hostState.features, search: true, overview: true },
    });
  });
  cleanups.push(installShortcutListener());
  render(<AppShell />);
  const nav = await screen.findByRole('navigation', { name: 'Sessions' });
  await within(nav).findByText('Landing page copy');
  return scenario;
}

function nav(): HTMLElement {
  return screen.getByRole('navigation', { name: 'Sessions' });
}

function updates(scenario: RunningScenario): CommandOf<'settings.update'>[] {
  return scenario.host.commands.filter(
    (cmd): cmd is CommandOf<'settings.update'> => cmd.name === 'settings.update',
  );
}

function line(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-slot="presentation-line"]');
}

describe('presentation mode (WP-164)', () => {
  it('marks a project; Alt+Shift+P hides its sessions and pane, counts the waiting one; "End" shows them again', async () => {
    const scenario = await start();
    const user = userEvent.setup();
    act(() => {
      setSidebarMode('grouped');
    });
    const group = await within(nav()).findByRole('group', { name: `Project ${PROJECT}` });
    const header = group.querySelector<HTMLElement>('[data-group-toggle]');
    if (header === null) throw new Error('group header missing');
    fireEvent.contextMenu(header);
    await user.click(
      within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Hide while presenting' }),
    );
    await waitFor(() => {
      expect(updates(scenario)).toHaveLength(1);
    });
    expect(updates(scenario)[0]?.patch.presentation).toEqual({
      active: false,
      hiddenProjects: [{ hostId: LOCAL_HOST_ID, path: PROJECT }],
    });
    // Marked, but shown while the mode is off.
    await waitFor(() => {
      expect(group.querySelector('[data-slot="group-presentation-hidden"]')).not.toBeNull();
    });
    expect(line()).toBeNull();
    act(() => {
      setSelectedSession(MIGRATION);
    });
    // WP-167: collapsed before – and still collapsed after the mode was on.
    const groupKey = header.dataset.groupToggle ?? '';
    act(() => {
      setGroupCollapsed(groupKey, true);
    });

    fireEvent.keyDown(document.body, { key: 'P', code: 'KeyP', altKey: true, shiftKey: true });
    await waitFor(() => {
      expect(updates(scenario).at(-1)?.patch.presentation?.active).toBe(true);
    });
    const groupKeys = () =>
      [...nav().querySelectorAll<HTMLElement>('[data-group-toggle]')].map((toggle) => toggle.textContent);
    await waitFor(() => {
      expect(groupKeys().some((text) => text.includes('migrations'))).toBe(false);
    });
    expect(groupKeys().length).toBeGreaterThan(0);
    expect(nav().querySelector(`[data-session-row="${MIGRATION}"]`)).toBeNull();
    expect(nav().textContent).not.toContain('Database migration plan');
    const shown = line();
    expect(shown?.textContent).toContain('Presentation mode');
    expect(shown?.textContent).toContain('1 hidden session waiting');
    // The selected session of the hidden project: a placeholder without its title.
    expect(document.querySelector('[data-slot="session-hidden"]')?.textContent).toContain(
      'Hidden while presenting.',
    );
    expect(document.body.textContent).not.toContain('Database migration plan');

    await user.click(within(shown ?? document.body).getByRole('button', { name: 'End' }));
    await waitFor(() => {
      expect(line()).toBeNull();
    });
    expect(updates(scenario).at(-1)?.patch.presentation?.active).toBe(false);
    expect(await within(nav()).findByRole('group', { name: `Project ${PROJECT}` })).toBeTruthy();
    expect(getCollapsedGroups().has(groupKey)).toBe(true);
  });

  it('the settings menu turns it on and shows the shortcut; without marks the line says so', async () => {
    const scenario = await start();
    const user = userEvent.setup();
    await user.click(screen.getAllByRole('button', { name: 'Settings' })[0] ?? document.body);
    const item = await screen.findByRole('menuitemcheckbox', { name: /Presentation mode/ });
    expect(item.getAttribute('aria-checked')).toBe('false');
    expect(item.textContent).toContain('Alt+Shift+P');
    await user.click(item);
    await waitFor(() => {
      expect(updates(scenario).at(-1)?.patch.presentation?.active).toBe(true);
    });
    await waitFor(() => {
      expect(line()?.textContent).toContain('no project marked');
    });
  });
});
