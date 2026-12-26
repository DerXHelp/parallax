import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIMITS } from '@shared/common';
import type { HostState } from '@shared/model';
import { sampleItems, sampleSummary, sampleTextQuestion, sampleTime, sampleUuid } from '@shared/samples';
import { textQuestionIdOf, type TextQuestion } from '@shared/text-questions';
import { subscribeOwnActions, type OwnAction } from '@web/shell/own-actions';
import { registerShellRequestHandler } from '@web/shell/requests';
import { focusTextQuestion } from '@web/shell/text-question-focus';
import { resetClientStore } from '@web/state/store';
import { DecisionBar } from '../../decisions/DecisionBar';
import { DEMO_ENTRIES, demoHostState, type DemoEntry } from '../../decisions/lib/demo-data';
import { renderWithHost, type Harness } from '../../decisions/lib/testing';
import { resetDecisionBarState } from '../../decisions/state/bar-store';
import { Composer } from '../Composer';
import { resetAttachments } from '../state/attachments';
import { resetDraftStore } from '../state/drafts';
import { resetTextQuestionAnswers } from './state';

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

function passage(number: number, p: Partial<TextQuestion> = {}): TextQuestion {
  return question(number, {
    id: `qp_${String(number).padStart(32, '0')}`,
    source: 'passage',
    kind: 'passage',
    text: `Passage ${String(number)}.`,
    quote: { quote: `Passage ${String(number)}.`, prefix: '', suffix: '' },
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
      {
        op: 'item.upsert',
        item: sampleItems.assistantText({ id: ITEM, order: 10_000, text: 'Answer with questions?' }),
      },
    ]);
    h.host.setTextQuestions(DEMO_ENTRIES[entry], questions);
  });
  return h;
}

function setQuestions(entry: DemoEntry, questions: readonly TextQuestion[]): void {
  act(() => {
    harness?.host.setTextQuestions(DEMO_ENTRIES[entry], questions);
  });
}

function card(): Promise<HTMLElement> {
  return screen.findByRole('region', { name: /^Questions in text/ });
}

function field(number: number, text = `Question ${String(number)}?`): HTMLTextAreaElement {
  return screen.getByRole<HTMLTextAreaElement>('textbox', {
    name: `Answer to question ${String(number)}: ${text}`,
  });
}

function textbox(): HTMLTextAreaElement {
  return screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message to Claude' });
}

/** The closed line of an entry (opens it). */
function line(number: number): HTMLElement {
  const element = document.querySelector<HTMLElement>(
    `[data-slot="text-question"] [data-action="text-question-reveal"][aria-label$=" ${String(number)} in the transcript"]`,
  );
  const button = element?.parentElement?.querySelector<HTMLElement>('[data-action="text-question-open"]');
  if (button === null || button === undefined) throw new Error(`no line ${String(number)}`);
  return button;
}

function fields(): number {
  return document.querySelectorAll('[data-slot="text-question-answer"]').length;
}

async function openMenu(user: ReturnType<typeof userEvent.setup>, region: HTMLElement): Promise<HTMLElement> {
  await user.click(within(region).getByRole('button', { name: 'More for the questions in text' }));
  return screen.findByRole('menu');
}

function ownActions(): OwnAction[] {
  const seen: OwnAction[] = [];
  removers.push(subscribeOwnActions((action) => seen.push(action)));
  return seen;
}

