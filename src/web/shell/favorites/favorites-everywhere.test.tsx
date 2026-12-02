import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey } from '@shared/common';
import { sampleFavorite, sampleWorktreeRef } from '@shared/samples';
import { setLanguage } from '@web/i18n';
import { NAVIGATION_ENTRIES, NAVIGATION_WORK_PROFILE } from '@web/playground/navigation-scenario';
import type { RunningScenario } from '@web/playground/PlaygroundScenario';
import { getSelectedSession, setSelectedSession } from '@web/state/selection';
import { resetClientStore } from '@web/state/store';
import { closeNewSession } from '../NewSessionDialog';
import { resetRename } from '../navigation/rename';
import { resetSidebarView, setSidebarFilter, setSidebarMode } from '../navigation/sidebar-view';
import { installShortcutListener } from '../shortcuts';
import { setSidebarCollapsed } from '../sidebar-layout';
import { resetQuickStart } from './quick-start';
import { AUTH, commandsOf, FAVORITES, iconOf, nav, SHOP, startShell } from './testing';
import { STORAGE_KEYS } from '@web/lib/storage';

/**
 * WP-119 (ADR-258): icon and name of a favorite folder where its sessions show up – rows, group headers,
 * the collapsed sidebar, the header, the quick switcher, "New session" – and the ways to remember one.
 */

vi.setConfig({ testTimeout: 60_000 });

const KEYS = {
  auth: makeSessionKey(LOCAL_HOST_ID, NAVIGATION_ENTRIES.auth),
  landing: makeSessionKey(LOCAL_HOST_ID, NAVIGATION_ENTRIES.landing),
  scraper: makeSessionKey(LOCAL_HOST_ID, NAVIGATION_ENTRIES.scraper),
};
const SCRAPER = 'D:\\work\\scraper';

let running: RunningScenario | null = null;
const cleanups: (() => void)[] = [];

// WP-126 §5: these tests describe the flat list (without a stored choice the sidebar groups by folder).
beforeEach(() => {
  window.localStorage.setItem(STORAGE_KEYS.sidebarMode, 'flat');
  resetSidebarView();
});

afterEach(() => {
  act(() => {
    closeNewSession();
    resetRename();
    setSidebarFilter({ status: 'all', text: '' });
    resetSidebarView();
    setSidebarMode('flat');
    setSidebarCollapsed(false);
    setLanguage('en');
  });
  resetQuickStart();
  running?.stop();
  running = null;
  for (const cleanup of cleanups.splice(0)) cleanup();
  resetClientStore();
  window.history.replaceState(null, '', '/');
});

async function start(options: Parameters<typeof startShell>[0] = {}): Promise<RunningScenario> {
  running = await startShell(options);
  cleanups.push(installShortcutListener());
  return running;
}

function row(sessionKey: string): HTMLElement {
  const element = nav().querySelector<HTMLElement>(`[data-session-row="${sessionKey}"]`);
  if (element === null) throw new Error(`row ${sessionKey} missing`);
  return element;
}

function rowKeys(): string[] {
  return [...nav().querySelectorAll<HTMLElement>('[data-session-row]')].map(
    (element) => element.dataset.sessionRow ?? '',
  );
}

async function favoriteDialog(name: string): Promise<HTMLElement> {
  return screen.findByRole('dialog', { name }, { timeout: 20_000 });
}

