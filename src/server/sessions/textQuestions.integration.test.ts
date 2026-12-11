/**
 * WP-159 (ADR-311, §5.2, §7 "Server") – "questions in text" through the real manager with the
 * FakeBackend (`fake:rueckfragen`, echo turns and synthetic turns), memory stores and a virtual clock:
 * detection before `turn_result` (no "done" in between), numbers, `alsoIn`, new windows (own message
 * direct and queued, a prompt from the Claude app; not messages from elsewhere or Parallax' own
 * prompts), `/clear` and switching, `pendingPrompt` (delivered, withdrawn, cancelled, crash), the three
 * commands (also archived/external), persistence and the registry cache, the setting, notifications.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EntryId } from '@shared/common';
import { currentConversation } from '@shared/model';
import type { SessionOp } from '@shared/protocol';
import {
  SAMPLE_TIME,
  sampleConversation,
  sampleEntry,
  sampleExternalHandoff,
  sampleId,
  sampleTextQuestion,
} from '@shared/samples';
import { deriveDisplayStatus } from '@shared/status';
import { TEXT_QUESTIONS_SCHEMA_VERSION, type TextQuestion } from '@shared/text-questions';
import type { FixtureEvent } from '../backend/fixture';
import { eventsScenario } from '../backend/fakeBackend';
import {
  crash,
  dslContext,
  frame,
  input,
  events as join,
  permissionStep,
  streamedText,
  toEvents,
  toolResultMessage,
  toolUseBlock,
  turnClose,
  turnOpen,
  type DslContext,
} from '../backend/fake/dsl';
import {
  FAKE_TEXT_QUESTIONS_EXPECTED,
  FAKE_TEXT_QUESTIONS_KEYWORD,
  FAKE_TEXT_QUESTIONS_REPEATED,
} from '../backend/fake/textQuestions';
import type { ClientPresence } from '../sync/ports';
import type { NativeToasts, ToastShowOptions } from './nativeToasts';
import { msg } from './normalizer/synthetic/build';
import { createEngineHarness, type EngineHarness, type EngineHarnessOptions } from './testing/harness';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const harnesses: EngineHarness[] = [];

afterEach(async () => {
  for (const h of harnesses.splice(0)) {
    await h.close();
    expect(h.errors).toEqual([]);
  }
});

async function setup(options: EngineHarnessOptions = {}): Promise<EngineHarness> {
  const h = await createEngineHarness({ textQuestions: true, ...options });
  harnesses.push(h);
  return h;
}

async function restart(
  h: EngineHarness,
  options: Partial<EngineHarnessOptions> = {},
): Promise<EngineHarness> {
  harnesses.splice(harnesses.indexOf(h), 1);
  expect(h.errors).toEqual([]);
  const next = await h.restart(options);
  harnesses.push(next);
  return next;
}

/** A window that is neither focused nor visible (gets the notify); optionally without Web Notifications. */
function away(systemNotifications = true): ClientPresence {
  return {
    clientId: sampleId('cl', 1),
    presence: { focused: false, visible: false, viewingEntryId: null, typing: false, systemNotifications },
    lastFocusAt: new Date(Date.parse(SAMPLE_TIME) + 1),
    connectedAt: new Date(SAMPLE_TIME),
  };
}

async function questionsOf(h: EngineHarness, entryId: EntryId): Promise<TextQuestion[]> {
  return (await h.manager.loadView(entryId))?.detail.textQuestions ?? [];
}

const texts = (list: readonly TextQuestion[]) => list.map((q) => [q.number, q.text]);
const answers = (list: readonly TextQuestion[]) => list.map((q) => [q.answer, q.pendingPrompt]);

/** The `textQuestions` of every `detail.patch` published for the entry, in order. */
function patches(h: EngineHarness, entryId: EntryId): TextQuestion[][] {
  return h.publisher
    .opsOf(entryId)
    .flatMap((op: SessionOp) =>
      op.op === 'detail.patch' && op.patch.textQuestions !== undefined ? [op.patch.textQuestions] : [],
    );
}

