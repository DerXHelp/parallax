import {
  ChevronDownIcon,
  ChevronUpIcon,
  EyeOffIcon,
  LockIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PinIcon,
} from 'lucide-react';
import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { LIMITS, LOCAL_HOST_ID, type HostId } from '@shared/common';
import { useFormat, useI18n, useT, type TranslationParams } from '@web/i18n';
import {
  collapsedAccount,
  isKnownLimitWindow,
  keySourcesOf,
  limitDeadlines,
  limitOverview,
  planLabel,
  renamedAccounts,
  type LimitAccount,
  type LimitBar,
  type LimitHostInput,
  type LimitOverview,
} from '@web/lib/account-limits';
import { cn } from '@web/lib/cn';
import { dueParts, type DueParts } from '@web/lib/schedules';
import { useNowUntil } from '@web/state/clock';
import { useHostStates } from '@web/state/hooks';
import { useHostLabels } from '@web/state/hosts';
import { updateSettings, useSettings } from '@web/state/settings';
import { clientStore, type ClientState } from '@web/state/store';
import { Alert } from '@web/ui/alert';
import { Badge } from '@web/ui/badge';
import { Button } from '@web/ui/button';
import { Disclosure } from '@web/ui/disclosure';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@web/ui/dropdown-menu';
import { Gauge } from '@web/ui/gauge';
import { IconButton } from '@web/ui/icon-button';
import { Input } from '@web/ui/input';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@web/ui/popover';
import {
  hideAccount,
  setLimitsCollapsed,
  setPinnedAccount,
  showAccounts,
  useLimitsView,
} from './limits-view';
import { PROFILE_BG } from './profile-colors';

const DAY_MS = 24 * 3_600_000;
/** Lines in the sidebar; beyond them the last line says "n more" (the panel lists all). */
const MAX_LINES = 4;

type Translate = ReturnType<typeof useI18n>['t'];

/** "09:00", "Mon 09:00" or "12/15 09:00" (the words of the schedules, `navigation.schedules.at.*`). */
function whenText(t: Translate, parts: DueParts): string {
  const params: TranslationParams = { weekday: parts.weekday, date: parts.date, time: parts.time };
  return t(`navigation.schedules.at.${parts.when}`, params);
}

/** Every computer with a host state: this one first, the others in their display order. */
function useLimitHosts(): LimitHostInput[] {
  const states = useHostStates();
  const labels = useHostLabels();
  return useMemo(() => {
    const result: LimitHostInput[] = [];
    const local = states[LOCAL_HOST_ID];
    if (local !== undefined) result.push({ hostId: LOCAL_HOST_ID, name: null, state: local });
    for (const label of labels.list) {
      const state = states[label.hostId];
      if (state !== undefined) result.push({ hostId: label.hostId, name: label.name, state });
    }
    return result;
  }, [states, labels]);
}

const selectKeySources = (state: ClientState): Record<string, string> => keySourcesOf(state.hosts);

/** Names and texts of windows, resets and sign-ins. */
function useLimitTexts() {
  const { t, language } = useI18n();
  const format = useFormat();
  return useMemo(
    () => ({
      short: (window: string) =>
        isKnownLimitWindow(window) ? t(`navigation.limits.windowsShort.${window}`) : window,
      label: (window: string) =>
        isKnownLimitWindow(window)
          ? t(`navigation.limits.windows.${window}`)
          : t('navigation.limits.window', { name: window }),
      when: (iso: string, now: number) => whenText(t, dueParts(iso, now, language)),
      /** Value text of a meter: share and reset (WP-127; "Resets at 22:35" within a day, else the date). */
      valueText: (bar: LimitBar, now: number) => {
        const percent = format.percent(bar.percent);
        if (bar.resetsAt === null) return percent;
        const resets =
          Date.parse(bar.resetsAt) - now < DAY_MS
            ? t('navigation.limits.resetsAt', { time: format.time(bar.resetsAt) })
            : t('navigation.limits.resetsOn', { date: format.dateTime(bar.resetsAt) });
        return t('navigation.limits.valueText', { percent, resets });
      },
      host: (name: string | null) => name ?? t('navigation.limits.thisComputer'),
      account: (account: LimitAccount) =>
        account.customName ??
        (account.qualifier === null
          ? account.profileName
          : t('navigation.limits.qualified', {
              name: account.profileName,
              host: account.qualifier.hostName ?? t('navigation.limits.thisComputer'),
            })),
    }),
    [t, language, format],
  );
}

