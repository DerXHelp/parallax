import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey } from '@shared/common';
import type { Command } from '@shared/protocol';
import { sampleId, sampleTextQuestion, sampleTime, sampleUuid } from '@shared/samples';
import type { TextQuestion } from '@shared/text-questions';
import type * as HooksModule from '@web/state/hooks';
import {
  ANSWER_SAVE_DELAY_MS,
  blurTextQuestionAnswer,
  editTextQuestionAnswer,
  flushTextQuestionAnswers,
  focusTextQuestionAnswer,
  forgetTextQuestionAnswers,
  getTextQuestionEntries,
  markTextQuestionsSending,
  markTextQuestionsSent,
  resetTextQuestionAnswers,
  SENDING_MARK,
  setTextQuestionAnswerNow,
  syncTextQuestions,
  textQuestionSessionKeys,
  unmarkTextQuestionsSending,
} from './state';

/** sendCommand stand-in: the test answers each command. */
const control = vi.hoisted(() => ({
  open: [] as { cmd: Command; resolve: () => void; reject: (error: Error) => void }[],
}));

vi.mock('@web/state/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof HooksModule>();
  return {
    ...actual,
    sendCommand: (_sessionKey: string, cmd: Command) =>
      new Promise<Record<string, never>>((resolve, reject) => {
        control.open.push({
          cmd,
          resolve: () => {
            resolve({});
          },
          reject,
        });
      }),
  };
});

const KEY = makeSessionKey(LOCAL_HOST_ID, sampleId('en', 1));
const first = sampleTextQuestion();
const second = sampleTextQuestion({ id: 'tq:it_sample_answer:2', number: 2, text: 'Catch up or skip?' });

function answers(list: readonly TextQuestion[] = [first, second]): string[] {
  return getTextQuestionEntries(KEY, list).map((entry) => entry.answer);
}

function saved(): (string | undefined)[] {
  return control.open.map((entry) =>
    entry.cmd.name === 'textQuestions.update' ? entry.cmd.answer : undefined,
  );
}

async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
  vi.useFakeTimers();
  syncTextQuestions(KEY, [first, second]);
});

afterEach(() => {
  control.open = [];
  resetTextQuestionAnswers();
  vi.useRealTimers();
});

describe('answers', () => {
  it('shows a key stroke at once and saves 400 ms after the last one', async () => {
    editTextQuestionAnswer(KEY, first, 'Y');
    editTextQuestionAnswer(KEY, first, 'Ye');
    expect(answers()).toEqual(['Ye', '']);
    await vi.advanceTimersByTimeAsync(ANSWER_SAVE_DELAY_MS - 1);
    expect(saved()).toEqual([]);
    editTextQuestionAnswer(KEY, first, 'Yes');
    await vi.advanceTimersByTimeAsync(ANSWER_SAVE_DELAY_MS);
    expect(saved()).toEqual(['Yes']);
    expect(control.open[0]?.cmd).toMatchObject({
      name: 'textQuestions.update',
      entryId: sampleId('en', 1),
      textQuestionId: first.id,
    });
  });

  it('saves at once on blur and on a quick answer', () => {
    focusTextQuestionAnswer(KEY, first, '');
    editTextQuestionAnswer(KEY, first, 'Later');
    blurTextQuestionAnswer(KEY, first.id);
    setTextQuestionAnswerNow(KEY, second, 'No');
    expect(saved()).toEqual(['Later', 'No']);
    // A blur without a change saves nothing.
    blurTextQuestionAnswer(KEY, second.id);
    expect(saved()).toHaveLength(2);
  });

  it('flushes every waiting save of the session', () => {
    editTextQuestionAnswer(KEY, first, 'A');
    editTextQuestionAnswer(KEY, second, 'B');
    flushTextQuestionAnswers(KEY);
    expect(saved()).toEqual(['A', 'B']);
  });

  it('keeps the local value until the echo, then follows the server', async () => {
    setTextQuestionAnswerNow(KEY, first, 'Mine');
    control.open[0]?.resolve();
    await settle();
    // Saved, no echo yet: still the local value.
    syncTextQuestions(KEY, [first, second]);
    expect(answers()).toEqual(['Mine', '']);
    // The echo arrives.
    const echoed = { ...first, answer: 'Mine', updatedAt: sampleTime(5) };
    syncTextQuestions(KEY, [echoed, second]);
    expect(answers([echoed, second])).toEqual(['Mine', '']);
    // Another window changes it later: the server counts.
    const other = { ...echoed, answer: 'Theirs', updatedAt: sampleTime(9) };
    syncTextQuestions(KEY, [other, second]);
    expect(answers([other, second])).toEqual(['Theirs', '']);
  });

  it('a focused field ignores incoming values (echo rule)', () => {
    focusTextQuestionAnswer(KEY, first, '');
    const other = { ...first, answer: 'From another window', updatedAt: sampleTime(3) };
    syncTextQuestions(KEY, [other, second]);
    expect(answers([other, second])).toEqual(['', '']);
    blurTextQuestionAnswer(KEY, first.id);
    syncTextQuestions(KEY, [other, second]);
    expect(answers([other, second])).toEqual(['From another window', '']);
  });

  it('a failed save keeps the local value and tries again on the next flush', async () => {
    setTextQuestionAnswerNow(KEY, first, 'Keep');
    control.open[0]?.reject(new Error('offline'));
    await settle();
    syncTextQuestions(KEY, [first, second]);
    expect(answers()).toEqual(['Keep', '']);
    flushTextQuestionAnswers(KEY);
    expect(saved()).toEqual(['Keep', 'Keep']);
  });

  it('an entry that is gone drops its waiting save', async () => {
    editTextQuestionAnswer(KEY, first, 'gone');
    syncTextQuestions(KEY, [second]);
    await vi.advanceTimersByTimeAsync(ANSWER_SAVE_DELAY_MS * 2);
    expect(saved()).toEqual([]);
  });
});

