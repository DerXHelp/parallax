/** Session summary and detail, task list, review comments (part of `@shared/model`; import from there). */
import { z } from 'zod';
import {
  LIMITS,
  claudeSessionIdSchema,
  clientIdSchema,
  conversationIdSchema,
  effortLevelSchema,
  entryIdSchema,
  isoDateTimeSchema,
  messageUuidSchema,
  permissionModeSchema,
  profileIdSchema,
  promptPrioritySchema,
  reviewCommentIdSchema,
  terminalIdSchema,
} from '../common';
import { errorInfoSchema, errorPayloadSchema } from '../errors';
import { scheduledRunSummarySchema } from '../schedules';
import { statusFactsSchema } from '../status';
import { textQuestionsSchema } from '../text-questions';
import {
  blobRefSchema,
  cappedTextSchema,
  conversationSchema,
  gitShaSchema,
  laterPromptViewSchema,
  titleSourceSchema,
  turnSummarySchema,
  worktreeRefSchema,
} from './entries';
import { contextGaugeSchema, rateLimitInfoSchema } from './profiles';
import { claudeSessionUrlSchema } from './settings';

// =====================================================================================
// 5.10 Session summary (channel 1, A.2)
// =====================================================================================

/**
 * WP-64: Remote Control bridge state of the running process. `off` = not connected (no process, or
 * not wanted); `connecting` = switched on, the bridge is not up yet; `reconnecting` = it was up and
 * reconnects; `failed` = switching on failed or the connection is lost (`error`).
 */
export const REMOTE_CONTROL_STATES = ['off', 'connecting', 'connected', 'reconnecting', 'failed'] as const;
export const remoteControlStateSchema = z.enum(REMOTE_CONTROL_STATES);
export type RemoteControlState = z.infer<typeof remoteControlStateSchema>;

export const remoteControlSummarySchema = z.object({
  state: remoteControlStateSchema,
  /** Link of the current conversation's bridge session; null while not wanted or never connected. */
  sessionUrl: claudeSessionUrlSchema.nullable(),
  /** REMOTE_CONTROL_* while `failed`, else null. */
  error: errorPayloadSchema.nullable(),
  /**
   * `Entry.remoteControlWanted` (the menu toggles it; a dormant session connects at its next
   * start). Additive to the approved shape (WP-64 report).
   */
  wanted: z.boolean().default(false),
});
export type RemoteControlSummary = z.infer<typeof remoteControlSummarySchema>;

export const DEFAULT_REMOTE_CONTROL_SUMMARY = {
  state: 'off',
  sessionUrl: null,
  error: null,
  wanted: false,
} as const satisfies RemoteControlSummary;

/** States in which the bridge is (or is about to be) up – such a session never sleeps (ADR-105, WP-64). */
export function isRemoteControlActive(state: RemoteControlState): boolean {
  return state === 'connecting' || state === 'connected' || state === 'reconnecting';
}

/**
 * WP-65: what a working session does right now (runtime only, never persisted; the engine changes
 * it at most every ~2 s). `claude` = the CLI's live sentence (`system/task_summary`, only with a
 * connected Remote Control bridge; English as sent); otherwise Parallax's fallback: the running tool
 * call of the main thread (`target` = file name, command … – the UI words it like `ToolCallRow`) or
 * thinking. null = not working.
 */
export const sessionActivitySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('claude'), text: z.string().max(300) }),
  z.object({
    kind: z.literal('tool'),
    tool: z.string().max(200),
    target: z.string().max(300).nullable(),
    /** WP-151: the tool waits for a decision (the line reads "Waiting for approval: …"). */
    awaiting: z.boolean().default(false),
  }),
  z.object({ kind: z.literal('thinking') }),
]);
export type SessionActivity = z.infer<typeof sessionActivitySchema>;

/**
 * WP-71: the kind of a task (`taskKind` in `tasks.ts`): agent (`local_agent`/`remote_agent`), shell
 * (`local_bash`), workflow (`local_workflow`), anything else.
 */