type LimitTexts = ReturnType<typeof useLimitTexts>;

/** A reached limit: lock and "until 14:35" (the full sentence for screen readers). */
function Blocked({
  until,
  now,
  texts,
  className,
}: {
  until: string;
  now: number;
  texts: LimitTexts;
  className?: string;
}) {
  const t = useT();
  const when = texts.when(until, now);
  return (
    <span className={cn('text-destructive inline-flex items-center gap-1 tabular-nums', className)}>
      <LockIcon aria-hidden className="size-3 shrink-0" />
      <span aria-hidden>{t('navigation.limits.until', { when })}</span>
      <span className="sr-only">{t('navigation.limits.blocked', { when })}</span>
    </span>
  );
}

/**
 * One sign-in in the sidebar (WP-163, Entwurf B): name, its fullest window and the bar – or, as the
 * only sign-in, the window and its reset in place of the name. `trailing` is the fourth cell while the
 * bar can be collapsed (the toggle on the first line).
 */
function LimitLine({
  account,
  solo,
  now,
  texts,
  trailing,
}: {
  account: LimitAccount;
  solo: boolean;
  now: number;
  texts: LimitTexts;
  trailing?: ReactNode;
}) {
  const t = useT();
  const format = useFormat();
  const bar = account.bottleneck;
  const name = texts.account(account);
  let lead: string | null = null;
  if (solo && bar !== null) {
    lead =
      account.blockedUntil !== null || bar.resetsAt === null
        ? texts.short(bar.window)
        : t('navigation.limits.solo', {
            window: texts.short(bar.window),
            when: texts.when(bar.resetsAt, now),
          });
  }
  return (
    <div
      role={solo ? undefined : 'group'}
      aria-label={solo ? undefined : name}
      data-account={account.key}
      data-limit={bar?.window}
      className="contents"
    >
      {solo ? (
        <span aria-hidden className="text-sidebar-foreground truncate">
          {lead}
        </span>
      ) : (
        <span className="text-foreground flex min-w-0 items-center gap-1.5 font-medium">
          <span aria-hidden className={cn('size-2 shrink-0 rounded-full', PROFILE_BG[account.color])} />
          <span className="truncate">{name}</span>
        </span>
      )}
      <span aria-hidden className="text-muted-foreground text-right">
        {solo || bar === null ? null : texts.short(bar.window)}
      </span>
      {account.blockedUntil !== null ? (
        <Blocked until={account.blockedUntil} now={now} texts={texts} className="justify-end" />
      ) : bar === null ? (
        <span />
      ) : (
        <Gauge
          value={bar.percent}
          label={texts.label(bar.window)}
          valueLabel={texts.valueText(bar, now)}
          reserveText={format.percent(100)}
          className="flex w-full"
          barClassName="h-1 w-auto flex-1"
        />
      )}
      {trailing}
    </div>
  );
}

/** Where a sign-in runs: per computer its profiles ("lab: Standard, Plain · This computer: Work"). */
function whereText(
  account: LimitAccount,
  showHosts: boolean,
  texts: LimitTexts,
  t: Translate,
): string | null {
  if (!showHosts) {
    return account.profiles.length > 1 ? account.profiles.map((ref) => ref.profile.name).join(', ') : null;
  }
  const byHost = new Map<HostId, { name: string | null; profiles: string[] }>();
  for (const ref of account.profiles) {
    const entry = byHost.get(ref.hostId);
    if (entry === undefined) byHost.set(ref.hostId, { name: ref.hostName, profiles: [ref.profile.name] });
    else entry.profiles.push(ref.profile.name);
  }
  return [...byHost.values()]
    .map((entry) =>
      t('navigation.limits.where', { host: texts.host(entry.name), profiles: entry.profiles.join(', ') }),
    )
    .join(' · ');
}

