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

  it('merges background tasks and task tool calls; finished ones stay 10 minutes, ambient ones never show', async () => {
    running = startTasksScenario(mixedTaskSession(Date.now()));
    renderPanel();
    await waitFor(() => {
      // WP-147: failed rows first.
      expect(rows()).toEqual([
        'task_failed:finished',
        'task_agent:running',
        'task_bash:running',
        'task_deploy:running',
        'task_done:finished',
      ]);
    });
    expect(screen.getByText('3 running · 2 finished recently')).toBeTruthy();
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
    expect(within(row('task_deploy')).getByText('Workflow')).toBeTruthy();
    // Finished: greyed out, status instead of Stop; WP-147: a failed one stays clear in a red frame.
    expect(row('task_done').className).toContain('opacity-60');
    expect(within(row('task_done')).getByText(/^Runtime 9\.4 s/)).toBeTruthy();
    expect(row('task_failed').className).not.toContain('opacity-60');
    expect(row('task_failed').className).toContain('border-destructive/45');
    expect(row('task_failed').dataset.failed).toBe('true');
    expect(within(row('task_failed')).getByText(/^Failed at /)).toBeTruthy();
    expect(within(row('task_failed')).queryByRole('button', { name: /^Stop “/ })).toBeNull();
    // Every running task can be stopped – Bash too (TASK_STOP_BASH).
    for (const id of ['task_agent', 'task_bash', 'task_deploy']) {
      expect(within(row(id)).getByRole('button', { name: /^Stop “/ })).toBeTruthy();
    }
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

  it('a finished task disappears 10 minutes after its end (clock)', async () => {
    const now = Date.now();
    running = startTasksScenario(mixedTaskSession(now));
    renderPanel();
    await waitFor(() => {
      expect(rows()).toContain('task_done:finished');
    });
    // task_done ended 2 minutes ago, task_failed 1 minute ago.
    vi.setSystemTime(now + 8.5 * 60_000);
    refreshClock();
    await waitFor(() => {
      expect(rows()).not.toContain('task_done:finished');
    });
    expect(rows()).toContain('task_failed:finished');
  });

  it('Stop stops one task (session.stopTask); the row turns finished', async () => {
    const user = userEvent.setup();
    const scenario = startTasksScenario(mixedTaskSession(Date.now()));
    running = scenario;
    renderPanel();
    const stop = await within(await waitFor(() => row('task_agent'))).findByRole('button', {
      name: 'Stop “Review the sync tests”',
    });
    await user.click(stop);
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
    expect(within(row('task_bash')).queryByRole('button')).toBeNull();
    expect(
      within(row('task_agent')).getByRole('button', { name: 'Stop “Review the sync tests”' }),
    ).toBeTruthy();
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
    const stop = await within(await waitFor(() => row('task_bash'))).findByRole('button', {
      name: 'Stop “pnpm test --watch”',
    });
    await user.click(stop);
    await waitFor(() => {
      expect(stop).toHaveProperty('disabled', false);
    });
    expect(clientStore.getState().notices).toEqual([]);
    await user.click(stop);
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
});
