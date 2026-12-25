import { GitBranchIcon, PlusIcon, SearchIcon, TextSearchIcon } from 'lucide-react';
import { useCallback, useId, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { LIMITS, LOCAL_HOST_ID } from '@shared/common';
import type { ProfileSummary } from '@shared/model';
import { useFormat, useT } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { fuzzyFilter, type FuzzyFilterOptions } from '@web/lib/fuzzy';
import { pathTail } from '@web/lib/path-display';
import { useReturnFocus } from '@web/lib/return-focus';
import {
  flatSidebarOrder,
  sessionProjectPath,
  waitingFirst,
  type OrderedSession,
} from '@web/lib/session-order';
import { sessionTitle } from '@web/lib/session-title';
import { openSessionWindow } from '@web/lib/windows';
import { useNow } from '@web/state/clock';
import { useFavorites, type HostFavorite } from '@web/state/favorites';
import { useProfilesByHost, useSelectedSession, useSummaries, type SummaryEntry } from '@web/state/hooks';
import { selectHostFeature, useHostLabels } from '@web/state/hosts';
import { clientStore, type ClientState } from '@web/state/store';
import { CommandInput, CommandList, handleCommandKey, type CommandModifiers } from '@web/ui/command-list';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@web/ui/dialog';
import { Kbd } from '@web/ui/kbd';
import { StatusIcon } from '@web/ui/status-icon';
import { FavoriteIcon } from '../favorites/FavoriteIcon';
import { startFavorite } from '../favorites/favorite-requests';
import { focusSession } from '../composer-focus';
import { openNewSession } from '../NewSessionDialog';
import { requestShell } from '../requests';
import { shortcutKeyLabels } from '../shortcuts';
import { PathTail } from './PathTail';
import { PROFILE_BG } from './profile-colors';
import { setArchiveView } from './sidebar-view';

type Item = OrderedSession<SummaryEntry>;

/** WP-115: the last option "Search in contents: …" (request `search.open`, WP-110 §3.6). */
interface SearchContents {
  search: string;
}

/** WP-119: "New session in <favorite>" (only with a query, after the sessions). */
interface StartFavorite {
  start: HostFavorite;
  /** Name of another computer; null for this one. */
  hostName: string | null;
}

/** WP-167: "New session…" – only when no session matches the text. */
interface NewSession {
  create: true;
}

type SwitcherOption = Item | SearchContents | StartFavorite | NewSession;

function isSearchOption(option: SwitcherOption): option is SearchContents {
  return 'search' in option;
}

function isStartOption(option: SwitcherOption): option is StartFavorite {
  return 'start' in option;
}

function isNewOption(option: SwitcherOption): option is NewSession {
  return 'create' in option;
}

function optionKey(option: SwitcherOption): string {
  if (isSearchOption(option)) return 'search-contents';
  if (isNewOption(option)) return 'new-session';
  if (isStartOption(option)) return `start-${option.start.key}`;
  return option.entry.sessionKey;
}

/** Shortcut of the full-text search (features/search registers it; shown in the option). */
const SEARCH_KEYS = 'Mod+Shift+F';

/** Some connected computer searches contents (`HostState.features.search`). */
function selectAnySearch(state: ClientState): boolean {
  return Object.keys(state.hosts).some((hostId) => selectHostFeature(state, hostId, 'search'));
}

function SwitcherItem({
  item,
  favorite,
  profile,
  showProfile,
  now,
}: {
  item: Item;
  /** WP-119: the favorite its folder is. */
  favorite: HostFavorite | null;
  profile: ProfileSummary | undefined;
  showProfile: boolean;
  now: number;
}) {
  const t = useT();
  const format = useFormat();
  const { summary } = item.entry;
  return (
    <span className="grid min-w-0 flex-1 gap-0.5">
      <span className="flex min-w-0 items-center gap-2">
        <StatusIcon kind={item.status.kind} className="shrink-0" />
        <span className={cn('min-w-0 flex-1 truncate', item.status.unread && 'font-semibold')}>
          {sessionTitle(summary)}
        </span>
        {item.status.needsAttention ? (
          <span className="text-status-waiting shrink-0 text-2xs">{t('navigation.switcher.waiting')}</span>
        ) : null}
        <span className="text-muted-foreground shrink-0 text-2xs tabular-nums">
          {format.relative(summary.lastActivityAt, now, 'narrow')}
        </span>
      </span>
      <span className="text-muted-foreground flex min-w-0 items-center gap-1.5 pl-5.5 text-2xs">
        {favorite === null ? (
          // WP41-02: the project folder stays whole, the folder before it shrinks (WP-115: the main
          // repository of a worktree session).
          <PathTail path={sessionProjectPath(summary)} data-slot="switcher-path" />
        ) : (
          <span
            data-slot="switcher-favorite"
            title={favorite.favorite.path}
            className="flex min-w-0 items-center gap-1"
          >
            <FavoriteIcon favorite={favorite.favorite} hostId={favorite.hostId} />
            <span className="truncate">{favorite.name}</span>
          </span>
        )}
        {summary.gitBranch === null ? null : (
          <span className="flex min-w-0 items-center gap-0.5">
            <GitBranchIcon aria-hidden className="size-3 shrink-0" />
            <span className="sr-only">{t('navigation.row.branch')}</span>
            <span className="truncate">{summary.gitBranch}</span>
          </span>
        )}
        {showProfile && profile !== undefined ? (
          <span className="flex shrink-0 items-center gap-1">
            <span aria-hidden className={cn('size-1.5 rounded-full', PROFILE_BG[profile.color])} />
            {profile.name}
          </span>
        ) : null}
      </span>
    </span>
  );
}

/** WP-119: the option "New session in <favorite>" (with the computer, if it is another one). */
function StartFavoriteItem({ option }: { option: StartFavorite }) {
  const t = useT();
  const { name, favorite } = option.start;
  return (
    <span data-slot="switcher-start" className="flex min-w-0 flex-1 items-center gap-2">
      <PlusIcon aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
      <FavoriteIcon favorite={favorite} hostId={option.start.hostId} />
      <span className="min-w-0 shrink-0 truncate">
        {option.hostName === null
          ? t('favorites.bar.start', { name })
          : t('favorites.bar.startOn', { name, host: option.hostName })}
      </span>
      <span className="text-muted-foreground min-w-0 flex-1 truncate text-right font-mono text-2xs">
        {pathTail(favorite.path)}
      </span>
    </span>
  );
}

/** WP-115: the option "Search in contents: “…”" with the shortcut of the search. */
function SearchContentsItem({ text }: { text: string }) {
  const t = useT();
  return (
    <span data-slot="switcher-search" className="flex min-w-0 flex-1 items-center gap-2">
      <TextSearchIcon aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{t('navigation.switcher.searchContents', { text })}</span>
      <Kbd className="shrink-0">{shortcutKeyLabels(SEARCH_KEYS, t).join('+')}</Kbd>
    </span>
  );
}

/** WP-167: the option "New session…" after a search without a match. */
function NewSessionItem() {
  const t = useT();
  return (
    <span data-slot="switcher-new-session" className="flex min-w-0 flex-1 items-center gap-2">
      <PlusIcon aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
      <span className="min-w-0 shrink-0 truncate">{t('navigation.switcher.newSession')}</span>
      <span className="text-muted-foreground min-w-0 flex-1 truncate text-right text-2xs">
        {t('navigation.switcher.empty')}
      </span>
    </span>
  );
}

/**
 * Ranking with a query (V3-03): match quality first – scattered hits are dropped, the title wins
 * near ties over folder, branch and profile –, waiting sessions only on equal scores (the base
 * order). Without a query: waiting first, then the sidebar order.
 */
const SEARCH: FuzzyFilterOptions = { strict: true, keyPenalty: 1 };

function QuickSwitcherContent({
  onClose,
  onSearch,
  onStart,
  onNew,
  onCloseAutoFocus,
}: {
  /** `sessionKey`: the session chosen for this window (its message field gets the focus). */
  onClose: (sessionKey?: string) => void;
  /** WP-115: "Search in contents" was chosen – closes the switcher, then opens the search. */
  onSearch: (text: string) => void;
  /** WP-119: "New session in <favorite>" was chosen – closes the switcher, then starts it. */
  onStart: (item: HostFavorite) => void;
  /** WP-167: "New session…" was chosen – closes the switcher, then opens the dialog. */
  onNew: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const t = useT();
  const entries = useSummaries();
  const profiles = useProfilesByHost();
  const now = useNow(30_000);
  const [, select] = useSelectedSession();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const canSearch = useStore(clientStore, selectAnySearch);
  const favorites = useFavorites();
  const hosts = useHostLabels();

  const profileOf = (entry: SummaryEntry) => profiles.get(entry.hostId, entry.summary.profileId);
  const favoriteOf = useCallback(
    ({ hostId, summary }: SummaryEntry) => favorites.find(hostId, sessionProjectPath(summary)),
    [favorites],
  );
  const showProfile = profiles.size > 1;

  const base = useMemo(() => waitingFirst(flatSidebarOrder(entries, new Date(now))), [entries, now]);
  const items = useMemo(
    () =>
      fuzzyFilter(
        base,
        query,
        ({ entry }) => [
          sessionTitle(entry.summary),
          // WP-119: the favorite's name counts as the folder.
          [favoriteOf(entry)?.name, pathTail(sessionProjectPath(entry.summary))].join(' ').trim(),
          entry.summary.gitBranch ?? entry.summary.worktree?.branch ?? '',
          profiles.get(entry.hostId, entry.summary.profileId)?.name ?? '',
        ],
        SEARCH,
      ),
    [base, query, profiles, favoriteOf],
  );
  // WP-119: start a session in a favorite – only once something was typed (the list stays the sessions).
  const starts = useMemo<StartFavorite[]>(() => {
    if (query.trim() === '') return [];
    const offered = favorites.list.flatMap((start): StartFavorite[] => {
      if (start.hostId === LOCAL_HOST_ID) return [{ start, hostName: null }];
      const host = hosts.get(start.hostId);
      return host?.availability === 'available' ? [{ start, hostName: host.name }] : [];
    });
    return fuzzyFilter(offered, query, ({ start }) => [start.name, pathTail(start.favorite.path)], SEARCH);
  }, [favorites, hosts, query]);
  // WP-115: last option "Search in contents: …" once the text is long enough for `search.query`.
  const searchText = query.trim();
  const options = useMemo<SwitcherOption[]>(() => {
    const listed: SwitcherOption[] = [...items, ...starts];
    if (canSearch && searchText.length >= LIMITS.searchTextMin) {
      listed.push({ search: searchText.slice(0, LIMITS.searchTextMax) });
    }
    if (searchText !== '' && items.length === 0) listed.push({ create: true });
    return listed;
  }, [canSearch, items, starts, searchText]);
  const activeIndex = options.length === 0 ? -1 : Math.min(active, options.length - 1);

  const choose = (option: SwitcherOption, modifiers: CommandModifiers) => {
    if (isSearchOption(option)) {
      onSearch(option.search);
      return;
    }
    if (isStartOption(option)) {
      onStart(option.start);
      return;
    }
    if (isNewOption(option)) {
      onNew();
      return;
    }
    const item = option;
    if (modifiers.shiftKey && item.entry.hostId === LOCAL_HOST_ID) {
      openSessionWindow(item.entry.summary.entryId);
      onClose();
      return;
    }
    setArchiveView(false);
    select(item.entry.sessionKey);
    onClose(item.entry.sessionKey);
  };

  return (
    <DialogContent
      data-slot="quick-switcher"
      showCloseButton={false}
      onCloseAutoFocus={onCloseAutoFocus}
      className="top-[18%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl"
    >
      <DialogTitle className="sr-only">{t('navigation.switcher.title')}</DialogTitle>
      <DialogDescription className="sr-only">{t('navigation.switcher.description')}</DialogDescription>
      <div className="flex items-center gap-2 border-b px-3 py-1.5">
        <SearchIcon aria-hidden className="text-muted-foreground size-4 shrink-0" />
        <CommandInput
          listId={listId}
          activeIndex={activeIndex}
          count={options.length}
          value={query}
          aria-label={t('navigation.switcher.title')}
          placeholder={t('navigation.switcher.placeholder')}
          className="border-0 px-0 shadow-none focus-visible:ring-0"
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            handleCommandKey(event, {
              count: options.length,
              activeIndex,
              onActiveIndexChange: setActive,
              onSelectActive: (modifiers) => {
                const option = options[activeIndex];
                if (option !== undefined) choose(option, modifiers);
              },
            });
          }}
        />
      </div>
      <CommandList
        id={listId}
        label={t('navigation.switcher.list')}
        items={options}
        getKey={optionKey}
        activeIndex={activeIndex}
        onActiveIndexChange={setActive}
        onSelect={choose}
        empty={t('navigation.switcher.empty')}
        className="max-h-[min(22rem,55vh)] p-1"
        renderItem={(option) => {
          if (isSearchOption(option)) return <SearchContentsItem text={option.search} />;
          if (isStartOption(option)) return <StartFavoriteItem option={option} />;
          if (isNewOption(option)) return <NewSessionItem />;
          return (
            <SwitcherItem
              item={option}
              favorite={favoriteOf(option.entry)}
              profile={profileOf(option.entry)}
              showProfile={showProfile}
              now={now}
            />
          );
        }}
      />
      <p className="text-muted-foreground border-t px-3 py-1.5 text-2xs">{t('navigation.switcher.hint')}</p>
    </DialogContent>
  );
}

