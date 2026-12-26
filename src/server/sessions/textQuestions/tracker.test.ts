import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { LIMITS, type ConversationId } from '@shared/common';
import type { AssistantTextItem, TranscriptItem, UserMessageItem } from '@shared/model';
import type { SessionOp } from '@shared/protocol';
import { SAMPLE_IDS, SAMPLE_TIME, sampleId, sampleItems, sampleUuid } from '@shared/samples';
import {
  TEXT_QUESTIONS_SCHEMA_VERSION,
  textQuestionIdOf,
  type TextQuestion,
  type TextQuestionsFile,
} from '@shared/text-questions';
import { FRESH_CONTEXT_PROMPT_HEADER } from '../summary';
import { createMemoryTextQuestionStore } from '../testing/memoryStores';
import { TEXT_QUESTION_SCAN_MAX_ITEMS, TextQuestionTracker, type TextQuestionHost } from './tracker';

const ENTRY = SAMPLE_IDS.entry;
const CONV = SAMPLE_IDS.conversation;
const OTHER_CONV = sampleId('cv', 2);

function user(order: number, text = 'Go on', p: Partial<UserMessageItem> = {}): UserMessageItem {
  return sampleItems.userMessage({ id: `u${String(order)}`, order, text: { text, truncated: null }, ...p });
}

function answer(order: number, text: string, p: Partial<AssistantTextItem> = {}): AssistantTextItem {
  return sampleItems.assistantText({ id: `a${String(order)}`, order, text, ...p });
}

function upsert(item: TranscriptItem): SessionOp {
  return { op: 'item.upsert', item };
}

function reset(conversationId: ConversationId): SessionOp {
  return {
    op: 'conversation.reset',
    conversationId,
    previousConversationId: CONV,
    trigger: 'clear',
    hasEarlier: false,
  };
}

interface Setup {
  items?: TranscriptItem[];
  stored?: TextQuestionsFile;
  /** Items `readRecent` returns at most (default all). */
  recent?: number;
  enabled?: boolean;
}

function setup(o: Setup = {}) {
  const store = createMemoryTextQuestionStore(
    o.stored === undefined ? [] : [{ entryId: ENTRY, file: o.stored }],
  );
  const state = {
    items: [...(o.items ?? [])],
    conversation: CONV as ConversationId,
    enabled: o.enabled ?? true,
    queued: new Set<string>(),
    passages: 0,
    reads: 0,
  };
  const lastOrder = (): number => state.items.reduce((max, item) => Math.max(max, item.order), 0);
  const sorted = (): TranscriptItem[] => [...state.items].sort((a, b) => a.order - b.order);
  const published: TextQuestion[][] = [];
  const host: TextQuestionHost = {
    entryId: ENTRY,
    enabled: () => state.enabled,
    now: () => new Date(SAMPLE_TIME),
    conversation: () => ({ id: state.conversation, lastOrder: lastOrder() }),
    readRecent: () => {
      state.reads += 1;
      const all = sorted();
      const start = Math.max(0, all.length - (o.recent ?? all.length));
      return Promise.resolve({ items: all.slice(start), hasEarlier: start > 0 });
    },
    readBefore: (beforeOrder, limit) => {
      state.reads += 1;
      const all = sorted().filter((item) => item.order < beforeOrder);
      const start = Math.max(0, all.length - limit);
      return Promise.resolve({ items: all.slice(start), hasEarlier: start > 0 });
    },
    queuedUuids: () => state.queued,
    publish: (questions) => {
      published.push(structuredClone([...questions]));
    },
    newPassageId: () => {
      state.passages += 1;
      return sampleId('qp', state.passages);
    },
    store,
    log: pino({ level: 'silent' }),
  };
  const tracker = new TextQuestionTracker(host);
  /** Like `EntryState.emit`: the item reaches the conversation first, then the tracker. */
  const emit = (...ops: SessionOp[]): void => {
    for (const op of ops) {
      if (op.op === 'item.upsert') {
        state.items = [...state.items.filter((item) => item.id !== op.item.id), op.item];
      }
    }
    tracker.observe(ops);
  };
  return { tracker, store, state, published, emit, host };
}