function conversationId(h: EngineHarness, entryId: EntryId): string {
  const entry = h.stores.registry.get(entryId);
  if (entry === undefined) throw new Error('no entry');
  return currentConversation(entry).id;
}

async function idle(h: EngineHarness, entryId: EntryId): Promise<void> {
  await h.waitFor(() => h.facts(entryId).runState === 'idle' && h.facts(entryId).queuedPrompts === 0);
  await h.settle();
}

async function withQuestions(h: EngineHarness): Promise<EntryId> {
  const entryId = await h.create(FAKE_TEXT_QUESTIONS_KEYWORD);
  await idle(h, entryId);
  return entryId;
}

async function first(h: EngineHarness, entryId: EntryId): Promise<TextQuestion> {
  const [question] = await questionsOf(h, entryId);
  if (question === undefined) throw new Error('no question');
  return question;
}

// ---- synthetic turns: two questions before a Bash approval ----

const START = 'Start the check';
const REPLY = 'Ja, A zuerst.';
const BASH = { command: 'pnpm lint', description: 'Lint' };

interface ApprovalIds {
  start: string;
  reply: string;
  /** The Bash result (after the approval). */
  done: FixtureEvent[];
}

/**
 * A turn with two questions in its text before a Bash approval (the turn keeps running, a prompt
 * queues); `tail` follows the approval – `ids.reply` is the uuid of the queued reply `REPLY`.
 */
function questionsBeforeApproval(
  tail: (c: DslContext, ids: ApprovalIds) => FixtureEvent[][],
): FixtureEvent[] {
  const c = dslContext({ sessionId: '5e550000-0000-4000-8000-000000000159' });
  const tool = 'toolu_fake_lint';
  const ids = { start: c.ids.uuid(), reply: c.ids.uuid(), done: toolResultMessage(c, tool, 'ok') };
  return join(
    input(c, ids.start, START),
    turnOpen(c, ids.start),
    streamedText(c, 'Soll ich A zuerst prüfen? Oder lieber B?'),
    toolUseBlock(c, 'Bash', BASH, { toolUseId: tool }),
    permissionStep(c, { toolName: 'Bash', input: BASH, toolUseId: tool }),
    ...tail(c, ids),
  );
}

function lifecycle(c: DslContext, uuid: string, state: 'queued' | 'cancelled'): FixtureEvent[] {
  return toEvents([frame(c, msg({ type: 'command_lifecycle', command_uuid: uuid, state }))]);
}

async function allow(h: EngineHarness, entryId: EntryId): Promise<void> {
  const [decision] = await h.decisions(entryId);
  if (decision === undefined) throw new Error('no decision');
  await h.cmd({
    name: 'decision.respond',
    entryId,
    decisionId: decision.id,
    response: { kind: 'permission', response: { behavior: 'allow' } },
  });
  await h.settle();
}

/** Starts a `questionsBeforeApproval` entry up to the open approval and answers the first question. */
async function atApproval(h: EngineHarness): Promise<{ entryId: EntryId; question: TextQuestion }> {
  const entryId = await h.create(START);
  await h.waitFor(() => h.facts(entryId).decisions.permission === 1);
  await h.settle();
  const question = await first(h, entryId);
  await h.cmd({ name: 'textQuestions.update', entryId, textQuestionId: question.id, answer: 'Ja' });
  return { entryId, question };
}

async function sendAnswers(h: EngineHarness, entryId: EntryId, ids: readonly string[]): Promise<string> {
  const { messageUuid } = await h.cmd({
    name: 'session.sendPrompt',
    entryId,
    prompt: { text: REPLY },
    textQuestionIds: [...ids],
  });
  return messageUuid;
}

// =====================================================================================

