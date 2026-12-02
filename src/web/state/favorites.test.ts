/** WP-119 (ADR-258): the favorites of every computer – index, rights, changes. */
import { afterEach, describe, expect, it } from 'vitest';
import { LOCAL_HOST_ID } from '@shared/common';
import { makeError } from '@shared/errors';
import { NO_HOST_FEATURES, type HostState } from '@shared/model';
import {
  sampleFavorite,
  sampleFolderIcon,
  sampleHostState,
  sampleRemoteAccessState,
  sampleRemoteHost,
  sampleRemotePeer,
  sampleSettings,
} from '@shared/samples';
import { startNewSessionDemo, type NewSessionDemo } from '@web/shell/new-session/demo-host';
import { movedFavorite, withFolderLook, withoutFavorite } from '@web/lib/favorite-list';
import { changeFavorites, changeFolderLists, getFavorite, getFolderLook } from './favorite-changes';
import {
  selectCanEditFavorites,
  selectCanEditFolderIcons,
  selectEditableHosts,
  selectFavorites,
} from './favorites';
import { clientStore, resetClientStore, updateHost } from './store';

const B = 'computer-b';
const SHOP = sampleFavorite({ path: 'D:\\work\\shop', name: 'Shop' });
const API = sampleFavorite({ path: 'D:\\work\\api', name: '' });
const LAB = sampleFavorite({ path: '/srv/lab', name: 'Lab' });

function hostState(p: Partial<HostState> = {}): HostState {
  return sampleHostState({
    features: { ...NO_HOST_FEATURES, favorites: true },
    settings: sampleSettings({ favorites: [SHOP, API] }),
    ...p,
  });
}

function setHost(hostId: string, state: HostState, phase: 'open' | 'connecting' = 'open'): void {
  updateHost(clientStore, hostId, () => ({ hostState: state, phase }));
}

/** This computer (Windows) controlling one Linux computer. */
function withRemote(level: 'control' | 'manage', features = true): void {
  const remote = sampleRemoteHost({ hostId: B, name: 'Computer B' });
  setHost(
    LOCAL_HOST_ID,
    hostState({
      remoteHosts: [remote],
      multiHost: { ...sampleHostState().multiHost, role: 'control' },
    }),
  );
  setHost(
    B,
    hostState({
      platform: 'linux',
      features: { ...NO_HOST_FEATURES, favorites: features },
      settings: sampleSettings({ favorites: [LAB] }),
      // WP-107: the other computer tells its level only to a `manage` connection.
      remoteAccess:
        level === 'manage' ? sampleRemoteAccessState({ peer: sampleRemotePeer({ level: 'manage' }) }) : null,
    }),
  );
}

let demo: NewSessionDemo | null = null;

afterEach(() => {
  demo?.stop();
  demo = null;
  resetClientStore();
});

describe('selectFavorites', () => {
  it('lists this computer first, then the others, and finds folders by the rules of each', () => {
    withRemote('control');
    const index = selectFavorites(clientStore.getState());
    expect(index.list.map(({ hostId, name }) => [hostId, name])).toEqual([
      [LOCAL_HOST_ID, 'Shop'],
      [LOCAL_HOST_ID, 'api'],
      [B, 'Lab'],
    ]);
    expect(index.find(LOCAL_HOST_ID, 'd:/WORK/shop')?.name).toBe('Shop');
    expect(index.find(B, '/srv/lab/')?.name).toBe('Lab');
    expect(index.find(B, '/srv/LAB')).toBeNull();
    // A path of another computer is none of this one's favorites.
    expect(index.find(B, SHOP.path)).toBeNull();
    expect(index.find('unknown', SHOP.path)).toBeNull();
  });

  it('stays the same object while the favorites stay (every host.state brings a new list)', () => {
    withRemote('control');
    const before = selectFavorites(clientStore.getState());
    setHost(
      B,
      hostState({
        platform: 'linux',
        settings: sampleSettings({ favorites: [{ ...LAB }] }),
      }),
    );
    expect(selectFavorites(clientStore.getState())).toBe(before);
    setHost(
      B,
      hostState({ platform: 'linux', settings: sampleSettings({ favorites: [{ ...LAB, color: 'red' }] }) }),
    );
    const after = selectFavorites(clientStore.getState());
    expect(after).not.toBe(before);
    // The entries of the other computers keep their identity (their rows do not render again).
    expect(after.list[0]).toBe(before.list[0]);
    expect(after.find(B, LAB.path)?.favorite.color).toBe('red');
  });

  it('a computer without a host state has none (not the ones of this window)', () => {
    withRemote('control');
    updateHost(clientStore, B, () => ({ hostState: null, phase: 'connecting' }));
    expect(selectFavorites(clientStore.getState()).list.map((item) => item.hostId)).toEqual([
      LOCAL_HOST_ID,
      LOCAL_HOST_ID,
    ]);
  });

  it('leaves out a second spelling of a folder', () => {
    setHost(
      LOCAL_HOST_ID,
      hostState({
        settings: sampleSettings({ favorites: [SHOP, sampleFavorite({ path: 'd:\\work\\SHOP\\' })] }),
      }),
    );
    expect(selectFavorites(clientStore.getState()).list).toHaveLength(1);
  });
});