const texts = (list: readonly TextQuestion[]) => list.map((q) => [q.number, q.text]);

describe('TextQuestionTracker: load', () => {
  it('without a file: the window after the last own message, numbers in order, duplicates in alsoIn', async () => {
    const { tracker, store, published } = setup({
      items: [
        user(1, 'Start'),
        answer(2, 'Old question?'),
        user(3, 'Next'),
        answer(4, 'Shall I check A first?'),
        answer(5, 'Done. Which name do you want? Shall I check A first?'),
      ],
    });
    await tracker.ensureLoaded();
    const list = tracker.list();
    expect(texts(list)).toEqual([
      [1, 'Shall I check A first?'],
      [2, 'Which name do you want?'],
    ]);
    expect(list[0]).toMatchObject({ id: textQuestionIdOf('a4', 1), itemId: 'a4', alsoIn: ['a5'] });
    expect(store.file(ENTRY)).toMatchObject({
      schemaVersion: TEXT_QUESTIONS_SCHEMA_VERSION,
      conversationId: CONV,
      afterOrder: 3,
      nextNumber: 3,
    });
    expect(published).toEqual([list]);
  });

  it("Parallax' own prompts, messages from elsewhere and subagent prompts do not end the window", async () => {
    const { tracker } = setup({
      items: [
        user(1, 'Start'),
        answer(2, 'First?'),
        user(3, 'continue'),
        answer(4, 'Second?'),
        user(5, `${FRESH_CONTEXT_PROMPT_HEADER}\n\nThe plan`),
        answer(6, 'Third?'),
        user(7, 'Implement this plan:\n\nThe plan'),
        user(8, 'Implement the plan in C:\\plans\\p.md'),
        user(9, '/rename New title', { slashCommand: '/rename' }),
        user(10, 'A note from a peer', { origin: 'other', originKind: 'peer' }),
        user(11, 'Subagent prompt', { parentToolUseId: 'toolu_1' }),
        answer(12, 'Fourth?'),
      ],
    });
    await tracker.ensureLoaded();
    expect(texts(tracker.list())).toEqual([
      [1, 'First?'],
      [2, 'Second?'],
      [3, 'Third?'],
      [4, 'Fourth?'],
    ]);
  });

  it('a prompt marked as generated never ends the window (live, by its uuid)', async () => {
    const { tracker, emit } = setup({ items: [user(1, 'Start'), answer(2, 'First?')] });
    await tracker.ensureLoaded();
    tracker.markGenerated('u3');
    emit(upsert(user(3, 'Some generated text')), upsert(answer(4, 'Second?')));
    expect(texts(tracker.list())).toEqual([
      [1, 'First?'],
      [2, 'Second?'],
    ]);
    emit(upsert(user(5, 'My own reply')));
    expect(tracker.list()).toEqual([]);
  });

  it('only finished, complete main texts count (no streaming, aborted, subagent, local command, synthetic)', async () => {
    const { tracker } = setup({
      items: [
        answer(1, 'Streaming?', { streaming: true }),
        answer(2, 'Aborted?', { aborted: true }),
        answer(3, 'Subagent?', { parentToolUseId: 'toolu_1' }),
        answer(4, 'Local?', { localCommand: { command: '/cost', args: '' } }),
        answer(5, 'Synthetic?', { model: '<synthetic>' }),
        answer(6, 'Counted?'),
      ],
    });
    await tracker.ensureLoaded();
    expect(texts(tracker.list())).toEqual([[1, 'Counted?']]);
  });

  it('a file of the conversation keeps answers and numbers; items it misses are detected as well', async () => {
    const stored: TextQuestionsFile = {
      schemaVersion: TEXT_QUESTIONS_SCHEMA_VERSION,
      conversationId: CONV,
      afterOrder: 1,
      nextNumber: 3,
      questions: [
        {
          id: textQuestionIdOf('a2', 1),
          number: 2,
          source: 'detected',
          kind: 'sentence',
          itemId: 'a2',
          alsoIn: [],
          text: 'First?',
          context: 'First?',
          section: null,
          quote: null,
          dismissed: false,
          answer: 'Yes',
          pendingPrompt: null,
          updatedAt: SAMPLE_TIME,
        },
      ],
    };
    const { tracker } = setup({
      stored,
      items: [user(1, 'Start'), answer(2, 'First?'), answer(3, 'Imported later?')],
    });
    await tracker.ensureLoaded();
    expect(tracker.list().map((q) => [q.number, q.text, q.answer])).toEqual([
      [2, 'First?', 'Yes'],
      [3, 'Imported later?', ''],
    ]);
  });

  it('a file of another conversation is ignored (detected anew)', async () => {
    const { tracker } = setup({
      stored: {
        schemaVersion: TEXT_QUESTIONS_SCHEMA_VERSION,
        conversationId: OTHER_CONV,
        afterOrder: -1,
        nextNumber: 9,
        questions: [],
      },
      items: [answer(1, 'New?')],
    });
    await tracker.ensureLoaded();
    expect(texts(tracker.list())).toEqual([[1, 'New?']]);
  });

  it('reads earlier pages of the log until the window start (and not more than needed)', async () => {
    const items: TranscriptItem[] = [user(1, 'Start'), answer(2, 'Early?')];
    for (let order = 3; order <= 600; order += 1) items.push(answer(order, `Line ${String(order)}.`));
    items.push(answer(601, 'Late?'));
    const { tracker, state } = setup({ items, recent: 100 });
    await tracker.ensureLoaded();
    expect(texts(tracker.list())).toEqual([
      [1, 'Early?'],
      [2, 'Late?'],
    ]);
    expect(state.reads).toBeGreaterThan(1);
  });

  it('a window longer than the scan limit counts from the first item read', async () => {
    const items: TranscriptItem[] = [answer(1, 'Too early?')];
    const total = TEXT_QUESTION_SCAN_MAX_ITEMS + 300;
    for (let order = 2; order <= total; order += 1) items.push(answer(order, `Line ${String(order)}.`));
    items.push(answer(total + 1, 'Late?'));
    const { tracker, store } = setup({ items, recent: 100 });
    await tracker.ensureLoaded();
    expect(texts(tracker.list())).toEqual([[1, 'Late?']]);
    expect(store.file(ENTRY)?.afterOrder).toBeGreaterThan(1);
  });

  it('ops before the load is done wait for it (load starts with the first relevant op)', async () => {
    const { tracker, emit, store } = setup({ items: [user(1, 'Start')] });
    emit({ op: 'detail.patch', patch: { queue: [] } });
    expect(store.loads).toEqual([]);
    emit(upsert(answer(2, 'Early op?')));
    expect(store.loads).toEqual([ENTRY]);
    expect(tracker.loaded).toBe(false);
    await tracker.ensureLoaded();
    expect(texts(tracker.list())).toEqual([[1, 'Early op?']]);
  });

  it('a reset before the load is done starts the window at the conversation end of that moment', async () => {
    const { tracker, state, host } = setup({ items: [user(1, 'Start'), answer(2, 'Old?')] });
    state.conversation = OTHER_CONV;
    state.items = [];
    tracker.observe([reset(OTHER_CONV)]);
    state.items = [answer(1, 'In the new conversation?')];
    tracker.observe([upsert(answer(1, 'In the new conversation?'))]);
    await tracker.ensureLoaded();
    expect(host.conversation().id).toBe(OTHER_CONV);
    expect(texts(tracker.list())).toEqual([[1, 'In the new conversation?']]);
  });

  it('off: nothing loads, nothing is detected', async () => {
    const { tracker, emit, store } = setup({ enabled: false, items: [answer(1, 'Q?')] });
    await tracker.ensureLoaded();
    emit(upsert(answer(2, 'Another?')));
    expect(tracker.loaded).toBe(false);
    expect(tracker.list()).toEqual([]);
    expect(store.loads).toEqual([]);
  });
});

