/** Decisions, plan review, elicitation, responses (part of `@shared/model`; import from there). */
import { z } from 'zod';
import {
  LIMITS,
  conversationIdSchema,
  decisionIdSchema,
  decisionKindSchema,
  entryIdSchema,
  isoDateTimeSchema,
  jsonValueSchema,
  permissionModeSchema,
  ruleDestinationSchema,
} from '../common';
import { errorPayloadSchema } from '../errors';
import { decisionOutcomeSchema, truncationSchema } from './entries';
import { httpUrlSchema } from './url';

// =====================================================================================
// 5.7 Decisions (PermissionBroker, A.2, A.6, A.10, C.4, F.3, F.5, F.6)
// =====================================================================================

export const requesterSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('main') }),
  z.object({
    kind: z.literal('subagent'),
    agentId: z.string(),
    description: z.string().nullable().default(null),
    parentToolUseId: z.string().nullable().default(null),
  }),
]);
export type Requester = z.infer<typeof requesterSchema>;

export const decisionStateSchema = z.enum(['open', 'expired']);
export type DecisionState = z.infer<typeof decisionStateSchema>;

const decisionBase = {
  id: decisionIdSchema,
  entryId: entryIdSchema,
  conversationId: conversationIdSchema,
  toolUseId: z.string(),
  toolName: z.string(),
  requester: requesterSchema,
  createdAt: isoDateTimeSchema,
  /** open → resolved | cancelled; open → expired (server restart, A.10). Snapshots carry open + expired. */
  state: decisionStateSchema,
};

export const permissionOfferSchema = z.object({
  /** Rules the CLI suggested (addRules, merged); empty → no "remember" option. */
  rules: z.array(z.object({ toolName: z.string(), ruleContent: z.string().nullable() })),
  /** addDirectories suggestions. */
  directories: z.array(z.string()),
  /** Allowed destinations for remembering (ADR-012); [] when suppressAlwaysAllowRule or nothing to remember. */
  ruleDestinations: z.array(ruleDestinationSchema),
  /** suggestions contained setMode acceptEdits and the current mode is not acceptEdits/auto/bypass. */
  acceptEdits: z.boolean(),
  defaultToNo: z.boolean(),
});
export type PermissionOffer = z.infer<typeof permissionOfferSchema>;

export const permissionDecisionSchema = z.object({
  ...decisionBase,
  kind: z.literal('permission'),
  /** Capped like tool_call.input. */
  input: jsonValueSchema,
  inputTruncated: truncationSchema.nullable().default(null),
  /** options.title (primary text if present). */
  title: z.string().nullable(),
  displayName: z.string().nullable(),
  description: z.string().nullable(),
  decisionReason: z.string().nullable(),
  /** Untyped (F.3). */
  decisionReasonType: z.string().nullable(),
  blockedPath: z.string().nullable(),
  mcpServer: z.object({ name: z.string(), source: z.string() }).nullable(),
  offer: permissionOfferSchema,
});
export type PermissionDecision = z.infer<typeof permissionDecisionSchema>;

/** AskUserQuestion (F.5). */
export const questionDecisionSchema = z.object({
  ...decisionBase,
  kind: z.literal('question'),
  questions: z
    .array(
      z.object({
        question: z.string(),
        header: z.string().default(''),
        multiSelect: z.boolean().default(false),
        options: z.array(
          z.object({
            label: z.string(),
            description: z.string().default(''),
            preview: z.string().nullable().default(null),
          }),
        ),
      }),
    )
    .min(1),
});
export type QuestionDecision = z.infer<typeof questionDecisionSchema>;

/**
 * WP-93 (ADR-234): a comment on a passage, or "strike" (the passage should go; the comment is the
 * reason). WP-140 §4 (ADR-293): "replace" – a marked passage should read `replacement` instead (the
 * comment is the optional reason; never the whole block).
 */
export const PLAN_ANNOTATION_KINDS = ['comment', 'strike', 'replace'] as const;
export const planAnnotationKindSchema = z.enum(PLAN_ANNOTATION_KINDS);
export type PlanAnnotationKind = z.infer<typeof planAnnotationKindSchema>;