export const TASK_KINDS = ['agent', 'bash', 'workflow', 'other'] as const;
export const taskKindSchema = z.enum(TASK_KINDS);
export type TaskKind = z.infer<typeof taskKindSchema>;

/** WP-71: at most this many running tasks are named in `SessionSummary.runningTasks.items`. */
export const RUNNING_TASK_ITEMS_MAX = 5;
/** WP-71: `RunningTaskItem.label` limit (chars). */
export const RUNNING_TASK_LABEL_MAX = 120;

/** WP-71: one running task for the sidebar's tooltip: kind, subagent type, short description. */
export const runningTaskItemSchema = z.object({
  kind: taskKindSchema,
  subagentType: z.string().max(100).nullable(),
  /** Agents: the progress summary (`task.summary`) when there is one, else the description. */
  label: z.string().max(RUNNING_TASK_LABEL_MAX),
});
export type RunningTaskItem = z.infer<typeof runningTaskItemSchema>;

/**
 * WP-71: what runs in a session (counted like the task panel, `tasks.ts`): agents, shells and the
 * rest (workflows, unknown kinds), plus the first running tasks (oldest start first).
 */
export const runningTasksSchema = z.object({
  agents: z.number().int().nonnegative(),
  shells: z.number().int().nonnegative(),
  other: z.number().int().nonnegative(),
  items: z.array(runningTaskItemSchema).max(RUNNING_TASK_ITEMS_MAX),
});
export type RunningTasks = z.infer<typeof runningTasksSchema>;

/**
 * WP-110 (ADR-250, ADR-251): `creating` = `git worktree add` runs; `setup` = the project's setup
 * command runs in the terminal tab `terminalId`; `failed` = it ended with `exitCode` (card "Setup
 * failed" with "Start anyway" = `session.resume` and "Show output"). A start prompt waits meanwhile.
 */
export const WORKTREE_SETUP_STATES = ['creating', 'setup', 'failed'] as const;
export const worktreeSetupSchema = z.object({
  state: z.enum(WORKTREE_SETUP_STATES),
  /** `failed`: exit code of the setup command; null = none (killed, or another state). */
  exitCode: z.number().int().nullable(),
  /** The terminal tab "Setup"; null = none (yet). */
  terminalId: terminalIdSchema.nullable(),
  /**
   * WP-151: `failed` because the server restarted during `creating`/`setup` – the start prompt was kept
   * (`Entry.pendingStart`); "Start anyway" sends it.
   */
  interrupted: z.boolean().default(false),
});
export type WorktreeSetup = z.infer<typeof worktreeSetupSchema>;

