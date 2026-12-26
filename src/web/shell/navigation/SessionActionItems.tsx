import { Fragment } from 'react';
import { useT } from '@web/i18n';
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from '@web/ui/context-menu';
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@web/ui/dropdown-menu';
import { shortcutKeyLabels } from '../shortcuts';
import type { SessionAction } from './session-actions';

/** Menu items of the actions, as context-menu or dropdown-menu items. */
export function SessionActionItems({
  actions,
  kind,
}: {
  actions: readonly (SessionAction | null)[];
  kind: 'context' | 'dropdown';
}) {
  const t = useT();
  return (
    <>
      {actions.map((action, index) => {
        if (action === null) {
          return kind === 'context' ? (
            <ContextMenuSeparator key={`separator-${String(index)}`} />
          ) : (
            <DropdownMenuSeparator key={`separator-${String(index)}`} />
          );
        }
        const Icon = action.icon;
        const hint = (keys: string | undefined) => {
          if (keys === undefined) return null;
          const text = shortcutKeyLabels(keys, t).join('+');
          return kind === 'context' ? (
            <ContextMenuShortcut>{text}</ContextMenuShortcut>
          ) : (
            <DropdownMenuShortcut>{text}</DropdownMenuShortcut>
          );
        };
        const content = (
          <>
            <Icon aria-hidden />
            {t(action.label)}
            {hint(action.shortcut)}
          </>
        );
        if (action.children !== undefined) {
          const items = action.children.map((child) => {
            const childContent = (
              <>
                {t(child.label)}
                {child.badge === undefined ? null : (
                  <span className="text-muted-foreground text-xs">{t(child.badge)}</span>
                )}
                {hint(child.shortcut)}
              </>
            );
            return kind === 'context' ? (
              <ContextMenuItem
                key={child.id}
                data-action={action.id}
                data-choice={child.id}
                disabled={child.disabled}
                onSelect={child.run}
              >
                {childContent}
              </ContextMenuItem>
            ) : (
              <DropdownMenuItem
                key={child.id}
                data-action={action.id}
                data-choice={child.id}
                disabled={child.disabled}
                onSelect={child.run}
              >
                {childContent}
              </DropdownMenuItem>
            );
          });
          return kind === 'context' ? (
            <ContextMenuSub key={action.id}>
              <ContextMenuSubTrigger data-action={action.id} disabled={action.disabled}>
                {content}
              </ContextMenuSubTrigger>
              <ContextMenuSubContent className="min-w-52">{items}</ContextMenuSubContent>
            </ContextMenuSub>
          ) : (
            <DropdownMenuSub key={action.id}>
              <DropdownMenuSubTrigger data-action={action.id} disabled={action.disabled}>
                {content}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="min-w-52">{items}</DropdownMenuSubContent>
            </DropdownMenuSub>
          );
        }
        return (
          <Fragment key={action.id}>
            {kind === 'context' ? (
              <ContextMenuItem data-action={action.id} disabled={action.disabled} onSelect={action.run}>
                {content}
              </ContextMenuItem>
            ) : (
              <DropdownMenuItem data-action={action.id} disabled={action.disabled} onSelect={action.run}>
                {content}
              </DropdownMenuItem>
            )}
          </Fragment>
        );
      })}
    </>
  );
}
