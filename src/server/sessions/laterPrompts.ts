/**
 * "Send later" (WP-161 §2 C, §3.2): messages of the user that a session sends at a time, at most
 * `LIMITS.laterPromptsMax` per session. The source is `entries/<id>/later-prompts.json`
 * (`EngineStores.laterPrompts`; absent = in memory only); `Entry.laterPromptAt` (the earliest one not held)
 * and `Entry.laterPromptsHeld` are its cache in the registry – the server start loads the file only for
 * entries with one of them. `SessionDetail.laterPrompts` (views without the text) follows every change.
 *
 * - **Timer:** one per entry for the earliest message not held, in pieces of at most
 *   `LATER_PROMPT_CHUNK_MS` against the wall clock (like continuePlan.ts – a long `setTimeout` does not
 *   follow the wall clock while the computer sleeps).
 * - **Due:** more than `LIMITS.laterPromptGraceMs` late → held (`late`) and a notice, never sent unasked.
 *   `afterReset`: a limit of the session (`rateLimitedUntil`) or its profile (`reachedLimit`, after a
 *   restart only that) that still or again holds moves it to the new end plus `LIMIT_DEFER_MARGIN_MS`.
 *   While the worktree setup runs, its start prompt waits or the setup failed ("Start anyway" is the
 *   user's), the message waits and is tried again after `LATER_PROMPT_RETRY_MS`.
 * - **Sending, never twice:** inside the lifecycle lock (1) gate, archive, external console, emergency
 *   stop, pastes and attachments (checked and materialized) – a failure holds it (`failed` with the error,
 *   a `PROMPT_NOT_DELIVERED` line in the transcript and a notice); (2) only then it leaves the list and the
 *   store and the registry are written (`flush`); (3) the core of `session.sendPrompt` (`deliverOwnPrompt`,
 *   priority `next`, a dormant session wakes; working, the CLI queues it; an open decision is never
 *   answered). A throw there means it was not sent: it comes back (held `failed`, or `stop` after an
 *   emergency stop, unchanged at the shutdown).
 * - **Commands:** `session.schedulePrompt` (checks like `sendPrompt`, clears the draft it was sent from,
 *   writes the list and the registry at once),
 *   `session.laterPrompt` `sendNow` (also a held one; its error is the command's), `discard`, `take`.
 * - Archiving and removing discard them, the emergency stop holds them (`stop`).
 * - **Unreadable file (WP-167):** `EntryState.laterPromptsUnread` – unknown is not empty: the cache in the
 *   registry stays, nothing is written, the file is read again after `LATER_PROMPT_RETRY_MS` and before
 *   every command (which fails while it cannot be read).
 */
import { LIMITS, type ClientId, type LaterPromptId } from '@shared/common';
import { makeError, type ErrorPayload } from '@shared/errors';
import {
  LATER_PROMPTS_SCHEMA_VERSION,
  laterPromptViewOf,
  type LaterPrompt,
  type LaterPromptHold,
  type TranscriptItem,
} from '@shared/model';
import type { CommandOf, CommandResult } from '@shared/protocol';
import { LIMIT_DEFER_MARGIN_MS, reachedLimit } from './lib/limits';
import { CommandError } from '../sync/ports';
import { checkAttachments, checkPastes, materializeAttachments, type PromptAttachments } from './attachments';
import { CONTINUE_CHUNK_MS } from './continuePlan';
import {
  assertEntryGate,
  assertNotStopped,
  commandError,
  errorMessage,
  errorPayloadOf,
  isExternal,
  type EngineCore,
  type EntryState,
  type StopEpoch,
} from './entryState';
import { deliverOwnPrompt } from './ownPrompt';
import { releaseHeldStart, setupBusy, setupRunning } from './worktrees';

/** Longest single wait of the timer before it checks the wall clock again. */
export const LATER_PROMPT_CHUNK_MS = CONTINUE_CHUNK_MS;
/** A due message whose session still sets up its worktree is tried again after this. */
export const LATER_PROMPT_RETRY_MS = 60_000;
const MS_PER_DAY = 86_400_000;

/** Sends in progress per session (at most one: inside the lifecycle lock) – they count for the maximum. */
const sending = new WeakMap<EntryState, number>();

