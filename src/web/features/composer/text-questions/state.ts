import { useEffect, useMemo } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { parseSessionKey, type MessageUuid } from '@shared/common';
import type { TextQuestion } from '@shared/text-questions';
import { sendCommand } from '@web/state/hooks';

/**
 * WP-159 (ADR-312, §3.3): what this window holds on top of the server's "Questions in text"
 * (`SessionDetail.textQuestions`, the source of truth) – per session, in memory only:
 * - **Answers** appear at once and are saved debounced (`textQuestions.update`, 400 ms after the last
 *   key stroke, at once when the field loses the focus). Echo rule: a focused field, or one whose
 *   change is not saved yet, ignores incoming values; after the save the local value stays until the
 *   server's echo (its `updatedAt` changes) – then the server's value counts again (another window
 *   may have changed it: the last change wins). A failed save keeps the local value; the next blur or
 *   send tries again (like the draft sync, a failure never disturbs typing).
 * - **"sent (queued)"** right after "Send as message", before the server marks the entries
 *   (`pendingPrompt`); dropped once the server confirms, the entry is gone, the send failed, or the
 *   server changes the entry after the ack without marking it.
 * The card subscribes the merged list (`useTextQuestionEntries`); the composer only the facts it needs
 * (`useTextQuestionFact`, WP-167) – the answer block and the send guard read it when something is sent
 * (`getTextQuestionEntries`).
 */

export const ANSWER_SAVE_DELAY_MS = 400;

/** `pendingPrompt` of an entry this window just sent, before the ack named the prompt. */
export const SENDING_MARK: MessageUuid = 'sending';

interface Override {
  value: string;
  /** The server's `updatedAt` when the field took the focus or the latest save went out. */
  base: string;
}

interface Mark {
  messageUuid: MessageUuid | null;
  /** The server's `updatedAt` when the send began, then at the ack. */
  base: string;
}

interface SessionLocal {
  overrides: Readonly<Record<string, Override>>;
  /** Saves waiting, in flight or failed: the field keeps its local value. */
  unsaved: Readonly<Record<string, true>>;
  marks: Readonly<Record<string, Mark>>;
  focused: string | null;
}

interface AnswersState {
  sessions: Readonly<Record<string, SessionLocal>>;
}

const EMPTY_LOCAL: SessionLocal = Object.freeze({
  overrides: Object.freeze({}),
  unsaved: Object.freeze({}),
  marks: Object.freeze({}),
  focused: null,
});

const store = createStore<AnswersState>(() => ({ sessions: {} }));

/** Timers of debounced saves, saves in flight, failed saves – per `sessionKey\nid`. */
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const inFlight = new Map<string, number>();
const failed = new Set<string>();
/** The server's entries as last synced (`useTextQuestionSync`), per session. */
const serverState = new Map<string, ReadonlyMap<string, TextQuestion>>();

function keyOf(sessionKey: string, id: string): string {
  return `${sessionKey}\n${id}`;
}

function local(sessionKey: string): SessionLocal {
  return store.getState().sessions[sessionKey] ?? EMPTY_LOCAL;
}

function update(sessionKey: string, change: (current: SessionLocal) => SessionLocal): void {
  const current = local(sessionKey);
  const next = change(current);
  if (next === current) return;
  store.setState((state) => ({ sessions: { ...state.sessions, [sessionKey]: next } }));
}

function without<T>(record: Readonly<Record<string, T>>, ids: Iterable<string>): Readonly<Record<string, T>> {
  let result: Record<string, T> | null = null;
  for (const id of ids) {
    if (!Object.hasOwn(record, id)) continue;
    result ??= { ...record };
    Reflect.deleteProperty(result, id);
  }
  return result ?? record;
}

function isUnsaved(sessionKey: string, id: string): boolean {
  const key = keyOf(sessionKey, id);
  return timers.has(key) || (inFlight.get(key) ?? 0) > 0 || failed.has(key);
}