interface PanelProps {
  overview: LimitOverview;
  now: number;
  texts: LimitTexts;
  showHosts: boolean;
  editing: string | null;
  onEdit: (key: string | null) => void;
  /** Several sign-ins with values: each can be pinned for the collapsed bar. */
  canPin: boolean;
  pinned: string | null;
}

/** The panel (WP-163): every sign-in with all its windows, where it runs, its own name. */
function LimitPanel({ overview, now, texts, showHosts, editing, onEdit, canPin, pinned }: PanelProps) {
  const t = useT();
  const format = useFormat();
  const names = useSettings().accountNames;
  const [failed, setFailed] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const committed = useRef(false);
  /** What the closing menu of a sign-in must not undo by focusing its trigger. */
  const afterMenu = useRef<'rename' | 'hide' | null>(null);
  const accounts = [...overview.accounts, ...overview.waiting];
  let newest: string | null = null;
  for (const account of overview.accounts) {
    const at = account.info?.at ?? null;
    if (at !== null && (newest === null || Date.parse(at) > Date.parse(newest))) newest = at;
  }

  const startEdit = (key: string): void => {
    committed.current = false;
    setFailed(false);
    onEdit(key);
  };
  const commit = (account: LimitAccount, value: string): void => {
    if (committed.current) return;
    committed.current = true;
    onEdit(null);
    // Back to the menu of the sign-in (the field goes away with the focus in it).
    requestAnimationFrame(() => {
      const buttons = panel.current?.querySelectorAll<HTMLElement>('[data-actions]') ?? [];
      [...buttons].find((button) => button.dataset.actions === account.key)?.focus();
    });
    const trimmed = value.trim();
    const fallback = texts.account({ ...account, customName: null });
    const name = trimmed === fallback ? '' : trimmed;
    if (name === (account.customName ?? '')) return;
    updateSettings({ accountNames: renamedAccounts(names, account.key, name, LIMITS.accountNamesMax) }).catch(
      () => {
        setFailed(true);
      },
    );
  };
  const onKeyDown = (account: LimitAccount) => (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    commit(account, event.currentTarget.value);
  };

  const onMenuCloseFocus = (event: Event): void => {
    const next = afterMenu.current;
    afterMenu.current = null;
    if (next === null) return;
    // Rename: the field keeps the focus. Hide: the trigger is gone with its sign-in – the panel takes it.
    event.preventDefault();
    if (next === 'hide') panel.current?.focus();
  };

  const unlimited = overview.unlimited.map((host) =>
    host.all || !showHosts
      ? host.all
        ? texts.host(host.hostName)
        : host.profiles.map((profile) => profile.name).join(', ')
      : t('navigation.limits.where', {
          host: texts.host(host.hostName),
          profiles: host.profiles.map((profile) => profile.name).join(', '),
        }),
  );

  return (
    <div
      ref={panel}
      tabIndex={-1}
      data-slot="limit-panel"
      className="grid max-h-[70vh] overflow-y-auto text-xs outline-none"
    >
      <div className="flex items-baseline gap-2 px-3 pt-2 pb-1.5">
        <h2 className="text-ui font-semibold">{t('navigation.limits.label')}</h2>
        {newest === null ? null : (
          <span className="text-muted-foreground ml-auto text-2xs">
            {t('navigation.limits.asOf', { when: format.relative(newest, now) })}
          </span>
        )}
      </div>
      {failed ? (
        <Alert tone="error" className="mx-3 mb-2">
          {t('navigation.limits.renameFailed')}
        </Alert>
      ) : null}
      {accounts.map((account) => {
        const name = texts.account(account);
        const where = whereText(account, showHosts, texts, t);
        const pinnable = canPin && overview.accounts.includes(account);
        const isPinned = pinnable && pinned === account.key;
        return (
          <section
            key={account.key}
            aria-label={name}
            data-account={account.key}
            className="border-border grid gap-1 border-t px-3 py-2"
          >
            <div className="flex min-h-6 min-w-0 items-center gap-1.5">
              <span aria-hidden className={cn('size-2 shrink-0 rounded-full', PROFILE_BG[account.color])} />
              {editing === account.key ? (
                <Input
                  autoFocus
                  aria-label={t('navigation.limits.nameLabel')}
                  defaultValue={account.customName ?? ''}
                  placeholder={texts.account({ ...account, customName: null })}
                  maxLength={LIMITS.accountNameChars}
                  className="h-6 min-w-0 flex-1 px-1.5 text-xs"
                  onKeyDown={onKeyDown(account)}
                  onBlur={(event) => {
                    commit(account, event.currentTarget.value);
                  }}
                />
              ) : (
                <span className="truncate font-medium">{name}</span>
              )}
              {isPinned ? (
                <span data-slot="limit-pinned" className="text-muted-foreground inline-flex shrink-0">
                  <PinIcon aria-hidden className="size-3 fill-current" />
                  <span className="sr-only">{t('navigation.limits.pinned')}</span>
                </span>
              ) : null}
              {account.plan === null ? null : <Badge variant="outline">{planLabel(account.plan)}</Badge>}
              {editing === account.key ? null : (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <IconButton
                      label={t('navigation.limits.actions', { name })}
                      size="icon-xs"
                      showTooltip={false}
                      className="text-muted-foreground ml-auto shrink-0"
                      data-actions={account.key}
                    >
                      <MoreHorizontalIcon aria-hidden />
                    </IconButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" onCloseAutoFocus={onMenuCloseFocus}>
                    {pinnable ? (
                      <DropdownMenuCheckboxItem
                        checked={isPinned}
                        onCheckedChange={(checked) => {
                          setPinnedAccount(checked ? account.key : null);
                        }}
                      >
                        {t('navigation.limits.pinItem')}
                      </DropdownMenuCheckboxItem>
                    ) : null}
                    <DropdownMenuItem
                      onSelect={() => {
                        afterMenu.current = 'rename';
                        startEdit(account.key);
                      }}
                    >
                      <PencilIcon aria-hidden />
                      {t('navigation.limits.renameItem')}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={() => {
                        afterMenu.current = 'hide';
                        hideAccount(account.key);
                      }}
                    >
                      <EyeOffIcon aria-hidden />
                      {t('navigation.limits.hide')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
            {where === null ? null : <p className="text-muted-foreground pl-3.5 text-2xs">{where}</p>}
            {account.bars.length === 0 ? (
              account.blockedUntil === null ? (
                <p className="text-muted-foreground pl-3.5 text-2xs">{t('navigation.limits.waiting')}</p>
              ) : (
                <Blocked until={account.blockedUntil} now={now} texts={texts} className="pl-3.5 text-2xs" />
              )
            ) : (
              <div className="grid grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 pl-3.5 text-2xs">
                {account.bars.map((bar) => {
                  const reached = account.blockedUntil !== null && bar.percent >= 100;
                  return (
                    <div key={bar.window} data-limit={bar.window} className="contents">
                      <span aria-hidden className="text-sidebar-foreground truncate">
                        {texts.short(bar.window)}
                      </span>
                      <Gauge
                        value={bar.percent}
                        label={texts.label(bar.window)}
                        valueLabel={texts.valueText(bar, now)}
                        reserveText={format.percent(100)}
                        className="flex w-full"
                        barClassName="h-1 w-auto flex-1"
                      />
                      <span
                        aria-hidden
                        className={cn(
                          'text-muted-foreground text-right tabular-nums',
                          reached && 'text-destructive',
                        )}
                      >
                        {bar.resetsAt === null
                          ? null
                          : reached
                            ? t('navigation.limits.until', { when: texts.when(bar.resetsAt, now) })
                            : texts.when(bar.resetsAt, now)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}
      {overview.hidden.length + unlimited.length === 0 ? null : (
        <Disclosure
          header={
            <span className="text-muted-foreground text-2xs">
              {t('navigation.limits.notShown', { count: overview.hidden.length + unlimited.length })}
            </span>
          }
          className="border-border border-t px-2 py-1.5"
          contentClassName="grid gap-1 pt-1 pl-5 pr-1"
        >
          <div data-slot="limit-not-shown" className="contents">
            {overview.hidden.map((account) => (
              <HiddenRow key={account.key} account={account} texts={texts} />
            ))}
            {unlimited.length === 0 ? null : (
              <p className="text-muted-foreground text-2xs">
                {t('navigation.limits.unlimited', { list: format.list(unlimited) })}
              </p>
            )}
          </div>
        </Disclosure>
      )}
    </div>
  );
}

/** A hidden sign-in: color, name and "Show" (panel footer and settings). */
function HiddenRow({
  account,
  texts,
  where,
}: {
  account: LimitAccount;
  texts: LimitTexts;
  where?: string | null;
}) {
  const t = useT();
  const name = texts.account(account);
  return (
    <div data-hidden-account={account.key} className="flex min-h-6 min-w-0 items-center gap-1.5 text-xs">
      <span aria-hidden className={cn('size-2 shrink-0 rounded-full', PROFILE_BG[account.color])} />
      <span className="min-w-0 truncate">{name}</span>
      {where === undefined || where === null ? null : (
        <span className="text-muted-foreground min-w-0 truncate text-2xs">{where}</span>
      )}
      <Button
        variant="ghost"
        size="sm"
        aria-label={t('navigation.limits.showLabel', { name })}
        className="ml-auto shrink-0"
        onClick={() => {
          showAccounts([account.key]);
        }}
      >
        {t('navigation.limits.show')}
      </Button>
    </div>
  );
}

/**
 * Subscription limits at the bottom of the sidebar (WP-163, ADR-324; Plan "Abo-Limit-Anzeige"): one
 * line per sign-in over every computer – profiles with the same config folder or the same
 * fingerprint (`auth.accountId`) are one sign-in – with its fullest window; API key profiles never
 * get a line. A click opens the panel: every window with its reset, where the sign-in runs, an own
 * name (`settings.accountNames`). With several sign-ins the bar collapses to one line: the pinned
 * sign-in or the fullest (`limits-view.ts`, `collapsedAccount`). A window disappears at its reset
 * (R4W-06, V3-07) – the clock re-renders exactly then (and a day before, when the text switches from
 * the date to the time).
 */
export function AccountLimits() {
  const t = useT();
  const hosts = useLimitHosts();
  const sources = useStore(clientStore, useShallow(selectKeySources));
  const names = useSettings().accountNames;
  const texts = useLimitTexts();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const view = useLimitsView();
  const hiddenKeys = useMemo(() => new Set(view.hidden), [view.hidden]);
  const deadlines = useMemo(
    () =>
      limitDeadlines(
        hosts.flatMap((host) => Object.values(host.state.accountLimits)),
        DAY_MS,
      ),
    [hosts],
  );
  const now = useNowUntil(deadlines);
  const overview = useMemo(
    () => limitOverview(hosts, sources, names, now, hiddenKeys),
    [hosts, sources, names, now, hiddenKeys],
  );
  if (overview.accounts.length === 0) return null;
  const solo = overview.accounts.length === 1;
  const collapsed = !solo && view.collapsed;
  const shown = collapsed ? collapsedAccount(overview.accounts, view.pinned) : null;
  const lines = collapsed
    ? shown === null
      ? []
      : [shown]
    : overview.accounts.length > MAX_LINES
      ? overview.accounts.slice(0, MAX_LINES - 1)
      : overview.accounts;
  const hidden = collapsed ? 0 : overview.accounts.length - lines.length;
  const toggle = solo ? null : (
    <IconButton
      label={collapsed ? t('navigation.limits.expand') : t('navigation.limits.collapse')}
      size="icon-xs"
      aria-expanded={!collapsed}
      tooltipSide="top"
      data-slot="account-limits-toggle"
      className="text-muted-foreground pointer-events-auto -my-1"
      onClick={() => {
        setLimitsCollapsed(!collapsed);
      }}
    >
      {collapsed ? <ChevronUpIcon aria-hidden /> : <ChevronDownIcon aria-hidden />}
    </IconButton>
  );
  return (
    <section
      aria-label={t('navigation.limits.label')}
      data-slot="account-limits"
      data-collapsed={collapsed ? 'true' : undefined}
      className="border-sidebar-border relative shrink-0 border-t"
    >
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setEditing(null);
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            data-slot="account-limits-details"
            aria-label={t('navigation.limits.details')}
            className="hover:bg-sidebar-accent/50 data-[state=open]:bg-sidebar-accent/50 focus-visible:ring-ring absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-inset"
          />
        </PopoverTrigger>
        <PopoverAnchor asChild>
          <div
            className={cn(
              'pointer-events-none relative grid items-center gap-x-2 gap-y-1 py-1.5 text-2xs',
              solo
                ? 'grid-cols-[minmax(0,1fr)_auto_5.5rem] px-3'
                : 'grid-cols-[minmax(0,1fr)_auto_5.5rem_auto] pr-1.5 pl-3',
            )}
          >
            {lines.map((account, index) => (
              <LimitLine
                key={account.key}
                account={account}
                solo={solo}
                now={now}
                texts={texts}
                trailing={toggle === null ? undefined : index === 0 ? toggle : <span />}
              />
            ))}
            {hidden === 0 ? null : (
              <span className="text-muted-foreground col-span-3">
                {t('navigation.limits.more', { count: hidden })}
              </span>
            )}
          </div>
        </PopoverAnchor>
        <PopoverContent
          side="top"
          align="start"
          sideOffset={6}
          className="w-80 p-0"
          onOpenAutoFocus={(event) => {
            // The panel itself, not its first rename button (its tooltip would cover the header).
            event.preventDefault();
            if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
          }}
          onEscapeKeyDown={(event) => {
            // Escape in the name field only ends the editing.
            if (editing === null) return;
            event.preventDefault();
            setEditing(null);
          }}
        >
          <LimitPanel
            overview={overview}
            now={now}
            texts={texts}
            showHosts={hosts.length > 1}
            editing={editing}
            onEdit={setEditing}
            canPin={!solo}
            pinned={view.pinned}
          />
        </PopoverContent>
      </Popover>
    </section>
  );
}

/**
 * Settings → General (WP-163): the hidden sign-ins with "Show" – the way back when every sign-in is
 * hidden and the limit display is gone. Sign-ins of computers not connected now are counted only;
 * "Show all" brings them back as well.
 */
export function HiddenLimitAccounts() {
  const t = useT();
  const hosts = useLimitHosts();
  const sources = useStore(clientStore, useShallow(selectKeySources));
  const names = useSettings().accountNames;
  const texts = useLimitTexts();
  const view = useLimitsView();
  const hiddenKeys = useMemo(() => new Set(view.hidden), [view.hidden]);
  const now = useNowUntil([]);
  const overview = useMemo(
    () => limitOverview(hosts, sources, names, now, hiddenKeys),
    [hosts, sources, names, now, hiddenKeys],
  );
  if (view.hidden.length === 0) {
    return <p className="text-muted-foreground text-xs">{t('navigation.limits.noneHidden')}</p>;
  }
  const offline = view.hidden.length - overview.hidden.length;
  return (
    <div data-slot="hidden-limit-accounts" className="grid max-w-md gap-1">
      {overview.hidden.map((account) => (
        <HiddenRow
          key={account.key}
          account={account}
          texts={texts}
          where={whereText(account, hosts.length > 1, texts, t)}
        />
      ))}
      {offline <= 0 ? null : (
        <p className="text-muted-foreground text-xs">
          {t('navigation.limits.hiddenOffline', { count: offline })}
        </p>
      )}
      {view.hidden.length < 2 && offline <= 0 ? null : (
        <Button
          variant="outline"
          size="sm"
          className="justify-self-start"
          onClick={() => {
            showAccounts();
          }}
        >
          {t('navigation.limits.showAll')}
        </Button>
      )}
    </div>
  );
}
