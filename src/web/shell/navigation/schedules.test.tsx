import { act, render, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey, type HostId } from '@shared/common';
import { NO_HOST_FEATURES, type SessionSummary } from '@shared/model';
import {
  SAMPLE_REMOTE_HOST_ID,
  sampleHostState,
  sampleId,
  sampleScheduleRun,
  sampleScheduleSummary,
  sampleSummary,
} from '@shared/samples';
import type { ScheduleSummary } from '@shared/schedules';
import { setLanguage } from '@web/i18n';
import { formatTime } from '@web/i18n/format';
import { refreshClock } from '@web/state/clock';
import { clientStore, resetClientStore, updateHost } from '@web/state/store';
import { registerShellRequestHandler, type ShellRequestOf } from '../requests';
import { Sidebar } from '../Sidebar';
import { SidebarFrame } from '../SidebarFrame';
import { FeatureSlotsProvider, type FeatureSlots } from '../slots';
import { LaterPromptBadge, ScheduleBadge } from './schedules';

/**
 * WP-160 (§4.8, §4.9): the line of the plans at the top of the sidebar, the clock of the rail and the
 * badge of a run – over every computer with `features.schedules`, only while features/schedules fills
 * the slot. Times in the window's zone: the dates are built in local time.
 */

vi.setConfig({ testTimeout: 30_000 });

/** Monday 14.12.2026, 10:00 (local time). */
const NOW = new Date(2026, 11, 14, 10, 0);
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute);
const iso = (date: Date) => date.toISOString();

function StubSchedules() {
  return null;
}
const SLOTS: Partial<FeatureSlots> = { Schedules: StubSchedules };

const requests: ShellRequestOf<'schedules'>[] = [];
const cleanups: (() => void)[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  refreshClock();
  cleanups.push(
    registerShellRequestHandler('schedules', (request) => {
      requests.push(request);
      return true;
    }),
  );
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  requests.length = 0;
  resetClientStore();
  act(() => {
    setLanguage('en');
  });
  vi.useRealTimers();
  refreshClock();
});

function plan(n: number, p: Partial<ScheduleSummary> = {}): ScheduleSummary {
  return sampleScheduleSummary({
    id: sampleId('sc', n),
    name: `Plan ${String(n)}`,
    nextDueAt: iso(at(15, 9)),
    problems: 0,
    ...p,
  });
}

function giveHost(
  hostId: HostId,
  schedules: ScheduleSummary[],
  options: { feature?: boolean; summaries?: SessionSummary[] } = {},
): void {
  const hostState = sampleHostState({
    features: { ...NO_HOST_FEATURES, schedules: options.feature ?? true },
    schedules,
  });
  act(() => {
    updateHost(clientStore, hostId, () => ({
      hostState,
      phase: 'open',
      status: 'open',
      everConnected: true,
      summaries: Object.fromEntries((options.summaries ?? []).map((summary) => [summary.entryId, summary])),
      summariesLoaded: true,
    }));
  });
}

function renderSidebar(slots: Partial<FeatureSlots> = SLOTS) {
  return render(
    <FeatureSlotsProvider slots={slots}>
      <Sidebar />
    </FeatureSlotsProvider>,
  );
}

function line(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-slot="schedules-line"] button');
}

function slotText(slot: string): string | null {
  return document.querySelector(`[data-slot="${slot}"]`)?.textContent ?? null;
}