describe('TextQuestionTracker: incremental detection', () => {
  it('new items continue the numbers; the same item again changes nothing (no save, no publish)', async () => {
    const { tracker, emit, store, published } = setup({ items: [user(1), answer(2, 'One?')] });
    await tracker.ensureLoaded();
    emit(upsert(answer(3, 'Two? Three?')));
    expect(texts(tracker.list())).toEqual([
      [1, 'One?'],
      [2, 'Two?'],
      [3, 'Three?'],
    ]);
    const saves = store.saves.length;
    const publishes = published.length;
    emit(upsert(answer(3, 'Two? Three?')));
    expect(store.saves).toHaveLength(saves);
    expect(published).toHaveLength(publishes);
  });

  it('numbers are never reused: a question that went away leaves a gap', async () => {
    const { tracker, emit } = setup({ items: [user(1), answer(2, 'One? Two?')] });
    await tracker.ensureLoaded();
    emit(upsert(answer(2, 'One.')));
    expect(tracker.list()).toEqual([]);
    emit(upsert(answer(3, 'Three?')));
    expect(texts(tracker.list())).toEqual([[3, 'Three?']]);
  });

  it('a re-detected question keeps number, answer, dismissal and pendingPrompt (its id follows its place)', async () => {
    const { tracker, emit, state } = setup({ items: [user(1), answer(2, 'Keep me? Second?')] });
    await tracker.ensureLoaded();
    const [first, second] = tracker.list();
    if (first === undefined || second === undefined) throw new Error('no questions');
    await tracker.update(second.id, { answer: 'Fine', dismissed: true });
    state.queued.add(sampleUuid(7));
    tracker.markPending([second.id], sampleUuid(7));
    emit(upsert(answer(2, 'Intro? Keep me? Second?')));
    const list = tracker.list();
    expect(list.map((q) => [q.number, q.text, q.id])).toEqual([
      [1, 'Keep me?', textQuestionIdOf('a2', 2)],
      [2, 'Second?', textQuestionIdOf('a2', 3)],
      [3, 'Intro?', textQuestionIdOf('a2', 1)],
    ]);
    expect(list[1]).toMatchObject({ answer: 'Fine', dismissed: true, pendingPrompt: sampleUuid(7) });
  });

  it('a duplicate in a later item goes to alsoIn; when the first item drops it, the next item takes over', async () => {
    const { tracker, emit } = setup({ items: [user(1)] });
    await tracker.ensureLoaded();
    emit(upsert(answer(2, 'Shall I go?')), upsert(answer(3, 'Recap. Shall I go?')));
    const [entry] = tracker.list();
    expect(entry).toMatchObject({ number: 1, itemId: 'a2', alsoIn: ['a3'] });
    if (entry === undefined) throw new Error('no question');
    await tracker.update(entry.id, { answer: 'Go' });
    emit({ op: 'item.remove', itemId: 'a2' });
    expect(tracker.list()).toEqual([
      expect.objectContaining({
        number: 1,
        id: textQuestionIdOf('a3', 1),
        itemId: 'a3',
        alsoIn: [],
        answer: 'Go',
      }),
    ]);
    emit(upsert(answer(3, 'Recap.')));
    expect(tracker.list()).toEqual([]);
  });

  it('the same question under another heading is a separate entry', async () => {
    const { tracker, emit } = setup({ items: [user(1)] });
    await tracker.ensureLoaded();
    emit(upsert(answer(2, 'Shall I go?\n\n## Open\n\n- Shall I go?')));
    expect(tracker.list().map((q) => [q.number, q.section])).toEqual([
      [1, null],
      [2, 'Open'],
    ]);
  });

  it('an item that stops counting (aborted) or is removed takes its questions and passages along', async () => {
    const { tracker, emit } = setup({ items: [user(1), answer(2, 'One?'), answer(3, 'Two?')] });
    await tracker.ensureLoaded();
    await tracker.addPassage('a3', { quote: 'Two', prefix: '', suffix: '?' }, 'Note');
    emit(upsert(answer(2, 'One?', { aborted: true })));
    expect(texts(tracker.list())).toEqual([
      [2, 'Two?'],
      [3, 'Two'],
    ]);
    emit({ op: 'item.remove', itemId: 'a3' });
    expect(tracker.list()).toEqual([]);
  });

  it(`at most ${String(LIMITS.textQuestionsMax)} detected entries per window`, async () => {
    const { tracker, emit } = setup({ items: [user(1)] });
    await tracker.ensureLoaded();
    const many = Array.from({ length: LIMITS.textQuestionsMax + 5 }, (_, i) => `Question ${String(i)}?`);
    emit(upsert(answer(2, many.slice(0, 30).join(' '))), upsert(answer(3, many.slice(30).join(' '))));
    expect(tracker.list()).toHaveLength(LIMITS.textQuestionsMax);
  });
});

