/**
 * fix/ablehnung-im-agenten: a tool call the CLI denied without asking. The row names who decided and when,
 * what was attempted and why, folds the text to Claude; an older top-level entry names the subagent its call
 * ran in. The Agent card shows its denials as "N blocked" – a click opens the steps with the denial row.
 */
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { makeSessionKey } from '@shared/common';
import type { TranscriptItem } from '@shared/model';
import {
  SAMPLE_IDS,
  sampleItems,
  sampleSessionSnapshot,
  sampleSummary,
  sampleSystemItems,
} from '@shared/samples';
import { setLanguage } from '@web/i18n';
import { createHostConnection, registerConnection, unregisterConnection } from '@web/state/connection';
import { FakeHost } from '@web/state/fake-host';
import { useSessionView } from '@web/state/hooks';
import { resetClientStore } from '@web/state/store';
import { createMemoryTransport } from '@web/state/transport';
import { TranscriptSettingsContext } from '../context';
import { resetExpansion } from '../state/expansion';
import { TranscriptRow } from './TranscriptRow';

const KEY = makeSessionKey('local', SAMPLE_IDS.entry);
const MESSAGE =
  'Permission for this action was denied by the Claude Code auto mode classifier. IMPORTANT: do not work around it.';

const agent = sampleItems.toolCall({
  id: 'agent:0',
  order: 1,
  toolUseId: 'toolu_agent',
  toolName: 'Agent',
  input: { description: 'Collect material', prompt: 'Download the pages.', subagent_type: 'general-purpose' },
  status: 'background',
  result: null,
});
const bash = sampleItems.toolCall({
  id: 'bash:0',
  order: 3,
  toolUseId: 'toolu_bash',
  toolName: 'Bash',
  input: { command: 'curl -A "Mozilla/5.0" https://shop.example/', description: 'Fetch the shop page' },
  status: 'denied',
  parentToolUseId: 'toolu_agent',
});
const denial = sampleSystemItems.permission_denied({
  id: 'denied-1',
  order: 4,
  toolUseId: 'toolu_bash',
  parentToolUseId: 'toolu_agent',
  reason: 'Unauthorized Access',
  message: MESSAGE,
});
/** As stored before the fix: at top level although its call ran in the subagent; no reason. */
const legacy = sampleSystemItems.permission_denied({
  id: 'denied-legacy',
  order: 5,
  toolUseId: 'toolu_bash',
  parentToolUseId: null,
  reason: null,
  reasonType: 'rule',
  message: MESSAGE,
});

function connect(items: TranscriptItem[]): void {
  const transport = createMemoryTransport();
  new FakeHost({
    transport,
    summaries: [sampleSummary()],
    sessions: [sampleSessionSnapshot({ items })],
  });
  const connection = createHostConnection({
    hostId: 'local',
    createTransport: () => transport,
    clientId: SAMPLE_IDS.client,
    unsubscribeDelayMs: 0,
    scheduleFrame: (callback) => {
      queueMicrotask(callback);
    },
  });
  registerConnection(connection);
  connection.start();
}

/** Holds the session subscription (like the transcript list) and draws the rows. */
function Rows({ ids }: { ids: readonly string[] }) {
  const view = useSessionView(KEY);
  if (view === null) return null;
  return (
    <TranscriptSettingsContext value={{ showCost: false, Row: TranscriptRow }}>
      {ids.map((id) => (
        <TranscriptRow key={id} sessionKey={KEY} itemId={id} />
      ))}
    </TranscriptSettingsContext>
  );
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

afterEach(() => {
  unregisterConnection();
  resetClientStore();
  resetExpansion();
  setLanguage('en');
});

describe('denied tool call row (fix/ablehnung-im-agenten)', () => {
  it('names who decided and when, the attempted call and the reason; the text to Claude is folded', async () => {
    connect([agent, bash, denial]);
    const user = userEvent.setup();
    const { container } = render(<Rows ids={[denial.id]} />);
    await settle();
    const row = container.querySelector<HTMLElement>('[data-slot="permission-denied"]');
    expect(row?.textContent).toContain('Blocked by auto mode: Bash');
    expect(row?.querySelector('time')?.getAttribute('dateTime')).toBe(denial.at);
    expect(row?.querySelector('[data-slot="permission-denied-call"]')?.textContent).toBe(
      'Fetch the shop page',
    );
    expect(row?.querySelector('[data-slot="permission-denied-reason"]')?.textContent).toBe(
      'Reason: Unauthorized Access',
    );
    // Nested in its Agent card: no "In the subagent …" line.
    expect(row?.querySelector('[data-slot="permission-denied-agent"]')).toBeNull();
    expect(screen.queryByText(/IMPORTANT/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Message to Claude' }));
    expect(screen.getByText(/IMPORTANT: do not work around it/)).toBeTruthy();
  });

  it('an older top-level entry names the subagent of its call; German', async () => {
    connect([agent, bash, legacy]);
    act(() => {
      setLanguage('de');
    });
    const { container } = render(<Rows ids={[legacy.id]} />);
    await settle();
    const row = container.querySelector<HTMLElement>('[data-slot="permission-denied"]');
    expect(row?.textContent).toContain('Durch eine Berechtigungsregel blockiert: Bash');
    expect(row?.querySelector('[data-slot="permission-denied-agent"]')?.textContent).toBe(
      'Im Subagenten „Collect material“',
    );
    expect(row?.querySelector('[data-slot="permission-denied-reason"]')).toBeNull();
  });

  it('without its call loaded: title and reason only', async () => {
    connect([denial]);
    const { container } = render(<Rows ids={[denial.id]} />);
    await settle();
    const row = container.querySelector<HTMLElement>('[data-slot="permission-denied"]');
    expect(row?.textContent).toContain('Blocked by auto mode: Bash');
    expect(row?.querySelector('[data-slot="permission-denied-call"]')).toBeNull();
    expect(row?.querySelector('[data-slot="permission-denied-agent"]')).toBeNull();
  });
});

describe('Agent card – blocked marker (fix/ablehnung-im-agenten)', () => {
  it('"1 blocked" in the head while the steps are closed; a click opens them with the denial row', async () => {
    connect([agent, bash, denial]);
    const user = userEvent.setup();
    const { container } = render(<Rows ids={[agent.id]} />);
    await settle();
    const marker = screen.getByRole('button', { name: 'Show the blocked action' });
    expect(marker.textContent).toBe('1 blocked');
    expect(container.querySelector('[data-slot="agent-steps"]')).toBeNull();
    await user.click(marker);
    await settle();
    expect(
      container.querySelector('[data-slot="agent-steps"] [data-slot="permission-denied"]'),
    ).not.toBeNull();
  });

  it('no marker without denials', async () => {
    connect([agent, { ...bash, status: 'done' }]);
    render(<Rows ids={[agent.id]} />);
    await settle();
    expect(screen.queryByRole('button', { name: /blocked/ })).toBeNull();
  });
});
