import { useMemo } from 'react';
import type { HostState, RateLimitInfo } from '@shared/model';
import { pathFlavorOf, pathRules, type PathRules } from '@shared/paths';
import { useFormat, useT } from '@web/i18n';
import { isKnownLimitWindow, limitBars, limitDeadlines, type LimitBar } from '@web/lib/account-limits';
import { cn } from '@web/lib/cn';
import { useNow, useNowUntil } from '@web/state/clock';
import { useHostState } from '@web/state/hooks';
import { Gauge } from '@web/ui/gauge';
import { Tooltip, TooltipContent, TooltipTrigger } from '@web/ui/tooltip';
import { PROFILE_BG } from './profile-colors';

const DAY_MS = 24 * 3_600_000;

/** WP-65 §1.4: tooltip line of a bar – used share and the reset as relative time (mounted while open). */
function ResetIn({ bar, resetsAt }: { bar: LimitBar; resetsAt: string }) {
  const t = useT();
  const format = useFormat();
  const now = useNow(30_000);
  return (
    <span data-slot="limit-resets-in" className="tabular-nums">
      {t('navigation.limits.resetsIn', {
        percent: format.percent(Math.round(bar.percent)),
        when: format.relative(resetsAt, now),
      })}
    </span>
  );
}

/**
 * One window in the line of its account (WP-127): short name, bar and percent; the full name and the
 * reset are in the tooltip and in the meter's value text (screen readers).
 */
function LimitItem({ bar, now }: { bar: LimitBar; now: number }) {
  const t = useT();
  const format = useFormat();
  const name = bar.window;
  const label = isKnownLimitWindow(name)
    ? t(`navigation.limits.windows.${name}`)
    : t('navigation.limits.window', { name });
  const short = isKnownLimitWindow(name) ? t(`navigation.limits.windowsShort.${name}`) : name;
  // Within a day the time is enough ("resets at 22:35"), later windows name the date (bars only
  // carry future resets – limitBars leaves the past ones out).
  const resets =
    bar.resetsAt === null
      ? null
      : Date.parse(bar.resetsAt) - now < DAY_MS
        ? t('navigation.limits.resetsAt', { time: format.time(bar.resetsAt) })
        : t('navigation.limits.resetsOn', { date: format.dateTime(bar.resetsAt) });
  const percent = format.percent(bar.percent);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          data-limit={bar.window}
          className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-2xs"
        >
          <span aria-hidden className="max-w-24 truncate">
            {short}
          </span>
          <Gauge
            value={bar.percent}
            label={label}
            valueLabel={resets === null ? undefined : t('navigation.limits.valueText', { percent, resets })}
            barClassName="h-1 w-10"
          />
        </div>
      </TooltipTrigger>
      <TooltipContent side="top" align="start">
        <div className="grid gap-0.5">
          <span className="font-medium">{label}</span>
          {resets === null ? null : <span className="tabular-nums">{resets}</span>}
          {bar.resetsAt === null ? null : <ResetIn bar={bar} resetsAt={bar.resetsAt} />}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

type ProfileSummary = HostState['profiles'][number];

interface AccountLimitsBlock {
  /** Comparison key of the config folder (`rules.key` of the host); null = the default folder of Claude Code. */
  key: string | null;
  /** Every profile of this account (also those that have not reported yet), in profile order. */
  profiles: ProfileSummary[];
  bars: LimitBar[];
}

/** The account of a profile: its config folder (sign-in and subscription live there, WP41-05). */
function accountKey(profile: ProfileSummary, rules: PathRules): string | null {
  const dir = profile.configDir?.trim() ?? '';
  return dir === '' ? null : rules.key(dir);
}

/**
 * One block per account (WP41-05): the server keeps the limits per profile (ADR-114), but profiles
 * with the same config folder share one sign-in – their values are the same subscription. Within an
 * account the newest report (`at`) counts.
 */
function accountLimits(hostState: HostState | null, now: number): AccountLimitsBlock[] {
  if (hostState === null) return [];
  // WP-104: config folders follow the paths of the host (case-sensitive on Linux).
  const rules = pathRules(pathFlavorOf(hostState.platform));
  const accounts = new Map<string | null, { profiles: ProfileSummary[]; newest: RateLimitInfo | null }>();
  for (const profile of hostState.profiles) {
    const key = accountKey(profile, rules);
    let account = accounts.get(key);
    if (account === undefined) {
      account = { profiles: [], newest: null };
      accounts.set(key, account);
    }
    account.profiles.push(profile);
    const info = hostState.accountLimits[profile.id];
    if (
      info !== undefined &&
      (account.newest === null || Date.parse(info.at) > Date.parse(account.newest.at))
    ) {
      account.newest = info;
    }
  }
  const result: AccountLimitsBlock[] = [];
  for (const [key, account] of accounts) {
    if (account.newest === null) continue;
    const bars = limitBars(account.newest, now);
    if (bars.length > 0) result.push({ key, profiles: account.profiles, bars });
  }
  return result;
}

/**
 * Subscription limits at the bottom of the sidebar (Plan "Abo-Limit-Anzeige"): per account – the
 * profiles sharing a config folder, WP41-05 – with an entry in `HostState.accountLimits` (the server
 * keeps subscription sessions only) the 5-hour and the weekly window in one line ("5 h ▬ 34 %
 * Week ▬ 61 %", WP-127; more windows wrap), "resets at HH:MM" in the tooltip; the profile names and
 * colors only when several accounts report. Display only. A window disappears at its reset (R4W-06,
 * V3-07) – the clock re-renders exactly then (and a day before, when the text switches from the date
 * to the time).
 */
export function AccountLimits() {
  const t = useT();
  const hostState = useHostState();
  const deadlines = useMemo(
    () => limitDeadlines(Object.values(hostState?.accountLimits ?? {}), DAY_MS),
    [hostState],
  );
  const now = useNowUntil(deadlines);
  const accounts = useMemo(() => accountLimits(hostState, now), [hostState, now]);
  if (accounts.length === 0) return null;
  const several = accounts.length > 1;
  return (
    <section
      aria-label={t('navigation.limits.label')}
      data-slot="account-limits"
      className="border-sidebar-border grid shrink-0 gap-1.5 border-t px-3 py-1.5"
    >
      {accounts.map((account) => {
        const names = account.profiles.map((profile) => profile.name).join(', ');
        return (
          <div
            key={account.key ?? ''}
            data-account-profiles={account.profiles.map((profile) => profile.id).join(' ')}
            role={several ? 'group' : undefined}
            aria-label={
              several
                ? account.profiles.length === 1
                  ? t('navigation.limits.profile', { name: names })
                  : t('navigation.limits.profiles', { names })
                : undefined
            }
            className="grid gap-0.5"
          >
            {several ? (
              <div aria-hidden className="flex min-w-0 items-center gap-1.5 text-2xs font-medium">
                <span className="flex shrink-0 items-center gap-0.5">
                  {account.profiles.map((profile) => (
                    <span key={profile.id} className={cn('size-2 rounded-full', PROFILE_BG[profile.color])} />
                  ))}
                </span>
                <span className="truncate">{names}</span>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {account.bars.map((bar) => (
                <LimitItem key={bar.window} bar={bar} now={now} />
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}
