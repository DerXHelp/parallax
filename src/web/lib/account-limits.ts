import type { HostId } from '@shared/common';
import type { HostState, ProfileColor, ProfileSummary, RateLimitInfo, SessionSummary } from '@shared/model';
import { pathFlavorOf, pathRules } from '@shared/paths';
import { knownLimitReset } from './schedules';

/**
 * Subscription limits for the display at the bottom of the sidebar (Plan "Abo-Limit-Anzeige", F.13):
 * the 5-hour and the weekly window from `unifiedWindows` (`RateLimitInfo.windows`) plus the window
 * of the event itself (`rateLimitType` + `utilization`) when it is another one (WP-63 §1.2: weekly
 * Opus/Sonnet, extra usage … – their warnings no longer show in the transcript). `utilization` is a
 * fraction (0–1). Windows whose reset has passed are left out (R4W-06): the stored value is history.
 */
export const LIMIT_WINDOWS = ['five_hour', 'seven_day'] as const;
export type LimitWindow = (typeof LIMIT_WINDOWS)[number];

/** Windows with a translated label (`navigation.limits.windows`); others are shown by name. */
export const LABELED_LIMIT_WINDOWS = [
  ...LIMIT_WINDOWS,
  'seven_day_opus',
  'seven_day_sonnet',
  'overage',
] as const;
export type LabeledLimitWindow = (typeof LABELED_LIMIT_WINDOWS)[number];

export interface LimitBar {
  /** `five_hour`, `seven_day` or another window name of the SDK (open set). */
  window: string;
  /** 0–100. */
  percent: number;
  resetsAt: string | null;
}

function toPercent(utilization: number): number {
  return Math.min(100, Math.max(0, utilization * 100));
}

export function isKnownLimitWindow(window: string): window is LabeledLimitWindow {
  return (LABELED_LIMIT_WINDOWS as readonly string[]).includes(window);
}

/**
 * A window whose reset lies at or before `now` (epoch ms): its utilization is history – the
 * value is kept (ADR-114) until the next `rate_limit_event` replaces it (R4W-06, V3-07).
 */
function expired(resetsAt: string | null, now: number): boolean {
  if (resetsAt === null) return false;
  const at = Date.parse(resetsAt);
  return Number.isFinite(at) && at <= now;
}

/**
 * The bars to show for one profile at `now` (epoch ms): the 5-hour and the weekly window in a fixed
 * order, then the window of the event when it is none of them (WP-63 §1.2) – windows already reset
 * left out; empty when nothing (current) is known. Every event replaces the stored info (ADR-114),
 * so each new value shows at once.
 */
export function limitBars(info: RateLimitInfo, now: number): LimitBar[] {
  const bars: LimitBar[] = [];
  const known = new Set<string>();
  for (const window of LIMIT_WINDOWS) {
    const value = info.windows[window];
    if (value?.utilization === null || value?.utilization === undefined) continue;
    known.add(window);
    if (expired(value.resetsAt, now)) continue;
    bars.push({ window, percent: toPercent(value.utilization), resetsAt: value.resetsAt });
  }
  // Without a window name the event only stands for itself when no window is known.
  const own = info.rateLimitType ?? (known.size === 0 ? 'unknown' : null);
  if (own === null || known.has(own) || info.utilization === null || expired(info.resetsAt, now)) return bars;
  bars.push({ window: own, percent: toPercent(info.utilization), resetsAt: info.resetsAt });
  return bars;
}

/**
 * The moments at which the bars of `infos` change by time alone: each future reset, and the
 * point a day before it (the text turns from "on <date>" into "at <time>").
 */