describe('detection (fake:rueckfragen)', () => {
  it('finds the five questions before the turn ends: needs-text-reply, never "done" in between', async () => {
    const h = await setup();
    const entryId = await withQuestions(h);

    const list = await questionsOf(h, entryId);
    expect(list.map((q) => ({ text: q.text, section: q.section, kind: q.kind }))).toEqual(
      FAKE_TEXT_QUESTIONS_EXPECTED.map((q) => ({ ...q })),
    );
    expect(list.map((q) => q.number)).toEqual([1, 2, 3, 4, 5]);
    // The repeat of the interim question is one entry, marked in both items.
    const [repeated, second] = list;
    expect(repeated?.alsoIn).toEqual([second?.itemId]);
    expect(h.facts(entryId).openTextQuestions).toBe(5);
    expect(h.status(entryId).kind).toBe('needs-text-reply');
    expect(h.summary(entryId).textQuestionPreview).toBe(FAKE_TEXT_QUESTIONS_REPEATED);
    // No summary showed "done" between working and the questions.
    const kinds = h.publisher.summaries
      .filter((s) => s.summary.entryId === entryId)
      .map((s) => deriveDisplayStatus(s.summary.status, h.now()).kind);
    expect(kinds).toContain('working');
    expect(kinds).not.toContain('done');
    expect(kinds.at(-1)).toBe('needs-text-reply');
    // Saved with the conversation and the next number; published as detail.patch.
    expect(h.stores.textQuestions.file(entryId)).toMatchObject({
      conversationId: conversationId(h, entryId),
      nextNumber: 6,
      questions: list,
    });
    expect(patches(h, entryId).at(-1)).toEqual(list);
  });

  it('without the store (features.textQuestions off) nothing is detected', async () => {
    const h = await setup({ textQuestions: false });
    const entryId = await withQuestions(h);
    expect(await questionsOf(h, entryId)).toEqual([]);
    expect(h.status(entryId).kind).toBe('done');
    expect(patches(h, entryId)).toEqual([]);
  });
});