/**
 * WP-93 (ADR-234): one annotation of a plan version, made in the plan tab. Anchored to a block of the
 * plan text (the web splits it like the plan tab renders it) and – for a marked passage – to the
 * rendered text of that block (`quote` plus the text around it, which finds the right occurrence).
 * `quote` '' = the whole block. The server only stores and returns annotations; the window builds
 * the feedback of "Keep planning" from them.
 */
export const planAnnotationSchema = z.object({
  /** Made by the window (`pa_…`), unique within the decision. */
  id: z.string().min(1).max(64),
  kind: planAnnotationKindSchema,
  /** Index of the block in the plan text (0-based). */
  block: z.number().int().nonnegative().max(1_000_000),
  /** The marked text as rendered; '' = the whole block. */
  quote: z.string().max(LIMITS.planAnnotationQuoteChars),
  /** Up to 32 characters of the block's text right before / after the quote. */
  prefix: z.string().max(LIMITS.planAnnotationContextChars).default(''),
  suffix: z.string().max(LIMITS.planAnnotationContextChars).default(''),
  /** The comment; for `strike` and `replace` the optional reason (''). */
  comment: z.string().max(LIMITS.planAnnotationChars),
  /**
   * WP-140 §4 (ADR-293): for `replace` the text the quoted passage should become (the window requires
   * it); '' for every other kind and in records written before.
   */
  replacement: z.string().max(LIMITS.planAnnotationChars).default(''),
  createdAt: isoDateTimeSchema,
});
export type PlanAnnotation = z.infer<typeof planAnnotationSchema>;

export const planAnnotationsSchema = z.array(planAnnotationSchema).max(LIMITS.planAnnotations);

// ---- Plan review (WP-141, ADR-294): a second opinion on an open plan by a fresh, read-only Claude ----

export const PLAN_REVIEW_SEVERITIES = ['high', 'medium', 'low'] as const;
export const planReviewSeveritySchema = z.enum(PLAN_REVIEW_SEVERITIES);
export type PlanReviewSeverity = z.infer<typeof planReviewSeveritySchema>;

/** `open` = not handled yet; `adopted` = the window made an annotation of it; `dismissed` = discarded. */
export const PLAN_REVIEW_FINDING_STATES = ['open', 'adopted', 'dismissed'] as const;
export const planReviewFindingStateSchema = z.enum(PLAN_REVIEW_FINDING_STATES);
export type PlanReviewFindingState = z.infer<typeof planReviewFindingStateSchema>;

/**
 * One finding of the reviewer. `quote` is a verbatim passage of the plan Markdown the reviewer
 * copied ('' = about the plan as a whole); the window looks it up in the rendered plan and anchors
 * an annotation there when the user adopts the finding (not found = shown as a general finding).
 */
export const planReviewFindingSchema = z.object({
  /** Made by the server, unique within the review (`rf1`, `rf2` …). */
  id: z.string().min(1).max(64),
  severity: planReviewSeveritySchema,
  quote: z.string().max(LIMITS.planAnnotationQuoteChars),
  /** What is wrong and what to do instead, in the language the review was started with. */
  comment: z.string().min(1).max(LIMITS.planAnnotationChars),
  state: planReviewFindingStateSchema.default('open'),
});
export type PlanReviewFinding = z.infer<typeof planReviewFindingSchema>;

/**
 * `running` → `done` (findings, maybe none) | `failed` (`error`) | `cancelled` (by the user, or
 * because the decision was answered or withdrawn while it ran).
 */
export const PLAN_REVIEW_STATES = ['running', 'done', 'failed', 'cancelled'] as const;
export const planReviewStateSchema = z.enum(PLAN_REVIEW_STATES);
export type PlanReviewState = z.infer<typeof planReviewStateSchema>;

