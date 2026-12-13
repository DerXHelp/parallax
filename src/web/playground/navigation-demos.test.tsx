import { render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { scheduleSummaryOf } from '@shared/schedules';
import { FeatureSlotsProvider, type FeatureSlots } from '@web/shell/slots';
import { unregisterConnection } from '@web/state/connection';
import { resetClientStore } from '@web/state/store';
import { TooltipProvider } from '@web/ui/tooltip';
import { navigationDemos } from './navigation-demos';
import { navigationSchedules } from './navigation-scenario';

/** WP-161: the navigation demos of plans and messages scheduled for later render what they promise. */

vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  unregisterConnection();
  resetClientStore();
});

function StubSchedules() {
  return null;
}
/** The line and the rail need a filled slot "Schedules" (the playground has the real one). */
const SLOTS: Partial<FeatureSlots> = { Schedules: StubSchedules };

function renderDemo(id: string) {
  const found = navigationDemos.find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`demo ${id} missing`);
  return render(
    <FeatureSlotsProvider slots={SLOTS}>
      <TooltipProvider>{found.render()}</TooltipProvider>
    </FeatureSlotsProvider>,
  );
}

describe('WP-161 navigation demos', () => {
  it('the plans of the demos: the done one-off plan counts no more, every problem is unseen', () => {
    const now = Date.parse('2026-12-14T10:00:00.000Z');
    const summaries = navigationSchedules(now, 'mixed').map(({ schedule, runs }) =>
      scheduleSummaryOf(schedule, runs),
    );
    expect(summaries).toHaveLength(5);
    expect(summaries.filter((plan) => plan.completedAt !== null)).toHaveLength(1);
    expect(summaries.map((plan) => plan.lastRun?.outcome ?? null)).toEqual([
      null,
      null,
      'missed',
      'skipped',
      'failed',
    ]);
    expect(summaries.reduce((sum, plan) => sum + plan.problems, 0)).toBe(3);
    expect(navigationSchedules(now, 'none')).toHaveLength(2);
  });

  it('the line "Scheduled" with mixed problems', async () => {
    renderDemo('nav-schedules-mixed');
    await waitFor(() => {
      expect(document.querySelector('[data-slot="schedules-problems"]')?.textContent).toBe('3 problems');
    });
    expect(document.querySelector('[data-slot="schedules-line"]')?.textContent).toContain('Scheduled (4)');
  });

  it('the rail: a clock with a dot on problems, without one otherwise', async () => {
    const { unmount } = renderDemo('nav-schedules-rail');
    await waitFor(() => {
      expect(document.querySelector('[data-slot="rail-schedules-dot"]')).not.toBeNull();
    });
    unmount();
    unregisterConnection();
    resetClientStore();
    renderDemo('nav-schedules-rail-quiet');
    await waitFor(() => {
      expect(document.querySelector('[data-action="rail-schedules"]')).not.toBeNull();
    });
    expect(document.querySelector('[data-slot="rail-schedules-dot"]')).toBeNull();
  });

  it('messages scheduled for later: a waiting one and a held one in the rows', async () => {
    renderDemo('nav-later-prompts');
    await waitFor(() => {
      expect(document.querySelectorAll('[data-slot="row-later-prompt"]')).toHaveLength(2);
    });
    const badges = [...document.querySelectorAll<HTMLElement>('[data-slot="row-later-prompt"]')];
    expect(badges.map((badge) => badge.dataset.held ?? null).sort()).toEqual(['true', null].sort());
    expect(document.querySelector('[data-slot="row-scheduled"]')).not.toBeNull();
  });
});