describe('windows', () => {
  it('an own message starts a new window (numbers from 1)', async () => {
    const h = await setup();
    const entryId = await withQuestions(h);
    await h.cmd({ name: 'session.sendPrompt', entryId, prompt: { text: 'Alles klar?' } });
    await idle(h, entryId);
    expect(texts(await questionsOf(h, entryId))).toEqual([[1, 'Echo: Alles klar?']]);
    expect(h.stores.textQuestions.file(entryId)?.nextNumber).toBe(2);
  });

  it("Parallax' own prompt (/rename of session.rename) keeps the window", async () => {
    const h = await setup();
    const entryId = await withQuestions(h);
    await h.cmd({ name: 'session.rename', entryId, title: 'Neuer Titel' });
    await idle(h, entryId);
    expect((await questionsOf(h, entryId)).map((q) => q.number)).toEqual([1, 2, 3, 4, 5]);
    expect(h.status(entryId).kind).toBe('needs-text-reply');
  });

  it('a message from elsewhere (origin other) keeps the window', async () => {
    const c = dslContext({ sessionId: '5e550000-0000-4000-8000-000000000160' });
    const prompt = c.ids.uuid();
    const scenario = join(
      input(c, prompt, START),
      turnOpen(c, prompt),
      streamedText(c, 'Soll ich A tun?'),
      turnClose(c, prompt),
      turnOpen(c, null),
      toEvents([
        frame(
          c,
          msg({
            type: 'user',
            message: { role: 'user', content: 'Note from a peer session' },
            parent_tool_use_id: null,
            origin: { kind: 'peer' },
          }),
        ),
      ]),
      streamedText(c, 'Und B?'),
      turnClose(c, null),
    );
    const h = await setup({ scenario: () => eventsScenario('text-questions-other', scenario) });
    const entryId = await h.create(START);
    await idle(h, entryId);
    expect(texts(await questionsOf(h, entryId))).toEqual([
      [1, 'Soll ich A tun?'],
      [2, 'Und B?'],
    ]);
  });

  it('a prompt typed in the Claude app (Remote Control) starts a new window', async () => {
    const h = await setup();
    const entryId = await withQuestions(h);
    await h.cmd({ name: 'session.setRemoteControl', entryId, enabled: true });
    await h.waitFor(() => h.summary(entryId).remoteControl.state === 'connected');
    await h.settle();
    await h.session(entryId).remotePrompt('Mach B', { answer: 'Mache B. Auch C?' });
    await idle(h, entryId);
    expect(texts(await questionsOf(h, entryId))).toEqual([[1, 'Auch C?']]);
  });

  it('/clear empties the list; the new conversation starts its own window', async () => {
    const h = await setup();
    const entryId = await withQuestions(h);
    await h.cmd({ name: 'session.sendPrompt', entryId, prompt: { text: '/clear' } });
    await h.waitFor(() => h.publisher.opsOf(entryId).some((op) => op.op === 'conversation.reset'));
    await idle(h, entryId);
    expect(await questionsOf(h, entryId)).toEqual([]);
    expect(h.facts(entryId).openTextQuestions).toBe(0);
    expect(h.summary(entryId).textQuestionPreview).toBeNull();
    expect(h.stores.textQuestions.file(entryId)).toMatchObject({
      conversationId: conversationId(h, entryId),
      questions: [],
    });
    await h.cmd({ name: 'session.sendPrompt', entryId, prompt: { text: 'Neu?' } });
    await idle(h, entryId);
    expect(texts(await questionsOf(h, entryId))).toEqual([[1, 'Echo: Neu?']]);
  });

  it('switching to the earlier conversation leaves the list empty', async () => {
    const h = await setup();
    const entryId = await withQuestions(h);
    const earlier = conversationId(h, entryId);
    await h.cmd({ name: 'session.sendPrompt', entryId, prompt: { text: '/clear' } });
    await h.waitFor(() => h.publisher.opsOf(entryId).some((op) => op.op === 'conversation.reset'));
    await idle(h, entryId);
    await h.cmd({ name: 'session.sendPrompt', entryId, prompt: { text: 'Hier?' } });
    await idle(h, entryId);
    expect(await questionsOf(h, entryId)).toHaveLength(1);
    await h.cmd({ name: 'session.switchConversation', entryId, conversationId: earlier });
    await h.settle();
    expect(await questionsOf(h, entryId)).toEqual([]);
    expect(h.facts(entryId).openTextQuestions).toBe(0);
    expect(h.stores.textQuestions.file(entryId)?.conversationId).toBe(earlier);
  });
});