/** Facts, not a finished display: server and UI call deriveDisplayStatus(facts, now) (A.4). */
export const sessionSummarySchema = z.object({
  entryId: entryIdSchema,
  title: z.string(),
  titleSource: titleSourceSchema,
  profileId: profileIdSchema,
  cwd: z.string(),
  pinned: z.boolean(),
  archived: z.boolean(),
  createdAt: isoDateTimeSchema,
  lastActivityAt: isoDateTimeSchema,
  status: statusFactsSchema,
  /** lastModel (F.6). */
  model: z.string().nullable(),
  modelSetting: z.string().nullable(),
  /** WP-73: Entry.claudeModel – what "Default" (modelSetting null) means for this entry. */
  claudeModel: z.string().nullable().default(null),
  /** Actual mode (C.3). */
  permissionMode: permissionModeSchema.nullable(),
  effort: effortLevelSchema.nullable(),
  fastMode: z.boolean().nullable(),
  context: contextGaugeSchema.nullable(),
  /** Tooltip. */
  sessionId: claudeSessionIdSchema.nullable(),
  cliVersion: z.string().nullable(),
  apiKeySource: z.string().nullable(),
  /** Phase 2 (Plan "Git-Branch"). */
  gitBranch: z.string().nullable().default(null),
  lastError: errorInfoSchema.nullable(),
  lastResultExcerpt: z.string().nullable(),
  /**
   * Phase 2 (ADR-104): external console; null = not handed off. `running: false` = the console
   * ended, the return is pending. 102e: `terminalId` = "Continue in terminal" (the panel shows it).
   */
  external: z
    .object({
      since: isoDateTimeSchema,
      pid: z.number().int().positive().nullable(),
      running: z.boolean(),
      terminalId: terminalIdSchema.nullable().default(null),
    })
    .nullable()
    .default(null),
  /** WP-64: Remote Control (bridge to claude.ai / the Claude app). */
  remoteControl: remoteControlSummarySchema.default(DEFAULT_REMOTE_CONTROL_SUMMARY),
  /** WP-65: live sentence of a working session (runtime only). */
  activity: sessionActivitySchema.nullable().default(null),
  /** WP-65: `Entry.turnSummary`. */
  turnSummary: turnSummarySchema.nullable().default(null),
  /** WP-65: `Entry.lastSeenAt` – the transcript's "since you were last here" card starts there. */
  lastSeenAt: isoDateTimeSchema.nullable().default(null),
  /**
   * WP-70: the output style of the session's project (`system/init.output_style` of the last turn,
   * `initializationResult`, or the style just set; runtime only, null = not known yet).
   */
  outputStyle: z.string().max(100).nullable().default(null),
  /**
   * WP-71: running agents, shells and other tasks of the current conversation (runtime only, never
   * persisted; the engine recounts at most every ~2 s); null = nothing runs or no process.
   */
  runningTasks: runningTasksSchema.nullable().default(null),
  /** WP-76/77: the entry has a synchronized draft (`SessionDetail.draft` not null) – sidebar hint. */
  hasDraft: z.boolean().default(false),
  /** WP-110: `Entry.worktree` – the sidebar groups by `worktree?.repoRoot ?? cwd`, branch label. */
  worktree: worktreeRefSchema.nullable().default(null),
  /** WP-110: `Entry.baseSha`. */
  baseSha: gitShaSchema.nullable().default(null),
  /** WP-130 (ADR-275): `Entry.workDir` – the CLI's worktree; null = `cwd`. */
  workDir: z.string().nullable().default(null),
  /** WP-110 (runtime only): the worktree is being created / its setup runs or failed; null = nothing. */
  worktreeSetup: worktreeSetupSchema.nullable().default(null),
  /** WP-159: the first open "question in text" (sidebar line); null = none. Count: `status.openTextQuestions`. */
  textQuestionPreview: z.string().max(LIMITS.textQuestionPreviewChars).nullable().default(null),
  /** WP-160 (ADR-315): a run of a plan – the badge "Scheduled · 09:00"; null = an ordinary session. */
  scheduledRun: scheduledRunSummarySchema.nullable().default(null),
  /** WP-161: `Entry.laterPromptAt` – the badge "Message · 09:00"; null = none waiting for its time. */
  laterPromptAt: isoDateTimeSchema.nullable().default(null),
  /** WP-161: `Entry.laterPromptsHeld` – messages scheduled for later that wait for the user. */
  laterPromptsHeld: z.number().int().nonnegative().default(0),
});
export type SessionSummary = z.infer<typeof sessionSummarySchema>;

// =====================================================================================
// 5.11 Session detail (channel 2, subscribers only)
// =====================================================================================

/** B "Gequeuete Nachrichten", F.9. */
export const queuedPromptSchema = z.object({
  messageUuid: messageUuidSchema,
  text: cappedTextSchema,
  attachments: z.array(blobRefSchema).default([]),
  priority: promptPrioritySchema,
  /** 'sending' = accepted by Parallax, not yet acknowledged by the CLI; 'queued' = command_lifecycle queued. */
  state: z.enum(['sending', 'queued']),
  queuedAt: isoDateTimeSchema,
});
export type QueuedPrompt = z.infer<typeof queuedPromptSchema>;

