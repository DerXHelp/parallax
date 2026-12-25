/** Transcript items (part of `@shared/model`; import from there). */
import { z } from 'zod';
import {
  LIMITS,
  decisionIdSchema,
  decisionKindSchema,
  isoDateTimeSchema,
  itemIdSchema,
  jsonValueSchema,
  promptPrioritySchema,
} from '../common';
import { errorCodeSchema, errorPayloadSchema } from '../errors';
import { turnOutcomeSchema } from '../status';
import { blobRefSchema, cappedTextSchema, decisionOutcomeSchema, truncationSchema } from './entries';
import { rateLimitInfoSchema } from './profiles';

// =====================================================================================
// 5.6 Transcript items (A.2, A.3, B "Message-Routing", F.4, F.6, F.9–F.13)
// =====================================================================================

const itemBase = {
  id: itemIdSchema,
  /** Strictly increasing per conversation, assigned once, never changed; clients sort only by it. */
  order: z.number().int().positive(),
  /** SDK timestamp if present, else receive time (F.15: history has timestamps). */
  at: isoDateTimeSchema,
  /** Non-null when produced inside a subagent (B Message-Routing): the UI nests it under that tool_call. */
  parentToolUseId: z.string().nullable().default(null),
};

export const userMessageItemSchema = z.object({
  ...itemBase,
  kind: z.literal('user_message'),
  text: cappedTextSchema,
  /** Images/documents of the message. */
  attachments: z.array(blobRefSchema).default([]),
  /** 'other' = not typed by the user (channel, another session, coordinator, automatic notification). */
  origin: z.enum(['human', 'other']).default('human'),
  /**
   * WP-72: the SDK's `origin.kind` of a message with `origin: 'other'` ('peer', 'coordinator',
   * 'task-notification', 'channel' …; free text, the UI names the known kinds); null for the user's own
   * messages, messages without an origin and older items.
   */
  originKind: z.string().nullable().default(null),
  /** '/clear', '/rename' … when the text starts with '/'. */
  slashCommand: z.string().nullable().default(null),
  /** As sent. */
  priority: promptPrioritySchema.nullable().default(null),
  /**
   * WP-64: where the prompt was typed – `remote` = in claude.ai / the Claude app (Remote Control:
   * a replayed `user` with `origin.kind 'human'` and a uuid Parallax never sent).
   */
  source: z.enum(['local', 'remote']).default('local'),
});
export type UserMessageItem = z.infer<typeof userMessageItemSchema>;

export const assistantTextItemSchema = z.object({
  ...itemBase,
  kind: z.literal('assistant_text'),
  messageId: z.string(),
  blockIndex: z.number().int().nonnegative(),
  /** F.6: per message; '<synthetic>' for local commands. */
  model: z.string().nullable(),
  /** Assistant text is never capped. */
  text: z.string(),
  streaming: z.boolean(),
  aborted: z.boolean().default(false),
  /** F.8 (`local_command_run`). */
  localCommand: z.object({ command: z.string(), args: z.string() }).nullable().default(null),
});
export type AssistantTextItem = z.infer<typeof assistantTextItemSchema>;

export const thinkingItemSchema = z.object({
  ...itemBase,
  kind: z.literal('thinking'),
  messageId: z.string(),
  blockIndex: z.number().int().nonnegative(),
  model: z.string().nullable(),
  text: cappedTextSchema,
  redacted: z.boolean().default(false),
  streaming: z.boolean(),
});
export type ThinkingItem = z.infer<typeof thinkingItemSchema>;

export const TOOL_CALL_STATUSES = [
  'streaming_input',
  'pending',
  'awaiting_decision',
  'running',
  'background',
  'done',
  'error',
  'denied',
  'interrupted',
] as const;
export const toolCallStatusSchema = z.enum(TOOL_CALL_STATUSES);
export type ToolCallStatus = z.infer<typeof toolCallStatusSchema>;

export const toolResultContentSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: cappedTextSchema }),
  z.object({ type: z.literal('image'), image: blobRefSchema }),
]);
export type ToolResultContent = z.infer<typeof toolResultContentSchema>;

