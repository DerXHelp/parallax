import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey, STANDARD_PROFILE_ID } from '@shared/common';
import { makeError } from '@shared/errors';
import { sampleFavorite, sampleProjectSettings } from '@shared/samples';
import { setLanguage } from '@web/i18n';
import { NAVIGATION_WORK_PROFILE } from '@web/playground/navigation-scenario';
import type { RunningScenario } from '@web/playground/PlaygroundScenario';
import { getSelectedSession, setSelectedSession } from '@web/state/selection';
import { resetClientStore } from '@web/state/store';
import { closeNewSession } from '../NewSessionDialog';
import { resetRename } from '../navigation/rename';
import { isArchiveView, resetSidebarView, setArchiveView } from '../navigation/sidebar-view';
import { registerShellRequestHandler, type ShellRequestOf } from '../requests';
import { installShortcutListener } from '../shortcuts';
import { setSidebarCollapsed } from '../sidebar-layout';
import { resetQuickStart } from './quick-start';
import { AUTH, bar, commandsOf, FAVORITES, LANDING, SHOP, startShell, tile, tiles } from './testing';

/** WP-119 (ADR-258): the bar – tiles, keyboard, menu – and what a click starts. */

vi.setConfig({ testTimeout: 60_000 });

let running: RunningScenario | null = null;
const cleanups: (() => void)[] = [];