describe('folder icons in the index (WP-128)', () => {
  const TOOLS = sampleFolderIcon({ path: 'D:\\work\\tools', name: '' });

  it('`find` knows a look, `list` (bar, shortcuts) does not; a favorite wins over a look', () => {
    setHost(
      LOCAL_HOST_ID,
      hostState({
        settings: sampleSettings({
          favorites: [SHOP, API],
          folderIcons: [TOOLS, sampleFolderIcon({ path: 'd:\\WORK\\shop', name: 'Look', color: 'red' })],
        }),
      }),
    );
    const index = selectFavorites(clientStore.getState());
    expect(index.list.map((item) => item.name)).toEqual(['Shop', 'api']);
    const tools = index.find(LOCAL_HOST_ID, 'd:\\work\\TOOLS');
    expect(tools).toMatchObject({ name: 'tools', pinned: false, favorite: { ...TOOLS, profileId: null } });
    expect(index.find(LOCAL_HOST_ID, SHOP.path)).toMatchObject({ name: 'Shop', pinned: true });
  });

  it('names are told apart among favorites and looks', () => {
    setHost(
      LOCAL_HOST_ID,
      hostState({
        settings: sampleSettings({
          favorites: [sampleFavorite({ path: 'D:\\a\\api', name: '' })],
          folderIcons: [sampleFolderIcon({ path: 'D:\\b\\api', name: '' })],
        }),
      }),
    );
    const index = selectFavorites(clientStore.getState());
    expect(index.find(LOCAL_HOST_ID, 'D:\\a\\api')?.name).toBe('a\\api');
    expect(index.find(LOCAL_HOST_ID, 'D:\\b\\api')?.name).toBe('b\\api');
  });

  it('a changed look is a new index; the same look again is not', () => {
    setHost(LOCAL_HOST_ID, hostState({ settings: sampleSettings({ favorites: [SHOP], folderIcons: [TOOLS] }) }));
    const before = selectFavorites(clientStore.getState());
    setHost(
      LOCAL_HOST_ID,
      hostState({ settings: sampleSettings({ favorites: [SHOP], folderIcons: [{ ...TOOLS }] }) }),
    );
    expect(selectFavorites(clientStore.getState())).toBe(before);
    setHost(
      LOCAL_HOST_ID,
      hostState({ settings: sampleSettings({ favorites: [SHOP], folderIcons: [{ ...TOOLS, color: 'red' }] }) }),
    );
    expect(selectFavorites(clientStore.getState()).find(LOCAL_HOST_ID, TOOLS.path)?.favorite.color).toBe('red');
  });

  it('only a server that keeps looks and pictures (`features.folderIcons`) gets them', () => {
    setHost(LOCAL_HOST_ID, hostState());
    expect(selectCanEditFolderIcons(clientStore.getState(), LOCAL_HOST_ID)).toBe(false);
    setHost(LOCAL_HOST_ID, hostState({ features: { ...NO_HOST_FEATURES, favorites: true, folderIcons: true } }));
    expect(selectCanEditFolderIcons(clientStore.getState(), LOCAL_HOST_ID)).toBe(true);
    withRemote('control');
    setHost(
      B,
      hostState({ platform: 'linux', features: { ...NO_HOST_FEATURES, favorites: true, folderIcons: true } }),
    );
    expect(selectCanEditFolderIcons(clientStore.getState(), B)).toBe(false);
  });
});

describe('who may change them', () => {
  it('this computer, when its server knows the field', () => {
    setHost(LOCAL_HOST_ID, hostState());
    expect(selectCanEditFavorites(clientStore.getState(), LOCAL_HOST_ID)).toBe(true);
    setHost(LOCAL_HOST_ID, hostState({ features: { ...NO_HOST_FEATURES } }));
    expect(selectCanEditFavorites(clientStore.getState(), LOCAL_HOST_ID)).toBe(false);
    expect(selectEditableHosts(clientStore.getState())).toEqual([]);
  });

  it('another computer only with the level "manage", connected, and a server that knows the field', () => {
    withRemote('control');
    expect(selectEditableHosts(clientStore.getState())).toEqual([LOCAL_HOST_ID]);
    withRemote('manage');
    expect(selectEditableHosts(clientStore.getState())).toEqual([LOCAL_HOST_ID, B]);
    withRemote('manage', false);
    expect(selectEditableHosts(clientStore.getState())).toEqual([LOCAL_HOST_ID]);
    withRemote('manage');
    updateHost(clientStore, B, () => ({ phase: 'connecting' }));
    expect(selectEditableHosts(clientStore.getState())).toEqual([LOCAL_HOST_ID]);
  });
});

