import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey } from '@shared/common';
import type { TranscriptItem } from '@shared/model';
import { POSIX_PATHS, WIN32_PATHS } from '@shared/paths';
import { makeError } from '@shared/errors';
import {
  sampleDetail,
  sampleId,
  sampleItems,
  sampleSessionSnapshot,
  sampleSummary,
  sampleTime,
} from '@shared/samples';
import type { RunningScenario } from '@web/playground/PlaygroundScenario';
import { reportOwnAction } from '@web/shell/own-actions';
import { clientStore, resetClientStore } from '@web/state/store';
import { openedAt, sinceFacts } from './lib/since';
import { resetExpansion } from './state/expansion';
import { installResizeObserver, installScrollEvents, startTranscriptScenario } from './testing';
import { TranscriptView } from './TranscriptView';

/**
 * WP-65 – the transcript's overview parts: the card "Since you were last here" (§1.2, from the
 * session's `lastSeenAt` held at opening) and "Move to background" on a running Bash call and a
 * running subagent (§1.5).
 */

vi.setConfig({ testTimeout: 30_000 });

beforeAll(async () => {
  await import('./markdown/MarkdownRenderer');
}, 180_000);

let running: RunningScenario | null = null;
let restoreResizeObserver: (() => void) | null = null;
let restoreScrollEvents: (() => void) | null = null;

beforeEach(() => {
  restoreResizeObserver = installResizeObserver({ viewport: 2000, item: 40 });
  restoreScrollEvents = installScrollEvents();
});

afterEach(() => {
  running?.stop();
  running = null;
  resetClientStore();
  resetExpansion();
  restoreResizeObserver?.();
  restoreScrollEvents?.();
});

const ENTRY = sampleId('en', 65);
const KEY = makeSessionKey(LOCAL_HOST_ID, ENTRY);
/** Seen at second 100: everything later is new. */
const SEEN = sampleTime(100);

function prompt(id: string, order: number, at: number, text: string): TranscriptItem {
  return { ...sampleItems.userMessage(), id, order, at: sampleTime(at), text: { text, truncated: null } };
}

function edit(
  id: string,
  order: number,
  at: number,
  path: string,
  p: Partial<Extract<TranscriptItem, { kind: 'tool_call' }>> = {},
) {
  return sampleItems.toolCall({
    id,
    order,
    at: sampleTime(at),
    toolUseId: `toolu_${id}`,
    toolName: 'Edit',
    input: { file_path: path, old_string: 'a', new_string: 'b' },
    status: 'done',
    ...p,
  });
}

function turn(id: string, order: number, at: number, costUsdTurn: number | null = 0.01): TranscriptItem {
  return sampleItems.turnResult({ id, order, at: sampleTime(at), costUsdTurn });
}

function history(): TranscriptItem[] {
  return [
    prompt('u1', 1, 10, 'Old question.'),
    edit('e0', 2, 20, 'D:\\work\\old.ts'),
    turn('r1', 3, 30),
    prompt('u2', 4, 200, 'Fix the login.'),
    edit('e1', 5, 210, 'D:\\work\\src\\login.ts', {
      decision: {
        decisionId: sampleId('dc', 1),
        kind: 'permission',
        planVersion: null,
        outcome: { type: 'allowed', remember: null, acceptEdits: false },
      },
    }),
    edit('e2', 6, 220, 'D:\\work\\src\\login.ts'),
    ...[1, 2, 3, 4, 5, 6].map((n) =>
      edit(`f${String(n)}`, 6 + n, 230 + n, `D:\\work\\src\\file${String(n)}.ts`),
    ),
    turn('r2', 13, 300, 0.02),
    turn('r3', 14, 310, null),
  ];
}

describe('sinceFacts up to the opening (WP-167)', () => {
  it('later items do not count, a decision that waited then never as answered', () => {
    const waiting = edit('w', 2, 210, 'D:\\work\\w.ts', {
      status: 'awaiting_decision',
      decision: { decisionId: sampleId('dc', 7), kind: 'permission', planVersion: null, outcome: null },
    });
    const before = [turn('r1', 1, 200), waiting];
    const opened = openedAt(before);
    expect(sinceFacts(before, SEEN, WIN32_PATHS, opened)).toMatchObject({ turns: 1, open: 1, answered: 0 });
    const answered = edit('w', 2, 210, 'D:\\work\\w.ts', {
      decision: {
        decisionId: sampleId('dc', 7),
        kind: 'permission',
        planVersion: null,
        outcome: { type: 'allowed', remember: null, acceptEdits: false },
      },
    });
    const later = [turn('r1', 1, 200), answered, prompt('u9', 3, 400, 'Mine.'), turn('r9', 4, 410)];
    expect(sinceFacts(later, SEEN, WIN32_PATHS, opened)).toMatchObject({ turns: 1, open: 0, answered: 0 });
    expect(
      sinceFacts([prompt('u9', 3, 400, 'Mine.'), turn('r9', 4, 410)], SEEN, WIN32_PATHS, openedAt([])),
    ).toBeNull();
  });
});

