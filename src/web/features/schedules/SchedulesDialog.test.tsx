import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { LOCAL_HOST_ID, makeSessionKey, type HostId } from '@shared/common';
import { makeError } from '@shared/errors';
import { NO_HOST_FEATURES } from '@shared/model';
import {
  sampleHostState,
  sampleRemoteAccessState,
  sampleRemotePeer,
  sampleSchedule,
  sampleStatusFacts,
} from '@shared/samples';
import { DEMO_HOSTS, startHostsDemo, type RunningHostsDemo } from '@web/shell/hosts/hosts-demo';
import type { NewSessionDemo } from '@web/shell/new-session/demo-host';
import type { SchedulesSlotProps } from '@web/shell/slots';
import type { FakeHost } from '@web/state/fake-host';
import { getSelectedSession, setSelectedSession } from '@web/state/selection';
import { resetClientStore } from '@web/state/store';
import { TooltipProvider } from '@web/ui/tooltip';
import {
  DEMO_ENTRIES,
  DEMO_PLANS,
  demoHostState,
  demoPlans,
  startScheduleDemo,
  type ScheduleDemoOptions,
} from './lib/demo-host';
import SchedulesDialog from './SchedulesDialog';

/**
 * WP-160b: the dialog "Schedules" – the list per computer (rhythm in words, next due time, deferred,
 * paused by the emergency stop, missing profile), the last run with the live status of its session,
 * the history with every outcome (and "seen"), the switch, "Run now", Delete with a question, "Pause
 * all"/"Resume all", the request's plan, read-only on another computer below "Manage", computers
 * without `features.schedules`.
 */

vi.setConfig({ testTimeout: 60_000 });

type Request = SchedulesSlotProps['request'];

let demo: NewSessionDemo | null = null;
let hostsDemo: RunningHostsDemo | null = null;

afterEach(() => {
  demo?.stop();
  demo = null;
  hostsDemo?.stop();
  hostsDemo = null;
  resetClientStore();
  act(() => {
    setSelectedSession(null, { updateHash: false });
  });
});

function renderDialog(request: Request = { kind: 'schedules' }) {
  const onClose = vi.fn();
  const element = (next: Request, seq: number) => (
    <TooltipProvider>
      <SchedulesDialog request={next} seq={seq} onClose={onClose} />
    </TooltipProvider>
  );
  const view = render(element(request, 1));
  return {
    onClose,
    rerender: (next: Request, seq: number) => {
      view.rerender(element(next, seq));
    },
  };
}

async function start(options: ScheduleDemoOptions = {}): Promise<NewSessionDemo> {
  const running = startScheduleDemo(options);
  demo = running;
  await waitFor(() => {
    expect(running.connection.status()).toBe('open');
  });
  return running;
}

function rows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[data-slot="schedule-row"]')];
}

async function row(scheduleId: string, hostId: HostId = LOCAL_HOST_ID): Promise<HTMLElement> {
  return waitFor(() => {
    const found = document.querySelector<HTMLElement>(
      `[data-slot="schedule-host"][data-host-id="${hostId}"] [data-schedule-id="${scheduleId}"]`,
    );
    if (found === null) throw new Error(`row ${scheduleId} missing`);
    return found;
  });
}

function calls(host: FakeHost, name: string) {
  return host.scheduleCalls.filter((cmd) => cmd.name === name);
}