/** background_tasks_changed (REPLACE semantics). */
export const backgroundTaskSchema = z.object({
  taskId: z.string(),
  taskType: z.string(),
  description: z.string(),
  subagentType: z.string().nullable(),
  parentTaskId: z.string().nullable(),
  ambient: z.boolean(),
});
export type BackgroundTask = z.infer<typeof backgroundTaskSchema>;

/** system/init (every turn: update, not reset; C.5). */
export const sessionInitInfoSchema = z.object({
  sessionId: claudeSessionIdSchema,
  cwd: z.string(),
  model: z.string(),
  /** null = unknown mode of a newer CLI (`parsePermissionMode` + `unknownEnumCountKey`, R0-05). */
  permissionMode: permissionModeSchema.nullable(),
  apiKeySource: z.string(),
  cliVersion: z.string(),
  tools: z.array(z.string()),
  slashCommands: z.array(z.string()),
  terminalSlashCommands: z.array(z.string()),
  mcpServers: z.array(z.object({ name: z.string(), status: z.string(), source: z.string().nullable() })),
  skills: z.array(z.string()),
  agents: z.array(z.string()),
  /** Without paths. */
  plugins: z.array(z.object({ name: z.string(), version: z.string().nullable() })),
  capabilities: z.array(z.string()),
  outputStyle: z.string().nullable(),
  fastModeState: z.string().nullable(),
  /** null also for an unknown level (`parseEffortLevel`). */
  effort: effortLevelSchema.nullable(),
});
export type SessionInitInfo = z.infer<typeof sessionInitInfoSchema>;

/** supportedModels() (F.12). */
export const modelOptionSchema = z.object({
  value: z.string(),
  displayName: z.string(),
  description: z.string(),
  supportsEffort: z.boolean(),
  /** Producer drops unknown levels of a newer CLI (`parseEffortLevels`, R0-05). */
  supportedEffortLevels: z.array(effortLevelSchema),
  supportsFastMode: z.boolean(),
  supportsAutoMode: z.boolean(),
  /** WP-73: a row of Claude's `modelPicker` setting (the user's curated list, in the CLI's order). */
  curated: z.boolean().default(false),
});
export type ModelOption = z.infer<typeof modelOptionSchema>;

/** supportedCommands(), Phase 2. */
export const slashCommandInfoSchema = z.object({
  name: z.string(),
  description: z.string(),
  argumentHint: z.string(),
  aliases: z.array(z.string()).default([]),
  builtin: z.boolean().default(false),
});
export type SlashCommandInfo = z.infer<typeof slashCommandInfoSchema>;

// ---- Phase 3: task list and plan file (ADR-148, ADR-149) ----

export const TODO_STATUSES = ['pending', 'in_progress', 'completed'] as const;
export const todoStatusSchema = z.enum(TODO_STATUSES);
export type TodoStatus = z.infer<typeof todoStatusSchema>;

export const todoItemSchema = z.object({
  /** TodoWrite: the index as string; Task tools: the taskId. */
  id: z.string(),
  content: z.string().max(2000),
  status: todoStatusSchema,
  activeForm: z.string().max(2000).nullable(),
});
export type TodoItem = z.infer<typeof todoItemSchema>;

/** The pinned task list (writer: engine – last TodoWrite or the TaskCreate/TaskUpdate calls). */
export const todoListSchema = z.object({
  source: z.enum(['todo_write', 'tasks']),
  items: z.array(todoItemSchema).max(LIMITS.todoItemsMax),
  updatedAt: isoDateTimeSchema,
  toolUseId: z.string().nullable(),
});
export type TodoList = z.infer<typeof todoListSchema>;

/** The plan file of the current conversation (writer: engine, ADR-148). */
export const planFileRefSchema = z.object({
  path: z.string(),
  /** Time of the last finished Write/Edit of the file. */
  updatedAt: isoDateTimeSchema,
  toolUseId: z.string().nullable(),
});
export type PlanFileRef = z.infer<typeof planFileRefSchema>;

