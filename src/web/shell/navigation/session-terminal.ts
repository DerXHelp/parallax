import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { EntryId, TerminalId } from '@shared/common';
import type { ShellKind } from '@shared/model';
import { sendCommand } from '@web/state/hooks';
import { selectTerminalAvailable } from '@web/state/hosts';
import { clientStore } from '@web/state/store';
import { requestShell } from '../requests';
import { closeSidePanel, getSidePanelTab, openSidePanel } from '../side-panel/state';
import { trackHandoff } from './handoff';

/** WP-99: "Terminal in panel" – opens the terminal tab of the side panel (help `?`, menu hint). */
export const OPEN_TERMINAL_KEYS = 'Alt+T';

/** WP-153: one more terminal with the default shell in the side panel (help `?`, menu hint). */
export const NEW_TERMINAL_KEYS = 'Alt+Shift+T';

/** Frames to wait for the terminal view (its lazy chunk loads on the first open). */
const TERMINAL_FOCUS_FRAMES = 300;

/**
 * Moves the focus into the active terminal of the session's terminal tab once it is rendered
 * (WP-99: `[data-slot="terminal-view"][data-active="true"]`, xterm's helper text area).
 */
export function focusSessionTerminal(sessionKey: string, frames = TERMINAL_FOCUS_FRAMES): void {
  const attempt = (left: number) => {
    const pane = document.querySelector(`[data-session-key="${sessionKey}"]`);
    const input = pane?.querySelector<HTMLTextAreaElement>(
      '[data-slot="terminal-view"][data-active="true"] .xterm-helper-textarea',
    );
    if (input !== null && input !== undefined) {
      input.focus();
      return;
    }
    if (left > 0) {
      requestAnimationFrame(() => {
        attempt(left - 1);
      });
    }
  };
  requestAnimationFrame(() => {
    attempt(frames);
  });
}

/**
 * "Terminal in panel" (WP-99, ADR-239): the side panel at the tab `terminal`, focus in the active
 * terminal. Only for sessions whose computer has a pseudo console (`selectTerminalAvailable`); a no-op
 * otherwise. WP-153: the panel makes sure a terminal runs (`ensure`) – after the user closed every
 * terminal, opening it again starts the default shell instead of the empty state.
 */
export function openTerminalPanel(sessionKey: string): void {
  if (!selectTerminalAvailable(clientStore.getState(), sessionKey)) return;
  requestTerminalOpen(sessionKey, 'ensure');
  showTerminalTab(sessionKey);
}

/** The terminal tab of the session's side panel, focus in its active terminal (no start request). */
function showTerminalTab(sessionKey: string): void {
  if (!requestShell({ kind: 'sidePanel', sessionKey, tab: 'terminal' }))
    openSidePanel(sessionKey, 'terminal');
  focusSessionTerminal(sessionKey);
}

/**
 * WP-153: the terminal button of the header – opens the terminal tab (like `openTerminalPanel`) or, when
 * it shows, closes the panel (like the panel buttons, `toggleSidePanel` of `header-panels.tsx`, which
 * imports this module).
 */
export function toggleTerminalPanel(sessionKey: string): void {
  if (getSidePanelTab(sessionKey) !== 'terminal') {
    openTerminalPanel(sessionKey);
    return;
  }
  if (!requestShell({ kind: 'sidePanel', sessionKey, tab: null })) closeSidePanel(sessionKey);
}

/**
 * WP-153: one more terminal in the session's panel – `shell` or the default shell (Alt+Shift+T, the
 * header's menu). Opens the tab when it is closed; the panel shows the limit inline.
 */
export function openNewTerminal(sessionKey: string, shell: ShellKind | null = null): void {
  if (!selectTerminalAvailable(clientStore.getState(), sessionKey)) return;
  requestTerminalOpen(sessionKey, 'new', shell);
  openTerminalPanel(sessionKey);
}

// ---- WP-153: a terminal the panel should start (a request of the header, Alt+T, Alt+Shift+T) ----

/** `ensure`: start one only when the session has none; `new`: always one more. */
export type TerminalOpenMode = 'ensure' | 'new';

/** A start the session's terminal panel should make; `shell` null = the default shell of the settings. */
export interface TerminalOpenRequest {
  mode: TerminalOpenMode;
  shell: ShellKind | null;
  token: number;
}