export const toolResultSchema = z.object({
  isError: z.boolean(),
  /** tool_result content: text parts (capped) and images (blobs). */
  content: z.array(toolResultContentSchema),
  /** Live `tool_use_result` (capped JSON); null in history (F.15) – renderers must not rely on it (A.3). */
  structured: jsonValueSchema.nullable().default(null),
  structuredTruncated: truncationSchema.nullable().default(null),
  at: isoDateTimeSchema,
});
export type ToolResult = z.infer<typeof toolResultSchema>;

/** F.11: Agent / background tasks. */
export const taskInfoSchema = z.object({
  taskId: z.string(),
  /** 'local_agent', 'local_bash', … (open set). */
  taskType: z.string().nullable().default(null),
  /** started|running|completed|failed|stopped|killed (open set). */
  status: z.string(),
  description: z.string().default(''),
  subagentType: z.string().nullable().default(null),
  isBackgrounded: z.boolean().default(false),
  summary: z.string().nullable().default(null),
  usage: z
    .object({ totalTokens: z.number(), toolUses: z.number(), durationMs: z.number() })
    .nullable()
    .default(null),
  startedAt: isoDateTimeSchema.nullable().default(null),
  endedAt: isoDateTimeSchema.nullable().default(null),
  /** Phase 3: `task_notification.output_file` / `AgentOutput.outputFile` (absolute; '' → null). */
  outputFile: z.string().nullable().default(null),
  /**
   * WP-147: what the task does right now – the CLI's `task_progress.description` ("Running …",
   * CLI 2.1.322, WP61-07), English as sent, at most TASK_ACTIVITY_MAX chars; live only (null in history).
   */
  activity: z.string().nullable().default(null),
  /** WP-147: when the CLI last reported progress of the task (`task_progress`); live only. */
  activityAt: isoDateTimeSchema.nullable().default(null),
});
export type TaskInfo = z.infer<typeof taskInfoSchema>;

/** WP-147: `TaskInfo.activity` limit (chars). */
export const TASK_ACTIVITY_MAX = 300;

/** Link from a tool call to the decision that gated it (set by the engine via normalizer.attachDecision). */
export const toolDecisionRefSchema = z.object({
  decisionId: decisionIdSchema,
  kind: decisionKindSchema,
  planVersion: z.number().int().positive().nullable().default(null),
  /** null while open. */
  outcome: decisionOutcomeSchema.nullable().default(null),
});
export type ToolDecisionRef = z.infer<typeof toolDecisionRefSchema>;

export const toolCallItemSchema = z.object({
  ...itemBase,
  kind: z.literal('tool_call'),
  messageId: z.string(),
  blockIndex: z.number().int().nonnegative(),
  model: z.string().nullable(),
  toolUseId: z.string(),
  /** Open set: Edit, Write, Bash, PowerShell, Agent, mcp__… */
  toolName: z.string(),
  /** Input JSON; long string values capped in place (Write.content …). */
  input: jsonValueSchema,
  inputTruncated: truncationSchema.nullable().default(null),
  /** Raw partial JSON while streaming (input_json_delta, B); null when final. */
  inputPartial: z.string().nullable().default(null),
  status: toolCallStatusSchema,
  result: toolResultSchema.nullable().default(null),
  /** tool_progress. */
  elapsedSeconds: z.number().nonnegative().nullable().default(null),
  /** Agent / background Bash. */
  task: taskInfoSchema.nullable().default(null),
  decision: toolDecisionRefSchema.nullable().default(null),
  /**
   * WP-95: the CLI's automatic permission check (auto-mode classifier) has kept the call waiting
   * longer than usual (`system/permission_check_status` 'checking' until its 'done'). Most checks
   * answer within about four seconds and never set it. Says nothing about the outcome.
   */
  permissionCheck: z.boolean().default(false),
});
export type ToolCallItem = z.infer<typeof toolCallItemSchema>;

const systemBase = z.object({ ...itemBase, kind: z.literal('system') });