/**
 * WP-76/77 (ADR-210): the composer draft of an entry, kept by the server so every window – also one
 * of another computer – sees the same draft. Last writer wins in the order the server accepts
 * `session.setDraft`; `rev` counts every accepted change; `clientId` = the window that wrote it (echo
 * detection), null after a migration from localStorage. Sending a prompt clears it (→ null).
 */
/**
 * `session.setDraft` input. The total (text + pastes ≤ LIMITS.draftTotalChars) is checked by the
 * engine (DRAFT_TOO_LARGE), not here – see `draftTotalChars()`.
 */
export const draftInputSchema = z.object({
  text: z.string().max(LIMITS.draftChars),
  /** Pasted texts that occur verbatim in `text` (like PromptInput.pastes). */
  pastes: z.array(z.string().min(1).max(LIMITS.promptChars)).max(LIMITS.pastesMax).default([]),
});
export type DraftInput = z.infer<typeof draftInputSchema>;

/** Size of a draft as LIMITS.draftTotalChars counts it. */
export function draftTotalChars(draft: { text: string; pastes: readonly string[] }): number {
  return draft.pastes.reduce((sum, paste) => sum + paste.length, draft.text.length);
}

export const draftSchema = z.object({
  text: z.string().max(LIMITS.draftChars),
  pastes: z.array(z.string().min(1).max(LIMITS.promptChars)).max(LIMITS.pastesMax),
  rev: z.number().int().positive(),
  updatedAt: isoDateTimeSchema,
  clientId: clientIdSchema.nullable(),
});
export type Draft = z.infer<typeof draftSchema>;

/** `PARALLAX_HOME/entries/<entryId>/draft.json` (WP-77). */
export const DRAFT_SCHEMA_VERSION = 1;
export const draftFileSchema = z.object({
  schemaVersion: z.literal(DRAFT_SCHEMA_VERSION),
  draft: draftSchema.nullable(),
});
export type DraftFile = z.infer<typeof draftFileSchema>;

// ---- Review comments (WP-110, F1, ADR-254) ----

export const REVIEW_SIDES = ['old', 'new'] as const;
export const reviewSideSchema = z.enum(REVIEW_SIDES);
export type ReviewSide = z.infer<typeof reviewSideSchema>;

/** open → sent ("Send to Claude"); open|sent → stale (the quote is no longer found in the diff). */
export const REVIEW_STATES = ['open', 'sent', 'stale'] as const;
export const reviewStateSchema = z.enum(REVIEW_STATES);
export type ReviewState = z.infer<typeof reviewStateSchema>;

/** Anchor of a comment in the session diff: file, side, line range and the quoted lines. */
export const reviewAnchorFields = {
  /** Relative to the repository root, `/`-separated (as git names it). */
  path: z.string().min(1).max(LIMITS.pathChars),
  side: reviewSideSchema,
  /** First commented line on `side` (1-based). */
  line: z.number().int().positive(),
  /** Last commented line (≥ line). */
  endLine: z.number().int().positive(),
  /** The commented lines as they were – re-anchors the comment when the diff moves. */
  quote: z.string().max(LIMITS.reviewQuoteChars),
};

/** `endLine` must not be before `line`. */
export function isReviewRange(range: { line: number; endLine: number }): boolean {
  return range.endLine >= range.line;
}

export const reviewCommentSchema = z
  .object({
    id: reviewCommentIdSchema,
    ...reviewAnchorFields,
    /** Markdown. */
    text: z.string().min(1).max(LIMITS.reviewCommentChars),
    state: reviewStateSchema,
    createdAt: isoDateTimeSchema,
    /** When it was last sent to Claude; null = never. */
    sentAt: isoDateTimeSchema.nullable().default(null),
  })
  .refine(isReviewRange, { error: 'endLine before line', path: ['endLine'] });