describe('sent (queued)', () => {
  it('marks at once, names the prompt at the ack and follows the server mark', () => {
    markTextQuestionsSending(KEY, [first.id]);
    expect(getTextQuestionEntries(KEY, [first, second]).map((entry) => entry.pendingPrompt)).toEqual([
      SENDING_MARK,
      null,
    ]);
    markTextQuestionsSent(KEY, [first.id], sampleUuid(7));
    expect(getTextQuestionEntries(KEY, [first])[0]?.pendingPrompt).toBe(sampleUuid(7));
    // The server confirms: its own mark counts, the local one goes.
    const confirmed = { ...first, pendingPrompt: sampleUuid(7), updatedAt: sampleTime(4) };
    syncTextQuestions(KEY, [confirmed, second]);
    const delivered = { ...confirmed, pendingPrompt: null, updatedAt: sampleTime(6) };
    syncTextQuestions(KEY, [delivered, second]);
    expect(getTextQuestionEntries(KEY, [delivered])[0]?.pendingPrompt).toBeNull();
  });

  it('drops the mark when the send failed', () => {
    markTextQuestionsSending(KEY, [first.id, second.id]);
    unmarkTextQuestionsSending(KEY, [first.id, second.id]);
    expect(getTextQuestionEntries(KEY, [first, second]).map((entry) => entry.pendingPrompt)).toEqual([
      null,
      null,
    ]);
  });

  it('drops the mark when the server changes the entry after the ack without marking it', () => {
    markTextQuestionsSending(KEY, [first.id]);
    markTextQuestionsSent(KEY, [first.id], sampleUuid(8));
    const changed = { ...first, answer: 'x', updatedAt: sampleTime(7) };
    expect(getTextQuestionEntries(KEY, [changed])[0]?.pendingPrompt).toBeNull();
  });
});

describe('cleanup', () => {
  it('forgets a removed session', () => {
    editTextQuestionAnswer(KEY, first, 'x');
    expect(textQuestionSessionKeys()).toEqual([KEY]);
    forgetTextQuestionAnswers(KEY);
    expect(textQuestionSessionKeys()).toEqual([]);
    vi.advanceTimersByTime(ANSWER_SAVE_DELAY_MS * 2);
    expect(saved()).toEqual([]);
  });
});
