/**
 * WP-159 (ADR-311, §5.2): the "questions in text" of one entry – the list of the current window
 * (Claude's text since the user's last own delivered message), its numbers, answers, dismissals and
 * passages. The tracker is the source of `SessionDetail.textQuestions`, the fact `openTextQuestions`
 * and the registry cache; it persists through the `TextQuestionStore` (`text-questions.json`).
 *
 * - **Load** (`ensureLoaded`): once per entry and server run – at the process start, the first view,
 *   the first `textQuestions.*` command, at the latest with the first relevant op (those wait in a
 *   buffer). The file of the current conversation is the base; the window's items are then replayed
 *   from the mirror, else the log (also when the window's start is no longer in the mirror), so items
 *   that reached the log without an op (history import) are detected too. Nothing is written before
 *   the load is done – a list is never overwritten with an empty one. WP-167: while the file cannot be
 *   read the list stays "not loaded" (ops go on waiting); the next op, view or command reads again.
 * - **Detect** incrementally: every finished, counting `assistant_text` after the window start is
 *   detected on its own (`detectTextQuestions`); entries of the same id keep number, answer, dismissal
 *   and `pendingPrompt`; new ones get `nextNumber` (never reused in the window); duplicates (§4.8) go to
 *   `alsoIn`; at most `LIMITS.textQuestionsMax` detected entries.
 * - **New window** with every delivered own `user_message` (not Parallax' own prompts – `markGenerated`
 *   – and not `origin: 'other'`); empty on `conversation.reset` (`/clear`, switch, fresh context).
 * - `pendingPrompt` (`markPending`) is cleared when its prompt leaves the queue undelivered
 *   (`queueChanged`; also at the load – after a restart nothing is queued).
 */
import { isDeepStrictEqual } from 'node:util';
import type { Logger } from 'pino';
import { LIMITS, type ConversationId, type EntryId } from '@shared/common';
import { makeError } from '@shared/errors';
import type { AssistantTextItem, TranscriptItem, UserMessageItem } from '@shared/model';
import type { SessionOp } from '@shared/protocol';
import {
  TEXT_QUESTIONS_SCHEMA_VERSION,
  countsForTextQuestions,
  detectTextQuestions,
  endsTextQuestionWindow,
  normalizeTextQuestion,
  openTextQuestionCount,
  textQuestionIdOf,
  textQuestionPreview,
  type DetectedTextQuestion,
  type TextQuestion,
  type TextQuestionQuote,
  type TextQuestionsFile,
} from '@shared/text-questions';
import type { TextQuestionStore } from '../../store/textQuestions';
import { CommandError } from '../../sync/ports';
import { looksGeneratedPrompt } from './generated';

/** A page of a conversation's items (mirror or log). */
export interface TextQuestionItemPage {
  items: readonly TranscriptItem[];
  hasEarlier: boolean;
}

/** What the tracker needs of its entry (`EntryState` implements it). */
export interface TextQuestionHost {
  readonly entryId: EntryId;
  /** The detection runs: a store is wired and the setting `textQuestionDetection` is on. */
  enabled(): boolean;
  now(): Date;
  /** The current conversation and its highest `order` so far. */
  conversation(): { id: ConversationId; lastOrder: number };
  /** The newest items of the current conversation (the mirror, else the end of the log). */
  readRecent(): Promise<TextQuestionItemPage>;
  /** Items of the current conversation before `beforeOrder` (the log), ascending. */
  readBefore(beforeOrder: number, limit: number): Promise<TextQuestionItemPage>;
  /** `messageUuid`s of the prompts still in the queue. */
  queuedUuids(): ReadonlySet<string>;
  /** The list changed (also once after the load): `detail.patch`, fact, registry cache. */
  publish(questions: readonly TextQuestion[]): void;
  /** `qp_…` id of a new passage. */
  newPassageId(): string;
  readonly store: TextQuestionStore | null;
  readonly log: Logger;
}

/** What a "questions in text" notification says (manager.ts). */
export interface TextQuestionNotice {
  /** Open questions (`notify.textQuestionCount`). */
  count: number;
  /** The first open question (`notify.body`). */
  preview: string;
}

/** Items read back at most to find the window's start (the window is rarely longer). */
export const TEXT_QUESTION_SCAN_MAX_ITEMS = 2000;
const SCAN_PAGE = 250;
/** Uuids of Parallax' own prompts kept (only the window's last own prompt matters). */
const GENERATED_KEEP = 100;

