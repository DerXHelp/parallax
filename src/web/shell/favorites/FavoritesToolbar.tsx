import {
  ChevronDownIcon,
  ChevronUpIcon,
  ClockIcon,
  PencilIcon,
  PlusIcon,
  SlidersHorizontalIcon,
  StarOffIcon,
} from 'lucide-react';
import { useRef, useState, type KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { LOCAL_HOST_ID } from '@shared/common';
import { useT } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { HOST_BG } from '@web/lib/host-colors';
import { focusElement, focusedElement } from '@web/lib/return-focus';
import {
  selectCanAddFavorites,
  useCanEditFavorites,
  useFavorites,
  type HostFavorite,
} from '@web/state/favorites';
import { useHostLabels, type HostLabel } from '@web/state/hosts';
import { clientStore } from '@web/state/store';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from '@web/ui/context-menu';
import { Kbd } from '@web/ui/kbd';
import { Tooltip, TooltipContent, TooltipTrigger } from '@web/ui/tooltip';
import { useCanCreateSchedule } from '../navigation/schedules';
import { requestShell } from '../requests';
import { shortcutKeyLabels } from '../shortcuts';
import { moveFavorite, removeFavorite } from './favorite-actions';
import { FavoriteIcon } from './FavoriteIcon';
import { favoriteKeys } from './favorite-keys';
import { editFavorite, scheduleFavorite } from './favorite-requests';
import { BAR_CLASS, type FavoritesBarProps } from './FavoritesBar';
import { startFavorite, startFavoriteWithOptions } from './quick-start';

/** Items of the toolbar, in order: the tiles, then "Add favorite…". */
const ITEMS = '[data-favorite], [data-action="add-favorite"]';

const MOVES: Readonly<Record<string, -1 | 1 | 'first' | 'last'>> = {
  ArrowLeft: -1,
  ArrowUp: -1,
  ArrowRight: 1,
  ArrowDown: 1,
  Home: 'first',
  End: 'last',
};

/** Moves the focus within the toolbar (its tiles wrap into rows: every arrow goes on or back). */
function onBarKeyDown(event: KeyboardEvent<HTMLElement>): void {
  const move = MOVES[event.key];
  if (move === undefined || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  // Keys of a tile's context menu (a portal – its React events bubble through here) are not ours.
  if (event.defaultPrevented) return;
  if (!(event.target instanceof HTMLElement) || !event.currentTarget.contains(event.target)) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(ITEMS)];
  if (items.length === 0) return;
  event.preventDefault();
  const current = items.findIndex((item) => item === event.target);
  let next: number;
  if (move === 'first') next = 0;
  else if (move === 'last') next = items.length - 1;
  else next = Math.min(items.length - 1, Math.max(0, current + move));
  items[next]?.focus();
}

function FavoriteTile({
  item,
  index,
  first,
  last,
  host,
  variant,
  tabStop,
  onFocus,
  onChoose,
}: {
  item: HostFavorite;
  /** Place in the list of all favorites (Alt+Shift+1…9). */
  index: number;
  /** Whether it has a place to move to: only within the favorites of its computer. */
  first: boolean;
  last: boolean;
  /** Label of another computer; undefined for this one. */
  host: HostLabel | undefined;
  variant: FavoritesBarProps['variant'];
  tabStop: boolean;
  onFocus: (key: string) => void;
  onChoose: ((sessionKey: string) => void) | undefined;
}) {
  const t = useT();
  const canEdit = useCanEditFavorites(item.hostId);
  // WP-160: "Run regularly…" where the favorite's computer has plans and lets this window create one.
  const canSchedule = useCanCreateSchedule(item.hostId);
  const [menuOpen, setMenuOpen] = useState(false);
  const [tooltip, setTooltip] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const { name, favorite } = item;
  const available = host === undefined || host.availability === 'available';
  const keys = favoriteKeys(index);
  let label = t('favorites.bar.start', { name });
  if (host !== undefined) {
    label = available
      ? t('favorites.bar.startOn', { name, host: host.name })
      : t('favorites.bar.unavailable', {
          name,
          host: host.name,
          status: t(`hosts.status.${host.availability}`),
        });
  }
  const start = () => {
    if (available) void startFavorite(item, onChoose);
  };
  return (
    <ContextMenu onOpenChange={setMenuOpen}>
      <Tooltip open={tooltip && !menuOpen} onOpenChange={setTooltip}>
        <ContextMenuTrigger asChild>
          <TooltipTrigger asChild>
            <button
              ref={ref}
              type="button"
              aria-label={label}
              // Not `disabled`: the tile keeps its tooltip, its menu and its place in the arrow order.
              aria-disabled={available ? undefined : true}
              data-favorite={item.key}
              tabIndex={tabStop ? 0 : -1}
              onFocus={() => {
                onFocus(item.key);
              }}
              onClick={start}
              className={cn(
                'focus-visible:ring-ring hover:ring-border relative flex size-7 shrink-0 cursor-default items-center justify-center rounded-md outline-none hover:ring-1 focus-visible:ring-2',
                !available && 'opacity-45',
              )}
            >
              <FavoriteIcon favorite={favorite} hostId={item.hostId} size="tile" />
              {host === undefined ? null : (
                <span
                  aria-hidden
                  data-host-color={host.color}
                  className={cn(
                    'ring-sidebar pointer-events-none absolute -bottom-0.5 -left-0.5 size-2 rounded-full ring-1',
                    HOST_BG[host.color],
                  )}
                />
              )}
            </button>
          </TooltipTrigger>
        </ContextMenuTrigger>
        <TooltipContent
          side={variant === 'rail' ? 'right' : 'bottom'}
          align={variant === 'rail' ? 'center' : 'start'}
        >
          <span className="grid gap-0.5">
            <span className="inline-flex items-center gap-2">
              {label}
              {keys === null || !available ? null : <Kbd>{shortcutKeyLabels(keys, t).join('+')}</Kbd>}
            </span>
            <span className="text-muted-foreground font-mono text-2xs break-all text-wrap">
              {favorite.path}
            </span>
          </span>
        </TooltipContent>
      </Tooltip>
      <ContextMenuContent
        aria-label={t('favorites.menu.label', { name })}
        onCloseAutoFocus={() => {
          // Moved or removed: React may have dropped the focus with the tile (and no dialog took it).
          setTimeout(() => {
            if (focusedElement() !== null) return;
            if (focusElement(ref.current)) return;
            focusElement(favoritesTabStop());
          }, 0);
        }}
      >
        <ContextMenuItem data-action="favorite-start" disabled={!available} onSelect={start}>
          <PlusIcon aria-hidden />
          {t('favorites.menu.start')}
          {keys === null ? null : (
            <ContextMenuShortcut>{shortcutKeyLabels(keys, t).join('+')}</ContextMenuShortcut>
          )}
        </ContextMenuItem>
        <ContextMenuItem
          data-action="favorite-start-with"
          disabled={!available}
          onSelect={() => {
            startFavoriteWithOptions(item);
          }}
        >
          <SlidersHorizontalIcon aria-hidden />
          {t('favorites.menu.startWith')}
        </ContextMenuItem>
        {canSchedule ? (
          <ContextMenuItem
            data-action="favorite-schedule"
            onSelect={() => {
              scheduleFavorite(item);
            }}
          >
            <ClockIcon aria-hidden />
            {t('favorites.menu.schedule')}
          </ContextMenuItem>
        ) : null}
        {canEdit ? (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem
              data-action="favorite-edit"
              onSelect={() => {
                editFavorite(item.hostId, favorite.path);
              }}
            >
              <PencilIcon aria-hidden />
              {t('favorites.actions.edit')}
            </ContextMenuItem>
            <ContextMenuItem
              data-action="favorite-earlier"
              disabled={first}
              onSelect={() => {
                moveFavorite(item, -1);
              }}
            >
              <ChevronUpIcon aria-hidden />
              {t('favorites.menu.earlier')}
            </ContextMenuItem>
            <ContextMenuItem
              data-action="favorite-later"
              disabled={last}
              onSelect={() => {
                moveFavorite(item, 1);
              }}
            >
              <ChevronDownIcon aria-hidden />
              {t('favorites.menu.later')}
            </ContextMenuItem>
            <ContextMenuItem
              data-action="favorite-remove"
              onSelect={() => {
                removeFavorite(item);
              }}
            >
              <StarOffIcon aria-hidden />
              {t('favorites.menu.remove')}
            </ContextMenuItem>
          </>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** The element of the bar that is in the tab order (focus return of the dialog and the menus). */
export function favoritesTabStop(): HTMLElement | null {
  for (const bar of document.querySelectorAll<HTMLElement>('[data-slot="favorites-bar"]')) {
    if (bar.closest('[inert]') !== null) continue;
    const item = bar.querySelector<HTMLElement>('[tabindex="0"]');
    if (item !== null) return item;
  }
  return null;
}

/**
 * The interactive bar (lazy chunk of `FavoritesBar`): a toolbar with one tab stop – arrows, Home and End
 * move; a click on a tile starts a session (`startFavorite`), its context menu offers the rest. The tile
 * of a computer that cannot be used now is faded and does nothing; its menu stays.
 */
export function FavoritesToolbar({ variant, onChoose }: FavoritesBarProps) {
  const t = useT();
  const { list } = useFavorites();
  const hosts = useHostLabels();
  const canAdd = useStore(clientStore, selectCanAddFavorites);
  const [focused, setFocused] = useState<string | null>(null);
  const tabStop =
    focused === 'add' && canAdd ? 'add' : (list.find((item) => item.key === focused) ?? list[0])?.key;
  return (
    <div
      role="toolbar"
      aria-label={t('favorites.bar.label')}
      aria-orientation={variant === 'rail' ? 'vertical' : 'horizontal'}
      data-slot="favorites-bar"
      data-variant={variant}
      onKeyDown={onBarKeyDown}
      className={BAR_CLASS[variant]}
    >
      {list.map((item, index) => (
        <FavoriteTile
          key={item.key}
          item={item}
          index={index}
          first={list[index - 1]?.hostId !== item.hostId}
          last={list[index + 1]?.hostId !== item.hostId}
          host={item.hostId === LOCAL_HOST_ID ? undefined : hosts.get(item.hostId)}
          variant={variant}
          tabStop={item.key === tabStop}
          onFocus={setFocused}
          onChoose={onChoose}
        />
      ))}
      {canAdd ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={t('favorites.bar.add')}
              data-action="add-favorite"
              tabIndex={tabStop === 'add' ? 0 : -1}
              onFocus={() => {
                setFocused('add');
              }}
              onClick={() => {
                requestShell({ kind: 'favorite.edit' });
              }}
              className="text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-ring flex size-7 shrink-0 cursor-default items-center justify-center rounded-md outline-none focus-visible:ring-2"
            >
              <PlusIcon aria-hidden className="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent side={variant === 'rail' ? 'right' : 'bottom'}>
            {t('favorites.bar.add')}
          </TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
}
