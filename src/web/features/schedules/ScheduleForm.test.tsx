import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID, STANDARD_PROFILE_ID } from '@shared/common';
import { makeError } from '@shared/errors';
import type { Command } from '@shared/protocol';
import { sampleRemoteAccessState, sampleRemotePeer } from '@shared/samples';
import { refreshClock } from '@web/state/clock';
import type { FakeHost } from '@web/state/fake-host';
import { DEMO_HOSTS, startHostsDemo, type RunningHostsDemo } from '@web/shell/hosts/hosts-demo';
import type { NewSessionDemo } from '@web/shell/new-session/demo-host';
import type { SchedulesSlotProps } from '@web/shell/slots';
import { getSelectedSession, setSelectedSession } from '@web/state/selection';
import { resetClientStore } from '@web/state/store';
import { TooltipProvider } from '@web/ui/tooltip';
import { previewTimes } from './components/NextRuns';
import { scheduleT } from './i18n-lazy';
import { formatWhen } from './lib/describe';
import {
  DEMO_MODELS,
  DEMO_PLANS,
  WORK_PROFILE,
  demoHostState,
  demoV2Options,
  startScheduleDemo,
  type ScheduleDemoOptions,
} from './lib/demo-host';
import SchedulesDialog from './SchedulesDialog';

