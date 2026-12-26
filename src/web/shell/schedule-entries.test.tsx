import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID, type HostId } from '@shared/common';
import { NO_HOST_FEATURES, type Favorite, type HostFeatures, type HostState } from '@shared/model';
import {
  SAMPLE_REMOTE_HOST_ID,
  sampleFavorite,
  sampleGitWorktree,
  sampleHostState,
  sampleId,
  sampleProfileSummary,
  sampleRemoteAccessState,
  sampleRemoteHost,
  sampleRemotePeer,
  sampleSettings,
  sampleSummary,
} from '@shared/samples';
import { setLanguage } from '@web/i18n';
import { clientStore, resetClientStore, updateHost } from '@web/state/store';
import { TooltipProvider } from '@web/ui/tooltip';
import { useCanCreateSchedule } from './navigation/schedules';
import { startNewSessionDemo, type NewSessionDemo } from './new-session/demo-host';
import { closeNewSession, NewSessionDialog, openNewSession } from './NewSessionDialog';
import { NewSessionForm } from './NewSessionForm';
import { registerShellRequestHandler, type ShellRequestOf } from './requests';
import { SettingsMenu } from './SettingsMenu';
import { Sidebar } from './Sidebar';
import { FeatureSlotsProvider, type FeatureSlots } from './slots';

/**
 * WP-160 (§4.2, §4.9): the ways into the dialog "Schedules" – "Schedules…" of the settings menu, "Run
 * regularly…" of "New session" (computer, folder, profile, worktree choice) and of a favorite's menus
 * (folder, profile). Only for computers with `features.schedules`, only while features/schedules fills
 * the slot, on another computer only at the level "Manage".
 */

vi.setConfig({ testTimeout: 60_000 });

const WORK = sampleId('pf', 2);
const PROFILES = [
  sampleProfileSummary(),
  sampleProfileSummary({ id: WORK, name: 'Work', color: 'blue', isDefault: false, builtin: false }),
];
const AUTH = sampleFavorite({ path: 'D:\\work\\auth-service', name: 'Auth', profileId: WORK });
const SHOP = sampleFavorite({ path: 'D:\\work\\shop', name: 'Shop', color: 'green' });

function StubSchedules() {
  return null;
}
const SLOTS: Partial<FeatureSlots> = { Schedules: StubSchedules };

const requests: ShellRequestOf<'schedules'>[] = [];
const cleanups: (() => void)[] = [];
let demo: NewSessionDemo | null = null;

/** Takes the request `schedules` (registered after the render: the newest handler is asked first). */
function captureRequests(): void {
  cleanups.push(
    registerShellRequestHandler('schedules', (request) => {
      requests.push(request);
      return true;
    }),
  );
}

afterEach(() => {
  act(() => {
    closeNewSession();
    setLanguage('en');
  });
  for (const cleanup of cleanups.splice(0)) cleanup();
  requests.length = 0;
  demo?.stop();
  demo = null;
  resetClientStore();
});

function features(p: Partial<HostFeatures> = {}): HostFeatures {
  return { ...NO_HOST_FEATURES, favorites: true, schedules: true, ...p };
}

function giveHost(hostId: HostId, hostState: HostState, p: { phase?: 'open' | 'reconnecting' } = {}): void {
  const phase = p.phase ?? 'open';
  act(() => {
    updateHost(clientStore, hostId, () => ({
      hostState,
      phase,
      status: phase,
      everConnected: true,
      summariesLoaded: true,
    }));
  });
}

function localState(p: Partial<HostState> = {}): HostState {
  return sampleHostState({ profiles: PROFILES, defaultProfileId: WORK, features: features(), ...p });
}

