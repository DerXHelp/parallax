/** Conversations, entries, worktrees, capped texts, later messages, decision outcome (part of `@shared/model`; import from there). */
import { z } from 'zod';
import {
  LIMITS,
  blobIdSchema,
  claudeSessionIdSchema,
  conversationIdSchema,
  effortLevelSchema,
  entryIdSchema,
  gitRefNameSchema,
  isoDateTimeSchema,
  laterPromptIdSchema,
  modelNameSchema,
  permissionModeSchema,
  profileIdSchema,
  ruleDestinationSchema,
  terminalIdSchema,
} from '../common';
import { errorInfoSchema, errorPayloadSchema } from '../errors';
import { scheduledRunSchema } from '../schedules';
import { runStateSchema } from '../status';
import { contextGaugeSchema } from './profiles';
import { claudeSessionUrlSchema } from './settings';

// =====================================================================================
// 5.3 Conversations and entries (Plan "Registry", B "Persistenz", F.7)
// =====================================================================================

export const conversationEndReasonSchema = z.enum([
  'clear',
  'plan_mode_exit',
  'fresh_session',
  'onboarding',
  'fork',
  'unknown',
  /** Phase 2 (ADR-107): left by session.switchConversation (new value → registry schema v2). */
  'switched',
]);
export type ConversationEndReason = z.infer<typeof conversationEndReasonSchema>;

export const conversationSchema = z.object({
  id: conversationIdSchema,
  /** Claude session id; null until the first `init` of this conversation (F.7: comes from the next init). */
  sessionId: claudeSessionIdSchema.nullable().default(null),
  startedAt: isoDateTimeSchema,
  endedAt: isoDateTimeSchema.nullable().default(null),
  endReason: conversationEndReasonSchema.nullable().default(null),
  /** Title at the time the conversation ended. */
  title: z.string().max(LIMITS.titleChars).nullable().default(null),
  /** `new_conversation_id` of the conversation_reset that started it – correlation only (F.7). */
  resetCorrelationId: z.string().nullable().default(null),
  /**
   * Cumulative cost of this conversation, summed over its query segments (WP22-10: since CLI
   * 2.1.300 `total_cost_usd` starts at 0 after a resume – F.14 no longer holds).
   */
  costUsd: z.number().nonnegative().nullable().default(null),
  /** Highest item `order` written so far (the normalizer continues from here, §5.6). */
  lastOrder: z.number().int().nonnegative().default(0),
  /**
   * WP-64: Remote Control bridge session of this conversation (`bridge_session_id`, e.g.
   * `cse_…`) – passed as `reattachSessionId` on the next start, so the Claude app keeps ONE entry.
   * null = never connected. A new conversation (/clear, fresh context) takes the live one over.
   */
  bridgeSessionId: z.string().min(1).max(200).nullable().default(null),
  /** WP-64: its link in claude.ai / the Claude app (`https://claude.ai/code/session_…`). */
  sessionUrl: claudeSessionUrlSchema.nullable().default(null),
});
export type Conversation = z.infer<typeof conversationSchema>;

/** Phase 2 (ADR-104): the entry is open in an external console. */
export const externalHandoffSchema = z.object({
  /** claude.exe of the console; null = unknown. */
  pid: z.number().int().positive().nullable(),
  /** Exact process start time (PID-reuse check, like ADR-081); null = unknown. */
  processStartedAt: isoDateTimeSchema.nullable(),
  since: isoDateTimeSchema,
  /** Conversation whose session id was resumed in the console. */
  conversationId: conversationIdSchema,
  /**
   * 102e "Continue in terminal" (`session.openInTerminal`): the embedded terminal running `claude`;
   * null = a visible console (`session.openExternal`). Watched through the terminal service: an
   * unknown terminal (closed, server restarted) counts as ended.
   */
  terminalId: terminalIdSchema.nullable().default(null),
});
export type ExternalHandoff = z.infer<typeof externalHandoffSchema>;

/**
 * WP-65: the summary of the last turn – from the CLI (`system/post_turn_summary`, only while a Remote
 * Control bridge is connected; English text as sent) or Parallax's fallback (first meaningful line of
 * the last answer). `category` = the CLI's `status_category` (open set, e.g. `completed`);
 * `needsAction` = the CLI says the user has to act. Persisted, kept until the next turn replaces it.
 */