function sendingCount(s: EntryState): number {
  return sending.get(s) ?? 0;
}

function byDue(list: readonly LaterPrompt[]): LaterPrompt[] {
  return [...list].sort((a, b) => Date.parse(a.sendAt) - Date.parse(b.sendAt));
}

function previewOf(prompt: LaterPrompt): string {
  return laterPromptViewOf(prompt).preview;
}

function unknownLater(): CommandError {
  return commandError('VALIDATION_FAILED', { field: 'laterId', reason: 'unknown' });
}

/** `Entry.laterPromptAt`/`laterPromptsHeld` from the list (summary and registry follow). */
function syncCache(s: EntryState): void {
  const at = s.laterPrompts.find((p) => p.held === null)?.sendAt ?? null;
  const held = s.laterPrompts.filter((p) => p.held !== null).length;
  s.patch((e) =>
    e.laterPromptAt === at && e.laterPromptsHeld === held
      ? e
      : { ...e, laterPromptAt: at, laterPromptsHeld: held },
  );
}

function save(core: EngineCore, s: EntryState): void {
  try {
    core.stores.laterPrompts?.save(
      s.id,
      s.laterPrompts.length === 0
        ? null
        : { schemaVersion: LATER_PROMPTS_SCHEMA_VERSION, prompts: s.laterPrompts },
    );
  } catch (error) {
    core.reportError(error, 'laterPrompts.save');
  }
}

/** The list and its cache in the registry on disk now (never rejects). */
async function writeNow(core: EngineCore, s: EntryState, when: string): Promise<void> {
  await Promise.all([core.stores.laterPrompts?.flush(), core.stores.registry.flush()]).catch(
    (error: unknown) => {
      core.log.error(
        { err: error, entryId: s.id, when },
        'messages scheduled for later could not be written',
      );
    },
  );
}

/** Replaces the list: the store (debounced), the cache in the entry, `detail.patch`, the timer. */
export function setLaterPrompts(core: EngineCore, s: EntryState, list: readonly LaterPrompt[]): void {
  if (s.removed) return;
  s.laterPrompts = byDue(list);
  save(core, s);
  syncCache(s);
  s.emit([{ op: 'detail.patch', patch: { laterPrompts: s.laterPrompts.map(laterPromptViewOf) } }]);
  armLaterPrompt(core, s);
}

/** The end of the limit a message "after the reset" waits for (plus the margin), ISO; null = none known. */
export function laterResetAt(core: EngineCore, s: EntryState, now: Date): string | null {
  const own = s.facts.rateLimitedUntil;
  const until =
    own !== null && Date.parse(own) > now.getTime()
      ? own
      : (reachedLimit(core.accountLimit(s.entry.profileId), now)?.until ?? null);
  return until === null ? null : new Date(Date.parse(until) + LIMIT_DEFER_MARGIN_MS).toISOString();
}

// ---- timer ----

/** (Re)arms the timer of the earliest message not held; `minDelayMs`: not before (setup retry). */
export function armLaterPrompt(core: EngineCore, s: EntryState, minDelayMs = 0): void {
  s.laterTimer?.cancel();
  s.laterTimer = null;
  if (core.shuttingDown() || s.removed) return;
  const next = s.laterPrompts.find((p) => p.held === null);
  if (next === undefined && s.laterPromptsUnread === null) return;
  const wait =
    next === undefined
      ? LATER_PROMPT_RETRY_MS
      : Math.max(minDelayMs, Date.parse(next.sendAt) - core.now().getTime(), 0);
  s.laterTimer = core.timers.setTimeout(
    () => {
      s.laterTimer = null;
      void fireLaterPrompts(core, s).catch((error: unknown) => {
        core.reportError(error, 'later prompt timer');
      });
    },
    Math.min(wait, LATER_PROMPT_CHUNK_MS),
  );
}

/** Holds the given ones as `late` and announces each. */
function holdLate(core: EngineCore, s: EntryState, late: readonly LaterPrompt[]): void {
  const ids = new Set(late.map((p) => p.id));
  setLaterPrompts(
    core,
    s,
    s.laterPrompts.map((p) => (ids.has(p.id) ? { ...p, held: 'late' as const } : p)),
  );
  for (const prompt of late) {
    core.log.info(
      { entryId: s.id, laterId: prompt.id, sendAt: prompt.sendAt },
      'message scheduled for later missed',
    );
    core.laterPromptNotice(s, 'late', previewOf(prompt));
  }
}

