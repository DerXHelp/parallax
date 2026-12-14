import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProfileSummary, RateLimitInfo, SessionSummary, Settings, SettingsPatch } from '@shared/model';
import {
  SAMPLE_REMOTE_HOST_ID,
  sampleClaudeInstallStatus,
  sampleHostState,
  sampleId,
  sampleProfileSummary,
  sampleRateLimitInfo,
  sampleRemoteHost,
  sampleSettings,
  sampleSummary,
  sampleTime,
} from '@shared/samples';
import { setLanguage } from '@web/i18n';
import { refreshClock } from '@web/state/clock';
import type * as SettingsModule from '@web/state/settings';
import { clientStore, emptyHostRecord, resetClientStore } from '@web/state/store';
import { AccountLimits, HiddenLimitAccounts } from './AccountLimits';
import { LIMITS_VIEW_KEYS, resetLimitsView } from './limits-view';

const mocks = vi.hoisted(() => ({ updates: [] as SettingsPatch[] }));

vi.mock('@web/state/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof SettingsModule>()),
  updateSettings: (patch: SettingsPatch) => {
    mocks.updates.push(patch);
    return Promise.resolve(sampleSettings());
  },
}));

const NOW = Date.parse(sampleTime());
const PROFILE = sampleProfileSummary();

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  refreshClock();
  mocks.updates = [];
});

afterEach(() => {
  act(() => {
    setLanguage('en');
  });
  vi.useRealTimers();
  resetClientStore();
  localStorage.clear();
  resetLimitsView();
});

interface HostSetup {
  profiles: ProfileSummary[];
  limits?: Record<string, RateLimitInfo>;
  platform?: string;
  summaries?: SessionSummary[];
  settings?: Partial<Settings>;
}

/** This computer and the other computers (`hostId` → setup), each with profiles, reports and sessions. */
function setHosts(local: HostSetup, remotes: Record<string, HostSetup & { name: string }> = {}): void {
  const record = (hostId: string, setup: HostSetup, extra: Parameters<typeof sampleHostState>[0] = {}) => ({
    ...emptyHostRecord(hostId),
    hostState: sampleHostState({
      profiles: setup.profiles,
      accountLimits: setup.limits ?? {},
      platform: setup.platform ?? 'win32',
      settings: sampleSettings(setup.settings),
      ...extra,
    }),
    summaries: Object.fromEntries((setup.summaries ?? []).map((summary) => [summary.entryId, summary])),
  });
  const remoteHosts = Object.entries(remotes).map(([hostId, setup]) =>
    sampleRemoteHost({ hostId, name: setup.name }),
  );
  clientStore.setState({
    hosts: {
      local: record('local', local, { remoteHosts }),
      ...Object.fromEntries(
        Object.entries(remotes).map(([hostId, setup]) => [hostId, record(hostId, setup)]),
      ),
    },
  });
}

function setLimits(info: RateLimitInfo): void {
  setHosts({ profiles: [PROFILE], limits: { [PROFILE.id]: info } });
}

/** A profile signed in with the sign-in `accountId` (WP-163). */
function signedIn(profile: ProfileSummary, accountId: string | null): ProfileSummary {
  const claude = sampleClaudeInstallStatus();
  return { ...profile, claude: { ...claude, auth: { ...claude.auth, accountId } } };
}

function region(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-slot="account-limits"]');
}

function meters(): string[] {
  const section = region();
  if (section === null) return [];
  return within(section)
    .queryAllByRole('meter')
    .map((meter) => meter.getAttribute('aria-label') ?? '');
}

function values(): string[] {
  const section = region();
  if (section === null) return [];
  return within(section)
    .queryAllByRole('meter')
    .map((meter) => meter.getAttribute('aria-valuenow') ?? '');
}

function valueTexts(): string[] {
  return [...document.querySelectorAll('[data-slot="account-limits"] [role="meter"]')].map(
    (meter) => meter.getAttribute('aria-valuetext') ?? '',
  );
}

function lineNames(): string[] {
  const section = region();
  if (section === null) return [];
  return within(section)
    .queryAllByRole('group')
    .map((group) => group.getAttribute('aria-label') ?? '');
}

