/**
 * PermissionBroker (WP-13 §3.4, ADR-012, A.2, A.6, A.10, R0-07): exactly one `Decision` per
 * `canUseTool` request of one entry, a queue of open decisions (main agent sequentially,
 * subagents in parallel), "first click wins" decided synchronously, the server-built
 * `PermissionResult`, persistence (open records with snapshot) and `expired` cards after a
 * restart. A server shutdown (`freeze`) never cancels: open records stay open → expired.
 *
 * WP-112 (ADR-256): MCP elicitations (`onElicitation`) are decisions of kind `elicitation` in the same
 * queue – no tool call belongs to them (no `attachDecision`), the requester is always the main agent.
 * Accept/decline/cancel answer the SDK with an `ElicitationAnswer`; every engine cancel (Stop,
 * interrupt, process end, reset) and an aborted signal answer `cancel`; `completeElicitation`
 * (system/elicitation_complete) closes an open URL request as answered.
 *
 * WP-141 (ADR-294): the plan review lives on the open plan decision (`PlanDecision.review`) – begun,
 * finished and its findings resolved here (record + `decision.upsert`, like the annotations); the
 * process runs in `planReview/run.ts`. Every end of a decision tells `onDecisionClosed` (the run is
 * aborted); a review still `running` in a restored record becomes `cancelled`.
 */
import type { PermissionResult } from '@anthropic-ai/claude-agent-sdk';
import type {
  ClientId,
  ConversationId,
  DecisionId,
  DecisionKind,
  EntryId,
  JsonValue,
  PermissionMode,
} from '@shared/common';
import { makeError } from '@shared/errors';
import type {
  Decision,
  DecisionOutcome,
  DecisionRecord,
  DecisionResponse,
  ElicitationDecision,
  ElicitationResponse,
  PlanAnnotation,
  PlanDecision,
  PlanReview,
  Requester,
  ToolCallItem,
  ToolDecisionRef,
  Truncation,
} from '@shared/model';
import type { SessionOp } from '@shared/protocol';
import type { DecisionCounts } from '@shared/status';
import type {
  ElicitationAnswer,
  ElicitationHandler,
  PermissionHandler,
  PermissionRequest,
} from '../backend/types';
import { logger } from '../lib/logger';
import { CommandError, type DecisionStore } from '../sync/ports';
import {
  approveModes,
  buildOffer,
  buildResult,
  cancelResult,
  decisionKindFor,
  parsePlan,
  parseQuestions,
  validateResponse,
  type CancelReason,
} from './brokerRules';
import {
  checkElicitationContent,
  ELICITATION_TOOL_NAME,
  normalizeElicitation,
} from './normalizer/elicitation';

export type { CancelReason } from './brokerRules';

const log = logger.child({ module: 'broker' });

/** Resolved records kept in decisions.json besides all open ones. */
export const DEFAULT_RECORDS_KEEP = 200;

export interface BrokerDeps {
  entryId: EntryId;
  now(): Date;
  newDecisionId(): DecisionId;
  store: DecisionStore;
  /** Current conversation (changes on /clear). */
  conversationId(): ConversationId;
  /** Actual mode (offer.acceptEdits). */
  permissionMode(): PermissionMode | null;
  /** ProfileSummary.allowsBypass (R0-09). */
  allowsBypass(): boolean;
  /** detail.models of the current model. */
  supportsAutoMode(): boolean;
  /** From the mirror (requester, capped input). */
  findToolCall(toolUseId: string): ToolCallItem | null;
  capInput(input: Record<string, unknown>): { input: JsonValue; truncated: Truncation | null };
  /** decision.upsert / decision.resolved. */
  emit(ops: SessionOp[]): void;
  /** → normalizer + emit; no-op without a live normalizer. */
  attachDecision(toolUseId: string, ref: ToolDecisionRef): void;
  onCountsChanged(counts: DecisionCounts, addedKind: DecisionKind | null): void;
  /**
   * WP-64: true while a Remote Control bridge is connected – a request the CLI cancels then was
   * answered in the Claude app (outcome `answered_elsewhere` instead of `cancelled`). Absent = never.
   */
  answeredElsewhere?(): boolean;
  /**
   * WP-141: a decision ended (answered, withdrawn, cancelled, expired card closed) – before its
   * `decision.resolved` goes out. The engine aborts a plan review running on it. Absent = nothing.
   */
  onDecisionClosed?(decisionId: DecisionId): void;
  /** Resolved records kept (default 200). */
  recordsKeep?: number;
}

