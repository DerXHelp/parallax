import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey } from '@shared/common';
import { sampleFolderIcon } from '@shared/samples';
import { NAVIGATION_ENTRIES } from '@web/playground/navigation-scenario';
import type { RunningScenario } from '@web/playground/PlaygroundScenario';
import { STORAGE_KEYS } from '@web/lib/storage';
import { setSelectedSession } from '@web/state/selection';
import { resetClientStore } from '@web/state/store';
import { closeNewSession } from '../NewSessionDialog';
import { resetSidebarView, setSidebarMode } from '../navigation/sidebar-view';
import { installShortcutListener } from '../shortcuts';
import { resetQuickStart } from './quick-start';
import { commandsOf, iconOf, nav, startShell, tiles, type FavoritesOptions } from './testing';

/**
 * WP-128 (ADR-269): a folder with only a look shows it wherever the folder shows – group header, row,
 * header – but has no tile in the bar and no quick start; "Folder icon…" in the menus gives one.
 */

vi.setConfig({ testTimeout: 60_000 });

const SCRAPER = sampleFolderIcon({ path: 'D:\\work\\scraper', name: 'Crawler', symbol: 'bug', color: 'red' });
const INFRA = 'D:\\work\\infra';
const KEYS = { scraper: makeSessionKey(LOCAL_HOST_ID, NAVIGATION_ENTRIES.scraper) };
const LOOKS: FavoritesOptions = { features: { folderIcons: true }, folderIcons: [SCRAPER] };

let running: RunningScenario | null = null;
const cleanups: (() => void)[] = [];

beforeEach(() => {
  window.localStorage.setItem(STORAGE_KEYS.sidebarMode, 'grouped');
  resetSidebarView();
});

afterEach(() => {
  act(() => {
    closeNewSession();
    resetSidebarView();
    setSidebarMode('grouped');
  });
  resetQuickStart();
  running?.stop();
  running = null;
  for (const cleanup of cleanups.splice(0)) cleanup();
  resetClientStore();
  window.history.replaceState(null, '', '/');
});

async function start(options: FavoritesOptions = LOOKS): Promise<RunningScenario> {
  running = await startShell(options);
  cleanups.push(installShortcutListener());
  return running;
}

async function group(name: string): Promise<HTMLElement> {
  return within(nav()).findByRole('group', { name: `Project ${name}` });
}

async function header(name: string): Promise<HTMLElement> {
  const element = (await group(name)).querySelector<HTMLElement>('[data-group-toggle]');
  if (element === null) throw new Error(`header ${name} missing`);
  return element;
}

describe('a folder with only a look', () => {
  it('shows icon and name in its group, but no tile in the bar', async () => {
    await start();
    const crawler = await group('Crawler');
    expect(iconOf(crawler.querySelector('[data-group-toggle]'))).toBe('bug/red');
    const name = crawler.querySelector<HTMLElement>('[data-slot="group-favorite"]');
    expect(name?.textContent).toBe('Crawler');
    expect(name?.dataset.pinned).toBeUndefined();
    expect(tiles()).toHaveLength(3);
    expect(tiles().map((tile) => tile.getAttribute('aria-label') ?? '')).not.toContain('New session in Crawler');
  });

  it('its "+" asks as before – no quick start', async () => {
    const scenario = await start();
    await userEvent
      .setup()
      .click(within(await group('Crawler')).getByRole('button', { name: /^New session in this project/ }));
    expect(await screen.findByRole('dialog', { name: 'New session' })).toBeTruthy();
    expect(commandsOf(scenario.host, 'session.create')).toEqual([]);
  });

  it('the header of its session shows the look and names the folder, not a favorite', async () => {
    await start();
    act(() => {
      setSelectedSession(KEYS.scraper);
    });
    const bar = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('[data-slot="session-bar"]');
      if (element === null) throw new Error('header missing');
      expect(iconOf(element)).toBe('bug/red');
      return element;
    });
    expect(within(bar).getByText('Folder Crawler')).toBeTruthy();
    expect(within(bar).queryByText('Favorite Crawler')).toBeNull();
  });
});

describe('"Folder icon…"', () => {
  it('the menu of a plain folder offers it next to "Remember as favorite…"; saved as a look', async () => {
    const scenario = await start();
    const user = userEvent.setup();
    fireEvent.contextMenu(await header(INFRA));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Remember as favorite…' })).toBeTruthy();
    await user.click(within(menu).getByRole('menuitem', { name: 'Folder icon…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Folder icon' }, { timeout: 20_000 });
    expect(within(dialog).getByRole<HTMLInputElement>('textbox', { name: 'Folder' }).value).toBe(INFRA);
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(commandsOf(scenario.host, 'settings.update').at(-1)?.patch).toEqual({
        folderIcons: [SCRAPER, expect.objectContaining({ path: INFRA })],
      });
    });
    // The group now carries the look and the folder's name.
    expect(iconOf(await group('infra'))).not.toBeNull();
    expect(tiles()).toHaveLength(3);
  });

  it('a look edits itself; a favorite has no such item (its own dialog changes the look)', async () => {
    await start();
    const user = userEvent.setup();
    fireEvent.contextMenu(await header('Crawler'));
    let menu = await screen.findByRole('menu');
    await user.click(within(menu).getByRole('menuitem', { name: 'Edit folder icon…' }));
    expect(await screen.findByRole('dialog', { name: 'Edit folder icon' }, { timeout: 20_000 })).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    fireEvent.contextMenu(await header('Auth'));
    menu = await screen.findByRole('menu');
    expect(within(menu).queryByRole('menuitem', { name: /folder icon/i })).toBeNull();
  });

  it('the session menu offers it too', async () => {
    await start();
    fireEvent.contextMenu(
      nav().querySelector<HTMLElement>(`[data-session-row="${KEYS.scraper}"]`) ?? document.body,
    );
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Edit folder icon…' })).toBeTruthy();
    expect(within(menu).getByRole('menuitem', { name: 'Remember as favorite…' })).toBeTruthy();
  });

  it('a server without looks: no such item', async () => {
    await start({});
    fireEvent.contextMenu(await header(INFRA));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Remember as favorite…' })).toBeTruthy();
    expect(within(menu).queryByRole('menuitem', { name: 'Folder icon…' })).toBeNull();
  });
});