/** The latest review of a plan decision (`decision.reviewPlan` starts it, a new one replaces it). */
export const planReviewSchema = z.object({
  /** Server id of the run (`rv_…`); a window ignores updates of a run it did not see start. */
  id: z.string().min(1).max(64),
  state: planReviewStateSchema,
  /** Model the reviewer was started with (null = the CLI's default); the result's model when known. */
  model: z.string().max(LIMITS.modelChars).nullable(),
  startedAt: isoDateTimeSchema,
  finishedAt: isoDateTimeSchema.nullable(),
  /** One or two sentences: is the plan sound, what matters most. '' while running or after a failure. */
  verdict: z.string().max(LIMITS.planReviewVerdictChars).default(''),
  findings: z.array(planReviewFindingSchema).max(LIMITS.planReviewFindings).default([]),
  /** `total_cost_usd` of the run (also of a failed or cancelled one when the CLI reported it). */
  costUsd: z.number().nonnegative().nullable(),
  /** `failed`: why (PLAN_REVIEW_FAILED, or a Claude error like CLAUDE_NOT_LOGGED_IN, RATE_LIMIT_REJECTED). */
  error: errorPayloadSchema.nullable(),
});
export type PlanReview = z.infer<typeof planReviewSchema>;

/** ExitPlanMode (F.6, C.4). */
export const planDecisionSchema = z.object({
  ...decisionBase,
  kind: z.literal('plan'),
  /** input.plan (Markdown, never capped). */
  plan: z.string(),
  /** input.planFilePath (C.4: always from here). */
  planFilePath: z.string().nullable(),
  /**
   * v1, v2 … per ENTRY, monotonic across conversations (`/clear` does not restart it): the files
   * `entries/<entryId>/plans/v<N>.md` and `DecisionStore.savePlan(entryId, version)` know no
   * conversation, so a per-conversation count would overwrite older plans (WP-13 §6 Nr. 4).
   */
  version: z.number().int().positive(),
  /** Text of v(n-1) of the same conversation, for "Was hat sich geändert?" (Phase 3). */
  previousVersionPlan: z.string().nullable(),
  /** Modes offered for "approve"; always explicit (C.4). The server decides (bypass only if the profile allows). */
  approveModes: z.array(permissionModeSchema).min(1),
  /**
   * WP-93 (ADR-234): the annotations of this version so far (`decision.annotatePlan` replaces them,
   * every window gets the new state as `decision.upsert`). They stay in the record after the answer
   * (`plan.read`).
   */
  annotations: planAnnotationsSchema.default([]),
  /**
   * WP-141 (ADR-294): the latest second opinion on this version (null = none started). Only for an
   * open decision; answering or withdrawing it cancels a running review. Persisted with the open
   * decision; after the answer the record keeps only the annotations (adopted findings are among
   * them), `plan.read` returns no review.
   */
  review: planReviewSchema.nullable().default(null),
});
export type PlanDecision = z.infer<typeof planDecisionSchema>;

// ---- Elicitation (WP-110, F7, ADR-256): an MCP server asks the user for input ----

export const ELICITATION_MODES = ['form', 'url'] as const;
export const elicitationModeSchema = z.enum(ELICITATION_MODES);
export type ElicitationMode = z.infer<typeof elicitationModeSchema>;

/** The MCP form subset Parallax renders; `enum` = a string field with `enum` values. */
export const ELICITATION_FIELD_TYPES = ['string', 'number', 'integer', 'boolean', 'enum'] as const;
export const elicitationFieldTypeSchema = z.enum(ELICITATION_FIELD_TYPES);
export type ElicitationFieldType = z.infer<typeof elicitationFieldTypeSchema>;

export const ELICITATION_STRING_FORMATS = ['email', 'uri', 'date', 'date-time'] as const;
export const elicitationStringFormatSchema = z.enum(ELICITATION_STRING_FORMATS);
export type ElicitationStringFormat = z.infer<typeof elicitationStringFormatSchema>;

/** A value of an answer field (string, number or boolean – the MCP form subset). */
export const elicitationValueSchema = z.union([
  z.string().max(LIMITS.elicitationValueChars),
  z.number(),
  z.boolean(),
]);
export type ElicitationValue = z.infer<typeof elicitationValueSchema>;

/**
 * One field of `requestedSchema.properties`, normalized by the server (unknown keywords dropped).
 * Absent keywords are null (never undefined, R0-28).
 */