export type RespondResult =
  | { kind: 'resolved'; outcome: DecisionOutcome }
  /**
   * expired plan + approve: the decision is now CLAIMED (a second respond → DECISION_ALREADY_RESOLVED,
   * closeExpired skips it); the manager resumes, then calls resolveExpired (A.10, diagram g).
   */
  | { kind: 'resume-and-approve'; decision: PlanDecision; mode: PermissionMode }
  /**
   * Phase 3 (ADR-147) `approve_fresh_context`: the decision is RESOLVED with
   * `plan_approved{freshContext:true}` – an open request was answered deny + interrupt
   * (`wasOpen`), an expired card only closed. The manager then starts the fresh conversation.
   */
  | {
      kind: 'fresh-context';
      decision: PlanDecision;
      outcome: Extract<DecisionOutcome, { type: 'plan_approved' }>;
      wasOpen: boolean;
    };

/** One plan version of the entry (plan.list, ADR-148). */
export type PlanRecord = DecisionRecord & { planVersion: number };

export interface Broker {
  /** StartSessionRequest.canUseTool */
  readonly handler: PermissionHandler;
  /** WP-112: StartSessionRequest.onElicitation – one `elicitation` decision per request. */
  readonly elicitationHandler: ElicitationHandler;
  /**
   * WP-112: system/elicitation_complete – closes the open URL request of `serverName` with this
   * `elicitationId` as answered (the SDK gets `accept`); false = none open.
   */
  completeElicitation(serverName: string, elicitationId: string): boolean;
  /** The checks of `respond` without any change (throws CommandError like respond). */
  check(decisionId: DecisionId, response: DecisionResponse): void;
  /** Synchronous check-and-set: first click wins. Throws CommandError. */
  respond(decisionId: DecisionId, response: DecisionResponse, byClientId: ClientId | null): RespondResult;
  resolveExpired(decisionId: DecisionId, outcome: DecisionOutcome, byClientId: ClientId | null): void;
  /** Resume failed → clickable again. */
  releaseExpired(decisionId: DecisionId): void;
  /**
   * WP-93 (ADR-234): replaces the annotations of an open plan decision – record (persisted) and
   * `decision.upsert` to every window. Throws CommandError (not found, resolved, expired, no plan,
   * duplicate ids).
   */
  annotatePlan(decisionId: DecisionId, annotations: readonly PlanAnnotation[]): void;
  /**
   * WP-141 (ADR-294): the checks of `decision.reviewPlan` without a change; the open plan decision.
   * Throws CommandError: DECISION_NOT_FOUND, DECISION_ALREADY_RESOLVED, DECISION_EXPIRED,
   * DECISION_OPTION_UNAVAILABLE {path: 'review'} (not a plan), PLAN_REVIEW_BUSY (one runs).
   */
  checkPlanReview(decisionId: DecisionId): PlanDecision;
  /**
   * WP-141: the checks again, then `review` (state `running`) replaces the decision's review – record
   * (persisted) and `decision.upsert`. Returns the updated decision.
   */
  beginPlanReview(decisionId: DecisionId, review: PlanReview): PlanDecision;
  /**
   * WP-141: the end of the run `reviewId` – only while the decision is open and that run is still its
   * current, `running` review (an older run never overwrites a newer one). Record + `decision.upsert`;
   * false = nothing changed (answered, withdrawn, replaced or already ended).
   */
  finishPlanReview(decisionId: DecisionId, reviewId: string, review: PlanReview): boolean;
  /**
   * WP-141: `decision.resolvePlanFinding` – the finding's state, record + `decision.upsert`. Throws
   * CommandError like annotatePlan, DECISION_OPTION_UNAVAILABLE {path: 'review'} (no review with this
   * id), VALIDATION_FAILED {reason: 'unknown_finding'}.
   */
  resolvePlanFinding(
    decisionId: DecisionId,
    reviewId: string,
    findingId: string,
    state: 'adopted' | 'dismissed',
  ): void;
  /**
   * Cancel open decisions; 'deny-interrupt' answers the SDK with {deny, interrupt:true}, 'none' does not
   * answer at all (WP-123: its process is being killed – an answer would let it work on until then).
   */
  cancel(scope: 'all' | 'main', reason: CancelReason, answer: 'deny' | 'deny-interrupt' | 'none'): void;
  /** Server start: open records → expired cards (with snapshot) or counted-only (without). */
  restore(records: DecisionRecord[]): { hadOpen: boolean };
  /** Session start: every expired card → decision.resolved {expired}; counter → 0. */
  closeExpired(byClientId: ClientId | null): void;
  /** By createdAt. */
  open(): Decision[];
  expired(): Decision[];
  counts(): DecisionCounts;
  /** Shutdown: stop persisting and cancelling (open records stay open → expired after restart). */
  freeze(): void;
  /** Phase 3 (ADR-148): highest plan version of the entry (`detail.latestPlanVersion`); null = none. */
  latestPlanVersion(): number | null;
  /** `planFilePath` of the newest plan decision (`planFile` rule a); null = none or without file. */
  latestPlanFilePath(): string | null;
  /** Kept records with a plan version, ascending by version (plan.list). */
  planRecords(): PlanRecord[];
  /**
   * Server start, after `restore`: the newest plan text from `plans/v<N>.md` when no open record
   * carries it – `previousVersionPlan` of the next plan decision (§4.12). Never throws (logged).
   */
  loadLastPlan(): Promise<void>;
}