/** Brings `unsaved` in line with the timers, the saves in flight and the failures. */
function refreshUnsaved(sessionKey: string, id: string): void {
  const unsaved = isUnsaved(sessionKey, id);
  update(sessionKey, (current) => {
    if ((current.unsaved[id] === true) === unsaved) return current;
    return {
      ...current,
      unsaved: unsaved ? { ...current.unsaved, [id]: true } : without(current.unsaved, [id]),
    };
  });
}

function serverEntry(sessionKey: string, id: string): TextQuestion | undefined {
  return serverState.get(sessionKey)?.get(id);
}

function save(sessionKey: string, id: string): void {
  const override = local(sessionKey).overrides[id];
  const entryId = parseSessionKey(sessionKey)?.entryId;
  if (override === undefined || entryId === undefined) return;
  const key = keyOf(sessionKey, id);
  failed.delete(key);
  inFlight.set(key, (inFlight.get(key) ?? 0) + 1);
  const base = serverEntry(sessionKey, id)?.updatedAt ?? override.base;
  update(sessionKey, (current) => ({
    ...current,
    overrides: { ...current.overrides, [id]: { value: override.value, base } },
  }));
  refreshUnsaved(sessionKey, id);
  const done = (ok: boolean) => {
    const left = (inFlight.get(key) ?? 1) - 1;
    if (left > 0) inFlight.set(key, left);
    else inFlight.delete(key);
    // The entry may be gone meanwhile (a new window): nothing to try again then.
    if (!ok && !timers.has(key) && local(sessionKey).overrides[id] !== undefined) failed.add(key);
    refreshUnsaved(sessionKey, id);
  };
  sendCommand(sessionKey, {
    name: 'textQuestions.update',
    entryId,
    textQuestionId: id,
    answer: override.value,
  }).then(
    () => {
      done(true);
    },
    () => {
      done(false);
    },
  );
}

/** A key stroke (or a quick answer) in the answer field of `question`: shown at once, saved later. */
export function editTextQuestionAnswer(sessionKey: string, question: TextQuestion, value: string): void {
  update(sessionKey, (current) => ({
    ...current,
    overrides: {
      ...current.overrides,
      [question.id]: { value, base: current.overrides[question.id]?.base ?? question.updatedAt },
    },
  }));
  const key = keyOf(sessionKey, question.id);
  const timer = timers.get(key);
  if (timer !== undefined) clearTimeout(timer);
  timers.set(
    key,
    setTimeout(() => {
      timers.delete(key);
      save(sessionKey, question.id);
    }, ANSWER_SAVE_DELAY_MS),
  );
  refreshUnsaved(sessionKey, question.id);
}

/** Saves the answer of `id` now when a change waits (or failed before). */
export function saveTextQuestionAnswer(sessionKey: string, id: string): void {
  const key = keyOf(sessionKey, id);
  const timer = timers.get(key);
  if (timer === undefined && !failed.has(key)) return;
  if (timer !== undefined) clearTimeout(timer);
  timers.delete(key);
  save(sessionKey, id);
}

/** A quick answer ("Yes", "No", "Your call"): set and saved at once. */
export function setTextQuestionAnswerNow(sessionKey: string, question: TextQuestion, value: string): void {
  editTextQuestionAnswer(sessionKey, question, value);
  saveTextQuestionAnswer(sessionKey, question.id);
}

/** Every waiting (or failed) save of the session now – before the answers are sent, on unmount. */
export function flushTextQuestionAnswers(sessionKey: string): void {
  const prefix = `${sessionKey}\n`;
  const ids = new Set<string>();
  for (const key of [...timers.keys(), ...failed]) {
    if (key.startsWith(prefix)) ids.add(key.slice(prefix.length));
  }
  for (const id of ids) saveTextQuestionAnswer(sessionKey, id);
}

/** The answer field of `question` took the focus: it keeps what it shows until it loses it. */
export function focusTextQuestionAnswer(sessionKey: string, question: TextQuestion, shown: string): void {
  update(sessionKey, (current) => ({
    ...current,
    focused: question.id,
    overrides:
      current.overrides[question.id] === undefined
        ? { ...current.overrides, [question.id]: { value: shown, base: question.updatedAt } }
        : current.overrides,
  }));
}