/**
 * Quick switcher (Plan "Kontextwechsel", ADR-118: Ctrl+K or the request `quickSwitcher`): fuzzy
 * search over title, folder, branch and profile; waiting sessions first; Enter opens, Shift+Enter
 * opens in a new window, arrows move, Esc closes. Archived sessions are not listed. Focus (R4W-04,
 * V3-04): Enter puts it into the message field of the chosen session, Esc and Shift+Enter give it
 * back to where it was before Ctrl+K. WP-115: with at least two characters and a computer that
 * searches contents, the last option "Search in contents: …" closes the switcher and opens the
 * full-text search with the text (request `search.open`; nobody takes it → the focus goes back).
 * WP-119: sessions in a favorite folder show its icon and name (also found by it); with a query the
 * options "New session in <favorite>" follow the sessions. WP-167: no session matches → "New session…" is
 * offered, too.
 */
export function QuickSwitcher({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const chosen = useRef<string | null>(null);
  const searchText = useRef<string | null>(null);
  const start = useRef<HostFavorite | null>(null);
  const create = useRef(false);
  const returnFocus = useReturnFocus(open);
  const onCloseAutoFocus = useCallback(
    (event: Event) => {
      const sessionKey = chosen.current;
      const search = searchText.current;
      chosen.current = null;
      const favorite = start.current;
      searchText.current = null;
      start.current = null;
      if (create.current) {
        create.current = false;
        // First back to where the focus was: the dialog returns it there when nothing is created.
        returnFocus(event);
        openNewSession();
        return;
      }
      if (favorite !== null) {
        // First back to where the focus was: "New session" or a refusal leave it there.
        returnFocus(event);
        startFavorite(favorite);
        return;
      }
      if (search !== null && requestShell({ kind: 'search.open', text: search })) {
        // The search dialog opens now and takes the focus (its own focus return on close).
        event.preventDefault();
        return;
      }
      if (sessionKey === null) {
        returnFocus(event);
        return;
      }
      event.preventDefault();
      focusSession(sessionKey);
    },
    [returnFocus],
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? (
        <QuickSwitcherContent
          onCloseAutoFocus={onCloseAutoFocus}
          onClose={(sessionKey) => {
            chosen.current = sessionKey ?? null;
            onOpenChange(false);
          }}
          onSearch={(text) => {
            searchText.current = text;
            onOpenChange(false);
          }}
          onNew={() => {
            create.current = true;
            onOpenChange(false);
          }}
          onStart={(item) => {
            start.current = item;
            onOpenChange(false);
          }}
        />
      ) : null}
    </Dialog>
  );
}