const terminalOpenStore = createStore<{ requests: Readonly<Partial<Record<string, TerminalOpenRequest>>> }>(
  () => ({ requests: {} }),
);
let openTokens = 0;

/**
 * Asks the session's terminal panel to start a terminal – now when it is mounted, else when it mounts
 * (the request then replaces its automatic first terminal). `ensure` never replaces a pending request:
 * any pending start already gives the session a terminal.
 */
export function requestTerminalOpen(
  sessionKey: string,
  mode: TerminalOpenMode,
  shell: ShellKind | null = null,
): void {
  if (mode === 'ensure' && terminalOpenStore.getState().requests[sessionKey] !== undefined) return;
  const request: TerminalOpenRequest = { mode, shell, token: ++openTokens };
  terminalOpenStore.setState((state) => ({ requests: { ...state.requests, [sessionKey]: request } }));
}

/** The pending start of a session's terminal panel (null = none). */
export function useTerminalOpenRequest(sessionKey: string): TerminalOpenRequest | null {
  return useStore(terminalOpenStore, (state) => state.requests[sessionKey] ?? null);
}

/** The panel took the request `token` (a newer request stays). */
export function clearTerminalOpenRequest(sessionKey: string, token: number): void {
  terminalOpenStore.setState((state) => {
    if (state.requests[sessionKey]?.token !== token) return state;
    return {
      requests: Object.fromEntries(Object.entries(state.requests).filter(([key]) => key !== sessionKey)),
    };
  });
}

/** Tests: forget every start request. */
export function resetTerminalOpenRequests(): void {
  terminalOpenStore.setState({ requests: {} });
}

// ---- WP-105: a terminal the panel should show (the claude terminal of "Continue in terminal") ----

/** The terminal a session's terminal panel should make active; `token` tells two requests apart. */
export interface TerminalTarget {
  terminalId: TerminalId;
  token: number;
}

const terminalTargetStore = createStore<{ targets: Readonly<Partial<Record<string, TerminalTarget>>> }>(
  () => ({ targets: {} }),
);
let targetTokens = 0;

/**
 * Asks the session's terminal panel to make `terminalId` active and focus it – now when it is mounted,
 * else when it mounts. The panel (`features/terminal`) takes the target once the terminal is in its
 * list and clears it (`clearTerminalTarget`); a newer request replaces an older one.
 */
export function requestTerminalTarget(sessionKey: string, terminalId: TerminalId): void {
  const target: TerminalTarget = { terminalId, token: ++targetTokens };
  terminalTargetStore.setState((state) => ({ targets: { ...state.targets, [sessionKey]: target } }));
}

/** The pending target of a session's terminal panel (null = none). */
export function useTerminalTarget(sessionKey: string): TerminalTarget | null {
  return useStore(terminalTargetStore, (state) => state.targets[sessionKey] ?? null);
}

/** The panel took the target `token` (a newer request stays). */
export function clearTerminalTarget(sessionKey: string, token: number): void {
  terminalTargetStore.setState((state) => {
    if (state.targets[sessionKey]?.token !== token) return state;
    return {
      targets: Object.fromEntries(Object.entries(state.targets).filter(([key]) => key !== sessionKey)),
    };
  });
}

/** Tests: forget every target. */
export function resetTerminalTargets(): void {
  terminalTargetStore.setState({ targets: {} });
}

/**
 * The terminal panel of the session at `terminalId` ("Show terminal with claude"). WP-153: without a start
 * request – the panel may still have an empty list when the claude terminal is not pushed yet (relay).
 */
export function showSessionTerminal(sessionKey: string, terminalId: TerminalId): void {
  requestTerminalTarget(sessionKey, terminalId);
  if (selectTerminalAvailable(clientStore.getState(), sessionKey)) showTerminalTab(sessionKey);
}

/**
 * "Continue in terminal" (WP-105, 102e): `session.openInTerminal` – the server ends the SDK process and
 * starts `claude --resume …` in an embedded terminal of the session's computer; the panel then opens
 * at that terminal. Tracked like the external console (`trackHandoff`): the composer sends nothing
 * until the server answered. Rejects with the refusal (the caller shows it).
 */
export function continueInTerminal(sessionKey: string, entryId: EntryId): Promise<void> {
  return trackHandoff(sessionKey, sendCommand(sessionKey, { name: 'session.openInTerminal', entryId })).then(
    (result) => {
      showSessionTerminal(sessionKey, result.terminalId);
    },
  );
}