/** The answer field of `id` lost the focus: a waiting change is saved at once. */
export function blurTextQuestionAnswer(sessionKey: string, id: string): void {
  update(sessionKey, (current) => (current.focused === id ? { ...current, focused: null } : current));
  saveTextQuestionAnswer(sessionKey, id);
}

/** The card went away (another session, collapsed): no field keeps the focus any more. */
export function releaseTextQuestionFocus(sessionKey: string): void {
  update(sessionKey, (current) => (current.focused === null ? current : { ...current, focused: null }));
}

// ---- "sent (queued)" ----

export function markTextQuestionsSending(sessionKey: string, ids: readonly string[]): void {
  if (ids.length === 0) return;
  update(sessionKey, (current) => {
    const marks = { ...current.marks };
    for (const id of ids) {
      marks[id] = { messageUuid: null, base: serverEntry(sessionKey, id)?.updatedAt ?? '' };
    }
    return { ...current, marks };
  });
}

/** The server took the prompt: the marks name it (the server's own mark follows with the detail). */
export function markTextQuestionsSent(
  sessionKey: string,
  ids: readonly string[],
  messageUuid: MessageUuid,
): void {
  update(sessionKey, (current) => {
    let marks: Record<string, Mark> | null = null;
    for (const id of ids) {
      if (current.marks[id] === undefined) continue;
      marks ??= { ...current.marks };
      marks[id] = { messageUuid, base: serverEntry(sessionKey, id)?.updatedAt ?? '' };
    }
    return marks === null ? current : { ...current, marks };
  });
}

export function unmarkTextQuestionsSending(sessionKey: string, ids: readonly string[]): void {
  update(sessionKey, (current) => {
    const marks = without(current.marks, ids);
    return marks === current.marks ? current : { ...current, marks };
  });
}

// ---- the server's list ----

/**
 * The server's list changed: remembered for the next save, and local state that has done its job
 * goes – entries that are gone, answers the server echoed (or another window changed), marks the
 * server confirmed or contradicted.
 */
export function syncTextQuestions(sessionKey: string, questions: readonly TextQuestion[]): void {
  const byId = new Map(questions.map((question) => [question.id, question]));
  serverState.set(sessionKey, byId);
  const current = local(sessionKey);
  const settledOverrides: string[] = [];
  for (const [id, override] of Object.entries(current.overrides)) {
    const question = byId.get(id);
    if (question === undefined) {
      const key = keyOf(sessionKey, id);
      const timer = timers.get(key);
      if (timer !== undefined) clearTimeout(timer);
      timers.delete(key);
      failed.delete(key);
      settledOverrides.push(id);
      continue;
    }
    if (current.focused === id || isUnsaved(sessionKey, id)) continue;
    if (question.answer === override.value || question.updatedAt !== override.base) settledOverrides.push(id);
  }
  const settledMarks: string[] = [];
  for (const [id, mark] of Object.entries(current.marks)) {
    const question = byId.get(id);
    if (question?.pendingPrompt !== null || (mark.messageUuid !== null && question.updatedAt !== mark.base)) {
      settledMarks.push(id);
    }
  }
  if (settledOverrides.length === 0 && settledMarks.length === 0) return;
  update(sessionKey, (state) => ({
    ...state,
    overrides: without(state.overrides, settledOverrides),
    unsaved: without(
      state.unsaved,
      settledOverrides.filter((id) => !byId.has(id)),
    ),
    marks: without(state.marks, settledMarks),
    focused: state.focused !== null && !byId.has(state.focused) ? null : state.focused,
  }));
}

/** Keeps the local state in step with the server's list while the composer is mounted. */
export function useTextQuestionSync(sessionKey: string, questions: readonly TextQuestion[]): void {
  useEffect(() => {
    syncTextQuestions(sessionKey, questions);
  }, [sessionKey, questions]);
}

// ---- merged list ----

