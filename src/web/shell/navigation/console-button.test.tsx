import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '@web/i18n';
import { NAVIGATION_ENTRIES, NAVIGATION_SESSION_KEYS } from '@web/playground/navigation-scenario';
import { startScenario, type RunningScenario } from '@web/playground/PlaygroundScenario';
import { updateSettings } from '@web/state/settings';
import { resetClientStore } from '@web/state/store';
import { AppShell } from '../AppShell';
import { registerShellRequestHandler } from '../requests';
import { getSidePanelTab } from '../side-panel/state';
import { FeatureSlotsProvider, type FeatureSlots } from '../slots';
import { installShortcutListener } from '../shortcuts';
import { resetRename } from './rename';
import { resetTerminalOpenRequests, showSessionTerminal, useTerminalOpenRequest } from './session-actions';
import { resetSidebarView } from './sidebar-view';

/**
 * WP-97 (ADR-238): "Open shell as window" – header button, submenu of the "…" menu, Alt+K. WP-153 (ADR-304):
 * with a pseudo console the header button shows or hides the terminal tab, its chevron starts new terminals.
 */

vi.setConfig({ testTimeout: 60_000 });

let running: RunningScenario | null = null;
const cleanups: (() => void)[] = [];

afterEach(() => {
  act(() => {
    resetRename();
    resetSidebarView();
    resetTerminalOpenRequests();
    setLanguage('en');
  });
  running?.stop();
  running = null;
  for (const cleanup of cleanups.splice(0)) cleanup();
  resetClientStore();
  window.history.replaceState(null, '', '/');
});

/**
 * WP-99: stand-ins for the terminal feature (a panel with an active view and xterm's text area,
 * focused on mount like the real one) and the composer (target of `focusSessionInput`). WP-153: the
 * panel names the start the shell asked for (`mode:shell`, never taken here).
 */
function TestTerminalPanel({ sessionKey }: { sessionKey: string }) {
  const input = useRef<HTMLTextAreaElement>(null);
  const request = useTerminalOpenRequest(sessionKey);
  useEffect(() => {
    input.current?.focus();
  }, []);
  return (
    <div
      data-slot="terminal-panel"
      data-open-request={request === null ? '' : `${request.mode}:${request.shell ?? 'default'}`}
    >
      <div data-slot="terminal-view" data-active="true">
        <textarea ref={input} aria-label="Terminal input" className="xterm-helper-textarea" />
      </div>
    </div>
  );
}

function TestComposer(_props: { sessionKey: string }) {
  return (
    <div data-slot="composer">
      <textarea aria-label="Message" />
    </div>
  );
}

const SLOTS: Partial<FeatureSlots> = { TerminalPanel: TestTerminalPanel, Composer: TestComposer };

async function start(options: { terminal?: boolean; shellWindow?: boolean } = {}): Promise<RunningScenario> {
  running = startScenario('navigation');
  const hostState = running.host.hostState;
  if (options.terminal === true || options.shellWindow === false) {
    running.host.setHostState({
      ...hostState,
      terminalAvailable: options.terminal === true,
      capabilities: { ...hostState.capabilities, shellWindow: options.shellWindow !== false },
    });
  }
  cleanups.push(installShortcutListener());
  render(
    <FeatureSlotsProvider slots={SLOTS}>
      <AppShell />
    </FeatureSlotsProvider>,
  );
  await screen.findByRole('heading', { level: 1, name: 'Refactoring Auth-Service' });
  return running;
}

function shellCommands(scenario: RunningScenario) {
  return scenario.host.commands.filter((cmd) => cmd.name === 'session.openShell');
}

