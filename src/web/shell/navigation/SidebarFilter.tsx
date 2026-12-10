import { FunnelXIcon, SearchIcon, XIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, type FocusEvent, type KeyboardEvent } from 'react';
import { useT } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { focusElement } from '@web/lib/return-focus';
import {
  SIDEBAR_STATUS_FILTERS,
  sidebarFilterActive,
  sidebarFilterCounts,
  type SidebarFilter,
  type SidebarStatusFilter,
} from '@web/lib/session-order';
import { useNow } from '@web/state/clock';
import { useSummaries } from '@web/state/hooks';
import { Button } from '@web/ui/button';
import { IconButton } from '@web/ui/icon-button';
import { Input } from '@web/ui/input';
import { ToggleGroup, ToggleGroupItem } from '@web/ui/toggle-group';
import { WalkthroughButton } from '../walkthrough/WalkthroughButton';
import {
  clearSidebarFilter,
  closeFilterField,
  getFilterField,
  getSidebarFilter,
  isArchiveView,
  openFilterField,
  setSidebarFilter,
  SIDEBAR_FILTER_TEXT_MAX,
  useArchiveView,
  useFilterField,
  useSidebarFilter,
} from './sidebar-view';

/**
 * WP-115 (F6, WP-110 §3.7): the filter above the sidebar list – a text field (title, folder,
 * branch; every word must occur) and the status buttons "All", "Waiting", "Working", "Unread" with
 * their counters. Window-local (`sidebar-view.ts`); the list itself filters through
 * `useSidebarLayout`, so the sidebar, Alt+1…9 and the rail show the same entries. Hidden in the
 * archive view (the archive is not filtered).
 * WP-127: the text field shows on demand – the magnifier in the head (`SidebarFilterToggle`) or a
 * letter typed in the list (`typeToFilter`) – and while it holds a text. "Waiting" is the former
 * "Waiting for you (n)" button as well: in the waiting color with its count, and every click goes to
 * the next waiting session (like Alt+N).
 * Keys in the text field: Esc clears the text, on an empty field it hides the field and goes back to
 * the list; ArrowDown moves to the list.
 * WP-159 (§3.7): "Go through" (a round through everything waiting, `shell/walkthrough`) sits next to
 * the status buttons, outside the search landmark.
 */

function isStatusFilter(value: string): value is SidebarStatusFilter {
  return (SIDEBAR_STATUS_FILTERS as readonly string[]).includes(value);
}

/** The list's tab stop (the selected row, else the first) inside the same sidebar. */
function listTabStop(from: HTMLElement): HTMLElement | null {
  const sidebar = from.closest('aside') ?? document;
  return sidebar.querySelector<HTMLElement>(
    '[data-session-row][tabindex="0"], [data-group-toggle][tabindex="0"]',
  );
}

/** The magnifier in the head of the sidebar: shows the text field (or hides and clears it). */
export function SidebarFilterToggle() {
  const t = useT();
  const archive = useArchiveView();
  const filter = useSidebarFilter();
  const field = useFilterField();
  const shown = field.open || filter.text !== '';
  return (
    <IconButton
      label={t('navigation.filter.toggle')}
      aria-pressed={shown}
      data-action="toggle-filter"
      disabled={archive}
      className="aria-pressed:bg-sidebar-accent"
      onClick={() => {
        if (shown) closeFilterField();
        else openFilterField();
      }}
    >
      <SearchIcon aria-hidden />
    </IconButton>
  );
}

/** A letter or digit starts the text filter ("just type"); other keys stay with the list. */
const FILTER_START = /^[\p{L}\p{N}]$/u;

/**
 * WP-127: a letter or digit typed on a row or group header of the list opens the text field with
 * it. True when the key was used. Not in the archive (not filtered), not with modifiers (shortcuts).
 */
export function typeToFilter(event: KeyboardEvent<HTMLElement>): boolean {
  if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return false;
  if (!FILTER_START.test(event.key) || isArchiveView()) return false;
  event.preventDefault();
  const field = getFilterField();
  const current = getSidebarFilter().text;
  openFilterField(field.open || current !== '' ? current + event.key : event.key);
  return true;
}