describe('sinceFacts', () => {
  it('counts what came after lastSeenAt (turns, files once, decisions, cost, first new item)', () => {
    const facts = sinceFacts(history(), SEEN);
    expect(facts).toMatchObject({ turns: 2, answered: 1, open: 0, firstItemId: 'u2' });
    expect(facts?.costUsd).toBeCloseTo(0.02);
    expect(facts?.files).toEqual([
      'D:\\work\\src\\login.ts',
      ...[1, 2, 3, 4, 5, 6].map((n) => `D:\\work\\src\\file${String(n)}.ts`),
    ]);
  });

  it('nothing without a new turn; synthetic turns do not count; failed edits are no changes', () => {
    expect(sinceFacts(history(), sampleTime(400))).toBeNull();
    expect(
      sinceFacts(
        [
          edit('x', 1, 200, 'a.ts', { status: 'error' }),
          sampleItems.turnResult({ id: 'r', order: 2, at: sampleTime(210), synthetic: true }),
        ],
        SEEN,
      ),
    ).toBeNull();
    expect(
      sinceFacts([edit('x', 1, 200, 'a.ts', { status: 'error' }), turn('r', 2, 210)], SEEN)?.files,
    ).toEqual([]);
    expect(sinceFacts(history(), 'not a date')).toBeNull();
  });

  it('counts a file once by the rules of the host: case-insensitive on Windows, not on Linux (WP-104)', () => {
    const items = [
      edit('a', 1, 200, '/home/alice/src/A.ts'),
      edit('b', 2, 201, '/home/alice/src/a.ts'),
      edit('c', 3, 202, '/home/alice//src/a.ts'),
      turn('r', 4, 210),
    ];
    expect(sinceFacts(items, SEEN, POSIX_PATHS)?.files).toEqual([
      '/home/alice/src/A.ts',
      '/home/alice/src/a.ts',
    ]);
    expect(sinceFacts(items, SEEN, WIN32_PATHS)?.files).toEqual(['/home/alice/src/A.ts']);
  });
});

function start(items: TranscriptItem[], lastSeenAt: string | null): void {
  running = startTranscriptScenario([
    {
      snapshot: sampleSessionSnapshot({
        entryId: ENTRY,
        seq: 0,
        items,
        detail: sampleDetail({ entryId: ENTRY }),
      }),
      summary: sampleSummary({
        entryId: ENTRY,
        lastSeenAt,
        turnSummary: {
          source: 'claude',
          text: 'Login fixed; tests pass.',
          category: 'completed',
          needsAction: false,
          at: sampleTime(305),
        },
      }),
    },
  ]);
}