export const turnSummarySchema = z.object({
  source: z.enum(['claude', 'parallax']),
  text: z.string().max(500),
  category: z.string().max(100).nullable(),
  needsAction: z.boolean(),
  at: isoDateTimeSchema,
});
export type TurnSummary = z.infer<typeof turnSummarySchema>;

/** Replaces `titleIsCustom` (= 'custom'); only 'custom' is never overwritten automatically. */
export const titleSourceSchema = z.enum(['none', 'prompt', 'ai', 'custom']);
export type TitleSource = z.infer<typeof titleSourceSchema>;

// ---- Git basics and worktrees (WP-110; ADR-250, ADR-252, ADR-253) ----

/** A full commit id (SHA-1, or SHA-256 in a sha256 repository), lower case. */
export const gitShaSchema = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/);
export type GitSha = z.infer<typeof gitShaSchema>;

/** WP-160: moved to `common.ts` (shared by `schedules.ts`); re-exported here. */
export { gitRefNameSchema, isValidGitRefName } from '../common';

/**
 * WP-110 (F2, ADR-250): the session runs in a git worktree of its own – `Entry.cwd` is `path`
 * (exactly). The sidebar groups it under `repoRoot` (with the branch as label), not as a project of
 * its own; `repoRoot` is also the key of `settings.projects`.
 */
export const worktreeRefSchema = z.object({
  /** Root of the main worktree of the repository, as git reports it (exact string). */
  repoRoot: z.string().min(1).max(LIMITS.pathChars),
  /** The worktree folder (`<repoRoot>/.claude/worktrees/<name>` when Parallax created it). */
  path: z.string().min(1).max(LIMITS.pathChars),
  /** Its branch (short name). */
  branch: gitRefNameSchema,
  /** What it branched from, as given (e.g. `main`); the session diff starts at the merge base (ADR-253). */
  baseRef: gitRefNameSchema,
  /** Commit of `baseRef` when the worktree was created or picked. */
  baseSha: gitShaSchema,
  /** First port of its block of 10 (`PARALLAX_WORKTREE_PORT`, ADR-251); null = no port block. */
  portBase: z.number().int().min(1024).max(65535).nullable(),
  createdAt: isoDateTimeSchema,
  /**
   * WP-117 (code review CR5): when `worktree.remove` deleted the folder; null = it exists. The record
   * stays so the session keeps its project (`repoRoot`: sidebar group, muted projects) – everything
   * that needs the worktree itself (cleanup dialog, git commands, port block) takes `liveWorktree`.
   */
  removedAt: isoDateTimeSchema.nullable().default(null),
});
export type WorktreeRef = z.infer<typeof worktreeRefSchema>;

/** WP-117 (CR5): the worktree of a session while its folder exists (not `removedAt`), else null. */
export function liveWorktree(ref: WorktreeRef | null | undefined): WorktreeRef | null {
  return ref?.removedAt === null ? ref : null;
}

/** WP-151: `Entry.pendingStart` – the held start prompt as sent (`session.sendPrompt.prompt`). */
export const pendingStartSchema = z.object({
  text: z.string().max(LIMITS.promptChars),
  attachments: z
    .array(z.object({ blobId: blobIdSchema }))
    .max(LIMITS.attachmentsMax)
    .default([]),
  pastes: z.array(z.string().min(1).max(LIMITS.promptChars)).max(LIMITS.pastesMax).default([]),
  heldAt: isoDateTimeSchema,
});
export type PendingStart = z.infer<typeof pendingStartSchema>;