export function SidebarFilterBar({
  onNextWaiting,
  className,
}: {
  /** Selects the next waiting session (the "Waiting" button, like Alt+N). */
  onNextWaiting: () => void;
  className?: string;
}) {
  const t = useT();
  const archive = useArchiveView();
  const filter = useSidebarFilter();
  const field = useFilterField();
  const entries = useSummaries();
  const now = useNow(30_000);
  const counts = useMemo(() => sidebarFilterCounts(entries, new Date(now)), [entries, now]);
  const input = useRef<HTMLInputElement>(null);
  // A new request focuses the field – not the value it had when the bar mounted (the archive view
  // unmounts the bar; coming back must not take the focus).
  const handledFocus = useRef(field.focus);
  useEffect(() => {
    if (field.focus === handledFocus.current) return;
    handledFocus.current = field.focus;
    input.current?.focus();
  }, [field.focus]);
  if (archive) return null;
  const showField = field.open || filter.text !== '';

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (filter.text !== '') {
        setSidebarFilter({ text: '' });
        return;
      }
      const list = listTabStop(event.currentTarget);
      closeFilterField();
      focusElement(list);
      return;
    }
    if (event.key === 'ArrowDown' && !event.altKey && !event.ctrlKey && !event.metaKey) {
      if (focusElement(listTabStop(event.currentTarget))) event.preventDefault();
    }
  };

  // An empty field hides again when the focus leaves it – not towards the magnifier or the "×": their
  // click does that (a hide here would open the field again, or drop the "×" before its click moves
  // the focus to the list).
  const onBlur = (event: FocusEvent<HTMLInputElement>) => {
    if (event.currentTarget.value !== '') return;
    const next = event.relatedTarget;
    if (
      next instanceof Element &&
      next.closest('[data-action="toggle-filter"], [data-action="close-filter-text"]') !== null
    ) {
      return;
    }
    closeFilterField();
  };

  return (
    // WP-159 (§3.7): "Go through" next to the status buttons ("Waiting"), outside the search landmark.
    <div
      data-slot="sidebar-filter"
      data-active={sidebarFilterActive(filter) || undefined}
      className={cn('mx-1.5 mb-1 flex shrink-0 items-end gap-1', className)}
    >
      <div role="search" aria-label={t('navigation.filter.label')} className="grid min-w-0 flex-1 gap-1">
        {showField ? (
          <div className="relative">
            <SearchIcon
              aria-hidden
              className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2"
            />
            <Input
              ref={input}
              value={filter.text}
              maxLength={SIDEBAR_FILTER_TEXT_MAX}
              aria-label={t('navigation.filter.text')}
              placeholder={t('navigation.filter.placeholder')}
              autoComplete="off"
              spellCheck={false}
              data-slot="sidebar-filter-text"
              className="h-7 pr-7 pl-7 text-xs"
              onChange={(event) => {
                setSidebarFilter({ text: event.target.value });
              }}
              onKeyDown={onKeyDown}
              onBlur={onBlur}
            />
            <IconButton
              label={t('navigation.filter.close')}
              size="icon-xs"
              data-action="close-filter-text"
              className="absolute top-1/2 right-0.5 -translate-y-1/2"
              onClick={(event) => {
                const list = listTabStop(event.currentTarget);
                closeFilterField();
                focusElement(list);
              }}
            >
              <XIcon aria-hidden />
            </IconButton>
          </div>
        ) : null}
        <ToggleGroup
          type="single"
          size="sm"
          variant="outline"
          aria-label={t('navigation.filter.statusLabel')}
          value={filter.status}
          className="w-full"
          onValueChange={(value) => {
            // Radix sends '' when the pressed button is pressed again: one button stays pressed.
            if (isStatusFilter(value)) setSidebarFilter({ status: value });
          }}
        >
          {SIDEBAR_STATUS_FILTERS.map((status) => {
            // WP-127: "Waiting" with sessions that need the user – waiting color, count as a pill, and
            // the click goes to the next one (before the toggle group switches the filter).
            const waiting = status === 'waiting' && counts.waiting > 0;
            return (
              <ToggleGroupItem
                key={status}
                value={status}
                data-filter={status}
                data-attention={waiting || undefined}
                title={waiting ? t('navigation.sidebar.nextWaiting') : undefined}
                className={cn(
                  'flex-auto gap-1 px-1 text-2xs',
                  waiting && 'text-status-waiting data-[state=on]:text-status-waiting font-semibold',
                )}
                onClick={waiting ? onNextWaiting : undefined}
              >
                <span className="truncate">{t(`navigation.filter.status.${status}`)}</span>
                {status === 'all' || counts[status] === 0 ? null : (
                  <span
                    data-slot="filter-count"
                    className={cn(
                      'shrink-0 tabular-nums',
                      waiting
                        ? 'bg-status-waiting text-background rounded-full px-1.5 leading-4'
                        : 'opacity-70',
                    )}
                  >
                    {counts[status]}
                  </span>
                )}
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>
      </div>
      <WalkthroughButton />
    </div>
  );
}

/** Text of an active filter ("Waiting · “login”"). */
function useFilterText(filter: SidebarFilter): string {
  const t = useT();
  const parts: string[] = [];
  if (filter.status !== 'all') parts.push(t(`navigation.filter.status.${filter.status}`));
  const text = filter.text.trim();
  if (text !== '') parts.push(t('navigation.filter.quoted', { text }));
  return parts.join(t('navigation.filter.separator'));
}

/** The list is empty because of the filter: says so and offers to reset it. */
export function SidebarFilterEmpty() {
  const t = useT();
  const filter = useSidebarFilter();
  const description = useFilterText(filter);
  return (
    <div data-slot="sidebar-filter-empty" className="grid justify-items-start gap-1.5 px-2 py-3 text-xs">
      <p className="text-muted-foreground">{t('navigation.filter.empty', { filter: description })}</p>
      <Button variant="outline" size="sm" data-action="reset-filter" onClick={clearSidebarFilter}>
        <FunnelXIcon aria-hidden />
        {t('navigation.filter.reset')}
      </Button>
    </div>
  );
}

/**
 * The rail of a collapsed sidebar lists what the filter keeps (same layout): this button says that a
 * filter is active (which one in its name and tooltip) and shows every session again.
 */
export function RailFilterIndicator() {
  const t = useT();
  const filter = useSidebarFilter();
  const description = useFilterText(filter);
  if (!sidebarFilterActive(filter)) return null;
  return (
    <IconButton
      label={t('navigation.filter.railActive', { filter: description })}
      tooltipSide="right"
      size="icon"
      data-action="rail-clear-filter"
      className="text-brand"
      onClick={clearSidebarFilter}
    >
      <FunnelXIcon aria-hidden />
    </IconButton>
  );
}