export const elicitationFieldSchema = z.object({
  /** Property name – the key in the answer's `content`. */
  key: z.string().min(1).max(200),
  type: elicitationFieldTypeSchema,
  title: z.string().max(500).nullable().default(null),
  description: z.string().max(2000).nullable().default(null),
  required: z.boolean().default(false),
  /** `enum`: the allowed values. */
  enumValues: z.array(z.string().max(500)).max(LIMITS.elicitationEnumMax).nullable().default(null),
  /** `enum`: their labels, same length as `enumValues`; null = show the values. */
  enumNames: z.array(z.string().max(500)).max(LIMITS.elicitationEnumMax).nullable().default(null),
  /** `string`: format the web checks before sending. */
  format: elicitationStringFormatSchema.nullable().default(null),
  /** `number`/`integer`: bounds. */
  minimum: z.number().nullable().default(null),
  maximum: z.number().nullable().default(null),
  /** `string`: length bounds. */
  minLength: z.number().int().nonnegative().nullable().default(null),
  maxLength: z.number().int().nonnegative().nullable().default(null),
  default: elicitationValueSchema.nullable().default(null),
});
export type ElicitationField = z.infer<typeof elicitationFieldSchema>;

/**
 * `onElicitation` of the SDK (ADR-256): non-modal like a permission, counted as "waits for you".
 * `toolUseId` = the SDK's request id, `toolName` = 'Elicitation' (no tool call belongs to it).
 * `mode: 'url'`: open `url` in the browser, then "Done"; `elicitation_complete` resolves it.
 * `unsupported` non-null: the form uses something outside the subset – the card offers only
 * "Decline" and shows the reason.
 */
export const elicitationDecisionSchema = z.object({
  ...decisionBase,
  kind: z.literal('elicitation'),
  /** MCP server that asks. */
  serverName: z.string().min(1).max(200),
  message: z.string().max(LIMITS.elicitationMessageChars),
  mode: elicitationModeSchema,
  /** `url` mode: the target (http/https only); null otherwise. */
  url: httpUrlSchema.nullable().default(null),
  /** `url` mode: correlates `elicitation_complete`; null = none sent. */
  elicitationId: z.string().min(1).max(200).nullable().default(null),
  title: z.string().max(500).nullable().default(null),
  displayName: z.string().max(200).nullable().default(null),
  description: z.string().max(2000).nullable().default(null),
  /** `form` mode: the fields in schema order; [] for the url mode. */
  fields: z.array(elicitationFieldSchema).max(LIMITS.elicitationFieldsMax).default([]),
  /** Why the form cannot be shown (English, for display); null = supported. */
  unsupported: z.string().max(500).nullable().default(null),
});
export type ElicitationDecision = z.infer<typeof elicitationDecisionSchema>;

export const decisionSchema = z.discriminatedUnion('kind', [
  permissionDecisionSchema,
  questionDecisionSchema,
  planDecisionSchema,
  elicitationDecisionSchema,
]);
export type Decision = z.infer<typeof decisionSchema>;

// ---- Responses (client → server, inside decision.respond): intents, never raw updatedPermissions ----

export const permissionResponseSchema = z.discriminatedUnion('behavior', [
  z.object({
    behavior: z.literal('allow'),
    /** Remember rules + directories at this destination (ADR-012); must be in offer.ruleDestinations. */
    remember: ruleDestinationSchema.nullable().default(null),
    /** Additionally setMode acceptEdits (destination always 'session'). */
    acceptEdits: z.boolean().default(false),
  }),
  z.object({
    behavior: z.literal('deny'),
    message: z.string().max(LIMITS.decisionMessageChars).default(''),
    interrupt: z.boolean().default(false),
  }),
]);
export type PermissionResponse = z.infer<typeof permissionResponseSchema>;

export const questionResponseSchema = z.discriminatedUnion('behavior', [
  z.object({
    behavior: z.literal('answer'),
    answers: z
      .array(
        z.object({
          /** Key = question text (F.5); must be a question of the decision (server checks, R0-09). */
          question: z.string().max(LIMITS.questionChars),
          /** Labels ⊆ the question's option labels; multi-select → comma-separated (server). */
          selected: z.array(z.string().max(LIMITS.answerChars)).max(LIMITS.selectedMax),
          /** "Andere" free text. */
          otherText: z.string().max(LIMITS.answerChars).nullable().default(null),
          /** → annotations[q].notes */
          notes: z.string().max(LIMITS.answerChars).nullable().default(null),
        }),
      )
      .min(1)
      .max(LIMITS.answersMax),
  }),
  z.object({
    behavior: z.literal('decline'),
    message: z.string().max(LIMITS.decisionMessageChars).default(''),
  }),
]);
export type QuestionResponse = z.infer<typeof questionResponseSchema>;