async function fireLaterPrompts(core: EngineCore, s: EntryState): Promise<void> {
  if (core.shuttingDown() || s.removed) return;
  if (s.laterPromptsUnread !== null) {
    await restoreLaterPrompts(core, s);
    return;
  }
  const now = core.now();
  const due = s.laterPrompts.filter((p) => p.held === null && Date.parse(p.sendAt) <= now.getTime());
  if (due.length === 0) {
    armLaterPrompt(core, s);
    return;
  }
  // The computer slept or was off: a message more than the grace late is never sent unasked.
  const late = due.filter((p) => now.getTime() - Date.parse(p.sendAt) > LIMITS.laterPromptGraceMs);
  if (late.length > 0) holdLate(core, s, late);
  const first = due.find((p) => !late.includes(p));
  if (first === undefined) return;
  if (first.afterReset) {
    // Checked again: a limit that still (or again) holds moves it to the new end.
    const reset = laterResetAt(core, s, now);
    if (reset !== null && Date.parse(reset) > now.getTime()) {
      core.log.info(
        { entryId: s.id, laterId: first.id, sendAt: reset },
        'message after the reset moved – the limit holds',
      );
      setLaterPrompts(
        core,
        s,
        s.laterPrompts.map((p) => (p.id === first.id ? { ...p, sendAt: reset } : p)),
      );
      return;
    }
  }
  const outcome = await sendLaterPrompt(core, s, first.id, {
    mode: 'due',
    since: core.stopEpoch(),
    byClientId: null,
  });
  armLaterPrompt(core, s, outcome === 'waiting' ? LATER_PROMPT_RETRY_MS : 0);
}

// ---- sending ----

export type LaterSendOutcome = 'sent' | 'gone' | 'waiting';

interface SendOptions {
  /** `due`: the timer (a failure is held and announced); `now`: "Send now" (the failure is the command's). */
  mode: 'due' | 'now';
  since: StopEpoch;
  byClientId: ClientId | null;
}

/** A `PROMPT_NOT_DELIVERED` line in the transcript (an order of the live normalizer while one runs). */
function reportNotSent(core: EngineCore, s: EntryState, prompt: LaterPrompt, cause: ErrorPayload): void {
  const error = makeError(
    'PROMPT_NOT_DELIVERED',
    { messageUuid: core.ids.newUuid(), preview: prompt.text.slice(0, 100), reason: cause.code },
    'a message scheduled for later could not be sent; it waits for the user',
  );
  const runtime = s.runtime;
  if (!runtime?.alive) {
    s.addSystemError(error);
    return;
  }
  const conversationId = s.conversationId();
  const order = runtime.normalizer.claimOrder();
  const item: TranscriptItem = {
    id: `px:${conversationId}:${String(order)}`,
    order,
    at: core.now().toISOString(),
    parentToolUseId: null,
    kind: 'system',
    event: 'error',
    error,
  };
  s.emit([{ op: 'item.upsert', item }]);
}

/**
 * The message could not be sent (before `agent.send`): back into the list – unchanged at the shutdown,
 * held `stop` after an emergency stop, else `failed` with the error (timer: transcript line and notice).
 * "Send now" gets the error thrown.
 */
function notSent(core: EngineCore, s: EntryState, prompt: LaterPrompt, error: unknown, o: SendOptions): void {
  const payload = errorPayloadOf(error, makeError('INTERNAL_ERROR', {}, errorMessage(error)));
  if (!(error instanceof CommandError)) core.reportError(error, 'send later');
  const shutdown = payload.code === 'SERVER_SHUTTING_DOWN';
  const hold: LaterPromptHold | null = shutdown
    ? prompt.held
    : core.stopEpoch() !== o.since
      ? 'stop'
      : 'failed';
  const back: LaterPrompt = {
    ...prompt,
    held: hold,
    error: hold === 'failed' ? payload : hold === 'stop' ? null : prompt.error,
  };
  const rest = s.laterPrompts.filter((p) => p.id !== prompt.id);
  // An archived session keeps none (archiving discards them).
  if (!s.removed) setLaterPrompts(core, s, s.entry.archived ? rest : [...rest, back]);
  core.log.warn(
    { entryId: s.id, laterId: prompt.id, code: payload.code, hold },
    'message scheduled for later not sent',
  );
  if (o.mode === 'due' && hold === 'failed' && !s.removed) {
    reportNotSent(core, s, prompt, payload);
    core.laterPromptNotice(s, 'failed', previewOf(prompt));
  }
  if (o.mode === 'now') throw error instanceof CommandError ? error : new CommandError(payload);
}

