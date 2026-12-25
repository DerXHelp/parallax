import {
  ArchiveIcon,
  ChevronDownIcon,
  CircleDotIcon,
  ClockIcon,
  CornerDownRightIcon,
  FilePlusIcon,
  GitBranchIcon,
  MessageCircleQuestionIcon,
  PaperclipIcon,
  ReplyIcon,
  SendHorizontalIcon,
  SquareIcon,
  SquareTerminalIcon,
  TerminalIcon,
  TimerOffIcon,
  ZapIcon,
} from 'lucide-react';
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import {
  LIMITS,
  LOCAL_HOST_ID,
  parseSessionKey,
  type DecisionId,
  type PermissionMode,
  type PromptPriority,
} from '@shared/common';
import type { EntryId } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import type { Decision, LaterPromptView, ModelOption, SlashCommandInfo, WorktreeSetup } from '@shared/model';
import { isRemoteAllowedCommand } from '@shared/protocol';
import type { ScheduleRunStopped } from '@shared/schedules';
import type { RunState } from '@shared/status';
import type { TextQuestion } from '@shared/text-questions';
import { useFormat, useT, type t as translateFn } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { feedbackOverhead } from '@web/lib/plan-feedback';
import { transferFiles, type IncomingFiles } from '@web/lib/transfer-files';
import { isHandoffPending, openExternalConsole, useHandoffPending } from '@web/shell/navigation/handoff';
import { continueInTerminal } from '@web/shell/navigation/session-actions';
import { reportOwnAction } from '@web/shell/own-actions';
import { useShellRequestHandler } from '@web/shell/requests';
import { useEscapeHandler } from '@web/shell/shortcuts';
import { SlotBoundary } from '@web/shell/SlotBoundary';
import { focusTextQuestion } from '@web/shell/text-question-focus';
import { followTranscript } from '@web/shell/transcript-follow';
import { errorPayloadOf } from '@web/state/connection';
import { useSessionCapabilities } from '@web/state/host-platform';
import { useHostLevel, useSessionFeature, useTerminalAvailable } from '@web/state/hosts';
import {
  sendCommand,
  useDecisions,
  useSessionConnectionStatus,
  useSessionSelector,
  useSummarySelector,
} from '@web/state/hooks';
import { showErrorNotice, showTextNotice } from '@web/state/notices';
import { reportTyping } from '@web/state/presence';
import { useSettings } from '@web/state/settings';
import { Alert } from '@web/ui/alert';
import { Button } from '@web/ui/button';
import { commandOptionId, handleCommandKey } from '@web/ui/command-list';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@web/ui/dropdown-menu';
import { IconButton } from '@web/ui/icon-button';
import { Kbd } from '@web/ui/kbd';
import { Popover, PopoverAnchor, PopoverContent } from '@web/ui/popover';
import { Spinner } from '@web/ui/spinner';
import { Textarea } from '@web/ui/textarea';
import { DecisionArmDelayContext } from '../decisions/components/card-shell';
import { requesterText } from '../decisions/components/RequesterLabel';
import { respondToDecision } from '../decisions/lib/respond';
import { usePlanFeedbackSection } from '../decisions/lib/revise';
import {
  getPlanAnnotations,
  planAnnotationsSaving,
  whenPlanAnnotationsSaved,
} from '../decisions/state/annotations';
import {
  markLocalResolution,
  pickDisplayedDecision,
  useSelectedDecisionId,
} from '../decisions/state/bar-store';
import { ContextGauge } from './ContextGauge';
import {
  answerFromText,
  interruptSession,
  isSingleQuestion,
  sendPromptResult,
  textLimit,
  type ComposerDecision,
} from './lib/commands';
import {
  applyMention,
  indexPaths,
  matchPaths,
  mentionAt,
  mentionMenuId,
  type ProjectFilesState,
} from './lib/mentions';
import type { InlineError, NativeContext } from './lib/native';
import {
  activePastes,
  convertPaste,
  expandPastes,
  expandPrompt,
  insertAt,
  isLargePaste,
  lineCount,
  nextPasteId,
  normalizePastedText,
  pasteRefusal,
  removePasteToken,
  type DraftPaste,
} from './lib/pastes';
import { loadProjectFiles } from './lib/project-files';
import { mergeTakenPrompt, takeRefusal, type LaterWhen } from './lib/send-later';
import {
  applyMenuEntry,
  buildMenuEntries,
  classifySlash,
  menuMatches,
  NATIVE_WITHOUT_ARGUMENT,
  resolveEntry,
  sendsPrompt,
  slashQuery,
  takesArgument,
  terminalCommands,
  type MenuEntry,
  type NativeCommand,
  type SlashCatalog,
} from './lib/slash';
import {
  buildAnswerBlock,
  sendableAnswerCount,
  sendGuard,
  type SendGuardVariant,
  type SendKind,
} from './lib/text-question-answers';
import { lastTurnEnded, ownPromptSince, workOnlyInBackground } from './lib/turn';
import { ModelPicker, type ModelPickerSection } from './ModelPicker';
import { ModePicker } from './ModePicker';
import type { SendLaterBlock } from './SendLater';
import {
  addAttachmentFiles,
  addAttachmentRefs,
  attachmentsOverTotal,
  getAttachments,
  releaseAttachments,
  removeAttachment,
  restoreAttachments,
  takeAttachments,
  useAttachments,
} from './state/attachments';
import { useDraftSync } from './state/draft-sync';
import { clearDraft, getDraftInput, getPastes, setDraft, useDraftInput, usePastes } from './state/drafts';
import { useComposerFocusTarget } from '@web/shell/composer-focus';
import type { AutoCollapse } from './text-questions/TextQuestionsCard';
import {
  flushTextQuestionAnswers,
  getTextQuestionEntries,
  markTextQuestionsSending,
  markTextQuestionsSent,
  unmarkTextQuestionsSending,
  useTextQuestionEntries,
  useTextQuestionSync,
} from './text-questions/state';

/** `primary` = Enter / main button, `answer` = explicit "Send as answer" (decision not the Enter target). */
type Via = 'primary' | 'answer' | 'message' | 'now';

type TargetKind = 'permission' | 'question' | 'questions' | 'plan';

/** WP-159 §3.5: what the send guard held back – it goes out unchanged after "Send anyway". */
type GuardRequest =
  | { kind: 'message'; message: string; priority: PromptPriority }
  /** A slash command passed to Claude Code (`/compact`, a skill). */
  | { kind: 'command'; message: string; priority: PromptPriority }
  /** A native command that sends a prompt (`/plan <text>`): asked before the mode switches. */
  | { kind: 'native'; command: NativeCommand; args: string }
  | { kind: 'exit' };

interface GuardState {
  sessionKey: string;
  request: GuardRequest;
  variant: SendGuardVariant;
  busy: boolean;
  error: ErrorPayload | null;
}

/** WP-161: the popover "Send later" (`preset`: the rate-limit banner opened it with "after the reset"). */
interface LaterState {
  sessionKey: string;
  preset: 'afterReset' | null;
  /** `session.schedulePrompt` is on its way. */
  busy: boolean;
  error: ErrorPayload | null;
}

interface SendOptions {
  /** The send guard asked already (or must not, e.g. the answers themselves): no question. */
  bypassGuard?: boolean;
  /** A command passed to Claude Code: never mixed into the answers. */
  command?: boolean;
  /** WP-159: the "questions in text" whose answers this prompt carries. */
  textQuestionIds?: readonly string[];
  /** Only this text goes: the field (a command, a side question, an answer) and the attachments stay. */
  keepDraft?: boolean;
  /** The failure for the caller to show (the guard's popover); default a notice. */
  onError?: (error: ErrorPayload) => void;
}

const NO_TEXT_QUESTIONS: readonly TextQuestion[] = Object.freeze([]);

/** The counter appears from this share of the limit on. */
const COUNTER_FROM = 0.8;

const EMPTY_NAMES: readonly string[] = Object.freeze([]);
/** Between a draft and text appended from outside (`composerText`): a new paragraph. */
const PARAGRAPH = '\n\n';

/*
 * R5W-01 (start-chunk budget): the @ list and the paste chips are chunks of their own; the composer
 * keeps the keys, the filtering and the paste handling, so nothing waits for them. The first focus
 * of a composer field preloads both, so the first `@` or paste finds them loaded. Each renders in
 * its own `SlotBoundary` + `Suspense`: a chunk that cannot be loaded shows the small error card
 * there instead of taking the composer (an eager slot without a boundary) down.
 */