type Status = 'open' | 'expired' | 'claimed' | 'resolved';

interface PermissionPending {
  kind: 'permission';
  /** Uncapped original input of the canUseTool request (updatedInput is built from it). */
  input: Record<string, unknown>;
  resolve(result: PermissionResult): void;
  detach(): void;
}

/** WP-112: a live onElicitation request. */
interface ElicitationPending {
  kind: 'elicitation';
  serverName: string;
  /** The uncapped id of the request (`elicitation_complete` correlates by it); null = none sent. */
  elicitationId: string | null;
  resolve(answer: ElicitationAnswer): void;
  detach(): void;
}

type Pending = PermissionPending | ElicitationPending;

/** What an elicitation gets when it ends without an answer of the user (cancel, abort, process end). */
const ELICITATION_CANCELLED: ElicitationAnswer = { action: 'cancel', content: null };

/**
 * The checks of an elicitation answer (WP-112) and what goes to the SDK. Throws CommandError:
 * ELICITATION_UNSUPPORTED (accept of a form the card cannot fill), DECISION_OPTION_UNAVAILABLE
 * (content does not fit the fields).
 */
function elicitationReply(
  decision: ElicitationDecision,
  response: ElicitationResponse,
): { answer: ElicitationAnswer; outcome: DecisionOutcome } {
  switch (response.action) {
    case 'decline':
      return { answer: { action: 'decline', content: null }, outcome: { type: 'declined' } };
    case 'cancel':
      return { answer: { action: 'cancel', content: null }, outcome: { type: 'cancelled', reason: 'user' } };
    case 'accept': {
      if (decision.unsupported !== null) {
        throw new CommandError(makeError('ELICITATION_UNSUPPORTED', { reason: decision.unsupported }));
      }
      if (decision.mode === 'url') {
        if (response.content !== null && Object.keys(response.content).length > 0) {
          throw new CommandError(
            makeError('DECISION_OPTION_UNAVAILABLE', { path: 'content' }, 'url mode takes no content'),
          );
        }
        return { answer: { action: 'accept', content: null }, outcome: { type: 'answered' } };
      }
      const checkedContent = checkElicitationContent(decision.fields, response.content);
      if (!checkedContent.ok) throw new CommandError(checkedContent.error);
      return { answer: { action: 'accept', content: checkedContent.content }, outcome: { type: 'answered' } };
    }
  }
}

interface Slot {
  /** null only for resolved records restored without snapshot. */
  decision: Decision | null;
  record: DecisionRecord;
  status: Status;
  /** Live canUseTool request (open decisions of this process only). */
  pending: Pending | null;
}

function stringField(value: JsonValue | undefined, key: string): string | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const field = value[key];
  return typeof field === 'string' ? field : null;
}

function recordOf(decision: Decision): DecisionRecord {
  return {
    id: decision.id,
    kind: decision.kind,
    conversationId: decision.conversationId,
    toolUseId: decision.toolUseId,
    toolName: decision.toolName,
    requester: decision.requester,
    createdAt: decision.createdAt,
    resolvedAt: null,
    outcome: null,
    planVersion: decision.kind === 'plan' ? decision.version : null,
    planFilePath: decision.kind === 'plan' ? decision.planFilePath : null,
    decision,
    annotations: decision.kind === 'plan' ? decision.annotations : [],
  };
}

/** WP-141: the record with a `running` review of its snapshot as `cancelled` (else the same object). */
function withoutRunningReview(record: DecisionRecord, now: () => Date): DecisionRecord {
  const decision = record.decision;
  if (decision?.kind !== 'plan' || decision.review?.state !== 'running') return record;
  const review: PlanReview = { ...decision.review, state: 'cancelled', finishedAt: now().toISOString() };
  return { ...record, decision: { ...decision, review } };
}

function refOf(record: DecisionRecord, outcome: DecisionOutcome | null): ToolDecisionRef {
  return { decisionId: record.id, kind: record.kind, planVersion: record.planVersion, outcome };
}

/**
 * The answer sent the plan's annotations, so the record keeps them (`plan.read` shows them):
 * "Keep planning" (WP-93, the feedback) and an approval with an edited plan (WP-140 §1, ADR-290:
 * "Implement with notes" appends them to the plan). Any other answer drops them – never sent.
 */