/**
 * Sends one message (see the file comment). `gone`: it is no longer there (sent, discarded, taken, or held
 * meanwhile for the timer); `waiting`: the worktree setup is not done (timer only).
 */
export async function sendLaterPrompt(
  core: EngineCore,
  s: EntryState,
  laterId: LaterPromptId,
  o: SendOptions,
): Promise<LaterSendOutcome> {
  return s.lifecycle.run(async () => {
    const found = s.laterPrompts.find((p) => p.id === laterId);
    if (s.removed || found === undefined || (o.mode === 'due' && found.held !== null)) return 'gone';
    const setupWaits = setupRunning(s) || s.worktreeSetup?.state === 'failed' || s.heldStart !== null;
    if (o.mode === 'due' && setupWaits) return 'waiting';
    // (1) Everything that can fail before the message leaves the list.
    let attachments: PromptAttachments;
    let pastes: readonly string[];
    try {
      if (s.entry.archived) throw commandError('SESSION_ARCHIVED', { entryId: s.id });
      if (isExternal(s)) throw commandError('SESSION_EXTERNAL', { entryId: s.id });
      if (setupRunning(s)) throw setupBusy(s);
      core.assertRunning();
      assertNotStopped(core, o.since, s.id);
      pastes = checkPastes(found.text, found.pastes);
      const checked = await checkAttachments(
        core.stores.blobs,
        found.attachments.map((ref) => ({ blobId: ref.blobId })),
        { files: core.stores.attachments !== null },
      );
      attachments = await materializeAttachments(core.stores.attachments, s.id, checked);
    } catch (error) {
      notSent(core, s, found, error, o);
      return 'gone';
    }
    // Discarded, taken or held while the attachments were checked (those commands need no lock; removing
    // takes it, so the entry is still there).
    const prompt = s.laterPrompts.find((p) => p.id === laterId);
    if (prompt === undefined || (o.mode === 'due' && prompt.held !== null)) return 'gone';
    // (2) Out of the list and on disk before it goes – a crash never sends it twice.
    sending.set(s, sendingCount(s) + 1);
    try {
      setLaterPrompts(
        core,
        s,
        s.laterPrompts.filter((p) => p.id !== laterId),
      );
      await writeNow(core, s, 'before sending');
      // (3) The core of session.sendPrompt.
      try {
        core.assertRunning();
        await deliverOwnPrompt(core, s, {
          text: prompt.text,
          attachments,
          pastes,
          priority: 'next',
          since: o.since,
          byClientId: o.byClientId,
        });
      } catch (error) {
        notSent(core, s, prompt, error, o);
        return 'gone';
      }
    } finally {
      sending.set(s, sendingCount(s) - 1);
    }
    core.log.info({ entryId: s.id, laterId, mode: o.mode }, 'message scheduled for later sent');
    return 'sent';
  });
}

// ---- server start, archive, emergency stop ----

/** A function: re-read after every await. */
function unreadOf(s: EntryState): { stopped: boolean } | null {
  return s.laterPromptsUnread;
}

/**
 * Server start (after the entry's recovery): loads the list of an entry whose cache says it has one, holds
 * what is more than the grace late (with a notice), drops it for an archived entry, fixes a stale cache
 * and arms the timer. An unreadable file: see the file comment (this function is the later try, too).
 * Never rejects.
 */