interface Window {
  conversationId: ConversationId;
  afterOrder: number;
  nextNumber: number;
  /** By `number`. */
  questions: TextQuestion[];
  /** Detections of the counted items seen in this window (not persisted; for `alsoIn` promotion and passages). */
  found: Map<string, DetectedTextQuestion[]>;
  /** Highest detected number at the last notification of this window (0 = none yet). */
  notified: number;
}

type Change = 'none' | 'saved' | 'list';

function emptyWindow(conversationId: ConversationId, afterOrder: number): Window {
  return {
    conversationId,
    afterOrder: Math.max(-1, afterOrder),
    nextNumber: 1,
    questions: [],
    found: new Map(),
    notified: 0,
  };
}

/** Duplicate key of §4.8 (as `mergeDetectedTextQuestions` in `@shared/text-questions`): text + heading. */
function keyOf(question: { text: string; section: string | null }): string {
  const section = question.section === null ? '\u0001' : normalizeTextQuestion(question.section);
  return `${normalizeTextQuestion(question.text)}\u0000${section}`;
}

function byNumber(a: TextQuestion, b: TextQuestion): number {
  return a.number - b.number;
}

function isDetected(question: TextQuestion): boolean {
  return question.source === 'detected';
}

/** Replaces the window's entries by `update` (the same object = unchanged); true when one changed. */
function mapQuestions(w: Window, update: (question: TextQuestion) => TextQuestion): boolean {
  const before = w.questions;
  w.questions = before.map(update);
  return w.questions.some((question, index) => question !== before[index]);
}

function invalid(field: string, reason: string): CommandError {
  return new CommandError(makeError('VALIDATION_FAILED', { field, reason }));
}

function relevant(op: SessionOp): boolean {
  if (op.op === 'conversation.reset' || op.op === 'item.remove') return true;
  return op.op === 'item.upsert' && (op.item.kind === 'user_message' || op.item.kind === 'assistant_text');
}

export class TextQuestionTracker {
  /** null = not loaded (or detection off). */
  private window: Window | null = null;
  private loading: Promise<void> | null = null;
  /** Bumped by every reset of the tracker: a load that started before it is dropped. */
  private generation = 0;
  /**
   * Relevant ops that arrived before the load was done, each with the conversation's `lastOrder` at
   * that moment (where a reset's new window starts).
   */
  private buffer: { op: SessionOp; lastOrder: number }[] = [];
  /** `markPending` calls before the load was done. */
  private marks: { ids: readonly string[]; messageUuid: string }[] = [];
  private readonly generated = new Set<string>();

  constructor(private readonly host: TextQuestionHost) {}

  /** The current list (a copy); [] while not loaded or off. */
  list(): TextQuestion[] {
    return this.window === null ? [] : structuredClone(this.window.questions);
  }

  get loaded(): boolean {
    return this.window !== null;
  }

  /** Loads the list once (never rejects; resolves at once while off). */
  ensureLoaded(): Promise<void> {
    if (this.window !== null || !this.host.enabled()) return Promise.resolve();
    this.loading ??= this.load(this.generation);
    return this.loading;
  }

  /** `deliverPrompt`: a prompt of Parallax' own (continue, implement, fresh context, `/rename`). */
  markGenerated(messageUuid: string): void {
    this.generated.add(messageUuid);
    if (this.generated.size <= GENERATED_KEEP) return;
    const oldest = this.generated.values().next();
    if (oldest.done !== true) this.generated.delete(oldest.value);
  }

  /** The op path (`EntryState.emit`, after the mirror): items, removals, resets. */
  observe(ops: readonly SessionOp[]): void {
    if (!this.host.enabled()) return;
    const { lastOrder } = this.host.conversation();
    if (this.window === null) {
      const kept = ops.filter(relevant);
      if (kept.length === 0) return;
      for (const op of kept) this.buffer.push({ op, lastOrder });
      void this.ensureLoaded();
      return;
    }
    let change: Change = 'none';
    for (const op of ops) change = merge(change, this.apply(op, lastOrder));
    this.commit(change);
  }