/** System items (`kind: 'system'`, sub-discriminator `event`). */
export const systemItemSchema = z.discriminatedUnion('event', [
  systemBase.extend({
    event: z.literal('compact_boundary'),
    trigger: z.enum(['manual', 'auto']),
    preTokens: z.number().nullable(),
    postTokens: z.number().nullable(),
  }),
  /** One item per retry series, counted up via upsert. */
  systemBase.extend({
    event: z.literal('api_retry'),
    attempt: z.number().int(),
    maxRetries: z.number().int(),
    retryDelayMs: z.number(),
    errorStatus: z.number().nullable(),
    errorCode: errorCodeSchema,
    active: z.boolean(),
  }),
  /**
   * WP-63: only `rejected` (C.5) – older logs may still hold `allowed_warning` items; the UI does
   * not render them (the limit bar shows every value).
   */
  systemBase.extend({ event: z.literal('rate_limit'), info: rateLimitInfoSchema }),
  /** system/notification. */
  systemBase.extend({
    event: z.literal('notification'),
    key: z.string(),
    text: z.string(),
    priority: z.string(),
  }),
  systemBase.extend({
    event: z.literal('informational'),
    level: z.string(),
    text: cappedTextSchema,
    tag: z.string().nullable(),
    preventContinuation: z.boolean(),
  }),
  /** hook_started/progress/response, upsert per hook_id. */
  systemBase.extend({
    event: z.literal('hook'),
    hookName: z.string(),
    hookEvent: z.string(),
    outcome: z.string().nullable(),
    output: cappedTextSchema,
    /** WP-69: `hook_response.exit_code` (2 = blocking); null while running or unknown (older logs). */
    exitCode: z.number().int().nullable().default(null),
  }),
  systemBase.extend({
    event: z.literal('permission_denied'),
    toolName: z.string(),
    toolUseId: z.string(),
    /** The rejection text the CLI returned to the model (instructions for Claude, not for the user). */
    message: z.string(),
    reasonType: z.string().nullable(),
    /**
     * fix/ablehnung-im-agenten: human-readable reason of the deciding component (`decision_reason`, e.g. the auto
     * mode classifier's verdict); null when the CLI sent none (older logs).
     */
    reason: z.string().nullable().default(null),
  }),
  systemBase.extend({
    event: z.literal('memory_recall'),
    mode: z.string(),
    memories: z.array(
      z.object({ path: z.string(), scope: z.string(), content: cappedTextSchema.nullable() }),
    ),
  }),
  systemBase.extend({ event: z.literal('local_command_output'), text: cappedTextSchema }),
  /** model_refusal_fallback; retracted items → item.remove. */
  systemBase.extend({
    event: z.literal('model_fallback'),
    originalModel: z.string(),
    fallbackModel: z.string(),
    text: z.string(),
  }),
  /** User texts "[Request interrupted by user(…)]" (F.10). */
  systemBase.extend({ event: z.literal('interrupted'), forToolUse: z.boolean() }),
  /** First item of the NEW conversation. */
  systemBase.extend({ event: z.literal('conversation_reset'), trigger: z.string().nullable() }),
  /** Only tasks without a matching tool_call. */
  systemBase.extend({ event: z.literal('task_notification'), task: taskInfoSchema }),
  /** assistant.error, crash, startup failure, result errors. */
  systemBase.extend({ event: z.literal('error'), error: errorPayloadSchema }),
  /** Phase 2 (ADR-104): handed off to / returned from an external console. */
  systemBase.extend({
    event: z.literal('handoff'),
    phase: z.enum(['external', 'returned']),
    /** 'returned': items imported from the CLI transcript (turns made in the console). */
    importedItems: z.number().int().nonnegative().default(0),
  }),
  /**
   * WP-95: `system/file_attachments_missing` – files a message sent by reference (Remote Control,
   * Claude Code Remote) did not arrive where Claude can read them; the turn runs on without them.
   */
  systemBase.extend({
    event: z.literal('attachments_missing'),
    /** Well-formed file references of that message. */
    sentCount: z.number().int().nonnegative(),
    /** Distinct files that did not arrive. */
    missingCount: z.number().int().nonnegative(),
  }),
  /**
   * WP-95: `system/peer_message_hold` – a message from another session that the receive-side policy
   * held instead of queueing; one item per message, upserted when the hold resolves.
   */
  systemBase.extend({
    event: z.literal('peer_message_hold'),
    /** held | released | dropped (open set). */
    state: z.string(),
    /** Sender address as the CLI reports it (session or agent id, free text). */
    from: z.string(),
    /** Display name of the sender; null = not reported. */
    fromName: z.string().nullable(),
    /** Why it is held (`explicit-setting`, `managed-setting`, `mode-mismatch` …, open set); null = not reported. */
    cause: z.string().nullable(),
    /** Only for `dropped`: `expired`, `refused`, `dropped`, `discarded` (open set); null otherwise. */
    outcome: z.string().nullable(),
  }),
  /** Tolerant parsing. */
  systemBase.extend({
    event: z.literal('unknown'),
    sdkType: z.string(),
    sdkSubtype: z.string().nullable(),
    preview: z.string().max(2000),
  }),
]);
export type SystemItem = z.infer<typeof systemItemSchema>;
export type SystemEvent = SystemItem['event'];