export async function restoreLaterPrompts(core: EngineCore, s: EntryState): Promise<void> {
  const entry = s.entry;
  if (entry.laterPromptAt === null && entry.laterPromptsHeld === 0) return;
  const retry = s.laterPromptsUnread !== null;
  s.laterPromptsUnread ??= { stopped: false };
  let list: LaterPrompt[];
  try {
    list = (await core.stores.laterPrompts?.load(s.id))?.prompts ?? [];
  } catch (error) {
    core.log.warn({ err: error, entryId: s.id }, 'messages scheduled for later could not be loaded');
    if (unreadOf(s) !== null) armLaterPrompt(core, s);
    return;
  }
  // Read or discarded by another call meanwhile.
  const unread = unreadOf(s);
  if (s.removed || unread === null) return;
  // A stop before a restart is known from the cache: nothing waits for its time any more.
  const stopped = (unread.stopped || s.entry.laterPromptAt === null) && list.some((p) => p.held === null);
  s.laterPromptsUnread = null;
  if (s.entry.archived) {
    s.laterPrompts = [];
    if (list.length > 0) save(core, s);
    syncCache(s);
    return;
  }
  if (stopped) list = list.map((p) => (p.held === null ? { ...p, held: 'stop' as const } : p));
  const now = core.now().getTime();
  const late = list.filter((p) => p.held === null && now - Date.parse(p.sendAt) > LIMITS.laterPromptGraceMs);
  const ids = new Set(late.map((p) => p.id));
  s.laterPrompts = byDue(list.map((p) => (ids.has(p.id) ? { ...p, held: 'late' as const } : p)));
  if (late.length > 0 || stopped) save(core, s);
  syncCache(s);
  // The view was built without them.
  if (retry) {
    s.emit([{ op: 'detail.patch', patch: { laterPrompts: s.laterPrompts.map(laterPromptViewOf) } }]);
  }
  for (const prompt of late) {
    core.log.info(
      { entryId: s.id, laterId: prompt.id, sendAt: prompt.sendAt },
      'message scheduled for later missed while the server was off',
    );
    core.laterPromptNotice(s, 'late', previewOf(prompt));
  }
  armLaterPrompt(core, s);
}

/** Before a command changes the list: it is known (WP-167). Throws while the file is unreadable. */
async function assertLaterPromptsKnown(core: EngineCore, s: EntryState): Promise<void> {
  if (s.laterPromptsUnread === null) return;
  await restoreLaterPrompts(core, s);
  if (unreadOf(s) !== null) {
    throw commandError('INTERNAL_ERROR', { reason: 'later_prompts_unreadable' });
  }
}

/** Archiving (inside its lock): the messages scheduled for later are discarded. */
export function discardLaterPrompts(core: EngineCore, s: EntryState): void {
  if (s.laterPrompts.length === 0 && s.entry.laterPromptAt === null && s.entry.laterPromptsHeld === 0) return;
  s.laterPromptsUnread = null;
  core.log.info({ entryId: s.id, count: s.laterPrompts.length }, 'messages scheduled for later discarded');
  setLaterPrompts(core, s, []);
}

/** The emergency stop: every message still waiting is held (`stop`) – only "Send now" or "Discard" then. */
export function holdLaterPrompts(core: EngineCore, s: EntryState): void {
  if (s.laterPromptsUnread !== null) {
    s.laterPromptsUnread.stopped = true;
    // Also for the next server start, should the file stay unreadable until then.
    s.patch((e) => ({ ...e, laterPromptAt: null, laterPromptsHeld: Math.max(1, e.laterPromptsHeld) }));
  }
  if (!s.laterPrompts.some((p) => p.held === null)) return;
  setLaterPrompts(
    core,
    s,
    s.laterPrompts.map((p) => (p.held === null ? { ...p, held: 'stop' as const } : p)),
  );
}

// ---- commands ----

/**
 * `session.schedulePrompt`: the time (`laterPromptMinLeadMs` … `laterPromptMaxDaysAhead` ahead, or after the
 * known limit), the maximum per session, pastes and attachments like `sendPrompt` (only checked: the
 * files are materialized when it is sent). Clears the draft it was sent from.
 */