describe('changeFavorites', () => {
  async function start(refuse: () => boolean = () => false): Promise<NewSessionDemo> {
    const running = startNewSessionDemo({
      immediate: true,
      hostState: hostState(),
      onCommand: (cmd) =>
        cmd.name === 'settings.update' && refuse()
          ? { ok: false, error: makeError('VALIDATION_FAILED', { path: 'settings' }) }
          : undefined,
    });
    demo = running;
    while (running.connection.status() !== 'open') await new Promise((resolve) => setTimeout(resolve, 1));
    return running;
  }

  it('sends the whole list, only `favorites`', async () => {
    const running = await start();
    await changeFavorites(LOCAL_HOST_ID, (list, rules) => movedFavorite(list, API.path, -1, rules));
    expect(running.commands('settings.update').map((cmd) => cmd.patch)).toEqual([{ favorites: [API, SHOP] }]);
    expect(getFavorite(LOCAL_HOST_ID, 'D:\\WORK\\API')).toEqual(API);
  });

  it('nothing to do sends nothing', async () => {
    const running = await start();
    const result = await changeFavorites(LOCAL_HOST_ID, (list, rules) =>
      withoutFavorite(list, 'D:\\work\\other', rules),
    );
    expect(result).toBeNull();
    expect(running.commands('settings.update')).toEqual([]);
  });

  it('one after the other: a change always sees the result of the one before', async () => {
    const running = await start();
    const results = await Promise.all([
      changeFavorites(LOCAL_HOST_ID, (list, rules) => movedFavorite(list, API.path, -1, rules)),
      changeFavorites(LOCAL_HOST_ID, (list, rules) => withoutFavorite(list, SHOP.path, rules)),
      changeFavorites(LOCAL_HOST_ID, (list) => [...list, LAB]),
    ]);
    expect(running.commands('settings.update').map((cmd) => cmd.patch.favorites)).toEqual([
      [API, SHOP],
      [API],
      [API, LAB],
    ]);
    expect(results.at(-1)?.favorites).toEqual([API, LAB]);
  });

  it('a refused change does not hold up the next one', async () => {
    let updates = 0;
    const running = await start(() => ++updates === 1);
    const first = changeFavorites(LOCAL_HOST_ID, (list, rules) => withoutFavorite(list, API.path, rules));
    const second = changeFavorites(LOCAL_HOST_ID, (list, rules) => movedFavorite(list, API.path, -1, rules));
    await expect(first).rejects.toThrow();
    await second;
    expect(running.commands('settings.update').at(-1)?.patch).toEqual({ favorites: [API, SHOP] });
  });

  it('WP-128: a look that becomes a favorite – both lists in one `settings.update`', async () => {
    const TOOLS = sampleFolderIcon({ path: 'D:\\work\\tools' });
    const running = startNewSessionDemo({
      immediate: true,
      hostState: hostState({ settings: sampleSettings({ favorites: [SHOP, API], folderIcons: [TOOLS] }) }),
    });
    demo = running;
    while (running.connection.status() !== 'open') await new Promise((resolve) => setTimeout(resolve, 1));
    expect(getFolderLook(LOCAL_HOST_ID, TOOLS.path)).toEqual({ look: { ...TOOLS, profileId: null }, pinned: false });
    const next = { ...TOOLS, profileId: null };
    await changeFolderLists(LOCAL_HOST_ID, (lists, rules) => withFolderLook(lists, next, true, rules, TOOLS.path));
    expect(running.commands('settings.update').map((cmd) => cmd.patch)).toEqual([
      { favorites: [SHOP, API, next], folderIcons: [] },
    ]);
    expect(getFolderLook(LOCAL_HOST_ID, TOOLS.path)).toEqual({ look: next, pinned: true });
  });

  it('a refusal restores the list and rejects', async () => {
    await start(() => true);
    await expect(
      changeFavorites(LOCAL_HOST_ID, (list, rules) => withoutFavorite(list, API.path, rules)),
    ).rejects.toThrow();
    expect(selectFavorites(clientStore.getState()).list.map((item) => item.favorite)).toEqual([SHOP, API]);
  });
});
