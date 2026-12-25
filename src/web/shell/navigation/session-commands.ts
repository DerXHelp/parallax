import { LOCAL_HOST_ID, parseSessionKey, type HostId } from '@shared/common';
import { makeError } from '@shared/errors';
import type { SessionSummary } from '@shared/model';
import type { Command } from '@shared/protocol';
import { copyText } from '@web/lib/clipboard';
import { errorPayloadOf } from '@web/state/connection';
import { sendCommand } from '@web/state/hooks';
import { getSessionPaths } from '@web/state/host-platform';
import { showErrorNotice, showTextNotice } from '@web/state/notices';
import { openNewSession } from '../NewSessionDialog';

/** What the session actions (and other parts of the navigation) do and ask with one command or one look. */

/** The computer of a session (null: this one). */
export function hostOfSession(sessionKey: string | null): HostId {
  if (sessionKey === null) return LOCAL_HOST_ID;
  return parseSessionKey(sessionKey)?.hostId ?? LOCAL_HOST_ID;
}

/** True for a session of the local host (Explorer, new window: only there). */
export function isLocalSession(sessionKey: string): boolean {
  return parseSessionKey(sessionKey)?.hostId === LOCAL_HOST_ID;
}

/** A process runs (the only states where "Put to sleep" = `session.close` means anything). */
export function hasProcess(summary: SessionSummary): boolean {
  const { runState } = summary.status;
  return runState === 'idle' || runState === 'working' || runState === 'starting';
}

/** Fire-and-forget command of a menu action; a refusal becomes a notice of that session. */
export function runSessionCommand(sessionKey: string, cmd: Command): void {
  sendCommand(sessionKey, cmd).catch((error: unknown) => {
    showErrorNotice(errorPayloadOf(error), { sessionKey });
  });
}

/** "Copy console command" (ADR-104): the PowerShell line to the clipboard + the two-writers warning. */
export function copyConsoleCommand(sessionKey: string, summary: SessionSummary): void {
  sendCommand(sessionKey, { name: 'session.consoleCommand', entryId: summary.entryId })
    .then(async (result) => {
      const copied = await copyText(result.command);
      if (copied) {
        showTextNotice('navigation.console.copied', undefined, {
          tone: 'warning',
          id: 'navigation-console',
          durationMs: 15_000,
        });
      } else {
        showTextNotice('navigation.console.copyFailed', undefined, {
          tone: 'error',
          id: 'navigation-console',
        });
      }
    })
    .catch((error: unknown) => {
      showErrorNotice(errorPayloadOf(error), { sessionKey });
    });
}

/**
 * "New session in this project…": the dialog of WP-36 pre-filled. `openNewSession` asks the
 * request channel itself and, without a mounted dialog, keeps the folder for its next opening
 * (WP-40: the former fallback `openNewSession()` lost the folder). WP-80: on the folder's computer
 * (`hostId`, default this computer).
 */
export function newSessionIn(cwd: string, hostId: HostId = LOCAL_HOST_ID): void {
  openNewSession(hostId === LOCAL_HOST_ID ? { cwd } : { cwd, hostId });
}

/**
 * "Open folder in Explorer" (WP-58, ADR-144): `file.open {target: 'explorer', path: cwd}` – the
 * `cwd` string exactly as stored; the server checks the path and starts Explorer (only on the local
 * host). A refusal (`OPEN_FAILED`, `PATH_NOT_ALLOWED`, `FILE_NOT_FOUND` …) becomes a notice.
 * Defence in depth (R5W-10, C.10): a `cwd` that the rules of the session's host reject (Windows: UNC,
 * device, ADS …; Linux: relative, `/proc` … – WP-104) is never sent – the same notice as the server's
 * refusal instead. WP-104: on Linux the file manager of the desktop (`capabilities.fileManager`).
 */
export function openFolderInExplorer(sessionKey: string, summary: SessionSummary): void {
  if (getSessionPaths(sessionKey).issue(summary.cwd) !== null) {
    showErrorNotice(makeError('PATH_REJECTED'), { sessionKey });
    return;
  }
  runSessionCommand(sessionKey, {
    name: 'file.open',
    entryId: summary.entryId,
    path: summary.cwd,
    target: 'explorer',
    line: null,
    col: null,
  });
}