  /**
   * `session.sendPrompt {textQuestionIds}`: these entries go out with the prompt `messageUuid` (shown
   * as "sent (queued)" until it is delivered or leaves the queue). Unknown ids are ignored.
   */
  markPending(ids: readonly string[], messageUuid: string): void {
    if (ids.length === 0 || !this.host.enabled()) return;
    if (this.window === null) {
      this.marks.push({ ids, messageUuid });
      void this.ensureLoaded();
      return;
    }
    this.commit(this.applyMark(this.window, ids, messageUuid));
  }

  /** After every queue change: an entry whose prompt left the queue undelivered is sendable again. */
  queueChanged(): void {
    if (this.window === null) return;
    this.commit(this.releasePending(this.window));
  }

  /** `textQuestions.update`: answer and/or dismissal; a passage with `dismissed: true` is deleted (null). */
  async update(
    textQuestionId: string,
    change: { answer?: string | undefined; dismissed?: boolean | undefined },
  ): Promise<TextQuestion | null> {
    const w = await this.loadedWindow();
    const index = w?.questions.findIndex((q) => q.id === textQuestionId) ?? -1;
    const current = w?.questions[index];
    if (w === null || current === undefined) throw invalid('textQuestionId', 'unknown_text_question');
    if (current.source === 'passage' && change.dismissed === true) {
      w.questions.splice(index, 1);
      this.commit('list');
      return null;
    }
    let next = current;
    if (change.answer !== undefined && change.answer !== current.answer)
      next = { ...next, answer: change.answer };
    if (isDetected(current) && change.dismissed !== undefined && change.dismissed !== current.dismissed) {
      next = { ...next, dismissed: change.dismissed };
    }
    if (next === current) return structuredClone(current);
    next = { ...next, updatedAt: this.host.now().toISOString() };
    w.questions[index] = next;
    this.commit('list');
    return structuredClone(next);
  }

  /** `textQuestions.dismissMany`: only detected questions (all ids checked first). */
  async dismissMany(ids: readonly string[], dismissed: boolean): Promise<void> {
    const w = await this.loadedWindow();
    const wanted = new Set(ids);
    for (const id of wanted) {
      const question = w?.questions.find((q) => q.id === id);
      if (question === undefined) throw invalid('textQuestionIds', 'unknown_text_question');
      if (!isDetected(question)) throw invalid('textQuestionIds', 'not_detected');
    }
    if (w === null) return;
    const at = this.host.now().toISOString();
    const changed = mapQuestions(w, (q) =>
      !wanted.has(q.id) || q.dismissed === dismissed ? q : { ...q, dismissed, updatedAt: at },
    );
    if (changed) this.commit('list');
  }

  /** `textQuestions.addPassage`: a marked passage of a counted item in the window (own number). */
  async addPassage(itemId: string, quote: TextQuestionQuote, answer: string): Promise<TextQuestion> {
    const w = await this.loadedWindow();
    if (w === null) throw invalid('textQuestionDetection', 'disabled');
    if (!w.found.has(itemId)) throw invalid('itemId', 'not_in_window');
    const passages = w.questions.filter((q) => q.source === 'passage').length;
    if (passages >= LIMITS.textQuestionPassagesMax) throw invalid('itemId', 'too_many_passages');
    const question: TextQuestion = {
      id: this.host.newPassageId(),
      number: w.nextNumber,
      source: 'passage',
      kind: 'passage',
      itemId,
      alsoIn: [],
      text: quote.quote,
      context: '',
      section: null,
      quote: { ...quote },
      dismissed: false,
      answer,
      pendingPrompt: null,
      updatedAt: this.host.now().toISOString(),
    };
    w.nextNumber += 1;
    w.questions.push(question);
    this.commit('list');
    return structuredClone(question);
  }

  /**
   * A "questions in text" notification may go out: only when a detected question with a higher
   * number than at the last notification of this window exists (a turn of a background agent does not
   * report the same questions again). Marks them as reported.
   */
  claimNotification(): TextQuestionNotice | null {
    const w = this.window;
    if (w === null) return null;
    const preview = textQuestionPreview(w.questions);
    const count = openTextQuestionCount(w.questions);
    let highest = 0;
    for (const q of w.questions) if (isDetected(q)) highest = Math.max(highest, q.number);
    if (preview === null || count === 0 || highest <= w.notified) return null;
    w.notified = highest;
    return { count, preview };
  }

