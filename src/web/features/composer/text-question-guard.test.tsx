import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIMITS } from '@shared/common';
import { makeError } from '@shared/errors';
import type { HostState, SlashCommandInfo } from '@shared/model';
import { sampleItems, sampleTextQuestion, sampleUuid } from '@shared/samples';
import { textQuestionIdOf, type TextQuestion } from '@shared/text-questions';
import { subscribeOwnActions, type OwnAction } from '@web/shell/own-actions';
import { registerShellRequestHandler } from '@web/shell/requests';
import { resetClientStore } from '@web/state/store';
import { DecisionBar } from '../decisions/DecisionBar';
import { DEMO_ENTRIES, demoHostState, type DemoEntry } from '../decisions/lib/demo-data';
import { renderWithHost, type Harness } from '../decisions/lib/testing';
import { resetDecisionBarState } from '../decisions/state/bar-store';
import { Composer } from './Composer';
import { resetAttachments } from './state/attachments';
import { resetDraftStore } from './state/drafts';
import { resetTextQuestionAnswers } from './text-questions/state';

/** WP-159/WP-166 (ADR-328): sending next to the card – the guard asks only when written answers would be lost. */

// UI tests with many key strokes (docs/wp/FLAKES.md): keep a margin under parallel load.
vi.setConfig({ testTimeout: 60_000 });

let harness: Harness | null = null;
const removers: (() => void)[] = [];

afterEach(() => {
  harness?.stop();
  harness = null;
  for (const remove of removers.splice(0)) remove();
  resetClientStore();
  resetDecisionBarState();
  resetDraftStore();
  resetAttachments();
  resetTextQuestionAnswers();
  localStorage.clear();
});

const ITEM = 'it_answer_with_questions';

const COMMANDS: SlashCommandInfo[] = [
  {
    name: 'compact',
    description: 'Clear conversation history but keep a summary in context',
    argumentHint: '<optional custom summarization instructions>',
    aliases: [],
    builtin: true,
  },
];

function withFeature(): HostState {
  const base = demoHostState();
  return { ...base, features: { ...base.features, textQuestions: true } };
}

function question(number: number, p: Partial<TextQuestion> = {}): TextQuestion {
  return sampleTextQuestion({
    id: textQuestionIdOf(ITEM, number),
    number,
    itemId: ITEM,
    text: `Question ${String(number)}?`,
    context: '',
    section: null,
    ...p,
  });
}

async function start(
  entry: DemoEntry,
  questions: readonly TextQuestion[],
  options: { hostState?: HostState } = {},
): Promise<Harness> {
  const h = renderWithHost(
    (key) => (
      <>
        <DecisionBar sessionKey={key(entry)} />
        <Composer sessionKey={key(entry)} />
      </>
    ),
    { entries: [entry], hostState: options.hostState ?? withFeature() },
  );
  harness = h;
  await screen.findByRole('button', { name: 'Model: Haiku' });
  act(() => {
    h.host.pushOps(DEMO_ENTRIES[entry], [
      { op: 'detail.patch', patch: { commands: COMMANDS } },
      {
        op: 'item.upsert',
        item: sampleItems.assistantText({ id: ITEM, order: 10_000, text: 'Answer with questions?' }),
      },
    ]);
    h.host.setTextQuestions(DEMO_ENTRIES[entry], questions);
  });
  // The card is a lazy chunk: once it shows, the guard's chunk is on its way too.
  await screen.findByRole('region', { name: /^Questions in text/ });
  return h;
}

function textbox(): HTMLTextAreaElement {
  return screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message to Claude' });
}

async function guard(): Promise<HTMLElement> {
  const element = await waitFor(() => {
    const found = document.querySelector<HTMLElement>('[data-slot="text-questions-guard"]');
    if (found === null) throw new Error('no send guard');
    return found;
  });
  return element;
}

function noGuard(): boolean {
  return document.querySelector('[data-slot="text-questions-guard-popover"]') === null;
}

function prompts(h: Harness) {
  return h.commands('session.sendPrompt').map((cmd) => ({
    text: cmd.prompt.text,
    priority: cmd.priority,
    ids: cmd.textQuestionIds ?? null,
  }));
}

function handleExit(): string[] {
  const seen: string[] = [];
  removers.push(
    registerShellRequestHandler('session.exit', (request) => {
      seen.push(request.sessionKey);
      return true;
    }),
  );
  return seen;
}