export function limitDeadlines(infos: readonly RateLimitInfo[], dayMs: number): number[] {
  const result: number[] = [];
  for (const info of infos) {
    for (const resetsAt of [...Object.values(info.windows).map((value) => value.resetsAt), info.resetsAt]) {
      if (resetsAt === null) continue;
      const at = Date.parse(resetsAt);
      if (Number.isFinite(at)) result.push(at, at - dayMs);
    }
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// WP-163 (ADR-324): sign-ins over all computers – one line per subscription, wherever it runs.
// ---------------------------------------------------------------------------------------------

/** A computer as the limit display sees it. */
export interface LimitHostInput {
  hostId: HostId;
  /** Name of another computer; null = this computer. */
  name: string | null;
  state: HostState;
}

/**
 * `apiKeySource` of the newest session per computer and profile that reported one (`'none'` =
 * subscription), keyed by `keySourceKey` – tells subscription profiles from API key profiles.
 */
export type KeySources = Readonly<Record<string, string>>;

export function keySourceKey(hostId: HostId, profileId: string): string {
  return `${hostId} ${profileId}`;
}

/** KeySources from the session summaries of every computer (the newest session counts). */
export function keySourcesOf(
  hosts: Readonly<Record<HostId, { summaries: Readonly<Record<string, SessionSummary>> }>>,
): Record<string, string> {
  const result: Record<string, string> = {};
  const newest = new Map<string, number>();
  for (const [hostId, host] of Object.entries(hosts)) {
    for (const summary of Object.values(host.summaries)) {
      if (summary.apiKeySource === null) continue;
      const key = keySourceKey(hostId, summary.profileId);
      const at = Date.parse(summary.lastActivityAt);
      if ((newest.get(key) ?? Number.NEGATIVE_INFINITY) >= at) continue;
      newest.set(key, at);
      result[key] = summary.apiKeySource;
    }
  }
  return result;
}

/** A profile of a sign-in on one computer. */
export interface LimitProfileRef {
  hostId: HostId;
  /** Name of another computer; null = this computer. */
  hostName: string | null;
  profile: ProfileSummary;
}

export interface LimitAccount {
  /** `id:<fingerprint>` or `dir:<hostId>:<config folder key>` – also the key of `settings.accountNames`. */
  key: string;
  /** Own name (`settings.accountNames`), null = the default label. */
  customName: string | null;
  /** Default label: the name of its first profile … */
  profileName: string;
  /** … plus its computer when another sign-in's default label is the same (null = this computer). */
  qualifier: { hostName: string | null } | null;
  color: ProfileColor;
  /** `subscriptionType` ('max', 'team' …), null = unknown. */
  plan: string | null;
  /** Every profile that uses the sign-in, computers in display order. */
  profiles: LimitProfileRef[];
  /** The newest report of all its profiles. */
  info: RateLimitInfo | null;
  bars: LimitBar[];
  /** The fullest bar – the one line in the sidebar; null without bars. */
  bottleneck: LimitBar | null;
  /** End of a reached limit (`knownLimitReset`), null = not blocked. */
  blockedUntil: string | null;
}

/** Profiles of one computer without a subscription limit (API key, own endpoint, third-party provider). */
export interface UnlimitedHost {
  hostId: HostId;
  hostName: string | null;
  profiles: ProfileSummary[];
  /** Every profile of the computer – the panel names the computer only. */
  all: boolean;
}

export interface LimitOverview {
  /** Sign-ins with current values (sidebar and panel). */
  accounts: LimitAccount[];
  /** Subscription sign-ins without current values (panel only). */
  waiting: LimitAccount[];
  /** Sign-ins the user hid (with or without values): only under "Not shown" and in the settings. */
  hidden: LimitAccount[];
  unlimited: UnlimitedHost[];
}

type ProfileKind = 'subscription' | 'unlimited' | 'unknown';

/**
 * Subscription or not: the newest session's `apiKeySource` decides (a profile switched to an API key
 * shows no old bars); without one a stored report (the server keeps subscription reports only,
 * ADR-114), else the sign-in of `claude auth status`.
 */
function profileKind(
  hostId: HostId,
  profile: ProfileSummary,
  info: RateLimitInfo | undefined,
  sources: KeySources,
): ProfileKind {
  const source = sources[keySourceKey(hostId, profile.id)];
  if (source !== undefined) return source === 'none' ? 'subscription' : 'unlimited';
  if (info !== undefined) return 'subscription';
  const auth = profile.claude.auth;
  if (auth.state !== 'logged_in') return 'unknown';
  return auth.subscriptionType !== null || auth.method === 'claude.ai' ? 'subscription' : 'unlimited';
}

/** Product name of a plan ('max' → 'Max'); open set, shown as given otherwise. */
export function planLabel(plan: string): string {
  return plan.length === 0 ? plan : plan.charAt(0).toUpperCase() + plan.slice(1);
}

interface Member extends LimitProfileRef {
  info: RateLimitInfo | undefined;
  dirKey: string;
}

/** Union-find over the members: same config folder on one computer, same fingerprint anywhere. */
function groupMembers(members: readonly Member[]): Member[][] {
  const parent = members.map((_, index) => index);
  const find = (index: number): number => {
    let root = index;
    while (parent[root] !== root) root = parent[root] ?? root;
    parent[index] = root;
    return root;
  };
  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  const firstBy = new Map<string, number>();
  members.forEach((member, index) => {
    const keys = [`dir ${member.hostId} ${member.dirKey}`];
    const accountId = member.profile.claude.auth.accountId;
    if (accountId !== null) keys.push(`id ${accountId}`);
    for (const key of keys) {
      const first = firstBy.get(key);
      if (first === undefined) firstBy.set(key, index);
      else union(first, index);
    }
  });
  const groups = new Map<number, Member[]>();
  members.forEach((member, index) => {
    const root = find(index);
    const group = groups.get(root);
    if (group === undefined) groups.set(root, [member]);
    else group.push(member);
  });
  return [...groups.values()];
}

function accountOf(
  group: readonly Member[],
  names: Readonly<Record<string, string>>,
  now: number,
): LimitAccount {
  const first = group[0];
  if (first === undefined) throw new Error('empty account group');
  const accountId = group.find((member) => member.profile.claude.auth.accountId !== null)?.profile.claude.auth
    .accountId;
  const key =
    accountId === undefined || accountId === null ? `dir:${first.hostId}:${first.dirKey}` : `id:${accountId}`;
  let info: RateLimitInfo | null = null;
  for (const member of group) {
    if (member.info !== undefined && (info === null || Date.parse(member.info.at) > Date.parse(info.at))) {
      info = member.info;
    }
  }
  const bars = info === null ? [] : limitBars(info, now);
  let bottleneck: LimitBar | null = null;
  for (const bar of bars) if (bottleneck === null || bar.percent > bottleneck.percent) bottleneck = bar;
  const plan =
    group
      .map((member) => member.profile.claude.auth.subscriptionType ?? member.profile.login.subscriptionType)
      .find((value) => value !== null) ?? null;
  return {
    key,
    customName: names[key] ?? null,
    profileName: first.profile.name,
    qualifier: null,
    color: first.profile.color,
    plan,
    profiles: group.map(({ hostId, hostName, profile }) => ({ hostId, hostName, profile })),
    info,
    bars,
    bottleneck,
    blockedUntil: info === null ? null : knownLimitReset(null, info, now),
  };
}

/**
 * The limit display over every computer (WP-163, ADR-324): subscription profiles grouped into
 * sign-ins – the same config folder on one computer (WP41-05) or the same fingerprint
 * (`auth.accountId`) on any – each with its newest report; API key profiles apart. Computers in
 * the given order, profiles in profile order, so a line keeps its place. Sign-ins whose key is in
 * `hidden` go to `hidden` only (their labels still count for the computer qualifier, so a sign-in
 * keeps its label in every list).
 */
export function limitOverview(
  hosts: readonly LimitHostInput[],
  sources: KeySources,
  names: Readonly<Record<string, string>>,
  now: number,
  hidden: ReadonlySet<string> = new Set(),
): LimitOverview {
  const members: Member[] = [];
  const unlimited: UnlimitedHost[] = [];
  for (const host of hosts) {
    // WP-104: config folders follow the paths of the computer (case-sensitive on Linux).
    const rules = pathRules(pathFlavorOf(host.state.platform));
    const free: ProfileSummary[] = [];
    for (const profile of host.state.profiles) {
      const info = host.state.accountLimits[profile.id];
      const kind = profileKind(host.hostId, profile, info, sources);
      if (kind === 'unlimited') free.push(profile);
      if (kind !== 'subscription') continue;
      const dir = profile.configDir?.trim() ?? '';
      members.push({
        hostId: host.hostId,
        hostName: host.name,
        profile,
        info,
        dirKey: dir === '' ? '' : rules.key(dir),
      });
    }
    if (free.length > 0) {
      unlimited.push({
        hostId: host.hostId,
        hostName: host.name,
        profiles: free,
        all: free.length === host.state.profiles.length,
      });
    }
  }
  const all = groupMembers(members).map((group) => accountOf(group, names, now));
  // Two sign-ins with the same default label: their computers tell them apart.
  const labels = new Map<string, number>();
  for (const account of all) {
    if (account.customName !== null) continue;
    const label = account.profileName.toLocaleLowerCase();
    labels.set(label, (labels.get(label) ?? 0) + 1);
  }
  for (const account of all) {
    if (account.customName !== null || (labels.get(account.profileName.toLocaleLowerCase()) ?? 0) < 2)
      continue;
    account.qualifier = { hostName: account.profiles[0]?.hostName ?? null };
  }
  const shown = all.filter((account) => !hidden.has(account.key));
  return {
    accounts: shown.filter((account) => account.bars.length > 0 || account.blockedUntil !== null),
    waiting: shown.filter((account) => account.bars.length === 0 && account.blockedUntil === null),
    hidden: all.filter((account) => hidden.has(account.key)),
    unlimited,
  };
}

/**
 * The names after renaming `key` (empty = back to the default label). Beyond the cap the oldest
 * names go first (insertion order).
 */
export function renamedAccounts(
  names: Readonly<Record<string, string>>,
  key: string,
  name: string,
  max: number,
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [known, value] of Object.entries(names)) if (known !== key) next[known] = value;
  const trimmed = name.trim();
  if (trimmed !== '') next[key] = trimmed;
  const keys = Object.keys(next);
  for (const old of keys.slice(0, Math.max(0, keys.length - max))) Reflect.deleteProperty(next, old);
  return next;
}

/**
 * The sign-in of the collapsed bar (WP-163): the pinned one while it has values, else the fullest –
 * a reached limit first, then the highest share of its fullest window (ties: display order).
 */
export function collapsedAccount(
  accounts: readonly LimitAccount[],
  pinned: string | null,
): LimitAccount | null {
  const chosen = pinned === null ? undefined : accounts.find((account) => account.key === pinned);
  if (chosen !== undefined) return chosen;
  let fullest: LimitAccount | null = null;
  let best = -1;
  for (const account of accounts) {
    const share =
      account.blockedUntil !== null ? Number.POSITIVE_INFINITY : (account.bottleneck?.percent ?? 0);
    if (share > best) {
      fullest = account;
      best = share;
    }
  }
  return fullest;
}