describe('TextQuestionTracker: windows', () => {
  it('an own message ends the window: empty, numbers from 1, passages gone, saved with its order', async () => {
    const { tracker, emit, store } = setup({ items: [user(1), answer(2, 'One?')] });
    await tracker.ensureLoaded();
    await tracker.addPassage('a2', { quote: 'One', prefix: '', suffix: '?' }, '');
    emit(upsert(user(3, 'My answer')));
    expect(tracker.list()).toEqual([]);
    expect(store.file(ENTRY)).toMatchObject({ afterOrder: 3, nextNumber: 1, questions: [] });
    emit(upsert(answer(4, 'Again?')));
    expect(texts(tracker.list())).toEqual([[1, 'Again?']]);
  });

  it('conversation.reset: empty; the items up to the conversation end (a switch tail) do not count', async () => {
    const { tracker, state } = setup({ items: [user(1), answer(2, 'One?')] });
    await tracker.ensureLoaded();
    state.conversation = OTHER_CONV;
    state.items = [user(1, 'Target'), answer(5, 'Old target question?')];
    tracker.observe([reset(OTHER_CONV), upsert(answer(5, 'Old target question?'))]);
    expect(tracker.list()).toEqual([]);
    state.items.push(answer(6, 'New?'));
    tracker.observe([upsert(answer(6, 'New?'))]);
    expect(texts(tracker.list())).toEqual([[1, 'New?']]);
  });
});

