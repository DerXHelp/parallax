import { useCallback } from 'react';
import type { ToolCallItem, TranscriptItem } from '@shared/model';
import type { SessionViewState } from '@shared/sync';
import { useSessionSelector } from '@web/state/hooks';

/**
 * Lookups over the loaded items of a session view, built once per `view.items` array (cheap for every
 * selector call): items by id, tool calls by `toolUseId` and – fix/ablehnung-im-agenten – the ids of
 * the denials (`system/permission_denied`) per parent tool call (the Agent card's "blocked" marker).
 */
export interface ItemIndex {
  byId: ReadonlyMap<string, TranscriptItem>;
  byToolUseId: ReadonlyMap<string, ToolCallItem>;
  deniedByParent: ReadonlyMap<string, readonly string[]>;
}

const indexCache = new WeakMap<readonly TranscriptItem[], ItemIndex>();

export function itemIndex(items: readonly TranscriptItem[]): ItemIndex {
  const cached = indexCache.get(items);
  if (cached !== undefined) return cached;
  const byId = new Map<string, TranscriptItem>();
  const byToolUseId = new Map<string, ToolCallItem>();
  const deniedByParent = new Map<string, string[]>();
  for (const item of items) {
    byId.set(item.id, item);
    if (item.kind === 'tool_call') byToolUseId.set(item.toolUseId, item);
    else if (item.kind === 'system' && item.event === 'permission_denied' && item.parentToolUseId !== null) {
      const list = deniedByParent.get(item.parentToolUseId);
      if (list === undefined) deniedByParent.set(item.parentToolUseId, [item.id]);
      else list.push(item.id);
    }
  }
  const index = { byId, byToolUseId, deniedByParent };
  indexCache.set(items, index);
  return index;
}

const EMPTY_IDS: readonly string[] = Object.freeze([]);

/** The loaded tool call with this `toolUseId` (null: none, not loaded, empty id). Subscribes. */
export function useToolCall(sessionKey: string | null, toolUseId: string): ToolCallItem | null {
  const select = useCallback(
    (view: SessionViewState) =>
      toolUseId === '' ? null : (itemIndex(view.items).byToolUseId.get(toolUseId) ?? null),
    [toolUseId],
  );
  return useSessionSelector(sessionKey, select, null);
}

/** Ids of the denials inside the tool call `toolUseId` (an Agent's blocked calls), in `order`. Subscribes. */
export function useDeniedChildIds(sessionKey: string | null, toolUseId: string): readonly string[] {
  const select = useCallback(
    (view: SessionViewState) => itemIndex(view.items).deniedByParent.get(toolUseId) ?? EMPTY_IDS,
    [toolUseId],
  );
  return useSessionSelector(sessionKey, select, EMPTY_IDS);
}
