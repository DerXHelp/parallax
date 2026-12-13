import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
import { refreshClock } from '@web/state/clock';
import type { FakeAck, FakeHost } from '@web/state/fake-host';
import { getSelectedSession, setSelectedSession } from '@web/state/selection';
import { resetClientStore } from '@web/state/store';
import { TooltipProvider } from '@web/ui/tooltip';
import {
  DEMO_ENTRIES,
  DEMO_PLANS,
  DEMO_RUNS,
  DEMO_V2_PLANS,
  demoHostState,
  demoPlans,
  demoV2Options,
  demoWorktreeCommands,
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
  vi.useRealTimers();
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

describe('SchedulesDialog – stage 2 (WP-161 §A, §D, §G)', () => {
  /** Mon 2026-12-14 09:00 in Berlin (the demo computer's zone). */
  const NOW = Date.UTC(2026, 11, 14, 8, 0);

  async function startV2(options: ScheduleDemoOptions = {}): Promise<NewSessionDemo> {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    refreshClock();
    return start({ ...demoV2Options(NOW), ...options });
  }

  async function openCleanup(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
    const deps = await row(DEMO_PLANS.deps);
    await user.click(within(deps).getByRole('button', { name: 'Clean up…' }));
    const view = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-slot="run-cleanup"]');
      if (found === null) throw new Error('cleanup missing');
      return found;
    });
    // Every run checked (one after the other).
    await waitFor(() => {
      expect(view.querySelector('[data-slot="run-cleanup-checking"]')).toBeNull();
    });
    return view;
  }

  function cleanupRow(view: HTMLElement, entryId: string): HTMLElement {
    const found = view.querySelector<HTMLElement>(
      `[data-slot="run-cleanup-row"][data-entry-id="${entryId}"]`,
    );
    if (found === null) throw new Error(`run ${entryId} missing`);
    return found;
  }

  const textsOf = (root: HTMLElement, slot: string) =>
    [...root.querySelectorAll<HTMLElement>(`[data-slot="${slot}"]`)].map((element) => element.textContent);

  function cleanupSteps(host: FakeHost) {
    return host.commands.filter(
      (cmd) =>
        cmd.name === 'session.close' || cmd.name === 'worktree.remove' || cmd.name === 'session.setArchived',
    );
  }

  it('one-off plans: their time, the result once done, "Schedule again" instead of Edit and no switch', async () => {
    await startV2();
    renderDialog();
    const upcoming = await row(DEMO_V2_PLANS.upcoming);
    expect(upcoming.querySelector('[data-slot="schedule-rhythm-text"]')?.textContent).toBe(
      'One-off · Tue, 12/15 09:00',
    );
    expect(upcoming.querySelector('[data-slot="schedule-next"]')?.textContent).toBe('Next: tomorrow 09:00');
    expect(within(upcoming).getByRole('switch', { name: '“Dependency update” active' })).toBeTruthy();

    const done = await row(DEMO_V2_PLANS.done);
    expect(done.dataset.done).toBe('true');
    expect(done.querySelector('[data-slot="schedule-rhythm-text"]')?.textContent).toBe(
      'One-off · Sun, 12/13 09:00',
    );
    expect(done.querySelector('[data-slot="schedule-done"]')?.textContent).toBe(
      'Done · ran on Sun, 12/13 10:42',
    );
    expect(within(done).queryByRole('switch')).toBeNull();
    expect(within(done).queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(within(done).getByRole('button', { name: 'Schedule again' })).toBeTruthy();
    expect(within(done).getByRole('button', { name: 'Delete' })).toBeTruthy();

    const missed = await row(DEMO_V2_PLANS.missed);
    const missedLine = missed.querySelector('[data-slot="schedule-done"]');
    expect(missedLine?.textContent).toBe('Missed on Fri, 12/11 06:30');
    expect(missedLine?.className).toContain('text-warning');
  });

  it('the history names the threshold with its use, the paid extra usage and a run stopped after its time', async () => {
    await startV2();
    renderDialog();
    const done = await row(DEMO_V2_PLANS.done);
    const user = userEvent.setup();
    await user.click(within(done).getByRole('button', { name: 'History' }));
    const history = await within(done).findByRole('list', { name: 'History of “Release notes”' });
    const text = history.textContent;
    expect(text).toContain('Deferred until yesterday 09:40 – 5-hour window at 86 %');
    expect(text).toContain('Deferred – limit reached until yesterday 10:40, extra usage would cost money');
    expect(text).toContain('Started · stopped after 1 h');
  });

  it('"Schedule again" opens the form an hour ahead with everything else kept and saves the same plan', async () => {
    const running = await startV2();
    renderDialog();
    const user = userEvent.setup();
    await user.click(within(await row(DEMO_V2_PLANS.done)).getByRole('button', { name: 'Schedule again' }));
    const root = await screen.findByRole('form');
    expect(within(root).getByRole('radio', { name: 'One-off' }).getAttribute('aria-checked')).toBe('true');
    expect(within(root).getByLabelText<HTMLInputElement>('Date').value).toBe('2026-12-14');
    expect(within(root).getByLabelText<HTMLInputElement>('Time').value).toBe('10:00');
    expect(within(root).getByRole<HTMLTextAreaElement>('textbox', { name: 'Prompt' }).value).toBe(
      'Write the release notes for the changes since the last tag.',
    );
    await user.click(within(root).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(calls(running.host, 'schedule.save')).toHaveLength(1);
    });
    expect(calls(running.host, 'schedule.save')[0]).toMatchObject({
      schedule: {
        id: DEMO_V2_PLANS.done,
        name: 'Release notes',
        once: { date: '2026-12-14', time: '10:00' },
        maxRuntimeMinutes: 60,
        startBelowPercent: 80,
      },
    });
    await waitFor(async () => {
      expect((await row(DEMO_V2_PLANS.done)).querySelector('[data-slot="schedule-next"]')?.textContent).toBe(
        'Next: 10:00',
      );
    });
    expect((await row(DEMO_V2_PLANS.done)).dataset.done).toBeUndefined();
  });

  it('cleanup: the runs with what the check found; preselected only merged, clean, finished runs', async () => {
    await startV2();
    renderDialog();
    const deps = await row(DEMO_PLANS.deps);
    expect(deps.querySelector('[data-slot="schedule-run-worktrees"]')?.textContent).toContain(
      '4 worktrees of runs',
    );
    expect((await row(DEMO_V2_PLANS.done)).querySelector('[data-slot="schedule-run-worktrees"]')).toBeNull();
    const user = userEvent.setup();
    const view = await openCleanup(user);
    expect(
      within(view).getByRole('heading', { name: 'Worktrees of the runs of “Check dependencies”' }),
    ).toBeTruthy();
    const order = [...view.querySelectorAll<HTMLElement>('[data-slot="run-cleanup-row"]')].map(
      (element) => element.dataset.entryId,
    );
    expect(order).toEqual([DEMO_RUNS.active, DEMO_RUNS.unpushed, DEMO_RUNS.dirty, DEMO_RUNS.merged]);
    expect(textsOf(view, 'run-cleanup-facts')).toEqual([
      'merged, clean',
      'not merged, 3 commits not pushed',
      'not merged, 2 files changed',
      'merged, clean',
    ]);
    expect(cleanupRow(view, DEMO_RUNS.active).dataset.active).toBe('true');
    expect(textsOf(view, 'run-cleanup-active')).toEqual([
      'Running',
      'Not running',
      'Not running',
      'Not running',
    ]);
    expect(cleanupRow(view, DEMO_RUNS.unpushed).textContent).toContain(
      'The branch stays – it is not merged.',
    );
    expect(
      [...view.querySelectorAll<HTMLElement>('[data-selected="true"]')].map(
        (element) => element.dataset.entryId,
      ),
    ).toEqual([DEMO_RUNS.merged]);
    expect(textsOf(view, 'run-cleanup-warning')).toEqual([]);
    const submit = within(view).getByRole('button', { name: 'Clean up selected (1)' });
    expect(submit.className).not.toContain('bg-destructive');
  });

  it('cleanup: while it runs the dialog does not close (no ×, Esc and a click outside do nothing)', async () => {
    const base = demoWorktreeCommands();
    let finish: (() => void) | null = null;
    await startV2({
      onCommand: (cmd, host) =>
        cmd.name === 'worktree.remove'
          ? new Promise<FakeAck>((resolve) => {
              finish = () => {
                resolve(base(cmd, host) ?? { ok: true, result: {} });
              };
            })
          : base(cmd, host),
    });
    const { onClose } = renderDialog();
    const user = userEvent.setup();
    const view = await openCleanup(user);
    const dialog = view.closest<HTMLElement>('[data-slot="schedules-dialog"]');
    if (dialog === null) throw new Error('no dialog');
    expect(within(dialog).queryByRole('button', { name: 'Close' })).not.toBeNull();
    await user.click(within(view).getByRole('button', { name: 'Clean up selected (1)' }));
    await waitFor(() => {
      expect(finish).not.toBeNull();
    });
    expect(within(dialog).queryByRole('button', { name: 'Close' })).toBeNull();
    await user.keyboard('{Escape}');
    // A modal dialog: the page behind takes no pointer – a press outside as Radix sees it.
    fireEvent.pointerDown(document.body);
    expect(onClose).not.toHaveBeenCalled();
    expect(dialog.isConnected).toBe(true);

    act(() => {
      finish?.();
    });
    await waitFor(() => {
      expect(cleanupRow(view, DEMO_RUNS.merged).dataset.result).toBe('done');
    });
    expect(within(dialog).queryByRole('button', { name: 'Close' })).not.toBeNull();
  });

  it('cleanup: a running run and unsaved work only when picked, with a warning; then close, remove, archive', async () => {
    const running = await startV2();
    renderDialog();
    const user = userEvent.setup();
    const view = await openCleanup(user);
    await user.click(within(cleanupRow(view, DEMO_RUNS.active)).getByRole('checkbox'));
    await user.click(within(cleanupRow(view, DEMO_RUNS.dirty)).getByRole('checkbox'));
    expect(textsOf(cleanupRow(view, DEMO_RUNS.active), 'run-cleanup-warning')).toEqual([
      'Still working – cleaning up ends the run.',
    ]);
    expect(textsOf(cleanupRow(view, DEMO_RUNS.dirty), 'run-cleanup-warning')).toEqual([
      'Unsaved work is lost: 2 changed files.',
    ]);
    const submit = within(view).getByRole('button', { name: 'Clean up selected (3)' });
    expect(submit.className).toContain('bg-destructive');
    await user.click(submit);
    await waitFor(() => {
      expect(view.querySelectorAll('[data-result="done"]')).toHaveLength(3);
    });
    expect(textsOf(view, 'run-cleanup-done')).toEqual(['Cleaned up', 'Cleaned up', 'Cleaned up']);
    expect(cleanupSteps(running.host)).toEqual([
      { name: 'session.close', entryId: DEMO_RUNS.active },
      {
        name: 'worktree.remove',
        entryId: DEMO_RUNS.active,
        deleteBranch: true,
        force: false,
        skipTeardown: false,
      },
      { name: 'session.setArchived', entryId: DEMO_RUNS.active, archived: true },
      { name: 'session.close', entryId: DEMO_RUNS.dirty },
      {
        name: 'worktree.remove',
        entryId: DEMO_RUNS.dirty,
        deleteBranch: false,
        force: true,
        skipTeardown: false,
      },
      { name: 'session.setArchived', entryId: DEMO_RUNS.dirty, archived: true },
      { name: 'session.close', entryId: DEMO_RUNS.merged },
      {
        name: 'worktree.remove',
        entryId: DEMO_RUNS.merged,
        deleteBranch: true,
        force: false,
        skipTeardown: false,
      },
      { name: 'session.setArchived', entryId: DEMO_RUNS.merged, archived: true },
    ]);
    expect(running.host.summaries.get(DEMO_RUNS.merged)?.archived).toBe(true);
    expect(running.host.summaries.get(DEMO_RUNS.unpushed)?.archived).toBe(false);
    const back = view.querySelector<HTMLElement>('[data-action="run-cleanup-cancel"]');
    if (back === null) throw new Error('back missing');
    await user.click(back);
    const deps = await row(DEMO_PLANS.deps);
    await waitFor(() => {
      expect(deps.querySelector('[data-slot="schedule-run-worktrees"]')?.textContent).toContain(
        '1 worktree of runs',
      );
    });
  });

  it('cleanup: work that appeared since the check, a failed teardown with "Delete anyway", a failed check', async () => {
    const base = demoWorktreeCommands({
      teardownFails: new Set([DEMO_RUNS.merged]),
      checkFails: new Set([DEMO_RUNS.dirty]),
    });
    const running = await startV2({
      onCommand: (cmd, host) =>
        cmd.name === 'worktree.remove' && cmd.entryId === DEMO_RUNS.unpushed && !cmd.force
          ? { ok: false, error: makeError('WORKTREE_DIRTY', { dirtyFiles: 1, unpushedCommits: 3 }) }
          : base(cmd, host),
    });
    renderDialog();
    const user = userEvent.setup();
    const view = await openCleanup(user);
    expect(
      cleanupRow(view, DEMO_RUNS.dirty).querySelector('[data-slot="run-cleanup-check-failed"]')?.textContent,
    ).toMatch(/^Could not check: /);
    await user.click(within(cleanupRow(view, DEMO_RUNS.dirty)).getByRole('checkbox'));
    expect(textsOf(cleanupRow(view, DEMO_RUNS.dirty), 'run-cleanup-warning')).toEqual([
      'Not checked – the computer refuses if there is open work.',
    ]);
    await user.click(within(cleanupRow(view, DEMO_RUNS.dirty)).getByRole('checkbox'));
    await user.click(within(cleanupRow(view, DEMO_RUNS.unpushed)).getByRole('checkbox'));
    await user.click(within(view).getByRole('button', { name: 'Clean up selected (2)' }));

    // The unpushed run had changed files meanwhile: not removed, unselected, its facts updated.
    const unpushed = cleanupRow(view, DEMO_RUNS.unpushed);
    await waitFor(() => {
      expect(unpushed.querySelector('[data-slot="run-cleanup-error"]')?.textContent).toBe(
        'Not removed – open work: 1 changed file, 3 commits not pushed. Select it again to delete it anyway.',
      );
    });
    expect(unpushed.dataset.selected).toBe('false');
    expect(unpushed.querySelector('[data-slot="run-cleanup-facts"]')?.textContent).toBe(
      'not merged, 1 file changed, 3 commits not pushed',
    );
    // The merged run's teardown failed: "Delete anyway" skips it.
    const merged = cleanupRow(view, DEMO_RUNS.merged);
    await waitFor(() => {
      expect(merged.querySelector('[data-reason="teardown"]')?.textContent).toContain(
        'The teardown failed (exit code 1).',
      );
    });
    const anyway = within(merged).getByRole<HTMLButtonElement>('button', { name: 'Delete anyway' });
    await waitFor(() => {
      expect(anyway.disabled).toBe(false);
    });
    await user.click(anyway);
    await waitFor(() => {
      expect(merged.dataset.result).toBe('done');
    });
    expect(
      cleanupSteps(running.host)
        .filter((cmd) => cmd.name === 'worktree.remove')
        .at(-1),
    ).toEqual({
      name: 'worktree.remove',
      entryId: DEMO_RUNS.merged,
      deleteBranch: true,
      force: false,
      skipTeardown: true,
    });

    // Picked again on purpose: with the warning, then deleted with `force` (its branch stays).
    await user.click(within(unpushed).getByRole('checkbox'));
    expect(textsOf(unpushed, 'run-cleanup-warning')).toEqual(['Unsaved work is lost: 1 changed file.']);
    await user.click(within(view).getByRole('button', { name: 'Clean up selected (1)' }));
    await waitFor(() => {
      expect(unpushed.dataset.result).toBe('done');
    });
    expect(
      cleanupSteps(running.host)
        .filter((cmd) => cmd.name === 'worktree.remove')
        .at(-1),
    ).toEqual({
      name: 'worktree.remove',
      entryId: DEMO_RUNS.unpushed,
      deleteBranch: false,
      force: true,
      skipTeardown: false,
    });
  });
});