describe('TextQuestionTracker: pendingPrompt', () => {
  it('marked with the prompt; cleared when the prompt leaves the queue undelivered', async () => {
    const { tracker, state } = setup({ items: [user(1), answer(2, 'One? Two?')] });
    await tracker.ensureLoaded();
    const [one, two] = tracker.list();
    if (one === undefined || two === undefined) throw new Error('no questions');
    const uuid = sampleUuid(5);
    state.queued.add(uuid);
    tracker.markPending([one.id, 'tq:unknown:1'], uuid);
    expect(tracker.list().map((q) => q.pendingPrompt)).toEqual([uuid, null]);
    tracker.queueChanged();
    expect(tracker.list()[0]?.pendingPrompt).toBe(uuid);
    state.queued.delete(uuid);
    tracker.queueChanged();
    expect(tracker.list().map((q) => q.pendingPrompt)).toEqual([null, null]);
  });

  it('marks before the load apply after it; a stored mark without its prompt in the queue is cleared', async () => {
    const stored: TextQuestionsFile = {
      schemaVersion: TEXT_QUESTIONS_SCHEMA_VERSION,
      conversationId: CONV,
      afterOrder: 1,
      nextNumber: 3,
      questions: [
        {
          id: textQuestionIdOf('a2', 1),
          number: 1,
          source: 'detected',
          kind: 'sentence',
          itemId: 'a2',
          alsoIn: [],
          text: 'One?',
          context: 'One? Two?',
          section: null,
          quote: null,
          dismissed: false,
          answer: 'A',
          pendingPrompt: sampleUuid(1),
          updatedAt: SAMPLE_TIME,
        },
      ],
    };
    const { tracker, state } = setup({ stored, items: [user(1), answer(2, 'One? Two?')] });
    state.queued.add(sampleUuid(2));
    tracker.markPending([textQuestionIdOf('a2', 2)], sampleUuid(2));
    await tracker.ensureLoaded();
    expect(tracker.list().map((q) => [q.number, q.pendingPrompt])).toEqual([
      [1, null],
      // Not in the file yet: the file's next number.
      [3, sampleUuid(2)],
    ]);
  });
});