describe('the line at the top of the sidebar', () => {
  it('is not there without plans, for a computer without the feature, or without features/schedules', () => {
    giveHost(LOCAL_HOST_ID, []);
    const { unmount } = renderSidebar();
    expect(line()).toBeNull();
    unmount();

    // An older server: plans in its state count only with the feature.
    giveHost(LOCAL_HOST_ID, [plan(1)], { feature: false });
    const second = renderSidebar();
    expect(line()).toBeNull();
    second.unmount();

    giveHost(LOCAL_HOST_ID, [plan(1)]);
    renderSidebar({});
    expect(line()).toBeNull();
  });

  it('counts the plans of every computer, names the next due time over all of them; a click opens the dialog', async () => {
    giveHost(LOCAL_HOST_ID, [plan(1, { nextDueAt: iso(at(14, 15)) })]);
    giveHost(SAMPLE_REMOTE_HOST_ID, [
      plan(2, { nextDueAt: iso(at(14, 11, 30)) }),
      plan(3, { paused: true, pausedBy: 'user', nextDueAt: null }),
    ]);
    renderSidebar();
    const button = line();
    expect(button?.textContent).toContain('Scheduled (3)');
    expect(slotText('schedules-next')).toBe(`next ${formatTime(at(14, 11, 30), 'en')}`);
    expect(button?.hasAttribute('data-problems')).toBe(false);
    expect(slotText('schedules-problems')).toBeNull();
    await userEvent.setup().click(button ?? document.body);
    expect(requests).toEqual([{ kind: 'schedules' }]);
  });

  it('a computer whose window connection is not open does not count', () => {
    giveHost(LOCAL_HOST_ID, [plan(1)]);
    giveHost(SAMPLE_REMOTE_HOST_ID, [plan(2), plan(3)]);
    act(() => {
      updateHost(clientStore, SAMPLE_REMOTE_HOST_ID, () => ({
        phase: 'reconnecting',
        status: 'reconnecting',
      }));
    });
    renderSidebar();
    expect(line()?.textContent).toContain('Scheduled (1)');
  });

  it('a next due time on another day names the weekday; all paused: no next due time', () => {
    giveHost(LOCAL_HOST_ID, [plan(1, { nextDueAt: iso(at(15, 9)) })]);
    const { unmount } = renderSidebar();
    expect(slotText('schedules-next')).toBe(`next Tue ${formatTime(at(15, 9), 'en')}`);
    unmount();
    giveHost(LOCAL_HOST_ID, [plan(1, { paused: true, nextDueAt: null })]);
    renderSidebar();
    expect(line()?.textContent).toContain('Scheduled (1)');
    expect(slotText('schedules-next')).toBeNull();
  });

  it('problems since the last look in the warning color: one kind by name, else "problems"', () => {
    const missed = sampleScheduleRun({ outcome: 'missed', entryId: null });
    const skipped = sampleScheduleRun({ outcome: 'skipped', entryId: null, reason: 'previous_waiting' });
    giveHost(LOCAL_HOST_ID, [plan(1, { problems: 1, lastRun: missed }), plan(2)]);
    const { unmount } = renderSidebar();
    expect(line()?.getAttribute('data-problems')).toBe('true');
    const problems = document.querySelector<HTMLElement>('[data-slot="schedules-problems"]');
    expect(problems?.textContent).toBe('1 missed');
    expect(problems?.className).toContain('text-warning');
    unmount();

    giveHost(LOCAL_HOST_ID, [plan(1, { problems: 1, lastRun: missed })]);
    giveHost(SAMPLE_REMOTE_HOST_ID, [plan(2, { problems: 1, lastRun: skipped })]);
    renderSidebar();
    expect(slotText('schedules-problems')).toBe('2 problems');
  });

  it('German', () => {
    act(() => {
      setLanguage('de');
    });
    const missed = sampleScheduleRun({ outcome: 'missed', entryId: null });
    giveHost(LOCAL_HOST_ID, [
      plan(1, { nextDueAt: iso(at(14, 11, 30)), problems: 1, lastRun: missed }),
      plan(2, { problems: 1, lastRun: sampleScheduleRun({ outcome: 'failed', entryId: null }) }),
    ]);
    renderSidebar();
    expect(line()?.textContent).toContain('Geplant (2)');
    expect(slotText('schedules-next')).toBe('nächster 11:30');
    expect(slotText('schedules-problems')).toBe('2 Probleme');
  });
});

describe('the clock of the rail', () => {
  function renderRail() {
    return render(
      <FeatureSlotsProvider slots={SLOTS}>
        <SidebarFrame narrow />
      </FeatureSlotsProvider>,
    );
  }

  function clock(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[data-action="rail-schedules"]');
  }

  it('only with plans; without problems "Schedules", a click opens the dialog', async () => {
    giveHost(LOCAL_HOST_ID, []);
    const { unmount } = renderRail();
    expect(clock()).toBeNull();
    unmount();

    giveHost(LOCAL_HOST_ID, [plan(1)]);
    renderRail();
    expect(clock()?.getAttribute('aria-label')).toBe('Schedules');
    expect(document.querySelector('[data-slot="rail-schedules-dot"]')).toBeNull();
    await userEvent.setup().click(clock() ?? document.body);
    expect(requests).toEqual([{ kind: 'schedules' }]);
  });

  it('a dot on problems and the count for screen readers (also German)', () => {
    const missed = sampleScheduleRun({ outcome: 'missed', entryId: null });
    giveHost(LOCAL_HOST_ID, [plan(1, { problems: 1, lastRun: missed })]);
    renderRail();
    expect(clock()?.getAttribute('aria-label')).toBe('Schedules, 1 problem');
    expect(clock()?.querySelector('[data-slot="rail-schedules-dot"]')).not.toBeNull();
    act(() => {
      setLanguage('de');
    });
    expect(clock()?.getAttribute('aria-label')).toBe('Zeitpläne, 1 Problem');
    giveHost(LOCAL_HOST_ID, [plan(1, { problems: 2, lastRun: missed })]);
    expect(clock()?.getAttribute('aria-label')).toBe('Zeitpläne, 2 Probleme');
  });
});

