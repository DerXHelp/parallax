/** `system/*` messages that become an item of the transcript (split from live.ts in WP-167). */
import { LIMITS } from '@shared/common';
import { makeError } from '@shared/errors';
import { bump, errorItem } from '../builders';
import { capText, shareBudget } from '../limits';
import type { Out } from '../liveState';
import {
  apiRetryMessageSchema,
  compactBoundaryMessageSchema,
  fileAttachmentsMissingMessageSchema,
  hookMessageSchema,
  informationalMessageSchema,
  localCommandOutputMessageSchema,
  memoryRecallMessageSchema,
  modelConsentFallbackMessageSchema,
  modelFallbackMessageSchema,
  modelRefusalFallbackMessageSchema,
  modelRefusalNoFallbackMessageSchema,
  notificationMessageSchema,
  peerMessageHoldMessageSchema,
  permissionDeniedMessageSchema,
  sessionWritesLostMessageSchema,
  type SdkPeerMessageHold,
} from '../sdk-schemas';
import { handler, type LiveParts, type SystemHandler } from './handler';

/** WP-95: longest sender address / name kept from a peer_message_hold. */
const PEER_TEXT_CHARS = 200;

const compactBoundary: SystemHandler = handler(
  compactBoundaryMessageSchema,
  (data, { uuid, at, out }, live) => {
    const meta = data.compact_metadata;
    live.state.put(
      {
        ...live.state.uuidBase(uuid, at),
        kind: 'system',
        event: 'compact_boundary',
        trigger: meta?.trigger === 'manual' ? 'manual' : 'auto',
        preTokens: meta?.pre_tokens ?? null,
        postTokens: meta?.post_tokens ?? null,
      },
      out,
    );
  },
);

const apiRetry: SystemHandler = handler(apiRetryMessageSchema, (data, { uuid, at, out }, live) => {
  live.retry.update(data, uuid, at, out);
});

const hook: SystemHandler = handler(hookMessageSchema, (data, { uuid, at, out }, live) => {
  const known = live.system.hooks.get(data.hook_id);
  if (live.state.staleUpdate(known)) return;
  const existing = known === undefined ? undefined : live.state.items.get(known);
  const prev = existing?.kind === 'system' && existing.event === 'hook' ? existing : null;
  const base =
    prev === null
      ? live.state.uuidBase(uuid, at)
      : { id: prev.id, order: prev.order, at: prev.at, parentToolUseId: null };
  live.system.hooks.set(data.hook_id, base.id);
  const text =
    data.output !== undefined && data.output !== ''
      ? data.output
      : [data.stdout, data.stderr].filter((s): s is string => s !== undefined && s !== '').join('\n');
  live.state.put(
    {
      ...base,
      kind: 'system',
      event: 'hook',
      hookName: data.hook_name ?? prev?.hookName ?? '',
      hookEvent: data.hook_event ?? prev?.hookEvent ?? '',
      outcome: data.outcome ?? prev?.outcome ?? null,
      output: text === '' && prev !== null ? prev.output : capText(text, live.state.ctx),
      exitCode: data.exit_code ?? prev?.exitCode ?? null,
    },
    out,
  );
});

const informational: SystemHandler = handler(informationalMessageSchema, (data, { uuid, at, out }, live) => {
  live.state.put(
    {
      ...live.state.uuidBase(uuid, at),
      kind: 'system',
      event: 'informational',
      level: data.level ?? 'info',
      text: capText(data.content ?? '', live.state.ctx),
      tag: data.tag ?? null,
      preventContinuation: data.prevent_continuation ?? false,
    },
    out,
  );
});

const notification: SystemHandler = handler(notificationMessageSchema, (data, { uuid, at, out }, live) => {
  live.state.put(
    {
      ...live.state.uuidBase(uuid, at),
      kind: 'system',
      event: 'notification',
      key: data.key ?? '',
      text: (data.text ?? '').slice(0, LIMITS.itemTextChars),
      priority: data.priority ?? 'low',
    },
    out,
  );
});