describe('sending with questions in text (WP-166)', () => {
  it('open questions hold nothing back: Enter sends the message as it is', async () => {
    const h = await start('idle', [question(1), question(2)]);
    const user = userEvent.setup();
    expect(textbox().placeholder).toBe('Message Claude… (↑ to answer the questions)');
    await user.type(textbox(), 'hello{Enter}');
    await waitFor(() => {
      expect(prompts(h)).toEqual([{ text: 'hello', priority: 'next', ids: null }]);
    });
    expect(noGuard()).toBe(true);
  });

  it('partly answered: one message with the answers and the text as "Also", without a question', async () => {
    const seen: OwnAction[] = [];
    removers.push(subscribeOwnActions((action) => seen.push(action)));
    const h = await start('idle', [question(1, { answer: 'Yes' }), question(2)]);
    const user = userEvent.setup();
    await user.type(textbox(), 'hello');
    // The button says that the answers go along.
    expect(screen.getByRole('button', { name: 'Send with 1 answer' })).toBeTruthy();
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(prompts(h)).toEqual([
        {
          text: [
            'Answers to your questions:',
            '',
            '1. > Question 1?',
            '   Yes',
            '',
            'Not answered yet:',
            '2. > Question 2?',
            '',
            'Also:',
            'hello',
          ].join('\n'),
          priority: 'next',
          ids: [question(1).id],
        },
      ]);
    });
    expect(noGuard()).toBe(true);
    expect(seen).toEqual([{ sessionKey: h.key('idle'), kind: 'message', decisionIds: [] }]);
  });

  it('an empty field: Enter or the button sends just the answers; without answers nothing', async () => {
    const h = await start('idle', [question(1)]);
    const user = userEvent.setup();
    await user.click(textbox());
    await user.keyboard('{Enter}');
    expect(prompts(h)).toEqual([]);
    act(() => {
      h.host.setTextQuestions(DEMO_ENTRIES.idle, [question(1, { answer: 'Yes' })]);
    });
    expect(textbox().placeholder).toBe('Anything else? (Enter sends your answers)');
    // A held Enter never sends.
    fireEvent.keyDown(textbox(), { key: 'Enter', repeat: true });
    expect(prompts(h)).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Send with 1 answer' }));
    await waitFor(() => {
      expect(prompts(h)).toEqual([
        {
          text: 'Answers to your questions:\n\n1. > Question 1?\n   Yes',
          priority: 'next',
          ids: [question(1).id],
        },
      ]);
    });
  });

  it('↑ in the empty field goes to the first open question', async () => {
    await start('idle', [question(1, { answer: 'Yes' }), question(2)]);
    const user = userEvent.setup();
    await user.type(textbox(), 'x{ArrowUp}');
    expect(document.activeElement).toBe(textbox());
    await user.clear(textbox());
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(
      screen.getByRole('textbox', { name: 'Answer to question 2: Question 2?' }),
    );
  });

  it('message and answers too long together: the guard offers the message alone', async () => {
    const long = 'a'.repeat(LIMITS.answerChars);
    const h = await start(
      'idle',
      Array.from({ length: 21 }, (_, index) => question(index + 1, { answer: long })),
    );
    const user = userEvent.setup();
    await user.type(textbox(), 'hello{Enter}');
    const popover = await guard();
    expect(popover.getAttribute('data-variant')).toBe('tooLong');
    expect(prompts(h)).toEqual([]);
    await user.click(within(popover).getByRole('button', { name: 'Send anyway' }));
    await waitFor(() => {
      expect(prompts(h)).toEqual([{ text: 'hello', priority: 'next', ids: null }]);
    });
  });

  it('everything answered: the message goes with the answers, without a question', async () => {
    const h = await start('idle', [question(1, { answer: 'Yes' }), question(2, { answer: 'No' })]);
    const user = userEvent.setup();
    await user.type(textbox(), 'go on{Enter}');
    await waitFor(() => {
      expect(prompts(h)).toEqual([
        {
          text: [
            'Answers to your questions:',
            '',
            '1. > Question 1?',
            '   Yes',
            '',
            '2. > Question 2?',
            '   No',
            '',
            'Also:',
            'go on',
          ].join('\n'),
          priority: 'next',
          ids: [question(1).id, question(2).id],
        },
      ]);
    });
    expect(noGuard()).toBe(true);
  });

  it('answers already queued do not count: the message goes as it is', async () => {
    const h = await start('idle', [question(1, { answer: 'Yes', pendingPrompt: sampleUuid(4) })]);
    const user = userEvent.setup();
    await user.type(textbox(), 'thanks{Enter}');
    await waitFor(() => {
      expect(prompts(h)).toEqual([{ text: 'thanks', priority: 'next', ids: null }]);
    });
    expect(noGuard()).toBe(true);
  });

  it('a command is never mixed in: "Send answers first" sends them, then the command', async () => {
    const h = await start('idle', [question(1, { answer: 'Yes' }), question(2, { answer: 'No' })]);
    const user = userEvent.setup();
    await user.type(textbox(), '/compact keep the plan');
    await user.keyboard('{Escape}');
    await user.keyboard('{Enter}');
    const popover = await guard();
    expect(popover.getAttribute('data-variant')).toBe('command');
    expect(h.commands('session.sendPrompt')).toEqual([]);
    await user.click(within(popover).getByRole('button', { name: 'Send answers first' }));
    await waitFor(() => {
      expect(prompts(h)).toEqual([
        {
          text: 'Answers to your questions:\n\n1. > Question 1?\n   Yes\n\n2. > Question 2?\n   No',
          priority: 'next',
          ids: [question(1).id, question(2).id],
        },
        { text: '/compact keep the plan', priority: 'next', ids: null },
      ]);
    });
  });

  it('WP-167: "Compact now" asks like a typed /compact; the draft stays', async () => {
    const h = await start('idle', [question(1, { answer: 'Yes' })]);
    const user = userEvent.setup();
    await user.type(textbox(), 'my draft');
    await user.click(screen.getByRole('button', { name: /^Context .* show details$/ }));
    await user.click(await screen.findByRole('button', { name: 'Compact now' }));
    const popover = await guard();
    expect(popover.getAttribute('data-variant')).toBe('command');
    expect(prompts(h)).toEqual([]);
    await user.click(within(popover).getByRole('button', { name: 'Send anyway' }));
    await waitFor(() => {
      expect(prompts(h)).toEqual([{ text: '/compact', priority: 'next', ids: null }]);
    });
    expect(noGuard()).toBe(true);
    expect(textbox().value).toBe('my draft');
    expect(document.activeElement).toBe(textbox());
  });

  it('WP-167: without written answers "Compact now" sends at once, the focus is in the field', async () => {
    const h = await start('idle', [question(1)]);
    const user = userEvent.setup();
    await user.type(textbox(), 'my draft');
    await user.click(screen.getByRole('button', { name: /^Context .* show details$/ }));
    await user.click(await screen.findByRole('button', { name: 'Compact now' }));
    await waitFor(() => {
      expect(prompts(h)).toEqual([{ text: '/compact', priority: 'next', ids: null }]);
    });
    expect(textbox().value).toBe('my draft');
    expect(document.activeElement).toBe(textbox());
  });

  it('WP-167: after "Send anyway", "Send answers first" and "Archive" the focus is in the field', async () => {
    const h = await start('idle', [question(1, { answer: 'Yes' })]);
    handleExit();
    const user = userEvent.setup();
    for (const [text, choice] of [
      ['/quit ', 'Archive'],
      ['/plan a', 'Send anyway'],
      ['/plan b', 'Send answers first'],
    ] as const) {
      // Sent ones are gone: each round starts with a written answer.
      act(() => {
        h.host.setTextQuestions(DEMO_ENTRIES.idle, [question(1, { answer: 'Yes' })]);
      });
      await user.clear(textbox());
      await user.type(textbox(), `${text}{Enter}`);
      await user.click(within(await guard()).getByRole('button', { name: choice }));
      await waitFor(() => {
        expect(noGuard()).toBe(true);
        expect(document.activeElement).toBe(textbox());
      });
      await waitFor(() => {
        expect(textbox().value).toBe('');
      });
    }
    expect(prompts(h).map((prompt) => prompt.text)).toEqual([
      'a',
      'Answers to your questions:\n\n1. > Question 1?\n   Yes',
      'b',
    ]);
  });

  it('"Send now" keeps the priority and does not ask', async () => {
    const h = await start('working', [question(1)]);
    const user = userEvent.setup();
    await user.type(textbox(), 'urgent');
    await user.click(screen.getByRole('button', { name: 'Send now' }));
    await waitFor(() => {
      expect(prompts(h)).toEqual([{ text: 'urgent', priority: 'now', ids: null }]);
    });
    expect(noGuard()).toBe(true);
  });

  it('open questions without answers: /exit and commands go straight through', async () => {
    const h = await start('idle', [question(1)]);
    const exits = handleExit();
    const user = userEvent.setup();
    await user.type(textbox(), '/quit {Enter}');
    await waitFor(() => {
      expect(exits).toEqual([h.key('idle')]);
    });
    await user.clear(textbox());
    await user.type(textbox(), '/compact now');
    await user.keyboard('{Escape}{Enter}');
    await waitFor(() => {
      expect(prompts(h)).toEqual([{ text: '/compact now', priority: 'next', ids: null }]);
    });
    expect(noGuard()).toBe(true);
  });

  it('/exit from the menu and /quit ask while written answers wait; "Archive" ends the session', async () => {
    const h = await start('idle', [question(1, { answer: 'Yes' })]);
    const exits = handleExit();
    const user = userEvent.setup();
    await user.type(textbox(), '/exit');
    await screen.findByRole('listbox', { name: 'Commands' });
    await user.keyboard('{Enter}');
    let popover = await guard();
    expect(popover.getAttribute('data-variant')).toBe('exit');
    expect(within(popover).getByText('1 answer to questions in text not sent yet')).toBeTruthy();
    expect(exits).toEqual([]);
    expect(document.activeElement).toBe(within(popover).getByRole('button', { name: 'Archive' }));
    await user.keyboard('{Escape}');
    expect(noGuard()).toBe(true);
    expect(document.activeElement).toBe(textbox());
    await user.clear(textbox());
    await user.type(textbox(), '/quit {Enter}');
    popover = await guard();
    await user.click(within(popover).getByRole('button', { name: 'Archive' }));
    await waitFor(() => {
      expect(exits).toEqual([h.key('idle')]);
    });
  });

  it('/plan <text> asks before the mode switches – and only once', async () => {
    const h = await start('idle', [question(1, { answer: 'Yes' })]);
    const user = userEvent.setup();
    await user.type(textbox(), '/plan write the tests first{Enter}');
    const popover = await guard();
    expect(popover.getAttribute('data-variant')).toBe('command');
    expect(h.commands('session.setPermissionMode')).toEqual([]);
    await user.click(within(popover).getByRole('button', { name: 'Send anyway' }));
    await waitFor(() => {
      expect(prompts(h)).toEqual([{ text: 'write the tests first', priority: 'next', ids: null }]);
    });
    expect(h.commands('session.setPermissionMode').map((cmd) => cmd.mode)).toEqual(['plan']);
    expect(noGuard()).toBe(true);
  });

  it('a held Enter (key repeat) never picks a choice; "Review answers" leaves the text', async () => {
    const h = await start('idle', [question(1, { answer: 'Yes' }), question(2)]);
    const user = userEvent.setup();
    await user.type(textbox(), '/plan more{Enter}');
    const popover = await guard();
    const first = within(popover).getByRole('button', { name: 'Send answers first' });
    expect(document.activeElement).toBe(first);
    expect(fireEvent.keyDown(first, { key: 'Enter', repeat: true })).toBe(false);
    expect(fireEvent.keyDown(first, { key: 'Enter' })).toBe(true);
    expect(h.commands('session.sendPrompt')).toEqual([]);
    await user.click(within(popover).getByRole('button', { name: 'Review answers' }));
    expect(noGuard()).toBe(true);
    expect(document.activeElement).toBe(
      screen.getByRole('textbox', { name: 'Answer to question 2: Question 2?' }),
    );
    expect(textbox().value).toBe('/plan more');
  });

  it('a failure in the guard shows there (role="alert"); a failed message comes back', async () => {
    const h = await start('idle', [question(1, { answer: 'Yes' }), question(2)]);
    const user = userEvent.setup();
    h.host.failNext('session.sendPrompt', makeError('SESSION_BUSY'));
    await user.type(textbox(), 'hello{Enter}');
    await waitFor(() => {
      expect(h.commands('session.sendPrompt')).toHaveLength(1);
      expect(textbox().value).toBe('hello');
    });
    // Not shown as "sent (queued)".
    expect(screen.queryByText('sent (queued)')).toBeNull();
    await user.clear(textbox());
    await user.type(textbox(), '/plan more{Enter}');
    const popover = await guard();
    h.host.failNext('session.sendPrompt', makeError('SESSION_BUSY'));
    await user.click(within(popover).getByRole('button', { name: 'Send answers first' }));
    expect((await within(popover).findByRole('alert')).textContent).toContain('Not sent');
    expect(textbox().value).toBe('/plan more');
  });

  it('a decision answered from the field is an own action, without a question', async () => {
    const seen: OwnAction[] = [];
    removers.push(subscribeOwnActions((action) => seen.push(action)));
    const h = await start('question', [question(1)]);
    const user = userEvent.setup();
    await user.type(textbox(), 'the second one{Enter}');
    await waitFor(() => {
      expect(h.commands('decision.respond')).toHaveLength(1);
    });
    const decisionId = h.commands('decision.respond')[0]?.decisionId;
    await waitFor(() => {
      expect(seen).toEqual([{ sessionKey: h.key('question'), kind: 'decision', decisionIds: [decisionId] }]);
    });
    expect(noGuard()).toBe(true);
  });

  it('without the host feature nothing asks', async () => {
    const h = renderWithHost((key) => <Composer sessionKey={key('idle')} />, {
      entries: ['idle'],
      hostState: demoHostState(),
    });
    harness = h;
    await screen.findByRole('button', { name: 'Model: Haiku' });
    act(() => {
      h.host.setTextQuestions(DEMO_ENTRIES.idle, [question(1)]);
    });
    const user = userEvent.setup();
    await user.type(textbox(), 'hello{Enter}');
    await waitFor(() => {
      expect(prompts(h)).toEqual([{ text: 'hello', priority: 'next', ids: null }]);
    });
    expect(noGuard()).toBe(true);
  });
});
