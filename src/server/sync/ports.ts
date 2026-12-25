/**
 * Port: sync hub / stores (WP-10) ↔ session engine (WP-13). Types only, plus the two runtime
 * exceptions of the ports: `CommandError` and `transcriptLogLineSchema`. Frozen like src/shared.
 * Design: docs/wp/WP-02.md §8.1, §9.5.
 *
 * WP-10 modules (fixed names): http/app.ts (createApp), http/auth.ts (POST /api/auth,
 * GET /api/auth/status, POST /api/launcher/code, device cookie, one-time codes), http/origin.ts
 * (Host/Origin/Sec-Fetch-Site guards) – contract src/shared/http.ts, rules docs/architecture.md
 * §5.1; sync/hub.ts (createSyncHub({source, instance}): SessionPublisher & { attach(app, …) }),
 * store/jsonStore.ts, store/registry.ts, store/transcripts.ts, store/blobs.ts (meta file
 * `blobs/<blobId>.meta.json` = blobRefSchema, R0-30), store/decisions.ts, store/settings.ts,
 * config.ts, lib/logger.ts, lib/ids.ts (newId(prefix)), lib/paths.ts (fs checks on top of
 * @shared/paths). Test helper: createMemorySessionSource() next to hub.ts.
 * In dev/test mode the hub parses every published op with sessionOpSchema (R0-28).
 */
import { z } from 'zod';
import {
  isoDateTimeSchema,
  itemIdSchema,
  type BlobId,
  type ClientId,
  type ConversationId,
  type EntryId,
} from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import {
  transcriptItemSchema,
  type BlobRef,
  type DecisionRecord,
  type Draft,
  type Entry,
  type HostState,
  type HostWarning,
  type ReviewComment,
  type SessionSummary,
  type Settings,
  type SettingsPatch,
  type TranscriptItem,
} from '@shared/model';
import type {
  ClientKind,
  Command,
  ConnectionAccess,
  HostCommand,
  HostCommandName,
  Notification,
  PresenceState,
  ScheduleNotification,
  SessionOp,
} from '@shared/protocol';
import type { SessionViewState } from '@shared/sync';

export interface ClientPresence {
  clientId: ClientId;
  presence: PresenceState;
  lastFocusAt: Date | null;
  connectedAt: Date;
  /**
   * WP-76: `remote` = a window or the relay of the controlling computer (through remote access);
   * absent = `local` (older producers, tests).
   */
  origin?: 'local' | 'remote';
  /** WP-76: `relay` = the watcher of the controlling computer (ADR-207); absent = `window`. */
  kind?: ClientKind;
}

export interface CommandContext {
  clientId: ClientId;
  cmdId: string;
  /**
   * 102e/WP-107: how the sending window is connected (`hello.access`): absent or `local` = a window of
   * this computer, `control`/`manage` = a paired computer at that level (set by the hub at command time).
   */
  access?: ConnectionAccess;
}

/** Thrown by command handlers; the hub turns it into ack{ok:false}. */
export class CommandError extends Error {
  readonly error: ErrorPayload;

  constructor(error: ErrorPayload) {
    super(error.message ?? error.code);
    this.name = 'CommandError';
    this.error = error;
  }
}

/** Implemented by the WP-10 SyncHub; used by the engine. */
export interface SessionPublisher {
  /** Seq, delta coalescing, ring buffer, view update (applySessionOp), fan-out. */
  publishOps(entryId: EntryId, ops: SessionOp[]): void;
  /** urgent=false → throttled (§7.3). */
  publishSummary(summary: SessionSummary, urgent: boolean): void;
  removeSummary(entryId: EntryId): void;
  publishHostState(host: HostState): void;
  notify(clientId: ClientId, notification: Notification): void;
  /** WP-160 (ADR-316): a notice about plans (`notify.schedule`) to one window or watcher. */
  notifySchedule(clientId: ClientId, notification: ScheduleNotification): void;
  clearNotification(entryId: EntryId): void;
  presence(): readonly ClientPresence[];
  /** Shutdown. */
  closeAll(code: number): void;
}

/** Implemented by the WP-13 engine; used by the hub. */
export interface SessionSource {
  hostState(): HostState;
  listSummaries(): SessionSummary[];
  /**
   * Materialized view for an entry without cached state (restart, eviction): log tail + live state.
   * The hub assigns `seq` itself; the `seq` of the returned view is ignored (R0-20).
   */
  loadView(entryId: EntryId): Promise<SessionViewState | null>;
  /** Result matching commandResultSchemas[cmd.name]; throws CommandError. */
  handleCommand(cmd: Command, ctx: CommandContext): Promise<unknown>;
  onPresenceChanged(all: readonly ClientPresence[]): void;
  /** Cache eviction (B). */
  onSubscribersChanged(entryId: EntryId, count: number): void;
}

/**
 * Phase 2 (ADR-101): handler of host commands (`HOST_COMMAND_NAMES`: profile.*, fs.listDirectory;
 * Phase 3: file.*, files.*, editor.detect – ADR-140). Implemented by WP-32 (profiles), WP-33 (folder
 * browser) and WP-53 (file service, src/server/files/ports.ts); the engine routes by name (names are
 * disjoint across handlers; no handler → NOT_IMPLEMENTED); WP-40/WP-60 wire them.
 */
export interface HostCommandHandler {
  readonly names: readonly HostCommandName[];
  /** Result matching commandResultSchemas[cmd.name]; throws CommandError. */
  handle(cmd: HostCommand, ctx: CommandContext): Promise<unknown>;
}

// ---- Transcript log (one JSON line per persisted op, A.3) ----

export const TRANSCRIPT_LOG_VERSION = 1;

