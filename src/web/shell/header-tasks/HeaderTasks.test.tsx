import { act, cleanup, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey, type EntryId } from '@shared/common';
import type { BackgroundTask, TaskInfo, TranscriptItem } from '@shared/model';
import {
  sampleDetail,
  sampleId,
  sampleItems,
  sampleSessionSnapshot,
  sampleSummary,
  sampleSystemItems,
} from '@shared/samples';
import { startScenario, type RunningScenario } from '@web/playground/PlaygroundScenario';
import { refreshClock } from '@web/state/clock';
import { resetClientStore } from '@web/state/store';
import { markTasksSeen, resetSeenTasksForTests } from '@web/state/task-seen';
import { TooltipProvider } from '@web/ui/tooltip';
import { registerShellRequestHandler, type ShellRequestOf } from '../requests';
import { resetSidePanelState, useSidePanelTaskFocus } from '../side-panel/state';
import { HeaderTasks } from './HeaderTasks';

/** WP-147: the task chips of the session header – order, details card, "+N", pill, actions. */

const ENTRY: EntryId = sampleId('en', 552);
const KEY = makeSessionKey(LOCAL_HOST_ID, ENTRY);
const MINUTE = 60_000;

vi.setConfig({ testTimeout: 30_000 });

let running: RunningScenario | null = null;
const cleanups: (() => void)[] = [];

afterEach(() => {
  cleanup();
  for (const done of cleanups.splice(0)) done();
  running?.stop();
  running = null;
  resetClientStore();
  resetSeenTasksForTests();
  resetSidePanelState();
  vi.restoreAllMocks();
  refreshClock();
});

const ago = (now: number, ms: number) => new Date(now - ms).toISOString();

function info(taskId: string, patch: Partial<TaskInfo> = {}): TaskInfo {
  return {
    taskId,
    taskType: 'local_agent',
    status: 'running',
    description: taskId,
    subagentType: null,
    isBackgrounded: true,
    summary: null,
    usage: null,
    startedAt: null,
    endedAt: null,
    outputFile: null,
    activity: null,
    activityAt: null,
    ...patch,
  };
}

function background(taskId: string, patch: Partial<BackgroundTask> = {}): BackgroundTask {
  return {
    taskId,
    taskType: 'local_agent',
    description: taskId,
    subagentType: null,
    parentTaskId: null,
    ambient: false,
    ...patch,
  };
}

/** Two running agents (one with a current step), a shell, a failed workflow. */
function session(now: number): { items: TranscriptItem[]; backgroundTasks: BackgroundTask[] } {
  const review = info('task_review', {
    description: 'Review the sync tests',
    subagentType: 'Explore',
    startedAt: ago(now, 3 * MINUTE),
    usage: { totalTokens: 18_200, toolUses: 9, durationMs: 0 },
    summary: 'Read 4 of 7 test files',
    activity: 'Running pnpm vitest run src/server/sync',
    activityAt: ago(now, 12_000),
  });
  const notes = info('task_notes', { description: 'Write the migration notes', startedAt: ago(now, MINUTE) });
  const failed = info('task_nightly', {
    taskType: 'local_workflow',
    description: 'Nightly checks',
    status: 'failed',
    startedAt: ago(now, 5 * MINUTE),
    endedAt: ago(now, MINUTE),
  });
  return {
    items: [
      sampleItems.userMessage({ id: 'px:header:prompt', order: 1 }),
      ...[review, notes].map((task, index) =>
        sampleItems.toolCall({
          id: `msg_${task.taskId}:0`,
          messageId: `msg_${task.taskId}`,
          order: index + 2,
          toolUseId: `toolu_${task.taskId}`,
          toolName: 'Agent',
          status: 'background',
          result: null,
          task,
        }),
      ),
      sampleSystemItems.task_notification({ id: 'note_nightly', order: 4, task: failed }),
    ],
    backgroundTasks: [
      background('task_review', { subagentType: 'Explore' }),
      background('task_notes'),
      background('task_watch', { taskType: 'local_bash', description: 'pnpm test --watch' }),
    ],
  };
}