describe('pendingPrompt', () => {
  it('set while the reply is queued; its delivery starts the new window', async () => {
    const scenario = questionsBeforeApproval((c, ids) => [
      input(c, ids.reply, REPLY),
      lifecycle(c, ids.reply, 'queued'),
      ids.done,
      streamedText(c, 'Lint ist sauber.'),
      turnClose(c, ids.start, { idle: false }),
      turnOpen(c, ids.reply),
      streamedText(c, 'Mache A. Danach C?'),
      turnClose(c, ids.reply),
    ]);
    const h = await setup({ scenario: () => eventsScenario('text-questions-queued', scenario) });
    const { entryId, question } = await atApproval(h);
    expect(h.facts(entryId).openTextQuestions).toBe(2);
    const uuid = await sendAnswers(h, entryId, [question.id]);
    expect(answers(await questionsOf(h, entryId))).toEqual([
      ['Ja', uuid],
      ['', null],
    ]);
    await allow(h, entryId);
    await idle(h, entryId);
    expect(texts(await questionsOf(h, entryId))).toEqual([[1, 'Danach C?']]);
    expect(h.sessions(entryId).flatMap((s) => s.diagnostics)).toEqual([]);
  });

  it('withdrawn from the queue → the answers are sendable again', async () => {
    const scenario = questionsBeforeApproval((c, ids) => [
      ids.done,
      streamedText(c, 'Lint ist sauber.'),
      turnClose(c, ids.start),
    ]);
    const h = await setup({ scenario: () => eventsScenario('text-questions-withdraw', scenario) });
    const { entryId, question } = await atApproval(h);
    const uuid = await sendAnswers(h, entryId, [question.id]);
    expect((await questionsOf(h, entryId))[0]?.pendingPrompt).toBe(uuid);
    expect(await h.cmd({ name: 'session.withdrawQueued', entryId, messageUuid: uuid })).toEqual({
      withdrawn: true,
      text: REPLY,
    });
    expect(answers(await questionsOf(h, entryId))).toEqual([
      ['Ja', null],
      ['', null],
    ]);
    expect(h.stores.textQuestions.file(entryId)?.questions[0]?.pendingPrompt).toBeNull();
  });

  it('cancelled by the CLI → cleared', async () => {
    const scenario = questionsBeforeApproval((c, ids) => [
      input(c, ids.reply, REPLY),
      lifecycle(c, ids.reply, 'queued'),
      lifecycle(c, ids.reply, 'cancelled'),
      ids.done,
      streamedText(c, 'Lint ist sauber.'),
      turnClose(c, ids.start),
    ]);
    const h = await setup({ scenario: () => eventsScenario('text-questions-cancelled', scenario) });
    const { entryId, question } = await atApproval(h);
    await sendAnswers(h, entryId, [question.id]);
    await allow(h, entryId);
    await idle(h, entryId);
    expect(answers(await questionsOf(h, entryId))).toEqual([
      ['Ja', null],
      ['', null],
    ]);
    expect(h.status(entryId).kind).toBe('needs-text-reply');
  });

  it('the process crashes with the reply queued (like queued-then-crash) → cleared, also after a restart', async () => {
    const scenario = questionsBeforeApproval((c, ids) => [
      input(c, ids.reply, REPLY),
      lifecycle(c, ids.reply, 'queued'),
      crash(1),
    ]);
    let h = await setup({ scenario: () => eventsScenario('text-questions-crash', scenario) });
    const { entryId, question } = await atApproval(h);
    await allow(h, entryId);
    await sendAnswers(h, entryId, [question.id]);
    await h.waitFor(() => h.facts(entryId).runState === 'error');
    await h.settle();
    const expected = [
      ['Ja', null],
      ['', null],
    ];
    expect(answers(await questionsOf(h, entryId))).toEqual(expected);
    h = await restart(h);
    expect(answers(await questionsOf(h, entryId))).toEqual(expected);
  });
});