describe('the list', () => {
  it('a row shows the icon of its folder and names it; other rows stay as they were', async () => {
    await start();
    expect(iconOf(row(KEYS.auth))).toBe('key-round/amber');
    expect(within(row(KEYS.auth)).getByText('Favorite Auth')).toBeTruthy();
    expect(iconOf(row(KEYS.landing))).toBe('LP/blue');
    expect(iconOf(row(KEYS.scraper))).toBeNull();
  });

  it('a worktree session belongs to its repository, a subfolder to nobody', async () => {
    const scenario = await start();
    const worktree = sampleWorktreeRef({
      repoRoot: AUTH.path,
      path: `${AUTH.path}\\.claude\\worktrees\\login`,
    });
    act(() => {
      scenario.host.patchSummary(NAVIGATION_ENTRIES.scraper, { cwd: worktree.path, worktree });
      scenario.host.patchSummary(NAVIGATION_ENTRIES.auth, { cwd: `${AUTH.path}\\src` });
    });
    await waitFor(() => {
      expect(iconOf(row(KEYS.scraper))).toBe('key-round/amber');
      expect(iconOf(row(KEYS.auth))).toBeNull();
    });
  });

  it('the filter finds the short name', async () => {
    await start({ favorites: [sampleFavorite({ path: SCRAPER, name: 'Crawler' })] });
    act(() => {
      setSidebarFilter({ status: 'all', text: 'crawler' });
    });
    await waitFor(() => {
      expect(rowKeys()).toEqual([KEYS.scraper]);
    });
  });

  it('does not change the order', async () => {
    const scenario = await start({ favorites: [] });
    const before = rowKeys();
    act(() => {
      scenario.host.setHostState({
        ...scenario.host.hostState,
        settings: { ...scenario.host.hostState.settings, favorites: FAVORITES },
      });
    });
    await waitFor(() => {
      expect(iconOf(row(KEYS.auth))).not.toBeNull();
    });
    expect(rowKeys()).toEqual(before);
  });
});

describe('the groups', () => {
  async function group(name: string): Promise<HTMLElement> {
    return within(nav()).findByRole('group', { name: `Project ${name}` });
  }

  async function header(name: string): Promise<HTMLElement> {
    const element = (await group(name)).querySelector<HTMLElement>('[data-group-toggle]');
    if (element === null) throw new Error(`header ${name} missing`);
    return element;
  }

  async function startGrouped(options: Parameters<typeof startShell>[0] = {}): Promise<RunningScenario> {
    const scenario = await start(options);
    act(() => {
      setSidebarMode('grouped');
    });
    return scenario;
  }

  it('a header shows icon and name instead of symbol and path; its rows need no icon of their own', async () => {
    await startGrouped();
    const auth = await group('Auth');
    expect(iconOf(auth.querySelector('[data-group-toggle]'))).toBe('key-round/amber');
    expect(auth.querySelector('[data-slot="group-favorite"]')?.textContent).toBe('Auth');
    expect(iconOf(row(KEYS.auth))).toBeNull();
    expect(iconOf(await group('landing'))).toBe('LP/blue');
    const scraper = await group(SCRAPER);
    expect(iconOf(scraper)).toBeNull();
    expect(scraper.querySelector('[data-slot="group-favorite"]')).toBeNull();
  });

  it('the "+" of a favorite starts at once, any other one asks as before', async () => {
    const scenario = await startGrouped();
    const user = userEvent.setup();
    await user.click(within(await group('Auth')).getByRole('button', { name: 'New session in Auth' }));
    await waitFor(() => {
      expect(commandsOf(scenario.host, 'session.create')).toEqual([
        { name: 'session.create', cwd: AUTH.path, profileId: NAVIGATION_WORK_PROFILE },
      ]);
    });
    await user.click(
      within(await group(SCRAPER)).getByRole('button', { name: /^New session in this project/ }),
    );
    expect(await screen.findByRole('dialog', { name: 'New session' })).toBeTruthy();
    expect(commandsOf(scenario.host, 'session.create')).toHaveLength(1);
  });

  it('the menu of a header remembers the folder; of a favorite it starts and edits', async () => {
    const scenario = await startGrouped();
    const user = userEvent.setup();
    fireEvent.contextMenu(await header(SCRAPER));
    let menu = await screen.findByRole('menu');
    await user.click(within(menu).getByRole('menuitem', { name: 'Remember as favorite…' }));
    const dialog = await favoriteDialog('Remember as favorite');
    expect(within(dialog).getByRole<HTMLInputElement>('textbox', { name: 'Folder' }).value).toBe(SCRAPER);
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(commandsOf(scenario.host, 'settings.update').at(-1)?.patch.favorites).toHaveLength(4);
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(iconOf(await group('scraper'))).not.toBeNull();

    fireEvent.contextMenu(await header('Auth'));
    menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.dataset.action ?? '')
        .filter((action) => action.startsWith('favorite-')),
    ).toEqual(['favorite-start', 'favorite-start-with', 'favorite-edit']);
    await user.click(within(menu).getByRole('menuitem', { name: 'Edit favorite…' }));
    expect(await favoriteDialog('Edit favorite')).toBeTruthy();
  });

  it('a server that does not know favorites gets no way to change them', async () => {
    await startGrouped({ features: { favorites: false } });
    fireEvent.contextMenu(await header('Auth'));
    const menu = await screen.findByRole('menu');
    expect(within(menu).queryByRole('menuitem', { name: 'Edit favorite…' })).toBeNull();
  });
});