  /**
   * The setting `textQuestionDetection` changed. Off: list, file and cache are cleared (facts 0).
   * On: the next load detects the window anew (`reload` = load now – the entry is open or runs).
   */
  setEnabled(enabled: boolean, reload: boolean): void {
    this.reset();
    if (!enabled) {
      try {
        this.host.store?.save(this.host.entryId, null);
      } catch (error) {
        this.host.log.error(
          { err: error, entryId: this.host.entryId },
          'text questions could not be cleared',
        );
      }
      this.host.publish([]);
      return;
    }
    if (reload) void this.ensureLoaded();
  }

  /** Entry removed: nothing more is loaded, saved or published. */
  dispose(): void {
    this.reset();
  }

  // ---- internals ----

  private reset(): void {
    this.generation += 1;
    this.window = null;
    this.loading = null;
    this.buffer = [];
    this.marks = [];
  }

  /** The loaded window; null while off (commands then see no entries). Throws while it is unreadable. */
  private async loadedWindow(): Promise<Window | null> {
    await this.ensureLoaded();
    if (!this.host.enabled()) return null;
    if (this.window === null) {
      throw new CommandError(makeError('INTERNAL_ERROR', { reason: 'text_questions_unreadable' }));
    }
    return this.window;
  }

  private isGenerated(item: UserMessageItem, scanned: boolean): boolean {
    return this.generated.has(item.id) || (scanned && looksGeneratedPrompt(item));
  }

  private async load(generation: number): Promise<void> {
    const { entryId, log } = this.host;
    try {
      let file: TextQuestionsFile | null;
      try {
        file = (await this.host.store?.load(entryId)) ?? null;
      } catch (error) {
        log.warn({ err: error, entryId }, 'text questions file unreadable – tried again later');
        return;
      }
      if (generation !== this.generation) return;
      const conversation = this.host.conversation();
      const stored = file !== null && file.conversationId === conversation.id ? file : null;
      let items: TranscriptItem[] = [];
      try {
        items = await this.readWindowItems(stored?.afterOrder ?? null);
      } catch (error) {
        // The stored list stays as it is; new items are detected as they come.
        log.warn({ err: error, entryId }, 'text questions: the window could not be read');
      }
      if (generation !== this.generation) return;
      // A switch or reset while reading: the buffered reset starts the right window anyway.
      const w: Window =
        stored === null
          ? emptyWindow(conversation.id, this.scanStart(items))
          : {
              ...emptyWindow(stored.conversationId, stored.afterOrder),
              nextNumber: stored.nextNumber,
              questions: [...stored.questions].sort(byNumber),
            };
      for (const item of items) this.applyItem(w, item, true);
      this.window = w;
      const buffered = this.buffer;
      const marks = this.marks;
      this.buffer = [];
      this.marks = [];
      for (const { op, lastOrder } of buffered) this.apply(op, lastOrder);
      for (const mark of marks) this.applyMark(this.window, mark.ids, mark.messageUuid);
      this.releasePending(this.window);
      // Published once in any case: the registry cache may be stale (the file is the source).
      this.commit('list');
    } catch (error) {
      log.error({ err: error, entryId }, 'text questions could not be loaded');
    } finally {
      if (generation === this.generation) this.loading = null;
    }
  }

  /** `afterOrder` of a window detected without a file: the last own message among the items read. */
  private scanStart(items: readonly TranscriptItem[]): number {
    let afterOrder = -1;
    const first = items[0];
    // The window's start was not found within the items read: they all count.
    if (first !== undefined) afterOrder = first.order - 1;
    for (const item of items) {
      if (item.kind === 'user_message' && this.endsWindow(item, true))
        afterOrder = Math.max(afterOrder, item.order);
    }
    return afterOrder;
  }

  private endsWindow(item: UserMessageItem, scanned: boolean): boolean {
    return endsTextQuestionWindow(item, (message) => this.isGenerated(message, scanned));
  }

  /**
   * The items of the current window, ascending: the newest items, then earlier pages of the log
   * until an item at or before `afterOrder` (known window) or an own message (unknown window) was read
   * – at most `TEXT_QUESTION_SCAN_MAX_ITEMS`. A window without a file whose start was not found counts
   * from the first item read.
   */
  private async readWindowItems(afterOrder: number | null): Promise<TranscriptItem[]> {
    const page = await this.host.readRecent();
    let items = [...page.items];
    let hasEarlier = page.hasEarlier;
    const reached = (): boolean => {
      const first = items[0];
      if (first === undefined) return false;
      if (afterOrder !== null) return first.order <= afterOrder;
      return items.some((item) => item.kind === 'user_message' && this.endsWindow(item, true));
    };
    while (hasEarlier && !reached() && items.length < TEXT_QUESTION_SCAN_MAX_ITEMS) {
      const first = items[0];
      if (first === undefined) break;
      const earlier = await this.host.readBefore(first.order, SCAN_PAGE);
      if (earlier.items.length === 0) break;
      items = [...earlier.items, ...items];
      hasEarlier = earlier.hasEarlier;
    }
    return items.sort((a, b) => a.order - b.order);
  }

