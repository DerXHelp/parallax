/**
 * Session file index (ADR-145): which files the tool calls of an entry read or changed –
 * "Dateien dieser Session" and at the same time the access list "session" of ADR-141.
 *
 * - Fed by `observe` (the tap of SessionPublisher.publishOps, WP-60 calls it BEFORE publishing):
 *   `item.upsert` of a `tool_call` with status `done` – `Read` → `read`, `Write` → `written`,
 *   `Edit`/`MultiEdit`/`NotebookEdit` → `edited` (input `file_path` / `notebook_path`),
 *   `ExitPlanMode` input `planFilePath` → `plan`, WP-129 (ADR-272): `SendUserFile` → `sent` (every
 *   absolute input path and every path the result lists, `sentFilePaths`), an `Artifact` publish →
 *   `sent` (input `file_path`) – and `task.outputFile` → `output` (any status: a
 *   running background task's output is meant to be opened), also from `task_notification` system
 *   items; only CLI task data (`…\tasks\<taskId>.output`, ADR-152 – the normalizer takes a task
 *   notification text only with the CLI's origin). Subagent items (`parentToolUseId`) count like any
 *   other. Only absolute paths that pass the string filter; Grep/Glob/Bash on purpose not. Tool
 *   inputs are read tolerantly with zod.
 * - Stored in `entries/<entryId>/files.json` (`sessionFilesFileSchema`, JsonStore: atomic, `.bak`,
 *   quarantine), debounced 2 s, at most LIMITS.sessionFilesMax entries (oldest `lastAt` dropped).
 * - Missing file (or `backfilled: false`): the first use builds the index once from the transcript
 *   logs of all conversations, then `backfilled: true` – page by page, newest first (CR3-10).
 * - One tool call counts once: the same op of the same tool call is ignored (in-process set), and
 *   only a record outside the known time span of the file counts (items re-published after a
 *   restart, e.g. the tail of an earlier conversation, never count twice).
 * - WP-103: paths are checked and keyed with the rules of this host (`SessionIndexDeps.rules`,
 *   default `HOST_PATH_RULES`; POSIX: case-sensitive keys). `keys()` are keys of these rules – the
 *   access check (`resolveAllowedPath`) compares with the same rules.
 */
import path from 'node:path';
import type { Logger } from 'pino';
import { z } from 'zod';
import { LIMITS, type ConversationId, type EntryId } from '@shared/common';
import {
  ARTIFACT_PUBLISH_FILES_TOOL,
  SESSION_FILES_SCHEMA_VERSION,
  artifactFilePaths,
  sentFileResultPaths,
  sessionFilesFileSchema,
  type SessionFile,
  type SessionFileOp,
  type SessionFilesFile,
  type ToolCallItem,
  type TranscriptItem,
} from '@shared/model';
import type { PathRules } from '@shared/paths';
import type { SessionOp } from '@shared/protocol';
import { logger as rootLogger } from '../lib/logger';
import { HOST_PATH_RULES } from '../lib/paths';
import { entryDir } from '../store/decisions';
import { JsonStore, type Migrations, type StoreFs, type StoreWarningSink } from '../store/jsonStore';
import type { TranscriptStore } from '../sync/ports';
import type { FileEntryLookup } from './ports';

export const SESSION_FILES_FILE = 'files.json';
/**
 * files.json migrations. 1 → 2 (WP-129, ADR-272): the op `sent` is new, so an index built before
 * the update misses the files sent until then – the backfill runs once more (`apply` keeps the
 * entries it already has and only adds what is new).
 */
export const SESSION_FILES_MIGRATIONS: Migrations = {
  1: (raw) => ({ ...raw, schemaVersion: 2, backfilled: false }),
};
/** Write delay of files.json (ADR-145). */
export const SESSION_INDEX_DEBOUNCE_MS = 2_000;
/** Items per transcript read of the backfill. */
const BACKFILL_PAGE = 2_000;
/** Remembered (op, tool call) pairs per entry. */
const SEEN_MAX = 20_000;

/** Tools whose finished call changes a file (also drops the project list cache, ADR-151). */
export const FILE_WRITE_TOOLS: ReadonlySet<string> = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

