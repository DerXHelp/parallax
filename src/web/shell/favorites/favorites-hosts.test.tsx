import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID, parseSessionKey, STANDARD_PROFILE_ID } from '@shared/common';
import { makeError } from '@shared/errors';
import {
  sampleBlobId,
  sampleBlobRef,
  sampleFavorite,
  sampleRemoteAccessState,
  sampleRemotePeer,
} from '@shared/samples';
import { setLanguage } from '@web/i18n';
import { setAttachmentUploader, type UploadRequest } from '@web/lib/upload';
import { getSelectedSession } from '@web/state/selection';
import { resetClientStore } from '@web/state/store';
import { AppShell } from '../AppShell';
import { DEMO_HOST_KEYS, DEMO_HOSTS, startHostsDemo, type RunningHostsDemo } from '../hosts/hosts-demo';
import { closeNewSession } from '../NewSessionDialog';
import { resetSidebarView } from '../navigation/sidebar-view';
import { installShortcutListener } from '../shortcuts';
import { setFolderImageDecoder } from './favorite-image';
import { resetQuickStart } from './quick-start';
import { AUTH, commandsOf, giveFavorites, iconOf, nav, SHOP, tile, tiles } from './testing';
import { STORAGE_KEYS } from '@web/lib/storage';

/**
 * WP-119 with other computers: their favorites follow the own ones, a click starts over there at any
 * level of the coupling, changes need "manage" and a server that knows favorites, and a computer that
 * cannot be reached keeps its tile, without function.
 */

vi.setConfig({ testTimeout: 60_000 });

const LAB = sampleFavorite({ path: 'E:\\lab\\notes', name: 'Lab', symbol: 'flask-conical', color: 'violet' });

let demo: RunningHostsDemo | null = null;
const cleanups: (() => void)[] = [];

// WP-126 §5: these tests describe the flat list (without a stored choice the sidebar groups by folder).
beforeEach(() => {
  window.localStorage.setItem(STORAGE_KEYS.sidebarMode, 'flat');
  resetSidebarView();
});

afterEach(() => {
  act(() => {
    closeNewSession();
  });
  resetQuickStart();
  demo?.stop();
  demo = null;
  for (const cleanup of cleanups.splice(0)) cleanup();
  resetClientStore();
  window.localStorage.clear();
  window.sessionStorage.clear();
  act(() => {
    resetSidebarView();
    setLanguage('en');
  });
  window.history.replaceState(null, '', '/');
});

async function start(
  options: { manage?: boolean; knows?: boolean; looks?: boolean } = {},
): Promise<RunningHostsDemo> {
  const running = startHostsDemo();
  demo = running;
  const looks = options.looks ?? false;
  giveFavorites(running.scenario.host, { favorites: [AUTH, SHOP], features: { folderIcons: looks } });
  cleanups.push(installShortcutListener());
  render(<AppShell />);
  await within(await screen.findByRole('navigation', { name: 'Sessions' })).findByText('Build pipeline');
  await within(nav()).findByText('Lab notes');
  giveFavorites(running.computers.get(DEMO_HOSTS.c), {
    favorites: [LAB],
    features: { favorites: options.knows ?? true, folderIcons: looks },
    patch: () => ({
      remoteAccess:
        options.manage === true
          ? sampleRemoteAccessState({ peer: sampleRemotePeer({ level: 'manage' }) })
          : null,
    }),
  });
  await waitFor(() => {
    expect(tiles()).toHaveLength(3);
  });
  return running;
}

async function menuOf(index: number): Promise<HTMLElement> {
  fireEvent.contextMenu(tile(index));
  return screen.findByRole('menu');
}