describe('SchedulesDialog – list (WP-160 §4.9)', () => {
  it('lists the plans with rhythm, next run, deferred, paused by the emergency stop and a missing profile', async () => {
    await start();
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: 'Schedules' });
    await waitFor(() => {
      expect(rows()).toHaveLength(4);
    });
    const deps = await row(DEMO_PLANS.deps);
    expect(within(deps).getByText('Check dependencies')).toBeTruthy();
    expect(within(deps).getByText('Weekdays at 09:00')).toBeTruthy();
    expect(deps.querySelector('[data-slot="schedule-next"]')?.textContent).toMatch(/^Next: /);
    expect(deps.textContent).toContain('D:\\work\\sample');

    const tests = await row(DEMO_PLANS.tests);
    expect(within(tests).getByText('Every 2 hours, 08:00–18:00, weekdays')).toBeTruthy();
    expect(tests.querySelector('[data-slot="schedule-next"]')?.textContent).toMatch(/^Deferred until /);
    expect(within(tests).getByText('New worktree per run')).toBeTruthy();

    const stopped = await row(DEMO_PLANS.stopped);
    expect(stopped.dataset.paused).toBe('stop');
    expect(stopped.querySelector('[data-slot="schedule-next"]')?.textContent).toBe(
      'Paused by emergency stop',
    );
    expect(
      within(stopped).getByRole('switch', { name: '“Nightly cleanup” active' }).getAttribute('aria-checked'),
    ).toBe('false');
    expect(within(stopped).getByText('Not run yet')).toBeTruthy();

    const orphan = await row(DEMO_PLANS.orphan);
    expect(orphan.querySelector('[data-slot="schedule-profile-missing"]')?.textContent).toContain(
      'Its profile no longer exists',
    );
    expect(deps.querySelector('[data-slot="schedule-profile-missing"]')).toBeNull();
    // One computer: no heading per computer; its zone is the window's or named.
    expect(within(dialog).queryByRole('heading', { name: 'This computer' })).toBeNull();
  });

  it('the last run links its session with its live status; the link selects it and closes the dialog', async () => {
    const running = await start();
    const { onClose } = renderDialog();
    const deps = await row(DEMO_PLANS.deps);
    const last = deps.querySelector<HTMLElement>('[data-slot="schedule-last-run"]');
    if (last === null) throw new Error('last run missing');
    await waitFor(() => {
      expect(last.querySelector('[data-slot="status-icon"]')?.getAttribute('data-status')).toBe(
        'needs-permission',
      );
    });
    expect(last.textContent).toContain('Started by hand');
    act(() => {
      running.host.patchSummary(DEMO_ENTRIES.waiting, {}, sampleStatusFacts({ runState: 'idle' }));
    });
    await waitFor(() => {
      expect(last.querySelector('[data-slot="status-icon"]')?.getAttribute('data-status')).toBe('idle');
    });
    const user = userEvent.setup();
    await user.click(within(last).getByRole('button', { name: 'Check dependencies (by hand)' }));
    expect(getSelectedSession()).toBe(makeSessionKey(LOCAL_HOST_ID, DEMO_ENTRIES.waiting));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('opening a run’s session moves the focus into its message field, not back to the opener', async () => {
    await start();
    const sessionKey = makeSessionKey(LOCAL_HOST_ID, DEMO_ENTRIES.waiting);
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <TooltipProvider>
          <button
            type="button"
            onClick={() => {
              setOpen(true);
            }}
          >
            {'opener'}
          </button>
          <div data-session-key={sessionKey}>
            <div data-slot="composer">
              <textarea aria-label="message" />
            </div>
          </div>
          {open ? (
            <SchedulesDialog
              request={{ kind: 'schedules' }}
              seq={1}
              onClose={() => {
                setOpen(false);
              }}
            />
          ) : null}
        </TooltipProvider>
      );
    }
    render(<Harness />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'opener' }));
    const deps = await row(DEMO_PLANS.deps);
    await user.click(await within(deps).findByRole('button', { name: 'Check dependencies (by hand)' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'message' }));
    });
  });

  it('the history shows every outcome newest first and marks the problems as seen', async () => {
    const running = await start();
    renderDialog();
    const deps = await row(DEMO_PLANS.deps);
    await waitFor(() => {
      expect(deps.querySelector('[data-slot="schedule-problems"]')?.textContent).toBe('4 problems');
    });
    const user = userEvent.setup();
    await user.click(within(deps).getByRole('button', { name: 'History' }));
    const history = await within(deps).findByRole('list', { name: 'History of “Check dependencies”' });
    const outcomes = [...history.querySelectorAll<HTMLElement>('[data-slot="schedule-run"]')].map(
      (entry) => entry.dataset.outcome,
    );
    expect(outcomes).toEqual([
      'manual',
      'queued',
      'deferred',
      'skipped',
      'skipped',
      'skipped',
      'missed',
      'started',
    ]);
    const text = history.textContent;
    expect(text).toContain('Started by hand');
    expect(text).toContain('Starting');
    expect(text).toContain('Deferred – limit reached until');
    expect(text).toContain('Skipped – limit reached until');
    expect(text).toContain('Skipped – previous run working since');
    expect(text).toContain('Skipped – previous run waiting for you since');
    expect(text).toContain('3 runs missed');
    expect(text).toContain('computer off, asleep or Parallax not running');
    expect(text).toContain('Started');
    expect(calls(running.host, 'schedule.get')).toEqual([
      { name: 'schedule.get', scheduleId: DEMO_PLANS.deps },
    ]);
    await waitFor(() => {
      expect(calls(running.host, 'schedule.markSeen')).toEqual([
        { name: 'schedule.markSeen', scheduleId: DEMO_PLANS.deps },
      ]);
    });
    await waitFor(() => {
      expect(deps.querySelector('[data-slot="schedule-problems"]')).toBeNull();
    });
  });

  it('a failed start shows its error text in the history', async () => {
    await start();
    renderDialog();
    const orphan = await row(DEMO_PLANS.orphan);
    expect(orphan.querySelector('[data-slot="schedule-last-run"]')?.textContent).toContain(
      'Could not start: ',
    );
    const user = userEvent.setup();
    await user.click(within(orphan).getByRole('button', { name: 'History' }));
    const history = await within(orphan).findByRole('list', { name: 'History of “Weekly report”' });
    expect(history.querySelector('[data-outcome="failed"]')?.className).toBeDefined();
    expect(history.textContent).toContain('Could not start:');
  });

  it('the switch pauses and resumes, "Run now" starts a run, the request’s plan opens with its history', async () => {
    const running = await start();
    const { rerender } = renderDialog();
    const deps = await row(DEMO_PLANS.deps);
    const user = userEvent.setup();
    await user.click(within(deps).getByRole('switch', { name: '“Check dependencies” active' }));
    await waitFor(() => {
      expect(calls(running.host, 'schedule.setPaused')).toEqual([
        { name: 'schedule.setPaused', scheduleId: DEMO_PLANS.deps, paused: true },
      ]);
    });
    await waitFor(() => {
      expect(deps.querySelector('[data-slot="schedule-next"]')?.textContent).toBe('Paused');
    });
    await user.click(within(deps).getByRole('switch', { name: '“Check dependencies” active' }));
    await waitFor(() => {
      expect(calls(running.host, 'schedule.setPaused')).toHaveLength(2);
    });
    expect(calls(running.host, 'schedule.setPaused')[1]).toMatchObject({ paused: false });

    await user.click(within(await row(DEMO_PLANS.stopped)).getByRole('button', { name: 'Run now' }));
    await waitFor(() => {
      expect(calls(running.host, 'schedule.runNow')).toEqual([
        { name: 'schedule.runNow', scheduleId: DEMO_PLANS.stopped },
      ]);
    });
    await waitFor(async () => {
      expect(
        (await row(DEMO_PLANS.stopped)).querySelector('[data-slot="schedule-last-run"]')?.textContent,
      ).toContain('Started by hand');
    });

    // A further request while open: that plan, its history open.
    rerender({ kind: 'schedules', hostId: LOCAL_HOST_ID, scheduleId: DEMO_PLANS.orphan }, 2);
    expect(
      await within(await row(DEMO_PLANS.orphan)).findByRole('list', { name: 'History of “Weekly report”' }),
    ).toBeTruthy();
  });

  it('Delete asks first: Keep keeps, Delete deletes; a refusal shows in the row', async () => {
    const running = await start({
      onCommand: (cmd) =>
        cmd.name === 'schedule.runNow'
          ? { ok: false, error: makeError('CWD_NOT_FOUND', { cwd: 'D:\\gone' }) }
          : undefined,
    });
    renderDialog();
    const user = userEvent.setup();
    const tests = await row(DEMO_PLANS.tests);
    await user.click(within(tests).getByRole('button', { name: 'Delete' }));
    const confirm = tests.querySelector<HTMLElement>('[data-slot="schedule-delete-confirm"]');
    if (confirm === null) throw new Error('question missing');
    expect(confirm.textContent).toContain('Delete “Run the tests”? Its history goes too, its sessions stay.');
    await user.click(within(confirm).getByRole('button', { name: 'Keep' }));
    expect(tests.querySelector('[data-slot="schedule-delete-confirm"]')).toBeNull();
    expect(calls(running.host, 'schedule.delete')).toEqual([]);

    await user.click(within(tests).getByRole('button', { name: 'Run now' }));
    expect((await within(tests).findByRole('alert')).textContent).toMatch(/folder/i);

    await user.click(within(tests).getByRole('button', { name: 'Delete' }));
    const again = tests.querySelector<HTMLElement>('[data-slot="schedule-delete-confirm"]');
    if (again === null) throw new Error('question missing');
    await user.click(within(again).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(rows()).toHaveLength(3);
    });
    expect(calls(running.host, 'schedule.delete')).toEqual([
      { name: 'schedule.delete', scheduleId: DEMO_PLANS.tests },
    ]);
  });

  it('"Pause all" pauses every plan, then "Resume all" resumes them', async () => {
    const running = await start();
    renderDialog();
    const user = userEvent.setup();
    await row(DEMO_PLANS.deps);
    await user.click(await screen.findByRole('button', { name: 'Pause all' }));
    await waitFor(() => {
      expect(calls(running.host, 'schedule.setAllPaused')).toEqual([
        { name: 'schedule.setAllPaused', paused: true },
      ]);
    });
    await user.click(await screen.findByRole('button', { name: 'Resume all' }));
    await waitFor(() => {
      expect(calls(running.host, 'schedule.setAllPaused')).toHaveLength(2);
    });
    expect(calls(running.host, 'schedule.setAllPaused')[1]).toEqual({
      name: 'schedule.setAllPaused',
      paused: false,
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Pause all' })).toBeTruthy();
    });
  });

  it('names the computer’s zone when it differs from the window’s', async () => {
    const windowZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const other = windowZone === 'Pacific/Auckland' ? 'Asia/Tokyo' : 'Pacific/Auckland';
    await start({ hostState: demoHostState({ timeZone: other }) });
    renderDialog();
    await row(DEMO_PLANS.deps);
    expect(document.querySelector('[data-slot="schedule-zone"]')?.textContent).toBe(`Times in ${other}`);
  });

  it('a computer without `features.schedules` shows no plans', async () => {
    await start({
      hostState: sampleHostState({ features: { ...NO_HOST_FEATURES, schedules: false } }),
      plans: [{ schedule: sampleSchedule() }],
    });
    renderDialog();
    expect(
      await screen.findByText('No computer here can run schedules – Parallax there is too old.'),
    ).toBeTruthy();
    expect(rows()).toEqual([]);
    expect(screen.queryByRole('button', { name: 'New schedule' })).toBeNull();
  });

  it('empty: says what a schedule does and offers "New schedule"', async () => {
    await start({ plans: [] });
    renderDialog();
    expect(
      await screen.findByText('No schedules yet. A schedule starts a session in a folder at fixed times.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New schedule' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pause all' })).toBeNull();
  });
});