const permissionDenied: SystemHandler = handler(
  permissionDeniedMessageSchema,
  (data, { uuid, at, out }, live) => {
    const toolUseId = data.tool_use_id ?? '';
    if (toolUseId !== '') live.tools.deniedByCli.add(toolUseId);
    // The denial belongs where the denied call is: inside its subagent (the tool_use always comes before the
    // permission check, so the call is known). A background agent's denial can arrive after the turn's
    // `result` – at top level it would hang below the turn footer without context.
    const call = live.state.toolCall(toolUseId);
    const reason = (data.decision_reason ?? '').trim();
    live.state.put(
      {
        ...live.state.uuidBase(
          uuid,
          at,
          call?.parentToolUseId ?? live.state.retiredCalls.get(toolUseId) ?? null,
        ),
        kind: 'system',
        event: 'permission_denied',
        toolName: data.tool_name ?? '',
        toolUseId,
        message: (data.message ?? '').slice(0, LIMITS.itemTextChars),
        reasonType: data.decision_reason_type ?? null,
        reason: reason === '' ? null : reason.slice(0, LIMITS.itemTextChars),
      },
      out,
    );
    if (call?.result?.isError === true && call.status === 'error')
      live.state.put({ ...call, status: 'denied' }, out);
  },
);

const memoryRecall: SystemHandler = handler(memoryRecallMessageSchema, (data, { uuid, at, out }, live) => {
  const memories = (data.memories ?? []).map((e) => ({
    path: e.path ?? '',
    scope: e.scope ?? '',
    content: e.content === undefined ? null : capText(e.content, live.state.ctx),
  }));
  live.state.put(
    {
      ...live.state.uuidBase(uuid, at),
      kind: 'system',
      event: 'memory_recall',
      mode: data.mode ?? 'select',
      memories: shareBudget(memories, LIMITS.itemTotalChars - 8 * 1024, live.state.ctx),
    },
    out,
  );
});

const localCommandOutput: SystemHandler = handler(
  localCommandOutputMessageSchema,
  (data, { uuid, at, out }, live) => {
    live.state.put(
      {
        ...live.state.uuidBase(uuid, at),
        kind: 'system',
        event: 'local_command_output',
        text: capText(data.content ?? '', live.state.ctx),
      },
      out,
    );
  },
);

const modelRefusalFallback: SystemHandler = handler(
  modelRefusalFallbackMessageSchema,
  (data, { uuid, at, out }, live) => {
    live.state.retract(data.retracted_message_uuids ?? [], out);
    live.state.put(
      {
        ...live.state.uuidBase(uuid, at),
        kind: 'system',
        event: 'model_fallback',
        originalModel: data.original_model ?? '',
        fallbackModel: data.fallback_model ?? '',
        text: (data.content ?? '').slice(0, LIMITS.itemTextChars),
      },
      out,
    );
  },
);

const modelRefusalNoFallback: SystemHandler = handler(
  modelRefusalNoFallbackMessageSchema,
  (data, { uuid, at, out }, live) => {
    live.state.put(
      errorItem(
        live.state.uuidBase(uuid, at),
        makeError('MODEL_REFUSAL', { model: (data.original_model ?? '').slice(0, 200) }),
      ),
      out,
    );
  },
);

const sessionWritesLost: SystemHandler = handler(
  sessionWritesLostMessageSchema,
  (data, { uuid, at, out }, live) => {
    // ErrorPayload params are scalars: the list of lost writes becomes one comma-joined string.
    const lost = (data.lost ?? []).filter((v): v is string => typeof v === 'string').join(',');
    const error = makeError('SESSION_WRITES_LOST', {
      lost: lost.slice(0, 200),
      errorCode: (data.error_code ?? '').slice(0, 100),
    });
    live.state.put(errorItem(live.state.uuidBase(uuid, at), error), out);
  },
);

