import { AppWindowIcon, ChevronDownIcon, SettingsIcon, TerminalIcon } from 'lucide-react';
import { useRef } from 'react';
import type { SessionSummary, ShellKind } from '@shared/model';
import { useT } from '@web/i18n';
import { effectiveShell } from '@web/lib/shells';
import { useSessionCapabilities, useSessionPaths } from '@web/state/host-platform';
import { sessionAllows, useTerminalAvailable } from '@web/state/hosts';
import { useSettings } from '@web/state/settings';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@web/ui/dropdown-menu';
import { IconButton } from '@web/ui/icon-button';
import { Kbd } from '@web/ui/kbd';
import { requestShell } from '../requests';
import { useSidePanelTab } from '../side-panel/state';
import { shortcutKeyLabels } from '../shortcuts';
import { OPEN_SHELL_KEYS, openShellIn, SHELL_LABELS, useSessionShells } from './session-shells';
import {
  NEW_TERMINAL_KEYS,
  OPEN_TERMINAL_KEYS,
  openNewTerminal,
  toggleTerminalPanel,
} from './session-terminal';

/**
 * What the console button of a session can do (WP-153): the terminal in the side panel (a pseudo console
 * on the session's computer, also through the relay – ADR-244) and shell windows (only on this computer's
 * desktop: `capabilities.shellWindow` and `sessionAllows(…, 'session.openShell')`). The header shows the
 * button when either works.
 */
export function useConsoleAccess(sessionKey: string): { terminal: boolean; windows: boolean } {
  const terminal = useTerminalAvailable(sessionKey);
  const shellWindow = useSessionCapabilities(sessionKey).shellWindow;
  return { terminal, windows: shellWindow && sessionAllows(sessionKey, 'session.openShell') };
}

/**
 * The console button in the session header, a split button (WP-97, ADR-238; WP-153, ADR-304):
 * - With a pseudo console the icon shows or hides the terminal tab of the side panel (Alt+T opens it;
 *   `aria-pressed` like the panel buttons) – the panel starts the default shell of the settings when the
 *   session has no terminal. The chevron offers "New terminal in panel" with every shell (the default
 *   one: Alt+Shift+T), "Open as window" with every shell (the default one: Alt+K) and the console settings.
 * - Without a pseudo console the icon opens the default shell as a window (Alt+K), the chevron the shells
 *   as windows and the settings.
 * WP-105: on Linux the shells that computer has. Shown by the header only in a wide header – in a narrow
 * one the "…" menu has the same actions. Outside the `<header>` status line (ADR-042).
 */
export function ConsoleButton({ sessionKey, summary }: { sessionKey: string; summary: SessionSummary }) {
  const t = useT();
  // WP-104: the shells of the session's computer; a setting it does not offer falls back to its default.
  // WP-105: on Linux the installed ones (`shell.detect` of that computer).
  const flavor = useSessionPaths(sessionKey).flavor;
  const choices = useSessionShells(sessionKey);
  const preferred = effectiveShell(useSettings().console.defaultShell, flavor, choices);
  const shellKeys = shortcutKeyLabels(OPEN_SHELL_KEYS, t).join('+');
  const terminalKeys = shortcutKeyLabels(OPEN_TERMINAL_KEYS, t).join('+');
  const newTerminalKeys = shortcutKeyLabels(NEW_TERMINAL_KEYS, t).join('+');
  const { terminal, windows } = useConsoleAccess(sessionKey);
  const panelOpen = useSidePanelTab(sessionKey) === 'terminal';
  // The terminal takes the focus – the menu must not hand it back to the chevron.
  const keepFocus = useRef(false);
  const shellName = t(SHELL_LABELS[preferred]);

  const windowItems = (keys: string) =>
    choices.map((shell) => (
      <DropdownMenuItem
        key={shell}
        data-choice={shell}
        data-target="window"
        onSelect={() => {
          openShellIn(sessionKey, summary, shell);
        }}
      >
        {t(SHELL_LABELS[shell])}
        <DefaultHint shell={shell} preferred={preferred} keys={keys} />
      </DropdownMenuItem>
    ));

  return (
    <div
      role="group"
      aria-label={t('navigation.shells.group')}
      data-slot="console-button"
      className="flex items-center"
    >
      {terminal ? (
        <IconButton
          label={t('navigation.shells.terminal', { shell: shellName })}
          shortcut={<Kbd>{terminalKeys}</Kbd>}
          tooltipSide="bottom"
          aria-pressed={panelOpen}
          data-shell={preferred}
          data-target="panel"
          className="text-muted-foreground aria-pressed:bg-accent aria-pressed:text-accent-foreground"
          onClick={() => {
            toggleTerminalPanel(sessionKey);
          }}
        >
          <TerminalIcon aria-hidden />
        </IconButton>
      ) : (
        <IconButton
          label={t('navigation.shells.open', { shell: shellName })}
          shortcut={<Kbd>{shellKeys}</Kbd>}
          tooltipSide="bottom"
          data-shell={preferred}
          data-target="window"
          className="text-muted-foreground"
          onClick={() => {
            openShellIn(sessionKey, summary, preferred);
          }}
        >
          <TerminalIcon aria-hidden />
        </IconButton>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton
            label={t('navigation.shells.choose')}
            tooltipSide="bottom"
            data-slot="console-button-menu"
            className="text-muted-foreground w-4"
          >
            <ChevronDownIcon aria-hidden />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="min-w-56"
          onCloseAutoFocus={(event) => {
            if (!keepFocus.current) return;
            keepFocus.current = false;
            event.preventDefault();
          }}
        >
          {terminal ? (
            <>
              <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">
                {t('navigation.shells.newTerminal')}
              </DropdownMenuLabel>
              {choices.map((shell) => (
                <DropdownMenuItem
                  key={shell}
                  data-choice={shell}
                  data-target="panel"
                  onSelect={() => {
                    keepFocus.current = true;
                    openNewTerminal(sessionKey, shell);
                  }}
                >
                  {t(SHELL_LABELS[shell])}
                  <DefaultHint shell={shell} preferred={preferred} keys={newTerminalKeys} />
                </DropdownMenuItem>
              ))}
              {windows ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger data-choice="window">
                      <AppWindowIcon aria-hidden />
                      {t('navigation.shells.asWindow')}
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="min-w-52">
                      {windowItems(shellKeys)}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                </>
              ) : null}
            </>
          ) : (
            windowItems(shellKeys)
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            data-choice="settings"
            onSelect={() => {
              requestShell({ kind: 'settings', section: 'console' });
            }}
          >
            <SettingsIcon aria-hidden />
            {t('navigation.shells.settings')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** "Default" and the shortcut after the default shell of a menu. */
function DefaultHint({ shell, preferred, keys }: { shell: ShellKind; preferred: ShellKind; keys: string }) {
  const t = useT();
  if (shell !== preferred) return null;
  return (
    <>
      <span className="text-muted-foreground text-xs">{t('navigation.shells.default')}</span>
      <DropdownMenuShortcut>{keys}</DropdownMenuShortcut>
    </>
  );
}