/**
 * One line of `entries/<entryId>/<conversationId>.transcript.jsonl`. Deltas and streaming items
 * are never persisted (live-only, A.3). Loading = fold by id (last line wins), sort by order;
 * broken lines are skipped and counted.
 */
export const transcriptLogLineSchema = z.discriminatedUnion('op', [
  z.object({
    v: z.literal(TRANSCRIPT_LOG_VERSION),
    at: isoDateTimeSchema,
    op: z.literal('upsert'),
    /** Only non-streaming items. */
    item: transcriptItemSchema,
  }),
  z.object({
    v: z.literal(TRANSCRIPT_LOG_VERSION),
    at: isoDateTimeSchema,
    op: z.literal('remove'),
    itemId: itemIdSchema,
  }),
]);
export type TranscriptLogLine = z.infer<typeof transcriptLogLineSchema>;

// ---- Stores (WP-10) ----

export interface TranscriptStore {
  /** Buffered, single writer. */
  append(entryId: EntryId, conversationId: ConversationId, line: TranscriptLogLine): void;
  readTail(
    entryId: EntryId,
    conversationId: ConversationId,
    limit: number,
  ): Promise<{ items: TranscriptItem[]; hasEarlier: boolean }>;
  readBefore(
    entryId: EntryId,
    conversationId: ConversationId,
    beforeOrder: number,
    limit: number,
  ): Promise<{ items: TranscriptItem[]; hasEarlier: boolean }>;
  /**
   * WP-110 (jump to a search hit, `transcript.loadAround`): the item `itemId` and up to `n` items
   * before and after it, by order; null = the item is not in this conversation.
   */
  readAround(
    entryId: EntryId,
    conversationId: ConversationId,
    itemId: string,
    n: number,
  ): Promise<TranscriptWindow | null>;
  flush(): Promise<void>;
}

/** WP-110: a window of a conversation's items (`readAround`, helper `lib/transcriptWindow.ts`). */
export interface TranscriptWindow {
  items: TranscriptItem[];
  hasEarlier: boolean;
  hasLater: boolean;
}

export interface BlobStore {
  /** Phase 2: `size` = pixel size of an uploaded image (BlobRef.width/height, ADR-103). */
  put(
    data: Uint8Array | string,
    mediaType: string,
    name?: string | null,
    size?: { width: number; height: number } | null,
  ): BlobRef;
  get(blobId: BlobId): Promise<{ data: Uint8Array; ref: BlobRef } | null>;
}

export interface RegistryStore {
  list(): Entry[];
  get(id: EntryId): Entry | undefined;
  /** Validated, debounced write (B). */
  upsert(entry: Entry): void;
  remove(id: EntryId): void;
  flush(): Promise<void>;
}

export interface DecisionStore {
  load(entryId: EntryId): Promise<DecisionRecord[]>;
  /** Open records carry `decision` (restored as expired after a restart, R0-07); resolved ones null. */
  save(entryId: EntryId, records: DecisionRecord[]): void;
  savePlan(entryId: EntryId, version: number, text: string): Promise<void>;
  readPlan(entryId: EntryId, version: number): Promise<string | null>;
  /** Writes pending records now (shutdown: open records must survive as `expired`, A.10; WP-13 §6). */
  flush(): Promise<void>;
}

export interface SettingsStore {
  get(): Settings;
  /** Only the given fields change. */
  update(patch: SettingsPatch): Settings;
}

/** Phase 3 (ADR-146): file attachments materialized per entry (implementation store/attachments.ts, WP-53). */
export interface AttachmentFileStore {
  /** `<home>\entries\<entryId>\attachments`, created on demand (an additionalDirectory of every start). */
  dir(entryId: EntryId): Promise<string>;
  /**
   * Copies the blob to `<dir>\<first 16 hex of blobId>\<safe name>` (idempotent; the name is
   * sanitized so that windowsPathIssue is null, fallback `<blobId16>.<ext>`) and returns the
   * absolute path. Throws CommandError(BLOB_NOT_FOUND).
   */
  materialize(entryId: EntryId, blobId: BlobId, name: string | null): Promise<string>;
}

/**
 * WP-76/77 (ADR-210): the synchronized composer draft per entry,
 * `<home>/entries/<entryId>/draft.json` (`draftFileSchema`). Implemented in `store/drafts.ts` (WP-77).
 */
export interface DraftStore {
  /** null = no draft (also for a missing or quarantined file). WP-167: rejects while the file cannot be read (locked). */
  load(entryId: EntryId): Promise<Draft | null>;
  /** Debounced atomic write; null deletes the file. */
  save(entryId: EntryId, draft: Draft | null): void;
  /** Entry removed: delete the file now. */
  remove(entryId: EntryId): Promise<void>;
  flush(): Promise<void>;
}

/**
 * WP-110 (ADR-254): the review comments per entry, `<home>/entries/<entryId>/review.json`
 * (`reviewFileSchema`). Implemented in `store/review.ts` (WP-111); the review commands publish every
 * change as `review.upsert`/`review.remove` and save the whole list.
 */
export interface ReviewStore {
  /** [] = none (also for a missing or quarantined file). WP-167: rejects while the file cannot be read (locked). */
  load(entryId: EntryId): Promise<ReviewComment[]>;
  /** Debounced atomic write of the whole list (≤ LIMITS.reviewCommentsMax); [] deletes the file. */
  save(entryId: EntryId, comments: readonly ReviewComment[]): void;
  /** Entry removed: delete the file now. */
  remove(entryId: EntryId): Promise<void>;
  flush(): Promise<void>;
}

/** Quarantine messages (B). */
export interface StoreWarnings {
  list(): HostWarning[];
}
