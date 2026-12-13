import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { unregisterConnection } from '@web/state/connection';
import { resetClientStore } from '@web/state/store';
import { TooltipProvider } from '@web/ui/tooltip';
import { demos, slots } from './playground';

/** WP-160b: the playground of the dialog "Schedules" – every demo renders its state. */

vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  act(() => {
    unregisterConnection();
  });
  resetClientStore();
});

function demo(id: string) {
  const found = demos.find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`demo ${id} missing`);
  return found;
}

function show(id: string) {
  return render(<TooltipProvider>{demo(id).render()}</TooltipProvider>);
}

describe('schedules playground', () => {
  it('lists the demos and gives the shell the real slot', () => {
    expect(demos.map((d) => d.id)).toEqual([
      'list',
      'history',
      'form-weekly',
      'form-interval',
      'form-errors',
      'list-errors',
      'once',
      'form-v2',
      'cleanup',
      'empty',
      'unavailable',
    ]);
    expect(slots.Schedules).toBeDefined();
  });

  it('the list and the history demos', async () => {
    const list = show('list');
    await waitFor(() => {
      expect(document.querySelectorAll('[data-slot="schedule-row"]')).toHaveLength(4);
    });
    expect(document.querySelector('[data-paused="stop"]')).not.toBeNull();
    expect(document.querySelector('[data-slot="schedule-profile-missing"]')).not.toBeNull();
    list.unmount();

    show('history');
    const history = await screen.findByRole('list', { name: 'History of “Check dependencies”' });
    expect(history.querySelectorAll('[data-slot="schedule-run"]')).toHaveLength(8);
  });

  it('the form demos: both rhythm kinds and the errors', async () => {
    const weekly = show('form-weekly');
    const form = await screen.findByRole('form');
    expect(within(form).getByRole('radio', { name: 'Days and times' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    weekly.unmount();

    const interval = show('form-interval');
    const intervalForm = await screen.findByRole('form');
    await waitFor(() => {
      expect(within(intervalForm).getByRole('radio', { name: 'Interval' }).getAttribute('aria-checked')).toBe(
        'true',
      );
    });
    interval.unmount();

    show('form-errors');
    const errors = await screen.findByRole('form');
    expect(
      within(errors)
        .getAllByRole('alert')
        .map((alert) => alert.textContent),
    ).toEqual([
      'Pick at least one day.',
      'Enter valid times at least 60 minutes apart, also across midnight.',
    ]);
    expect(errors.querySelector('[data-slot="schedule-preview-note"]')?.textContent).toBe(
      'The computer works out the next run when saving.',
    );
    const user = userEvent.setup();
    await user.click(within(errors).getByRole('button', { name: 'Thursday' }));
    fireEvent.change(within(errors).getByLabelText('Time 2'), { target: { value: '13:00' } });
    await user.click(within(errors).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(errors.querySelector('[data-slot="schedule-form-error"]')).not.toBeNull();
    });
  });

  it('the demos of stage 2: one-off plans, the form with its limits, the cleanup', async () => {
    const once = show('once');
    await waitFor(() => {
      expect(document.querySelectorAll('[data-slot="schedule-row"]')).toHaveLength(7);
    });
    expect(document.querySelectorAll('[data-done="true"]')).toHaveLength(2);
    expect(document.querySelector('[data-slot="schedule-run-worktrees"]')?.textContent).toContain(
      '4 worktrees of runs',
    );
    once.unmount();

    const formV2 = show('form-v2');
    const form = await screen.findByRole('form');
    expect(within(form).getByRole('radio', { name: 'One-off' }).getAttribute('aria-checked')).toBe('true');
    expect(form.querySelector('[data-pick="inOneHour"]')).not.toBeNull();
    expect(form.querySelector('[data-slot="schedule-limits"]')).not.toBeNull();
    formV2.unmount();

    show('cleanup');
    await waitFor(() => {
      expect(document.querySelectorAll('[data-slot="run-cleanup-facts"]')).toHaveLength(4);
    });
    expect(document.querySelectorAll('[data-slot="run-cleanup-row"][data-selected="true"]')).toHaveLength(1);
  });

  it('the empty and the unavailable demos', async () => {
    const empty = show('empty');
    expect(await screen.findByRole('button', { name: 'New schedule' })).toBeTruthy();
    empty.unmount();
    show('unavailable');
    expect(
      await screen.findByText('No computer here can run schedules – Parallax there is too old.'),
    ).toBeTruthy();
  });
});
