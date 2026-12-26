import type { Dispatch, SetStateAction } from 'react';
import { LIMITS, parseSessionKey, type DecisionId } from '@shared/common';
import type { LaterPromptView } from '@shared/model';
import { isRemoteAllowedCommand } from '@shared/protocol';
import { useT } from '@web/i18n';
import { isHandoffPending } from '@web/shell/navigation/handoff';
import { errorPayloadOf } from '@web/state/connection';
import { sendCommand, useSessionSelector } from '@web/state/hooks';
import { useHostLevel, useSessionFeature } from '@web/state/hosts';
import { showErrorNotice, showTextNotice } from '@web/state/notices';
import { activePastes, expandPrompt, lineCount, type DraftPaste } from '../lib/pastes';
import { mergeTakenPrompt, takeRefusal, type LaterWhen } from '../lib/send-later';
import { addAttachmentRefs, getAttachments, removeAttachment } from '../state/attachments';
import { clearDraft, getDraftInput, getPastes } from '../state/drafts';
import type { FieldRef, LaterState } from './types';
import { attachmentsHold } from './use-composer-attachments';

/** WP-161 (ADR-319): "Send later" and "Edit" of a message scheduled for later. */
export function useSendLater({
  sessionKey,
  online,
  inputRef,
  later,
  setLater,
  closeGuard,
  setSideMode,
  setLockedId,
  changeText,
}: {
  sessionKey: string;
  online: boolean;
  inputRef: FieldRef;
  later: LaterState | null;
  setLater: Dispatch<SetStateAction<LaterState | null>>;
  closeGuard: () => void;
  setSideMode: (on: boolean) => void;
  setLockedId: (id: DecisionId | null) => void;
  changeText: (next: string, nextCaret?: number, nextPastes?: readonly DraftPaste[]) => void;
}) {
  const t = useT();
  const parsedKey = parseSessionKey(sessionKey);
  const entryId = parsedKey?.entryId ?? null;
  const schedulesV2 = useSessionFeature(sessionKey, 'schedulesV2');
  const hostLevel = useHostLevel(parsedKey?.hostId);
  /** The computer keeps messages for later – another computer only at the level `manage`. */
  const canScheduleLater =
    schedulesV2 &&
    parsedKey !== null &&
    (hostLevel === 'local' || isRemoteAllowedCommand('session.schedulePrompt', hostLevel));
  const laterCount = useSessionSelector<number>(sessionKey, (v) => v.detail.laterPrompts.length, 0);

  /** Opens "Send later" (send menu; the rate-limit banner with `afterReset`) – a message, no side question. */
  const openLater = (preset: 'afterReset' | null) => {
    setSideMode(false);
    closeGuard();
    setLater({ preset, busy: false, error: null });
  };

  const closeLater = () => {
    setLater(null);
  };

  /**
   * `session.schedulePrompt` with the field's content – paste tokens replaced, their texts in `pastes`
   * (like `sendMessage`), the finished attachments. Success empties the field like sending (text, chips,
   * attachments; the computer clears the draft) – unless it was changed meanwhile. The send guard of the
   * questions in text does not ask: nothing goes to Claude now. A refusal stays in the popover.
   */
  const scheduleLater = (when: LaterWhen) => {
    if (entryId === null || later === null || later.busy) return;
    const message = getDraftInput(sessionKey).trim();
    const expanded = expandPrompt(message, getPastes(sessionKey));
    const ready = getAttachments(sessionKey).filter((a) => a.status === 'done');
    if (!online || isHandoffPending(sessionKey) || attachmentsHold(sessionKey) || message.startsWith('/'))
      return;
    if ((expanded.text === '' && ready.length === 0) || expanded.text.length > LIMITS.promptChars) return;
    const refs = ready.flatMap((a) => (a.ref === null ? [] : [{ blobId: a.ref.blobId }]));
    setLater({ ...later, busy: true, error: null });
    sendCommand(sessionKey, {
      name: 'session.schedulePrompt',
      entryId,
      prompt: { text: expanded.text, attachments: refs, pastes: expanded.pastes },
      when,
    }).then(
      () => {
        setLater(null);
        if (getDraftInput(sessionKey).trim() === message) {
          clearDraft(sessionKey);
          setLockedId(null);
        }
        for (const attachment of ready) removeAttachment(sessionKey, attachment.id);
        inputRef.current?.focus();
      },
      (caught: unknown) => {
        const error = errorPayloadOf(caught);
        setLater((current) => (current === null ? null : { ...current, busy: false, error }));
      },
    );
  };

  /**
   * "Edit" in the bar: the message comes back into the field (`session.laterPrompt take`, the computer
   * removes it) – its text with the paste chips, its attachments as chips. A draft stays and the message
   * follows as a new paragraph (like "Take back", `mergeTakenPrompt`). Would attachments or chips exceed
   * their limits together, nothing is taken (a notice says why); failures as a notice.
   */
  const editLater = (prompt: LaterPromptView): Promise<void> => {
    if (entryId === null) return Promise.resolve();
    const current = getDraftInput(sessionKey);
    const refusal = takeRefusal(
      {
        attachments: getAttachments(sessionKey).length,
        pastes: current.trim() === '' ? 0 : activePastes(current, getPastes(sessionKey)).length,
      },
      prompt,
    );
    if (refusal !== null) {
      showTextNotice(
        refusal === 'attachments'
          ? 'composer.later.takeRefused.attachments'
          : 'composer.later.takeRefused.pastes',
        { max: refusal === 'attachments' ? LIMITS.attachmentsMax : LIMITS.pastesMax },
        { sessionKey, tone: 'warning', id: `composer.later.${sessionKey}` },
      );
      return Promise.resolve();
    }
    return sendCommand(sessionKey, {
      name: 'session.laterPrompt',
      entryId,
      laterId: prompt.id,
      action: 'take',
    }).then(
      (result) => {
        const taken = result.prompt;
        if (taken === null) return;
        const merged = mergeTakenPrompt(
          getDraftInput(sessionKey),
          getPastes(sessionKey),
          taken,
          (id, paste) => t('composer.pastes.token', { id: String(id), count: lineCount(paste) }),
        );
        // The message is one again, not a side question.
        setSideMode(false);
        changeText(merged.text, merged.text.length, merged.pastes);
        if (taken.attachments.length > 0) addAttachmentRefs(sessionKey, taken.attachments);
        inputRef.current?.focus();
      },
      (caught: unknown) => {
        showErrorNotice(errorPayloadOf(caught), { sessionKey, id: `composer.later.${sessionKey}` });
      },
    );
  };

  return { canScheduleLater, laterCount, openLater, closeLater, scheduleLater, editLater };
}