async function start(): Promise<RunningScenario> {
  running = startScenario('empty', { select: null });
  const { items, backgroundTasks } = session(Date.now());
  running.host.addSession(
    sampleSessionSnapshot({
      entryId: ENTRY,
      seq: 0,
      items,
      detail: sampleDetail({ entryId: ENTRY, backgroundTasks }),
    }),
  );
  running.host.upsertSummary(sampleSummary({ entryId: ENTRY, title: 'Tasks' }));
  render(
    <TooltipProvider>
      <HeaderTasks sessionKey={KEY} />
    </TooltipProvider>,
  );
  await waitFor(() => {
    expect(document.querySelector('[data-slot="header-tasks-group"]')).not.toBeNull();
  });
  return running;
}

function chips(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[data-slot="header-task"]')];
}

function chip(taskId: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-slot="header-task"][data-task-id="${taskId}"]`);
  if (element === null) throw new Error(`no chip ${taskId}`);
  return element;
}

/**
 * happy-dom does not lay out: the zone is `zone` px wide, each chip of the measuring copy 100 px,
 * "+N" 30 px, the pill 60 px (gap 0 – no computed styles).
 */
function layout(zone: number): void {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const kind = this.getAttribute('data-measure');
    const slot = this.getAttribute('data-slot');
    const width =
      slot === 'header-tasks'
        ? zone
        : kind === 'chip'
          ? 100
          : kind === 'more'
            ? 30
            : kind === 'pill'
              ? 60
              : 0;
    return new DOMRect(0, 0, width, 24);
  });
}

function captureSidePanel(): ShellRequestOf<'sidePanel'>[] {
  const requests: ShellRequestOf<'sidePanel'>[] = [];
  cleanups.push(
    registerShellRequestHandler('sidePanel', (request) => {
      requests.push(request);
      return true;
    }),
  );
  return requests;
}

describe('HeaderTasks (WP-147)', () => {
  it('the failed task first (red), then the running ones; names say what a click does', async () => {
    await start();
    expect(
      chips().map((element) => `${element.dataset.taskId ?? ''}:${element.dataset.state ?? ''}`),
    ).toEqual(['task_nightly:failed', 'task_review:running', 'task_notes:running', 'task_watch:running']);
    expect(chip('task_nightly').getAttribute('aria-label')).toBe(
      'Workflow “Nightly checks” failed – show in the task panel',
    );
    expect(chip('task_review').getAttribute('aria-label')).toBe(
      'Agent “Review the sync tests”, running – show in the task panel',
    );
    expect(chip('task_watch').getAttribute('aria-label')).toBe(
      'Shell “pnpm test --watch”, running – show in the task panel',
    );
    // The runtime as a clock, as wide as "00:00" from the start.
    expect(chip('task_review').textContent).toMatch(/Review the sync tests00:00[23]:\d\d$/);
    expect(screen.getByRole('group', { name: 'Tasks of this session' })).toBeTruthy();
  });

  it('a failure seen in the task panel leaves the header', async () => {
    markTasksSeen(KEY, ['task_nightly']);
    await start();
    expect(chips().map((element) => element.dataset.taskId)).toEqual([
      'task_review',
      'task_notes',
      'task_watch',
    ]);
  });

  it('a click shows the task in the task panel (tab request and focus)', async () => {
    const requests = captureSidePanel();
    await start();
    const focus = renderHook(() => useSidePanelTaskFocus(KEY));
    await userEvent.setup().click(chip('task_notes'));
    expect(requests).toEqual([{ kind: 'sidePanel', sessionKey: KEY, tab: 'tasks' }]);
    expect(focus.result.current).toEqual({ taskId: 'task_notes', revision: 1 });
  });

  it('hover: the details card with the current step, its time and "Transcript" – no Stop (WP-155)', async () => {
    await start();
    const user = userEvent.setup();
    await user.hover(chip('task_review'));
    const card = await screen.findByText('Running pnpm vitest run src/server/sync');
    const details = card.closest<HTMLElement>('[data-slot="header-task-card"]');
    if (details === null) throw new Error('no card');
    const view = within(details);
    expect(view.getByText('Explore')).toBeTruthy();
    expect(view.getByText('18.2K tokens')).toBeTruthy();
    expect(view.getByText('9 tool uses')).toBeTruthy();
    expect(view.getByText(/^\d+ sec ago$/)).toBeTruthy();
    expect(view.getByText('Read 4 of 7 test files')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Open the transcript of “Review the sync tests”' })).toBeTruthy();
    // A stray click on a card that opens on hover must not end a task: Stop is in the task panel.
    expect(view.queryByRole('button', { name: /^Stop/ })).toBeNull();
  });

  it('what does not fit goes behind "+N" – a list of all tasks with "Open the task panel"', async () => {
    layout(230);
    const requests = captureSidePanel();
    await start();
    // 2 × 100 px + "+N" (30 px) = 230 px.
    expect(chips().map((element) => element.dataset.taskId)).toEqual(['task_nightly', 'task_review']);
    const more = screen.getByRole('button', { name: '2 more tasks – show all' });
    expect(more.textContent).toBe('+2');
    const user = userEvent.setup();
    await user.click(more);
    const list = await screen.findByRole('list', { name: 'Running and failed tasks' });
    expect(
      [...list.querySelectorAll<HTMLElement>('[data-slot="header-task-row"]')].map(
        (row) => row.dataset.taskId,
      ),
    ).toEqual(['task_nightly', 'task_review', 'task_notes', 'task_watch']);
    // Named like the chips – no ticking runtime in the name.
    expect(
      within(list).getByRole('button', {
        name: 'Shell “pnpm test --watch”, running – show in the task panel',
      }),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Open the task panel' }));
    expect(requests).toEqual([{ kind: 'sidePanel', sessionKey: KEY, tab: 'tasks' }]);
  });

  it('not even one chip fits: the counter pill (the zone keeps its width)', async () => {
    layout(80);
    await start();
    expect(chips()).toHaveLength(0);
    const pill = screen.getByRole('button', { name: 'Tasks: 2 agents, 1 shell, and 1 failed – show all' });
    expect(
      [...pill.querySelectorAll<HTMLElement>('[data-group]')].map((part) => [
        part.dataset.group,
        part.textContent,
      ]),
    ).toEqual([
      ['agents', '2'],
      ['shells', '1'],
      ['failed', '1'],
    ]);
    const zone = document.querySelector<HTMLElement>('[data-slot="header-tasks"]');
    expect(zone?.style.minWidth).toBe('60px');
    // It claims the width of all four chips; shrinks after the paths, before the title.
    expect(zone?.style.flex).toBe('1 100000 400px');
  });

  it('the session line follows the group of chips, outside it', async () => {
    running = startScenario('empty', { select: null });
    const { items, backgroundTasks } = session(Date.now());
    running.host.addSession(
      sampleSessionSnapshot({
        entryId: ENTRY,
        seq: 0,
        items,
        detail: sampleDetail({ entryId: ENTRY, backgroundTasks }),
      }),
    );
    running.host.upsertSummary(sampleSummary({ entryId: ENTRY, title: 'Tasks' }));
    render(
      <TooltipProvider>
        <HeaderTasks sessionKey={KEY}>
          <span data-testid="line" />
        </HeaderTasks>
      </TooltipProvider>,
    );
    const group = await screen.findByRole('group', { name: 'Tasks of this session' });
    expect(group.contains(screen.getByTestId('line'))).toBe(false);
    expect(group.nextElementSibling).toBe(screen.getByTestId('line'));
  });

  it('nothing runs: no group, only the children (the session line)', () => {
    running = startScenario('empty', { select: null });
    render(
      <TooltipProvider>
        <HeaderTasks sessionKey={KEY}>
          <span data-testid="line" />
        </HeaderTasks>
      </TooltipProvider>,
    );
    act(() => {
      refreshClock();
    });
    expect(screen.queryByRole('group')).toBeNull();
    expect(screen.getByTestId('line')).toBeTruthy();
    expect(chips()).toHaveLength(0);
  });

  it('WP-167: the session line claims its room before the paths of the header get theirs', () => {
    running = startScenario('empty', { select: null });
    render(
      <TooltipProvider>
        <HeaderTasks sessionKey={KEY} childrenBasis="min(18rem, 20ch)">
          <span data-testid="line" />
        </HeaderTasks>
      </TooltipProvider>,
    );
    const zone = document.querySelector<HTMLElement>('[data-slot="header-tasks"]');
    expect(zone?.style.getPropertyValue('--line-basis')).toBe('min(18rem, 20ch)');
    expect(zone?.className).toContain('@3xl/bar:[flex:1_100000_var(--line-basis)]');
  });
});