afterEach(() => {
  act(() => {
    closeNewSession();
    resetRename();
    resetSidebarView();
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

function creates(scenario: RunningScenario) {
  return commandsOf(scenario.host, 'session.create');
}

async function openMenu(index: number): Promise<HTMLElement> {
  fireEvent.contextMenu(tile(index));
  return screen.findByRole('menu');
}

/**
 * What the server does with a session nobody has used yet: no title, the settings of its profile (the
 * FakeHost gives every one those of the sample).
 */
async function createdUnused(scenario: RunningScenario): Promise<string> {
  await waitFor(() => {
    expect(getSelectedSession()).not.toBeNull();
    expect(creates(scenario).length).toBeGreaterThan(0);
  });
  const entryId = [...scenario.host.summaries.keys()].at(-1);
  if (entryId === undefined) throw new Error('nothing created');
  await waitFor(() => {
    expect(getSelectedSession()).toBe(makeSessionKey(LOCAL_HOST_ID, entryId));
  });
  const { profiles, defaultProfileId } = scenario.host.hostState;
  const defaults = profiles.find((profile) => profile.id === defaultProfileId)?.defaults;
  act(() => {
    scenario.host.patchSummary(entryId, {
      titleSource: 'none',
      title: '',
      permissionMode: defaults?.permissionMode ?? null,
      modelSetting: defaults?.model ?? null,
      effort: defaults?.effort ?? null,
      fastMode: null,
    });
  });
  return makeSessionKey(LOCAL_HOST_ID, entryId);
}

describe('the bar', () => {
  it('is not there without favorites', async () => {
    await start({ favorites: [] });
    expect(bar()).toBeNull();
  });

  it('shows the tiles in order, named after the favorite (else its folder), and "Add favorite…"', async () => {
    await start();
    expect(tiles().map((element) => element.getAttribute('aria-label'))).toEqual([
      'New session in Auth',
      'New session in landing',
      'New session in Shop',
    ]);
    expect(bar()?.getAttribute('role')).toBe('toolbar');
    expect(screen.getByRole('button', { name: 'Add favorite…' })).toBeTruthy();
  });

  it('a server that does not know favorites: tiles of its file, nothing to change', async () => {
    await start({ features: { favorites: false } });
    expect(screen.queryByRole('button', { name: 'Add favorite…' })).toBeNull();
    const menu = await openMenu(0);
    expect(within(menu).getByRole('menuitem', { name: /^New session Alt/ })).toBeTruthy();
    expect(within(menu).queryByRole('menuitem', { name: 'Edit favorite…' })).toBeNull();
    expect(within(menu).queryByRole('menuitem', { name: 'Remove favorite' })).toBeNull();
  });

  it('is one tab stop: arrows, Home and End move; a modifier is left alone', async () => {
    await start();
    const user = userEvent.setup();
    const stops = () =>
      [...(bar()?.querySelectorAll<HTMLElement>('button') ?? [])].map((element) => element.tabIndex);
    expect(stops()).toEqual([0, -1, -1, -1]);
    act(() => {
      tile(0).focus();
    });
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(tile(1));
    expect(stops()).toEqual([-1, 0, -1, -1]);
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(tile(2));
    await user.keyboard('{ArrowUp}{ArrowLeft}{ArrowLeft}');
    expect(document.activeElement).toBe(tile(0));
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add favorite…' }));
    expect(stops()).toEqual([-1, -1, -1, 0]);
    await user.keyboard('{Home}{Control>}{ArrowRight}{/Control}');
    expect(document.activeElement).toBe(tile(0));
  });

  it('the collapsed sidebar shows the same tiles as a column', async () => {
    const scenario = await start();
    const user = userEvent.setup();
    act(() => {
      setSidebarCollapsed(true);
    });
    await waitFor(() => {
      expect(bar()?.dataset.variant).toBe('rail');
    });
    expect(bar()?.getAttribute('aria-orientation')).toBe('vertical');
    expect(tiles()).toHaveLength(3);
    await user.click(tile(2));
    await waitFor(() => {
      expect(creates(scenario)).toEqual([
        { name: 'session.create', cwd: SHOP.path, profileId: STANDARD_PROFILE_ID },
      ]);
    });
  });
});

describe('a click starts a session at once', () => {
  it('creates one with the default profile and selects it; the next click shows it again', async () => {
    const scenario = await start();
    const user = userEvent.setup();
    await user.click(tile(2));
    const key = await createdUnused(scenario);
    expect(creates(scenario)).toEqual([
      { name: 'session.create', cwd: SHOP.path, profileId: STANDARD_PROFILE_ID },
    ]);
    act(() => {
      document.querySelector<HTMLElement>(`[data-session-row]:not([data-session-row="${key}"])`)?.click();
    });
    await waitFor(() => {
      expect(getSelectedSession()).not.toBe(key);
    });
    await user.click(tile(2));
    await waitFor(() => {
      expect(getSelectedSession()).toBe(key);
    });
    expect(creates(scenario)).toHaveLength(1);
  });

  it('uses the profile of the favorite, and the default one when that is gone', async () => {
    const gone = sampleFavorite({ path: 'D:\\work\\gone', profileId: 'pf_000000000000000000000000000000ff' });
    const scenario = await start({ favorites: [AUTH, gone] });
    const user = userEvent.setup();
    await user.click(tile(0));
    await user.click(tile(1));
    await waitFor(() => {
      expect(creates(scenario).map((cmd) => cmd.profileId)).toEqual([
        NAVIGATION_WORK_PROFILE,
        STANDARD_PROFILE_ID,
      ]);
    });
  });

  it('a double click creates one session', async () => {
    const scenario = await start();
    act(() => {
      tile(2).click();
      tile(2).click();
    });
    await createdUnused(scenario);
    expect(creates(scenario)).toHaveLength(1);
  });

  it('leaves the archive', async () => {
    const scenario = await start();
    act(() => {
      setArchiveView(true);
    });
    await userEvent.setup().click(tile(2));
    await createdUnused(scenario);
    expect(isArchiveView()).toBe(false);
  });

  it('opens "New session" pre-filled when the project starts in a worktree', async () => {
    const scenario = await start({
      features: { git: true },
      patch: ({ settings }) => ({
        settings: {
          ...settings,
          projects: { [SHOP.path]: sampleProjectSettings({ worktreeDefault: true }) },
        },
      }),
    });
    scenario.host.repoRootOf = (cwd) => cwd;
    await userEvent.setup().click(tile(2));
    const dialog = await screen.findByRole('dialog', { name: 'New session' });
    expect(within(dialog).getByLabelText<HTMLInputElement>('Project folder').value).toBe(SHOP.path);
    expect(creates(scenario)).toEqual([]);
  });

  it('without a project that starts in a worktree git is not asked', async () => {
    const scenario = await start({ features: { git: true } });
    await userEvent.setup().click(tile(2));
    await createdUnused(scenario);
    expect(commandsOf(scenario.host, 'worktree.list')).toEqual([]);
  });

  it('asks git for the project: a linked worktree outside of it counts, another repository in it does not', async () => {
    const outside = sampleFavorite({ path: 'D:\\work\\shop-hotfix', name: 'Hotfix' });
    const inside = sampleFavorite({ path: 'D:\\work\\shop\\vendor', name: 'Vendor' });
    const scenario = await start({
      favorites: [outside, inside],
      features: { git: true },
      patch: ({ settings }) => ({
        settings: {
          ...settings,
          projects: { [SHOP.path]: sampleProjectSettings({ worktreeDefault: true }) },
        },
      }),
    });
    scenario.host.repoRootOf = (cwd) => (cwd === outside.path ? SHOP.path : inside.path);
    const user = userEvent.setup();
    await user.click(tile(1));
    await waitFor(() => {
      expect(creates(scenario).map((cmd) => cmd.cwd)).toEqual([inside.path]);
    });
    await user.click(tile(0));
    const dialog = await screen.findByRole('dialog', { name: 'New session' });
    expect(within(dialog).getByLabelText<HTMLInputElement>('Project folder').value).toBe(outside.path);
    expect(creates(scenario)).toHaveLength(1);
  });

  it('whoever went on to another session keeps it: a notice offers the new one', async () => {
    const scenario = await start();
    const rows = [...document.querySelectorAll<HTMLElement>('[data-session-row]')];
    const other = rows[0]?.dataset.sessionRow ?? '';
    act(() => {
      tile(2).click();
      setSelectedSession(other);
    });
    expect(await screen.findByText('The new session in Shop is ready.')).toBeTruthy();
    expect(creates(scenario)).toHaveLength(1);
    expect(getSelectedSession()).toBe(other);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Show session' }));
    expect(getSelectedSession()).not.toBe(other);
  });

  it('two favorites in a row: both are shown, the last one stays', async () => {
    const scenario = await start();
    act(() => {
      tile(2).click();
      tile(0).click();
    });
    await waitFor(() => {
      expect(creates(scenario)).toHaveLength(2);
    });
    const last = [...scenario.host.summaries.keys()].at(-1);
    await waitFor(() => {
      expect(getSelectedSession()).toBe(makeSessionKey(LOCAL_HOST_ID, last ?? 'en_'));
    });
    expect(document.querySelector('[data-notice]')).toBeNull();
  });

  it('opens "New session" when the profile cannot run a session', async () => {
    const scenario = await start({
      patch: ({ profiles }) => ({
        profiles: profiles.map((profile) =>
          profile.id === NAVIGATION_WORK_PROFILE
            ? {
                ...profile,
                issues: [{ level: 'error' as const, issue: makeError('PROFILE_INVALID') }],
              }
            : profile,
        ),
      }),
    });
    await userEvent.setup().click(tile(0));
    const dialog = await screen.findByRole('dialog', { name: 'New session' });
    expect(within(dialog).getByLabelText<HTMLInputElement>('Project folder').value).toBe(AUTH.path);
    expect(creates(scenario)).toEqual([]);
  });

  it('a refusal becomes a notice, and the next click tries again', async () => {
    const scenario = await start();
    const user = userEvent.setup();
    scenario.host.failNext('session.create', makeError('CWD_NOT_FOUND', { path: SHOP.path }));
    await user.click(tile(2));
    expect(await screen.findByText('The folder does not exist.')).toBeTruthy();
    await user.click(tile(2));
    await waitFor(() => {
      expect(creates(scenario)).toHaveLength(2);
    });
  });

  it('never sends a path the rules of the computer reject', async () => {
    const scenario = await start({
      favorites: [sampleFavorite({ path: '\\\\server\\share', name: 'Share' })],
    });
    await userEvent.setup().click(tile(0));
    await waitFor(() => {
      expect(document.querySelector('[data-notice]')).not.toBeNull();
    });
    expect(creates(scenario)).toEqual([]);
  });

  it('Alt+Shift+n starts in the n-th favorite – also with a layout whose digits carry signs', async () => {
    const scenario = await start();
    // German layout: Shift+3 is "§", only the position of the key tells the digit.
    fireEvent.keyDown(document.body, { key: '§', code: 'Digit3', altKey: true, shiftKey: true });
    await waitFor(() => {
      expect(creates(scenario).map((cmd) => cmd.cwd)).toEqual([SHOP.path]);
    });
    // Nothing at that place.
    fireEvent.keyDown(document.body, { key: '(', code: 'Digit8', altKey: true, shiftKey: true });
    expect(creates(scenario)).toHaveLength(1);
  });
});

describe('the menu of a tile', () => {
  it('"New session with options…" opens "New session" with folder and profile', async () => {
    const scenario = await start();
    const user = userEvent.setup();
    const menu = await openMenu(0);
    await user.click(within(menu).getByRole('menuitem', { name: 'New session with options…' }));
    const dialog = await screen.findByRole('dialog', { name: 'New session' });
    expect(within(dialog).getByLabelText<HTMLInputElement>('Project folder').value).toBe(AUTH.path);
    expect(creates(scenario)).toEqual([]);
    expect(dialog.textContent).toContain('Work');
  });

  it('moves within the list; the ends have nowhere to go', async () => {
    const scenario = await start();
    const user = userEvent.setup();
    let menu = await openMenu(0);
    expect(within(menu).getByRole('menuitem', { name: 'Move earlier' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    await user.click(within(menu).getByRole('menuitem', { name: 'Move later' }));
    await waitFor(() => {
      expect(commandsOf(scenario.host, 'settings.update').map((cmd) => cmd.patch)).toEqual([
        { favorites: [LANDING, AUTH, SHOP] },
      ]);
    });
    await waitFor(() => {
      expect(tile(1).getAttribute('aria-label')).toBe('New session in Auth');
    });
    menu = await openMenu(2);
    expect(within(menu).getByRole('menuitem', { name: 'Move later' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
  });

  it('"Remove favorite" asks nothing; "Undo" puts it back in its place', async () => {
    const scenario = await start();
    const user = userEvent.setup();
    const menu = await openMenu(1);
    await user.click(within(menu).getByRole('menuitem', { name: 'Remove favorite' }));
    await waitFor(() => {
      expect(tiles()).toHaveLength(2);
    });
    expect(await screen.findByText('Favorite “landing” removed.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => {
      expect(tiles()).toHaveLength(3);
    });
    expect(commandsOf(scenario.host, 'settings.update').map((cmd) => cmd.patch.favorites)).toEqual([
      [AUTH, SHOP],
      FAVORITES,
    ]);
  });

  it('a refused change becomes a notice and the list stays', async () => {
    const scenario = await start();
    const user = userEvent.setup();
    scenario.host.failNext('settings.update', makeError('VALIDATION_FAILED'));
    const menu = await openMenu(1);
    await user.click(within(menu).getByRole('menuitem', { name: 'Remove favorite' }));
    await waitFor(() => {
      expect(commandsOf(scenario.host, 'settings.update')).toHaveLength(1);
    });
    await waitFor(() => {
      expect(tiles()).toHaveLength(3);
    });
    expect(screen.queryByText('Favorite “landing” removed.')).toBeNull();
  });

  it('"Edit favorite…" and "Add favorite…" ask for the dialog', async () => {
    await start();
    const user = userEvent.setup();
    const requests: ShellRequestOf<'favorite.edit'>[] = [];
    cleanups.push(
      registerShellRequestHandler('favorite.edit', (request) => {
        requests.push(request);
        return true;
      }),
    );
    const menu = await openMenu(1);
    await user.click(within(menu).getByRole('menuitem', { name: 'Edit favorite…' }));
    await user.click(screen.getByRole('button', { name: 'Add favorite…' }));
    expect(requests).toEqual([
      { kind: 'favorite.edit', hostId: LOCAL_HOST_ID, path: LANDING.path, bar: true },
      { kind: 'favorite.edit' },
    ]);
  });
});