/** One file reference found in a transcript item. */
export interface IndexRecord {
  path: string;
  op: SessionFileOp;
  at: string;
  toolUseId: string | null;
  /** Same op of the same tool call/task → counted once. */
  dedupeKey: string;
}

const filePathInput = z.object({ file_path: z.string() });
const notebookPathInput = z.object({ notebook_path: z.string() });
const planFileInput = z.object({ planFilePath: z.string() });
const sendUserFileInput = z.object({ files: z.array(z.unknown()) });
const artifactInput = z.object({ action: z.string().optional(), file_path: z.string() });

interface ToolInputRule {
  op: SessionFileOp;
  /** Paths named by a finished call (absolute or not – `usablePath` decides). */
  read: (item: ToolCallItem) => readonly (string | null)[];
}

const fromFilePath = (item: ToolCallItem): (string | null)[] => {
  const parsed = filePathInput.safeParse(item.input);
  return [parsed.success ? parsed.data.file_path : null];
};

/**
 * WP-129: the files of a SendUserFile call – every string of `input.files` (relative ones fail
 * `usablePath` later) and every path its result lists (`sentFileResultPaths`; the CLI resolved
 * those against its cwd). Result text of the call only (the live structured result is missing in
 * history, A.3).
 */
export function sentFilePaths(item: ToolCallItem): string[] {
  const parsed = sendUserFileInput.safeParse(item.input);
  const paths = parsed.success
    ? parsed.data.files.filter((value): value is string => typeof value === 'string')
    : [];
  for (const part of item.result?.content ?? []) {
    if (part.type === 'text') paths.push(...sentFileResultPaths(part.text.text));
  }
  return paths;
}

const TOOL_RULES: Readonly<Record<string, ToolInputRule>> = {
  Read: { op: 'read', read: fromFilePath },
  Write: { op: 'written', read: fromFilePath },
  Edit: { op: 'edited', read: fromFilePath },
  MultiEdit: { op: 'edited', read: fromFilePath },
  NotebookEdit: {
    op: 'edited',
    read: (item) => {
      const parsed = notebookPathInput.safeParse(item.input);
      return [parsed.success ? parsed.data.notebook_path : null];
    },
  },
  ExitPlanMode: {
    op: 'plan',
    read: (item) => {
      const parsed = planFileInput.safeParse(item.input);
      return [parsed.success ? parsed.data.planFilePath : null];
    },
  },
  SendUserFile: { op: 'sent', read: sentFilePaths },
  // Only a publish (the default action) hands the file to the user; `upload_asset` etc. do not.
  Artifact: {
    op: 'sent',
    read: (item) => {
      const parsed = artifactInput.safeParse(item.input);
      if (!parsed.success) return [];
      const action = parsed.data.action ?? 'publish';
      return action === 'publish' ? [parsed.data.file_path] : [];
    },
  },
  // WP-169: the same for the `claude-artifacts` server.
  [ARTIFACT_PUBLISH_FILES_TOOL]: { op: 'sent', read: (item) => artifactFilePaths(item.input) },
};

/** Absolute, safe and not absurdly long (commands accept at most LIMITS.pathChars). */
function usablePath(value: string | null | undefined, rules: PathRules): value is string {
  return typeof value === 'string' && value.length <= LIMITS.pathChars && rules.issue(value) === null;
}

/**
 * ADR-152 (defense in depth behind the normalizer): an `output` entry only for the shape of the
 * CLI's task data – the CLI writes a task's output to `…\tasks\<taskId>.output`
 * (`%TEMP%\claude\<hash>\<sessionId>\tasks\`, CLI 2.1.322, Agent and Bash tasks alike; the fake
 * `<home>\fake-files\<sessionId>\tasks\`). Any other `outputFile` did not come from the CLI and
 * never enters the access list – also from transcripts written before ADR-152. POSIX (WP-103): the
 * same shape with `/` (`/tmp/claude-<uid>/…/tasks/<taskId>.output`), compared case-sensitively.
 */
export function isTaskOutputFile(file: string, taskId: string, rules: PathRules = HOST_PATH_RULES): boolean {
  const segments = rules.key(file).split(rules.separator);
  const name = rules.key(`${taskId}.output`);
  return segments.at(-2) === 'tasks' && segments.at(-1) === name;
}