export const entrySchema = z.object({
  id: entryIdSchema,
  createdAt: isoDateTimeSchema,
  profileId: profileIdSchema,
  /** Exactly as given, never normalized (B). */
  cwd: z.string().min(1),
  title: z.string().max(LIMITS.titleChars).default(''),
  titleSource: titleSourceSchema.default('none'),
  pinned: z.boolean().default(false),
  archived: z.boolean().default(false),
  lastActivityAt: isoDateTimeSchema,
  /** All conversations, oldest first; the last one is the current one (`currentSessionId` = last.sessionId). */
  conversations: z.array(conversationSchema).min(1),
  /** Model selected by the user/profile (alias as given, e.g. 'haiku'); passed to setModel/resume. */
  modelSetting: z.string().min(1).nullable().default(null),
  /** Last model actually seen on an assistant message (F.6: per message, not init.model). */
  lastModel: z.string().nullable().default(null),
  /**
   * WP-73: the model the entry runs on while `modelSetting` is null – the profile's `--model`, else
   * what Claude's own settings name (`ANTHROPIC_MODEL`, settings `model`, e.g. 'opusplan'); read
   * after each readiness and model refresh. null = none named (the CLI default) or not read yet.
   */
  claudeModel: modelNameSchema.nullable().default(null),
  /** Last ACTUAL permission mode (init/status); passed on resume (C.3). */
  permissionMode: permissionModeSchema.nullable().default(null),
  effort: effortLevelSchema.nullable().default(null),
  fastMode: z.boolean().nullable().default(null),
  /** Per session (B Claude-Auflösung). */
  cliVersion: z.string().nullable().default(null),
  /** init.apiKeySource ('none' = subscription). */
  apiKeySource: z.string().nullable().default(null),
  lastRunState: runStateSchema.default('sleeping'),
  /** Plan B field; always `context?.percentage ?? null` (the engine writes both). */
  contextPct: z.number().nonnegative().nullable().default(null),
  lastError: errorInfoSchema.nullable().default(null),
  /** Short excerpt of the last result text for dormant entries (A.5). */
  lastResultExcerpt: z.string().max(500).nullable().default(null),
  /** R0-17: a finished, unseen session keeps its "done" dot across a server restart. */
  unread: z.boolean().default(false),
  /** R0-17: last gauge, so sleeping sessions still show their context fill after a restart. */
  context: contextGaugeSchema.nullable().default(null),
  /** Phase 2 (ADR-113): last git branch (null = no repo/unknown); shown for dormant entries too. */
  gitBranch: z.string().max(200).nullable().default(null),
  /** Phase 2 (ADR-104): open in an external console; null = not handed off. */
  external: externalHandoffSchema.nullable().default(null),
  /** Phase 2 (ADR-112): scheduled "continue" after a rate limit (→ StatusFacts.wakeupAt). */
  continueAt: isoDateTimeSchema.nullable().default(null),
  /**
   * WP-64: the user wants Remote Control for this session. A running process is switched at once,
   * otherwise at the next start/resume/wake-up (with the conversation's `bridgeSessionId`).
   */
  remoteControlWanted: z.boolean().default(false),
  /** WP-65: summary of the last turn (CLI or fallback); null before the first turn. */
  turnSummary: turnSummarySchema.nullable().default(null),
  /**
   * WP-65: when a visible window last stopped showing the entry (presence ended) – or the moment of
   * a prompt/answer from the Claude app (Remote Control: who answers there has seen it). Unchanged
   * while a window shows it; null = never left a window since this field exists.
   */
  lastSeenAt: isoDateTimeSchema.nullable().default(null),
  /** WP-110 (ADR-250): the session's own worktree; null = runs in `cwd` as given. */
  worktree: worktreeRefSchema.nullable().default(null),
  /**
   * WP-110 (ADR-253): `HEAD` of `cwd` when the session was created – base of the session diff without a
   * worktree. null = no repository, or an entry older than this field (the git service then takes the
   * current `HEAD` once and stores it).
   */
  baseSha: gitShaSchema.nullable().default(null),
  /**
   * WP-130 (ADR-275): the working directory the CLI switched to (`EnterWorktree`, back with
   * `ExitWorktree`) – files, git, the branch and new shells follow it. null = `cwd`. Never the start
   * or resume folder (the CLI re-enters the worktree on resume and refuses a start from inside it).
   */
  workDir: z.string().min(1).nullable().default(null),
  /**
   * WP-151: a start prompt that waits for the worktree's setup (ADR-251), kept across a server restart;
   * the attachments are blobs of the attachment store (checked again when it is sent). null = none.
   */
  pendingStart: pendingStartSchema.nullable().default(null),
  /**
   * WP-159 (ADR-311): cache of the open "questions in text" and the first of them, so the sidebar and
   * the status are right before the entry's `text-questions.json` (the source) is loaded.
   */
  openTextQuestions: z.number().int().nonnegative().default(0),
  textQuestionPreview: z.string().max(LIMITS.textQuestionPreviewChars).nullable().default(null),
  /** WP-160 (ADR-315): this session is a run of a plan; null = an ordinary session. */
  scheduledRun: scheduledRunSchema.nullable().default(null),
  /**
   * WP-161: cache of the entry's `later-prompts.json` (the source) – the earliest due time of a message
   * scheduled for later that is not held, and the number of held ones; the server loads the file at start
   * only for entries with one of them.
   */
  laterPromptAt: isoDateTimeSchema.nullable().default(null),
  laterPromptsHeld: z.number().int().nonnegative().default(0),
});
export type Entry = z.infer<typeof entrySchema>;