/** WP-95: system/model_fallback and model_consent_fallback → the `model_fallback` notice. */
function putModelFallback(
  live: LiveParts,
  uuid: string | undefined,
  at: string,
  data: {
    original_model?: string | undefined;
    fallback_model?: string | undefined;
    content?: string | undefined;
  },
  out: Out,
): void {
  live.state.put(
    {
      ...live.state.uuidBase(uuid, at),
      kind: 'system',
      event: 'model_fallback',
      originalModel: data.original_model ?? '',
      fallbackModel: data.fallback_model ?? '',
      text: (data.content ?? '').slice(0, LIMITS.itemTextChars),
    },
    out,
  );
}

const modelFallback: SystemHandler = handler(modelFallbackMessageSchema, (data, { uuid, at, out }, live) => {
  putModelFallback(live, uuid, at, data, out);
});

const modelConsentFallback: SystemHandler = handler(
  modelConsentFallbackMessageSchema,
  (data, { uuid, at, out }, live) => {
    putModelFallback(live, uuid, at, data, out);
  },
);

const fileAttachmentsMissing: SystemHandler = handler(
  fileAttachmentsMissingMessageSchema,
  (data, { uuid, at, out }, live) => {
    // The CLI lists each missing file once (keyed by file_uuid).
    const missingCount = (data.missing ?? []).length;
    if (missingCount === 0) {
      bump(live.state.ignored, 'system/file_attachments_missing:empty');
      return;
    }
    const sent = data.sent_count;
    const sentCount =
      sent === undefined || !Number.isFinite(sent) ? missingCount : Math.max(missingCount, Math.trunc(sent));
    live.state.put(
      {
        ...live.state.uuidBase(uuid, at),
        kind: 'system',
        event: 'attachments_missing',
        sentCount,
        missingCount,
      },
      out,
    );
  },
);

/** WP-95: one item per held peer message; 'released'/'dropped' update it (fields not repeated stay). */
function onPeerHold(
  live: LiveParts,
  data: SdkPeerMessageHold,
  uuid: string | undefined,
  at: string,
  out: Out,
): void {
  const key = data.message_uuid ?? '';
  const knownId = key === '' ? undefined : live.system.peerHolds.get(key);
  if (live.state.staleUpdate(knownId)) return;
  const known = knownId === undefined ? undefined : live.state.items.get(knownId);
  const prev = known?.kind === 'system' && known.event === 'peer_message_hold' ? known : null;
  const base = prev === null ? live.state.uuidBase(uuid, at) : live.state.base(prev.id, at, null);
  if (key !== '') live.system.peerHolds.set(key, base.id);
  live.state.put(
    {
      ...base,
      kind: 'system',
      event: 'peer_message_hold',
      state: data.state.slice(0, 50),
      from: (data.from ?? prev?.from ?? '').slice(0, PEER_TEXT_CHARS),
      fromName: data.from_name?.slice(0, PEER_TEXT_CHARS) ?? prev?.fromName ?? null,
      cause: data.cause?.slice(0, 50) ?? prev?.cause ?? null,
      outcome: data.outcome?.slice(0, 50) ?? null,
    },
    out,
  );
}

const peerMessageHold: SystemHandler = handler(
  peerMessageHoldMessageSchema,
  (data, { uuid, at, out }, live) => {
    onPeerHold(live, data, uuid, at, out);
  },
);

export const NOTICE_HANDLERS: Readonly<Record<string, SystemHandler>> = {
  compact_boundary: compactBoundary,
  api_retry: apiRetry,
  hook_started: hook,
  hook_progress: hook,
  hook_response: hook,
  informational,
  notification,
  permission_denied: permissionDenied,
  memory_recall: memoryRecall,
  local_command_output: localCommandOutput,
  model_refusal_fallback: modelRefusalFallback,
  model_refusal_no_fallback: modelRefusalNoFallback,
  session_writes_lost: sessionWritesLost,
  model_fallback: modelFallback,
  model_consent_fallback: modelConsentFallback,
  file_attachments_missing: fileAttachmentsMissing,
  peer_message_hold: peerMessageHold,
};