describe('the collapsed sidebar and the header', () => {
  it('a session of a favorite has its icon on the corner and its name in the label', async () => {
    await start();
    act(() => {
      setSidebarCollapsed(true);
    });
    const button = await screen.findByRole('button', { name: /^Refactoring Auth-Service.*, Auth$/ });
    expect(iconOf(button.parentElement)).toBe('key-round/amber');
    // Nothing on the session of another folder.
    const migration = screen.getByRole('button', { name: /^Database migration plan/ });
    expect(iconOf(migration.parentElement)).toBeNull();
  });

  it('the header keeps the path and puts the icon before it', async () => {
    await start();
    act(() => {
      setSelectedSession(KEYS.auth);
    });
    const header = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('[data-slot="session-bar"]');
      if (element === null) throw new Error('header missing');
      expect(iconOf(element)).toBe('key-round/amber');
      return element;
    });
    expect(within(header).getByText('Favorite Auth')).toBeTruthy();
    expect(header.querySelector('[data-slot="header-path"]')?.textContent).toContain('auth-service');
  });

  it('the session menu edits the favorite of its folder, else remembers the folder', async () => {
    await start();
    const user = userEvent.setup();
    fireEvent.contextMenu(row(KEYS.auth));
    let menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Edit favorite…' })).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull();
    });
    fireEvent.contextMenu(row(KEYS.scraper));
    menu = await screen.findByRole('menu');
    await user.click(within(menu).getByRole('menuitem', { name: 'Remember as favorite…' }));
    const dialog = await favoriteDialog('Remember as favorite');
    expect(within(dialog).getByRole<HTMLInputElement>('textbox', { name: 'Folder' }).value).toBe(SCRAPER);
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });
});

describe('the quick switcher', () => {
  async function open(): Promise<HTMLElement> {
    await userEvent.setup().keyboard('{Control>}k{/Control}');
    return screen.findByRole('dialog', { name: 'Switch session' });
  }

  it('shows icon and name instead of the path and finds sessions by the name', async () => {
    await start({ favorites: [sampleFavorite({ path: SCRAPER, name: 'Crawler' })] });
    const dialog = await open();
    await userEvent.setup().type(within(dialog).getByRole('combobox'), 'crawler');
    const options = within(dialog).getAllByRole('option');
    expect(options[0]?.querySelector('[data-slot="switcher-favorite"]')?.textContent).toBe('Crawler');
    expect(iconOf(options[0])).toBe('rocket/green');
    expect(options[1]?.querySelector('[data-slot="switcher-start"]')?.textContent).toContain(
      'New session in Crawler',
    );
  });

  it('offers to start only once something was typed', async () => {
    const scenario = await start();
    const dialog = await open();
    expect(dialog.querySelector('[data-slot="switcher-start"]')).toBeNull();
    const user = userEvent.setup();
    await user.type(within(dialog).getByRole('combobox'), 'shop');
    await waitFor(() => {
      expect(dialog.querySelectorAll('[data-slot="switcher-start"]')).toHaveLength(1);
    });
    const option = dialog
      .querySelector('[data-slot="switcher-start"]')
      ?.closest<HTMLElement>('[role="option"]');
    if (option === null || option === undefined) throw new Error('option missing');
    await user.click(option);
    await waitFor(() => {
      expect(commandsOf(scenario.host, 'session.create').map((cmd) => cmd.cwd)).toEqual([SHOP.path]);
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Switch session' })).toBeNull();
      expect(getSelectedSession()).not.toBe(KEYS.auth);
    });
  });
});

