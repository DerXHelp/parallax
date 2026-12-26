import { SquareTerminalIcon, TerminalIcon } from 'lucide-react';
import type { EntryId } from '@shared/common';
import { useT } from '@web/i18n';
import { openExternalConsole } from '@web/shell/navigation/handoff';
import { continueInTerminal } from '@web/shell/navigation/session-terminal';
import { errorPayloadOf } from '@web/state/connection';
import { useSessionCapabilities } from '@web/state/host-platform';
import { useTerminalAvailable } from '@web/state/hosts';
import { showErrorNotice } from '@web/state/notices';
import { Alert } from '@web/ui/alert';
import { Button } from '@web/ui/button';
import { Spinner } from '@web/ui/spinner';
import { clearDraft, getDraftInput } from '../state/drafts';

/** A terminal-only slash command was sent: where it works – the embedded terminal, a console window. */
export function TerminalHint({
  sessionKey,
  entryId,
  command,
  online,
  handoffPending,
  onClear,
  focusField,
}: {
  sessionKey: string;
  entryId: EntryId | null;
  /** The command as typed (without the slash). */
  command: string;
  online: boolean;
  handoffPending: boolean;
  onClear: () => void;
  focusField: () => void;
}) {
  const t = useT();
  /** WP-105/106: where a terminal-only command can go – the embedded terminal, a console window. */
  const terminalAvailable = useTerminalAvailable(sessionKey);
  const externalConsole = useSessionCapabilities(sessionKey).externalConsole;

  /** "Open in external console" / WP-105 "Continue in terminal" from the hint of a terminal-only command. */
  const handOff = (open: (sessionKey: string, entryId: EntryId) => Promise<unknown>) => {
    if (entryId === null) return;
    const before = getDraftInput(sessionKey);
    open(sessionKey, entryId)
      .then(() => {
        onClear();
        if (getDraftInput(sessionKey) === before) clearDraft(sessionKey);
      })
      .catch((caught: unknown) => {
        showErrorNotice(errorPayloadOf(caught), { sessionKey, id: `composer.external.${sessionKey}` });
      });
  };

  return (
    <Alert
      tone="warning"
      data-slot="terminal-hint"
      className="mb-1.5"
      title={t('composer.slash.terminal.title', { command })}
      actions={
        <>
          {terminalAvailable ? (
            <Button
              size="sm"
              variant="outline"
              disabled={!online || handoffPending}
              onClick={() => {
                handOff(continueInTerminal);
              }}
            >
              {handoffPending ? <Spinner className="size-3" /> : <SquareTerminalIcon aria-hidden />}
              {t('composer.slash.terminal.continue')}
            </Button>
          ) : null}
          {externalConsole ? (
            <Button
              size="sm"
              variant="outline"
              disabled={!online || handoffPending}
              onClick={() => {
                handOff(openExternalConsole);
              }}
            >
              {handoffPending ? <Spinner className="size-3" /> : <TerminalIcon aria-hidden />}
              {t('composer.slash.terminal.open')}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              onClear();
              focusField();
            }}
          >
            {t('composer.slash.terminal.dismiss')}
          </Button>
        </>
      }
    >
      {t(
        terminalAvailable
          ? externalConsole
            ? 'composer.slash.terminal.descriptionBoth'
            : 'composer.slash.terminal.descriptionTerminal'
          : externalConsole
            ? 'composer.slash.terminal.description'
            : 'composer.slash.terminal.descriptionNone',
      )}
    </Alert>
  );
}