describe('SchedulesDialog – other computers (WP-160 §4.11)', () => {
  async function startHosts(manage: boolean): Promise<RunningHostsDemo> {
    const running = startHostsDemo({ select: null });
    hostsDemo = running;
    const now = Date.now();
    running.scenario.host.setHostState({
      ...running.scenario.host.hostState,
      features: { ...running.scenario.host.hostState.features, schedules: true },
      timeZone: 'Europe/Berlin',
    });
    const b = running.computers.get(DEMO_HOSTS.b);
    b.setHostState({
      ...b.hostState,
      features: { ...b.hostState.features, schedules: true },
      timeZone: 'Europe/Berlin',
      remoteAccess: manage ? sampleRemoteAccessState({ peer: sampleRemotePeer({ level: 'manage' }) }) : null,
    });
    b.setSchedules(demoPlans(now).slice(0, 1));
    // Computer C runs an older Parallax: no plans.
    await waitFor(() => {
      expect(running.scenario.connection.status()).toBe('open');
    });
    return running;
  }

  it('lists per computer with headings; below "Manage" only "Run now" and the history', async () => {
    const running = await startHosts(false);
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: 'Schedules' });
    const remote = await row(DEMO_PLANS.deps, DEMO_HOSTS.b);
    expect(within(dialog).getByRole('heading', { name: 'This computer' })).toBeTruthy();
    expect(within(dialog).getByRole('heading', { name: 'Computer B' })).toBeTruthy();
    expect(within(dialog).queryByRole('heading', { name: 'Computer C' })).toBeNull();
    expect(within(remote).queryByRole('switch')).toBeNull();
    expect(within(remote).queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(within(remote).queryByRole('button', { name: 'Delete' })).toBeNull();
    const host = remote.closest<HTMLElement>('[data-slot="schedule-host"]');
    expect(host?.querySelector('[data-slot="schedule-read-only"]')).not.toBeNull();
    expect(within(host ?? dialog).queryByRole('button', { name: 'Pause all' })).toBeNull();
    const user = userEvent.setup();
    await user.click(within(remote).getByRole('button', { name: 'Run now' }));
    const b = running.computers.get(DEMO_HOSTS.b);
    await waitFor(() => {
      expect(calls(b, 'schedule.runNow')).toEqual([{ name: 'schedule.runNow', scheduleId: DEMO_PLANS.deps }]);
    });
    expect(calls(running.scenario.host, 'schedule.runNow')).toEqual([]);
  });

  it('at the level "Manage" the other computer’s plans can be changed', async () => {
    await startHosts(true);
    renderDialog();
    const remote = await row(DEMO_PLANS.deps, DEMO_HOSTS.b);
    await waitFor(() => {
      expect(within(remote).queryByRole('switch')).not.toBeNull();
    });
    expect(within(remote).getByRole('button', { name: 'Edit' })).toBeTruthy();
    expect(within(remote).getByRole('button', { name: 'Delete' })).toBeTruthy();
  });
});