describe('commands', () => {
  it('update, dismissMany with undo, addPassage – published, counted, saved', async () => {
    const h = await setup();
    const entryId = await withQuestions(h);
    const list = await questionsOf(h, entryId);
    const [q1, q2, q3] = list;
    if (q1 === undefined || q2 === undefined || q3 === undefined) throw new Error('no questions');

    const updated = await h.cmd({
      name: 'textQuestions.update',
      entryId,
      textQuestionId: q1.id,
      answer: 'Ja, bitte',
    });
    expect(updated.textQuestion).toMatchObject({ id: q1.id, answer: 'Ja, bitte', dismissed: false });
    await h.cmd({ name: 'textQuestions.update', entryId, textQuestionId: q2.id, dismissed: true });
    expect(h.facts(entryId).openTextQuestions).toBe(4);

    const visible = list.filter((q) => q.id !== q2.id).map((q) => q.id);
    await h.cmd({ name: 'textQuestions.dismissMany', entryId, textQuestionIds: visible, dismissed: true });
    expect(h.facts(entryId).openTextQuestions).toBe(0);
    expect(h.status(entryId).kind).toBe('done');
    await h.cmd({ name: 'textQuestions.dismissMany', entryId, textQuestionIds: visible, dismissed: false });
    // The single dismissal stays.
    expect((await questionsOf(h, entryId)).map((q) => q.dismissed)).toEqual([
      false,
      true,
      false,
      false,
      false,
    ]);
    expect(h.status(entryId).kind).toBe('needs-text-reply');

    const { textQuestion: passage } = await h.cmd({
      name: 'textQuestions.addPassage',
      entryId,
      itemId: q3.itemId,
      quote: { quote: 'Die Doku passe ich danach an.' },
      answer: 'Bitte auch englisch.',
    });
    expect(passage).toMatchObject({
      source: 'passage',
      kind: 'passage',
      number: 6,
      answer: 'Bitte auch englisch.',
    });
    // A passage is no question: the count stays.
    expect(h.facts(entryId).openTextQuestions).toBe(4);
    expect(
      await h.cmd({ name: 'textQuestions.update', entryId, textQuestionId: passage.id, dismissed: true }),
    ).toEqual({ textQuestion: null });
    const now = await questionsOf(h, entryId);
    expect(now).toHaveLength(5);
    expect(patches(h, entryId).at(-1)).toEqual(now);
    await h.manager.shutdown();
    expect(h.stores.textQuestions.file(entryId)?.questions).toEqual(now);
  });

  it('errors: unknown id, a passage in dismissMany, an item outside the window', async () => {
    const h = await setup();
    const entryId = await withQuestions(h);
    const q1 = await first(h, entryId);
    expect(
      await h.cmdError({ name: 'textQuestions.update', entryId, textQuestionId: 'tq:nope:1', answer: 'x' }),
    ).toMatchObject({ code: 'VALIDATION_FAILED', params: { reason: 'unknown_text_question' } });
    const { textQuestion: passage } = await h.cmd({
      name: 'textQuestions.addPassage',
      entryId,
      itemId: q1.itemId,
      quote: { quote: 'Ich schaue mir dafür die Dateien an.' },
    });
    expect(
      await h.cmdError({
        name: 'textQuestions.dismissMany',
        entryId,
        textQuestionIds: [q1.id, passage.id],
        dismissed: true,
      }),
    ).toMatchObject({ code: 'VALIDATION_FAILED', params: { reason: 'not_detected' } });
    // Checked before anything changed.
    expect((await first(h, entryId)).dismissed).toBe(false);
    expect(
      await h.cmdError({
        name: 'textQuestions.addPassage',
        entryId,
        itemId: 'not-in-the-window',
        quote: { quote: 'x' },
      }),
    ).toMatchObject({ code: 'VALIDATION_FAILED', params: { reason: 'not_in_window' } });
  });

  it('allowed for archived entries (archiving keeps the questions)', async () => {
    const h = await setup();
    const entryId = await withQuestions(h);
    const q1 = await first(h, entryId);
    await h.cmd({ name: 'session.setArchived', entryId, archived: true });
    await h.settle();
    await h.cmd({ name: 'textQuestions.update', entryId, textQuestionId: q1.id, answer: 'Archiviert' });
    await h.cmd({ name: 'textQuestions.dismissMany', entryId, textQuestionIds: [q1.id], dismissed: true });
    expect(await first(h, entryId)).toMatchObject({ answer: 'Archiviert', dismissed: true });
    await h.cmd({ name: 'session.setArchived', entryId, archived: false });
    expect(h.facts(entryId).openTextQuestions).toBe(4);
  });

  it('allowed for external entries (the stored list, no process starts)', async () => {
    const conversation = sampleConversation();
    const entry = sampleEntry({
      id: sampleId('en', 72),
      external: sampleExternalHandoff(),
      lastRunState: 'external',
      conversations: [conversation],
      openTextQuestions: 1,
    });
    const question = sampleTextQuestion();
    const h = await setup({
      seed: {
        entries: [entry],
        textQuestions: [
          {
            entryId: entry.id,
            file: {
              schemaVersion: TEXT_QUESTIONS_SCHEMA_VERSION,
              conversationId: conversation.id,
              afterOrder: -1,
              nextNumber: 2,
              questions: [question],
            },
          },
        ],
      },
    });
    expect(
      await h.cmd({
        name: 'textQuestions.update',
        entryId: entry.id,
        textQuestionId: question.id,
        answer: 'Später',
      }),
    ).toMatchObject({ textQuestion: { answer: 'Später' } });
    await h.cmd({
      name: 'textQuestions.dismissMany',
      entryId: entry.id,
      textQuestionIds: [question.id],
      dismissed: true,
    });
    expect(h.facts(entry.id).openTextQuestions).toBe(0);
    expect(h.sessions(entry.id)).toEqual([]);
  });
});