/** WP-130 (ADR-275): where the session works now – the CLI's worktree, else `cwd`. */
export function effectiveCwd(entry: Pick<Entry, 'cwd' | 'workDir'>): string {
  return entry.workDir ?? entry.cwd;
}

/** 1 → 2 (Phase 2, ADR-107): conversation end reason 'switched'; the migration is the identity. */
export const REGISTRY_SCHEMA_VERSION = 2;
/** `sessions.json`. */
export const registryFileSchema = z.object({
  schemaVersion: z.literal(REGISTRY_SCHEMA_VERSION),
  entries: z.array(entrySchema),
});
export type RegistryFile = z.infer<typeof registryFileSchema>;

/** The current (last) conversation of an entry. */
export function currentConversation(entry: Entry): Conversation {
  const last = entry.conversations.at(-1);
  if (last === undefined) throw new Error(`entry ${entry.id} has no conversation`);
  return last;
}

/** Claude session id of the current conversation (Plan registry field, derived). */
export function currentSessionId(entry: Entry): string | null {
  return currentConversation(entry).sessionId;
}

/** Claude session ids of all earlier conversations, oldest first (Plan registry field, derived). */
export function previousSessionIds(entry: Entry): string[] {
  return entry.conversations
    .slice(0, -1)
    .map((c) => c.sessionId)
    .filter((id): id is string => id !== null);
}

// =====================================================================================
// 5.5 Capped texts, blobs, attachments (B "Speicher", Plan "Anhänge")
// =====================================================================================

/** Where a capped value went: full length and the blob with the full content (`GET /api/blob/<id>`). */
export const truncationSchema = z.object({ totalChars: z.number().int().positive(), blobId: blobIdSchema });
export type Truncation = z.infer<typeof truncationSchema>;

/** Text that may have been capped at LIMITS.itemTextChars; the full text lives in a blob. */
export const cappedTextSchema = z.object({
  text: z.string(),
  truncated: truncationSchema.nullable().default(null),
});
export type CappedText = z.infer<typeof cappedTextSchema>;

export const blobRefSchema = z.object({
  blobId: blobIdSchema,
  /** image/png, application/pdf, text/plain, application/json … */
  mediaType: z.string().min(1).max(100),
  bytes: z.number().int().nonnegative(),
  width: z.number().int().positive().nullable().default(null),
  height: z.number().int().positive().nullable().default(null),
  name: z.string().max(260).nullable().default(null),
});
export type BlobRef = z.infer<typeof blobRefSchema>;

// ---- WP-161: messages scheduled for later ("Send later") ----

/**
 * Why a message scheduled for later waits for the user: the emergency stop (`stop`), more than
 * `LIMITS.laterPromptGraceMs` late (`late`), or sending failed (`failed`, see `error`). null = waits for
 * its time.
 */
export const LATER_PROMPT_HOLDS = ['stop', 'late', 'failed'] as const;
export const laterPromptHoldSchema = z.enum(LATER_PROMPT_HOLDS);
export type LaterPromptHold = z.infer<typeof laterPromptHoldSchema>;