function usableOutputFile(
  value: string | null | undefined,
  taskId: string,
  rules: PathRules,
): value is string {
  return usablePath(value, rules) && isTaskOutputFile(value, taskId, rules);
}

/** File references of one transcript item (pure; see the file comment). */
export function recordsOfItem(item: TranscriptItem, rules: PathRules = HOST_PATH_RULES): IndexRecord[] {
  if (item.kind === 'system') {
    if (
      item.event !== 'task_notification' ||
      !usableOutputFile(item.task.outputFile, item.task.taskId, rules)
    )
      return [];
    return [
      {
        path: item.task.outputFile,
        op: 'output',
        at: item.at,
        toolUseId: null,
        dedupeKey: `output:task:${item.task.taskId}`,
      },
    ];
  }
  if (item.kind !== 'tool_call') return [];
  const records: IndexRecord[] = [];
  const outputFile = item.task?.outputFile;
  if (item.task !== null && usableOutputFile(outputFile, item.task.taskId, rules)) {
    records.push({
      path: outputFile,
      op: 'output',
      at: item.at,
      toolUseId: item.toolUseId,
      dedupeKey: `output:${item.toolUseId}`,
    });
  }
  const rule = Object.hasOwn(TOOL_RULES, item.toolName) ? TOOL_RULES[item.toolName] : undefined;
  if (item.status === 'done' && rule !== undefined) {
    // A call may name several files (SendUserFile) and the same one twice (input + result).
    const keys = new Set<string>();
    for (const file of rule.read(item)) {
      if (!usablePath(file, rules)) continue;
      const key = rules.key(file);
      if (keys.has(key)) continue;
      keys.add(key);
      records.push({
        path: file,
        op: rule.op,
        at: item.at,
        toolUseId: item.toolUseId,
        dedupeKey: keys.size === 1 ? `${rule.op}:${item.toolUseId}` : `${rule.op}:${item.toolUseId}:${key}`,
      });
    }
  }
  return records;
}