/** Turn footer (Plan "Chat-Ansicht"). */
export const turnResultItemSchema = z.object({
  ...itemBase,
  kind: z.literal('turn_result'),
  /** interrupted: terminal_reason aborted_* (F.3, F.10). */
  outcome: turnOutcomeSchema,
  /** success | error_during_execution | error_max_turns … */
  subtype: z.string(),
  terminalReason: z.string().nullable(),
  stopReason: z.string().nullable(),
  durationMs: z.number().nonnegative(),
  durationApiMs: z.number().nonnegative().nullable(),
  numTurns: z.number().int().nonnegative(),
  usage: z.object({
    input: z.number(),
    output: z.number(),
    cacheRead: z.number(),
    cacheCreation: z.number(),
  }),
  /** Cumulative per query segment. */
  costUsdTotal: z.number().nonnegative().nullable(),
  /** Difference to the previous result of the same query. */
  costUsdTurn: z.number().nonnegative().nullable(),
  permissionDenials: z.number().int().nonnegative(),
  errors: z.array(z.string()).default([]),
  userMessageUuids: z.array(z.string()).default([]),
  /** num_turns 0 (/rename, /clear: F.7, F.8) – the UI hides it. */
  synthetic: z.boolean().default(false),
});
export type TurnResultItem = z.infer<typeof turnResultItemSchema>;

export const SIDE_QUESTION_STATUSES = ['pending', 'answered', 'failed', 'cancelled'] as const;
export const sideQuestionStatusSchema = z.enum(SIDE_QUESTION_STATUSES);
export type SideQuestionStatus = z.infer<typeof sideQuestionStatusSchema>;

/**
 * WP-66: a side question (`/btw`, the CLI's internal `askSideQuestion`): asked from the current
 * conversation state, answered without tools and never part of the conversation (Parallax keeps it
 * in its own transcript log only). Created by the ENGINE (not the normalizer); follow-ups of a thread
 * share `threadId` = the item id of the thread's first question.
 */
export const sideQuestionItemSchema = z.object({
  ...itemBase,
  kind: z.literal('side_question'),
  threadId: itemIdSchema,
  question: z.string().min(1).max(LIMITS.sideQuestionChars),
  status: sideQuestionStatusSchema,
  /** The answer (Markdown, never capped like assistant text); null while pending, on failure or no answer. */
  response: z.string().nullable().default(null),
  /** The CLI had no real answer (e.g. no conversation yet, or a synthetic reply). */
  synthetic: z.boolean().default(false),
  /** `refusalFallback.fallbackModel`: another model answered after a refusal. */
  fallbackModel: z.string().nullable().default(null),
  /** Retry of the request while pending (`control_request_progress api_retry`); null otherwise. */
  retry: z
    .object({ attempt: z.number().int().nonnegative(), maxRetries: z.number().int().nonnegative() })
    .nullable()
    .default(null),
  /** Why it failed (`failed`): SESSION_BUSY, CLAUDE_CONTROL_FAILED, the process ended … */
  error: errorPayloadSchema.nullable().default(null),
  answeredAt: isoDateTimeSchema.nullable().default(null),
});
export type SideQuestionItem = z.infer<typeof sideQuestionItemSchema>;

/** Discriminator `kind`; system items additionally by `event`. */
export const transcriptItemSchema = z.discriminatedUnion('kind', [
  userMessageItemSchema,
  assistantTextItemSchema,
  thinkingItemSchema,
  toolCallItemSchema,
  systemItemSchema,
  turnResultItemSchema,
  sideQuestionItemSchema,
]);
export type TranscriptItem = z.infer<typeof transcriptItemSchema>;
export type TranscriptItemKind = TranscriptItem['kind'];
