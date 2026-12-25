import { useRef, useState, type Dispatch, type SetStateAction } from 'react';
import {
  LIMITS,
  type DecisionId,
  type EntryId,
  type PermissionMode,
  type PromptPriority,
} from '@shared/common';
import type { ModelOption } from '@shared/model';
import { followTranscript } from '@web/shell/transcript-follow';
import { useSessionSelector, useSummarySelector } from '@web/state/hooks';
import type { InlineError, NativeContext } from '../lib/native';
import { expandPastes, type DraftPaste } from '../lib/pastes';
import type { NativeCommand } from '../lib/slash';
import type { SendKind } from '../lib/text-question-answers';
import type { ModelPickerSection } from '../ModelPicker';
import { clearDraft, getDraftInput, getPastes } from '../state/drafts';
import { loadNative } from './lazy-parts';
import type { FieldRef, GuardRequest, SendOptions } from './types';

interface PickerState {
  open: boolean;
  section: ModelPickerSection;
}

const PICKER_CLOSED: PickerState = { open: false, section: 'all' };

/** The slash commands Parallax handles itself (`lib/native`, a lazy chunk) and the side question (WP-66). */
export function useNativeCommands({
  sessionKey,
  entryId,
  working,
  inputRef,
  setSideMode,
  setSlashError,
  clearNotes,
  setLockedId,
  restoreDraft,
  setSending,
  askGuard,
  sendMessage,
}: {
  sessionKey: string;
  entryId: EntryId | null;
  working: boolean;
  inputRef: FieldRef;
  setSideMode: (on: boolean) => void;
  setSlashError: (error: InlineError | null) => void;
  clearNotes: () => void;
  setLockedId: (id: DecisionId | null) => void;
  restoreDraft: (previous: string, lock: DecisionId | null, previousPastes: readonly DraftPaste[]) => boolean;
  setSending: Dispatch<SetStateAction<number>>;
  askGuard: (request: GuardRequest, kind: SendKind) => boolean;
  sendMessage: (message: string, priority: PromptPriority, options?: SendOptions) => Promise<boolean>;
}) {
  const modelSetting = useSummarySelector<string | null>(sessionKey, (s) => s.modelSetting, null);
  const claudeModel = useSummarySelector<string | null>(sessionKey, (s) => s.claudeModel, null);
  const fastMode = useSummarySelector<boolean | null>(sessionKey, (s) => s.fastMode, null);
  const permissionMode = useSummarySelector<PermissionMode | null>(sessionKey, (s) => s.permissionMode, null);
  const models = useSessionSelector<readonly ModelOption[] | null>(sessionKey, (v) => v.detail.models, null);
  const [picker, setPicker] = useState<PickerState>(PICKER_CLOSED);
  /** The model picker was opened by `/model` or `/effort`: the focus returns to the field. */
  const pickerFromSlashRef = useRef(false);
  const [helpOpen, setHelpOpen] = useState(false);
  /** The lazy help dialog stays mounted after its first opening (closing animation, focus return). */
  const [helpMounted, setHelpMounted] = useState(false);

  const openPicker = (section: ModelPickerSection) => {
    pickerFromSlashRef.current = true;
    setPicker({ open: true, section });
  };

  /**
   * Runs a command Parallax handles itself; the draft goes only when it worked (WP-37 §2). WP-159:
   * `/exit` (typed, `/quit` or from the menu) asks the send guard first – not while Claude works (the
   * command refuses then anyway); `/plan <text>` was asked in `submit`, its text goes without a second
   * question. `before`: the field when the command was given – text written since then stays.
   */
  const runNative = (
    command: NativeCommand,
    args: string,
    bypassGuard = false,
    before = getDraftInput(sessionKey),
  ) => {
    if (entryId === null) return;
    if (command === 'exit' && !bypassGuard && !working && askGuard({ kind: 'exit' }, 'exit')) return;
    const context: NativeContext = {
      sessionKey,
      entryId,
      models,
      modelSetting,
      claudeModel,
      fastMode,
      permissionMode,
      openPicker,
      openHelp: () => {
        setHelpMounted(true);
        setHelpOpen(true);
      },
      sendText: (message) =>
        sendMessage(message, 'next', {
          bypassGuard: true,
          keepDraft: getDraftInput(sessionKey) !== before,
        }),
      startSideMode: () => {
        setSideMode(true);
        inputRef.current?.focus();
      },
      expandPastes: (message) => expandPastes(message, getPastes(sessionKey)).text,
      working,
    };
    clearNotes();
    setSending((count) => count + 1);
    const unavailable: InlineError = { key: 'composer.slash.error.unavailable', params: { command } };
    void loadNative()
      .then(
        (native) => native.runNativeCommand(context, command, args),
        () => ({ ok: false as const, error: unavailable }),
      )
      .then((result) => {
        setSending((count) => count - 1);
        if (result.ok) {
          if (getDraftInput(sessionKey) === before) {
            clearDraft(sessionKey);
            setLockedId(null);
          }
          return;
        }
        if (result.error !== null) setSlashError(result.error);
      });
  };

  /**
   * WP-66: the side-mode draft as a side question (paste tokens replaced, attachments stay). The
   * field empties and side mode ends at once; a failure brings both back with a notice – side mode not
   * when a message was begun meanwhile (it must not go out as part of the side question).
   */
  const askSide = (message: string) => {
    if (entryId === null) return;
    const previousPastes = getPastes(sessionKey);
    const question = expandPastes(message, previousPastes).text.trim();
    if (question === '' || question.length > LIMITS.sideQuestionChars) return;
    clearDraft(sessionKey);
    setLockedId(null);
    setSideMode(false);
    followTranscript(sessionKey);
    setSending((count) => count + 1);
    void loadNative()
      .then((native) => native.sendSideQuestion(sessionKey, entryId, question))
      .catch(() => false)
      .then((ok) => {
        setSending((count) => count - 1);
        if (ok) return;
        if (restoreDraft(message, null, previousPastes)) setSideMode(true);
      });
  };

  const onPickerOpenChange = (open: boolean) => {
    setPicker(open ? { open, section: picker.open ? picker.section : 'all' } : PICKER_CLOSED);
  };

  const onPickerCloseAutoFocus = (event: Event) => {
    if (!pickerFromSlashRef.current) return;
    pickerFromSlashRef.current = false;
    event.preventDefault();
    inputRef.current?.focus();
  };

  return {
    runNative,
    askSide,
    picker,
    onPickerOpenChange,
    onPickerCloseAutoFocus,
    helpOpen,
    setHelpOpen,
    helpMounted,
  };
}