function shownAnswer(question: TextQuestion, state: SessionLocal): string {
  const override = state.overrides[question.id];
  if (override === undefined) return question.answer;
  if (state.focused === question.id || state.unsaved[question.id] === true) return override.value;
  // Saved, but the server's echo has not arrived yet.
  if (override.value !== question.answer && question.updatedAt === override.base) return override.value;
  return question.answer;
}

function shownPending(question: TextQuestion, state: SessionLocal): MessageUuid | null {
  if (question.pendingPrompt !== null) return question.pendingPrompt;
  const mark = state.marks[question.id];
  if (mark === undefined || (mark.messageUuid !== null && question.updatedAt !== mark.base)) return null;
  return mark.messageUuid ?? SENDING_MARK;
}

/** The server's entries with this window's answers and "sent (queued)" marks (unchanged ones as they are). */
export function mergeTextQuestions(
  questions: readonly TextQuestion[],
  state: SessionLocal,
): readonly TextQuestion[] {
  if (Object.keys(state.overrides).length === 0 && Object.keys(state.marks).length === 0) return questions;
  return questions.map((question) => {
    const answer = shownAnswer(question, state);
    const pendingPrompt = shownPending(question, state);
    return answer === question.answer && pendingPrompt === question.pendingPrompt
      ? question
      : { ...question, answer, pendingPrompt };
  });
}

export function useTextQuestionEntries(
  sessionKey: string,
  questions: readonly TextQuestion[],
): readonly TextQuestion[] {
  const state = useStore(store, (current) => current.sessions[sessionKey] ?? EMPTY_LOCAL);
  return useMemo(() => mergeTextQuestions(questions, state), [questions, state]);
}

/** Derives `T` from the merged list, once per change of this window's state. */
function factSelector<T>(
  sessionKey: string,
  questions: readonly TextQuestion[],
  derive: (entries: readonly TextQuestion[]) => T,
): (state: AnswersState) => T {
  let last: { state: SessionLocal; value: T } | null = null;
  return (current) => {
    const state = current.sessions[sessionKey] ?? EMPTY_LOCAL;
    if (last?.state !== state) last = { state, value: derive(mergeTextQuestions(questions, state)) };
    return last.value;
  };
}

/**
 * One fact about the merged list (a count, a flag): renders again only when the fact changes, not with every
 * key stroke in an answer field (WP-167). `derive` must be stable (`useCallback` or a module function).
 */
export function useTextQuestionFact<T extends string | number | boolean | null>(
  sessionKey: string,
  questions: readonly TextQuestion[],
  derive: (entries: readonly TextQuestion[]) => T,
): T {
  const select = useMemo(() => factSelector(sessionKey, questions, derive), [sessionKey, questions, derive]);
  return useStore(store, select);
}

/** The merged list right now (event handlers: the answer block, the send guard). */
export function getTextQuestionEntries(
  sessionKey: string,
  questions: readonly TextQuestion[],
): readonly TextQuestion[] {
  return mergeTextQuestions(questions, local(sessionKey));
}

// ---- cleanup (WP-152) and tests ----

export function textQuestionSessionKeys(): string[] {
  return Object.keys(store.getState().sessions);
}

/** A removed session: its timers stop, its local state goes. */
export function forgetTextQuestionAnswers(sessionKey: string): void {
  const prefix = `${sessionKey}\n`;
  for (const [key, timer] of timers) {
    if (!key.startsWith(prefix)) continue;
    clearTimeout(timer);
    timers.delete(key);
  }
  for (const key of [...inFlight.keys()]) if (key.startsWith(prefix)) inFlight.delete(key);
  for (const key of [...failed]) if (key.startsWith(prefix)) failed.delete(key);
  serverState.delete(sessionKey);
  if (store.getState().sessions[sessionKey] === undefined) return;
  store.setState((state) => ({ sessions: without(state.sessions, [sessionKey]) }));
}

/** Tests: forget everything (timers included). */
export function resetTextQuestionAnswers(): void {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
  inFlight.clear();
  failed.clear();
  serverState.clear();
  store.setState({ sessions: {} });
}