describe('the badge of a run', () => {
  const PLAN = plan(1, { name: 'Check dependencies' });
  const TODAY = sampleSummary({
    entryId: sampleId('en', 1),
    title: 'Check dependencies',
    scheduledRun: { scheduleId: PLAN.id, dueAt: iso(at(14, 9)), stopped: null },
  });
  const FRIDAY = sampleSummary({
    entryId: sampleId('en', 2),
    title: 'Earlier run',
    scheduledRun: { scheduleId: PLAN.id, dueAt: iso(at(11, 9)), stopped: null },
  });
  const DELETED = sampleSummary({
    entryId: sampleId('en', 3),
    title: 'Run of a deleted plan',
    scheduledRun: { scheduleId: sampleId('sc', 9), dueAt: iso(at(14, 6)), stopped: null },
  });
  const PLAIN = sampleSummary({ entryId: sampleId('en', 4), title: 'Plain session' });

  function rowOf(summary: SessionSummary): HTMLElement {
    const row = document.querySelector<HTMLElement>(
      `[data-session-row="${makeSessionKey(LOCAL_HOST_ID, summary.entryId)}"]`,
    );
    if (row === null) throw new Error(`row ${summary.title} missing`);
    return row;
  }

  function badgeOf(summary: SessionSummary): string | null {
    return rowOf(summary).querySelector('[data-slot="row-scheduled"]')?.textContent ?? null;
  }

  async function detailOf(summary: SessionSummary): Promise<string> {
    const user = userEvent.setup();
    await user.hover(rowOf(summary));
    const detail = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('[data-slot="row-scheduled-detail"]');
      if (element === null) throw new Error('detail missing');
      return element;
    });
    const text = detail.textContent;
    await user.unhover(rowOf(summary));
    await waitFor(() => {
      expect(document.querySelector('[data-slot="row-scheduled-detail"]')).toBeNull();
    });
    return text;
  }

  it('today the time, another day with the weekday; a plain session has none', () => {
    giveHost(LOCAL_HOST_ID, [PLAN], { summaries: [TODAY, FRIDAY, DELETED, PLAIN] });
    renderSidebar();
    expect(badgeOf(TODAY)).toBe(`Scheduled · ${formatTime(at(14, 9), 'en')}`);
    expect(badgeOf(FRIDAY)).toBe(`Scheduled · Fri ${formatTime(at(11, 9), 'en')}`);
    expect(badgeOf(DELETED)).toBe(`Scheduled · ${formatTime(at(14, 6), 'en')}`);
    expect(badgeOf(PLAIN)).toBeNull();
    // Part of the row's name for screen readers.
    expect(within(rowOf(TODAY)).getByText(/^Scheduled ·/)).toBeTruthy();
  });

  it('the tooltip names the plan and the full due time; a deleted plan only the due time', async () => {
    giveHost(LOCAL_HOST_ID, [PLAN], { summaries: [TODAY, DELETED] });
    renderSidebar();
    expect(await detailOf(TODAY)).toBe(
      `Schedule “Check dependencies”, due Mon 12/14 ${formatTime(at(14, 9), 'en')}`,
    );
    expect(await detailOf(DELETED)).toBe(`Scheduled run, due Mon 12/14 ${formatTime(at(14, 6), 'en')}`);
  });

  it('German', async () => {
    act(() => {
      setLanguage('de');
    });
    giveHost(LOCAL_HOST_ID, [PLAN], { summaries: [TODAY, FRIDAY] });
    renderSidebar();
    expect(badgeOf(TODAY)).toBe('Geplant · 09:00');
    expect(badgeOf(FRIDAY)).toBe('Geplant · Fr 09:00');
    expect(await detailOf(TODAY)).toBe('Zeitplan „Check dependencies“, Termin Mo 14.12. 09:00');
  });
});

describe('WP-161: done one-off plans', () => {
  const ONCE = { date: '2026-12-13', time: '09:00' };

  it('are not counted; only done ones left: the line stays while one of them has a problem', () => {
    const done = plan(2, { once: ONCE, completedAt: iso(at(13, 9)), nextDueAt: null });
    giveHost(LOCAL_HOST_ID, [plan(1), done]);
    const { unmount } = renderSidebar();
    expect(line()?.textContent).toContain('Scheduled (1)');
    unmount();

    giveHost(LOCAL_HOST_ID, [done]);
    const second = renderSidebar();
    expect(line()).toBeNull();
    second.unmount();

    const missed = sampleScheduleRun({ outcome: 'missed', entryId: null });
    giveHost(LOCAL_HOST_ID, [{ ...done, problems: 1, lastRun: missed }]);
    renderSidebar();
    expect(line()?.textContent).toBe('Schedules·1 missed');
    expect(slotText('schedules-next')).toBeNull();
  });
});

