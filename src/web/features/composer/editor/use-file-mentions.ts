import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import type { EntryId } from '@shared/common';
import { errorPayloadOf } from '@web/state/connection';
import { handleCommandKey } from '@web/ui/command-list';
import { applyMention, indexPaths, matchPaths, mentionAt, type ProjectFilesState } from '../lib/mentions';
import { loadProjectFiles } from '../lib/project-files';
import { getDraftInput } from '../state/drafts';
import type { FieldRef } from './types';

/** The @ file picker (ADR-151): the project files (asked once per opening), the matches, the keys. */
export function useFileMentions({
  sessionKey,
  entryId,
  text,
  caret,
  enabled,
  inputRef,
  changeText,
}: {
  sessionKey: string;
  entryId: EntryId | null;
  text: string;
  caret: number;
  /** Not in a slash command, an answer or a side question. */
  enabled: boolean;
  inputRef: FieldRef;
  changeText: (next: string, nextCaret?: number) => void;
}) {
  /** @ picker: the `@` index of the current opening, its file list, dismissal, query and active row. */
  const [mentionOpening, setMentionOpening] = useState<number | null>(null);
  const [projectFiles, setProjectFiles] = useState<ProjectFilesState | null>(null);
  const [mentionDismissed, setMentionDismissed] = useState(false);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);

  // Only primitives leave this block (the React compiler keeps the memo below).
  const mentionFound = enabled && entryId !== null ? mentionAt(text, caret) : null;
  const mentionStart = mentionFound === null ? null : mentionFound.start;
  const mentionText = mentionFound === null ? null : mentionFound.query;
  if (mentionStart !== mentionOpening) {
    // A new `@` word: the list is asked once for this opening (the server caches 30 s).
    setMentionOpening(mentionStart);
    setMentionDismissed(false);
    setMentionIndex(0);
    setProjectFiles(mentionStart === null ? null : { status: 'loading' });
  }
  if (mentionText !== mentionQuery) {
    // V4-03: every change of the typed text makes the best match active again (like the slash
    // menu) – Tab/Enter after ↓ and more typing never take a row that was only active before.
    setMentionQuery(mentionText);
    setMentionIndex(0);
  }
  useEffect(() => {
    if (mentionOpening === null || entryId === null) return;
    let cancelled = false;
    loadProjectFiles(sessionKey, entryId).then(
      (result) => {
        if (!cancelled) {
          setProjectFiles({ status: 'ready', index: indexPaths(result.files), truncated: result.truncated });
        }
      },
      (caught: unknown) => {
        if (!cancelled) setProjectFiles({ status: 'error', error: errorPayloadOf(caught) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [mentionOpening, sessionKey, entryId]);
  const mentionResult = useMemo(
    () =>
      projectFiles?.status === 'ready' && mentionText !== null
        ? matchPaths(projectFiles.index, mentionText)
        : { matches: [], total: 0 },
    [projectFiles, mentionText],
  );
  const mentionOpen = mentionStart !== null && projectFiles !== null && !mentionDismissed;
  const mentionMatches = mentionResult.matches;
  const mentionActive = Math.min(mentionIndex, mentionMatches.length - 1);
  const activeMention = mentionOpen ? (mentionMatches[mentionActive] ?? null) : null;

  /** Tab/Enter/click in the @ list: `@<path> ` replaces the typed word. */
  const pickMention = (path: string) => {
    const current = getDraftInput(sessionKey);
    const mention = mentionAt(current, caret);
    if (mention === null) return;
    const next = applyMention(current, mention, path);
    changeText(next.text, next.caret);
    inputRef.current?.focus();
  };

  /** True = the open list took the key. */
  const onMentionKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!mentionOpen) return false;
    if (event.key === 'Escape') {
      event.preventDefault();
      setMentionDismissed(true);
      return true;
    }
    const modified = event.shiftKey || event.ctrlKey || event.altKey || event.metaKey;
    if ((event.key === 'Tab' || event.key === 'Enter') && !modified && activeMention !== null) {
      event.preventDefault();
      pickMention(activeMention);
      return true;
    }
    if (event.key === 'Enter' || mentionMatches.length === 0) return false;
    return handleCommandKey(event, {
      count: mentionMatches.length,
      activeIndex: mentionActive,
      onActiveIndexChange: setMentionIndex,
      onSelectActive: () => undefined,
    });
  };

  return {
    projectFiles,
    mentionOpen,
    mentionMatches,
    mentionTotal: mentionResult.total,
    mentionActive,
    setMentionIndex,
    setMentionDismissed,
    pickMention,
    onMentionKeyDown,
  };
}