export const planResponseSchema = z.discriminatedUnion('behavior', [
  z.object({
    behavior: z.literal('approve'),
    /** Must be in decision.approveModes (server checks, R0-09). */
    mode: permissionModeSchema,
    editedPlan: z.string().max(LIMITS.planChars).nullable().default(null),
  }),
  /** deny + message. */
  z.object({ behavior: z.literal('revise'), feedback: z.string().min(1).max(LIMITS.planFeedbackChars) }),
  /**
   * Phase 3 (ADR-147): deny + interrupt the open request, close the process, start a new
   * conversation in `mode` with the plan (or `editedPlan`) as its first prompt.
   */
  z.object({
    behavior: z.literal('approve_fresh_context'),
    mode: permissionModeSchema,
    editedPlan: z.string().max(LIMITS.planChars).nullable().default(null),
  }),
]);
export type PlanResponse = z.infer<typeof planResponseSchema>;

export const ELICITATION_ACTIONS = ['accept', 'decline', 'cancel'] as const;
export const elicitationActionSchema = z.enum(ELICITATION_ACTIONS);
export type ElicitationAction = z.infer<typeof elicitationActionSchema>;

/**
 * WP-110 (ADR-256): accept (form: with `content`; url: "Done") → outcome `answered`, decline →
 * `declined`, cancel → `cancelled {reason: 'user'}`. The server checks `content` against the fields.
 */
export const elicitationResponseSchema = z.object({
  action: elicitationActionSchema,
  /** Form answers by field key; null for decline/cancel and the url mode. */
  content: z
    .record(z.string().min(1).max(200), elicitationValueSchema)
    .refine((content) => Object.keys(content).length <= LIMITS.elicitationFieldsMax, 'too many fields')
    .nullable()
    .default(null),
});
export type ElicitationResponse = z.infer<typeof elicitationResponseSchema>;

export const decisionResponseSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('permission'), response: permissionResponseSchema }),
  z.object({ kind: z.literal('question'), response: questionResponseSchema }),
  z.object({ kind: z.literal('plan'), response: planResponseSchema }),
  z.object({ kind: z.literal('elicitation'), response: elicitationResponseSchema }),
]);
export type DecisionResponse = z.infer<typeof decisionResponseSchema>;

// ---- Persisted metadata (A.3 "Metadaten werden persistiert", A.10) ----

export const decisionRecordSchema = z.object({
  id: decisionIdSchema,
  kind: decisionKindSchema,
  conversationId: conversationIdSchema,
  toolUseId: z.string(),
  toolName: z.string(),
  requester: requesterSchema,
  createdAt: isoDateTimeSchema,
  resolvedAt: isoDateTimeSchema.nullable(),
  /** null = was still open when persisted. */
  outcome: decisionOutcomeSchema.nullable(),
  planVersion: z.number().int().positive().nullable(),
  planFilePath: z.string().nullable(),
  /**
   * R0-07: the decision as created (capped like on the wire), kept ONLY while it is open
   * (`outcome` null) and set to null on resolution. After a restart the engine restores it with
   * `state: 'expired'` (A.10: read-only card). Records without it (null) are closed as expired
   * without a card and only counted.
   */
  decision: decisionSchema.nullable().default(null),
  /**
   * WP-93 (ADR-234): annotations of a plan decision while it is open; after the answer kept only
   * when they were sent with it – "Keep planning" (`plan_revised`) or, WP-140 (ADR-290), an approval
   * with an edited plan (`plan_approved` with `edited: true`: "Implement with notes" appended them);
   * the snapshot above is dropped then, so `plan.read` still knows what was sent with it. Any other
   * answer empties the list.
   */
  annotations: planAnnotationsSchema.default([]),
});
export type DecisionRecord = z.infer<typeof decisionRecordSchema>;

export const DECISIONS_SCHEMA_VERSION = 1;
/** `entries/<entryId>/decisions.json`. */
export const decisionRecordsFileSchema = z.object({
  schemaVersion: z.literal(DECISIONS_SCHEMA_VERSION),
  records: z.array(decisionRecordSchema),
});
export type DecisionRecordsFile = z.infer<typeof decisionRecordsFileSchema>;