  /**
   * One op on the loaded window; `lastOrder` = the conversation's end when the op was emitted (a
   * reset's window starts after it: a switch publishes the target's tail again, a new conversation
   * starts at order 1).
   */
  private apply(op: SessionOp, lastOrder: number): Change {
    let w = this.window;
    if (w === null) return 'none';
    const conversation = this.host.conversation();
    if (op.op === 'conversation.reset' || w.conversationId !== conversation.id) {
      const had = w.questions.length > 0;
      w = emptyWindow(conversation.id, lastOrder);
      this.window = w;
      if (op.op === 'conversation.reset') return had ? 'list' : 'saved';
    }
    if (op.op === 'item.upsert') return this.applyItem(w, op.item, false);
    if (op.op === 'item.remove') return this.dropItem(w, op.itemId);
    return 'none';
  }

  /** One item (op or scan) on the window `w`. */
  private applyItem(w: Window, item: TranscriptItem, scanned: boolean): Change {
    if (item.order <= w.afterOrder) return 'none';
    if (item.kind === 'user_message') {
      if (!this.endsWindow(item, scanned)) return 'none';
      const had = w.questions.length > 0;
      Object.assign(w, emptyWindow(w.conversationId, item.order));
      return had ? 'list' : 'saved';
    }
    if (item.kind !== 'assistant_text') return 'none';
    if (!countsForTextQuestions(item)) return this.dropItem(w, item.id);
    return this.detectItem(w, item);
  }

  private detectItem(w: Window, item: AssistantTextItem): Change {
    const found = detectTextQuestions(item.text);
    w.found.set(item.id, found);
    return this.mergeItem(w, item.id, found);
  }

  /** An item left the window (removed, no longer counted): its questions and passages go. */
  private dropItem(w: Window, itemId: string): Change {
    const known = w.found.delete(itemId);
    const refers = w.questions.some((q) => q.itemId === itemId || q.alsoIn.includes(itemId));
    if (!known && !refers) return 'none';
    const withoutPassages = w.questions.filter((q) => !(q.source === 'passage' && q.itemId === itemId));
    const removedPassage = withoutPassages.length !== w.questions.length;
    w.questions = withoutPassages;
    const change = this.mergeItem(w, itemId, []);
    return removedPassage ? 'list' : change;
  }