describe('WP-161: the badge of messages scheduled for later', () => {
  const LATER = sampleSummary({
    entryId: sampleId('en', 5),
    title: 'With a message for later',
    laterPromptAt: iso(at(15, 9)),
  });
  const HELD = sampleSummary({
    entryId: sampleId('en', 6),
    title: 'With a held message',
    laterPromptAt: iso(at(14, 18)),
    laterPromptsHeld: 2,
  });
  const PLAIN = sampleSummary({ entryId: sampleId('en', 7), title: 'Plain session' });

  function rowOf(summary: SessionSummary): HTMLElement {
    const row = document.querySelector<HTMLElement>(
      `[data-session-row="${makeSessionKey(LOCAL_HOST_ID, summary.entryId)}"]`,
    );
    if (row === null) throw new Error(`row ${summary.title} missing`);
    return row;
  }

  function badgeOf(summary: SessionSummary): HTMLElement | null {
    return rowOf(summary).querySelector<HTMLElement>('[data-slot="row-later-prompt"]');
  }

  async function detailsOf(summary: SessionSummary): Promise<{ text: string; held: boolean }[]> {
    const user = userEvent.setup();
    await user.hover(rowOf(summary));
    const details = await waitFor(() => {
      const found = [...document.querySelectorAll<HTMLElement>('[data-slot="row-later-prompt-detail"]')];
      if (found.length === 0) throw new Error('detail missing');
      return found.map((element) => ({
        text: element.textContent,
        held: element.className.includes('text-warning'),
      }));
    });
    await user.unhover(rowOf(summary));
    await waitFor(() => {
      expect(document.querySelector('[data-slot="row-later-prompt-detail"]')).toBeNull();
    });
    return details;
  }

  it('"Message · Tue 09:00"; held ones as a problem; a plain session has none', () => {
    giveHost(LOCAL_HOST_ID, [], { summaries: [LATER, HELD, PLAIN] });
    renderSidebar();
    expect(badgeOf(LATER)?.textContent).toBe(`Message · Tue ${formatTime(at(15, 9), 'en')}`);
    expect(badgeOf(LATER)?.dataset.held).toBeUndefined();
    expect(badgeOf(HELD)?.textContent).toBe('2 messages held');
    expect(badgeOf(HELD)?.dataset.held).toBe('true');
    expect(badgeOf(HELD)?.className).toContain('text-warning');
    expect(badgeOf(PLAIN)).toBeNull();
  });

  it('the tooltip names the due time and the held ones', async () => {
    giveHost(LOCAL_HOST_ID, [], { summaries: [LATER, HELD] });
    renderSidebar();
    expect(await detailsOf(LATER)).toEqual([
      { text: `Scheduled message, due Tue 12/15 ${formatTime(at(15, 9), 'en')}`, held: false },
    ]);
    expect(await detailsOf(HELD)).toEqual([
      { text: `Scheduled message, due Mon 12/14 ${formatTime(at(14, 18), 'en')}`, held: false },
      { text: '2 scheduled messages are held – open the session to send or discard them.', held: true },
    ]);
  });

  it('German', () => {
    act(() => {
      setLanguage('de');
    });
    giveHost(LOCAL_HOST_ID, [], { summaries: [LATER, { ...HELD, laterPromptsHeld: 1 }] });
    renderSidebar();
    expect(badgeOf(LATER)?.textContent).toBe('Nachricht · Di 09:00');
    expect(badgeOf(HELD)?.textContent).toBe('Nachricht angehalten');
  });
});

describe('a narrow row (WP-167)', () => {
  it('the badge gives way with an ellipsis, so the context value stays inside the row', () => {
    render(
      <>
        <ScheduleBadge text="Scheduled · Fri 09:00" />
        <LaterPromptBadge texts={{ badge: 'Message · Fri 09:00', held: false, details: [] }} />
      </>,
    );
    for (const slot of ['row-scheduled', 'row-later-prompt']) {
      const badge = document.querySelector(`[data-slot="${slot}"]`);
      expect(badge?.classList.contains('shrink-0')).toBe(false);
      expect(badge?.querySelector('.truncate')?.textContent).toContain('09:00');
    }
  });
});