describe('favorites of other computers', () => {
  it('follow the own ones, with the computer in the name and its color on the tile', async () => {
    await start();
    expect(tiles().map((element) => element.getAttribute('aria-label'))).toEqual([
      'New session in Auth',
      'New session in Shop',
      'New session in Lab on Computer C',
    ]);
    expect(tile(2).querySelector<HTMLElement>('[data-host-color]')?.dataset.hostColor).toBe('violet');
    const row = nav().querySelector<HTMLElement>(`[data-session-row="${DEMO_HOST_KEYS.lab}"]`);
    expect(iconOf(row)).toBe('flask-conical/violet');
    const pipeline = nav().querySelector<HTMLElement>(`[data-session-row="${DEMO_HOST_KEYS.pipeline}"]`);
    expect(iconOf(pipeline)).toBeNull();
  });

  it('start over there at the level "control", nothing to change', async () => {
    const running = await start();
    const user = userEvent.setup();
    const menu = await menuOf(2);
    expect(within(menu).queryByRole('menuitem', { name: 'Edit favorite…' })).toBeNull();
    expect(within(menu).queryByRole('menuitem', { name: 'Remove favorite' })).toBeNull();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull();
    });
    await user.click(tile(2));
    await waitFor(() => {
      expect(commandsOf(running.computers.get(DEMO_HOSTS.c), 'session.create')).toEqual([
        { name: 'session.create', cwd: LAB.path, profileId: STANDARD_PROFILE_ID },
      ]);
    });
    await waitFor(() => {
      expect(parseSessionKey(getSelectedSession() ?? '')?.hostId).toBe(DEMO_HOSTS.c);
    });
    expect(commandsOf(running.scenario.host, 'session.create')).toEqual([]);
  });

  it('change with the level "manage" – in the settings of that computer', async () => {
    const running = await start({ manage: true });
    const user = userEvent.setup();
    const menu = await menuOf(2);
    // Its own list has one entry: nowhere to move.
    expect(within(menu).getByRole('menuitem', { name: 'Move earlier' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    await user.click(within(menu).getByRole('menuitem', { name: 'Remove favorite' }));
    await waitFor(() => {
      expect(
        commandsOf(running.computers.get(DEMO_HOSTS.c), 'settings.update').map((cmd) => cmd.patch),
      ).toEqual([{ favorites: [] }]);
    });
    expect(commandsOf(running.scenario.host, 'settings.update')).toEqual([]);
  });

  it('an older server there gets no edit entries, also with "manage"', async () => {
    await start({ manage: true, knows: false });
    const menu = await menuOf(2);
    expect(within(menu).queryByRole('menuitem', { name: 'Edit favorite…' })).toBeNull();
  });

  it('"Add favorite…" offers the computers whose favorites may change', async () => {
    await start({ manage: true });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Add favorite…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remember as favorite' }, { timeout: 20_000 });
    expect(within(dialog).getByText('Computer')).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('WP-128: a picture uploaded for a refused save goes up again when the computer changes', async () => {
    const uploads: UploadRequest[] = [];
    setFolderImageDecoder(() =>
      Promise.resolve({
        width: 16,
        height: 16,
        close: () => undefined,
        encode: (_size, step) => Promise.resolve(new Blob([new Uint8Array(200)], { type: step.type })),
      }),
    );
    setAttachmentUploader((upload) => {
      uploads.push(upload);
      return Promise.resolve(sampleBlobRef({ blobId: sampleBlobId(uploads.length + 0x80) }));
    });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:picture');
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined);
    cleanups.push(() => {
      setFolderImageDecoder(null);
      setAttachmentUploader(null);
      vi.restoreAllMocks();
    });
    const running = await start({ manage: true, looks: true });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Add favorite…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remember as favorite' }, { timeout: 20_000 });
    const folder = () => within(dialog).getByRole('textbox', { name: 'Folder' });
    await user.click(within(dialog).getByRole('radio', { name: 'Picture' }));
    const input = dialog.querySelector<HTMLInputElement>('[data-slot="favorite-image-input"]');
    if (input === null) throw new Error('file input missing');
    fireEvent.change(input, {
      target: { files: [new File([new Uint8Array(64)], 'logo.png', { type: 'image/png' })] },
    });
    await within(dialog).findByRole('button', { name: 'Other picture…' });
    fireEvent.change(folder(), { target: { value: 'D:\\work\\docs' } });
    running.scenario.host.failNext('settings.update', makeError('INTERNAL_ERROR'));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    expect(uploads.map((upload) => upload.hostId)).toEqual([LOCAL_HOST_ID]);
    // Another computer: its blob store does not have the picture yet.
    const trigger = dialog.querySelector<HTMLElement>('[data-slot="host-select"]');
    if (trigger === null) throw new Error('host select missing');
    await user.click(trigger);
    await user.click(await screen.findByRole('menuitem', { name: 'Computer C' }));
    fireEvent.change(folder(), { target: { value: 'E:\\lab\\docs' } });
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(uploads.map((upload) => upload.hostId)).toEqual([LOCAL_HOST_ID, DEMO_HOSTS.c]);
    const patch = commandsOf(running.computers.get(DEMO_HOSTS.c), 'settings.update').at(-1)?.patch;
    expect(patch?.favorites?.at(-1)).toMatchObject({ path: 'E:\\lab\\docs', image: sampleBlobId(0x82) });
  });

  it('an unreachable computer: the tile stays, says why and does nothing', async () => {
    const running = await start();
    const user = userEvent.setup();
    act(() => {
      running.computers.setReachable(DEMO_HOSTS.c, false);
    });
    await waitFor(() => {
      expect(tile(2).getAttribute('aria-disabled')).toBe('true');
    });
    expect(tile(2).getAttribute('aria-label')).toMatch(/^Lab on Computer C: /);
    await user.click(tile(2));
    const menu = await menuOf(2);
    expect(
      within(menu)
        .getByRole('menuitem', { name: /^New session Alt/ })
        .getAttribute('aria-disabled'),
    ).toBe('true');
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull();
    });
    // The shortcut says why nothing happens.
    fireEvent.keyDown(document.body, { key: '§', code: 'Digit3', altKey: true, shiftKey: true });
    expect(
      await screen.findByText('No session started in Lab: Computer C is not reachable right now.'),
    ).toBeTruthy();
    expect(commandsOf(running.computers.get(DEMO_HOSTS.c), 'session.create')).toEqual([]);
  });
});