const loadMentionMenu = () => import('./FileMentionMenu');
const loadPasteChips = () => import('./PasteChips');
const FileMentionMenu = lazy(() => loadMentionMenu().then((module) => ({ default: module.FileMentionMenu })));
const PasteChips = lazy(() => loadPasteChips().then((module) => ({ default: module.PasteChips })));
/*
 * WP-65 (start-chunk budget): "Move all to background" (only while a Bash call or subagent runs;
 * preloaded with the parts above) and the `/help` dialog (opened by the user; mounted from its first
 * opening on so it closes with its animation and gives the focus back) are chunks of their own.
 */
const loadBackgroundAll = () => import('./BackgroundAll');
const BackgroundAll = lazy(() => loadBackgroundAll().then((module) => ({ default: module.BackgroundAll })));
const HelpDialog = lazy(() => import('./HelpDialog').then((module) => ({ default: module.HelpDialog })));
/*
 * WP-66 (start-chunk budget, makes room for side questions): the attachment chips (only with
 * attachments), the slash menu (only while it is open; preloaded with the parts above), the
 * rate-limit banner (only while a limit date is known) and the native slash commands (`lib/native`,
 * loaded on the first one – also the side-question command) are chunks of their own.
 */
const loadAttachmentChips = () => import('./AttachmentChips');
const loadSlashMenu = () => import('./SlashMenu');
const AttachmentChips = lazy(() =>
  loadAttachmentChips().then((module) => ({ default: module.AttachmentChips })),
);
const SlashMenu = lazy(() => loadSlashMenu().then((module) => ({ default: module.SlashMenu })));
const RateLimitBanner = lazy(() =>
  import('./RateLimitBanner').then((module) => ({ default: module.RateLimitBanner })),
);
const loadNative = () => import('./lib/native');
/*
 * WP-159 (start-chunk budget): the card "Questions in text" (only while the session has some) and the
 * content of the send guard (only while it asks) are chunks of their own, preloaded once a session
 * shows the card.
 */
const loadTextQuestionsCard = () => import('./text-questions/TextQuestionsCard');
const loadSendGuard = () => import('./text-questions/SendGuard');
const TextQuestionsCard = lazy(() =>
  loadTextQuestionsCard().then((module) => ({ default: module.TextQuestionsCard })),
);
const SendGuardContent = lazy(() => loadSendGuard().then((module) => ({ default: module.SendGuardContent })));
/*
 * WP-161 (start chunks): the bar of the messages scheduled for later (only while the session has some)
 * and the content of "Send later" (only while it is open; preloaded when the send menu opens) are chunks
 * of their own.
 */
const loadSendLater = () => import('./SendLater');
const SendLaterContent = lazy(() => loadSendLater().then((module) => ({ default: module.SendLaterContent })));
const LaterPromptsBar = lazy(() =>
  import('./LaterPromptsBar').then((module) => ({ default: module.LaterPromptsBar })),
);
/** The error card of the @ list stands where the list would (above the field). */
const MENTION_ERROR_CLASS = 'bg-popover absolute inset-x-0 bottom-full z-20 mb-1 rounded-md border shadow-lg';

let partsPreloaded = false;

/** Preload only; a failure shows up when the part renders (`lazy` loads again). */
function preloadComposerParts(): void {
  if (partsPreloaded) return;
  partsPreloaded = true;
  loadMentionMenu().catch(() => undefined);
  loadPasteChips().catch(() => undefined);
  loadBackgroundAll().catch(() => undefined);
  loadAttachmentChips().catch(() => undefined);
  loadSlashMenu().catch(() => undefined);
  loadNative().catch(() => undefined);
}

/** DOM id of the slash menu of a composer (the field's `aria-controls`; SlashMenu renders it). */
function slashMenuId(inputId: string): string {
  return `${inputId}-slash`;
}

/** Monotonic time of the arm delay; only read in effects and event handlers, never while rendering. */
function monotonicNow(): number {
  return performance.now();
}

function isWorking(runState: RunState | null): boolean {
  return runState === 'working' || runState === 'starting';
}

/** WP-110: the open decision the composer may answer (never an elicitation – that is a form). */
function composerTarget(decision: Decision | null): ComposerDecision | null {
  return decision !== null && decision.state === 'open' && decision.kind !== 'elicitation' ? decision : null;
}

function targetKind(decision: ComposerDecision): TargetKind {
  if (decision.kind === 'question') return isSingleQuestion(decision) ? 'question' : 'questions';
  return decision.kind;
}

/** Hint above the field: `target` = Enter answers it, `pending` = it is open, Enter sends a message. */
function decisionHint(
  decision: ComposerDecision,
  variant: 'target' | 'pending',
  t: typeof translateFn,
): string {
  const requester = requesterText(decision.requester, t);
  switch (decision.kind) {
    case 'permission':
      return t(`composer.${variant}.permission`, {
        tool: decision.displayName ?? decision.toolName,
        requester,
      });
    case 'question':
      return isSingleQuestion(decision)
        ? t(`composer.${variant}.question`, { requester })
        : t(`composer.${variant}.questions`, { requester });
    case 'plan':
      return t(`composer.${variant}.plan`, { version: decision.version });
  }
}

function hasFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer.types).includes('Files');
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
 *   mounted later) and show a notice. While "Open in external console" is on its way (here or from
 *   a session menu, `shell/navigation/handoff.ts`) nothing is sent – the text stays (WP41-07).
 * - WP-159 (ADR-312, only with `HostState.features.textQuestions` and the setting
 *   `textQuestionDetection`): the card "Questions in text" above the field (`text-questions/`, a lazy
 *   chunk). Written answers go with the next message (WP-166, ADR-328): the answer block
 *   (`lib/text-question-answers.ts`) with `textQuestionIds`, the text of the field as "Also"; with an
 *   empty field Enter or Send sends just the answers, ↑ goes to the card. Sent from the card, a
 *   command, a side question or a decision answer stays in the field. Open questions never hold
 *   anything back; the send guard (a popover at the send button) asks only when written answers would
 *   be lost: before a passed slash command, `/plan <text>` (before the mode switches) and `/exit` (also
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
 */
export const Composer = memo(function Composer({ sessionKey }: { sessionKey: string }) {
  const archived = useSummarySelector<boolean>(sessionKey, (s) => s.archived, false);
  const external = useSummarySelector<boolean>(sessionKey, (s) => s.external !== null, false);
  if (archived) return <ComposerDisabled reason="archived" />;
  if (external) return <ComposerDisabled reason="external" />;
  return <ComposerEditor sessionKey={sessionKey} />;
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

interface PickerState {
  open: boolean;
  section: ModelPickerSection;
}

const PICKER_CLOSED: PickerState = { open: false, section: 'all' };

const ComposerEditor = memo(function ComposerEditor({ sessionKey }: { sessionKey: string }) {
  const t = useT();
  const text = useDraftInput(sessionKey);
  const pastes = usePastes(sessionKey);
  // WP-77 (ADR-210): the draft in step with the server and the other windows.
  useDraftSync(sessionKey);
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
  const modelSetting = useSummarySelector<string | null>(sessionKey, (s) => s.modelSetting, null);
  const claudeModel = useSummarySelector<string | null>(sessionKey, (s) => s.claudeModel, null);
  const fastMode = useSummarySelector<boolean | null>(sessionKey, (s) => s.fastMode, null);
  const permissionMode = useSummarySelector<PermissionMode | null>(sessionKey, (s) => s.permissionMode, null);
  const models = useSessionSelector<readonly ModelOption[] | null>(sessionKey, (v) => v.detail.models, null);
  const commands = useSessionSelector<readonly SlashCommandInfo[] | null>(
    sessionKey,
    (v) => v.detail.commands,
    null,
  );
  const slashCommands = useSessionSelector(
    sessionKey,
    (v) => v.detail.init?.slashCommands ?? EMPTY_NAMES,
    EMPTY_NAMES,
  );
  const terminalSlashCommands = useSessionSelector(
    sessionKey,
    (v) => v.detail.init?.terminalSlashCommands ?? EMPTY_NAMES,
    EMPTY_NAMES,
  );
  const promptSuggestion = useSessionSelector<string | null>(
    sessionKey,
    (v) => v.detail.promptSuggestion,
    null,
  );
  const attachments = useAttachments(sessionKey);
  // Only while a limit date is known the (lazy) banner can show anything (lib/rate-limit.ts).
  const rateLimited = useSummarySelector<boolean>(
    sessionKey,
    (s) => s.status.rateLimitedUntil !== null,
    false,
  );
  const decisions = useDecisions(sessionKey);
  const selectedId = useSelectedDecisionId(sessionKey);
  const displayed = pickDisplayedDecision(decisions, selectedId);
  const target = composerTarget(displayed);
  const targetId = target?.id ?? null;
  // WP-93: the plan's annotations go along with the text and take their part of the feedback limit.
  const planOverhead = feedbackOverhead(usePlanFeedbackSection(target?.kind === 'plan' ? target : null), t);
  const online = useSessionConnectionStatus(sessionKey) === 'open';
  const armDelayMs = useContext(DecisionArmDelayContext);
  const rootRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** When the composer first saw the current target (arm delay, like the cards). */
  const shownRef = useRef<{ id: DecisionId; at: number } | null>(null);
  /** Caret to set after a programmatic draft change (menu pick, suggestion). */
  const pendingCaretRef = useRef<number | null>(null);
  /** The model picker was opened by `/model` or `/effort`: the focus returns to the field. */
  const pickerFromSlashRef = useRef(false);
  /** WP-159: the send guard was closed with Escape – the focus returns to the field. */
  const guardEscapeRef = useRef(false);
  /** The decision Enter answers – fixed when the draft begins (R2W-01). */
  const [lockedId, setLockedId] = useState<DecisionId | null>(null);
  const [sending, setSending] = useState(0);
  const [caret, setCaret] = useState(0);
  const [menuQuery, setMenuQuery] = useState<string | null>(null);
  const [menuDismissed, setMenuDismissed] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [picker, setPicker] = useState<PickerState>(PICKER_CLOSED);
  const [helpOpen, setHelpOpen] = useState(false);
  /** The lazy help dialog stays mounted after its first opening (closing animation, focus return). */
  const [helpMounted, setHelpMounted] = useState(false);
  const [terminalHint, setTerminalHint] = useState<string | null>(null);
  /** WP41-07: "Open in external console" is on its way (from here or a session menu) – send nothing. */
  const handoffPending = useHandoffPending(sessionKey);
  /** WP-105/106: where a terminal-only command can go – the embedded terminal, a console window. */
  const terminalAvailable = useTerminalAvailable(sessionKey);
  const externalConsole = useSessionCapabilities(sessionKey).externalConsole;
  const [slashError, setSlashError] = useState<InlineError | null>(null);
  const [dragging, setDragging] = useState(false);
  /** @ picker: the `@` index of the current opening, its file list, dismissal, query and active row. */
  const [mentionOpening, setMentionOpening] = useState<number | null>(null);
  const [projectFiles, setProjectFiles] = useState<ProjectFilesState | null>(null);
  const [mentionDismissed, setMentionDismissed] = useState(false);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  /** WP-66: the session whose field is in side mode (one question, then off again); null = none. */
  const [sideFor, setSideFor] = useState<string | null>(null);
  const sideMode = sideFor === sessionKey;
  /** WP-114: the worktree is being created / its setup runs – the server answers SESSION_BUSY meanwhile. */
  const setupState = useSummarySelector<WorktreeSetup['state'] | null>(
    sessionKey,
    (s) => s.worktreeSetup?.state ?? null,
    null,
  );
  const setupRunning = setupState === 'creating' || setupState === 'setup';
  /** A turn runs: queue mode, "Send now", Stop. Not while only background tasks work (B18, ADR-159). */
  const working = isWorking(runState) && !(backgroundWork && turnEnded);
  // ---- WP-159: questions in text ----
  const textQuestionsFeature = useSessionFeature(sessionKey, 'textQuestions');
  const textQuestionsSetting = useSettings(parsedKey?.hostId ?? LOCAL_HOST_ID).textQuestionDetection;
  const textQuestionsOn = textQuestionsFeature && textQuestionsSetting;
  const serverTextQuestions = useSessionSelector<readonly TextQuestion[]>(
    sessionKey,
    (v) => v.detail.textQuestions,
    NO_TEXT_QUESTIONS,
  );
  const textQuestions = textQuestionsOn ? serverTextQuestions : NO_TEXT_QUESTIONS;
  useTextQuestionSync(sessionKey, textQuestions);
  const textEntries = useTextQuestionEntries(sessionKey, textQuestions);
  const textQuestionsShown = textEntries.length > 0;
  const openTextQuestions = textEntries.filter((q) => q.source === 'detected' && !q.dismissed).length;
  const [guardState, setGuardState] = useState<GuardState | null>(null);
  const guard = guardState?.sessionKey === sessionKey ? guardState : null;
  // ---- WP-161: send later, the messages scheduled for later, a run Parallax stopped ----
  const format = useFormat();
  const schedulesV2 = useSessionFeature(sessionKey, 'schedulesV2');
  const hostLevel = useHostLevel(parsedKey?.hostId);
  /** The computer keeps messages for later – another computer only at the level `manage`. */
  const canScheduleLater =
    schedulesV2 &&
    parsedKey !== null &&
    (hostLevel === 'local' || isRemoteAllowedCommand('session.schedulePrompt', hostLevel));
  const laterCount = useSessionSelector<number>(sessionKey, (v) => v.detail.laterPrompts.length, 0);
  const runStopped = useSummarySelector<ScheduleRunStopped | null>(
    sessionKey,
    (s) => s.scheduledRun?.stopped ?? null,
    null,
  );
  const stoppedAt = runStopped?.at ?? null;
  const continuedAfterStop = useSessionSelector<boolean>(
    sessionKey,
    (v) => stoppedAt !== null && ownPromptSince(v.items, stoppedAt),
    false,
  );
  const [laterState, setLaterState] = useState<LaterState | null>(null);
  const later = laterState?.sessionKey === sessionKey ? laterState : null;
  /** "Send later…" of the send menu: the popover opens once the menu has closed (`onCloseAutoFocus`). */
  const laterOpeningRef = useRef(false);
  /** "Send later" was closed with Escape – the focus returns to the field. */
  const laterEscapeRef = useRef(false);

  useEffect(() => {
    if (targetId !== null && shownRef.current?.id !== targetId) {
      shownRef.current = { id: targetId, at: monotonicNow() };
    }
  }, [targetId]);

  useLayoutEffect(() => {
    const position = pendingCaretRef.current;
    const field = textareaRef.current;
    if (position === null || field === null) return;
    pendingCaretRef.current = null;
    field.setSelectionRange(position, position);
  }, [text]);

  // WP41-07: a draft in a new field (remount – e.g. back from the external console, with a refused
  // prompt restored meanwhile) is continued at its end; Chrome leaves the caret at the start of a
  // textarea whose value React set on mount, and new text landed in front of the old one.
  useLayoutEffect(() => {
    const field = textareaRef.current;
    if (field === null || field.value === '') return;
    field.setSelectionRange(field.value.length, field.value.length);
  }, []);

  /** Shown for at least the arm delay – a decision appearing right before a key stroke is not taken. */
  const isArmed = (decision: Decision): boolean => {
    const shown = shownRef.current;
    return shown?.id === decision.id && monotonicNow() - shown.at >= armDelayMs;
  };

  // Enter answers the target only when the draft was begun for it. An empty field shows what the
  // first key stroke will fix (the main agent's decision), so placeholder and hint fit.
  // Side mode (WP-66) never answers a decision: Enter asks the side question.
  const enterAnswers =
    !sideMode &&
    target !== null &&
    (lockedId === target.id || (text === '' && target.requester.kind === 'main'));
  const answerTarget = enterAnswers ? target : null;
  const pendingTarget = target !== null && !enterAnswers && !sideMode ? target : null;

  // ---- slash commands ----
  const describeNative = useCallback(
    (command: NativeCommand) => ({
      description: t(`composer.slash.native.${command}`),
      argumentHint: takesArgument(command) ? t(`composer.slash.nativeArguments.${command}`) : '',
    }),
    [t],
  );
  const entries = useMemo(() => {
    const catalog: SlashCatalog = { commands, slashCommands, terminalSlashCommands };
    return buildMenuEntries(catalog, describeNative);
  }, [commands, slashCommands, terminalSlashCommands, describeNative]);
  const terminal = useMemo(() => terminalCommands(terminalSlashCommands), [terminalSlashCommands]);
  const query = answerTarget === null && !sideMode ? slashQuery(text, caret) : null;
  if (query !== menuQuery) {
    // A new command word: the menu opens again with its first match active.
    setMenuQuery(query);
    setActiveIndex(0);
    setMenuDismissed(false);
  }
  // A fully typed terminal-only command closes the menu: Enter shows its hint (V3-02).
  const matches = useMemo(
    () => (query === null ? [] : menuMatches(entries, query, terminal)),
    [entries, query, terminal],
  );
  const menuOpen = query !== null && !menuDismissed && matches.length > 0;
  const menuIndex = Math.min(activeIndex, matches.length - 1);
  const activeEntry = menuOpen ? (matches[menuIndex] ?? null) : null;

  // ---- @ file picker (ADR-151) ----
  // Only primitives leave this block (the React compiler keeps the memo below).
  const mentionFound =
    answerTarget === null && query === null && entryId !== null && !sideMode ? mentionAt(text, caret) : null;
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

  // ---- paste chips (ADR-146) ----
  const visiblePastes = useMemo(() => activePastes(text, pastes), [text, pastes]);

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

  // ---- attachments ----
  const busyUploads = attachments.some((a) => a.status === 'preparing' || a.status === 'uploading');
  const failedUploads = attachments.some((a) => a.status === 'error');
  const readyUploads = attachments.filter((a) => a.status === 'done').length;
  // ADR-125: together over `LIMITS.attachmentsTotalBytes` – the chips say which ones.
  const overTotal = useMemo(() => attachmentsOverTotal(attachments), [attachments]);
  const attachmentsBlocked = busyUploads || failedUploads || overTotal.size > 0;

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

  // ---- WP-159: what would be sent with the answers of the card now ----
  const answersKeepDraft = sideMode || answerTarget !== null || draftAction !== null;
  const answersFree = answersKeepDraft ? '' : value;
  const answersBlock = useMemo(
    () => (textQuestionsShown ? buildAnswerBlock(textEntries, answersFree, t) : null),
    [textQuestionsShown, textEntries, answersFree, t],
  );
  const answersLength = useMemo(
    () => (answersBlock === null ? 0 : expandPrompt(answersBlock.text, pastes).text.length),
    [answersBlock, pastes],
  );
  const answersTooLong = answersLength > LIMITS.promptChars;
  const answersSend = {
    disabled:
      !online ||
      handoffPending ||
      setupRunning ||
      answersBlock === null ||
      answersTooLong ||
      (!answersKeepDraft && attachmentsBlocked),
    hint: answersTooLong
      ? t('composer.textQuestions.tooLong', { max: LIMITS.promptChars, length: answersLength })
      : null,
  };
  // The answers go with a message; an empty field sends just them (not while it is about something else).
  const answersGoAlong = answersBlock !== null && !answersKeepDraft;
  if (answersGoAlong && value === '' && !answersSend.disabled) canSend = true;
  const answersCount = useMemo(() => sendableAnswerCount(textEntries), [textEntries]);
  const autoCollapse: AutoCollapse = decisions.some((decision) => decision.state === 'open')
    ? 'decision'
    : working
      ? 'working'
      : null;
  let guardTooLong: string | null = null;
  if (guard?.variant === 'command') {
    // "Send answers first" sends them alone.
    const block = buildAnswerBlock(textEntries, '', t);
    const length = block?.text.length ?? 0;
    if (length > LIMITS.promptChars) {
      guardTooLong = t('composer.textQuestions.tooLong', { max: LIMITS.promptChars, length });
    }
  }

  useEffect(() => {
    if (!textQuestionsShown) return;
    loadTextQuestionsCard().catch(() => undefined);
    loadSendGuard().catch(() => undefined);
  }, [textQuestionsShown]);

  useComposerFocusTarget(sessionKey, (decisionId) => {
    // "Keep planning" chose the decision explicitly: Enter answers it.
    if (decisionId !== null) setLockedId(decisionId);
    textareaRef.current?.focus();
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
      stop();
      return true;
    },
    working,
    { scopeRef: rootRef },
  );

  /** Sets the field text (and, when given, the kept pastes); `nextCaret` after a programmatic change. */
  const changeText = (next: string, nextCaret?: number, nextPastes?: readonly DraftPaste[]) => {
    if (getDraftInput(sessionKey) === '' && next !== '') {
      // The draft begins: fix its Enter target (an explicit choice for the same decision stays).
      let lock: DecisionId | null = null;
      if (
        target !== null &&
        (lockedId === target.id || (target.requester.kind === 'main' && isArmed(target)))
      ) {
        lock = target.id;
      }
      setLockedId(lock);
    } else if (next === '') {
      setLockedId(null);
    }
    if (nextCaret !== undefined) {
      pendingCaretRef.current = nextCaret;
      setCaret(nextCaret);
    }
    setSlashError(null);
    setTerminalHint(null);
    setDraft(sessionKey, next, nextPastes);
    reportTyping();
  };

  const restoreDraft = (previous: string, lock: DecisionId | null, previousPastes: readonly DraftPaste[]) => {
    if (getDraftInput(sessionKey) !== '') return;
    // WP41-07: the caret goes to the end of the text that comes back (a field mounted later does
    // the same in its mount effect).
    if (previous !== '') pendingCaretRef.current = previous.length;
    setDraft(sessionKey, previous, previousPastes);
    setLockedId(lock);
  };

  /** Images that keep a prompt from going out now (busy, failed, together too large – ADR-125). */
  const attachmentsHold = (): boolean => {
    const current = getAttachments(sessionKey);
    return current.some((a) => a.status !== 'done') || attachmentsOverTotal(current).size > 0;
  };

  /** WP-159: the questions in text as this window shows them right now. */
  const currentTextEntries = () => getTextQuestionEntries(sessionKey, textQuestions);

  /** WP-159: the send guard asks first (popover at the send button). */
  const openGuard = (request: GuardRequest, variant: SendGuardVariant) => {
    setLaterState(null);
    setGuardState({ sessionKey, request, variant, busy: false, error: null });
  };

  /**
   * WP-159 §3.5: true when the guard asks before `request` goes out (the caller stops); a command or
   * `/exit` is never combined with the answers.
   */
  const askGuard = (request: GuardRequest, kind: SendKind): boolean => {
    if (!textQuestionsOn) return false;
    const decision = sendGuard(sendableAnswerCount(currentTextEntries()), kind);
    if (decision.action !== 'ask') return false;
    openGuard(request, decision.variant);
    return true;
  };

  /**
   * Sends text (+ the finished attachments) as a prompt – paste tokens replaced, their texts in
   * `pastes` (ADR-146); a text that starts with `/` only because of a paste never goes as a command
   * (R5W-03, `expandPrompt`). Restores text, pastes and attachments when it fails. WP-159: the send
   * guard comes first (unless `bypassGuard`) – written answers and a message go together as one
   * message; when answers would be lost it asks and nothing is sent yet. A sent prompt is an own action.
   */
  const sendMessage = (
    message: string,
    priority: PromptPriority,
    options: SendOptions = {},
  ): Promise<boolean> => {
    const keepDraft = options.keepDraft === true;
    const ready = keepDraft ? [] : getAttachments(sessionKey).filter((a) => a.status === 'done');
    const previousPastes = getPastes(sessionKey);
    const expanded = expandPrompt(message, previousPastes);
    if (
      !online ||
      isHandoffPending(sessionKey) ||
      (!keepDraft && attachmentsHold()) ||
      (expanded.text === '' && ready.length === 0) ||
      expanded.text.length > LIMITS.promptChars
    ) {
      return Promise.resolve(false);
    }
    if (options.bypassGuard !== true && textQuestionsOn) {
      const textEntriesNow = currentTextEntries();
      const command = options.command === true;
      const decision = sendGuard(sendableAnswerCount(textEntriesNow), command ? 'command' : 'message');
      const request: GuardRequest = command
        ? { kind: 'command', message, priority }
        : { kind: 'message', message, priority };
      if (decision.action === 'combine') {
        const block = buildAnswerBlock(textEntriesNow, message, t);
        if (block !== null && expandPrompt(block.text, previousPastes).text.length <= LIMITS.promptChars) {
          return sendMessage(block.text, priority, {
            ...options,
            bypassGuard: true,
            textQuestionIds: block.ids,
          });
        }
        // Together too long: the guard says so.
        openGuard(request, 'tooLong');
        return Promise.resolve(false);
      }
      if (decision.action === 'ask') {
        openGuard(request, decision.variant);
        return Promise.resolve(false);
      }
    }
    const textQuestionIds = options.textQuestionIds ?? [];
    const previous = getDraftInput(sessionKey).trim();
    if (!keepDraft) {
      clearDraft(sessionKey);
      setLockedId(null);
    }
    // V2-06: the own message (and Claude's answer) must appear in view, even when scrolled up.
    followTranscript(sessionKey);
    const taken = keepDraft ? null : takeAttachments(sessionKey);
    const blobIds = ready.flatMap((a) => (a.ref === null ? [] : [a.ref.blobId]));
    if (priority === 'now') {
      // "Send now" cancels the main agent's open decisions (WP-13 §3.4).
      markLocalResolution(
        decisions.filter((d) => d.state === 'open' && d.requester.kind === 'main').map((d) => d.id),
      );
    }
    if (textQuestionIds.length > 0) {
      // The server keeps the answers too (other windows); "sent (queued)" shows at once.
      flushTextQuestionAnswers(sessionKey);
      markTextQuestionsSending(sessionKey, textQuestionIds);
    }
    setSending((count) => count + 1);
    return sendPromptResult(
      sessionKey,
      expanded.text,
      priority,
      blobIds,
      expanded.pastes,
      textQuestionIds,
    ).then((result) => {
      setSending((count) => count - 1);
      if (result.ok) {
        if (taken !== null) releaseAttachments(taken);
        if (textQuestionIds.length > 0) {
          markTextQuestionsSent(sessionKey, textQuestionIds, result.messageUuid);
        }
        reportOwnAction(sessionKey, 'message');
        return true;
      }
      if (textQuestionIds.length > 0) unmarkTextQuestionsSending(sessionKey, textQuestionIds);
      if (taken !== null) {
        restoreDraft(previous, null, previousPastes);
        restoreAttachments(sessionKey, taken);
      }
      if (options.onError === undefined) {
        showErrorNotice(result.error, { sessionKey, id: `composer.send.${sessionKey}` });
      } else {
        options.onError(result.error);
      }
      return false;
    });
  };

  const openPicker = (section: ModelPickerSection) => {
    pickerFromSlashRef.current = true;
    setPicker({ open: true, section });
  };

  /**
   * Runs a command Parallax handles itself; the draft goes only when it worked (WP-37 §2). WP-159:
   * `/exit` (typed, `/quit` or from the menu) asks the send guard first – not while Claude works (the
   * command refuses then anyway); `/plan <text>` was asked in `submit`, its text goes without a second
   * question.
   */
  const runNative = (command: NativeCommand, args: string, bypassGuard = false) => {
    if (entryId === null) return;
    if (command === 'exit' && !bypassGuard && !working && askGuard({ kind: 'exit' }, 'exit')) return;
    const before = getDraftInput(sessionKey);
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
      sendText: (message) => sendMessage(message, 'next', { bypassGuard: true }),
      startSideMode: () => {
        setSideFor(sessionKey);
        textareaRef.current?.focus();
      },
      expandPastes: (message) => expandPastes(message, getPastes(sessionKey)).text,
      working,
    };
    setSlashError(null);
    setTerminalHint(null);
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
   * field empties and side mode ends at once; a failure brings both back with a notice.
   */
  const askSide = (message: string) => {
    if (entryId === null) return;
    const previousPastes = getPastes(sessionKey);
    const question = expandPastes(message, previousPastes).text.trim();
    if (question === '' || question.length > LIMITS.sideQuestionChars) return;
    clearDraft(sessionKey);
    setLockedId(null);
    setSideFor(null);
    followTranscript(sessionKey);
    setSending((count) => count + 1);
    void loadNative()
      .then((native) => native.sendSideQuestion(sessionKey, entryId, question))
      .catch(() => false)
      .then((ok) => {
        setSending((count) => count - 1);
        if (ok) return;
        restoreDraft(message, null, previousPastes);
        setSideFor(sessionKey);
      });
  };

  /**
   * WP-114: a text from outside (the review package, ADR-254) as a paste chip – whatever its size; its
   * token goes at the end of the draft (a new paragraph). False = refused (the notice says why) or
   * empty: the caller puts it in as text.
   */
  const appendAsPaste = (raw: string): boolean => {
    const pasted = normalizePastedText(raw);
    if (pasted.trim() === '') return false;
    const current = getDraftInput(sessionKey);
    const kept = getPastes(sessionKey);
    const refusal = pasteRefusal(current, kept, pasted);
    if (refusal !== null) {
      showTextNotice(
        refusal === 'count' ? 'composer.pastes.asTextCount' : 'composer.pastes.asTextSize',
        refusal === 'count' ? { max: LIMITS.pastesMax } : undefined,
        { sessionKey, id: `composer.paste.${sessionKey}` },
      );
      return false;
    }
    // The package is a message to Claude, not a side question.
    if (sideMode) setSideFor(null);
    const id = nextPasteId(kept);
    const token = t('composer.pastes.token', { id: String(id), count: lineCount(pasted) });
    const next = current.trim() === '' ? token : `${current.trimEnd()}${PARAGRAPH}${token}`;
    changeText(next, next.length, [...activePastes(current, kept), { id, token, text: pasted }]);
    return true;
  };

  // WP-66 „Zurückholen“: the text of a withdrawn waiting message (transcript) comes back here.
  useShellRequestHandler('composerText', (request) => {
    if (request.sessionKey !== sessionKey) return false;
    if (request.asPaste === true && appendAsPaste(request.text)) {
      textareaRef.current?.focus();
      return true;
    }
    const current = getDraftInput(sessionKey);
    const next = current.trim() === '' ? request.text : `${current.trimEnd()}\n\n${request.text}`;
    changeText(next, next.length);
    textareaRef.current?.focus();
    return true;
  });

  const submit = (via: Via) => {
    // WP41-07: the store, not the last render – an Enter right after the click is held as well.
    if (isHandoffPending(sessionKey)) return;
    // WP-114: nothing goes out while the worktree is being prepared (the draft stays).
    if (setupRunning) return;
    const message = getDraftInput(sessionKey).trim();
    let answer: Decision | null = null;
    if (via === 'primary' && target !== null && lockedId === target.id) answer = target;
    if (via === 'answer') {
      if (target === null || !isArmed(target)) return;
      answer = target;
    }
    if (!online) return;
    if (sideMode && via !== 'answer') {
      askSide(message);
      return;
    }
    if (answer !== null) {
      // An answer has no `pastes` field: the tokens are replaced by their texts.
      const previousPastes = getPastes(sessionKey);
      const answerText = expandPastes(message, previousPastes).text;
      if (answerText === '') return;
      const decision = answer;
      const send = () => {
        const response = answerFromText(
          decision,
          answerText,
          t,
          decision.kind === 'plan' ? getPlanAnnotations(decision) : undefined,
        );
        const tooLongNow =
          response.kind === 'plan' && response.response.behavior === 'revise'
            ? response.response.feedback.length > LIMITS.planFeedbackChars
            : answerText.length > textLimit(decision);
        if (tooLongNow) return;
        clearDraft(sessionKey);
        setLockedId(null);
        followTranscript(sessionKey);
        setSending((count) => count + 1);
        void respondToDecision(sessionKey, decision, response).then((ok) => {
          setSending((count) => count - 1);
          if (!ok) restoreDraft(message, decision.id, previousPastes);
        });
      };
      // WP-140 review: an annotation still on its way to the server is awaited first, so the
      // feedback and the record name the same annotations (after the timeout it is sent as shown).
      if (decision.kind === 'plan' && planAnnotationsSaving(decision)) {
        setSending((count) => count + 1);
        void whenPlanAnnotationsSaved(decision).then(() => {
          setSending((count) => count - 1);
          send();
        });
        return;
      }
      send();
      return;
    }
    const priority: PromptPriority = via === 'now' ? 'now' : 'next';
    if (message === '' && getAttachments(sessionKey).length === 0) {
      // WP-166: nothing in the field – the written answers go alone (nothing without any).
      if (answersGoAlong) sendAnswers(priority);
      return;
    }
    const action = message.startsWith('/') ? classifySlash(message, entries, terminal) : null;
    if (action?.kind === 'native') {
      // `/plan text` waits for the images like a message – no mode switch with the text left behind.
      if (sendsPrompt(action) && attachmentsHold()) return;
      // WP-159: the guard asks before the mode switches ("Review answers" leaves mode and text).
      if (
        sendsPrompt(action) &&
        askGuard({ kind: 'native', command: action.command, args: action.args }, 'command')
      ) {
        return;
      }
      runNative(action.command, action.args);
      return;
    }
    if (action?.kind === 'terminal') {
      setSlashError(null);
      setTerminalHint(action.name);
      return;
    }
    if (action?.kind === 'pass') {
      void sendMessage(action.text, priority, { command: true });
      return;
    }
    void sendMessage(message, priority);
  };

  // ---- WP-159: sending from the card and the guard's choices ----

  /**
   * The free text that goes along as "Also": the field – unless it holds a command, a side question
   * or the answer to a decision; those stay in the field (and the attachments with them).
   */
  const answersFreeText = (): { text: string; keepDraft: boolean } => {
    const draft = getDraftInput(sessionKey).trim();
    if (sideMode || answerTarget !== null) return { text: '', keepDraft: true };
    if (draft.startsWith('/') && classifySlash(draft, entries, terminal) !== null) {
      return { text: '', keepDraft: true };
    }
    return { text: draft, keepDraft: false };
  };

  /** The answers (plus the field's text): Enter in the card, or Enter / Send with an empty field. */
  const sendAnswers = (priority: PromptPriority = 'next') => {
    if (isHandoffPending(sessionKey) || setupRunning) return;
    const free = answersFreeText();
    const block = buildAnswerBlock(currentTextEntries(), free.text, t);
    if (block === null) return;
    void sendMessage(block.text, priority, {
      bypassGuard: true,
      textQuestionIds: block.ids,
      keepDraft: free.keepDraft,
    });
    // The answer field goes: the next words belong into the message field.
    textareaRef.current?.focus();
  };

  const closeGuard = () => {
    setGuardState(null);
  };

  const guardBusy = (busy: boolean, error: ErrorPayload | null = null) => {
    setGuardState((current) => (current === null ? null : { ...current, busy, error }));
  };

  /** What the guard held back, unchanged (after "Send anyway", or after the answers went first). */
  const runGuardRequest = (request: GuardRequest, afterAnswers: boolean) => {
    switch (request.kind) {
      case 'message':
        void sendMessage(request.message, request.priority, { bypassGuard: true });
        return;
      case 'command':
        // After the answers the command waits behind them as a second message.
        void sendMessage(request.message, afterAnswers ? 'next' : request.priority, {
          bypassGuard: true,
          command: true,
        });
        return;
      case 'native':
        runNative(request.command, request.args, true);
        return;
      case 'exit':
        runNative('exit', '', true);
        return;
    }
  };

  /** "Send answers first": the answers alone, then the command (never mixed into them). */
  const guardAnswersFirst = () => {
    if (guard === null) return;
    const request = guard.request;
    const block = buildAnswerBlock(currentTextEntries(), '', t);
    if (block === null) return;
    guardBusy(true);
    let failed: ErrorPayload | null = null;
    void sendMessage(block.text, 'next', {
      bypassGuard: true,
      textQuestionIds: block.ids,
      keepDraft: true,
      onError: (error) => {
        failed = error;
      },
    }).then((ok) => {
      if (!ok) {
        guardBusy(false, failed);
        return;
      }
      closeGuard();
      runGuardRequest(request, true);
    });
  };

  const guardSendAnyway = () => {
    if (guard === null) return;
    closeGuard();
    runGuardRequest(guard.request, false);
  };

  const guardReview = () => {
    closeGuard();
    focusTextQuestion(sessionKey, null);
  };

  const guardArchive = () => {
    closeGuard();
    runNative('exit', '', true);
  };

  // ---- WP-161: "Send later", "Edit" of a scheduled message ----

  /** Opens "Send later" (send menu; the rate-limit banner with `afterReset`) – a message, no side question. */
  const openLater = (preset: 'afterReset' | null) => {
    setSideFor((current) => (current === sessionKey ? null : current));
    setGuardState(null);
    setLaterState({ sessionKey, preset, busy: false, error: null });
  };

  const closeLater = () => {
    setLaterState(null);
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
    if (!online || isHandoffPending(sessionKey) || attachmentsHold() || message.startsWith('/')) return;
    if ((expanded.text === '' && ready.length === 0) || expanded.text.length > LIMITS.promptChars) return;
    const refs = ready.flatMap((a) => (a.ref === null ? [] : [{ blobId: a.ref.blobId }]));
    setLaterState({ ...later, busy: true, error: null });
    sendCommand(sessionKey, {
      name: 'session.schedulePrompt',
      entryId,
      prompt: { text: expanded.text, attachments: refs, pastes: expanded.pastes },
      when,
    }).then(
      () => {
        setLaterState((current) => (current?.sessionKey === sessionKey ? null : current));
        if (getDraftInput(sessionKey).trim() === message) {
          clearDraft(sessionKey);
          setLockedId(null);
        }
        for (const attachment of ready) removeAttachment(sessionKey, attachment.id);
        textareaRef.current?.focus();
      },
      (caught: unknown) => {
        const error = errorPayloadOf(caught);
        setLaterState((current) =>
          current?.sessionKey === sessionKey ? { ...current, busy: false, error } : current,
        );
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
        setSideFor((side) => (side === sessionKey ? null : side));
        changeText(merged.text, merged.text.length, merged.pastes);
        if (taken.attachments.length > 0) addAttachmentRefs(sessionKey, taken.attachments);
        textareaRef.current?.focus();
      },
      (caught: unknown) => {
        showErrorNotice(errorPayloadOf(caught), { sessionKey, id: `composer.later.${sessionKey}` });
      },
    );
  };

  /** Tab/Enter/click in the menu: native commands without argument run, others are inserted. */
  const pickEntry = (entry: MenuEntry) => {
    if (entry.native !== null && NATIVE_WITHOUT_ARGUMENT.has(entry.native)) {
      runNative(entry.native, '');
      return;
    }
    const next = applyMenuEntry(getDraftInput(sessionKey), entry.name);
    changeText(next.text, next.caret);
    textareaRef.current?.focus();
  };

  /** Tab/Enter/click in the @ list: `@<path> ` replaces the typed word. */
  const pickMention = (path: string) => {
    const current = getDraftInput(sessionKey);
    const mention = mentionAt(current, caret);
    if (mention === null) return;
    const next = applyMention(current, mention, path);
    changeText(next.text, next.caret);
    textareaRef.current?.focus();
  };

  /** "Open in external console" / WP-105 "Continue in terminal" from the hint of a terminal-only command. */
  const handOff = (open: (sessionKey: string, entryId: EntryId) => Promise<unknown>) => {
    if (entryId === null) return;
    const before = getDraftInput(sessionKey);
    open(sessionKey, entryId)
      .then(() => {
        setTerminalHint(null);
        if (getDraftInput(sessionKey) === before) clearDraft(sessionKey);
      })
      .catch((caught: unknown) => {
        showErrorNotice(errorPayloadOf(caught), { sessionKey, id: `composer.external.${sessionKey}` });
      });
  };

  const addFiles = (files: readonly File[], folders: number) => {
    if (folders > 0) {
      showTextNotice('composer.attachments.folders', undefined, {
        sessionKey,
        tone: 'warning',
        id: `composer.attach-folders.${sessionKey}`,
      });
    }
    if (files.length === 0) return;
    const result = addAttachmentFiles(sessionKey, files);
    if (result.overLimit > 0) {
      showTextNotice(
        'composer.attachments.tooMany',
        { max: LIMITS.attachmentsMax },
        { sessionKey, tone: 'warning', id: `composer.attach-limit.${sessionKey}` },
      );
    }
  };

  /**
   * Files of a drop, a paste, the paper clip or the shell request `attachFiles` (all one way,
   * ADR-146). `probe`: untyped files may be folders a plain file list cannot tell (lib/folders.ts,
   * a chunk of its own – R5W-01; the `DataTransfer` was read before, in the event). Without that
   * chunk the files go as they are: a folder then fails visibly as an upload chip.
   */
  const attachFiles = (incoming: IncomingFiles, probe: boolean) => {
    if (!canAttach) return;
    if (!probe || incoming.files.every((file) => file.type !== '')) {
      addFiles(incoming.files, incoming.folders);
      return;
    }
    import('./lib/folders')
      .then(({ withoutFolders }) => withoutFolders(incoming.files))
      .then(
        (checked) => {
          addFiles(checked.files, incoming.folders + checked.folders);
        },
        () => {
          addFiles(incoming.files, incoming.folders);
        },
      );
  };

  // WP-58: files dropped on the session pane (or picked in a menu) come as a shell request; folders
  // the drop zone left out come as a count (CR3-01) and get the same hint. Nothing at all, a remote
  // host or another session is not taken (archived/external panes have no field).
  useShellRequestHandler('attachFiles', (request) => {
    const folders = request.folders ?? 0;
    if (request.sessionKey !== sessionKey || !canAttach) return false;
    if (request.files.length === 0 && folders === 0) return false;
    attachFiles({ files: [...request.files], folders }, true);
    textareaRef.current?.focus();
    return true;
  });

  /** A large pasted text becomes a token + chip (ADR-146); false = paste it as text. */
  const pasteAsChip = (field: HTMLTextAreaElement, plain: string): boolean => {
    const pasted = normalizePastedText(plain);
    // WP-66: a side question takes no paste chips – the text goes in as it is.
    if (sideMode || !isLargePaste(pasted)) return false;
    const current = getDraftInput(sessionKey);
    const kept = getPastes(sessionKey);
    const refusal = pasteRefusal(current, kept, pasted);
    if (refusal !== null) {
      showTextNotice(
        refusal === 'count' ? 'composer.pastes.asTextCount' : 'composer.pastes.asTextSize',
        refusal === 'count' ? { max: LIMITS.pastesMax } : undefined,
        { sessionKey, id: `composer.paste.${sessionKey}` },
      );
      return false;
    }
    const id = nextPasteId(kept);
    const token = t('composer.pastes.token', { id: String(id), count: lineCount(pasted) });
    const next = insertAt(current, field.selectionStart, field.selectionEnd, token);
    // Pastes whose token was deleted earlier go now (they were only kept for undo).
    changeText(next.text, next.caret, [...activePastes(current, kept), { id, token, text: pasted }]);
    return true;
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

  const removePaste = (paste: DraftPaste) => {
    const current = getDraftInput(sessionKey);
    const at = current.indexOf(paste.token);
    const next = removePasteToken(current, paste);
    changeText(
      next,
      at < 0 ? next.length : at,
      getPastes(sessionKey).filter((candidate) => candidate.id !== paste.id),
    );
    textareaRef.current?.focus();
  };

  const convertToText = (paste: DraftPaste) => {
    const next = convertPaste(getDraftInput(sessionKey), paste);
    changeText(
      next.text,
      next.caret,
      getPastes(sessionKey).filter((candidate) => candidate.id !== paste.id),
    );
    textareaRef.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    const modified = event.shiftKey || event.ctrlKey || event.altKey || event.metaKey;
    if (menuOpen) {
      if (event.key === 'Escape') {
        // Closes only the menu (the Stop shortcut sees the handled event).
        event.preventDefault();
        setMenuDismissed(true);
        return;
      }
      if ((event.key === 'Tab' || event.key === 'Enter') && !modified && activeEntry !== null) {
        event.preventDefault();
        pickEntry(activeEntry);
        return;
      }
      if (event.key !== 'Enter') {
        const handled = handleCommandKey(event, {
          count: matches.length,
          activeIndex,
          onActiveIndexChange: setActiveIndex,
          onSelectActive: () => undefined,
        });
        if (handled) return;
      }
    }
    if (mentionOpen) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMentionDismissed(true);
        return;
      }
      if ((event.key === 'Tab' || event.key === 'Enter') && !modified && activeMention !== null) {
        event.preventDefault();
        pickMention(activeMention);
        return;
      }
      if (event.key !== 'Enter' && mentionMatches.length > 0) {
        const handled = handleCommandKey(event, {
          count: mentionMatches.length,
          activeIndex: mentionActive,
          onActiveIndexChange: setMentionIndex,
          onSelectActive: () => undefined,
        });
        if (handled) return;
      }
    }
    if (event.key === 'Escape' && sideMode) {
      // WP-66: Esc leaves side mode (the Stop shortcut sees the handled event).
      event.preventDefault();
      setSideFor(null);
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

  const updateCaret = (field: HTMLTextAreaElement) => {
    setCaret(field.selectionStart);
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
  const guardHeadingId = `${inputId}-text-questions-guard`;
  const laterHeadingId = `${inputId}-send-later`;
  const sendMenu = answerTarget !== null || laterAvailable;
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
      onDragEnter={(event) => {
        if (!canAttach || !hasFiles(event)) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragOver={(event) => {
        if (!canAttach || !hasFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        setDragging(true);
      }}
      onDragLeave={(event) => {
        const related = event.relatedTarget;
        if (related instanceof Node && rootRef.current?.contains(related) === true) return;
        setDragging(false);
      }}
      onDrop={(event) => {
        if (!canAttach || !hasFiles(event)) return;
        event.preventDefault();
        setDragging(false);
        attachFiles(transferFiles(event.dataTransfer), true);
      }}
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
      {runStopped !== null && !working && !continuedAfterStop ? (
        <p
          data-slot="composer-run-stopped"
          className="text-muted-foreground mb-1 flex items-start gap-1.5 text-2xs"
        >
          <TimerOffIcon aria-hidden className="mt-px size-3 shrink-0" />
          {t('composer.runStopped', { duration: format.duration(runStopped.minutes * 60_000) })}
        </p>
      ) : null}
      {setupState === 'creating' || setupState === 'setup' ? (
        <p
          id={setupHintId}
          data-slot="composer-worktree-setup"
          data-state={setupState}
          className="text-muted-foreground mb-1 flex items-start gap-1.5 text-2xs"
        >
          <GitBranchIcon aria-hidden className="mt-px size-3 shrink-0" />
          {t(`composer.worktreeSetup.${setupState}`)}
        </p>
      ) : null}
      {hintTarget === null ? null : (
        <p
          id={hintId}
          data-slot={answerTarget === null ? 'composer-pending' : 'composer-target'}
          className={cn(
            'mb-1 flex items-start gap-1.5 text-2xs',
            answerTarget === null ? 'text-status-waiting' : 'text-muted-foreground',
          )}
        >
          {answerTarget === null ? (
            <CircleDotIcon aria-hidden className="mt-px size-3 shrink-0" />
          ) : (
            <CornerDownRightIcon aria-hidden className="mt-px size-3 shrink-0" />
          )}
          {decisionHint(hintTarget, answerTarget === null ? 'pending' : 'target', t)}
        </p>
      )}
      {imagesWaitForMessage ? (
        <p
          id={imagesHintId}
          data-slot="composer-images-later"
          className="text-muted-foreground mb-1 flex items-start gap-1.5 text-2xs"
        >
          <PaperclipIcon aria-hidden className="mt-px size-3 shrink-0" />
          {t('composer.attachments.notWithAnswer')}
        </p>
      ) : null}
      {terminalHint === null ? null : (
        <Alert
          tone="warning"
          data-slot="terminal-hint"
          className="mb-1.5"
          title={t('composer.slash.terminal.title', { command: terminalHint })}
          actions={
            <>
              {terminalAvailable ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!online || handoffPending}
                  onClick={() => {
                    handOff(continueInTerminal);
                  }}
                >
                  {handoffPending ? <Spinner className="size-3" /> : <SquareTerminalIcon aria-hidden />}
                  {t('composer.slash.terminal.continue')}
                </Button>
              ) : null}
              {externalConsole ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!online || handoffPending}
                  onClick={() => {
                    handOff(openExternalConsole);
                  }}
                >
                  {handoffPending ? <Spinner className="size-3" /> : <TerminalIcon aria-hidden />}
                  {t('composer.slash.terminal.open')}
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setTerminalHint(null);
                  textareaRef.current?.focus();
                }}
              >
                {t('composer.slash.terminal.dismiss')}
              </Button>
            </>
          }
        >
          {t(
            terminalAvailable
              ? externalConsole
                ? 'composer.slash.terminal.descriptionBoth'
                : 'composer.slash.terminal.descriptionTerminal'
              : externalConsole
                ? 'composer.slash.terminal.description'
                : 'composer.slash.terminal.descriptionNone',
          )}
        </Alert>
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
              entries={textEntries}
              autoCollapse={autoCollapse}
              send={answersSend}
              onSend={sendAnswers}
              onLeave={() => {
                textareaRef.current?.focus();
              }}
              previewText={() =>
                answersBlock === null ? null : expandPrompt(answersBlock.text, getPastes(sessionKey)).text
              }
            />
          </Suspense>
        </SlotBoundary>
      ) : null}
      {attachments.length === 0 ? null : (
        <SlotBoundary resetKey={sessionKey} className="mb-1.5 p-0">
          <Suspense fallback={null}>
            <AttachmentChips
              sessionKey={sessionKey}
              onFocusField={() => {
                textareaRef.current?.focus();
              }}
            />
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
        {mentionOpen ? (
          <SlotBoundary resetKey={sessionKey} className={MENTION_ERROR_CLASS}>
            <Suspense fallback={null}>
              <FileMentionMenu
                id={mentionId}
                state={projectFiles}
                matches={mentionMatches}
                total={mentionResult.total}
                activeIndex={mentionActive}
                onActiveIndexChange={setMentionIndex}
                onSelect={pickMention}
              />
            </Suspense>
          </SlotBoundary>
        ) : null}
        <Textarea
          id={inputId}
          ref={textareaRef}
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
          <ModePicker sessionKey={sessionKey} inputRef={textareaRef} cycleBlocked={menuOpen || mentionOpen} />
          <ModelPicker
            sessionKey={sessionKey}
            open={picker.open}
            section={picker.section}
            onOpenChange={(open) => {
              setPicker(open ? { open, section: picker.open ? picker.section : 'all' } : PICKER_CLOSED);
            }}
            onCloseAutoFocus={(event) => {
              if (!pickerFromSlashRef.current) return;
              pickerFromSlashRef.current = false;
              event.preventDefault();
              textareaRef.current?.focus();
            }}
          />
          <ContextGauge sessionKey={sessionKey} />
        </div>
        {/* One right-aligned group: when the footer wraps (narrow window, V2-11) the send buttons
            stay on the right instead of starting the second line on the left. */}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
          {online ? null : <span className="text-warning text-2xs">{t('composer.notConnected')}</span>}
          {busyUploads ? (
            <span data-slot="composer-uploads" className="text-muted-foreground text-2xs">
              {t('composer.attachments.pending')}
            </span>
          ) : failedUploads ? (
            <span data-slot="composer-uploads" className="text-destructive text-2xs">
              {t('composer.attachments.removeFailed')}
            </span>
          ) : overTotal.size > 0 ? (
            <span data-slot="composer-uploads" className="text-destructive text-2xs">
              {t('composer.attachments.removeTooLarge')}
            </span>
          ) : null}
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
                submit('answer');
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
              onClick={stop}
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
                submit('now');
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
                setSideFor(sideMode ? null : sessionKey);
                textareaRef.current?.focus();
              }}
            >
              <MessageCircleQuestionIcon aria-hidden />
            </IconButton>
          )}
          {/* WP-159: the send guard's popover hangs at the send button (non-modal, like "Implement");
              WP-161: "Send later" uses the same place – one of them at a time. */}
          <Popover
            open={guard !== null || later !== null}
            onOpenChange={(open) => {
              if (open) return;
              closeGuard();
              closeLater();
            }}
            modal={false}
          >
            <PopoverAnchor asChild>
              <span className="inline-flex items-center gap-px">
                <Button
                  size="sm"
                  data-action="send"
                  disabled={!canSend}
                  className={cn(sendMenu && 'rounded-r-none')}
                  onClick={() => {
                    submit('primary');
                  }}
                >
                  {sending > 0 ? <Spinner className="size-3" /> : <SendHorizontalIcon aria-hidden />}
                  {sendLabel}
                </Button>
                {sendMenu ? (
                  <DropdownMenu
                    modal={false}
                    onOpenChange={(open) => {
                      if (open && laterAvailable) loadSendLater().catch(() => undefined);
                    }}
                  >
                    <DropdownMenuTrigger asChild>
                      <Button
                        size="icon-sm"
                        data-action="send-menu"
                        aria-label={t('composer.moreSend')}
                        title={t('composer.moreSend')}
                        disabled={laterAvailable ? !online || handoffPending : !canSend}
                        className="rounded-l-none"
                      >
                        <ChevronDownIcon aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      onCloseAutoFocus={(event) => {
                        // "Send later…" opens the popover only once the menu is gone: a closing menu takes
                        // the focus back (the pointer leaves its item) and that dismissed the popover at once.
                        // The popover takes the focus itself.
                        if (!laterOpeningRef.current) return;
                        laterOpeningRef.current = false;
                        event.preventDefault();
                        openLater(null);
                      }}
                    >
                      {answerTarget === null ? null : (
                        <DropdownMenuItem
                          disabled={!canSend}
                          onSelect={() => {
                            submit('message');
                          }}
                        >
                          {t('composer.sendAsMessage')}
                        </DropdownMenuItem>
                      )}
                      {working && !commandDraft ? (
                        <DropdownMenuItem
                          data-action="send-now"
                          disabled={!canSend}
                          onSelect={() => {
                            submit('now');
                          }}
                        >
                          {laterAvailable ? <ZapIcon aria-hidden /> : null}
                          {t('composer.sendNow')}
                        </DropdownMenuItem>
                      ) : null}
                      {laterAvailable ? (
                        <DropdownMenuItem
                          data-action="send-later"
                          onSelect={() => {
                            laterOpeningRef.current = true;
                          }}
                        >
                          <ClockIcon aria-hidden />
                          {t('composer.later.menu')}
                        </DropdownMenuItem>
                      ) : null}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </span>
            </PopoverAnchor>
            {later === null ? null : (
              <PopoverContent
                side="top"
                align="end"
                data-slot="send-later-popover"
                aria-labelledby={laterHeadingId}
                className="w-80"
                onOpenAutoFocus={(event) => {
                  // The content focuses its first choice itself (also when its chunk comes later).
                  event.preventDefault();
                }}
                onInteractOutside={(event) => {
                  // Writing the message (or adding an attachment) meanwhile keeps it open.
                  const target = event.target;
                  if (target instanceof Node && rootRef.current?.contains(target) === true)
                    event.preventDefault();
                }}
                onEscapeKeyDown={() => {
                  laterEscapeRef.current = true;
                }}
                onCloseAutoFocus={(event) => {
                  event.preventDefault();
                  if (!laterEscapeRef.current) return;
                  laterEscapeRef.current = false;
                  textareaRef.current?.focus();
                }}
              >
                <SlotBoundary resetKey={sessionKey} className="p-0">
                  <Suspense fallback={<Spinner className="size-3" />}>
                    <SendLaterContent
                      sessionKey={sessionKey}
                      headingId={laterHeadingId}
                      preset={later.preset}
                      block={laterBlock}
                      scheduledCount={laterCount}
                      busy={later.busy}
                      error={later.error}
                      onSchedule={scheduleLater}
                      onCancel={() => {
                        closeLater();
                        textareaRef.current?.focus();
                      }}
                      focusField={() => {
                        textareaRef.current?.focus();
                      }}
                    />
                  </Suspense>
                </SlotBoundary>
              </PopoverContent>
            )}
            {guard === null ? null : (
              <PopoverContent
                side="top"
                align="end"
                data-slot="text-questions-guard-popover"
                aria-labelledby={guardHeadingId}
                className="w-80"
                onOpenAutoFocus={(event) => {
                  // The content focuses its first choice itself (also when its chunk comes later).
                  event.preventDefault();
                }}
                onEscapeKeyDown={() => {
                  guardEscapeRef.current = true;
                }}
                onCloseAutoFocus={(event) => {
                  // "Review answers" moves the focus into the card; Escape returns to the field.
                  event.preventDefault();
                  if (!guardEscapeRef.current) return;
                  guardEscapeRef.current = false;
                  textareaRef.current?.focus();
                }}
              >
                <SlotBoundary resetKey={sessionKey} className="p-0">
                  <Suspense fallback={<Spinner className="size-3" />}>
                    <SendGuardContent
                      headingId={guardHeadingId}
                      variant={guard.variant}
                      count={answersCount}
                      tooLong={guardTooLong}
                      busy={guard.busy}
                      error={guard.error}
                      onAnswersFirst={guardAnswersFirst}
                      onSendAnyway={guardSendAnyway}
                      onReview={guardReview}
                      onArchive={guardArchive}
                    />
                  </Suspense>
                </SlotBoundary>
              </PopoverContent>
            )}
          </Popover>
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
              hasCatalog={commands !== null}
              returnFocus={() => {
                textareaRef.current?.focus();
              }}
            />
          </Suspense>
        </SlotBoundary>
      ) : null}
    </div>
  );
});