function sentAnnotations(outcome: DecisionOutcome): boolean {
  return outcome.type === 'plan_revised' || (outcome.type === 'plan_approved' && outcome.edited);
}

export function createBroker(deps: BrokerDeps): Broker {
  const keep = deps.recordsKeep ?? DEFAULT_RECORDS_KEEP;
  /** Decisions in creation order: open, expired, claimed and the kept resolved ones. */
  const slots = new Map<DecisionId, Slot>();
  /** Resolved records in resolution order (oldest first), trimmed to `keep`. */
  const resolvedOrder: DecisionId[] = [];
  /** Restored records without snapshot: closed at once, only counted until closeExpired (A.10). */
  let countedOnly = 0;
  let planVersion = 0;
  /** Text of the newest plan version (previousVersionPlan of the next one in the same conversation). */
  let lastPlan: { conversationId: ConversationId; text: string; version: number } | null = null;
  let frozen = false;

  const persist = (): void => {
    if (frozen) return;
    try {
      deps.store.save(
        deps.entryId,
        [...slots.values()].map((slot) => slot.record),
      );
    } catch (error) {
      log.error({ err: error, entryId: deps.entryId }, 'saving decisions failed');
    }
  };

  /** The record of the newest plan version: after a restart the versions continue from it (R2-09). */
  const isNewestPlan = (id: DecisionId): boolean => {
    const version = slots.get(id)?.record.planVersion ?? null;
    return version !== null && version === planVersion;
  };

  const markResolved = (id: DecisionId): void => {
    resolvedOrder.push(id);
    while (resolvedOrder.length > keep) {
      // Oldest first, but never the newest plan record (§6 Nr. 4: plan versions stay monotonic).
      const index = resolvedOrder.findIndex((candidate) => !isNewestPlan(candidate));
      if (index < 0) break;
      const [oldest] = resolvedOrder.splice(index, 1);
      if (oldest !== undefined) slots.delete(oldest);
    }
  };

  const counts = (): DecisionCounts => {
    const result: DecisionCounts = {
      permission: 0,
      question: 0,
      plan: 0,
      elicitation: 0,
      oldestKind: null,
      oldestAt: null,
      expired: countedOnly,
    };
    for (const slot of slots.values()) {
      if (slot.status === 'open') {
        result[slot.record.kind] += 1;
        result.oldestKind ??= slot.record.kind;
        // WP-159 (ADR-313): "waiting since" of the walk-through.
        result.oldestAt ??= slot.record.createdAt;
      } else if (slot.status === 'expired' || slot.status === 'claimed') {
        result.expired += 1;
      }
    }
    return result;
  };

  const notifyCounts = (addedKind: DecisionKind | null): void => {
    deps.onCountsChanged(counts(), addedKind);
  };

  /**
   * Common end of every decision: answer the SDK, op, tool-call ref, record (not saved here).
   * An elicitation gets `answer`, else `cancel` whenever a permission `result` is given (WP-112).
   */
  const finish = (
    slot: Slot,
    outcome: DecisionOutcome,
    byClientId: ClientId | null,
    result: PermissionResult | null,
    answer: ElicitationAnswer | null = null,
  ): void => {
    slot.status = 'resolved';
    // WP-141: a plan review of this decision has no one to report to any more.
    deps.onDecisionClosed?.(slot.record.id);
    const pending = slot.pending;
    slot.pending = null;
    if (pending !== null) {
      pending.detach();
      if (pending.kind === 'permission') {
        if (result !== null) pending.resolve(result);
      } else {
        const reply = answer ?? (result === null ? null : ELICITATION_CANCELLED);
        if (reply !== null) pending.resolve(reply);
      }
    }
    const at = deps.now().toISOString();
    // The outcome first (tool_call.decision via item.upsert), then the removal: a window that sees
    // the decision disappear already knows why ("allowed in another window", WP-20c). The other
    // order could reach the client in two animation frames – it showed "no longer open" instead.
    // An elicitation has no tool call (WP-112).
    if (slot.record.kind !== 'elicitation') {
      deps.attachDecision(slot.record.toolUseId, refOf(slot.record, outcome));
    }
    deps.emit([{ op: 'decision.resolved', decisionId: slot.record.id, outcome, byClientId, at }]);
    slot.record = {
      ...slot.record,
      outcome,
      resolvedAt: at,
      decision: null,
      annotations: sentAnnotations(outcome) ? slot.record.annotations : [],
    };
    markResolved(slot.record.id);
  };

  const requesterFor = (req: PermissionRequest, toolCall: ToolCallItem | null): Requester => {
    const parentToolUseId = toolCall?.parentToolUseId ?? null;
    if (req.agentId === null && parentToolUseId === null) return { kind: 'main' };
    const agentCall = parentToolUseId === null ? null : deps.findToolCall(parentToolUseId);
    return {
      kind: 'subagent',
      agentId: req.agentId ?? parentToolUseId ?? '',
      description: stringField(agentCall?.input, 'description'),
      parentToolUseId,
    };
  };

  const buildDecision = (req: PermissionRequest): Decision => {
    const toolCall = deps.findToolCall(req.toolUseId);
    const base = {
      id: deps.newDecisionId(),
      entryId: deps.entryId,
      conversationId: deps.conversationId(),
      toolUseId: req.toolUseId,
      toolName: req.toolName,
      requester: requesterFor(req, toolCall),
      createdAt: deps.now().toISOString(),
      state: 'open' as const,
    };
    const kind = decisionKindFor(req.toolName);
    if (kind === 'question') {
      const questions = parseQuestions(req.input);
      if (questions !== null) return { ...base, kind: 'question', questions };
      log.warn({ toolUseId: req.toolUseId }, 'AskUserQuestion input unusable – permission card instead');
    }
    if (kind === 'plan') {
      const plan = parsePlan(req.input);
      if (plan !== null) {
        planVersion += 1;
        const version = planVersion;
        const previousVersionPlan =
          lastPlan !== null && lastPlan.conversationId === base.conversationId ? lastPlan.text : null;
        lastPlan = { conversationId: base.conversationId, text: plan.plan, version };
        deps.store.savePlan(deps.entryId, version, plan.plan).catch((error: unknown) => {
          log.error({ err: error, entryId: deps.entryId, version }, 'saving plan failed');
        });
        return {
          ...base,
          kind: 'plan',
          plan: plan.plan,
          planFilePath: plan.planFilePath,
          version,
          previousVersionPlan,
          approveModes: approveModes({
            supportsAutoMode: deps.supportsAutoMode(),
            allowsBypass: deps.allowsBypass(),
          }),
          annotations: [],
          review: null,
        };
      }
      log.warn({ toolUseId: req.toolUseId }, 'ExitPlanMode without plan text – permission card instead');
    }
    const capped =
      toolCall === null
        ? deps.capInput(req.input)
        : { input: toolCall.input, truncated: toolCall.inputTruncated };
    return {
      ...base,
      kind: 'permission',
      input: capped.input,
      inputTruncated: capped.truncated,
      title: req.title,
      displayName: req.displayName,
      description: req.description,
      decisionReason: req.decisionReason,
      decisionReasonType: req.decisionReasonType,
      blockedPath: req.blockedPath,
      mcpServer: req.mcpServer,
      offer: buildOffer(req, deps.permissionMode()),
    };
  };

  const handler: PermissionHandler = (req, signal) => {
    if (signal.aborted) return Promise.resolve(cancelResult('signal_aborted', 'deny'));
    const decision = buildDecision(req);
    const slot: Slot = { decision, record: recordOf(decision), status: 'open', pending: null };
    const promise = new Promise<PermissionResult>((resolve) => {
      const onAbort = (): void => {
        if (slot.status !== 'open') return;
        if (frozen) {
          // Shutdown: never cancel (stays open → expired after the restart), only release the SDK.
          slot.pending = null;
          resolve(cancelResult('signal_aborted', 'deny'));
          return;
        }
        // The CLI cancelled the request: the card disappears (decision.resolved cancelled) – with a
        // connected Remote Control it was answered in the Claude app (WP-64).
        finish(
          slot,
          deps.answeredElsewhere?.() === true
            ? { type: 'answered_elsewhere' }
            : { type: 'cancelled', reason: 'signal_aborted' },
          null,
          cancelResult('signal_aborted', 'deny'),
        );
        persist();
        notifyCounts(null);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      slot.pending = {
        kind: 'permission',
        input: req.input,
        resolve,
        detach: () => {
          signal.removeEventListener('abort', onAbort);
        },
      };
    });
    slots.set(decision.id, slot);
    persist();
    // ADR-148: a new plan version raises `latestPlanVersion` (single writer: the engine).
    deps.emit([
      { op: 'decision.upsert', decision },
      ...(decision.kind === 'plan'
        ? [{ op: 'detail.patch' as const, patch: { latestPlanVersion: decision.version } }]
        : []),
    ]);
    deps.attachDecision(decision.toolUseId, refOf(slot.record, null));
    notifyCounts(decision.kind);
    return promise;
  };

  /** WP-112 (ADR-256): one non-modal `elicitation` decision per onElicitation request. */
  const elicitationHandler: ElicitationHandler = (req, signal) => {
    if (signal.aborted) return Promise.resolve(ELICITATION_CANCELLED);
    const decision: ElicitationDecision = {
      id: deps.newDecisionId(),
      entryId: deps.entryId,
      conversationId: deps.conversationId(),
      toolUseId: req.requestId,
      toolName: ELICITATION_TOOL_NAME,
      requester: { kind: 'main' },
      createdAt: deps.now().toISOString(),
      state: 'open',
      kind: 'elicitation',
      ...normalizeElicitation(req),
    };
    if (decision.unsupported !== null) {
      log.info(
        { entryId: deps.entryId, serverName: decision.serverName, reason: decision.unsupported },
        'elicitation form not supported',
      );
    }
    const slot: Slot = { decision, record: recordOf(decision), status: 'open', pending: null };
    const promise = new Promise<ElicitationAnswer>((resolve) => {
      const onAbort = (): void => {
        if (slot.status !== 'open') return;
        if (frozen) {
          // Shutdown: stays open → expired after the restart, only release the SDK.
          slot.pending = null;
          resolve(ELICITATION_CANCELLED);
          return;
        }
        finish(
          slot,
          deps.answeredElsewhere?.() === true
            ? { type: 'answered_elsewhere' }
            : { type: 'cancelled', reason: 'signal_aborted' },
          null,
          null,
          ELICITATION_CANCELLED,
        );
        persist();
        notifyCounts(null);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      slot.pending = {
        kind: 'elicitation',
        serverName: req.serverName,
        elicitationId: req.elicitationId,
        resolve,
        detach: () => {
          signal.removeEventListener('abort', onAbort);
        },
      };
    });
    slots.set(decision.id, slot);
    persist();
    deps.emit([{ op: 'decision.upsert', decision }]);
    notifyCounts('elicitation');
    return promise;
  };

  const claimedSlot = (decisionId: DecisionId): Slot | null => {
    const slot = slots.get(decisionId);
    if (slot?.status !== 'claimed') {
      log.warn({ decisionId, status: slot?.status ?? null }, 'expired decision is not claimed');
      return null;
    }
    return slot;
  };

  /** The checks of respond (§3.4 "Prüfungen"); the slot and its decision when they pass. */
  const checked = (
    decisionId: DecisionId,
    response: DecisionResponse,
  ): { slot: Slot; decision: Decision } => {
    const slot = slots.get(decisionId);
    if (slot !== undefined && (slot.status === 'resolved' || slot.status === 'claimed')) {
      throw new CommandError(makeError('DECISION_ALREADY_RESOLVED', { decisionId }));
    }
    const decision = slot?.decision ?? null;
    const error = validateResponse(decision === null ? undefined : { decision, resolved: false }, response);
    if (error !== null) throw new CommandError(error);
    if (slot === undefined || decision === null) throw new CommandError(makeError('DECISION_NOT_FOUND'));
    if (slot.status === 'open' && slot.pending === null) {
      throw new CommandError(makeError('DECISION_ALREADY_RESOLVED', { decisionId }));
    }
    if (decision.kind === 'elicitation' && response.kind === 'elicitation') {
      elicitationReply(decision, response.response);
    }
    return { slot, decision };
  };

  /**
   * The open plan decision for a change of the window (annotations, review): DECISION_NOT_FOUND,
   * DECISION_ALREADY_RESOLVED, DECISION_EXPIRED, DECISION_OPTION_UNAVAILABLE {path} (not a plan).
   */
  const openPlan = (
    decisionId: DecisionId,
    path: 'annotations' | 'review',
  ): { slot: Slot; decision: PlanDecision } => {
    const slot = slots.get(decisionId);
    if (slot === undefined) throw new CommandError(makeError('DECISION_NOT_FOUND', { decisionId }));
    if (slot.status === 'resolved' || slot.status === 'claimed') {
      throw new CommandError(makeError('DECISION_ALREADY_RESOLVED', { decisionId }));
    }
    if (slot.status === 'expired') throw new CommandError(makeError('DECISION_EXPIRED', { decisionId }));
    const decision = slot.decision;
    if (decision?.kind !== 'plan') {
      throw new CommandError(makeError('DECISION_OPTION_UNAVAILABLE', { path }, 'not a plan decision'));
    }
    return { slot, decision };
  };

  /** The changed open plan decision: snapshot and record (persisted), `decision.upsert` to every window. */
  const updatePlan = (slot: Slot, next: PlanDecision): void => {
    slot.decision = next;
    slot.record = { ...slot.record, decision: next, annotations: next.annotations };
    persist();
    deps.emit([{ op: 'decision.upsert', decision: next }]);
  };

  /** The newest plan record (highest version). */
  const newestPlanRecord = (): PlanRecord | null => {
    let newest: PlanRecord | null = null;
    for (const slot of slots.values()) {
      const version = slot.record.planVersion;
      if (version !== null && (newest === null || version > newest.planVersion)) {
        newest = { ...slot.record, planVersion: version };
      }
    }
    return newest;
  };

  return {
    handler,
    elicitationHandler,

    completeElicitation(serverName, elicitationId) {
      for (const slot of slots.values()) {
        const pending = slot.pending;
        if (
          slot.status === 'open' &&
          pending?.kind === 'elicitation' &&
          pending.serverName === serverName &&
          pending.elicitationId === elicitationId
        ) {
          finish(slot, { type: 'answered' }, null, null, { action: 'accept', content: null });
          persist();
          notifyCounts(null);
          return true;
        }
      }
      return false;
    },

    check(decisionId, response) {
      checked(decisionId, response);
    },

    annotatePlan(decisionId, annotations) {
      const { slot, decision } = openPlan(decisionId, 'annotations');
      const ids = new Set(annotations.map((annotation) => annotation.id));
      if (ids.size !== annotations.length) {
        throw new CommandError(makeError('VALIDATION_FAILED', { reason: 'duplicate_annotation_id' }));
      }
      updatePlan(slot, { ...decision, annotations: [...annotations] });
    },

    checkPlanReview(decisionId) {
      const { decision } = openPlan(decisionId, 'review');
      if (decision.review?.state === 'running') {
        throw new CommandError(makeError('PLAN_REVIEW_BUSY', { decisionId }));
      }
      return decision;
    },

    beginPlanReview(decisionId, review) {
      const { slot, decision } = openPlan(decisionId, 'review');
      if (decision.review?.state === 'running') {
        throw new CommandError(makeError('PLAN_REVIEW_BUSY', { decisionId }));
      }
      const next: PlanDecision = { ...decision, review };
      updatePlan(slot, next);
      return next;
    },

    finishPlanReview(decisionId, reviewId, review) {
      const slot = slots.get(decisionId);
      const decision = slot?.decision ?? null;
      if (slot?.status !== 'open' || decision?.kind !== 'plan') return false;
      if (decision.review?.id !== reviewId || decision.review.state !== 'running') return false;
      updatePlan(slot, { ...decision, review });
      return true;
    },

    resolvePlanFinding(decisionId, reviewId, findingId, state) {
      const { slot, decision } = openPlan(decisionId, 'review');
      const review = decision.review;
      if (review?.id !== reviewId) {
        throw new CommandError(
          makeError('DECISION_OPTION_UNAVAILABLE', { path: 'review' }, 'not the current review'),
        );
      }
      const finding = review.findings.find((candidate) => candidate.id === findingId);
      if (finding === undefined) {
        throw new CommandError(makeError('VALIDATION_FAILED', { reason: 'unknown_finding' }));
      }
      if (finding.state === state) return;
      const findings = review.findings.map((candidate) =>
        candidate.id === findingId ? { ...candidate, state } : candidate,
      );
      updatePlan(slot, { ...decision, review: { ...review, findings } });
    },

    respond(decisionId, response, byClientId) {
      const { slot, decision } = checked(decisionId, response);

      if (
        decision.kind === 'plan' &&
        response.kind === 'plan' &&
        response.response.behavior === 'approve_fresh_context'
      ) {
        // ADR-147: an open request gets deny + interrupt, an expired card is only closed.
        const wasOpen = slot.status === 'open';
        const input = slot.pending?.kind === 'permission' ? slot.pending.input : {};
        const built = buildResult(decision, input, response);
        if (built.outcome.type !== 'plan_approved') throw new Error('fresh context without plan_approved');
        finish(slot, built.outcome, byClientId, wasOpen ? built.result : null);
        persist();
        notifyCounts(null);
        return { kind: 'fresh-context', decision, outcome: built.outcome, wasOpen };
      }

      if (slot.status === 'expired') {
        // validateResponse lets only plan approve through for an expired card (diagram g).
        if (
          decision.kind !== 'plan' ||
          response.kind !== 'plan' ||
          response.response.behavior !== 'approve'
        ) {
          throw new CommandError(makeError('DECISION_EXPIRED', { decisionId }));
        }
        slot.status = 'claimed';
        return { kind: 'resume-and-approve', decision, mode: response.response.mode };
      }

      const pending = slot.pending;
      if (pending === null) throw new CommandError(makeError('DECISION_ALREADY_RESOLVED', { decisionId }));
      if (decision.kind === 'elicitation' && response.kind === 'elicitation') {
        const reply = elicitationReply(decision, response.response);
        finish(slot, reply.outcome, byClientId, null, reply.answer);
        persist();
        notifyCounts(null);
        return { kind: 'resolved', outcome: reply.outcome };
      }
      if (pending.kind !== 'permission') throw new Error('elicitation request without elicitation decision');
      const built = buildResult(decision, pending.input, response);
      finish(slot, built.outcome, byClientId, built.result);
      persist();
      notifyCounts(null);
      return { kind: 'resolved', outcome: built.outcome };
    },

    resolveExpired(decisionId, outcome, byClientId) {
      const slot = claimedSlot(decisionId);
      if (slot === null) return;
      finish(slot, outcome, byClientId, null);
      persist();
      notifyCounts(null);
    },

    releaseExpired(decisionId) {
      const slot = claimedSlot(decisionId);
      if (slot !== null) slot.status = 'expired';
    },

    cancel(scope, reason, answer) {
      if (frozen) return;
      const targets = [...slots.values()].filter(
        (slot) => slot.status === 'open' && (scope === 'all' || slot.record.requester.kind === 'main'),
      );
      if (targets.length === 0) return;
      for (const slot of targets)
        finish(
          slot,
          { type: 'cancelled', reason },
          null,
          answer === 'none' ? null : cancelResult(reason, answer),
        );
      persist();
      notifyCounts(null);
    },

    restore(records) {
      let hadOpen = false;
      let changed = false;
      const sorted = [...records].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
      for (const stored of sorted) {
        // WP-141: a review cannot survive the server run – one still `running` ended with it.
        const record = withoutRunningReview(stored, () => deps.now());
        if (record !== stored) changed = true;
        const snapshotVersion = record.decision?.kind === 'plan' ? record.decision.version : 0;
        planVersion = Math.max(planVersion, record.planVersion ?? 0, snapshotVersion);
        if (record.outcome !== null) {
          slots.set(record.id, {
            decision: null,
            record: { ...record, decision: null },
            status: 'resolved',
            pending: null,
          });
          markResolved(record.id);
          continue;
        }
        hadOpen = true;
        if (record.decision !== null) {
          const decision: Decision = { ...record.decision, state: 'expired' };
          slots.set(record.id, {
            decision,
            record: { ...record, decision },
            status: 'expired',
            pending: null,
          });
          if (decision.kind === 'plan' && decision.version >= (lastPlan?.version ?? 0))
            lastPlan = {
              conversationId: decision.conversationId,
              text: decision.plan,
              version: decision.version,
            };
          continue;
        }
        // Without snapshot: no card, closed as expired right away and only counted (R0-07).
        countedOnly += 1;
        const closed: DecisionRecord = {
          ...record,
          outcome: { type: 'expired' },
          resolvedAt: deps.now().toISOString(),
        };
        slots.set(record.id, { decision: null, record: closed, status: 'resolved', pending: null });
        markResolved(record.id);
      }
      if (countedOnly > 0 || changed) persist();
      return { hadOpen };
    },

    closeExpired(byClientId) {
      const targets = [...slots.values()].filter((slot) => slot.status === 'expired');
      const hadCounted = countedOnly > 0;
      countedOnly = 0;
      for (const slot of targets) finish(slot, { type: 'expired' }, byClientId, null);
      if (targets.length === 0 && !hadCounted) return;
      persist();
      notifyCounts(null);
    },

    open: () => decisionsWith(slots, ['open']),
    expired: () => decisionsWith(slots, ['expired', 'claimed']),
    counts,

    freeze() {
      frozen = true;
    },

    latestPlanVersion: () => (planVersion > 0 ? planVersion : null),

    latestPlanFilePath: () => newestPlanRecord()?.planFilePath ?? null,

    planRecords: () =>
      [...slots.values()]
        .flatMap((slot): PlanRecord[] =>
          slot.record.planVersion === null ? [] : [{ ...slot.record, planVersion: slot.record.planVersion }],
        )
        .sort((a, b) => a.planVersion - b.planVersion),

    async loadLastPlan() {
      const newest = newestPlanRecord();
      if (newest === null || (lastPlan !== null && lastPlan.version >= newest.planVersion)) return;
      try {
        const text = await deps.store.readPlan(deps.entryId, newest.planVersion);
        // A plan decision of this run may have come meanwhile (it is newer then).
        if (text === null || (lastPlan !== null && lastPlan.version >= newest.planVersion)) return;
        lastPlan = { conversationId: newest.conversationId, text, version: newest.planVersion };
      } catch (error) {
        log.warn(
          { err: error, entryId: deps.entryId, version: newest.planVersion },
          'reading the last plan failed',
        );
      }
    },
  };
}

function decisionsWith(slots: ReadonlyMap<DecisionId, Slot>, statuses: readonly Status[]): Decision[] {
  const out: Decision[] = [];
  for (const slot of slots.values()) {
    if (slot.decision !== null && statuses.includes(slot.status)) out.push(slot.decision);
  }
  return out.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}