export async function schedulePrompt(
  core: EngineCore,
  s: EntryState,
  cmd: CommandOf<'session.schedulePrompt'>,
): Promise<CommandResult<'session.schedulePrompt'>> {
  await assertLaterPromptsKnown(core, s);
  const assertRoom = (): void => {
    if (s.laterPrompts.length + sendingCount(s) >= LIMITS.laterPromptsMax) {
      throw commandError('VALIDATION_FAILED', { field: 'laterPrompts', reason: 'max' });
    }
  };
  assertRoom();
  const now = core.now();
  let sendAt: string;
  if (cmd.when.kind === 'at') {
    const at = Date.parse(cmd.when.sendAt);
    if (at < now.getTime() + LIMITS.laterPromptMinLeadMs) {
      throw commandError('VALIDATION_FAILED', { field: 'when', reason: 'past' });
    }
    if (at > now.getTime() + LIMITS.laterPromptMaxDaysAhead * MS_PER_DAY) {
      throw commandError('VALIDATION_FAILED', { field: 'when', reason: 'too_far' });
    }
    sendAt = new Date(at).toISOString();
  } else {
    const reset = laterResetAt(core, s, now);
    if (reset === null) throw commandError('VALIDATION_FAILED', { field: 'when', reason: 'no_limit' });
    sendAt = reset;
  }
  const pastes = checkPastes(cmd.prompt.text, cmd.prompt.pastes);
  // WP-77: the draft it was sent from – cleared unless a window wrote a new one meanwhile.
  const draftAtSend = s.draftKnown ? s.draft : 'unread';
  const checked = await checkAttachments(core.stores.blobs, cmd.prompt.attachments, {
    files: core.stores.attachments !== null,
  });
  // Checked again after the await (archived, handed off, removed; a second one may have come first).
  assertEntryGate(s, cmd.name);
  assertRoom();
  const prompt: LaterPrompt = {
    id: core.ids.newId('lp'),
    text: cmd.prompt.text,
    attachments: [...checked.refs],
    pastes: [...pastes],
    sendAt,
    afterReset: cmd.when.kind === 'afterReset',
    createdAt: now.toISOString(),
    held: null,
    error: null,
  };
  setLaterPrompts(core, s, [...s.laterPrompts, prompt]);
  s.draftSent(draftAtSend, cmd.prompt.text);
  core.log.info(
    { entryId: s.id, laterId: prompt.id, sendAt, afterReset: prompt.afterReset },
    'message scheduled for later',
  );
  // Kept at once: the file and its cache in the registry never disagree after a crash right after the answer.
  await writeNow(core, s, 'after scheduling');
  return { laterId: prompt.id, sendAt };
}

/**
 * `session.laterPrompt`: `discard`, `take` (its text, attachments and pastes back to the composer) or
 * `sendNow` – also a held one; like `sendPrompt` a failed worktree setup counts as "Start anyway", a
 * running one answers SESSION_BUSY.
 */
export async function laterPromptAction(
  core: EngineCore,
  s: EntryState,
  cmd: CommandOf<'session.laterPrompt'>,
  since: StopEpoch,
  clientId: ClientId,
): Promise<CommandResult<'session.laterPrompt'>> {
  await assertLaterPromptsKnown(core, s);
  const prompt = s.laterPrompts.find((p) => p.id === cmd.laterId);
  if (prompt === undefined) throw unknownLater();
  switch (cmd.action) {
    case 'discard':
    case 'take':
      setLaterPrompts(
        core,
        s,
        s.laterPrompts.filter((p) => p.id !== cmd.laterId),
      );
      core.log.info(
        { entryId: s.id, laterId: cmd.laterId, action: cmd.action },
        'message scheduled for later removed',
      );
      return {
        prompt:
          cmd.action === 'take'
            ? { text: prompt.text, attachments: [...prompt.attachments], pastes: [...prompt.pastes] }
            : null,
      };
    case 'sendNow': {
      if (setupRunning(s)) throw setupBusy(s);
      // "Start anyway" after a failed setup: the held start prompt first (like session.sendPrompt).
      if (s.worktreeSetup?.state === 'failed') await releaseHeldStart(core, s, since, clientId);
      const outcome = await sendLaterPrompt(core, s, cmd.laterId, {
        mode: 'now',
        since,
        byClientId: clientId,
      });
      if (outcome !== 'sent') throw unknownLater();
      return { prompt: null };
    }
  }
}