/**
 * WP-160b: the form of a plan – prefill from "New session" / a favorite, the mode (Auto preselected
 * with and without a catalog, the profile default for a model without Auto, "Never ask for
 * permission" with its explanation, bypass only when allowed), the worktree only in a repository,
 * both rhythm kinds with their rules, the preview in the computer's zone (and without a zone),
 * validation, refusals in the form, "Save and test now", editing, closing with unsaved changes.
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

const REPO = 'D:\\work\\sample';
const DRAFT: Request = { kind: 'schedules', draft: { cwd: REPO, profileId: STANDARD_PROFILE_ID } };

async function start(options: ScheduleDemoOptions = {}): Promise<NewSessionDemo> {
  const running = startScheduleDemo({ models: { [STANDARD_PROFILE_ID]: DEMO_MODELS }, ...options });
  demo = running;
  await waitFor(() => {
    expect(running.connection.status()).toBe('open');
  });
  return running;
}

function renderDialog(request: Request = DRAFT) {
  const onClose = vi.fn();
  render(
    <TooltipProvider>
      <SchedulesDialog request={request} seq={1} onClose={onClose} />
    </TooltipProvider>,
  );
  return { onClose };
}

async function form(): Promise<HTMLElement> {
  return screen.findByRole('form');
}

function saves(host: FakeHost): Extract<Command, { name: 'schedule.save' }>[] {
  return host.scheduleCalls.filter(
    (cmd): cmd is Extract<Command, { name: 'schedule.save' }> => cmd.name === 'schedule.save',
  );
}

function modeTrigger(): HTMLElement {
  return screen.getByRole('combobox', { name: 'Mode' });
}

async function pick(user: ReturnType<typeof userEvent.setup>, combobox: string, option: string | RegExp) {
  const trigger = screen.getByRole('combobox', { name: combobox });
  trigger.focus();
  await user.keyboard('{Enter}');
  await user.click(await screen.findByRole('option', { name: option }));
}

async function fill(user: ReturnType<typeof userEvent.setup>, root: HTMLElement) {
  await user.type(within(root).getByRole('textbox', { name: 'Name' }), 'Nightly check');
  await user.type(within(root).getByRole('textbox', { name: 'Prompt' }), 'Check everything.');
}

describe('ScheduleForm – fields (WP-160 §4.2)', () => {
  it('a draft request opens the form prefilled with folder, profile and the worktree choice', async () => {
    await start({ repoRootOf: (cwd) => (cwd === REPO ? REPO : null) });
    renderDialog({ kind: 'schedules', draft: { cwd: REPO, profileId: WORK_PROFILE, worktree: true } });
    const root = await form();
    expect(within(root).getByRole('heading', { name: 'New schedule' })).toBeTruthy();
    expect(within(root).getByRole<HTMLInputElement>('textbox', { name: 'Folder' }).value).toBe(REPO);
    expect(root.querySelector('[data-slot="profile-select"]')?.getAttribute('data-profile-id')).toBe(
      WORK_PROFILE,
    );
    const box = await within(root).findByRole('checkbox', { name: 'Every run in a new worktree' });
    expect(box.getAttribute('aria-checked')).toBe('true');
    expect(
      within(root).getByText(
        'Runs only while Parallax runs on this computer and it is awake. Missed runs are not made up.',
      ),
    ).toBeTruthy();
    // One computer: no computer choice.
    expect(root.querySelector('[data-slot="schedule-host-choice"]')).toBeNull();
  });

  it('Auto is preselected when the catalog says the model can; a model without Auto falls back to the profile default', async () => {
    await start();
    renderDialog();
    await form();
    await waitFor(() => {
      expect(modeTrigger().dataset.mode).toBe('auto');
    });
    expect(document.querySelector('[data-slot="schedule-mode-hint"]')).toBeNull();
    const user = userEvent.setup();
    await pick(user, 'Model', 'Haiku');
    expect(modeTrigger().dataset.mode).toBe('profile-default');
    modeTrigger().focus();
    await user.keyboard('{Enter}');
    const auto = await screen.findByRole('option', { name: 'Auto – not with this model' });
    expect(auto.getAttribute('aria-disabled')).toBe('true');
    expect(screen.queryByRole('option', { name: 'Bypass permissions' })).toBeNull();
    await user.click(screen.getByRole('option', { name: 'Never ask for permission' }));
    expect(modeTrigger().dataset.mode).toBe('dontAsk');
    expect(document.querySelector('[data-slot="schedule-mode-hint"]')?.textContent).toBe(
      'Tools not allowed are refused; Claude’s questions, plans and questions in the text can still wait.',
    );
  });

  it('without a catalog Auto stays preselected with the hint; bypass only for a profile that allows it', async () => {
    const running = await start({ models: {} });
    renderDialog({ kind: 'schedules', draft: { cwd: REPO, profileId: WORK_PROFILE } });
    const root = await form();
    await waitFor(() => {
      expect(document.querySelector('[data-slot="schedule-mode-hint"]')?.textContent).toBe(
        'Whether the model can use Auto is not known – otherwise the run asks.',
      );
    });
    expect(modeTrigger().dataset.mode).toBe('auto');
    expect(
      within(root).getByText('No model list for this profile yet – it is stored with its first session.'),
    ).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Model' }).textContent).toBe('Profile default (opus)');
    const user = userEvent.setup();
    await pick(user, 'Mode', 'Bypass permissions');
    expect(modeTrigger().dataset.mode).toBe('bypassPermissions');
    await fill(user, root);
    await user.click(within(root).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(saves(running.host)).toHaveLength(1);
    });
    expect(saves(running.host)[0]?.schedule).toMatchObject({
      profileId: WORK_PROFILE,
      permissionMode: 'bypassPermissions',
      model: null,
    });
  });

  it('the worktree choice only for a folder in a repository; base branches via a session of that repository', async () => {
    const running = await start({ repoRootOf: (cwd) => (cwd.startsWith(REPO) ? REPO : null) });
    renderDialog({ kind: 'schedules', draft: { cwd: 'D:\\elsewhere' } });
    const root = await form();
    await waitFor(() => {
      expect(running.host.commands.some((cmd) => cmd.name === 'worktree.list')).toBe(true);
    });
    expect(within(root).queryByRole('checkbox', { name: 'Every run in a new worktree' })).toBeNull();
    const folder = within(root).getByRole('textbox', { name: 'Folder' });
    fireEvent.change(folder, { target: { value: REPO } });
    const user = userEvent.setup();
    await user.click(await within(root).findByRole('checkbox', { name: 'Every run in a new worktree' }));
    expect(within(root).getByText(/Local project rules do not apply there/)).toBeTruthy();
    const base = screen.getByRole('combobox', { name: 'Base branch' });
    expect(base.textContent).toBe('Current branch');
    await waitFor(() => {
      expect(running.host.commands.some((cmd) => cmd.name === 'git.branches')).toBe(true);
    });
    await pick(user, 'Base branch', 'feature/search');
    await fill(user, root);
    await user.click(within(root).getByRole('radio', { name: 'Interval' }));
    expect(within(root).getByText('Worktrees are not removed automatically.')).toBeTruthy();
    await user.click(within(root).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(saves(running.host)).toHaveLength(1);
    });
    expect(saves(running.host)[0]?.schedule.worktree).toEqual({ baseRef: 'feature/search' });
  });
});

describe('ScheduleForm – rhythm and preview (WP-160 §4.3)', () => {
  it('days and times: toggles with aria-pressed, quick picks, the 60-minute rule, saved sorted', async () => {
    const running = await start();
    renderDialog();
    const root = await form();
    const user = userEvent.setup();
    const day = (name: string) => within(root).getByRole('button', { name });
    expect(day('Monday').getAttribute('aria-pressed')).toBe('true');
    expect(day('Saturday').getAttribute('aria-pressed')).toBe('false');
    await user.click(within(root).getByRole('button', { name: 'Daily' }));
    expect(day('Sunday').getAttribute('aria-pressed')).toBe('true');
    await user.click(day('Sunday'));
    expect(day('Sunday').getAttribute('aria-pressed')).toBe('false');
    await user.click(within(root).getByRole('button', { name: 'Add time' }));
    const second = within(root).getByLabelText<HTMLInputElement>('Time 2');
    expect(second.value).toBe('10:00');
    fireEvent.change(second, { target: { value: '09:30' } });
    expect(within(root).getByRole('alert').textContent).toBe(
      'Enter valid times at least 60 minutes apart, also across midnight.',
    );
    expect(document.querySelector('[data-slot="schedule-preview-times"]')?.children).toHaveLength(0);
    fireEvent.change(second, { target: { value: '07:00' } });
    expect(within(root).queryByRole('alert')).toBeNull();
    await fill(user, root);
    await user.click(within(root).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(saves(running.host)).toHaveLength(1);
    });
    expect(saves(running.host)[0]?.schedule.recurrence).toEqual({
      kind: 'weekly',
      days: [1, 2, 3, 4, 5, 6],
      times: ['07:00', '09:00'],
    });
    // Saved: back to the list with the new plan.
    await waitFor(() => {
      expect(document.querySelector('[data-slot="schedules-list"]')?.textContent).toContain('Nightly check');
    });
  });

  it('interval: every n hours from–until on the same day; across midnight is refused', async () => {
    const running = await start();
    renderDialog();
    const root = await form();
    const user = userEvent.setup();
    await user.click(within(root).getByRole('radio', { name: 'Interval' }));
    expect(within(root).getByText('The window ends on the same day – it cannot span midnight.')).toBeTruthy();
    await pick(user, 'Every', '3 hours');
    fireEvent.change(within(root).getByLabelText('From'), { target: { value: '22:00' } });
    fireEvent.change(within(root).getByLabelText('Until'), { target: { value: '02:00' } });
    expect(within(root).getByRole('alert').textContent).toBe(
      '“Until” must come after “From” on the same day.',
    );
    await fill(user, root);
    await user.click(within(root).getByRole('button', { name: 'Save' }));
    expect(saves(running.host)).toEqual([]);
    fireEvent.change(within(root).getByLabelText('From'), { target: { value: '07:00' } });
    fireEvent.change(within(root).getByLabelText('Until'), { target: { value: '19:00' } });
    await user.click(within(root).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(saves(running.host)).toHaveLength(1);
    });
    expect(saves(running.host)[0]?.schedule.recurrence).toEqual({
      kind: 'interval',
      everyHours: 3,
      from: '07:00',
      until: '19:00',
      days: [1, 2, 3, 4, 5],
    });
  });

  it('the preview shows three due times in the computer’s zone and names it', async () => {
    // Wednesday 2026-12-16 09:00 UTC = 18:00 in Tokyo.
    const now = Date.parse('2026-12-16T09:00:00.000Z');
    vi.useFakeTimers({ toFake: ['Date'], now });
    refreshClock();
    const windowZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const zone = windowZone === 'Asia/Tokyo' ? 'Pacific/Auckland' : 'Asia/Tokyo';
    await start({ hostState: demoHostState({ timeZone: zone }) });
    renderDialog();
    await form();
    const times = [...(document.querySelector('[data-slot="schedule-preview-times"]')?.children ?? [])].map(
      (item) => item.textContent,
    );
    const t = scheduleT('en');
    const expected = previewTimes({ kind: 'weekly', days: [1, 2, 3, 4, 5], times: ['09:00'] }, now, zone).map(
      (time) => formatWhen(time, now, zone, t, 'en'),
    );
    expect(times).toEqual(expected);
    if (zone === 'Asia/Tokyo')
      expect(times).toEqual(['tomorrow 09:00', 'Fri, 12/18 09:00', 'Mon, 12/21 09:00']);
    expect(document.querySelector('[data-slot="schedule-preview-zone"]')?.textContent).toBe(
      `Times in ${zone}, the computer’s time zone.`,
    );
  });

  it('without a known zone the computer works out the next run when saving', async () => {
    await start({ hostState: demoHostState({ timeZone: null }) });
    renderDialog();
    await form();
    expect(document.querySelector('[data-slot="schedule-preview-note"]')?.textContent).toBe(
      'The computer works out the next run when saving.',
    );
    expect(document.querySelector('[data-slot="schedule-preview-zone"]')).toBeNull();
  });
});

describe('ScheduleForm – saving (WP-160 §4.2)', () => {
  it('saving with missing fields shows the problems and sends nothing', async () => {
    const running = await start();
    renderDialog({ kind: 'schedules', draft: {} });
    const root = await form();
    const user = userEvent.setup();
    await user.click(within(root).getByRole('button', { name: 'Save' }));
    expect(within(root).getByText('Enter a name.')).toBeTruthy();
    expect(within(root).getByText('Enter a folder.')).toBeTruthy();
    expect(within(root).getByText('Enter a prompt.')).toBeTruthy();
    expect(within(root).getByRole('textbox', { name: 'Name' }).getAttribute('aria-invalid')).toBe('true');
    expect(saves(running.host)).toEqual([]);
  });

  it('a refusal of the computer shows in the form', async () => {
    await start({
      onCommand: (cmd) =>
        cmd.name === 'schedule.save'
          ? { ok: false, error: makeError('CWD_NOT_FOUND', { cwd: REPO }) }
          : undefined,
    });
    renderDialog();
    const root = await form();
    const user = userEvent.setup();
    await fill(user, root);
    await user.click(within(root).getByRole('button', { name: 'Save' }));
    const alert = await within(root).findByRole('alert');
    expect(alert.closest('[data-slot="schedule-form-error"]')).not.toBeNull();
    expect(within(root).getByRole('textbox', { name: 'Folder' }).getAttribute('aria-invalid')).toBe('true');
    // Still the form: nothing lost.
    expect(within(root).getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe('Nightly check');
  });

  it('"Save and test now" saves, starts a run and offers its session', async () => {
    const running = await start();
    const { onClose } = renderDialog();
    const root = await form();
    const user = userEvent.setup();
    await fill(user, root);
    await user.click(within(root).getByRole('button', { name: 'Save and test now' }));
    const notice = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-slot="schedules-test-started"]');
      if (found === null) throw new Error('notice missing');
      return found;
    });
    expect(notice.textContent).toContain('“Nightly check” saved, the test run has started.');
    const [save] = saves(running.host);
    expect(save?.schedule).toMatchObject({ name: 'Nightly check', permissionMode: 'auto', model: null });
    const runNow = running.host.scheduleCalls.filter((cmd) => cmd.name === 'schedule.runNow');
    expect(runNow).toHaveLength(1);
    await user.click(within(notice).getByRole('button', { name: 'Open session' }));
    expect(getSelectedSession()?.startsWith(`${LOCAL_HOST_ID}:`)).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a failed test run says the plan is saved and why the run did not start', async () => {
    await start({
      onCommand: (cmd) =>
        cmd.name === 'schedule.runNow' ? { ok: false, error: makeError('PROFILE_NOT_FOUND', {}) } : undefined,
    });
    renderDialog();
    const root = await form();
    const user = userEvent.setup();
    await fill(user, root);
    await user.click(within(root).getByRole('button', { name: 'Save and test now' }));
    const failed = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-slot="schedules-test-failed"]');
      if (found === null) throw new Error('notice missing');
      return found;
    });
    expect(failed.getAttribute('role')).toBe('alert');
    expect(failed.textContent).toContain('“Nightly check” saved, but the test run could not start.');
  });

  it('Edit loads the plan with its prompt and saves it under its id', async () => {
    const running = await start();
    renderDialog({ kind: 'schedules' });
    const user = userEvent.setup();
    const deps = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(`[data-schedule-id="${DEMO_PLANS.deps}"]`);
      if (found === null) throw new Error('row missing');
      return found;
    });
    await user.click(within(deps).getByRole('button', { name: 'Edit' }));
    const root = await form();
    expect(within(root).getByRole('heading', { name: 'Edit “Check dependencies”' })).toBeTruthy();
    const prompt = within(root).getByRole<HTMLTextAreaElement>('textbox', { name: 'Prompt' });
    expect(prompt.value).toBe('Check the dependencies for updates and summarize what changed.');
    expect(modeTrigger().dataset.explicit).toBe('true');
    const name = within(root).getByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'Check deps');
    await user.click(within(root).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(saves(running.host)).toHaveLength(1);
    });
    expect(saves(running.host)[0]?.schedule).toMatchObject({ id: DEMO_PLANS.deps, name: 'Check deps' });
    await waitFor(() => {
      expect(document.querySelector('[data-slot="schedules-list"]')?.textContent).toContain('Check deps');
    });
  });

  it('a plan paused while its form is open stays paused (WP-167)', async () => {
    const running = await start();
    renderDialog({ kind: 'schedules' });
    const user = userEvent.setup();
    const row = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(`[data-schedule-id="${DEMO_PLANS.deps}"]`);
      if (found === null) throw new Error('row missing');
      return found;
    });
    await user.click(within(row).getByRole('button', { name: 'Edit' }));
    const root = await form();
    await user.type(within(root).getByRole('textbox', { name: 'Name' }), '!');
    act(() => {
      running.host.setHostState({
        ...running.host.hostState,
        schedules: running.host.hostState.schedules.map((plan) => ({ ...plan, paused: true })),
      });
    });
    await user.click(within(root).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(saves(running.host)).toHaveLength(1);
    });
    expect(saves(running.host)[0]?.schedule.paused).toBe(true);
  });

  it('closing with unsaved changes asks first; Keep editing stays, Discard closes', async () => {
    await start();
    const { onClose } = renderDialog();
    const root = await form();
    const user = userEvent.setup();
    await user.type(within(root).getByRole('textbox', { name: 'Name' }), 'Draft');
    await user.keyboard('{Escape}');
    const question = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-slot="schedules-discard-confirm"]');
      if (found === null) throw new Error('question missing');
      return found;
    });
    expect(question.textContent).toContain('Discard the changes?');
    await user.click(within(question).getByRole('button', { name: 'Keep editing' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(within(root).getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe('Draft');
    // WP-167: back in the field, not on <body>.
    expect(document.activeElement).toBe(within(root).getByRole('textbox', { name: 'Name' }));
    await user.keyboard('{Escape}');
    await user.click(
      within(await screen.findByRole('dialog', { name: 'Schedules' })).getByRole('button', {
        name: 'Discard',
      }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('an untouched form closes at once; Cancel goes back to the list', async () => {
    await start();
    const { onClose } = renderDialog();
    const root = await form();
    const user = userEvent.setup();
    await user.click(within(root).getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: 'New schedule' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'New schedule' }));
    await form();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('ScheduleForm – several computers (WP-160 §4.11)', () => {
  async function startHosts(manage: boolean): Promise<RunningHostsDemo> {
    const running = startHostsDemo({ select: null });
    hostsDemo = running;
    running.scenario.host.setHostState({
      ...running.scenario.host.hostState,
      features: { ...running.scenario.host.hostState.features, schedules: true },
    });
    const b = running.computers.get(DEMO_HOSTS.b);
    b.setHostState({
      ...b.hostState,
      features: { ...b.hostState.features, schedules: true },
      remoteAccess: manage ? sampleRemoteAccessState({ peer: sampleRemotePeer({ level: 'manage' }) }) : null,
    });
    await waitFor(() => {
      expect(running.scenario.connection.status()).toBe('open');
    });
    return running;
  }

  it('the computer choice only with several computers that may get plans; a new plan goes to the chosen one', async () => {
    const running = await startHosts(true);
    renderDialog({ kind: 'schedules', hostId: DEMO_HOSTS.b, draft: { cwd: 'C:\\build\\pipeline' } });
    const root = await form();
    await waitFor(() => {
      expect(root.querySelector('[data-slot="schedule-host-choice"]')).not.toBeNull();
    });
    expect(root.querySelector<HTMLElement>('[data-slot="host-select"]')?.dataset.hostId).toBe(DEMO_HOSTS.b);
    const user = userEvent.setup();
    await fill(user, root);
    await user.click(within(root).getByRole('button', { name: 'Save' }));
    const b = running.computers.get(DEMO_HOSTS.b);
    await waitFor(() => {
      expect(saves(b)).toHaveLength(1);
    });
    expect(saves(b)[0]?.schedule.cwd).toBe('C:\\build\\pipeline');
    expect(saves(running.scenario.host)).toEqual([]);
  });

  it('a computer that drops out is never replaced silently: a hint, no saving until it is back (WP-167)', async () => {
    const running = await startHosts(true);
    renderDialog({ kind: 'schedules', hostId: DEMO_HOSTS.b, draft: { cwd: 'C:\\build\\pipeline' } });
    const root = await form();
    const chosen = () => root.querySelector<HTMLElement>('[data-slot="host-select"]')?.dataset.hostId;
    await waitFor(() => {
      expect(chosen()).toBe(DEMO_HOSTS.b);
    });
    const user = userEvent.setup();
    await fill(user, root);
    const b = running.computers.get(DEMO_HOSTS.b);
    const before = b.hostState;
    act(() => {
      b.setHostState({ ...before, features: { ...before.features, schedules: false } });
    });
    await waitFor(() => {
      expect(root.querySelector('[data-slot="schedule-host-gone"]')).not.toBeNull();
    });
    expect(chosen()).toBe(DEMO_HOSTS.b);
    const save = within(root).getByRole<HTMLButtonElement>('button', { name: 'Save' });
    expect(save.disabled).toBe(true);
    act(() => {
      b.setHostState(before);
    });
    await waitFor(() => {
      expect(save.disabled).toBe(false);
    });
    await user.click(save);
    await waitFor(() => {
      expect(saves(b)).toHaveLength(1);
    });
    expect(saves(running.scenario.host)).toEqual([]);
  });

  it('below "Manage" the other computer gets no plans from here: the draft starts on this computer', async () => {
    await startHosts(false);
    renderDialog({ kind: 'schedules', hostId: DEMO_HOSTS.b, draft: {} });
    const root = await form();
    expect(root.querySelector('[data-slot="schedule-host-choice"]')).toBeNull();
  });
});

describe('ScheduleForm – stage 2 (WP-161 §A, §B, §D)', () => {
  /** Mon 2026-12-14 09:00 in Berlin (the demo computer's zone); its 5-hour window resets at 10:40. */
  const NOW = Date.UTC(2026, 11, 14, 8, 0);

  async function startV2(options: ScheduleDemoOptions = {}): Promise<NewSessionDemo> {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    refreshClock();
    return start({ ...demoV2Options(NOW), ...options });
  }

  const input = (root: HTMLElement, label: string) => within(root).getByLabelText<HTMLInputElement>(label);

  it('without `features.schedulesV2` no one-off rhythm and no limits – and nothing of them is sent', async () => {
    const running = await start();
    renderDialog();
    const root = await form();
    expect(within(root).queryByRole('radio', { name: 'One-off' })).toBeNull();
    expect(root.querySelector('[data-slot="schedule-limits"]')).toBeNull();
    const user = userEvent.setup();
    await fill(user, root);
    await user.click(within(root).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(saves(running.host)).toHaveLength(1);
    });
    const schedule = saves(running.host)[0]?.schedule ?? {};
    expect('once' in schedule).toBe(false);
    expect('maxRuntimeMinutes' in schedule).toBe(false);
    expect('startBelowPercent' in schedule).toBe(false);
  });

  it('one-off: starts in an hour, quick picks with the limit reset, refuses past and too far, saves with its limits', async () => {
    const running = await startV2();
    renderDialog();
    const root = await form();
    const user = userEvent.setup();
    await user.click(within(root).getByRole('radio', { name: 'One-off' }));
    expect(input(root, 'Date').value).toBe('2026-12-14');
    expect(input(root, 'Time').value).toBe('10:00');
    expect(within(root).queryByRole('button', { name: 'Monday' })).toBeNull();
    const picks = within(root).getByRole('group', { name: 'Quick picks' });
    expect(
      within(picks)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['In 1 h', 'Today 12:00', 'Tomorrow 09:00', 'After the limit reset (≈ 10:42)']);
    await user.click(within(picks).getByRole('button', { name: 'After the limit reset (≈ 10:42)' }));
    expect(input(root, 'Time').value).toBe('10:42');
    expect(document.querySelector('[data-slot="schedule-preview-times"]')?.textContent).toBe('10:42');

    fireEvent.change(input(root, 'Time'), { target: { value: '08:00' } });
    expect(within(root).getByRole('alert').textContent).toBe('The time must be at least a minute ahead.');
    expect(input(root, 'Time').getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(input(root, 'Date'), { target: { value: '2028-01-01' } });
    expect(within(root).getByRole('alert').textContent).toBe('At most 365 days ahead.');
    await fill(user, root);
    await user.click(within(root).getByRole('button', { name: 'Save' }));
    expect(saves(running.host)).toEqual([]);

    await user.click(within(picks).getByRole('button', { name: 'Tomorrow 09:00' }));
    expect(within(root).queryByRole('alert')).toBeNull();
    expect(document.querySelector('[data-slot="schedule-preview-times"]')?.textContent).toBe(
      'tomorrow 09:00',
    );

    // Limits: the threshold off by default; 50–95 % once on; the maximum run time.
    const threshold = within(root).getByRole('checkbox', {
      name: 'Only start while the 5-hour window is below 80 %',
    });
    expect(threshold.getAttribute('aria-checked')).toBe('false');
    expect(
      screen.getByRole('combobox', { name: 'Threshold of the 5-hour window' }).hasAttribute('disabled'),
    ).toBe(true);
    await user.click(threshold);
    await pick(user, 'Threshold of the 5-hour window', '70 %');
    expect(screen.getByRole('combobox', { name: 'Run at most' }).textContent).toBe('No limit');
    await pick(user, 'Run at most', '2 h');
    await user.click(within(root).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(saves(running.host)).toHaveLength(1);
    });
    expect(saves(running.host)[0]?.schedule).toMatchObject({
      once: { date: '2026-12-15', time: '09:00' },
      // Older webs see the weekday and time.
      recurrence: { kind: 'weekly', days: [2], times: ['09:00'] },
      startBelowPercent: 70,
      maxRuntimeMinutes: 120,
    });
    await waitFor(() => {
      expect(document.querySelector('[data-slot="schedules-list"]')?.textContent).toContain(
        'One-off · Tue, 12/15 09:00',
      );
    });
  });

  it('a recurring plan keeps its limits; the threshold can be turned off again', async () => {
    const running = await startV2();
    renderDialog();
    const root = await form();
    const user = userEvent.setup();
    const threshold = within(root).getByRole('checkbox', {
      name: 'Only start while the 5-hour window is below 80 %',
    });
    await user.click(threshold);
    await user.click(threshold);
    await pick(user, 'Run at most', '30 min');
    await fill(user, root);
    await user.click(within(root).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(saves(running.host)).toHaveLength(1);
    });
    expect(saves(running.host)[0]?.schedule).toMatchObject({
      once: null,
      recurrence: { kind: 'weekly', days: [1, 2, 3, 4, 5], times: ['09:00'] },
      startBelowPercent: null,
      maxRuntimeMinutes: 30,
    });
  });

  it('a request for a one-off draft opens "One-off" in an hour', async () => {
    await startV2();
    renderDialog({ kind: 'schedules', draft: { once: true } });
    const root = await form();
    expect(within(root).getByRole('radio', { name: 'One-off' }).getAttribute('aria-checked')).toBe('true');
    expect(input(root, 'Date').value).toBe('2026-12-14');
    expect(input(root, 'Time').value).toBe('10:00');
  });

  it('a request for a one-off draft on a computer without stage 2 opens days and times', async () => {
    await start();
    renderDialog({ kind: 'schedules', draft: { once: true } });
    const root = await form();
    expect(within(root).getByRole('radio', { name: 'Days and times' }).getAttribute('aria-checked')).toBe(
      'true',
    );
  });

  it('base branches come from the folder itself (`git.branches {cwd}`); when that fails, via a session', async () => {
    const repoRootOf = (cwd: string) => (cwd.startsWith(REPO) ? REPO : null);
    const direct = await startV2({ repoRootOf });
    const first = render(
      <TooltipProvider>
        <SchedulesDialog
          request={{ kind: 'schedules', draft: { cwd: REPO, worktree: true } }}
          seq={1}
          onClose={vi.fn()}
        />
      </TooltipProvider>,
    );
    await form();
    await waitFor(() => {
      expect(direct.host.commands).toContainEqual({ name: 'git.branches', cwd: REPO });
    });
    expect(direct.host.commands.some((cmd) => cmd.name === 'git.branches' && 'entryId' in cmd)).toBe(false);
    const user = userEvent.setup();
    await pick(user, 'Base branch', 'feature/search');
    first.unmount();
    direct.stop();
    demo = null;
    resetClientStore();

    const base = demoV2Options(NOW);
    const fallback = await startV2({
      repoRootOf,
      onCommand: (cmd, host) =>
        cmd.name === 'git.branches' && cmd.entryId === undefined
          ? { ok: false, error: makeError('NOT_IMPLEMENTED', { command: cmd.name }) }
          : base.onCommand?.(cmd, host),
    });
    renderDialog({ kind: 'schedules', draft: { cwd: REPO, worktree: true } });
    await form();
    await waitFor(() => {
      expect(
        fallback.host.commands.some((cmd) => cmd.name === 'git.branches' && cmd.entryId !== undefined),
      ).toBe(true);
    });
    await pick(user, 'Base branch', 'fix/typo');
  });
});