function time(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

/** Newest `lastAt` first (ties: path key of this host, stable output). */
export function byLastAtDesc(a: SessionFile, b: SessionFile): number {
  const diff = time(b.lastAt) - time(a.lastAt);
  if (diff !== 0) return diff;
  const ka = HOST_PATH_RULES.key(a.path);
  const kb = HOST_PATH_RULES.key(b.path);
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

export interface SessionIndexDeps {
  home: string;
  entries: FileEntryLookup;
  transcripts: TranscriptStore;
  /** files.json write delay (default SESSION_INDEX_DEBOUNCE_MS). */
  debounceMs?: number;
  /** Store seam (atomic writes of files.json). */
  storeFs?: StoreFs;
  warnings?: StoreWarningSink;
  logger?: Logger;
  /** Path rules of the checks and keys (default `HOST_PATH_RULES`, WP-103). */
  rules?: PathRules;
}

export interface ObserveResult {
  /** A finished Write/Edit/MultiEdit/NotebookEdit was among the ops. */
  wroteFiles: boolean;
}

export interface SessionIndex {
  /** Sync tap; never throws. */
  observe(entryId: EntryId, ops: readonly SessionOp[]): ObserveResult;
  /** Index keys of the entry (after load and backfill). */
  keys(entryId: EntryId): Promise<Pick<ReadonlySet<string>, 'has'>>;
  /** Index entries, newest `lastAt` first. */
  list(entryId: EntryId): Promise<SessionFile[]>;
  flush(): Promise<void>;
}

interface EntryIndex {
  files: Map<string, SessionFile>;
  backfilled: boolean;
  seen: Set<string>;
  conversationId: ConversationId | null;
  store: JsonStore<SessionFilesFile>;
  /** False when files.json could not be loaded (newer schema, read error): memory only. */
  writable: boolean;
  ready: Promise<void>;
}

export function createSessionIndex(deps: SessionIndexDeps): SessionIndex {
  const log = (deps.logger ?? rootLogger).child({ module: 'files.index' });
  const rules = deps.rules ?? HOST_PATH_RULES;
  const states = new Map<EntryId, EntryIndex>();

  const remember = (state: EntryIndex, key: string): void => {
    state.seen.add(key);
    if (state.seen.size > SEEN_MAX) {
      const oldest = state.seen.values().next();
      if (oldest.done !== true) state.seen.delete(oldest.value);
    }
  };

  /**
   * Merges one record; true if the index changed. Only a record outside the known time span
   * [`firstAt`, `lastAt`] counts: one inside may be a re-published tool call whose dedupe key is
   * gone (restart, SEEN_MAX). Live records extend the span forward, the backfill – newest page
   * first (CR3-10) – backward; an earlier record's op moves to the front (first-seen order).
   */
  const apply = (state: EntryIndex, record: IndexRecord, conversationId: ConversationId | null): boolean => {
    if (state.seen.has(record.dedupeKey)) return false;
    remember(state, record.dedupeKey);
    const key = rules.key(record.path);
    const existing = state.files.get(key);
    if (existing === undefined) {
      state.files.set(key, {
        path: record.path,
        ops: [record.op],
        count: 1,
        firstAt: record.at,
        lastAt: record.at,
        lastToolUseId: record.toolUseId,
        conversationId,
      });
      return true;
    }
    const at = time(record.at);
    const newer = at > time(existing.lastAt);
    const older = at < time(existing.firstAt);
    const hasOp = existing.ops.includes(record.op);
    if (!newer && !older) {
      if (hasOp) return false;
      state.files.set(key, { ...existing, ops: [...existing.ops, record.op] });
      return true;
    }
    let ops = existing.ops;
    if (older) ops = [record.op, ...existing.ops.filter((op) => op !== record.op)];
    else if (!hasOp) ops = [...existing.ops, record.op];
    state.files.set(key, {
      ...existing,
      ops,
      count: existing.count + 1,
      firstAt: older ? record.at : existing.firstAt,
      lastAt: newer ? record.at : existing.lastAt,
      lastToolUseId: newer ? record.toolUseId : existing.lastToolUseId,
      conversationId: newer ? conversationId : existing.conversationId,
    });
    return true;
  };

  /** Keeps the newest LIMITS.sessionFilesMax entries. */
  const cap = (state: EntryIndex): void => {
    if (state.files.size <= LIMITS.sessionFilesMax) return;
    const keep = [...state.files.entries()]
      .sort(([, a], [, b]) => byLastAtDesc(a, b))
      .slice(0, LIMITS.sessionFilesMax);
    state.files = new Map(keep);
  };

  const persist = (state: EntryIndex): void => {
    if (!state.writable) return;
    try {
      state.store.set({
        schemaVersion: SESSION_FILES_SCHEMA_VERSION,
        backfilled: state.backfilled,
        files: [...state.files.values()].sort(byLastAtDesc),
      });
    } catch (error) {
      log.error({ err: error }, 'files.json: update failed');
    }
  };

  /**
   * Visits every item of a conversation, newest first, one page at a time (CR3-10): a page is done
   * before the next one is read, so the backfill never holds more than one page of items.
   */
  const visitNewestFirst = async (
    entryId: EntryId,
    conversationId: ConversationId,
    visit: (item: TranscriptItem) => void,
  ): Promise<void> => {
    let page = await deps.transcripts.readTail(entryId, conversationId, BACKFILL_PAGE);
    for (;;) {
      for (let i = page.items.length - 1; i >= 0; i -= 1) {
        const item = page.items[i];
        if (item !== undefined) visit(item);
      }
      const first = page.items[0];
      if (!page.hasEarlier || first === undefined) return;
      page = await deps.transcripts.readBefore(entryId, conversationId, first.order, BACKFILL_PAGE);
    }
  };

  const backfill = async (entryId: EntryId, state: EntryIndex): Promise<void> => {
    const info = deps.entries.entry(entryId);
    if (info === null) return;
    let records = 0;
    // Newest conversation first: with its newest page first the whole backfill runs back in time,
    // which `apply` counts like live records forward (CR3-10).
    for (const conversationId of [...info.conversationIds].reverse()) {
      try {
        await visitNewestFirst(entryId, conversationId, (item) => {
          for (const record of recordsOfItem(item, rules)) {
            if (apply(state, record, conversationId)) records += 1;
          }
        });
      } catch (error) {
        log.warn(
          { err: error, entryId, conversationId },
          'files index: transcript not readable for the backfill',
        );
      }
    }
    state.backfilled = true;
    cap(state);
    persist(state);
    log.debug({ entryId, files: state.files.size, records }, 'files index: backfilled');
  };

  const load = async (entryId: EntryId, state: EntryIndex): Promise<void> => {
    try {
      const file = await state.store.load();
      for (const entry of file.files) {
        // Live records wait for `ready`, so the map is empty here; a duplicate key keeps the first.
        const key = rules.key(entry.path);
        if (!state.files.has(key)) state.files.set(key, entry);
      }
      state.backfilled = file.backfilled;
    } catch (error) {
      state.writable = false;
      log.warn({ err: error, entryId }, 'files index: files.json not usable – index kept in memory only');
    }
    if (!state.backfilled) await backfill(entryId, state);
  };

  const stateFor = (entryId: EntryId): EntryIndex => {
    const known = states.get(entryId);
    if (known !== undefined) return known;
    const store = new JsonStore<SessionFilesFile>({
      file: path.join(entryDir(deps.home, entryId), SESSION_FILES_FILE),
      schema: sessionFilesFileSchema,
      version: SESSION_FILES_SCHEMA_VERSION,
      migrations: SESSION_FILES_MIGRATIONS,
      defaults: () => ({ schemaVersion: SESSION_FILES_SCHEMA_VERSION, backfilled: false, files: [] }),
      debounceMs: deps.debounceMs ?? SESSION_INDEX_DEBOUNCE_MS,
      warnings: deps.warnings,
      fs: deps.storeFs,
      logger: deps.logger,
    });
    const created: EntryIndex = {
      files: new Map(),
      backfilled: false,
      seen: new Set(),
      conversationId: deps.entries.entry(entryId)?.conversationIds.at(-1) ?? null,
      store,
      writable: true,
      ready: Promise.resolve(),
    };
    created.ready = load(entryId, created).catch((error: unknown) => {
      log.error({ err: error, entryId }, 'files index: load failed');
    });
    states.set(entryId, created);
    return created;
  };

  return {
    observe: (entryId, ops) => {
      let wroteFiles = false;
      try {
        const pending: { record: IndexRecord; conversationId: ConversationId | null }[] = [];
        let state: EntryIndex | null = null;
        for (const op of ops) {
          if (op.op === 'conversation.reset') {
            state ??= stateFor(entryId);
            state.conversationId = op.conversationId;
            continue;
          }
          if (op.op !== 'item.upsert') continue;
          const item = op.item;
          if (item.kind === 'tool_call' && item.status === 'done' && FILE_WRITE_TOOLS.has(item.toolName)) {
            wroteFiles = true;
          }
          const records = recordsOfItem(item, rules);
          if (records.length === 0) continue;
          state ??= stateFor(entryId);
          for (const record of records) pending.push({ record, conversationId: state.conversationId });
        }
        if (state !== null && pending.length > 0) {
          const target = state;
          void target.ready
            .then(() => {
              let changed = false;
              for (const { record, conversationId } of pending) {
                if (apply(target, record, conversationId)) changed = true;
              }
              if (!changed) return;
              cap(target);
              persist(target);
            })
            .catch((error: unknown) => {
              log.error({ err: error, entryId }, 'files index: update failed');
            });
        }
      } catch (error) {
        log.error({ err: error, entryId }, 'files index: observe failed');
      }
      return { wroteFiles };
    },
    keys: async (entryId) => {
      const state = stateFor(entryId);
      await state.ready;
      return { has: (key: string) => state.files.has(key) };
    },
    list: async (entryId) => {
      const state = stateFor(entryId);
      await state.ready;
      return [...state.files.values()].sort(byLastAtDesc);
    },
    flush: async () => {
      const all = [...states.values()];
      // Applies queued by `observe` hang on `ready` and run before this continuation.
      await Promise.all(all.map((state) => state.ready));
      await Promise.all(all.filter((state) => state.writable).map((state) => state.store.flush()));
    },
  };
}