describe('TextQuestionTracker: commands', () => {
  async function loaded() {
    const s = setup({ items: [user(1), answer(2, 'One? Two?')] });
    await s.tracker.ensureLoaded();
    return s;
  }

  it('update: answer and dismissal; unchanged → no publish; unknown id → VALIDATION_FAILED', async () => {
    const { tracker, published } = await loaded();
    const [one] = tracker.list();
    if (one === undefined) throw new Error('no question');
    expect(await tracker.update(one.id, { answer: 'Yes' })).toMatchObject({
      answer: 'Yes',
      dismissed: false,
    });
    expect(await tracker.update(one.id, { dismissed: true })).toMatchObject({
      answer: 'Yes',
      dismissed: true,
    });
    const count = published.length;
    await tracker.update(one.id, { dismissed: true });
    expect(published).toHaveLength(count);
    await expect(tracker.update('tq:nope:1', { answer: 'x' })).rejects.toMatchObject({
      error: {
        code: 'VALIDATION_FAILED',
        params: { field: 'textQuestionId', reason: 'unknown_text_question' },
      },
    });
  });

  it('dismissMany: all ids checked first (unknown, passage), undo restores exactly these', async () => {
    const { tracker } = await loaded();
    const [one, two] = tracker.list();
    if (one === undefined || two === undefined) throw new Error('no questions');
    const passage = await tracker.addPassage('a2', { quote: 'One', prefix: '', suffix: '' }, '');
    await expect(tracker.dismissMany([one.id, passage.id], true)).rejects.toMatchObject({
      error: { params: { reason: 'not_detected' } },
    });
    await expect(tracker.dismissMany([one.id, 'tq:nope:1'], true)).rejects.toMatchObject({
      error: { params: { reason: 'unknown_text_question' } },
    });
    expect(tracker.list().every((q) => !q.dismissed)).toBe(true);
    await tracker.update(one.id, { dismissed: true });
    // "Hide all" sends the visible ones; its undo only these – the single dismissal stays.
    await tracker.dismissMany([two.id], true);
    await tracker.dismissMany([two.id], false);
    expect(tracker.list().map((q) => [q.id, q.dismissed])).toEqual([
      [one.id, true],
      [two.id, false],
      [passage.id, false],
    ]);
  });

  it('addPassage: own number, only items of the window, at most the limit; dismissed: true deletes it', async () => {
    const { tracker, emit } = await loaded();
    const passage = await tracker.addPassage('a2', { quote: 'Tell me', prefix: 'x', suffix: 'y' }, 'Sure');
    expect(passage).toMatchObject({
      id: sampleId('qp', 1),
      number: 3,
      source: 'passage',
      kind: 'passage',
      text: 'Tell me',
      quote: { quote: 'Tell me', prefix: 'x', suffix: 'y' },
      answer: 'Sure',
    });
    await expect(tracker.addPassage('a9', { quote: 'x', prefix: '', suffix: '' }, '')).rejects.toMatchObject({
      error: { params: { field: 'itemId', reason: 'not_in_window' } },
    });
    expect(await tracker.update(passage.id, { dismissed: true })).toBeNull();
    expect(tracker.list().some((q) => q.id === passage.id)).toBe(false);
    for (let i = 0; i < LIMITS.textQuestionPassagesMax; i += 1) {
      await tracker.addPassage('a2', { quote: `p${String(i)}`, prefix: '', suffix: '' }, '');
    }
    await expect(
      tracker.addPassage('a2', { quote: 'more', prefix: '', suffix: '' }, ''),
    ).rejects.toMatchObject({ error: { params: { reason: 'too_many_passages' } } });
    // A new detected question still gets the next number after the passages.
    emit(upsert(answer(3, 'Later?')));
    expect(tracker.list().at(-1)).toMatchObject({
      text: 'Later?',
      number: 3 + LIMITS.textQuestionPassagesMax + 1,
    });
  });

  it('off: commands see no entries, passages are refused', async () => {
    const { tracker } = setup({ enabled: false, items: [answer(1, 'Q?')] });
    await expect(tracker.update(textQuestionIdOf('a1', 1), { answer: 'x' })).rejects.toMatchObject({
      error: { code: 'VALIDATION_FAILED' },
    });
    await expect(tracker.addPassage('a1', { quote: 'Q', prefix: '', suffix: '' }, '')).rejects.toMatchObject({
      error: { params: { field: 'textQuestionDetection', reason: 'disabled' } },
    });
  });
});

