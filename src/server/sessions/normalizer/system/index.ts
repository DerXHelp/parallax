/**
 * `system/*` messages of the live adapter (split from live.ts in WP-167): one table subtype → handler,
 * then the Remote Control bridge, then the known subtypes that are only counted; the rest is unknown.
 */
import { normalizeBridgeMessage, type BridgeResult } from '../bridge';
import { bump } from '../builders';
import type { Out } from '../liveState';
import type { SdkMessageBase } from '../sdk-schemas';
import type { LiveParts, SystemHandler } from './handler';
import { NOTICE_HANDLERS } from './notices';
import { SESSION_HANDLERS } from './session';
import { TASK_HANDLERS } from './tasks';

export { SystemState, type LiveParts } from './handler';

const HANDLERS: ReadonlyMap<string, SystemHandler> = new Map(
  Object.entries({ ...SESSION_HANDLERS, ...NOTICE_HANDLERS, ...TASK_HANDLERS }),
);

/** Known subtypes without an item or signal (WP-02 §5.6): only counted in ignoredCounts. */
const IGNORED_SYSTEM_SUBTYPES: ReadonlySet<string> = new Set([
  'files_persisted',
  'plugin_install',
  'mirror_error',
  'worker_shutting_down',
  'control_request_progress',
  // WP-95 (CLI 2.1.323, all `@internal`): hints for other hosts (Desktop tooling, the iOS simulator,
  // the feedback card), cloud-worker bookkeeping, a published PR (its URL is in the tool output
  // already) and per-turn effort (a change to true comes only with init, which Parallax reads).
  'dev_intent',
  'instruction_size_warning',
  'feedback_draft_queued',
  'code_change_published',
  'session_metadata',
  'cloud_session_delta',
  'inherited_asks_settled',
  'turn_handoff_available',
  'upgrade_relay_marker',
  'per_turn_effort_changed',
]);

/** WP-64: Remote Control bridge messages (bridge.ts: one table, WP-65 adds summaries). */
function onBridge(live: LiveParts, subtype: string, result: BridgeResult, out: Out): void {
  if (result.unknownKey !== null) live.state.countUnknown(result.unknownKey);
  switch (result.outcome.kind) {
    case 'signal':
      out.signals.push(result.outcome.signal);
      return;
    case 'turnSummary':
      if (live.turns.isLatestTurn(result.outcome.summarizesUuid)) out.signals.push(result.outcome.signal);
      else bump(live.state.ignored, `system/${subtype}:stale`);
      return;
    case 'ignored':
      bump(live.state.ignored, `system/${subtype}`);
      return;
    case 'invalid':
      live.state.countUnknown(`invalid:system/${subtype}`);
  }
}

export function onSystem(
  raw: unknown,
  msg: SdkMessageBase,
  receivedAt: Date,
  live: LiveParts,
  out: Out,
): void {
  const subtype = msg.subtype ?? '';
  const known = HANDLERS.get(subtype);
  if (known !== undefined) {
    known({ raw, subtype, uuid: msg.uuid, at: receivedAt.toISOString(), out }, live);
    return;
  }
  const bridge = normalizeBridgeMessage(subtype, raw);
  if (bridge !== null) {
    onBridge(live, subtype, bridge, out);
    return;
  }
  if (IGNORED_SYSTEM_SUBTYPES.has(subtype)) {
    bump(live.state.ignored, `system/${subtype}`);
    return;
  }
  live.state.unknownMessage(raw, msg, receivedAt, out);
}