/** One message scheduled for later, as kept in `entries/<entryId>/later-prompts.json`. */
export const laterPromptSchema = z.object({
  id: laterPromptIdSchema,
  text: z.string().max(LIMITS.promptChars),
  /** Blobs of the attachment store (checked again when it is sent). */
  attachments: z.array(blobRefSchema).max(LIMITS.attachmentsMax).default([]),
  pastes: z.array(z.string().min(1).max(LIMITS.promptChars)).max(LIMITS.pastesMax).default([]),
  /** When it is due. `afterReset`: the known end of the limit when it was scheduled – checked again then. */
  sendAt: isoDateTimeSchema,
  /** "After the limit reset": when due, a limit that still (or again) holds moves it to the new end. */
  afterReset: z.boolean().default(false),
  createdAt: isoDateTimeSchema,
  held: laterPromptHoldSchema.nullable().default(null),
  error: errorPayloadSchema.nullable().default(null),
});
export type LaterPrompt = z.infer<typeof laterPromptSchema>;

export const LATER_PROMPTS_SCHEMA_VERSION = 1;
export const laterPromptsFileSchema = z.object({
  schemaVersion: z.literal(LATER_PROMPTS_SCHEMA_VERSION),
  /** Due time ascending. */
  prompts: z.array(laterPromptSchema).max(LIMITS.laterPromptsMax),
});
export type LaterPromptsFile = z.infer<typeof laterPromptsFileSchema>;

/** `SessionDetail.laterPrompts`: without the text (up to 200 000 chars; `session.laterPrompt take` has it). */
export const laterPromptViewSchema = laterPromptSchema
  .omit({ text: true, attachments: true, pastes: true })
  .extend({
    preview: z.string().max(LIMITS.laterPromptPreviewChars),
    attachmentCount: z.number().int().nonnegative(),
    pasteCount: z.number().int().nonnegative(),
  });
export type LaterPromptView = z.infer<typeof laterPromptViewSchema>;

/** The view of a stored message (preview cut on whitespace-trimmed text, never half a surrogate pair). */
export function laterPromptViewOf(prompt: LaterPrompt): LaterPromptView {
  const { text, attachments, pastes, ...rest } = prompt;
  const trimmed = text.trim();
  let preview = trimmed.slice(0, LIMITS.laterPromptPreviewChars);
  const last = preview.charCodeAt(preview.length - 1);
  if (preview.length < trimmed.length && last >= 0xd800 && last <= 0xdbff) preview = preview.slice(0, -1);
  return { ...rest, preview, attachmentCount: attachments.length, pasteCount: pastes.length };
}

// =====================================================================================
// 5.7 Decision outcome (needed by tool_call items)
// =====================================================================================

export const CANCEL_REASONS = [
  'signal_aborted',
  'interrupted',
  'process_exit',
  'conversation_reset',
  /** WP-110 (ADR-256): an elicitation the user cancelled (action `cancel`, unlike `decline`). */
  'user',
] as const;

/** What happened; in the decision.resolved op, tool_call.decision and decisions.json. */
export const decisionOutcomeSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('allowed'),
    remember: ruleDestinationSchema.nullable(),
    acceptEdits: z.boolean(),
  }),
  z.object({ type: z.literal('denied'), withMessage: z.boolean(), interrupt: z.boolean() }),
  z.object({ type: z.literal('answered') }),
  z.object({ type: z.literal('declined') }),
  z.object({
    type: z.literal('plan_approved'),
    mode: permissionModeSchema,
    edited: z.boolean(),
    /** Phase 3 (ADR-147): implemented in a fresh session (new conversation). */
    freshContext: z.boolean().default(false),
  }),
  z.object({ type: z.literal('plan_revised') }),
  z.object({ type: z.literal('cancelled'), reason: z.enum(CANCEL_REASONS) }),
  /** After a restart (A.10). */
  z.object({ type: z.literal('expired') }),
  /**
   * WP-64: answered in the Claude app (Remote Control connected, the CLI aborted the request and no
   * local answer came) – the following tool_result shows what was decided.
   */
  z.object({ type: z.literal('answered_elsewhere') }),
]);
export type DecisionOutcome = z.infer<typeof decisionOutcomeSchema>;