function openPanel(): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: 'Show all sign-ins and limits' }));
  const panel = document.querySelector<HTMLElement>('[data-slot="limit-panel"]');
  if (panel === null) throw new Error('panel not open');
  return panel;
}

/** Opens the menu "…" of a sign-in in the panel and returns the menu. */
function accountMenu(panel: HTMLElement, name: string): HTMLElement {
  fireEvent.keyDown(within(panel).getByRole('button', { name: `Actions for ${name}` }), { key: 'Enter' });
  return screen.getByRole('menu');
}

/** Opens "Not shown (n)" at the bottom of the panel. */
function openNotShown(panel: HTMLElement): void {
  fireEvent.click(within(panel).getByRole('button', { name: /^Not shown \(\d+\)$/ }));
}

/** A report of the 5-hour window, `seconds` after the sample time. */
function report(utilization: number, seconds: number): RateLimitInfo {
  return sampleRateLimitInfo({
    windows: { five_hour: { utilization, resetsAt: sampleTime(3600) } },
    utilization,
    at: sampleTime(seconds),
  });
}

describe('one sign-in: one line with its fullest window (WP-163, R4W-06, V3-07)', () => {
  it('shows the fullest window and its reset; at the reset the next window takes over', () => {
    setLimits(
      sampleRateLimitInfo({
        windows: {
          five_hour: { utilization: 0.9, resetsAt: sampleTime(60) },
          seven_day: { utilization: 0.5, resetsAt: sampleTime(3 * 86_400) },
        },
        rateLimitType: 'five_hour',
        utilization: 0.9,
        resetsAt: sampleTime(60),
      }),
    );
    render(<AccountLimits />);
    expect(meters()).toEqual(['5-hour limit']);
    expect(valueTexts()).toEqual([expect.stringMatching(/^90% · Resets at /)]);
    // The only sign-in: no name, the window and its reset instead.
    expect(lineNames()).toEqual([]);
    expect(region()?.textContent).toMatch(/^5 h · /);
    act(() => {
      setLanguage('de');
    });
    expect(valueTexts()).toEqual([expect.stringMatching(/^90\s%\s·\sReset um /)]);

    // No new rate_limit_event: the clock alone moves on to the weekly window at the reset.
    act(() => {
      vi.advanceTimersByTime(61_000);
    });
    expect(meters()).toEqual(['Wochenlimit']);
    expect(valueTexts()).toEqual([expect.stringMatching(/^50\s%\s·\sReset am /)]);
    act(() => {
      vi.advanceTimersByTime(3 * 86_400_000);
    });
    expect(region()).toBeNull();
  });

  it('only a weekly window: the same one line', () => {
    setLimits(
      sampleRateLimitInfo({
        windows: { seven_day: { utilization: 0.61, resetsAt: sampleTime(2 * 86_400) } },
        rateLimitType: 'seven_day',
        utilization: 0.61,
        resetsAt: sampleTime(2 * 86_400),
      }),
    );
    render(<AccountLimits />);
    expect(meters()).toEqual(['Weekly limit']);
    expect(values()).toEqual(['61']);
    expect(region()?.textContent).toMatch(/^Week · /);
  });

  it('values persisted from yesterday (ADR-114) show nothing after a restart', () => {
    setLimits(
      sampleRateLimitInfo({
        windows: { five_hour: { utilization: 0.92, resetsAt: sampleTime(-20 * 3600) } },
        resetsAt: sampleTime(-20 * 3600),
      }),
    );
    render(<AccountLimits />);
    expect(region()).toBeNull();
  });

  it('a reached limit says until when instead of a bar', () => {
    setLimits(
      sampleRateLimitInfo({
        status: 'rejected',
        windows: { five_hour: { utilization: 1, resetsAt: sampleTime(1800) } },
        rateLimitType: 'five_hour',
        utilization: 1,
        resetsAt: sampleTime(1800),
      }),
    );
    render(<AccountLimits />);
    expect(meters()).toEqual([]);
    expect(region()?.textContent).toContain('until ');
    expect(screen.getByText(/^Limit reached until /)).toBeTruthy();
  });
});