describe('persistence and the registry cache', () => {
  it('a restart shows the cached state before any load; the file restores the list, nothing is overwritten', async () => {
    let h = await setup();
    const entryId = await withQuestions(h);
    const q1 = await first(h, entryId);
    await h.cmd({ name: 'textQuestions.update', entryId, textQuestionId: q1.id, answer: 'Gemerkt' });
    const list = await questionsOf(h, entryId);
    const loads = h.stores.textQuestions.loads.length;
    h = await restart(h);
    // Status and preview from the registry cache; no file read at the start.
    expect(h.status(entryId).kind).toBe('needs-text-reply');
    expect(h.summary(entryId).textQuestionPreview).toBe(FAKE_TEXT_QUESTIONS_REPEATED);
    expect(h.stores.textQuestions.loads).toHaveLength(loads);
    expect(await questionsOf(h, entryId)).toEqual(list);
    const [, q2] = list;
    if (q2 === undefined) throw new Error('no question');
    await h.cmd({ name: 'textQuestions.update', entryId, textQuestionId: q2.id, answer: 'Zwei' });
    expect((await questionsOf(h, entryId)).map((q) => q.answer).slice(0, 3)).toEqual(['Gemerkt', 'Zwei', '']);
  });

  it('after a restart the first save holds the stored list (loaded before the first item)', async () => {
    let h = await setup();
    const entryId = await withQuestions(h);
    h = await restart(h);
    const saves = h.stores.textQuestions.saves.length;
    await h.cmd({ name: 'session.sendPrompt', entryId, prompt: { text: 'Weiter.' } });
    await idle(h, entryId);
    const after = h.stores.textQuestions.saves.slice(saves).filter((s) => s.entryId === entryId);
    expect(after[0]?.file?.questions).toHaveLength(5);
    expect(after.at(-1)?.file?.questions).toEqual([]);
    expect(h.status(entryId).kind).toBe('done');
  });

  it('removing the entry deletes the file', async () => {
    const h = await setup();
    const entryId = await withQuestions(h);
    await h.cmd({ name: 'session.remove', entryId });
    await h.settle();
    expect(h.stores.textQuestions.removed).toContain(entryId);
    expect(h.stores.textQuestions.file(entryId)).toBeNull();
  });
});

describe('setting textQuestionDetection', () => {
  it('off clears list, cache and facts; on detects the open entry anew', async () => {
    const h = await setup();
    const entryId = await withQuestions(h);
    const q1 = await first(h, entryId);
    await h.cmd({ name: 'textQuestions.update', entryId, textQuestionId: q1.id, answer: 'Weg' });
    await h.cmd({ name: 'settings.update', patch: { textQuestionDetection: false } });
    await h.settle();
    expect(await questionsOf(h, entryId)).toEqual([]);
    expect(h.facts(entryId).openTextQuestions).toBe(0);
    expect(h.summary(entryId).textQuestionPreview).toBeNull();
    expect(h.status(entryId).kind).toBe('done');
    expect(h.stores.textQuestions.file(entryId)).toBeNull();
    expect(
      await h.cmdError({ name: 'textQuestions.update', entryId, textQuestionId: q1.id, answer: 'x' }),
    ).toMatchObject({ code: 'VALIDATION_FAILED' });

    await h.cmd({ name: 'settings.update', patch: { textQuestionDetection: true } });
    await h.settle();
    const again = await questionsOf(h, entryId);
    expect(again.map((q) => q.number)).toEqual([1, 2, 3, 4, 5]);
    expect(again[0]?.answer).toBe('');
    expect(h.status(entryId).kind).toBe('needs-text-reply');
  });

  it('off at the start: a stale registry cache counts no more', async () => {
    let h = await setup();
    const entryId = await withQuestions(h);
    h.stores.settings.update({ textQuestionDetection: false });
    h = await restart(h);
    expect(h.facts(entryId).openTextQuestions).toBe(0);
    expect(h.summary(entryId).textQuestionPreview).toBeNull();
    expect(h.status(entryId).kind).not.toBe('needs-text-reply');
  });
});

