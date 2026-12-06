import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeError } from '@shared/errors';
import { sampleTodoList } from '@shared/samples';
import type { TaskRow } from '@shared/tasks';
import type { RunningScenario } from '@web/playground/PlaygroundScenario';
import { STORAGE_KEYS } from '@web/lib/storage';
import { registerShellRequestHandler, type ShellRequestOf } from '@web/shell/requests';
import { focusSidePanelTask, resetSidePanelState } from '@web/shell/side-panel/state';
import { FeatureSlotsProvider, type FeatureSlots, type FileLinkSlotProps } from '@web/shell/slots';
import { refreshClock } from '@web/state/clock';
import { clientStore, resetClientStore } from '@web/state/store';
import { resetSeenTasksForTests } from '@web/state/task-seen';
import { TooltipProvider } from '@web/ui/tooltip';
import type * as RowsModule from './lib/rows';
import { resetTasksViews, setTaskKindFilter } from './state/view';
import { TasksPanel } from './TasksPanel';
import { ago, mixedTaskSession, startTasksScenario, taskInfo, taskTool, TASKS_SESSION_KEY } from './testing';

/** The product switch `TASK_STOP_BASH` as the panel sees it (through `canStopTask`). */
const flags = vi.hoisted(() => ({ stopBash: true }));
vi.mock('./lib/rows', async (importOriginal) => {
  const actual = await importOriginal<typeof RowsModule>();
  return {
    ...actual,
    canStopTask: (row: TaskRow, stopBash: boolean = flags.stopBash) => actual.canStopTask(row, stopBash),
  };
});

/** FileLink stand-in: shows the props it got. */
function ProbeFileLink({ path, verify, children }: FileLinkSlotProps) {
  return (
    <span data-testid="file-link" data-path={path} data-verify={String(verify)}>
      {children ?? path}
    </span>
  );
}
const SLOTS: Partial<FeatureSlots> = { FileLink: ProbeFileLink };

let running: RunningScenario | null = null;

// Several clicks per test against the FakeHost: well under a second alone, more under parallel
// load (docs/wp/FLAKES.md – limits per file).
vi.setConfig({ testTimeout: 30_000 });

afterEach(() => {
  running?.stop();
  running = null;
  resetClientStore();
  resetSeenTasksForTests();
  resetSidePanelState();
  resetTasksViews();
  vi.useRealTimers();
  vi.restoreAllMocks();
  refreshClock();
  flags.stopBash = true;
});

function renderPanel() {
  return render(
    <TooltipProvider>
      <FeatureSlotsProvider slots={SLOTS}>
        <TasksPanel sessionKey={TASKS_SESSION_KEY} />
      </FeatureSlotsProvider>
    </TooltipProvider>,
  );
}

function rows() {
  return [...document.querySelectorAll<HTMLElement>('[data-slot="task-row"]')].map(
    (row) => `${row.dataset.taskId ?? ''}:${row.dataset.state ?? ''}`,
  );
}