  /**
   * The detections `found` of one item replace what the window knew of it: entries of the item with
   * the same question keep their number, answer and dismissal (their id follows the question's
   * place); a question another item already has goes to that entry's `alsoIn`; new questions get the
   * next numbers (at most `LIMITS.textQuestionsMax` detected entries). A question that left the item
   * moves to the next item in its `alsoIn` (if that item's detections are known), else it goes.
   */
  private mergeItem(w: Window, itemId: string, found: readonly DetectedTextQuestion[]): Change {
    const at = this.host.now().toISOString();
    const before = w.questions;
    const firstByKey = new Map<string, DetectedTextQuestion>();
    for (const question of found) {
      const key = keyOf(question);
      if (!firstByKey.has(key)) firstByKey.set(key, question);
    }
    const mine = new Map<string, TextQuestion>();
    const others: TextQuestion[] = [];
    for (const q of before) {
      if (isDetected(q) && q.itemId === itemId) mine.set(keyOf(q), q);
      else others.push(q);
    }
    const otherKeys = new Set(others.filter(isDetected).map(keyOf));
    let detected = others.filter(isDetected).length;
    const kept: TextQuestion[] = [];
    const alsoInKeys = new Set<string>();
    for (const [key, question] of firstByKey) {
      const id = textQuestionIdOf(itemId, question.ordinal);
      const own = mine.get(key);
      if (own !== undefined) {
        mine.delete(key);
        const same =
          own.id === id &&
          own.text === question.text &&
          own.context === question.context &&
          own.section === question.section &&
          own.kind === question.kind;
        kept.push(
          same
            ? own
            : {
                ...own,
                id,
                text: question.text,
                context: question.context,
                section: question.section,
                kind: question.kind,
                updatedAt: at,
              },
        );
        continue;
      }
      if (otherKeys.has(key)) {
        alsoInKeys.add(key);
        continue;
      }
      if (detected + kept.length >= LIMITS.textQuestionsMax) continue;
      kept.push({
        id,
        number: w.nextNumber,
        source: 'detected',
        kind: question.kind,
        itemId,
        alsoIn: [],
        text: question.text,
        context: question.context,
        section: question.section,
        quote: null,
        dismissed: false,
        answer: '',
        pendingPrompt: null,
        updatedAt: at,
      });
      w.nextNumber += 1;
    }
    // Entries of the item whose question it no longer has: on to the next item that has it.
    const moved: TextQuestion[] = [];
    for (const [key, gone] of mine) {
      const promoted = this.promote(w, gone, key, at);
      if (promoted !== null) moved.push(promoted);
    }
    const updated = others.map((q) => {
      if (!isDetected(q)) return q;
      const has = q.alsoIn.includes(itemId);
      const wants = alsoInKeys.has(keyOf(q));
      if (has && !wants) return { ...q, alsoIn: q.alsoIn.filter((id) => id !== itemId) };
      if (!has && wants && q.alsoIn.length < LIMITS.textQuestionAlsoInMax) {
        return { ...q, alsoIn: [...q.alsoIn, itemId] };
      }
      return q;
    });
    detected = updated.filter(isDetected).length + kept.length;
    const next = [...updated, ...kept, ...moved.slice(0, Math.max(0, LIMITS.textQuestionsMax - detected))];
    next.sort(byNumber);
    if (isDeepStrictEqual(next, before)) return 'none';
    w.questions = next;
    return 'list';
  }

  /** `gone` left its item: the first item in its `alsoIn` with known detections takes it over. */
  private promote(w: Window, gone: TextQuestion, key: string, at: string): TextQuestion | null {
    for (const [index, candidate] of gone.alsoIn.entries()) {
      const match = w.found.get(candidate)?.find((question) => keyOf(question) === key);
      if (match === undefined) continue;
      return {
        ...gone,
        id: textQuestionIdOf(candidate, match.ordinal),
        itemId: candidate,
        alsoIn: gone.alsoIn.slice(index + 1),
        text: match.text,
        context: match.context,
        section: match.section,
        kind: match.kind,
        updatedAt: at,
      };
    }
    return null;
  }

  private applyMark(w: Window, ids: readonly string[], messageUuid: string): Change {
    const wanted = new Set(ids);
    const at = this.host.now().toISOString();
    const changed = mapQuestions(w, (q) =>
      !wanted.has(q.id) || q.pendingPrompt === messageUuid
        ? q
        : { ...q, pendingPrompt: messageUuid, updatedAt: at },
    );
    return changed ? 'list' : 'none';
  }

  private releasePending(w: Window): Change {
    if (!w.questions.some((q) => q.pendingPrompt !== null)) return 'none';
    const queued = this.host.queuedUuids();
    const at = this.host.now().toISOString();
    const changed = mapQuestions(w, (q) =>
      q.pendingPrompt === null || queued.has(q.pendingPrompt)
        ? q
        : { ...q, pendingPrompt: null, updatedAt: at },
    );
    return changed ? 'list' : 'none';
  }

  /** Saves the window (debounced) and publishes a changed list. */
  private commit(change: Change): void {
    const w = this.window;
    if (change === 'none' || w === null) return;
    const file: TextQuestionsFile = {
      schemaVersion: TEXT_QUESTIONS_SCHEMA_VERSION,
      conversationId: w.conversationId,
      afterOrder: w.afterOrder,
      nextNumber: w.nextNumber,
      questions: w.questions,
    };
    try {
      this.host.store?.save(this.host.entryId, file);
    } catch (error) {
      this.host.log.error({ err: error, entryId: this.host.entryId }, 'text questions could not be saved');
    }
    if (change === 'list') this.host.publish(this.list());
  }
}

function merge(a: Change, b: Change): Change {
  if (a === 'list' || b === 'list') return 'list';
  if (a === 'saved' || b === 'saved') return 'saved';
  return 'none';
}