export type ReviewComment = z.infer<typeof reviewCommentSchema>;

export const reviewCommentsSchema = z.array(reviewCommentSchema).max(LIMITS.reviewCommentsMax);

/** `PARALLAX_HOME/entries/<entryId>/review.json` (WP-111). */
export const REVIEW_SCHEMA_VERSION = 1;
export const reviewFileSchema = z.object({
  schemaVersion: z.literal(REVIEW_SCHEMA_VERSION),
  comments: reviewCommentsSchema,
});
export type ReviewFile = z.infer<typeof reviewFileSchema>;

/** Fields without top-level defaults: the base of the patch schema (a patch must never inject defaults). */
const sessionDetailFields = {
  conversationId: conversationIdSchema,
  /** "Frühere Unterhaltungen". */
  conversations: z.array(conversationSchema),
  init: sessionInitInfoSchema.nullable(),
  models: z.array(modelOptionSchema).nullable(),
  commands: z.array(slashCommandInfoSchema).nullable(),
  queue: z.array(queuedPromptSchema),
  backgroundTasks: z.array(backgroundTaskSchema),
  promptSuggestion: z.string().nullable(),
  rateLimit: rateLimitInfoSchema.nullable(),
  /** Tolerant-parsing counters (dev display, SDK upgrade process B). */
  unknownCounts: z.record(z.string(), z.number().int()),
  /** Phase 3 (ADR-149; writer: engine): pinned task list of the current conversation. */
  todos: todoListSchema.nullable(),
  /** Phase 3 (ADR-148; writer: engine): plan file of the current conversation. */
  planFile: planFileRefSchema.nullable(),
  /** Phase 3 (ADR-148; writer: engine): highest stored plan version of the entry. */
  latestPlanVersion: z.number().int().positive().nullable(),
  /**
   * WP-70 (writer: engine): the output styles the CLI offers in this project
   * (`initializationResult().available_output_styles`; empty = not known yet).
   */
  availableOutputStyles: z.array(z.string().max(100)).max(200),
  /** WP-76/77 (ADR-210; writer: engine): the synchronized composer draft; null = none. */
  draft: draftSchema.nullable(),
  /**
   * WP-159 (ADR-311/312; writer: engine and the `textQuestions.*` commands): "questions in text" of the
   * current window – detected ones and marked passages, with the user's answers. Empty when the host's
   * detection is off.
   */
  textQuestions: textQuestionsSchema,
  /** WP-161 (writer: engine and `session.schedulePrompt`/`session.laterPrompt`): due time ascending. */
  laterPrompts: z.array(laterPromptViewSchema).max(LIMITS.laterPromptsMax),
};

export const sessionDetailSchema = z.object({
  entryId: entryIdSchema,
  ...sessionDetailFields,
  unknownCounts: sessionDetailFields.unknownCounts.default({}),
  todos: sessionDetailFields.todos.default(null),
  planFile: sessionDetailFields.planFile.default(null),
  latestPlanVersion: sessionDetailFields.latestPlanVersion.default(null),
  availableOutputStyles: sessionDetailFields.availableOutputStyles.default([]),
  draft: sessionDetailFields.draft.default(null),
  textQuestions: sessionDetailFields.textQuestions.default([]),
  laterPrompts: sessionDetailFields.laterPrompts.default([]),
  /**
   * WP-110 (ADR-254; writer: the review commands): the entry's review comments, oldest first. Changed
   * only through the ops `review.upsert`/`review.remove` (never by `detail.patch`).
   */
  review: reviewCommentsSchema.default([]),
});
export type SessionDetail = z.infer<typeof sessionDetailSchema>;

/** `detail.patch`: replaces exactly the given fields (arrays are not merged, no defaults applied). */
export const sessionDetailPatchSchema = z.object(sessionDetailFields).partial();
export type SessionDetailPatch = z.infer<typeof sessionDetailPatchSchema>;
