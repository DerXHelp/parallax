import { EllipsisIcon } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import type { SessionSummary } from '@shared/model';
import { useT } from '@web/i18n';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@web/ui/dropdown-menu';
import { IconButton } from '@web/ui/icon-button';
import { sessionMenuCloseAutoFocus } from './after-menu';
import { SESSION_ACTIONS, sessionActions } from './session-actions';
import { SessionActionItems } from './SessionActionItems';

/**
 * "…" menu next to the session header (WP-35 §8): earlier conversations, session info, rename,
 * new window, open folder in Explorer (WP-58), external console, copy console command, sleep,
 * archive. It sits next to – not in – the `[data-slot="session-header"]` status line (ADR-042: the
 * header itself stays a status display).
 */
export function SessionMenu({
  sessionKey,
  summary,
  leading,
  defaultOpen = false,
}: {
  sessionKey: string;
  summary: SessionSummary;
  /** Items above the actions – the side panel buttons of a narrow header (WP-58). */
  leading?: ReactNode;
  /** Playground screenshots. */
  defaultOpen?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(defaultOpen);
  const actions = open ? sessionActions(SESSION_ACTIONS, sessionKey, summary, 'header') : [];
  const onCloseAutoFocus = useMemo(() => sessionMenuCloseAutoFocus(sessionKey, 'header'), [sessionKey]);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <IconButton label={t('navigation.actions.menu')} showTooltip={false} data-slot="session-menu">
          <EllipsisIcon aria-hidden />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56" onCloseAutoFocus={onCloseAutoFocus}>
        {leading}
        <SessionActionItems actions={actions} kind="dropdown" />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