describe('header button without a pseudo console (WP-97)', () => {
  it('opens the default shell as a window; the chevron offers every shell and the console settings', async () => {
    const scenario = await start();
    const user = userEvent.setup();
    const group = screen.getByRole('group', { name: 'Terminal and shells' });
    await user.click(
      within(group).getByRole('button', { name: 'Open Command Prompt (cmd) in the project folder' }),
    );
    await waitFor(() => {
      expect(shellCommands(scenario)).toEqual([
        { name: 'session.openShell', entryId: NAVIGATION_ENTRIES.auth, shell: 'cmd' },
      ]);
    });

    await user.click(within(group).getByRole('button', { name: 'Choose shell' }));
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Command Prompt (cmd)DefaultAlt+K', 'PowerShell', 'Git Bash', 'Console settings…']);
    await user.click(within(menu).getByRole('menuitem', { name: 'Git Bash' }));
    await waitFor(() => {
      expect(shellCommands(scenario).at(-1)).toEqual({
        name: 'session.openShell',
        entryId: NAVIGATION_ENTRIES.auth,
        shell: 'gitbash',
      });
    });

    const sections: (string | undefined)[] = [];
    cleanups.push(
      registerShellRequestHandler('settings', (request) => {
        sections.push(request.section);
        return true;
      }),
    );
    await user.click(within(group).getByRole('button', { name: 'Choose shell' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Console settings…' }));
    expect(sections).toEqual(['console']);
  });

  it('follows the default shell of the settings', async () => {
    const scenario = await start();
    const user = userEvent.setup();
    await act(async () => {
      await updateSettings({
        console: {
          defaultShell: 'powershell',
          gitBashWindow: 'mintty',
          gitDir: null,
          terminalEmulator: null,
        },
      });
    });
    await user.click(await screen.findByRole('button', { name: 'Open PowerShell in the project folder' }));
    await waitFor(() => {
      expect(shellCommands(scenario).at(-1)).toMatchObject({ shell: 'powershell' });
    });
  });
});

describe('"…" menu and Alt+K (WP-97)', () => {
  it('the submenu opens the chosen shell', async () => {
    const scenario = await start();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Session actions' }));
    const menu = await screen.findByRole('menu');
    // By keyboard: the pointer grace area of a submenu needs real geometry (happy-dom has none).
    act(() => {
      within(menu).getByRole('menuitem', { name: 'Open shell as window' }).focus();
    });
    await user.keyboard('{ArrowRight}');
    const sub = await screen.findByRole('menuitem', { name: 'PowerShell' });
    await waitFor(() => {
      expect(document.activeElement?.textContent).toContain('Command Prompt (cmd)');
    });
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(sub);
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(shellCommands(scenario)).toEqual([
        { name: 'session.openShell', entryId: NAVIGATION_ENTRIES.auth, shell: 'powershell' },
      ]);
    });
  });

  it('Alt+K opens the default shell of the selected session', async () => {
    const scenario = await start();
    const user = userEvent.setup();
    await user.keyboard('{Alt>}k{/Alt}');
    await waitFor(() => {
      expect(shellCommands(scenario)).toEqual([
        { name: 'session.openShell', entryId: NAVIGATION_ENTRIES.auth, shell: 'cmd' },
      ]);
    });
  });
});

/** The open request the stand-in panel shows (`mode:shell`), '' = none. */
function openRequest(): string | null {
  return document.querySelector('[data-slot="terminal-panel"]')?.getAttribute('data-open-request') ?? null;
}

describe('terminal button (WP-99, WP-153)', () => {
  const SESSION = NAVIGATION_SESSION_KEYS.auth;

  it('without a pseudo console the chevron offers no terminal', async () => {
    await start();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Choose shell' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).queryByText('New terminal in panel')).toBeNull();
    expect(within(menu).queryByRole('menuitem', { name: 'Open as window' })).toBeNull();
  });

  it('shows and hides the terminal tab with the default shell and focuses the terminal', async () => {
    await start({ terminal: true });
    const user = userEvent.setup();
    const group = screen.getByRole('group', { name: 'Terminal and shells' });
    const button = within(group).getByRole('button', { name: 'Terminal in panel (Command Prompt (cmd))' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    await user.click(button);
    await waitFor(() => {
      expect(getSidePanelTab(SESSION)).toBe('terminal');
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Terminal input' }));
    });
    // The panel makes sure a terminal runs (its default shell).
    expect(openRequest()).toBe('ensure:default');
    expect(button.getAttribute('aria-pressed')).toBe('true');

    await user.click(button);
    await waitFor(() => {
      expect(getSidePanelTab(SESSION)).toBeNull();
    });
    expect(button.getAttribute('aria-pressed')).toBe('false');
  });

  it('the chevron starts one more terminal in the panel, a shell window or the settings', async () => {
    const scenario = await start({ terminal: true });
    const user = userEvent.setup();
    const group = screen.getByRole('group', { name: 'Terminal and shells' });
    await user.click(within(group).getByRole('button', { name: 'Choose shell' }));
    const menu = await screen.findByRole('menu');
    expect(menu.textContent).toContain('New terminal in panel');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual([
      'Command Prompt (cmd)DefaultAlt+Shift+T',
      'PowerShell',
      'Git Bash',
      'Open as window',
      'Console settings…',
    ]);
    await user.click(within(menu).getByRole('menuitem', { name: 'PowerShell' }));
    await waitFor(() => {
      expect(getSidePanelTab(SESSION)).toBe('terminal');
    });
    expect(openRequest()).toBe('new:powershell');
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Terminal input' }));
    });
    expect(shellCommands(scenario)).toEqual([]);

    // "Open as window" – by keyboard: the pointer grace area of a submenu needs real geometry.
    await user.click(within(group).getByRole('button', { name: 'Choose shell' }));
    const again = await screen.findByRole('menu');
    act(() => {
      within(again).getByRole('menuitem', { name: 'Open as window' }).focus();
    });
    await user.keyboard('{ArrowRight}');
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe('Command Prompt (cmd)DefaultAlt+K');
    });
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    await waitFor(() => {
      expect(shellCommands(scenario)).toEqual([
        { name: 'session.openShell', entryId: NAVIGATION_ENTRIES.auth, shell: 'gitbash' },
      ]);
    });
  });

  it('shows the button without shell windows while the terminal works (another computer, a server)', async () => {
    await start({ terminal: true, shellWindow: false });
    const user = userEvent.setup();
    const group = screen.getByRole('group', { name: 'Terminal and shells' });
    expect(
      within(group).getByRole('button', { name: 'Terminal in panel (Command Prompt (cmd))' }),
    ).toBeTruthy();
    await user.click(within(group).getByRole('button', { name: 'Choose shell' }));
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Command Prompt (cmd)DefaultAlt+Shift+T', 'PowerShell', 'Git Bash', 'Console settings…']);
  });

  it('no button without shell windows and without a pseudo console', async () => {
    await start({ shellWindow: false });
    expect(screen.queryByRole('group', { name: 'Terminal and shells' })).toBeNull();
  });

  it('Alt+T opens the terminal; Alt+T in the terminal goes back to the message field', async () => {
    await start({ terminal: true });
    const user = userEvent.setup();
    // From the message field (the start focuses it a few frames later – wait for that first).
    const message = screen.getByRole('textbox', { name: 'Message' });
    await user.click(message);
    await waitFor(() => {
      expect(document.activeElement).toBe(message);
    });
    await user.keyboard('{Alt>}t{/Alt}');
    const input = await screen.findByRole('textbox', { name: 'Terminal input' });
    await waitFor(() => {
      expect(document.activeElement).toBe(input);
    });
    expect(openRequest()).toBe('ensure:default');
    await user.keyboard('{Alt>}t{/Alt}');
    await waitFor(() => {
      expect(document.activeElement?.closest('[data-slot="composer"]')).not.toBeNull();
    });
    expect(getSidePanelTab(SESSION)).toBe('terminal');
  });

  it('Alt+Shift+T asks for one more terminal with the default shell – also from the terminal', async () => {
    await start({ terminal: true });
    const user = userEvent.setup();
    const message = screen.getByRole('textbox', { name: 'Message' });
    await user.click(message);
    await user.keyboard('{Alt>}{Shift>}T{/Shift}{/Alt}');
    await waitFor(() => {
      expect(getSidePanelTab(SESSION)).toBe('terminal');
    });
    // `new` is not replaced by the `ensure` of opening the panel.
    expect(openRequest()).toBe('new:default');
  });

  it('"Show terminal with claude" opens the tab without a start request', async () => {
    await start({ terminal: true });
    act(() => {
      showSessionTerminal(SESSION, `tm_${'c'.repeat(32)}`);
    });
    await waitFor(() => {
      expect(getSidePanelTab(SESSION)).toBe('terminal');
    });
    expect(openRequest()).toBe('');
  });

  it('the "…" menu has "Terminal in panel" with Alt+T, before "Open shell as window"', async () => {
    await start({ terminal: true });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Session actions' }));
    const menu = await screen.findByRole('menu');
    const item = within(menu).getByRole('menuitem', { name: /Terminal in panel/ });
    expect(item.textContent).toContain('Alt+T');
    const labels = within(menu)
      .getAllByRole('menuitem')
      .map((entry) => entry.textContent);
    expect(labels.indexOf('Terminal in panelAlt+T')).toBe(labels.indexOf('Open shell as window') - 1);
  });
});