describe('"Since you were last here" (WP-65 §1.2)', () => {
  it('shows turns, decisions, five files + "and n more", the summary; closes', async () => {
    start(history(), SEEN);
    render(<TranscriptView sessionKey={KEY} />);
    const card = await screen.findByRole('region', { name: 'Since you were last here' });
    expect(within(card).getByText(/2 turns/)).toBeTruthy();
    expect(within(card).getByText(/1 decision answered/)).toBeTruthy();
    // Cost only for API-key profiles (like the turn footer).
    expect(within(card).queryByText(/Cost/)).toBeNull();
    const files = card.querySelector('[data-slot="since-files"]');
    expect(files?.textContent).toContain('7 changed files:');
    expect(files?.textContent).toContain('src\\login.ts');
    expect(files?.textContent).toContain('and 2 more');
    expect(files?.textContent).not.toContain('file6.ts');
    expect(within(card).getByText('Login fixed; tests pass.')).toBeTruthy();
    expect(within(card).getByRole('button', { name: 'To the first new message' })).toBeTruthy();
    await userEvent.setup().click(within(card).getByRole('button', { name: 'Close the summary' }));
    expect(screen.queryByRole('region', { name: 'Since you were last here' })).toBeNull();
  });

  it('"To the first new message" jumps and closes the card (WP-126 §1)', async () => {
    start(history(), SEEN);
    render(<TranscriptView sessionKey={KEY} />);
    const card = await screen.findByRole('region', { name: 'Since you were last here' });
    await userEvent.setup().click(within(card).getByRole('button', { name: 'To the first new message' }));
    expect(screen.queryByRole('region', { name: 'Since you were last here' })).toBeNull();
  });

  it('stands above the list in the flow and closes when the user sends something here (WP-167)', async () => {
    start(history(), SEEN);
    render(<TranscriptView sessionKey={KEY} />);
    const card = await screen.findByRole('region', { name: 'Since you were last here' });
    expect(card.className).not.toContain('absolute');
    const list = screen.getByRole('region', { name: 'Transcript' });
    expect(card.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    act(() => {
      reportOwnAction(makeSessionKey(LOCAL_HOST_ID, sampleId('en', 66)), 'message');
      reportOwnAction(KEY, 'decision');
    });
    expect(screen.queryByRole('region', { name: 'Since you were last here' })).not.toBeNull();
    act(() => {
      reportOwnAction(KEY, 'message');
    });
    expect(screen.queryByRole('region', { name: 'Since you were last here' })).toBeNull();
  });

  it('opened again: what came meanwhile counts although the kept view did not have it (WP-167)', async () => {
    start([prompt('u1', 1, 10, 'Old question.'), turn('r1', 2, 30)], SEEN);
    const first = render(<TranscriptView sessionKey={KEY} />);
    expect(await screen.findByText('Old question.')).toBeTruthy();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    first.unmount();
    // The connection unsubscribes a little later and keeps the view.
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    vi.useRealTimers();
    act(() => {
      running?.host.pushOps(ENTRY, [
        { op: 'item.upsert', item: prompt('u2', 3, 400, 'Sent elsewhere.') },
        { op: 'item.upsert', item: turn('r2', 4, 410) },
      ]);
    });
    render(<TranscriptView sessionKey={KEY} />);
    expect(await screen.findByRole('region', { name: 'Since you were last here' })).toBeTruthy();
  });

  it('a turn that ends while the transcript is open brings no card (WP-167)', async () => {
    start([prompt('u1', 1, 10, 'Old question.'), turn('r1', 2, 30)], SEEN);
    render(<TranscriptView sessionKey={KEY} />);
    expect(await screen.findByText('Old question.')).toBeTruthy();
    act(() => {
      running?.host.pushOps(ENTRY, [
        { op: 'item.upsert', item: prompt('u2', 3, 400, 'My new question.') },
        { op: 'item.upsert', item: turn('r2', 4, 410) },
      ]);
    });
    expect(await screen.findByText('My new question.')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Since you were last here' })).toBeNull();
  });

  it('the value at opening counts: a later lastSeenAt does not move the card; no card without lastSeenAt', async () => {
    start(history(), SEEN);
    const view = render(<TranscriptView sessionKey={KEY} />);
    expect(await screen.findByRole('region', { name: 'Since you were last here' })).toBeTruthy();
    act(() => {
      running?.host.patchSummary(ENTRY, { lastSeenAt: sampleTime(500) });
    });
    await waitFor(() => {
      expect(clientStore.getState().hosts[LOCAL_HOST_ID]?.summaries[ENTRY]?.lastSeenAt).toBe(sampleTime(500));
    });
    expect(screen.getByRole('region', { name: 'Since you were last here' })).toBeTruthy();
    view.unmount();
    running?.stop();
    resetClientStore();
    start(history(), null);
    render(<TranscriptView sessionKey={KEY} />);
    expect(await screen.findByText('Fix the login.')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Since you were last here' })).toBeNull();
  });
});

describe('"Move to background" (WP-65 §1.5)', () => {
  function runningItems(): TranscriptItem[] {
    return [
      prompt('u1', 1, 10, 'Run the tests.'),
      sampleItems.toolCall({
        id: 'b1',
        order: 2,
        at: sampleTime(20),
        toolUseId: 'toolu_bash',
        toolName: 'Bash',
        input: { command: 'pnpm test --watch', description: 'Run the test suite' },
        status: 'running',
        result: null,
      }),
      sampleItems.toolCall({
        id: 'a1',
        order: 3,
        at: sampleTime(21),
        toolUseId: 'toolu_agent',
        toolName: 'Agent',
        input: { description: 'Research', prompt: 'Look around', subagent_type: 'Explore' },
        status: 'running',
        result: null,
      }),
      sampleItems.toolCall({
        id: 'b2',
        order: 4,
        at: sampleTime(22),
        toolUseId: 'toolu_done',
        toolName: 'Bash',
        input: { command: 'ls' },
        status: 'done',
      }),
    ];
  }

  it('on the running Bash call and the running subagent only; sends session.backgroundTasks', async () => {
    start(runningItems(), null);
    render(<TranscriptView sessionKey={KEY} />);
    const bash = await screen.findByRole('button', { name: 'Move “Run the test suite” to the background' });
    expect(screen.getByRole('button', { name: 'Move “Research” to the background' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /to the background$/ })).toHaveLength(2);
    await userEvent.setup().click(bash);
    await waitFor(() => {
      expect(running?.host.commands.filter((cmd) => cmd.name === 'session.backgroundTasks')).toEqual([
        { name: 'session.backgroundTasks', entryId: ENTRY, toolUseId: 'toolu_bash' },
      ]);
    });
    // The fake host moves the call: the row reports `background` and drops the button.
    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: 'Move “Run the test suite” to the background' }),
      ).toBeNull();
    });
  });

  it('a refusal becomes a notice and frees the button', async () => {
    start(runningItems(), null);
    running?.host.failNext(
      'session.backgroundTasks',
      makeError('CLAUDE_CONTROL_FAILED', { method: 'backgroundTasks' }),
    );
    render(<TranscriptView sessionKey={KEY} />);
    const agent = await screen.findByRole('button', { name: 'Move “Research” to the background' });
    await userEvent.setup().click(agent);
    await waitFor(() => {
      expect(
        clientStore.getState().notices.some((notice) => notice.id === 'transcript-background-toolu_agent'),
      ).toBe(true);
    });
    expect(agent.hasAttribute('disabled')).toBe(false);
  });
});
