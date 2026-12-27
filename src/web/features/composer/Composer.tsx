import {
  ArchiveIcon,
  FilePlusIcon,
  MessageCircleQuestionIcon,
  PaperclipIcon,
  ReplyIcon,
  SquareIcon,
  SquareTerminalIcon,
  ZapIcon,
} from 'lucide-react';
import { memo, Suspense, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { LIMITS, parseSessionKey } from '@shared/common';
import type { Decision, WorktreeSetup } from '@shared/model';
import type { RunState } from '@shared/status';
import { useT } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { transferFiles } from '@web/lib/transfer-files';
import { useComposerFocusTarget } from '@web/shell/composer-focus';
import { useHandoffPending } from '@web/shell/navigation/handoff';
import { useShellRequestHandler } from '@web/shell/requests';
import { useEscapeHandler } from '@web/shell/shortcuts';
import { SlotBoundary } from '@web/shell/SlotBoundary';
import { focusTextQuestion } from '@web/shell/text-question-focus';
import { useSessionConnectionStatus, useSessionSelector, useSummarySelector } from '@web/state/hooks';
import { Button } from '@web/ui/button';
import { commandOptionId } from '@web/ui/command-list';
import { IconButton } from '@web/ui/icon-button';
import { Kbd } from '@web/ui/kbd';
import { Textarea } from '@web/ui/textarea';
import { markLocalResolution } from '../decisions/state/bar-store';
import { ContextGauge } from './ContextGauge';
import {
  DecisionHint,
  ImagesLaterHint,
  RunStoppedHint,
  UploadsNote,
  WorktreeSetupHint,
} from './editor/ComposerHints';
import { targetKind, useDecisionTarget } from './editor/decision-target';
import {
  AttachmentChips,
  BackgroundAll,
  FileMentionMenu,
  HelpDialog,
  LaterPromptsBar,
  PasteChips,
  preloadComposerParts,
  RateLimitBanner,
  SlashMenu,
  TextQuestionsCard,
} from './editor/lazy-parts';
import { SendGuardPopover, SendLaterPopover } from './editor/send-popovers';
import { SendButton } from './editor/SendButton';
import { TerminalHint } from './editor/TerminalHint';
import type { LaterState } from './editor/types';
import { useComposerAttachments } from './editor/use-composer-attachments';
import { useDraftField } from './editor/use-draft-field';
import { useFileMentions } from './editor/use-file-mentions';
import { useGuardChoices } from './editor/use-guard-choices';
import { useNativeCommands } from './editor/use-native-commands';
import { usePasteChips } from './editor/use-paste-chips';
import { useSendLater } from './editor/use-send-later';
import { useSendPrompt } from './editor/use-send-prompt';
import { useSlashMenu } from './editor/use-slash-menu';
import { useSubmit } from './editor/use-submit';
import { useAnswerFacts, useTextQuestions } from './editor/use-text-questions';
import { interruptSession, textLimit } from './lib/commands';
import { mentionMenuId } from './lib/mentions';
import type { InlineError } from './lib/native';
import { expandPastes, expandPrompt } from './lib/pastes';
import {
  applyMenuEntry,
  classifySlash,
  NATIVE_WITHOUT_ARGUMENT,
  resolveEntry,
  sendsPrompt,
  type MenuEntry,
} from './lib/slash';
import { lastTurnEnded, workOnlyInBackground } from './lib/turn';
import { ModelPicker } from './ModelPicker';
import { ModePicker } from './ModePicker';
import type { SendLaterBlock } from './SendLater';
import { getDraftInput } from './state/drafts';
import type { AutoCollapse } from './text-questions/TextQuestionsCard';

/** The counter appears from this share of the limit on. */
const COUNTER_FROM = 0.8;

/** The error card of the @ list stands where the list would (above the field). */
const MENTION_ERROR_CLASS = 'bg-popover absolute inset-x-0 bottom-full z-20 mb-1 rounded-md border shadow-lg';

/** DOM id of the slash menu of a composer (the field's `aria-controls`; SlashMenu renders it). */
function slashMenuId(inputId: string): string {
  return `${inputId}-slash`;
}

function isWorking(runState: RunState | null): boolean {
  return runState === 'working' || runState === 'starting';
}

/**
 * Slot `Composer` (Plan "Chat-Ansicht → Interaktion", B "Tastatur", "Entwürfe"):
 * - Enter sends, Shift+Enter breaks the line (IME composition never sends).
 * - While Claude works, messages are queued (`priority: 'next'`; the transcript shows them grey,
 *   the header counts them – R2W-04); "Send now" sends with `priority: 'now'`; Stop (and Esc in
 *   an empty composer) interrupts. While only background tasks work and no turn runs (B18,
 *   `lib/turn.ts`), the composer is idle: plain "Send", no Stop – the task panel stops tasks.
 * - Open decision (the one the bar shows) – target lock (R2W-01, ADR-040): Enter answers it only
 *   if it was already shown (≥ arm delay) when the current draft began, and only for the main
 *   agent – permission deny + message, one question answered with the text, several questions
 *   declined + message, plan revise ("Keep planning with feedback"); it can never approve. A
 *   decision that appears while typing (or a subagent's, or a restored draft) leaves Enter as a
 *   normal send; the composer then offers "Send as answer" explicitly. "Keep planning" in the bar
 *   sets the target explicitly. With such a target there is no slash menu (the text is the answer).
 * - Slash commands (WP-37, ADR-108): menu while the caret is in the first word of a `/` draft
 *   (fuzzy, arrows, Tab/Enter, Esc); native commands run here, terminal-only ones offer the
 *   external console, all others go to Claude Code as a prompt.
 * - Attachments (ADR-103/146, WP-57): images, PDFs and any other file – paste, drop, the paper clip
 *   (no type filter) or the shell request `attachFiles` (drop zone over the session pane, WP-58);
 *   chips above the field, uploads right away, sending waits for them. Folders are left out with a
 *   hint (insert their path with @). Prompt suggestion as placeholder, Tab takes it (ADR-117).
 *   Rate-limit banner (ADR-112). Archived / handed-off sessions get no field (the pane banner has
 *   the actions).
 * - Paste chips (ADR-146, WP-57): a pasted text from 2 000 characters or 30 lines on becomes a
 *   token in the field plus a chip; sending replaces the tokens and lists the texts in
 *   `prompt.pastes` (answers to decisions get the replaced text only). Text after a paste starts a
 *   line of its own (V4-07); a prompt that starts with `/` only because of a paste never goes as a
 *   command (R5W-03, `expandPrompt`) – slash handling always looks at the field text.
 * - @ file picker (ADR-151, WP-57): `@` at a word start opens the project files (`files.project`,
 *   once per opening), keys like the slash menu (every change of the typed text makes the first
 *   match active, V4-03); not while a decision is the Enter target.
 * - Drafts per session (text and pastes) survive remounts and reloads (state/drafts.ts); typing
 *   reports presence.
 * - Side question (WP-66, `/btw`): the toggle next to Send (or `/btw` alone) switches the field into
 *   side mode for ONE question – dashed side-question border, its own placeholder; Enter asks
 *   (`session.askSideQuestion`, also while Claude works), Esc or the toggle leave it. No slash menu,
 *   no @ list, large pastes stay text; paste tokens of the draft are replaced and attachments stay
 *   for the next message. `/btw <question>` asks right away. The card appears in the transcript.
 * - „Zurückholen“ of a waiting message (WP-66, shell request `composerText`): its text comes back
 *   into the field – appended to a draft as a new paragraph. WP-114: `asPaste` (the review package of
 *   the tab "Changes", ADR-254) puts it in as a paste chip instead (token appended like a paragraph;
 *   side mode ends – the package is a message). Refused like a large paste (too many chips, draft too
 *   large) it goes in as text with the same notice.
 * - WP-114 (ADR-251): while the session's worktree is being created or its setup command runs
 *   (`SessionSummary.worktreeSetup` `creating`/`setup`) nothing is sent – a hint says why; typing
 *   stays possible. A failed setup does not block (sending = "Start anyway", the server allows it).
 * - Sending needs an open connection; failures restore the text (caret at its end, also in a field
 *   mounted later) and show a notice. Is something new in the field by then, the old text goes in front
 *   as a paragraph, pastes and attachments together (WP-167, `joinDrafts`). After sending, stopping, a
 *   choice of the guard, a mode or a model the focus is in the field. While "Open in external console" is on its way (here or from
 *   a session menu, `shell/navigation/handoff.ts`) nothing is sent – the text stays (WP41-07).
 * - WP-159 (ADR-312, only with `HostState.features.textQuestions` and the setting
 *   `textQuestionDetection`): the card "Questions in text" above the field (`text-questions/`, a lazy
 *   chunk). Written answers go with the next message (WP-166, ADR-328): the answer block
 *   (`lib/text-question-answers.ts`) with `textQuestionIds`, the text of the field as "Also"; with an
 *   empty field Enter or Send sends just the answers, ↑ goes to the card. Sent from the card, a
 *   command, a side question or a decision answer stays in the field. Open questions never hold
 *   anything back; the send guard (a popover at the send button) asks only when written answers would
 *   be lost: before a passed slash command (also "Compact now" of the context gauge), `/plan <text>` (before the mode switches) and `/exit` (also
 *   from the menu, `/quit`), or when both are too long for one message. Every sent prompt is an own
 *   action (`own-actions.ts`).
 * - WP-161 (ADR-319, only with `HostState.features.schedulesV2`; another computer at the level
 *   `manage`): the arrow next to Send (not for a side question or a slash command) offers "Send now"
 *   (while Claude works – instead of its own button) and "Send later…": a popover at the send button
 *   (`SendLater`, a lazy chunk; date and time in the window's time, "In 1 h", "Tomorrow 9:00", "After the
 *   limit reset") sends `session.schedulePrompt`; success empties the field like sending. The bar above
 *   the field (`LaterPromptsBar`, lazy) lists `detail.laterPrompts` – "Send now", "Edit" (back into the
 *   field, after a draft as a new paragraph), "Discard"; the rate-limit banner opens the popover with
 *   "After the limit reset". A scheduled run Parallax stopped after its maximum run time says so above
 *   the field until Claude works again or the user writes.
 *
 * The parts are in `editor/` (WP-167): this file puts them together and draws the field and its toolbar.
 */
export const Composer = memo(function Composer({ sessionKey }: { sessionKey: string }) {
  const archived = useSummarySelector<boolean>(sessionKey, (s) => s.archived, false);
  const external = useSummarySelector<boolean>(sessionKey, (s) => s.external !== null, false);
  if (archived) return <ComposerDisabled reason="archived" />;
  if (external) return <ComposerDisabled reason="external" />;
  // The layout keys the pane by session already; the key here makes it certain: every state of the editor
  // belongs to one session.
  return <ComposerEditor key={sessionKey} sessionKey={sessionKey} />;
});

/** WP-37 §7: no field while archived (ADR-106) or open in an external console (ADR-104). */
function ComposerDisabled({ reason }: { reason: 'archived' | 'external' }) {
  const t = useT();
  const Icon = reason === 'archived' ? ArchiveIcon : SquareTerminalIcon;
  return (
    <div data-slot="composer" data-mode="disabled" data-reason={reason} className="border-t px-3 py-2">
      <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
        <Icon aria-hidden className="size-3.5 shrink-0" />
        {t(`composer.disabled.${reason}`)}
      </p>
    </div>
  );
}
const ComposerEditor = memo(function ComposerEditor({ sessionKey }: { sessionKey: string }) {
  const t = useT();
  const parsedKey = parseSessionKey(sessionKey);
  const entryId = parsedKey?.entryId ?? null;
  // WP-80: uploads go to the computer of the session (another computer's through this server's
  // forwarding route, `lib/upload.ts`), so every session can take attachments.
  const canAttach = parsedKey !== null;
  const runState = useSummarySelector<RunState | null>(sessionKey, (s) => s.status.runState, null);
  // B18: the CLI works, but only background tasks – the transcript says whether a turn runs too.
  const backgroundWork = useSummarySelector<boolean>(
    sessionKey,
    (s) => workOnlyInBackground(s.status),
    false,
  );
  const turnEnded = useSessionSelector<boolean>(
    sessionKey,
    (v) => v.detail.queue.length === 0 && lastTurnEnded(v.items),
    false,
  );
  const promptSuggestion = useSessionSelector<string | null>(
    sessionKey,
    (v) => v.detail.promptSuggestion,
    null,
  );
  // Only while a limit date is known the (lazy) banner can show anything (lib/rate-limit.ts).
  const rateLimited = useSummarySelector<boolean>(
    sessionKey,
    (s) => s.status.rateLimitedUntil !== null,
    false,
  );
  const online = useSessionConnectionStatus(sessionKey) === 'open';
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const focusField = () => {
    inputRef.current?.focus();
  };
  const [slashError, setSlashError] = useState<InlineError | null>(null);
  const [terminalHint, setTerminalHint] = useState<string | null>(null);
  const clearNotes = () => {
    setSlashError(null);
    setTerminalHint(null);
  };
  /** WP-66: the field is in side mode (one question, then off again). */
  const [sideMode, setSideMode] = useState(false);
  /** The popover "Send later" – at the send button, in turn with the send guard. */
  const [later, setLater] = useState<LaterState | null>(null);
  /** WP41-07: "Open in external console" is on its way (from here or a session menu) – send nothing. */
  const handoffPending = useHandoffPending(sessionKey);
  /** WP-114: the worktree is being created / its setup runs – the server answers SESSION_BUSY meanwhile. */
  const setupState = useSummarySelector<WorktreeSetup['state'] | null>(
    sessionKey,
    (s) => s.worktreeSetup?.state ?? null,
    null,
  );
  const setupRunning = setupState === 'creating' || setupState === 'setup';
  /** A turn runs: queue mode, "Send now", Stop. Not while only background tasks work (B18, ADR-159). */
  const working = isWorking(runState) && !(backgroundWork && turnEnded);
  const { textQuestionsOn, textQuestions, textQuestionsShown, openTextQuestions } =
    useTextQuestions(sessionKey);

  // ---- the field and what Enter does with it ----
  const { decisions, target, planOverhead, lockedId, setLockedId, isArmed } = useDecisionTarget(
    sessionKey,
    t,
  );
  const { text, pastes, caret, updateCaret, changeText, restoreDraft } = useDraftField({
    sessionKey,
    inputRef,
    target,
    lockedId,
    setLockedId,
    isArmed,
    clearNotes,
  });
  // Enter answers the target only when the draft was begun for it. An empty field shows what the
  // first key stroke will fix (the main agent's decision), so placeholder and hint fit.
  // Side mode (WP-66) never answers a decision: Enter asks the side question.
  const enterAnswers =
    !sideMode &&
    target !== null &&
    (lockedId === target.id || (text === '' && target.requester.kind === 'main'));
  const answerTarget = enterAnswers ? target : null;
  const pendingTarget = target !== null && !enterAnswers && !sideMode ? target : null;

  // ---- menus, chips, attachments ----
  const {
    hasCatalog,
    entries,
    terminal,
    query,
    matches,
    menuOpen,
    menuIndex,
    setActiveIndex,
    setMenuDismissed,
    onMenuKeyDown,
  } = useSlashMenu({ sessionKey, text, caret, enabled: answerTarget === null && !sideMode });
  const {
    projectFiles,
    mentionOpen,
    mentionMatches,
    mentionTotal,
    mentionActive,
    setMentionIndex,
    setMentionDismissed,
    pickMention,
    onMentionKeyDown,
  } = useFileMentions({
    sessionKey,
    entryId,
    text,
    caret,
    enabled: answerTarget === null && query === null && !sideMode,
    inputRef,
    changeText,
  });
  const { visiblePastes, appendAsPaste, pasteAsChip, removePaste, convertToText } = usePasteChips({
    sessionKey,
    text,
    pastes,
    sideMode,
    setSideMode,
    inputRef,
    changeText,
  });
  const {
    attachments,
    busyUploads,
    failedUploads,
    readyUploads,
    overTotal,
    tooManyAttachments,
    attachmentsBlocked,
    dragging,
    dropHandlers,
    attachFiles,
  } = useComposerAttachments({ sessionKey, canAttach, rootRef, inputRef });
  const {
    sending,
    setSending,
    guard,
    setGuard,
    guardOpenRef,
    askGuard,
    closeGuard,
    currentTextEntries,
    sendMessage,
  } = useSendPrompt({
    sessionKey,
    online,
    decisions,
    textQuestionsOn,
    textQuestions,
    setLockedId,
    restoreDraft: (previous, lock, previousPastes) => {
      // The message comes back as a message, never as (part of) a side question.
      if (previous !== '') setSideMode(false);
      return restoreDraft(previous, lock, previousPastes);
    },
    closeLater: () => {
      setLater(null);
    },
  });
  const { canScheduleLater, laterCount, openLater, closeLater, scheduleLater, editLater } = useSendLater({
    sessionKey,
    online,
    inputRef,
    later,
    setLater,
    closeGuard,
    setSideMode,
    setLockedId,
    changeText,
  });

  // ---- what would be sent now ----
  const value = text.trim();
  // What would be sent: paste tokens replaced (limits and the counter count this text); a prompt
  // like `sendMessage` (R5W-03 guard), an answer like `submit`.
  // A side question (WP-66) is plain text like an answer: the tokens are replaced.
  const answering = answerTarget !== null || sideMode;
  const sendLength = useMemo(
    () => (answering ? expandPastes(value, pastes) : expandPrompt(value, pastes)).text.length,
    [answering, value, pastes],
  );
  const draftAction =
    answerTarget === null && !sideMode && value.startsWith('/')
      ? classifySlash(value, entries, terminal)
      : null;
  const commandDraft = draftAction?.kind === 'native' || draftAction?.kind === 'terminal';
  // Argument hint after `/name ` (the menu took the command, nothing typed after it yet).
  const argumentMatch = menuOpen || answerTarget !== null ? null : /^\/(\S+) $/.exec(text);
  const argumentHint =
    argumentMatch?.[1] === undefined ? '' : (resolveEntry(entries, argumentMatch[1])?.argumentHint ?? '');

  const limit = sideMode ? LIMITS.sideQuestionChars : textLimit(answerTarget, planOverhead);
  const tooLong = sendLength > limit;
  let canSend: boolean;
  if (handoffPending || setupRunning) canSend = false;
  else if (answerTarget !== null || sideMode) canSend = online && value !== '' && !tooLong;
  // `/plan text` sends the text with the images (R4W-26): it waits for them like a message.
  else if (commandDraft) canSend = online && !(sendsPrompt(draftAction) && attachmentsBlocked);
  else canSend = online && !tooLong && !attachmentsBlocked && (value !== '' || readyUploads > 0);
  const canAnswer =
    pendingTarget !== null &&
    online &&
    !handoffPending &&
    !setupRunning &&
    value !== '' &&
    sendLength <= textLimit(pendingTarget, planOverhead);
  // WP-161: "Send later" – a message (also the answer text of a decision), never a side question or a
  // command; the popover says what keeps the field's content from being scheduled.
  const laterAvailable = canScheduleLater && !sideMode && !value.startsWith('/');
  const laterLength = answering ? expandPrompt(value, pastes).text.length : sendLength;
  let laterBlock: SendLaterBlock | null = null;
  if (!online || handoffPending) laterBlock = 'offline';
  else if (value.startsWith('/')) laterBlock = 'command';
  else if (attachmentsBlocked) laterBlock = 'uploads';
  else if (value === '' && readyUploads === 0) laterBlock = 'empty';
  else if (laterLength > LIMITS.promptChars) laterBlock = 'tooLong';
  const suggestion =
    answerTarget === null &&
    !sideMode &&
    text === '' &&
    promptSuggestion !== null &&
    promptSuggestion.trim() !== ''
      ? promptSuggestion.trim()
      : null;

  // WP-159: the answers of the card go with a message; an empty field sends just them (not while it is
  // about something else).
  const answersKeepDraft = answering || draftAction !== null;
  const answersFree = answersKeepDraft ? '' : value;
  const { answersCount, answersTooLong } = useAnswerFacts({
    sessionKey,
    textQuestions,
    free: answersFree,
    pastes,
  });
  const answersBlocked =
    !online || handoffPending || setupRunning || (!answersKeepDraft && attachmentsBlocked);
  const answersGoAlong = answersCount > 0 && !answersKeepDraft;
  if (answersGoAlong && value === '' && !answersBlocked && !answersTooLong) canSend = true;
  const autoCollapse: AutoCollapse = decisions.some((decision) => decision.state === 'open')
    ? 'decision'
    : working
      ? 'working'
      : null;

  // ---- sending ----
  const {
    runNative,
    askSide,
    picker,
    onPickerOpenChange,
    onPickerCloseAutoFocus,
    helpOpen,
    setHelpOpen,
    helpMounted,
  } = useNativeCommands({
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
  });
  const { submit, submitAndFocus, compactNow, sendAnswers } = useSubmit({
    sessionKey,
    inputRef,
    online,
    setupRunning,
    sideMode,
    target,
    lockedId,
    isArmed,
    answering,
    answersGoAlong,
    entries,
    terminal,
    setSlashError,
    setTerminalHint,
    setLockedId,
    restoreDraft,
    setSending,
    askGuard,
    sendMessage,
    currentTextEntries,
    runNative,
    askSide,
  });
  const { guardTooLong, guardAnswersFirst, guardSendAnyway, guardReview, guardArchive } = useGuardChoices({
    sessionKey,
    inputRef,
    textQuestions,
    guard,
    setGuard,
    closeGuard,
    currentTextEntries,
    sendMessage,
    runNative,
  });

  useComposerFocusTarget(sessionKey, (decisionId) => {
    // "Keep planning" chose the decision explicitly: Enter answers it.
    if (decisionId !== null) setLockedId(decisionId);
    focusField();
  });

  const stop = () => {
    // The interrupt cancels every open decision of the session (WP-13 §3.4): no "elsewhere" hints.
    markLocalResolution(decisions.filter((decision) => decision.state === 'open').map((d) => d.id));
    void interruptSession(sessionKey);
  };

  useEscapeHandler(
    (event) => {
      // WP-159: Esc in an answer field of the card never stops Claude.
      if (
        event.target instanceof Element &&
        event.target.closest('[data-slot="text-questions-card"]') !== null
      ) {
        return false;
      }
      if (getDraftInput(sessionKey) !== '' || !online) return false;
      // Held since the card, a menu or side mode took it: only a fresh key press stops Claude.
      if (!event.repeat) stop();
      return true;
    },
    working,
    { scopeRef: rootRef },
  );

  // WP-66 „Zurückholen“: the text of a withdrawn waiting message (transcript) comes back here.
  useShellRequestHandler('composerText', (request) => {
    if (request.sessionKey !== sessionKey) return false;
    if (request.asPaste === true && appendAsPaste(request.text)) {
      focusField();
      return true;
    }
    const current = getDraftInput(sessionKey);
    const next = current.trim() === '' ? request.text : `${current.trimEnd()}\n\n${request.text}`;
    changeText(next, next.length);
    focusField();
    return true;
  });

  /** Tab/Enter/click in the menu: native commands without argument run, others are inserted. */
  const pickEntry = (entry: MenuEntry) => {
    if (entry.native !== null && NATIVE_WITHOUT_ARGUMENT.has(entry.native)) {
      runNative(entry.native, '');
      return;
    }
    // WP-169: a command that needs the console offers the terminal, like a typed one.
    if (entry.kind === 'terminal') {
      const typed = applyMenuEntry(getDraftInput(sessionKey), entry.name);
      changeText(typed.text, typed.caret);
      setTerminalHint(entry.name);
      focusField();
      return;
    }
    const next = applyMenuEntry(getDraftInput(sessionKey), entry.name);
    changeText(next.text, next.caret);
    focusField();
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const plain = event.clipboardData.getData('text/plain');
    // Text wins: Word or Excel put a picture of the copied text next to it on the clipboard.
    if (plain !== '') {
      if (pasteAsChip(event.currentTarget, plain)) event.preventDefault();
      return;
    }
    if (!canAttach) return;
    const incoming = transferFiles(event.clipboardData);
    if (incoming.files.length === 0 && incoming.folders === 0) return;
    event.preventDefault();
    attachFiles(incoming, true);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (onMenuKeyDown(event, pickEntry) || onMentionKeyDown(event)) return;
    const modified = event.shiftKey || event.ctrlKey || event.altKey || event.metaKey;
    if (event.key === 'Escape' && sideMode) {
      // WP-66: Esc leaves side mode (the Stop shortcut sees the handled event).
      event.preventDefault();
      setSideMode(false);
      return;
    }
    if (event.key === 'Tab' && !modified && suggestion !== null) {
      event.preventDefault();
      changeText(suggestion, suggestion.length);
      return;
    }
    if (event.key === 'ArrowUp' && !modified && event.currentTarget.value === '' && textQuestionsShown) {
      // WP-166: the card sits right above the field.
      if (focusTextQuestion(sessionKey, null)) event.preventDefault();
      return;
    }
    if (event.key !== 'Enter' || modified) return;
    event.preventDefault();
    // A held Enter from the card never sends what is in the field.
    if (event.repeat) return;
    submit('primary');
  };

  let placeholder: string;
  if (sideMode) placeholder = t('composer.side.placeholder');
  else if (answerTarget !== null) placeholder = t(`composer.placeholder.${targetKind(answerTarget)}`);
  else if (suggestion !== null) placeholder = suggestion;
  else if (working) placeholder = t('composer.placeholder.working');
  // WP-159: written answers go with the next message.
  else if (answersCount > 0) placeholder = t('composer.textQuestions.placeholderAnswers');
  else if (openTextQuestions > 0) placeholder = t('composer.textQuestions.placeholder');
  else placeholder = t('composer.placeholder.idle');

  const answerLabel = (decision: Decision) =>
    decision.kind === 'plan' ? t('composer.answerPlan') : t('composer.answer');
  let sendLabel: string;
  if (sideMode) sendLabel = t('composer.side.send');
  else if (answerTarget !== null) sendLabel = answerLabel(answerTarget);
  else if (commandDraft) sendLabel = t('composer.run');
  else if (answersGoAlong) {
    sendLabel = t(working ? 'composer.textQuestions.queueWith' : 'composer.textQuestions.sendWith', {
      count: answersCount,
    });
  } else sendLabel = working ? t('composer.queue') : t('composer.send');

  let mode: string;
  if (sideMode) mode = 'side';
  else if (answerTarget !== null) mode = `answer-${answerTarget.kind}`;
  else if (pendingTarget !== null) mode = `pending-${pendingTarget.kind}`;
  else mode = working ? 'queue' : 'idle';

  const inputId = `composer-${sessionKey}`;
  const hintId = `${inputId}-hint`;
  const menuId = slashMenuId(inputId);
  const menuHintId = `${inputId}-menu-hint`;
  const mentionId = mentionMenuId(inputId);
  const suggestionId = `${inputId}-suggestion`;
  const argumentId = `${inputId}-argument`;
  const imagesHintId = `${inputId}-images-later`;
  const hintTarget = answerTarget ?? pendingTarget;
  // An answer (and a side question, WP-66) carries no images: the chips stay for the next message (R4W-26).
  const imagesWaitForMessage = (answerTarget !== null || sideMode) && attachments.length > 0;
  const setupHintId = `${inputId}-worktree-setup`;
  const describedBy = [
    setupRunning ? setupHintId : null,
    hintTarget === null ? null : hintId,
    imagesWaitForMessage ? imagesHintId : null,
    menuOpen || mentionOpen ? menuHintId : null,
    suggestion === null ? null : suggestionId,
    argumentHint === '' ? null : argumentId,
  ].filter((id): id is string => id !== null);

  return (
    <div
      ref={rootRef}
      data-slot="composer"
      data-shortcut-scope="composer"
      data-mode={mode}
      className="relative border-t px-3 pt-2 pb-2"
      {...dropHandlers}
    >
      {rateLimited ? (
        <SlotBoundary resetKey={sessionKey} className="mb-1.5 p-0">
          <Suspense fallback={null}>
            <RateLimitBanner
              sessionKey={sessionKey}
              onScheduleAfterReset={
                canScheduleLater
                  ? () => {
                      openLater('afterReset');
                    }
                  : undefined
              }
            />
          </Suspense>
        </SlotBoundary>
      ) : null}
      {laterCount === 0 ? null : (
        <SlotBoundary resetKey={sessionKey} className="mb-1.5 p-0">
          <Suspense fallback={null}>
            <LaterPromptsBar sessionKey={sessionKey} onEdit={editLater} />
          </Suspense>
        </SlotBoundary>
      )}
      <RunStoppedHint sessionKey={sessionKey} working={working} />
      <WorktreeSetupHint id={setupHintId} state={setupState} />
      {hintTarget === null ? null : (
        <DecisionHint
          id={hintId}
          decision={hintTarget}
          variant={answerTarget === null ? 'pending' : 'target'}
        />
      )}
      {imagesWaitForMessage ? <ImagesLaterHint id={imagesHintId} /> : null}
      {terminalHint === null ? null : (
        <TerminalHint
          sessionKey={sessionKey}
          entryId={entryId}
          command={terminalHint}
          online={online}
          handoffPending={handoffPending}
          onClear={() => {
            setTerminalHint(null);
          }}
          focusField={focusField}
        />
      )}
      {textQuestionsOn ? (
        <span data-slot="text-questions-announce" aria-live="polite" className="sr-only">
          {openTextQuestions > 0 ? t('composer.textQuestions.announce', { count: openTextQuestions }) : null}
        </span>
      ) : null}
      {textQuestionsShown ? (
        <SlotBoundary resetKey={sessionKey} className="mb-1.5 p-0">
          <Suspense fallback={null}>
            <TextQuestionsCard
              sessionKey={sessionKey}
              questions={textQuestions}
              autoCollapse={autoCollapse}
              free={answersFree}
              sendBlocked={answersBlocked}
              onSend={sendAnswers}
              onLeave={focusField}
            />
          </Suspense>
        </SlotBoundary>
      ) : null}
      {attachments.length === 0 ? null : (
        <SlotBoundary resetKey={sessionKey} className="mb-1.5 p-0">
          <Suspense fallback={null}>
            <AttachmentChips sessionKey={sessionKey} onFocusField={focusField} />
          </Suspense>
        </SlotBoundary>
      )}
      {visiblePastes.length === 0 ? null : (
        <SlotBoundary resetKey={sessionKey} className="mb-1.5 p-0">
          <Suspense fallback={null}>
            <PasteChips pastes={visiblePastes} onRemove={removePaste} onConvert={convertToText} />
          </Suspense>
        </SlotBoundary>
      )}
      <div className="relative">
        {menuOpen ? (
          <SlotBoundary resetKey={sessionKey} className={MENTION_ERROR_CLASS}>
            <Suspense fallback={null}>
              <SlashMenu
                id={menuId}
                entries={matches}
                activeIndex={menuIndex}
                onActiveIndexChange={setActiveIndex}
                onSelect={pickEntry}
              />
            </Suspense>
          </SlotBoundary>
        ) : null}
        {mentionOpen && projectFiles !== null ? (
          <SlotBoundary resetKey={sessionKey} className={MENTION_ERROR_CLASS}>
            <Suspense fallback={null}>
              <FileMentionMenu
                id={mentionId}
                state={projectFiles}
                matches={mentionMatches}
                total={mentionTotal}
                activeIndex={mentionActive}
                onActiveIndexChange={setMentionIndex}
                onSelect={pickMention}
              />
            </Suspense>
          </SlotBoundary>
        ) : null}
        <Textarea
          id={inputId}
          ref={inputRef}
          value={text}
          aria-label={t('composer.label')}
          aria-describedby={describedBy.length === 0 ? undefined : describedBy.join(' ')}
          aria-invalid={tooLong}
          aria-haspopup="listbox"
          aria-autocomplete="list"
          aria-controls={menuOpen ? menuId : mentionOpen ? mentionId : undefined}
          aria-activedescendant={
            menuOpen
              ? commandOptionId(menuId, menuIndex)
              : mentionOpen && mentionMatches.length > 0
                ? commandOptionId(mentionId, mentionActive)
                : undefined
          }
          placeholder={placeholder}
          rows={1}
          data-side={sideMode ? 'true' : undefined}
          className={cn(
            'max-h-60 min-h-9 resize-none',
            suggestion !== null && 'pr-12',
            sideMode && 'border-side-question bg-side-question-surface border-dashed',
          )}
          onChange={(event) => {
            changeText(event.target.value);
            updateCaret(event.target);
          }}
          onSelect={(event) => {
            updateCaret(event.currentTarget);
          }}
          onKeyUp={(event) => {
            updateCaret(event.currentTarget);
          }}
          onClick={(event) => {
            updateCaret(event.currentTarget);
          }}
          onBlur={() => {
            setMenuDismissed(true);
            setMentionDismissed(true);
          }}
          onFocus={() => {
            preloadComposerParts();
            setMenuDismissed(false);
            setMentionDismissed(false);
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
        {argumentHint === '' ? null : (
          <div
            aria-hidden
            data-slot="argument-hint"
            className="text-ui pointer-events-none absolute inset-0 overflow-hidden rounded-md border border-transparent px-2 py-1.5 break-words whitespace-pre-wrap"
          >
            <span className="invisible">{text}</span>
            <span className="text-muted-foreground/80">{argumentHint}</span>
          </div>
        )}
        {suggestion === null ? null : (
          <Kbd aria-hidden className="absolute top-1.5 right-2">
            {t('common.keys.tab')}
          </Kbd>
        )}
        {dragging ? (
          <div
            aria-hidden
            data-slot="drop-target"
            className="border-ring bg-background/85 text-muted-foreground pointer-events-none absolute inset-0 flex items-center justify-center gap-1.5 rounded-md border-2 border-dashed text-xs"
          >
            <FilePlusIcon className="size-4" />
            {t('composer.attachments.drop')}
          </div>
        ) : null}
      </div>
      <span id={menuHintId} className="sr-only">
        {menuOpen ? t('composer.slash.menuHint') : mentionOpen ? t('composer.mention.menuHint') : null}
      </span>
      {suggestion === null ? null : (
        <span id={suggestionId} className="sr-only">
          {t('composer.suggestion.hint')}
        </span>
      )}
      {argumentHint === '' ? null : (
        <span id={argumentId} className="sr-only">
          {t('composer.slash.argumentHint', { hint: argumentHint })}
        </span>
      )}
      {tooLong ? (
        <p role="alert" className="text-destructive mt-1 text-2xs">
          {t('composer.tooLong', { max: limit })}
        </p>
      ) : null}
      {slashError === null ? null : (
        <p role="alert" data-slot="slash-error" className="text-destructive mt-1 text-2xs">
          {t(slashError.key, slashError.params)}
        </p>
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        <div
          role="group"
          aria-label={t('composer.toolbar')}
          className="flex min-w-0 flex-wrap items-center gap-0.5"
        >
          {canAttach && !sideMode ? (
            <>
              <IconButton
                label={t('composer.attachments.add')}
                data-action="attach"
                onClick={() => {
                  fileInputRef.current?.click();
                }}
              >
                <PaperclipIcon aria-hidden />
              </IconButton>
              <input
                ref={fileInputRef}
                // V3-12: a form field needs an id or a name (DevTools issue), even a hidden one.
                id={`${inputId}-files`}
                type="file"
                multiple
                hidden
                tabIndex={-1}
                aria-hidden
                data-slot="attach-input"
                onChange={(event) => {
                  attachFiles({ files: Array.from(event.target.files ?? []), folders: 0 }, false);
                  event.target.value = '';
                }}
              />
            </>
          ) : null}
          <ModePicker sessionKey={sessionKey} inputRef={inputRef} cycleBlocked={menuOpen || mentionOpen} />
          <ModelPicker
            sessionKey={sessionKey}
            open={picker.open}
            section={picker.section}
            inputRef={inputRef}
            onOpenChange={onPickerOpenChange}
            onCloseAutoFocus={onPickerCloseAutoFocus}
          />
          <ContextGauge
            sessionKey={sessionKey}
            compactDisabled={handoffPending || setupRunning}
            onCompact={compactNow}
          />
        </div>
        {/* One right-aligned group: when the footer wraps (narrow window, V2-11) the send buttons
            stay on the right instead of starting the second line on the left. */}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
          {online ? null : <span className="text-warning text-2xs">{t('composer.notConnected')}</span>}
          <UploadsNote
            busy={busyUploads}
            failed={failedUploads}
            tooMany={tooManyAttachments}
            tooLarge={overTotal.size > 0}
          />
          {sendLength > limit * COUNTER_FROM ? (
            <span
              data-slot="composer-counter"
              className={cn('text-2xs tabular-nums', tooLong ? 'text-destructive' : 'text-muted-foreground')}
            >
              {t('composer.counter', { count: sendLength, max: limit })}
            </span>
          ) : null}
          {/* Left of the send buttons: appearing while the user types never moves them (R2W-01). */}
          {pendingTarget === null ? null : (
            <Button
              variant="outline"
              size="sm"
              data-action="answer"
              disabled={!canAnswer}
              onClick={() => {
                submitAndFocus('answer');
              }}
            >
              <ReplyIcon aria-hidden />
              {answerLabel(pendingTarget)}
            </Button>
          )}
          {/* WP-65 §1.5: only while a Bash call or subagent runs in the foreground (+ Ctrl+B). */}
          {working ? (
            <SlotBoundary resetKey={sessionKey} fallback={() => null}>
              <Suspense fallback={null}>
                <BackgroundAll sessionKey={sessionKey} composerRef={rootRef} online={online} />
              </Suspense>
            </SlotBoundary>
          ) : null}
          {working ? (
            <Button
              variant="outline"
              size="sm"
              data-action="stop"
              title={t('composer.stopHint')}
              disabled={!online}
              onClick={() => {
                focusField();
                stop();
              }}
            >
              <SquareIcon aria-hidden className="fill-current" />
              {t('composer.stop')}
            </Button>
          ) : null}
          {working && answerTarget === null && !commandDraft && !sideMode && !laterAvailable ? (
            <Button
              variant="outline"
              size="sm"
              data-action="send-now"
              title={t('composer.sendNowHint')}
              disabled={!canSend}
              onClick={() => {
                submitAndFocus('now');
              }}
            >
              <ZapIcon aria-hidden />
              {t('composer.sendNow')}
            </Button>
          ) : null}
          {/* WP-66: side question for one message (also while Claude works); Esc leaves it. */}
          {entryId === null ? null : (
            <IconButton
              label={t('composer.side.toggle')}
              data-action="side-question"
              aria-pressed={sideMode}
              className={cn(sideMode && 'bg-side-question-surface text-side-question')}
              onClick={() => {
                // A side question is never sent later.
                if (!sideMode) closeLater();
                setSideMode(!sideMode);
                focusField();
              }}
            >
              <MessageCircleQuestionIcon aria-hidden />
            </IconButton>
          )}
          <SendButton
            label={sendLabel}
            canSend={canSend}
            sending={sending > 0}
            offerMessage={answerTarget !== null}
            offerNow={working && !commandDraft}
            laterAvailable={laterAvailable}
            menuDisabled={laterAvailable ? !online || handoffPending : !canSend}
            popoverOpen={guard !== null || later !== null}
            guardOpenRef={guardOpenRef}
            onPopoverClose={() => {
              closeGuard();
              closeLater();
            }}
            onSend={() => {
              submitAndFocus('primary');
            }}
            onSubmit={submit}
            onLater={() => {
              openLater(null);
            }}
            focusField={focusField}
          >
            {later === null ? null : (
              <SendLaterPopover
                sessionKey={sessionKey}
                headingId={`${inputId}-send-later`}
                rootRef={rootRef}
                later={later}
                block={laterBlock}
                scheduledCount={laterCount}
                onSchedule={scheduleLater}
                onCancel={() => {
                  closeLater();
                  focusField();
                }}
                focusField={focusField}
              />
            )}
            {guard === null ? null : (
              <SendGuardPopover
                sessionKey={sessionKey}
                headingId={`${inputId}-text-questions-guard`}
                guard={guard}
                count={answersCount}
                tooLong={guardTooLong}
                onAnswersFirst={guardAnswersFirst}
                onSendAnyway={guardSendAnyway}
                onReview={guardReview}
                onArchive={guardArchive}
                focusField={focusField}
              />
            )}
          </SendButton>
        </div>
      </div>
      {helpMounted ? (
        <SlotBoundary resetKey={sessionKey} className="fixed inset-x-0 top-16 z-50">
          <Suspense fallback={null}>
            <HelpDialog
              open={helpOpen}
              onOpenChange={setHelpOpen}
              entries={entries}
              terminal={[...terminal].sort()}
              hasCatalog={hasCatalog}
              textQuestions={textQuestionsOn}
              returnFocus={focusField}
            />
          </Suspense>
        </SlotBoundary>
      ) : null}
    </div>
  );
});