describe('TextQuestionTracker: notification and setting', () => {
  it('claims a notification only when a higher number appeared (per window)', async () => {
    const { tracker, emit } = setup({ items: [user(1), answer(2, 'One? Two?')] });
    await tracker.ensureLoaded();
    expect(tracker.claimNotification()).toEqual({ count: 2, preview: 'One?' });
    expect(tracker.claimNotification()).toBeNull();
    // A passage is no new question.
    await tracker.addPassage('a2', { quote: 'One', prefix: '', suffix: '' }, '');
    expect(tracker.claimNotification()).toBeNull();
    emit(upsert(answer(3, 'Three?')));
    expect(tracker.claimNotification()).toEqual({ count: 3, preview: 'One?' });
    emit(upsert(user(4, 'Reply')), upsert(answer(5, 'New one?')));
    expect(tracker.claimNotification()).toEqual({ count: 1, preview: 'New one?' });
  });

  it('nothing to report when every question is dismissed', async () => {
    const { tracker } = setup({ items: [user(1), answer(2, 'One?')] });
    await tracker.ensureLoaded();
    await tracker.dismissMany([textQuestionIdOf('a2', 1)], true);
    expect(tracker.claimNotification()).toBeNull();
  });

  it('off clears list, file and cache; on detects anew', async () => {
    const { tracker, store, published, state } = setup({ items: [user(1), answer(2, 'One?')] });
    await tracker.ensureLoaded();
    await tracker.update(textQuestionIdOf('a2', 1), { answer: 'Yes' });
    state.enabled = false;
    tracker.setEnabled(false, true);
    expect(tracker.list()).toEqual([]);
    expect(published.at(-1)).toEqual([]);
    expect(store.file(ENTRY)).toBeNull();
    state.enabled = true;
    tracker.setEnabled(true, true);
    await tracker.ensureLoaded();
    expect(tracker.list()).toEqual([expect.objectContaining({ number: 1, text: 'One?', answer: '' })]);
  });

  it('dispose: a running load is dropped (nothing saved or published)', async () => {
    const { tracker, store, published } = setup({ items: [answer(1, 'Q?')] });
    const loading = tracker.ensureLoaded();
    tracker.dispose();
    await loading;
    expect(published).toEqual([]);
    expect(store.saves).toEqual([]);
  });
});

describe('TextQuestionTracker: unreadable file (WP-167)', () => {
  it('stays "not loaded" and writes nothing; the next op reads again and keeps the stored answers', async () => {
    const first = setup({ items: [user(1), answer(2, 'Which name?')] });
    await first.tracker.ensureLoaded();
    const id = first.tracker.list()[0]?.id ?? '';
    await first.tracker.update(id, { answer: 'Parallax' });
    const file = first.store.file(ENTRY);
    if (file === null) throw new Error('no file');

    const { tracker, store, emit, published } = setup({
      items: [user(1), answer(2, 'Which name?')],
      stored: file,
    });
    const load = store.load.bind(store);
    store.load = () => Promise.reject(new Error('EACCES'));
    await tracker.ensureLoaded();
    expect(tracker.loaded).toBe(false);
    emit(upsert(answer(3, 'And which colour?')));
    await tracker.ensureLoaded();
    await expect(tracker.update(id, { answer: 'x' })).rejects.toMatchObject({
      error: { code: 'INTERNAL_ERROR' },
    });
    expect(store.saves).toEqual([]);
    expect(published).toEqual([]);

    store.load = load;
    await tracker.ensureLoaded();
    expect(tracker.list().map((q) => [q.text, q.answer])).toEqual([
      ['Which name?', 'Parallax'],
      ['And which colour?', ''],
    ]);
  });
});