describe('notifications', () => {
  function recordingToasts() {
    const shown: { kind: string; options: ToastShowOptions | undefined }[] = [];
    const toasts: NativeToasts = {
      available: () => true,
      show: (_entryId, kind, _title, options) => {
        shown.push({ kind, options });
      },
      clear: () => undefined,
      showSchedule: () => undefined,
      idle: () => Promise.resolve(),
    };
    return { shown, toasts };
  }

  it('one "question" with the first question and the count instead of "done"', async () => {
    const h = await setup({ presence: [away()] });
    const entryId = await withQuestions(h);
    expect(h.publisher.notifications.map((n) => n.notification)).toEqual([
      expect.objectContaining({
        kind: 'question',
        entryId,
        body: FAKE_TEXT_QUESTIONS_REPEATED,
        textQuestionCount: 5,
      }),
    ]);
  });

  it('the native toast carries text and count', async () => {
    const { shown, toasts } = recordingToasts();
    const h = await setup({ presence: [away(false)], toasts });
    await withQuestions(h);
    expect(shown.map((s) => [s.kind, s.options?.body, s.options?.textQuestionCount])).toEqual([
      ['question', FAKE_TEXT_QUESTIONS_REPEATED, 5],
    ]);
  });

  it('a later turn without a new question reports nothing again; a new question does', async () => {
    const h = await setup({ presence: [away()] });
    const entryId = await withQuestions(h);
    expect(h.publisher.notifications).toHaveLength(1);
    // A turn of Parallax' own (/rename) keeps the window and adds no question.
    await h.cmd({ name: 'session.rename', entryId, title: 'Umbenannt' });
    await idle(h, entryId);
    expect(h.status(entryId).kind).toBe('needs-text-reply');
    expect(h.publisher.notifications).toHaveLength(1);
    await h.cmd({ name: 'session.sendPrompt', entryId, prompt: { text: 'Und jetzt?' } });
    await idle(h, entryId);
    expect(h.publisher.notifications.map((n) => [n.notification.kind, n.notification.body])).toEqual([
      ['question', FAKE_TEXT_QUESTIONS_REPEATED],
      ['question', 'Echo: Und jetzt?'],
    ]);
  });

  it('cleared when the last question is dismissed, but not while a decision is open', async () => {
    const scenario = questionsBeforeApproval((c, ids) => [
      ids.done,
      streamedText(c, 'Lint ist sauber.'),
      turnClose(c, ids.start),
    ]);
    const h = await setup({
      presence: [away()],
      scenario: () => eventsScenario('text-questions-clear', scenario),
    });
    const entryId = await h.create(START);
    await h.waitFor(() => h.facts(entryId).decisions.permission === 1);
    await h.settle();
    const ids = (await questionsOf(h, entryId)).map((q) => q.id);
    let cleared = h.publisher.cleared.length;
    await h.cmd({ name: 'textQuestions.dismissMany', entryId, textQuestionIds: ids, dismissed: true });
    expect(h.publisher.cleared.slice(cleared)).toEqual([]);
    await h.cmd({ name: 'textQuestions.dismissMany', entryId, textQuestionIds: ids, dismissed: false });
    await allow(h, entryId);
    await idle(h, entryId);
    expect(h.status(entryId).kind).toBe('needs-text-reply');
    cleared = h.publisher.cleared.length;
    await h.cmd({ name: 'textQuestions.dismissMany', entryId, textQuestionIds: ids, dismissed: true });
    expect(h.publisher.cleared.slice(cleared)).toEqual([entryId]);
  });
});
