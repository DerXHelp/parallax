import { useEffect, useMemo } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { HostId } from '@shared/common';
import { makeError } from '@shared/errors';
import { shellKindSchema, type SessionSummary, type ShellKind } from '@shared/model';
import { t as translateNow, type TranslationKey } from '@web/i18n';
import { effectiveShell, shellChoices } from '@web/lib/shells';
import { errorPayloadOf } from '@web/state/connection';
import { sendCommand } from '@web/state/hooks';
import { getSessionPaths, selectHostFlavor } from '@web/state/host-platform';
import { canSendTo, sendHostCommand } from '@web/state/hosts';
import { showErrorNotice, showTextNotice } from '@web/state/notices';
import { selectSettings } from '@web/state/settings';
import { clientStore } from '@web/state/store';
import { hostOfSession } from './session-commands';

/** WP-97: "Open shell in folder" with the default shell (help `?`, menu hint). */
export const OPEN_SHELL_KEYS = 'Alt+K';

/** Menu text of each shell (WP-97). */
export const SHELL_LABELS: Readonly<Record<ShellKind, TranslationKey>> = {
  cmd: 'navigation.shells.cmd',
  powershell: 'navigation.shells.powershell',
  gitbash: 'navigation.shells.gitbash',
  login: 'navigation.shells.login',
  bash: 'navigation.shells.bash',
  zsh: 'navigation.shells.zsh',
  fish: 'navigation.shells.fish',
  pwsh: 'navigation.shells.pwsh',
};

// ---- Shells of a host (WP-105: `shell.detect` of a Linux host, cached per host) ----

/** A detection answer is used this long before the next menu or panel asks again. */
export const SHELL_DETECT_TTL_MS = 60_000;
/** After a failed detection the next attempt waits this long (the kinds of the platform meanwhile). */
const SHELL_DETECT_RETRY_MS = 10_000;

interface HostShells {
  /** `shell.detect.shells`; null = not known (the detection failed). */
  shells: readonly ShellKind[] | null;
  /** When the answer (or the failure) arrived (`Date.now()`). */
  at: number;
}

const hostShellStore = createStore<{ byHost: Readonly<Partial<Record<HostId, HostShells>>> }>(() => ({
  byHost: {},
}));
const detecting = new Set<HostId>();

/**
 * Asks a Linux host which shells it has (`shell.detect`, also over remote access – E3). A Windows host
 * always offers its three (its detection would only look for Git again), so it is never asked; a fresh
 * answer is reused for `SHELL_DETECT_TTL_MS`, one request per host at a time, failures stay quiet (the
 * menus keep the kinds of the platform).
 */
export function detectHostShells(hostId: HostId): void {
  if (selectHostFlavor(clientStore.getState(), hostId) !== 'posix') return;
  if (detecting.has(hostId) || !canSendTo(hostId, 'shell.detect')) return;
  const known = hostShellStore.getState().byHost[hostId];
  const ttl = known?.shells === null ? SHELL_DETECT_RETRY_MS : SHELL_DETECT_TTL_MS;
  if (known !== undefined && Date.now() - known.at < ttl) return;
  detecting.add(hostId);
  const store = (shells: readonly ShellKind[] | null) => {
    hostShellStore.setState((state) => ({
      byHost: { ...state.byHost, [hostId]: { shells: shells ?? known?.shells ?? null, at: Date.now() } },
    }));
  };
  let request: Promise<{ shells: readonly ShellKind[] }>;
  try {
    request = sendHostCommand(hostId, { name: 'shell.detect' });
  } catch {
    request = Promise.reject(new Error('shell.detect could not be sent'));
  }
  request
    .then(
      (result) => {
        store(result.shells);
      },
      () => {
        store(null);
      },
    )
    .finally(() => {
      detecting.delete(hostId);
    });
}

/** The detected shells of a host, null before an answer. */
function detectedShells(hostId: HostId): readonly ShellKind[] | null {
  return hostShellStore.getState().byHost[hostId]?.shells ?? null;
}

/** Tests: forget every detection. */
export function resetHostShells(): void {
  detecting.clear();
  hostShellStore.setState({ byHost: {} });
}

/**
 * The shells offered for a session's computer (WP-104: by its platform; WP-105: a Linux computer's
 * detected list). Outside React (menus are built while rendering): asks the host in a microtask, so a
 * menu opened later shows the answer.
 */
export function sessionShellChoices(sessionKey: string | null): readonly ShellKind[] {
  const hostId = hostOfSession(sessionKey);
  queueMicrotask(() => {
    detectHostShells(hostId);
  });
  return shellChoices(getSessionPaths(sessionKey).flavor, detectedShells(hostId));
}

/** `sessionShellChoices` for components: re-renders when the platform or the detected list changes. */
export function useSessionShells(sessionKey: string | null): readonly ShellKind[] {
  const hostId = hostOfSession(sessionKey);
  const flavor = useStore(clientStore, (state) => selectHostFlavor(state, hostId));
  const detected = useStore(hostShellStore, (state) => state.byHost[hostId]?.shells ?? null);
  useEffect(() => {
    detectHostShells(hostId);
  }, [hostId, flavor]);
  return useMemo(() => shellChoices(flavor, detected), [flavor, detected]);
}

/**
 * The default shell of this computer's settings; WP-104: when the session's computer does not offer
 * it (a Windows setting on Linux, a shell that is not installed there), that computer's default.
 */
export function defaultShell(sessionKey: string | null = null): ShellKind {
  const setting = selectSettings(clientStore.getState()).console.defaultShell;
  const flavor = getSessionPaths(sessionKey).flavor;
  return effectiveShell(setting, flavor, shellChoices(flavor, detectedShells(hostOfSession(sessionKey))));
}

/**
 * A refusal of "Open shell" as a notice. WP-105: SHELL_NOT_FOUND of a Linux shell names that shell (the
 * error text speaks of Git for Windows, which is right only for Git Bash).
 */
function showShellRefusal(sessionKey: string, error: unknown): void {
  const payload = errorPayloadOf(error);
  const shell = shellKindSchema.safeParse(payload.params.shell);
  if (payload.code === 'SHELL_NOT_FOUND' && shell.success && shell.data !== 'gitbash') {
    showTextNotice(
      'navigation.shells.missing',
      { shell: translateNow(SHELL_LABELS[shell.data]) },
      { tone: 'warning', sessionKey },
    );
    return;
  }
  showErrorNotice(payload, { sessionKey });
}

/**
 * "Open shell in folder" (WP-97, ADR-238): `session.openShell {shell}` – the server opens cmd,
 * PowerShell or Git Bash as a window in the session's stored cwd (only on the local host). A
 * refusal (SHELL_NOT_FOUND, CWD_NOT_FOUND …) becomes a notice. Defence in depth like
 * `openFolderInExplorer`: a `cwd` that the host's rules reject is never sent.
 */
export function openShellIn(
  sessionKey: string,
  summary: SessionSummary,
  shell: ShellKind = defaultShell(sessionKey),
): void {
  if (getSessionPaths(sessionKey).issue(summary.cwd) !== null) {
    showErrorNotice(makeError('PATH_REJECTED'), { sessionKey });
    return;
  }
  sendCommand(sessionKey, { name: 'session.openShell', entryId: summary.entryId, shell }).catch(
    (error: unknown) => {
      showShellRefusal(sessionKey, error);
    },
  );
}