describe('every new value updates the line at once (WP-63 §1.2)', () => {
  it('the fullest window follows each report, also a window outside unifiedWindows', () => {
    const windows = (fiveHour: number, weekly: number): RateLimitInfo['windows'] => ({
      five_hour: { utilization: fiveHour, resetsAt: sampleTime(3600) },
      seven_day: { utilization: weekly, resetsAt: sampleTime(3 * 86_400) },
    });
    setLimits(sampleRateLimitInfo({ windows: windows(0.1, 0.3), utilization: 0.1, at: sampleTime(0) }));
    render(<AccountLimits />);
    expect([meters(), values()]).toEqual([['Weekly limit'], ['30']]);

    act(() => {
      setLimits(
        sampleRateLimitInfo({
          status: 'allowed_warning',
          windows: windows(0.82, 0.31),
          utilization: 0.82,
          at: sampleTime(10),
        }),
      );
    });
    expect([meters(), values()]).toEqual([['5-hour limit'], ['82']]);

    // A warning for weekly Opus is a window of its own (and here the fullest one) …
    act(() => {
      setLimits(
        sampleRateLimitInfo({
          status: 'allowed_warning',
          windows: windows(0.83, 0.31),
          rateLimitType: 'seven_day_opus',
          utilization: 0.9,
          resetsAt: sampleTime(2 * 86_400),
          at: sampleTime(20),
        }),
      );
    });
    expect([meters(), values()]).toEqual([['Weekly limit Opus'], ['90']]);

    // … and the next event of another window replaces it again (the newest event is the state).
    act(() => {
      setLimits(sampleRateLimitInfo({ windows: windows(0.84, 0.32), utilization: 0.84, at: sampleTime(30) }));
    });
    expect([meters(), values()]).toEqual([['5-hour limit'], ['84']]);
  });
});