describe('card "Questions in text" (WP-159 §3.3)', () => {
  it('sits in the composer, not in the decision bar: badge, progress, dashed border, one open entry', async () => {
    await start('idle', [question(1), question(2, { answer: 'Yes' })]);
    const region = await card();
    expect(region.closest('[data-slot="composer"]')).not.toBeNull();
    expect(region.closest('[data-slot="decision-bar"]')).toBeNull();
    expect(region.closest('[data-slot="decision-card"]')).toBeNull();
    expect(region.querySelector('[data-slot="parallax-badge"]')?.textContent).toBe('Parallax');
    expect(region.className).toContain('border-dashed');
    expect(region.className).toContain('max-h-[40vh]');
    expect(within(region).getByText('1 of 2 answered')).toBeTruthy();
    // One line per entry; only the first unanswered one has a field.
    expect(fields()).toBe(1);
    expect(field(1)).toBeTruthy();
    expect(line(2).textContent).toContain('Yes');
    expect(within(region).queryByText(/Claude asks/)).toBeNull();
    expect(document.querySelector('[data-slot="text-questions-announce"]')?.textContent).toBe(
      'Parallax found 2 questions in Claude’s answer.',
    );
    expect(textbox().placeholder).toBe('Anything else? (Enter sends your answers)');
  });

  it('ⓘ explains what it is', async () => {
    await start('idle', [question(1)]);
    const region = await card();
    await userEvent.setup().click(within(region).getByRole('button', { name: 'About “Questions in text”' }));
    expect(await screen.findByText(/lists every sentence that ends in “\?”/)).toBeTruthy();
    expect(screen.getByText(/this is not Claude’s own question mode/)).toBeTruthy();
  });

  it('is collapsed while Claude works; a click opens it', async () => {
    await start('working', [question(1), question(2)]);
    const region = await card();
    expect(region.getAttribute('data-expanded')).toBe('false');
    expect(within(region).queryByRole('textbox')).toBeNull();
    expect(within(region).getByText('(2)')).toBeTruthy();
    await userEvent.setup().click(within(region).getByRole('button', { name: 'Show the questions in text' }));
    expect(region.getAttribute('data-expanded')).toBe('true');
    expect(field(1)).toBeTruthy();
  });

  it('is collapsed while one of Claude’s decisions waits', async () => {
    await start('question', [question(1)]);
    const region = await card();
    expect(region.getAttribute('data-expanded')).toBe('false');
  });

  it('shows nothing without the host feature or with the setting off', async () => {
    await start('idle', [question(1)], { hostState: demoHostState() });
    expect(screen.queryByRole('region', { name: /^Questions in text/ })).toBeNull();
    expect(document.querySelector('[data-slot="text-questions-announce"]')).toBeNull();
    harness?.stop();
    harness = null;
    const host = withFeature();
    await start('idle', [question(1)], {
      hostState: { ...host, settings: { ...host.settings, textQuestionDetection: false } },
    });
    expect(screen.queryByRole('region', { name: /^Questions in text/ })).toBeNull();
    expect(textbox().placeholder).not.toContain('questions');
  });

  it('quick answers fill the field (still editable) and save at once; typing saves debounced', async () => {
    const h = await start('idle', [
      question(1, { section: 'Open questions', context: 'Some context. Question 1?' }),
    ]);
    const region = await card();
    expect(within(region).getByText('under “Open questions”')).toBeTruthy();
    const user = userEvent.setup();
    expect(within(region).getByTitle('Some context. Question 1?')).toBeTruthy();
    await user.click(within(region).getByRole('button', { name: 'Your call' }));
    expect(field(1).value).toBe('Your call');
    expect(document.activeElement).toBe(field(1));
    expect(h.commands('textQuestions.update').map((cmd) => cmd.answer)).toEqual(['Your call']);
    await user.keyboard(', but soon');
    expect(field(1).value).toBe('Your call, but soon');
    await waitFor(() => {
      expect(h.commands('textQuestions.update').map((cmd) => cmd.answer)).toEqual([
        'Your call',
        'Your call, but soon',
      ]);
    });
    expect(within(region).getByText('1 of 1 answered')).toBeTruthy();
  });

  it('Enter goes through the open questions and sends after the last one', async () => {
    const h = await start('idle', [question(1), question(2, { answer: 'done' }), question(3)]);
    const region = await card();
    const user = userEvent.setup();
    await user.click(field(1));
    await user.keyboard('a{Shift>}{Enter}{/Shift}b');
    expect(field(1).value).toBe('a\nb');
    expect(within(region).getByRole('button', { name: 'Next' })).toBeTruthy();
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(field(3));
    expect(fields()).toBe(1);
    // Leaving saved the answer, although the field is gone.
    expect(h.commands('textQuestions.update').map((cmd) => cmd.answer)).toEqual(['a\nb']);
    await user.keyboard('c');
    expect(within(region).getByRole('button', { name: 'Send' })).toBeTruthy();
    fireEvent.keyDown(field(3), { key: 'Enter', repeat: true });
    expect(h.commands('session.sendPrompt')).toEqual([]);
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(h.commands('session.sendPrompt').map((cmd) => cmd.textQuestionIds)).toEqual([
        [question(1).id, question(2).id, question(3).id],
      ]);
    });
    expect(document.activeElement).toBe(textbox());
  });

  it('started in the middle, Enter comes back to the earlier ones; empty = skipped', async () => {
    const h = await start('idle', [question(1), question(2), question(3)]);
    await card();
    const user = userEvent.setup();
    await user.click(line(3));
    expect(document.activeElement).toBe(field(3));
    await user.keyboard('c{Enter}');
    expect(document.activeElement).toBe(field(1));
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(field(2));
    expect(h.commands('session.sendPrompt')).toEqual([]);
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(h.commands('session.sendPrompt').map((cmd) => cmd.textQuestionIds)).toEqual([[question(3).id]]);
    });
  });

  it('everything skipped sends nothing and leads to the message field; so does Escape', async () => {
    const h = await start('idle', [question(1), question(2)]);
    await card();
    const user = userEvent.setup();
    await user.click(field(1));
    await user.keyboard('{Enter}{Enter}');
    expect(document.activeElement).toBe(textbox());
    await user.click(line(1));
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(textbox());
    expect(h.commands('session.sendPrompt')).toEqual([]);
  });

  it('a quick answer goes on to the next open question', async () => {
    const h = await start('idle', [question(1), question(2)]);
    const region = await card();
    const user = userEvent.setup();
    await user.click(within(region).getByRole('button', { name: 'Yes' }));
    expect(document.activeElement).toBe(field(2));
    await user.click(within(region).getByRole('button', { name: 'No' }));
    expect(field(2).value).toBe('No');
    await user.click(within(region).getByRole('button', { name: 'Send' }));
    await waitFor(() => {
      expect(h.commands('session.sendPrompt')).toHaveLength(1);
    });
  });

  it('Ctrl+Enter sends the block with the ids; an own action', async () => {
    const seen = ownActions();
    const h = await start('idle', [
      question(1, { answer: 'Yes' }),
      question(2),
      passage(3, { answer: 'Fine.' }),
    ]);
    await card();
    const user = userEvent.setup();
    await user.type(textbox(), 'one more thing');
    await user.click(field(2));
    await user.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() => {
      expect(h.commands('session.sendPrompt')).toHaveLength(1);
    });
    const sent = h.commands('session.sendPrompt')[0];
    expect(sent?.priority).toBe('next');
    expect(sent?.textQuestionIds).toEqual([question(1).id, passage(3).id]);
    expect(sent?.prompt.text).toBe(
      [
        'Answers to your questions:',
        '',
        '1. > Question 1?',
        '   Yes',
        '',
        'On other passages of your answer:',
        '',
        '3. > Passage 3.',
        '   Fine.',
        '',
        'Not answered yet:',
        '2. > Question 2?',
        '',
        'Also:',
        'one more thing',
      ].join('\n'),
    );
    expect(seen).toEqual([{ sessionKey: h.key('idle'), kind: 'message', decisionIds: [] }]);
    // The free text went along: the field is empty.
    await waitFor(() => {
      expect(textbox().value).toBe('');
    });
  });

  it('a command in the field stays there; the answers go alone', async () => {
    const h = await start('idle', [question(1, { answer: 'Yes' })]);
    await card();
    const user = userEvent.setup();
    await user.type(textbox(), '/compact');
    await user.click(line(1));
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(h.commands('session.sendPrompt').map((cmd) => cmd.prompt.text)).toEqual([
        'Answers to your questions:\n\n1. > Question 1?\n   Yes',
      ]);
    });
    expect(textbox().value).toBe('/compact');
  });

  it('without an answer there is nothing to preview', async () => {
    await start('idle', [question(1)]);
    const region = await card();
    expect(within(region).queryByRole('button', { name: 'Send' })).toBeNull();
    const menu = await openMenu(userEvent.setup(), region);
    expect(within(menu).getByRole('menuitem', { name: 'Preview' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
  });

  it('✕ hides a question, undo shows it again; "Hidden (n)" in the menu lists it', async () => {
    const h = await start('idle', [question(1), question(2)]);
    const region = await card();
    const user = userEvent.setup();
    await user.click(within(region).getByRole('button', { name: 'No question – hide question 1' }));
    expect(await within(region).findByText('Question 1 hidden.')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: /^Answer to question 1/ })).toBeNull();
    expect(h.commands('textQuestions.update')).toEqual([
      expect.objectContaining({ textQuestionId: question(1).id, dismissed: true }),
    ]);
    await user.click(within(region).getByRole('button', { name: 'Undo' }));
    expect(h.commands('textQuestions.dismissMany')).toEqual([
      expect.objectContaining({ textQuestionIds: [question(1).id], dismissed: false }),
    ]);
    expect(await screen.findByRole('textbox', { name: /^Answer to question 1/ })).toBeTruthy();
    await user.click(within(region).getByRole('button', { name: 'No question – hide question 2' }));
    await within(region).findByText('Question 2 hidden.');
    await user.click(within(await openMenu(user, region)).getByRole('menuitem', { name: 'Hidden (1)' }));
    await user.click(within(region).getByRole('button', { name: 'Show again' }));
    await waitFor(() => {
      expect(h.commands('textQuestions.update').at(-1)).toEqual(
        expect.objectContaining({ textQuestionId: question(2).id, dismissed: false }),
      );
    });
  });

  it('"Hide all" hides the detected ones (undo); a marked passage is deleted and can come back', async () => {
    const h = await start('idle', [question(1), question(2), passage(3)]);
    const region = await card();
    const user = userEvent.setup();
    await user.click(within(await openMenu(user, region)).getByRole('menuitem', { name: 'Hide all' }));
    expect(await within(region).findByText('2 questions hidden.')).toBeTruthy();
    expect(h.commands('textQuestions.dismissMany')).toEqual([
      expect.objectContaining({ textQuestionIds: [question(1).id, question(2).id], dismissed: true }),
    ]);
    expect(within(region).getByText('Passage 3.')).toBeTruthy();
    await user.click(within(region).getByRole('button', { name: 'Undo' }));
    expect(h.commands('textQuestions.dismissMany').at(-1)).toEqual(
      expect.objectContaining({ dismissed: false }),
    );
    await user.click(await within(region).findByRole('button', { name: 'Delete passage 3' }));
    expect(await within(region).findByText('Passage 3 deleted.')).toBeTruthy();
    await user.click(within(region).getByRole('button', { name: 'Undo' }));
    expect(h.commands('textQuestions.addPassage')).toEqual([
      expect.objectContaining({
        itemId: ITEM,
        quote: { quote: 'Passage 3.', prefix: '', suffix: '' },
      }),
    ]);
  });

  it('"Preview" shows exactly what is sent, read only', async () => {
    await start('idle', [question(1, { answer: 'Yes' })]);
    const region = await card();
    const user = userEvent.setup();
    await user.type(textbox(), 'thanks');
    await user.click(within(await openMenu(user, region)).getByRole('menuitem', { name: 'Preview' }));
    const dialog = await screen.findByRole('dialog', { name: /Message with your answers/ });
    expect(dialog.querySelector('[data-slot="text-questions-preview-text"]')?.textContent).toBe(
      'Answers to your questions:\n\n1. > Question 1?\n   Yes\n\nAlso:\nthanks',
    );
    expect(within(dialog).getByRole('button', { name: 'Copy text' })).toBeTruthy();
    expect(within(dialog).queryByRole('textbox')).toBeNull();
  });

  it('over the message limit: sending is off with a hint; the detection limit is named', async () => {
    const long = 'a'.repeat(LIMITS.answerChars);
    const questions = Array.from({ length: LIMITS.textQuestionsMax }, (_, index) =>
      question(index + 1, { answer: index < 21 ? long : '' }),
    );
    const h = await start('idle', questions);
    const region = await card();
    await userEvent.setup().click(field(22));
    await userEvent.setup().keyboard('{Control>}{Enter}{/Control}');
    expect(h.commands('session.sendPrompt')).toEqual([]);
    expect(within(region).getByRole('alert').textContent).toMatch(
      /^Too long for one message – at most 200,?000 characters/,
    );
    expect(
      within(region).getByText(
        `Only the first ${String(LIMITS.textQuestionsMax)} questions were detected – further ones were not.`,
      ),
    ).toBeTruthy();
  });

  it('entries on their way in a queued prompt show "sent (queued)" and no field', async () => {
    const h = await start('idle', [
      question(1, { answer: 'Yes', pendingPrompt: sampleUuid(3) }),
      question(2),
    ]);
    const region = await card();
    const row = region.querySelector<HTMLElement>(`[data-id="${question(1).id}"]`);
    expect(row === null ? null : within(row).getByText('sent (queued)')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: /^Answer to question 1/ })).toBeNull();
    expect(within(region).getByText('1 of 2 answered')).toBeTruthy();
    // Nothing else answered: the queued answer is not sent again.
    const user = userEvent.setup();
    await user.click(field(2));
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(textbox());
    expect(h.commands('session.sendPrompt')).toEqual([]);
  });

  it('a focused field ignores incoming values; unfocused it follows the server', async () => {
    const h = await start('idle', [question(1)]);
    await card();
    const user = userEvent.setup();
    await user.click(field(1));
    await user.keyboard('mine');
    setQuestions('idle', [question(1, { answer: 'theirs', updatedAt: sampleTime(50) })]);
    expect(field(1).value).toBe('mine');
    await waitFor(() => {
      expect(h.commands('textQuestions.update').map((cmd) => cmd.answer)).toEqual(['mine']);
    });
    await user.click(textbox());
    setQuestions('idle', [question(1, { answer: 'from another window', updatedAt: sampleTime(5_000) })]);
    await waitFor(() => {
      expect(field(1).value).toBe('from another window');
    });
  });

  it('a focused field scrolls the transcript to a loaded question only; the focus stays', async () => {
    const revealed: (string | null)[] = [];
    removers.push(
      registerShellRequestHandler('revealItem', (request) => {
        revealed.push(request.itemId);
        return true;
      }),
    );
    const other = question(2, { id: textQuestionIdOf('it_not_loaded', 1), itemId: 'it_not_loaded' });
    await start('idle', [question(1), other]);
    const region = await card();
    const user = userEvent.setup();
    await user.click(field(1));
    expect(revealed).toEqual([ITEM]);
    expect(document.activeElement).toBe(field(1));
    await user.click(line(2));
    expect(revealed).toEqual([ITEM]);
    expect(document.activeElement).toBe(field(2));
    // The number loads earlier items: always asked.
    await user.click(within(region).getByRole('button', { name: 'Show question 2 in the transcript' }));
    expect(revealed).toEqual([ITEM, 'it_not_loaded']);
  });

  it('WP-167: the same field focused again scrolls nothing; its line, a mark or ↑ does', async () => {
    let revealed = 0;
    removers.push(
      registerShellRequestHandler('revealItem', () => {
        revealed += 1;
        return true;
      }),
    );
    await start('idle', [question(1), question(2)]);
    await card();
    const user = userEvent.setup();
    await user.click(field(1));
    expect(revealed).toBe(1);
    // Like coming back from another window or program.
    act(() => {
      field(1).blur();
    });
    await user.click(field(1));
    expect(revealed).toBe(1);
    await user.click(line(2));
    expect(revealed).toBe(2);
    await user.click(textbox());
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(field(1));
    expect(revealed).toBe(3);
  });

  it('WP-167: never folds while the focus is in it – only after the focus left', async () => {
    const h = await start('idle', [question(1), question(2)]);
    const region = await card();
    const user = userEvent.setup();
    await user.click(field(1));
    await user.keyboard('half a sen');
    act(() => {
      h.host.patchSummary(DEMO_ENTRIES.idle, {
        status: { ...sampleSummary().status, runState: 'working' },
      });
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
    });
    expect(region.getAttribute('data-expanded')).toBe('true');
    await user.keyboard('tence{Enter}');
    expect(document.activeElement).toBe(field(2));
    expect(region.getAttribute('data-expanded')).toBe('true');
    await user.click(textbox());
    expect(region.getAttribute('data-expanded')).toBe('false');
  });

  it('WP-167: a held Escape from the card does not stop Claude; a fresh one does', async () => {
    const h = await start('working', [question(1)]);
    const user = userEvent.setup();
    await card();
    act(() => {
      focusTextQuestion(h.key('working'), null);
    });
    expect(document.activeElement).toBe(field(1));
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(textbox());
    fireEvent.keyDown(textbox(), { key: 'Escape', repeat: true });
    expect(h.commands('session.interrupt')).toEqual([]);
    fireEvent.keyDown(textbox(), { key: 'Escape' });
    expect(h.commands('session.interrupt')).toHaveLength(1);
  });

  it('WP-167: "Undo" and "Show again" put the focus into the entry that is back', async () => {
    await start('idle', [question(1), question(2), passage(3)]);
    const region = await card();
    const user = userEvent.setup();
    await user.click(within(region).getByRole('button', { name: 'No question – hide question 2' }));
    await user.click(await within(region).findByRole('button', { name: 'Undo' }));
    await waitFor(() => {
      expect(document.activeElement).toBe(field(2));
    });
    expect(within(region).queryByRole('button', { name: 'Undo' })).toBeNull();
    await user.click(within(region).getByRole('button', { name: 'Delete passage 3' }));
    await user.click(await within(region).findByRole('button', { name: 'Undo' }));
    await waitFor(() => {
      expect(document.activeElement?.getAttribute('aria-label')).toMatch(/: Passage 3\.$/);
    });
    await user.click(within(region).getByRole('button', { name: 'No question – hide question 1' }));
    await within(region).findByText('Question 1 hidden.');
    await user.click(within(await openMenu(user, region)).getByRole('menuitem', { name: 'Hidden (1)' }));
    await user.click(within(region).getByRole('button', { name: 'Show again' }));
    await waitFor(() => {
      expect(document.activeElement).toBe(field(1));
    });
  });

  it('the focus handler opens a collapsed card and focuses the field', async () => {
    const h = await start('working', [question(1), question(2)]);
    const region = await card();
    let handled = false;
    act(() => {
      handled = focusTextQuestion(h.key('working'), question(2).id);
    });
    expect(handled).toBe(true);
    expect(region.getAttribute('data-expanded')).toBe('true');
    expect(document.activeElement).toBe(field(2));
    // null: the first unanswered one.
    act(() => {
      focusTextQuestion(h.key('working'), null);
    });
    expect(document.activeElement).toBe(field(1));
  });
});
