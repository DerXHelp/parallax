import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { HostState } from '@shared/model';
import { sampleItems, sampleTextQuestion } from '@shared/samples';
import { textQuestionIdOf } from '@shared/text-questions';
import { resetClientStore } from '@web/state/store';
import { DEMO_ENTRIES, demoHostState } from '../../decisions/lib/demo-data';
import { renderWithHost, type Harness } from '../../decisions/lib/testing';
import { Composer } from '../Composer';
import type * as ContextGaugeModule from '../ContextGauge';
import { resetAttachments } from '../state/attachments';
import { resetDraftStore } from '../state/drafts';
import { resetTextQuestionAnswers } from './state';

/**
 * WP-167: the card "Questions in text" subscribes its entries itself – typing an answer draws the card, not
 * the whole composer. Counted at a child the composer hands a new callback on every render.
 */
const renders = vi.hoisted(() => ({ composer: 0 }));
vi.mock('../ContextGauge', async (importOriginal) => ({
  ...(await importOriginal<typeof ContextGaugeModule>()),
  ContextGauge: () => {
    renders.composer += 1;
    return null;
  },
}));

let harness: Harness | null = null;

beforeEach(() => {
  renders.composer = 0;
});

afterEach(() => {
  harness?.stop();
  harness = null;
  resetClientStore();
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

it('typing an answer in the card does not render the composer again', async () => {
  const h = renderWithHost((key) => <Composer sessionKey={key('idle')} />, {
    entries: ['idle'],
    hostState: withFeature(),
  });
  harness = h;
  await screen.findByRole('button', { name: 'Model: Haiku' });
  act(() => {
    h.host.pushOps(DEMO_ENTRIES.idle, [
      {
        op: 'item.upsert',
        item: sampleItems.assistantText({ id: ITEM, order: 10_000, text: 'Answer with questions?' }),
      },
    ]);
    h.host.setTextQuestions(DEMO_ENTRIES.idle, [
      sampleTextQuestion({
        id: textQuestionIdOf(ITEM, 1),
        number: 1,
        itemId: ITEM,
        text: 'Question 1?',
        context: '',
        section: null,
      }),
    ]);
  });
  await screen.findByRole('region', { name: /^Questions in text/ });
  const field = screen.getByRole<HTMLTextAreaElement>('textbox', {
    name: 'Answer to question 1: Question 1?',
  });
  act(() => {
    field.focus();
  });
  // The first character: "Send" now sends an answer – the composer has to know.
  fireEvent.change(field, { target: { value: 'A' } });
  expect(screen.getByRole('button', { name: 'Send with 1 answer' })).toBeTruthy();
  const before = renders.composer;
  expect(before).toBeGreaterThan(0);

  for (const value of ['An', 'An ', 'An answer']) fireEvent.change(field, { target: { value } });
  expect(field.value).toBe('An answer');
  expect(renders.composer).toBe(before);

  // Counter-check: a character in the message field does render it.
  fireEvent.change(screen.getByRole('textbox', { name: 'Message to Claude' }), { target: { value: 'x' } });
  expect(renders.composer).toBeGreaterThan(before);
});