describe('one line per sign-in (WP41-05, WP-163)', () => {
  const PLAIN = sampleProfileSummary({
    id: sampleId('pf', 1),
    name: 'Plain',
    color: 'green',
    isDefault: false,
    builtin: false,
  });
  const WORK = sampleProfileSummary({
    id: sampleId('pf', 2),
    name: 'Work',
    color: 'blue',
    isDefault: false,
    builtin: false,
    configDir: 'C:\\Users\\user\\.claude-work',
  });
  const WORK_FAST = sampleProfileSummary({
    id: sampleId('pf', 3),
    name: 'Work fast',
    color: 'teal',
    isDefault: false,
    builtin: false,
    // The same folder in another spelling (Windows: case-insensitive, either separator).
    configDir: 'c:/users/USER/.claude-work/',
  });
  const PRIVATE = sampleProfileSummary({
    id: sampleId('pf', 4),
    name: 'Private',
    color: 'pink',
    isDefault: false,
    builtin: false,
    configDir: 'C:\\Users\\user\\.claude-private',
  });

  it('two profiles on the default folder are one sign-in: one line, the newest report', () => {
    setHosts({
      profiles: [PROFILE, PLAIN],
      limits: { [PROFILE.id]: report(0.03, -60), [PLAIN.id]: report(0.05, 0) },
    });
    render(<AccountLimits />);
    expect(meters()).toEqual(['5-hour limit']);
    expect(values()).toEqual(['5']);
    expect(lineNames()).toEqual([]);
  });

  it('several sign-ins: one line each, named after the first profile', () => {
    setHosts({
      profiles: [PROFILE, WORK, WORK_FAST, PRIVATE],
      limits: { [WORK.id]: report(0.2, -30), [WORK_FAST.id]: report(0.25, 0), [PRIVATE.id]: report(0.6, 0) },
    });
    render(<AccountLimits />);
    // The standard profile has not reported: no line.
    expect(lineNames()).toEqual(['Work', 'Private']);
    expect(values()).toEqual(['25', '60']);
  });

  it('on a Linux computer config folders that differ in case are two sign-ins (WP-104)', () => {
    const upper = { ...WORK, configDir: '/home/user/.Claude-work' };
    const lower = { ...WORK_FAST, configDir: '/home/user/.claude-work/' };
    setHosts({
      profiles: [upper, lower],
      limits: { [upper.id]: report(0.2, 0), [lower.id]: report(0.3, 0) },
      platform: 'linux',
    });
    render(<AccountLimits />);
    expect(lineNames()).toEqual(['Work', 'Work fast']);
    expect(values()).toEqual(['20', '30']);
  });

  it('the same fingerprint is one sign-in over folders and computers; the panel says where', () => {
    const local = signedIn(WORK, 'aaaaaaaaaaaaaaaa');
    const other = signedIn(PRIVATE, 'bbbbbbbbbbbbbbbb');
    const remote = signedIn(
      sampleProfileSummary({ id: sampleId('pf', 7), name: 'Lab work' }),
      'aaaaaaaaaaaaaaaa',
    );
    setHosts(
      { profiles: [local, other], limits: { [local.id]: report(0.2, -60), [other.id]: report(0.4, 0) } },
      {
        [SAMPLE_REMOTE_HOST_ID]: { name: 'Lab', profiles: [remote], limits: { [remote.id]: report(0.7, 0) } },
      },
    );
    render(<AccountLimits />);
    expect(lineNames()).toEqual(['Work', 'Private']);
    // The newest report of the sign-in counts – here the one from the other computer.
    expect(values()).toEqual(['70', '40']);
    const panel = openPanel();
    const work = within(panel).getByRole('region', { name: 'Work' });
    expect(work.textContent).toContain('This computer: Work · Lab: Lab work');
  });

  it('two sign-ins with the same profile name: the computer tells them apart', () => {
    const remote = signedIn(sampleProfileSummary({ id: sampleId('pf', 7) }), 'cccccccccccccccc');
    setHosts(
      {
        profiles: [signedIn(PROFILE, 'aaaaaaaaaaaaaaaa'), PRIVATE],
        limits: { [PROFILE.id]: report(0.1, 0), [PRIVATE.id]: report(0.2, 0) },
      },
      {
        [SAMPLE_REMOTE_HOST_ID]: { name: 'Lab', profiles: [remote], limits: { [remote.id]: report(0.3, 0) } },
      },
    );
    render(<AccountLimits />);
    expect(lineNames()).toEqual(['Standard · This computer', 'Private', 'Standard · Lab']);
  });

  it('a profile whose newest session uses an API key gets no line, old bars included; the panel names it', () => {
    const internal = { ...PRIVATE, name: 'Internal' };
    setHosts({
      profiles: [WORK, internal],
      limits: { [WORK.id]: report(0.2, 0), [internal.id]: report(0.9, -3600) },
      summaries: [
        sampleSummary({
          entryId: sampleId('en', 1),
          profileId: internal.id,
          apiKeySource: 'none',
          lastActivityAt: sampleTime(-7200),
        }),
        sampleSummary({
          entryId: sampleId('en', 2),
          profileId: internal.id,
          apiKeySource: 'ANTHROPIC_API_KEY',
          lastActivityAt: sampleTime(-60),
        }),
      ],
    });
    render(<AccountLimits />);
    expect(values()).toEqual(['20']);
    // Folded under "Not shown" at the bottom of the panel.
    const panel = openPanel();
    expect(panel.textContent).not.toContain('Internal');
    openNotShown(panel);
    expect(panel.textContent).toContain('No subscription limit: Internal');
  });

  it('beyond four sign-ins the last line counts the rest', () => {
    const profiles = [1, 2, 3, 4, 5].map((n) =>
      sampleProfileSummary({
        id: sampleId('pf', n),
        name: `P${String(n)}`,
        configDir: `C:\\claude-${String(n)}`,
      }),
    );
    setHosts({
      profiles,
      limits: Object.fromEntries(profiles.map((profile) => [profile.id, report(0.1, 0)])),
    });
    render(<AccountLimits />);
    expect(lineNames()).toEqual(['P1', 'P2', 'P3']);
    expect(region()?.textContent).toContain('2 more');
    // The panel lists all of them.
    expect(
      within(openPanel())
        .getAllByRole('region')
        .map((section) => section.getAttribute('aria-label')),
    ).toEqual(['P1', 'P2', 'P3', 'P4', 'P5']);
  });

  it('an own name replaces the default label; renaming saves it per sign-in', () => {
    const work = signedIn(WORK, 'aaaaaaaaaaaaaaaa');
    setHosts({
      profiles: [work, PRIVATE],
      limits: { [work.id]: report(0.2, 0), [PRIVATE.id]: report(0.3, 0) },
      settings: { accountNames: { 'id:aaaaaaaaaaaaaaaa': 'Company' } },
    });
    render(<AccountLimits />);
    expect(lineNames()).toEqual(['Company', 'Private']);

    const panel = openPanel();
    fireEvent.click(within(accountMenu(panel, 'Private')).getByRole('menuitem', { name: 'Rename' }));
    const field = within(panel).getByRole('textbox', { name: 'Name of this sign-in' });
    fireEvent.change(field, { target: { value: '  Home  ' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    const key = `dir:local:${'C:\\Users\\user\\.claude-private'.toLowerCase()}`;
    expect(mocks.updates).toEqual([{ accountNames: { 'id:aaaaaaaaaaaaaaaa': 'Company', [key]: 'Home' } }]);

    // Empty (or the default label) goes back to the default label.
    fireEvent.click(within(accountMenu(panel, 'Company')).getByRole('menuitem', { name: 'Rename' }));
    const again = within(panel).getByRole('textbox', { name: 'Name of this sign-in' });
    fireEvent.change(again, { target: { value: '' } });
    fireEvent.keyDown(again, { key: 'Enter' });
    expect(mocks.updates[1]).toEqual({ accountNames: {} });
  });

  it('several sign-ins collapse to one line: the fullest, or the pinned one (kept in the browser)', () => {
    setHosts({
      profiles: [WORK, PRIVATE],
      limits: { [WORK.id]: report(0.2, 0), [PRIVATE.id]: report(0.6, 0) },
    });
    render(<AccountLimits />);
    expect(lineNames()).toEqual(['Work', 'Private']);

    fireEvent.click(screen.getByRole('button', { name: 'Collapse limits' }));
    expect(lineNames()).toEqual(['Private']);
    expect(region()?.dataset.collapsed).toBe('true');
    expect(localStorage.getItem(LIMITS_VIEW_KEYS.collapsed)).toBe('true');
    expect(screen.getByRole('button', { name: 'Expand limits' }).getAttribute('aria-expanded')).toBe('false');

    // The menu of a sign-in pins it for the collapsed line; unpinning goes back to the fullest.
    const panel = openPanel();
    const pin = (): HTMLElement =>
      within(accountMenu(panel, 'Work')).getByRole('menuitemcheckbox', { name: 'Show when collapsed' });
    const item = pin();
    expect(item.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(item);
    expect(lineNames()).toEqual(['Work']);
    const work = within(panel).getByRole('region', { name: 'Work' });
    expect(localStorage.getItem(LIMITS_VIEW_KEYS.pinned)).toBe(work.dataset.account);
    expect(work.textContent).toContain('Shown when collapsed');
    const again = pin();
    expect(again.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(again);
    expect(lineNames()).toEqual(['Private']);
    expect(localStorage.getItem(LIMITS_VIEW_KEYS.pinned)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Expand limits' }));
    expect(lineNames()).toEqual(['Work', 'Private']);
    expect(localStorage.getItem(LIMITS_VIEW_KEYS.collapsed)).toBeNull();
  });

  it('a pinned sign-in that is gone falls back to the fullest; a reached limit counts as fullest', () => {
    localStorage.setItem(LIMITS_VIEW_KEYS.collapsed, 'true');
    localStorage.setItem(LIMITS_VIEW_KEYS.pinned, 'id:gone');
    resetLimitsView();
    const blocked = sampleRateLimitInfo({
      status: 'rejected',
      windows: { five_hour: { utilization: 1, resetsAt: sampleTime(3600) } },
      rateLimitType: 'five_hour',
      utilization: 1,
      resetsAt: sampleTime(3600),
    });
    setHosts({ profiles: [WORK, PRIVATE], limits: { [WORK.id]: blocked, [PRIVATE.id]: report(0.9, 0) } });
    render(<AccountLimits />);
    expect(lineNames()).toEqual(['Work']);
  });

  it('a single sign-in has nothing to collapse or pin', () => {
    localStorage.setItem(LIMITS_VIEW_KEYS.collapsed, 'true');
    resetLimitsView();
    setLimits(report(0.3, 0));
    render(<AccountLimits />);
    expect(meters()).toEqual(['5-hour limit']);
    expect(region()?.dataset.collapsed).toBeUndefined();
    expect(screen.queryByRole('button', { name: /^(Collapse|Expand) limits$/ })).toBeNull();
    const menu = accountMenu(openPanel(), 'Standard');
    expect(within(menu).queryByRole('menuitemcheckbox')).toBeNull();
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Rename', 'Hide']);
  });
});

describe('hidden sign-ins (WP-163)', () => {
  const WORK = sampleProfileSummary({
    id: sampleId('pf', 2),
    name: 'Work',
    color: 'blue',
    isDefault: false,
    builtin: false,
    configDir: 'C:\\Users\\user\\.claude-work',
  });
  const PRIVATE = sampleProfileSummary({
    id: sampleId('pf', 4),
    name: 'Private',
    color: 'pink',
    isDefault: false,
    builtin: false,
    configDir: 'C:\\Users\\user\\.claude-private',
  });
  const WORK_KEY = `dir:local:${'C:\\Users\\user\\.claude-work'.toLowerCase()}`;

  it('"Hide" removes a sign-in from the line and the panel; "Not shown" brings it back; a pin goes with it', () => {
    setHosts({
      profiles: [WORK, PRIVATE],
      limits: { [WORK.id]: report(0.2, 0), [PRIVATE.id]: report(0.6, 0) },
    });
    render(<AccountLimits />);
    const panel = openPanel();
    fireEvent.click(
      within(accountMenu(panel, 'Private')).getByRole('menuitemcheckbox', { name: 'Show when collapsed' }),
    );
    expect(localStorage.getItem(LIMITS_VIEW_KEYS.pinned)).not.toBeNull();

    fireEvent.click(within(accountMenu(panel, 'Private')).getByRole('menuitem', { name: 'Hide' }));
    // One sign-in left: its window instead of a name, no collapse toggle.
    expect(values()).toEqual(['20']);
    expect(lineNames()).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Collapse limits' })).toBeNull();
    expect(
      within(panel)
        .getAllByRole('region')
        .map((section) => section.getAttribute('aria-label')),
    ).toEqual(['Work']);
    expect(localStorage.getItem(LIMITS_VIEW_KEYS.pinned)).toBeNull();
    expect(JSON.parse(localStorage.getItem(LIMITS_VIEW_KEYS.hidden) ?? '[]')).toHaveLength(1);
    // Folded: no name until opened.
    expect(panel.textContent).not.toContain('Private');

    openNotShown(panel);
    fireEvent.click(within(panel).getByRole('button', { name: 'Show Private' }));
    expect(lineNames()).toEqual(['Work', 'Private']);
    expect(localStorage.getItem(LIMITS_VIEW_KEYS.hidden)).toBeNull();
  });

  it('every sign-in hidden: no display; the settings list them, count offline ones and show all again', () => {
    localStorage.setItem(LIMITS_VIEW_KEYS.hidden, JSON.stringify([WORK_KEY, 'id:on-another-computer']));
    resetLimitsView();
    setHosts({ profiles: [WORK], limits: { [WORK.id]: report(0.2, 0) } });
    render(
      <>
        <AccountLimits />
        <HiddenLimitAccounts />
      </>,
    );
    expect(region()).toBeNull();
    const list = document.querySelector<HTMLElement>('[data-slot="hidden-limit-accounts"]');
    if (list === null) throw new Error('no list');
    expect(list.textContent).toContain('Work');
    expect(list.textContent).toContain('1 more on computers that are not connected');

    fireEvent.click(within(list).getByRole('button', { name: 'Show all' }));
    expect(values()).toEqual(['20']);
    expect(screen.getByText('No sign-in is hidden.')).toBeTruthy();
    expect(localStorage.getItem(LIMITS_VIEW_KEYS.hidden)).toBeNull();
  });
});