describe('"New session"', () => {
  async function openDialog(): Promise<HTMLElement> {
    const button = nav().closest('aside')?.querySelector<HTMLElement>('[data-action="new-session"]');
    if (button === null || button === undefined) throw new Error('button missing');
    await userEvent.setup().click(button);
    return screen.findByRole('dialog', { name: 'New session' });
  }

  function choices(dialog: HTMLElement): HTMLElement[] {
    return [...dialog.querySelectorAll<HTMLElement>('[data-favorite-choice]')];
  }

  it('offers the favorites: a click fills folder and profile', async () => {
    const scenario = await start();
    const user = userEvent.setup();
    const dialog = await openDialog();
    expect(choices(dialog).map((element) => element.textContent)).toEqual(['Auth', 'LPlanding', 'Shop']);
    const [auth] = choices(dialog);
    if (auth === undefined) throw new Error('no favorite');
    await user.click(auth);
    expect(auth.getAttribute('aria-pressed')).toBe('true');
    expect(within(dialog).getByLabelText<HTMLInputElement>('Project folder').value).toBe(AUTH.path);
    const submit = dialog.querySelector<HTMLElement>('button[type="submit"]');
    if (submit === null) throw new Error('submit missing');
    await user.click(submit);
    await waitFor(() => {
      expect(commandsOf(scenario.host, 'session.create')).toEqual([
        { name: 'session.create', cwd: AUTH.path, profileId: NAVIGATION_WORK_PROFILE },
      ]);
    });
  });

  it('the profile of a favorite counts for its folder only; a chosen one stays', async () => {
    await start();
    const user = userEvent.setup();
    const dialog = await openDialog();
    const trigger = () => {
      const element = dialog.querySelector<HTMLElement>('[data-slot="profile-select"]');
      if (element === null) throw new Error('profile choice missing');
      return element;
    };
    const profile = () => trigger().dataset.profileId;
    const before = profile();
    const [auth] = choices(dialog);
    if (auth === undefined) throw new Error('no favorite');
    await user.click(auth);
    expect(profile()).toBe(NAVIGATION_WORK_PROFILE);
    expect(before).not.toBe(NAVIGATION_WORK_PROFILE);
    const folder = within(dialog).getByLabelText<HTMLInputElement>('Project folder');
    await user.clear(folder);
    expect(profile()).toBe(before);
    await user.type(folder, SCRAPER);
    expect(profile()).toBe(before);
    // Chosen by hand: no longer the favorite's, it stays with every folder.
    await user.click(trigger());
    const menu = await screen.findByRole('menu');
    await user.click(within(menu).getByRole('menuitemradio', { name: /Work/ }));
    await user.clear(folder);
    expect(profile()).toBe(NAVIGATION_WORK_PROFILE);
  });

  it('recent folders show the icon; the star of another one remembers it, above the open dialog', async () => {
    const scenario = await start();
    const user = userEvent.setup();
    const dialog = await openDialog();
    const recent = within(dialog).getByRole('list', { name: 'Recent projects' });
    const item = (path: string) =>
      [...recent.querySelectorAll<HTMLElement>('[data-recent-project]')]
        .find((element) => element.dataset.recentProject === path)
        ?.closest('li');
    expect(iconOf(item('D:\\work\\auth-service'))).toBe('key-round/amber');
    expect(item('D:\\work\\auth-service')?.querySelector('[data-action="favorite-add"]')).toBeNull();
    const star = item(SCRAPER)?.querySelector<HTMLElement>('[data-action="favorite-add"]');
    if (star === null || star === undefined) throw new Error('star missing');
    await user.click(star);
    const favorite = await favoriteDialog('Remember as favorite');
    await user.click(within(favorite).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(commandsOf(scenario.host, 'settings.update').at(-1)?.patch.favorites?.at(-1)?.path).toBe(
        SCRAPER,
      );
    });
    await waitFor(() => {
      expect(choices(dialog)).toHaveLength(4);
    });
    expect(screen.getByRole('dialog', { name: 'New session' })).toBeTruthy();
    expect(iconOf(item(SCRAPER))).not.toBeNull();
  });

  it('without favorites and without the feature the dialog is the one of before', async () => {
    await start({ favorites: [], features: { favorites: false } });
    const dialog = await openDialog();
    expect(dialog.querySelector('[data-slot="new-session-favorites"]')).toBeNull();
    expect(dialog.querySelector('[data-action="favorite-add"]')).toBeNull();
  });
});

describe('without favorites', () => {
  it('nothing of it shows, only the ways to remember a folder', async () => {
    await start({ favorites: [] });
    expect(document.querySelector('[data-slot="favorite-icon"]')).toBeNull();
    expect(document.querySelector('[data-slot="favorites-bar"]')).toBeNull();
    fireEvent.contextMenu(row(KEYS.landing));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Remember as favorite…' })).toBeTruthy();
  });
});