describe('"Schedules…" in the settings menu', () => {
  async function openMenu(slots: Partial<FeatureSlots> = SLOTS): Promise<HTMLElement> {
    render(
      <FeatureSlotsProvider slots={slots}>
        <TooltipProvider>
          <SettingsMenu />
        </TooltipProvider>
      </FeatureSlotsProvider>,
    );
    captureRequests();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Settings' }));
    return screen.findByRole('menu');
  }

  it('opens the dialog once the menu has closed', async () => {
    giveHost(LOCAL_HOST_ID, localState());
    const menu = await openMenu();
    await userEvent.setup().click(within(menu).getByRole('menuitem', { name: 'Schedules…' }));
    await waitFor(() => {
      expect(requests).toEqual([{ kind: 'schedules' }]);
    });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('not without a computer with plans, not without features/schedules', async () => {
    giveHost(LOCAL_HOST_ID, localState({ features: features({ schedules: false }) }));
    const menu = await openMenu();
    expect(within(menu).queryByRole('menuitem', { name: 'Schedules…' })).toBeNull();
    act(() => {
      resetClientStore();
    });
    giveHost(LOCAL_HOST_ID, localState());
    expect(within(menu).getByRole('menuitem', { name: 'Schedules…' })).toBeTruthy();
  });

  it('without the slot there is no entry; German', async () => {
    giveHost(LOCAL_HOST_ID, localState());
    const menu = await openMenu({});
    expect(within(menu).queryByRole('menuitem', { name: 'Schedules…' })).toBeNull();
    act(() => {
      setLanguage('de');
    });
    expect(within(menu).queryByRole('menuitem', { name: 'Zeitpläne…' })).toBeNull();
  });

  it('German', async () => {
    giveHost(LOCAL_HOST_ID, localState());
    const menu = await openMenu();
    act(() => {
      setLanguage('de');
    });
    expect(within(menu).getByRole('menuitem', { name: 'Zeitpläne…' })).toBeTruthy();
  });
});

describe('"Run regularly…" in "New session"', () => {
  function renderForm(cwd = 'D:\\work\\sample', slots: Partial<FeatureSlots> = SLOTS) {
    render(
      <FeatureSlotsProvider slots={slots}>
        <TooltipProvider>
          <NewSessionForm initialCwd={cwd} />
        </TooltipProvider>
      </FeatureSlotsProvider>,
    );
    captureRequests();
  }

  it('opens the form of a new plan with computer, folder and profile of the dialog', async () => {
    giveHost(LOCAL_HOST_ID, localState());
    renderForm();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Run regularly…' }));
    await waitFor(() => {
      expect(requests).toEqual([
        {
          kind: 'schedules',
          hostId: LOCAL_HOST_ID,
          draft: { cwd: 'D:\\work\\sample', profileId: WORK, worktree: false },
        },
      ]);
    });
  });

  it('an empty folder stays out of the draft', async () => {
    giveHost(LOCAL_HOST_ID, localState());
    renderForm('');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Run regularly…' }));
    await waitFor(() => {
      expect(requests[0]?.draft).toEqual({ profileId: WORK, worktree: false });
    });
  });

  it('not for a computer without plans or without features/schedules', () => {
    giveHost(LOCAL_HOST_ID, localState({ features: features({ schedules: false }) }));
    const { unmount } = render(
      <FeatureSlotsProvider slots={SLOTS}>
        <TooltipProvider>
          <NewSessionForm />
        </TooltipProvider>
      </FeatureSlotsProvider>,
    );
    expect(screen.queryByRole('button', { name: 'Run regularly…' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Create session' })).toBeTruthy();
    unmount();
    giveHost(LOCAL_HOST_ID, localState());
    renderForm('D:\\work\\sample', {});
    expect(screen.queryByRole('button', { name: 'Run regularly…' })).toBeNull();
  });

  it('closes the dialog "New session" first', async () => {
    giveHost(LOCAL_HOST_ID, localState());
    render(
      <FeatureSlotsProvider slots={SLOTS}>
        <TooltipProvider>
          <NewSessionDialog />
        </TooltipProvider>
      </FeatureSlotsProvider>,
    );
    captureRequests();
    act(() => {
      openNewSession({ cwd: 'D:\\work\\sample' });
    });
    const dialog = await screen.findByRole('dialog', { name: 'New session' });
    await userEvent.setup().click(within(dialog).getByRole('button', { name: 'Run regularly…' }));
    await waitFor(() => {
      expect(requests).toHaveLength(1);
    });
    expect(screen.queryByRole('dialog', { name: 'New session' })).toBeNull();
    expect(requests[0]?.draft?.cwd).toBe('D:\\work\\sample');
  });

  it('a new worktree per run when the switch is on with a new branch; not for an existing worktree', async () => {
    demo = startNewSessionDemo({
      immediate: true,
      hostState: localState({ features: features({ git: true }) }),
      onCommand: (cmd) =>
        cmd.name === 'worktree.list'
          ? {
              ok: true,
              result: {
                repoRoot: 'D:\\work\\sample',
                worktrees: [
                  sampleGitWorktree(),
                  sampleGitWorktree({
                    path: 'D:\\work\\sample\\.claude\\worktrees\\feature-a',
                    branch: 'feature/a',
                    main: false,
                  }),
                ],
              },
            }
          : undefined,
    });
    const running = demo;
    await waitFor(() => {
      expect(running.connection.status()).toBe('open');
    });
    renderForm('D:\\work\\sample\\src');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('switch', { name: 'In its own worktree' }));
    await user.click(screen.getByRole('button', { name: 'Run regularly…' }));
    await waitFor(() => {
      expect(requests[0]?.draft).toEqual({ cwd: 'D:\\work\\sample\\src', profileId: WORK, worktree: true });
    });
    await user.click(screen.getByRole('radio', { name: 'Existing worktree' }));
    await user.click(screen.getByRole('button', { name: 'Run regularly…' }));
    await waitFor(() => {
      expect(requests[1]?.draft?.worktree).toBe(false);
    });
  });

  it('German', () => {
    act(() => {
      setLanguage('de');
    });
    giveHost(LOCAL_HOST_ID, localState());
    renderForm();
    expect(screen.getByRole('button', { name: 'Regelmäßig ausführen…' })).toBeTruthy();
  });
});

describe('WP-161: "Start later or regularly…" in "New session"', () => {
  function renderForm() {
    render(
      <FeatureSlotsProvider slots={SLOTS}>
        <TooltipProvider>
          <NewSessionForm initialCwd={'D:\\work\\sample'} />
        </TooltipProvider>
      </FeatureSlotsProvider>,
    );
    captureRequests();
  }

  it('a computer with one-off plans: the form of a new plan starts as "once"', async () => {
    giveHost(LOCAL_HOST_ID, localState({ features: features({ schedulesV2: true }) }));
    renderForm();
    expect(screen.queryByRole('button', { name: 'Run regularly…' })).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Start later or regularly…' }));
    await waitFor(() => {
      expect(requests).toEqual([
        {
          kind: 'schedules',
          hostId: LOCAL_HOST_ID,
          draft: { cwd: 'D:\\work\\sample', profileId: WORK, worktree: false, once: true },
        },
      ]);
    });
  });

  it('without them unchanged; German', () => {
    giveHost(LOCAL_HOST_ID, localState());
    renderForm();
    expect(screen.queryByRole('button', { name: 'Start later or regularly…' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Run regularly…' })).toBeTruthy();
    act(() => {
      setLanguage('de');
    });
    giveHost(LOCAL_HOST_ID, localState({ features: features({ schedulesV2: true }) }));
    expect(screen.getByRole('button', { name: 'Später oder regelmäßig starten…' })).toBeTruthy();
  });
});

describe('"Run regularly…" of a favorite', () => {
  async function renderSidebar(favoritesList: Favorite[] = [AUTH, SHOP], p: Partial<HostState> = {}) {
    const state = localState(p);
    giveHost(LOCAL_HOST_ID, { ...state, settings: sampleSettings({ favorites: favoritesList }) });
    act(() => {
      updateHost(clientStore, LOCAL_HOST_ID, () => ({
        summaries: {
          [sampleId('en', 1)]: sampleSummary({ entryId: sampleId('en', 1), cwd: AUTH.path, title: 'Login' }),
        },
      }));
    });
    render(
      <FeatureSlotsProvider slots={SLOTS}>
        <Sidebar />
      </FeatureSlotsProvider>,
    );
    captureRequests();
    // The bar is a lazy chunk.
    await waitFor(() => {
      expect(document.querySelector('[data-slot="favorites-bar"][role="toolbar"]')).not.toBeNull();
    });
  }

  /** A tile of the bar (the "+" of the favorite's group has the same name). */
  function tile(name: string): HTMLElement {
    const bar = document.querySelector<HTMLElement>('[data-slot="favorites-bar"][role="toolbar"]');
    if (bar === null) throw new Error('bar missing');
    return within(bar).getByRole('button', { name });
  }

  async function tileMenu(name: string): Promise<HTMLElement> {
    fireEvent.contextMenu(tile(name));
    return screen.findByRole('menu');
  }

  it('the menu of a tile: folder and profile of the favorite', async () => {
    await renderSidebar();
    const user = userEvent.setup();
    await user.click(
      within(await tileMenu('New session in Auth')).getByRole('menuitem', { name: 'Run regularly…' }),
    );
    expect(requests).toEqual([
      { kind: 'schedules', hostId: LOCAL_HOST_ID, draft: { cwd: AUTH.path, profileId: WORK } },
    ]);
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull();
    });
    // Without a profile of its own: only the folder.
    await user.click(
      within(await tileMenu('New session in Shop')).getByRole('menuitem', { name: 'Run regularly…' }),
    );
    expect(requests[1]).toEqual({ kind: 'schedules', hostId: LOCAL_HOST_ID, draft: { cwd: SHOP.path } });
  });

  it('the menu of the favorite’s group in the sidebar', async () => {
    await renderSidebar();
    const header = document.querySelector<HTMLElement>('[data-group-toggle]');
    expect(header?.textContent).toContain('Auth');
    fireEvent.contextMenu(header?.parentElement ?? document.body);
    const menu = await screen.findByRole('menu');
    await userEvent.setup().click(within(menu).getByRole('menuitem', { name: 'Run regularly…' }));
    expect(requests).toEqual([
      { kind: 'schedules', hostId: LOCAL_HOST_ID, draft: { cwd: AUTH.path, profileId: WORK } },
    ]);
  });

  it('not for a computer without plans', async () => {
    await renderSidebar([AUTH], { features: features({ schedules: false }) });
    const menu = await tileMenu('New session in Auth');
    expect(within(menu).getByRole('menuitem', { name: 'New session with options…' })).toBeTruthy();
    expect(within(menu).queryByRole('menuitem', { name: 'Run regularly…' })).toBeNull();
  });

  it('German', async () => {
    act(() => {
      setLanguage('de');
    });
    await renderSidebar([AUTH]);
    const menu = await tileMenu('Neue Session in Auth');
    expect(within(menu).getByRole('menuitem', { name: 'Regelmäßig ausführen…' })).toBeTruthy();
  });
});

describe('who may create a plan', () => {
  function Probe({ hostId }: { hostId: HostId }) {
    return <span data-testid="probe" data-can={String(useCanCreateSchedule(hostId))} />;
  }

  function can(): string | null {
    return screen.getByTestId('probe').getAttribute('data-can');
  }

  it('another computer only at the level "Manage" and only while its connection is open', () => {
    giveHost(LOCAL_HOST_ID, localState({ remoteHosts: [sampleRemoteHost()] }));
    const remote = sampleHostState({ features: features() });
    giveHost(SAMPLE_REMOTE_HOST_ID, remote);
    render(
      <FeatureSlotsProvider slots={SLOTS}>
        <Probe hostId={SAMPLE_REMOTE_HOST_ID} />
      </FeatureSlotsProvider>,
    );
    // "Control": no plan from here.
    expect(can()).toBe('false');
    const managed = {
      ...remote,
      remoteAccess: sampleRemoteAccessState({ peer: sampleRemotePeer({ level: 'manage' }) }),
    };
    giveHost(SAMPLE_REMOTE_HOST_ID, managed);
    expect(can()).toBe('true');
    giveHost(SAMPLE_REMOTE_HOST_ID, managed, { phase: 'reconnecting' });
    expect(can()).toBe('false');
    giveHost(SAMPLE_REMOTE_HOST_ID, { ...managed, features: features({ schedules: false }) });
    expect(can()).toBe('false');
  });
});