function row(taskId: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-slot="task-row"][data-task-id="${taskId}"]`);
  if (element === null) throw new Error(`no row ${taskId}`);
  return element;
}

/** WP-155: the "…" menu of a running task – Stop lives there, never directly on the card. */
function menuButton(taskId: string): HTMLElement | null {
  return within(row(taskId)).queryByRole('button', { name: /^More actions for “/ });
}

async function stopFromMenu(user: ReturnType<typeof userEvent.setup>, taskId: string, name: string) {
  const trigger = await waitFor(() => {
    const found = menuButton(taskId);
    if (found === null) throw new Error(`no menu on ${taskId}`);
    return found;
  });
  await user.click(trigger);
  await user.click(await screen.findByRole('menuitem', { name: `Stop “${name}”` }));
  return trigger;
}

function stopCommands(scenario: RunningScenario): string[] {
  return scenario.host.commands.flatMap((cmd) => (cmd.name === 'session.stopTask' ? [cmd.taskId] : []));
}

describe('TasksPanel', () => {
  it('shows an empty state without tasks', async () => {
    running = startTasksScenario({});
    renderPanel();
    expect(await screen.findByText('No background tasks')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Stop all' })).toBeNull();
  });

  it('merges background tasks and task tool calls: running first, then finished (latest end first); ambient tasks and foreground shells never show', async () => {
    running = startTasksScenario(mixedTaskSession(Date.now()));
    renderPanel();
    await waitFor(() => {
      // WP-154: no time windows, no failed rows pinned on top, no failed foreground shell (task_fg).
      expect(rows()).toEqual([
        'task_agent:running',
        'task_bash:running',
        'task_deploy:running',
        'task_failed:finished',
        'task_done:finished',
        'task_old:finished',
      ]);
    });
    expect(screen.getByText('3 running · 3 finished')).toBeTruthy();
    expect(screen.getByText('Running · 3')).toBeTruthy();
    expect(screen.getByText('Finished · 3')).toBeTruthy();
    const agent = within(row('task_agent'));
    expect(agent.getByText('Agent')).toBeTruthy();
    expect(agent.getByText('Explore')).toBeTruthy();
    expect(agent.getByText('Read 4 of 7 test files; one flaky timeout in hub.test.ts')).toBeTruthy();
    expect(agent.getByText('18.2K tokens')).toBeTruthy();
    expect(agent.getByText('9 tool uses')).toBeTruthy();
    // WP-147: the runtime of a running task as a clock.
    expect(agent.getByText(/^[23]:\d\d$/)).toBeTruthy();
    // WP-74 (ADR-203): an agent row opens its transcript; the raw output file is not linked.
    expect(agent.getByRole('button', { name: /^Open the transcript of “/ })).toBeTruthy();
    expect(agent.queryByTestId('file-link')).toBeNull();
    expect(within(row('task_bash')).getByTestId('file-link').dataset).toMatchObject({
      path: 'C:\\Users\\user\\AppData\\Local\\Temp\\claude\\tasks\\task_bash.output',
      verify: 'false',
    });
    expect(within(row('task_bash')).getByText('Shell')).toBeTruthy();
    // WP-154: the command of a shell under its description.
    expect(row('task_bash').querySelector('[data-slot="task-command"]')?.textContent).toBe(
      'pnpm test --watch',
    );
    expect(within(row('task_deploy')).getByText('Workflow')).toBeTruthy();
    // Finished: readable (not greyed out), status and end time instead of Stop; a failed one in a red frame.
    expect(row('task_done').className).not.toContain('opacity-60');
    expect(within(row('task_done')).getByText(/^Runtime 9\.4 s/)).toBeTruthy();
    expect(within(row('task_done')).getByText('Used in 3 files')).toBeTruthy();
    expect(row('task_failed').className).toContain('border-destructive/45');
    expect(row('task_failed').dataset.failed).toBe('true');
    expect(within(row('task_failed')).getByText(/^Failed at /)).toBeTruthy();
    expect(menuButton('task_failed')).toBeNull();
    // WP-154: a summary that only repeats the description is left out.
    expect(row('task_old').querySelector('[data-slot="task-summary"]')).toBeNull();
    // Every running task can be stopped – Bash too (TASK_STOP_BASH) –, but only from its "…" menu
    // (WP-155): no Stop button on the card.
    for (const id of ['task_agent', 'task_bash', 'task_deploy']) {
      expect(menuButton(id)).toBeTruthy();
      expect(within(row(id)).queryByRole('button', { name: /^Stop “/ })).toBeNull();
    }
  });

  it('WP-154: filter chips by status and kind, with counts; a status without rows is disabled', async () => {
    const user = userEvent.setup();
    running = startTasksScenario(mixedTaskSession(Date.now()));
    renderPanel();
    await waitFor(() => row('task_old'));
    const status = screen.getByRole('radiogroup', { name: 'Filter by status' });
    const kinds = screen.getByRole('radiogroup', { name: 'Filter by kind' });
    const chips = (group: HTMLElement) =>
      within(group)
        .getAllByRole('radio')
        .map((chip) => `${chip.textContent}${chip.hasAttribute('disabled') ? ' (off)' : ''}`);
    expect(chips(status)).toEqual(['All6', 'Running3', 'Failed1', 'Done2']);
    expect(chips(kinds)).toEqual(['Agents3', 'Shells1', 'Workflows2']);

    await user.click(within(status).getByRole('radio', { name: /^Failed/ }));
    expect(rows()).toEqual(['task_failed:finished']);
    // A chosen status shows its rows under a plain heading (nothing to fold).
    expect(screen.queryByRole('button', { name: /^Finished/ })).toBeNull();
    expect(chips(kinds)).toEqual(['Agents0', 'Shells0', 'Workflows1']);
    // A click on the chosen status keeps it (one is always chosen).
    await user.click(within(status).getByRole('radio', { name: /^Failed/ }));
    expect(rows()).toEqual(['task_failed:finished']);

    await user.click(within(status).getByRole('radio', { name: /^All/ }));
    await user.click(within(kinds).getByRole('radio', { name: /^Shells/ }));
    expect(rows()).toEqual(['task_bash:running']);
    expect(chips(status)).toEqual(['All1', 'Running1', 'Failed0 (off)', 'Done0 (off)']);
    // The chosen kind again: every kind.
    await user.click(within(kinds).getByRole('radio', { name: /^Shells/ }));
    expect(rows()).toHaveLength(6);
  });

  it('WP-154: a filter without rows says so and "Show all" lifts it', async () => {
    const user = userEvent.setup();
    running = startTasksScenario(mixedTaskSession(Date.now()));
    renderPanel();
    await waitFor(() => row('task_old'));
    act(() => {
      setTaskKindFilter(TASKS_SESSION_KEY, 'other');
    });
    expect(rows()).toEqual([]);
    expect(screen.getByText('No task matches this filter.')).toBeTruthy();
    // The chosen kind stays a chip, so it can be undone there too.
    expect(
      within(screen.getByRole('radiogroup', { name: 'Filter by kind' })).getByRole('radio', {
        name: /^Other/,
      }),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Show all' }));
    expect(rows()).toHaveLength(6);
  });

  it('WP-154: "Show in transcript" asks for the tool call of the task', async () => {
    const requests: ShellRequestOf<'revealItem'>[] = [];
    const unregister = registerShellRequestHandler('revealItem', (request) => {
      requests.push(request);
      return true;
    });
    try {
      const user = userEvent.setup();
      running = startTasksScenario(mixedTaskSession(Date.now()));
      renderPanel();
      await user.click(
        await within(await waitFor(() => row('task_bash'))).findByRole('button', {
          name: 'Show “Watch the tests” in the transcript',
        }),
      );
      expect(requests).toEqual([
        {
          kind: 'revealItem',
          sessionKey: TASKS_SESSION_KEY,
          conversationId: null,
          itemId: 'msg_task_task_bash:0',
        },
      ]);
      // A task only the server lists has no place in the transcript.
      expect(within(row('task_deploy')).queryByRole('button', { name: /in the transcript$/ })).toBeNull();
    } finally {
      unregister();
    }
  });

  it('WP-154: a task cut off by a process exit says "Interrupted" under "Finished"', async () => {
    const now = Date.now();
    running = startTasksScenario({
      items: [
        taskTool(
          2,
          taskInfo('task_cut', {
            taskType: 'local_bash',
            description: 'Dev server',
            startedAt: ago(now, 60_000),
          }),
          {
            status: 'interrupted',
          },
        ),
      ],
    });
    renderPanel();
    await waitFor(() => {
      expect(rows()).toEqual(['task_cut:finished']);
    });
    expect(row('task_cut').querySelector('[data-slot="task-status"]')?.textContent).toBe('Interrupted');
    expect(menuButton('task_cut')).toBeNull();
  });

  it('WP-154: a long summary starts folded – "Show more" unfolds it', async () => {
    const user = userEvent.setup();
    const report = Array.from({ length: 8 }, (_, index) => `Finding ${String(index + 1)}`).join('\n');
    running = startTasksScenario({
      items: [
        taskTool(
          2,
          taskInfo('task_report', { status: 'completed', endedAt: ago(Date.now(), 1000), summary: report }),
        ),
      ],
    });
    renderPanel();
    const toggle = await within(await waitFor(() => row('task_report'))).findByRole('button', {
      name: 'Show more',
    });
    expect(row('task_report').querySelector('[data-slot="task-summary"]')?.className).toContain(
      'line-clamp-4',
    );
    await user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.textContent).toBe('Show less');
    expect(row('task_report').querySelector('[data-slot="task-summary"]')?.className).not.toContain(
      'line-clamp-4',
    );
  });

  it('WP-74: "Transcript" of an agent row sends openSubagent with its task id (= agent id)', async () => {
    const requests: ShellRequestOf<'openSubagent'>[] = [];
    const unregister = registerShellRequestHandler('openSubagent', (request) => {
      requests.push(request);
      return true;
    });
    try {
      running = startTasksScenario(mixedTaskSession(Date.now()));
      renderPanel();
      const user = userEvent.setup();
      await user.click(
        await within(await waitFor(() => row('task_agent'))).findByRole('button', {
          name: /^Open the transcript of /,
        }),
      );
      expect(requests).toEqual([
        expect.objectContaining({
          kind: 'openSubagent',
          sessionKey: TASKS_SESSION_KEY,
          agentId: 'task_agent',
          subagentType: 'Explore',
        }),
      ]);
      // Shells and workflows have no transcript.
      expect(within(row('task_bash')).queryByRole('button', { name: /^Open the transcript of / })).toBeNull();
      expect(
        within(row('task_deploy')).queryByRole('button', { name: /^Open the transcript of / }),
      ).toBeNull();
    } finally {
      unregister();
    }
  });

  it('WP-154: finished tasks stay (no time window); "Finished" folds, per session, also after a remount', async () => {
    const now = Date.now();
    const user = userEvent.setup();
    running = startTasksScenario(mixedTaskSession(now));
    const view = renderPanel();
    await waitFor(() => {
      expect(rows()).toContain('task_done:finished');
    });
    // Hours later every task is still there.
    vi.setSystemTime(now + 5 * 60 * 60_000);
    refreshClock();
    expect(rows()).toHaveLength(6);
    const toggle = screen.getByRole('button', { name: 'Finished · 3' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await user.click(toggle);
    expect(rows()).toEqual(['task_agent:running', 'task_bash:running', 'task_deploy:running']);
    view.unmount();
    renderPanel();
    expect(screen.getByRole('button', { name: 'Finished · 3' }).getAttribute('aria-expanded')).toBe('false');
    expect(rows()).toHaveLength(3);
  });

  it('Stop in the "…" menu stops one task (session.stopTask); the row turns finished', async () => {
    const user = userEvent.setup();
    const scenario = startTasksScenario(mixedTaskSession(Date.now()));
    running = scenario;
    renderPanel();
    await stopFromMenu(user, 'task_agent', 'Review the sync tests');
    await waitFor(() => {
      expect(rows()).toContain('task_agent:finished');
    });
    expect(stopCommands(scenario)).toEqual(['task_agent']);
    expect(within(row('task_agent')).getByText(/^Stopped at /)).toBeTruthy();
    expect(clientStore.getState().notices).toEqual([]);
  });

  it('"Stop all" asks first, then stops the running tasks one after the other', async () => {
    const user = userEvent.setup();
    const scenario = startTasksScenario(mixedTaskSession(Date.now()));
    running = scenario;
    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'Stop all' }));
    const confirm = document.querySelector('[data-slot="tasks-stop-all-confirm"]');
    expect(confirm?.textContent).toContain('Stop all 3 running tasks?');
    // Cancel has the focus (no accidental stop with Enter).
    expect(document.activeElement?.textContent).toBe('Cancel');
    await user.keyboard('{Enter}');
    expect(document.querySelector('[data-slot="tasks-stop-all-confirm"]')).toBeNull();
    expect(stopCommands(scenario)).toEqual([]);
    // R5W-07: the focus goes back to "Stop all" (not to the body).
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Stop all' }));

    await user.click(screen.getByRole('button', { name: 'Stop all' }));
    const confirmBox = document.querySelector<HTMLElement>('[data-slot="tasks-stop-all-confirm"]');
    if (confirmBox === null) throw new Error('no confirmation');
    await user.click(within(confirmBox).getByRole('button', { name: 'Stop all' }));
    await waitFor(() => {
      expect(rows().filter((entry) => entry.endsWith(':running'))).toEqual([]);
    });
    // In list order (one after the other: state/tasks.test.ts).
    expect(stopCommands(scenario)).toEqual(['task_agent', 'task_bash', 'task_deploy']);
    expect(screen.queryByRole('button', { name: 'Stop all' })).toBeNull();
    // "Stop all" is gone: the focus stays in the panel (R5W-07).
    expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Tasks of this session' }));
  });

  it('with TASK_STOP_BASH off, a running shell command has no Stop and "Stop all" skips it (R5W-11)', async () => {
    flags.stopBash = false;
    const user = userEvent.setup();
    const scenario = startTasksScenario(mixedTaskSession(Date.now()));
    running = scenario;
    renderPanel();
    await waitFor(() => {
      expect(rows()).toContain('task_bash:running');
    });
    expect(menuButton('task_bash')).toBeNull();
    expect(menuButton('task_agent')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Stop all' }));
    const confirmBox = document.querySelector<HTMLElement>('[data-slot="tasks-stop-all-confirm"]');
    expect(confirmBox?.textContent).toContain('Stop all 2 running tasks?');
    if (confirmBox === null) throw new Error('no confirmation');
    await user.click(within(confirmBox).getByRole('button', { name: 'Stop all' }));
    await waitFor(() => {
      expect(stopCommands(scenario)).toEqual(['task_agent', 'task_deploy']);
    });
    await waitFor(() => {
      expect(rows()).toContain('task_deploy:finished');
    });
    expect(rows()).toContain('task_bash:running');
  });

  it('a failed stop shows a notice and keeps the row; TASK_NOT_FOUND stays silent', async () => {
    const user = userEvent.setup();
    const scenario = startTasksScenario(mixedTaskSession(Date.now()));
    running = scenario;
    scenario.host.failNext('session.stopTask', makeError('TASK_NOT_FOUND', { taskId: 'task_bash' }));
    scenario.host.failNext('session.stopTask', makeError('INTERNAL_ERROR'));
    renderPanel();
    const trigger = await stopFromMenu(user, 'task_bash', 'Watch the tests');
    await waitFor(() => {
      expect(trigger).toHaveProperty('disabled', false);
    });
    expect(clientStore.getState().notices).toEqual([]);
    await stopFromMenu(user, 'task_bash', 'Watch the tests');
    await waitFor(() => {
      expect(
        clientStore
          .getState()
          .notices.map((notice) => ('error' in notice.content ? notice.content.error.code : null)),
      ).toEqual(['INTERNAL_ERROR']);
    });
    expect(rows()).toContain('task_bash:running');
    expect(stopCommands(scenario)).toEqual(['task_bash', 'task_bash']);
  });

  it('shows the task list of the session above the tasks', async () => {
    running = startTasksScenario({ todos: sampleTodoList() });
    renderPanel();
    const section = await screen.findByRole('region', { name: 'Task list' });
    expect(within(section).getByText('1 of 3 done')).toBeTruthy();
    expect(within(section).getByText('Writing the tests')).toBeTruthy();
    expect(screen.getByText('No background tasks')).toBeTruthy();
  });
  it('WP-147: what a running task does right now, with the time of its last report; quiet after 2 min', async () => {
    const now = Date.now();
    const quiet = taskInfo('task_quiet', {
      description: 'Long migration',
      startedAt: ago(now, 10 * 60_000),
      activity: 'Running pnpm db:migrate',
      activityAt: ago(now, 3 * 60_000 + 5000),
    });
    const session = mixedTaskSession(now);
    running = startTasksScenario({ ...session, items: [...session.items, taskTool(7, quiet)] });
    renderPanel();
    const agent = within(await waitFor(() => row('task_agent')));
    const activity = agent
      .getByText('Running pnpm vitest run src/server/sync')
      .closest<HTMLElement>('[data-slot="task-activity"]');
    expect(activity?.textContent).toMatch(/^Now:Running pnpm vitest run src\/server\/sync\d+ sec ago$/);
    expect(activity?.dataset.quiet).toBeUndefined();
    const slow = row('task_quiet');
    expect(slow.querySelector<HTMLElement>('[data-slot="task-activity"]')?.dataset.quiet).toBe('true');
    expect(within(slow).getByText('No activity for 3 min')).toBeTruthy();
    // Shells report no activity: no line.
    expect(row('task_bash').querySelector('[data-slot="task-activity"]')).toBeNull();
  });

  it('WP-147: the failed rows it shows count as seen (the header drops their red chips)', async () => {
    running = startTasksScenario(mixedTaskSession(Date.now()));
    renderPanel();
    await waitFor(() => {
      expect(localStorage.getItem(STORAGE_KEYS.seenTasks)).toBe(
        JSON.stringify({ [TASKS_SESSION_KEY]: ['task_failed'] }),
      );
    });
  });

  it('WP-147: a header chip asks for a task – it scrolls into view, takes the focus and is highlighted', async () => {
    const scrolled: string[] = [];
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this.getAttribute('data-task-id') ?? '');
    });
    running = startTasksScenario(mixedTaskSession(Date.now()));
    renderPanel();
    await waitFor(() => row('task_bash'));
    expect(row('task_bash').dataset.highlighted).toBeUndefined();
    act(() => {
      focusSidePanelTask(TASKS_SESSION_KEY, 'task_bash');
    });
    await waitFor(() => {
      expect(row('task_bash').dataset.highlighted).toBe('true');
    });
    expect(row('task_bash').className).toContain('ring-2');
    expect(scrolled).toEqual(['task_bash']);
    expect(document.activeElement).toBe(row('task_bash'));
    expect(row('task_agent').dataset.highlighted).toBeUndefined();
  });

  it('WP-154: a header chip asks for a task the filter or the fold hides – both give way', async () => {
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => undefined);
    const user = userEvent.setup();
    running = startTasksScenario(mixedTaskSession(Date.now()));
    renderPanel();
    await waitFor(() => row('task_failed'));
    await user.click(screen.getByRole('button', { name: 'Finished · 3' }));
    await user.click(
      within(screen.getByRole('radiogroup', { name: 'Filter by kind' })).getByRole('radio', {
        name: /^Shells/,
      }),
    );
    expect(rows()).toEqual(['task_bash:running']);
    act(() => {
      focusSidePanelTask(TASKS_SESSION_KEY, 'task_failed');
    });
    await waitFor(() => {
      expect(row('task_failed').dataset.highlighted).toBe('true');
    });
    expect(rows()).toHaveLength(6);
    expect(document.activeElement).toBe(row('task_failed'));
  });
});
