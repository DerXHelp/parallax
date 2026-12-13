/**
 * Pure helpers of the session engine around the registry entry (WP-13 §3.5.8, §3.5.9, §5.2):
 * `summaryOf` (schema-true SessionSummary, every field explicit for the hub validation), title
 * rules (prompt title, `title_changed` table, AI title from getSessionInfo), `/rename` parsing and
 * the conversation helpers of `/clear` (F.7, F.8, C.6, R0-05e).
 */
import path from 'node:path';
import { LIMITS, type ConversationId } from '@shared/common';
import {
  currentConversation,
  currentSessionId,
  type Conversation,
  type ConversationEndReason,
  type Entry,
  type RemoteControlSummary,
  type RunningTasks,
  type SessionActivity,
  type SessionSummary,
  type TitleSource,
  type WorktreeSetup,
} from '@shared/model';
import type { PathRules } from '@shared/paths';
import type { StatusFacts } from '@shared/status';
import type { BackendSessionInfo } from '../backend/types';
import { HOST_PATH_RULES } from '../lib/paths';

/** Prompt titles are cut at a word boundary to this length (+ "…"). */
export const PROMPT_TITLE_CHARS = 80;

/**
 * ADR-113: `gitBranch` comes from the entry (persisted, shown for dormant entries too). ADR-104:
 * `external.running` is false once the engine saw the console end and brings the session back.
 * WP-64: `remoteControl` = the live state of the running process (`remote`, default off) + the
 * wish; a wanted entry without a live link shows the stored link of its current conversation.
 * WP-65: `activity` = the live activity of the running turn (runtime only, default null);
 * `turnSummary` and `lastSeenAt` come from the entry. WP-71: `runningTasks` = what runs in the
 * process (runtime only, default null). WP-77: `hasDraft` = the engine holds a draft (default false).
 */
export function summaryOf(
  entry: Entry,
  facts: StatusFacts,
  o: {
    externalRunning?: boolean;
    remote?: Omit<RemoteControlSummary, 'wanted'>;
    activity?: SessionActivity | null;
    /** WP-70: the project's output style (runtime only). */
    outputStyle?: string | null;
    /** WP-71: running agents/shells/other tasks (runtime only). */
    runningTasks?: RunningTasks | null;
    /** WP-77: the entry has a synchronized draft (sidebar hint). */
    hasDraft?: boolean;
    /** WP-110: creating the worktree / its setup (runtime only). */
    worktreeSetup?: WorktreeSetup | null;
  } = {},
): SessionSummary {
  const remote = o.remote ?? { state: 'off', sessionUrl: null, error: null };
  return {
    entryId: entry.id,
    title: entry.title,
    titleSource: entry.titleSource,
    profileId: entry.profileId,
    cwd: entry.cwd,
    pinned: entry.pinned,
    archived: entry.archived,
    createdAt: entry.createdAt,
    lastActivityAt: entry.lastActivityAt,
    status: facts,
    model: entry.lastModel,
    modelSetting: entry.modelSetting,
    claudeModel: entry.claudeModel,
    permissionMode: entry.permissionMode,
    effort: entry.effort,
    fastMode: entry.fastMode,
    context: entry.context,
    sessionId: currentSessionId(entry),
    cliVersion: entry.cliVersion,
    apiKeySource: entry.apiKeySource,
    gitBranch: entry.gitBranch,
    lastError: entry.lastError,
    lastResultExcerpt: entry.lastResultExcerpt,
    external:
      entry.external === null
        ? null
        : {
            since: entry.external.since,
            pid: entry.external.pid,
            running: o.externalRunning ?? true,
            terminalId: entry.external.terminalId,
          },
    remoteControl: {
      state: remote.state,
      sessionUrl:
        remote.sessionUrl ?? (entry.remoteControlWanted ? currentConversation(entry).sessionUrl : null),
      error: remote.error,
      wanted: entry.remoteControlWanted,
    },
    activity: o.activity ?? null,
    turnSummary: entry.turnSummary,
    lastSeenAt: entry.lastSeenAt,
    outputStyle: o.outputStyle ?? null,
    runningTasks: o.runningTasks ?? null,
    hasDraft: o.hasDraft ?? false,
    worktree: entry.worktree,
    workDir: entry.workDir,
    baseSha: entry.baseSha,
    worktreeSetup: o.worktreeSetup ?? null,
    // WP-159: the registry cache (the tracker keeps it in step with `text-questions.json`).
    textQuestionPreview: entry.textQuestionPreview,
    scheduledRun:
      entry.scheduledRun === null
        ? null
        : {
            scheduleId: entry.scheduledRun.scheduleId,
            dueAt: entry.scheduledRun.dueAt,
            stopped: entry.scheduledRun.stopped,
          },
    // WP-161: the registry cache (in step with `later-prompts.json`).
    laterPromptAt: entry.laterPromptAt,
    laterPromptsHeld: entry.laterPromptsHeld,
  };
}

export function capTitle(title: string): string {
  return title.slice(0, LIMITS.titleChars);
}

/**
 * CLI 2.1.333 (SDK-0.3.327.md): the CLI's session names usually lead with the session's folder
 * (`permissions: Datei notes.txt anlegen`). Parallax shows the folder anyway, so an AI title loses
 * exactly that lead, the folder compared like the host compares names (case-insensitive on Windows).
 * Anything else, and a title that would end up empty, stays as it is.
 */
export function withoutFolderPrefix(title: string, cwd: string, rules: PathRules = HOST_PATH_RULES): string {
  const folder = rules.baseName(cwd);
  if (folder === '' || !title.startsWith(': ', folder.length)) return title;
  if (rules.key(title.slice(0, folder.length)) !== rules.key(folder)) return title;
  const rest = title.slice(folder.length + 2).trim();
  return rest === '' ? title : rest;
}

/** End reasons of a conversation_reset inside the running CLI process (`/clear`, plan mode exit …). */
const IN_PROCESS_RESETS: ReadonlySet<ConversationEndReason> = new Set<ConversationEndReason>([
  'clear',
  'plan_mode_exit',
  'unknown',
]);

const titleKey = (title: string): string => collapse(title).toLowerCase();

/**
 * WP-143 (ADR-296, F.7): the titles of the conversations the current one follows through resets
 * inside the same CLI process. The CLI takes its session title over into the new session
 * (`customTitle` of the session info, `generateSessionTitle(persist: true)` answers it, title
 * events), so an automatic title equal to one of these belongs to an earlier task. A switch or a
 * fresh session ends the chain (another CLI session, its own title).
 */
export function carriedTitles(conversations: readonly Conversation[]): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const conversation of conversations.slice(0, -1).reverse()) {
    if (conversation.endReason === null || !IN_PROCESS_RESETS.has(conversation.endReason)) break;
    if (conversation.title !== null && conversation.title.trim() !== '')
      keys.add(titleKey(conversation.title));
  }
  return keys;
}

/** True when `title` is one of the carried titles (carriedTitles). */
export function isCarriedTitle(carried: ReadonlySet<string> | undefined, title: string): boolean {
  return carried !== undefined && carried.size > 0 && carried.has(titleKey(title));
}

/**
 * U+200B in front of a prompt that starts with `/` only because of a pasted text (composer
 * `SLASH_GUARD`, R5W-03): it keeps the text from being a command but is no part of the title.
 */
const LEADING_SLASH_GUARD = /^\u200b+/u;

/** First non-empty line, whitespace collapsed, ≤ 80 chars at a word boundary (+ "…"); null for slash commands/empty. */
export function titleFromPrompt(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed === '' || trimmed.startsWith('/')) return null;
  const line = trimmed
    .replace(LEADING_SLASH_GUARD, '')
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .find((l) => l !== '');
  if (line === undefined) return null;
  if (line.length <= PROMPT_TITLE_CHARS) return line;
  const cut = line.slice(0, PROMPT_TITLE_CHARS);
  const space = cut.lastIndexOf(' ');
  const head = (space >= PROMPT_TITLE_CHARS / 2 ? cut.slice(0, space) : cut).trimEnd();
  return `${head}…`;
}

/** `/rename X` → `X` (title); `/rename` alone or another text → null. */
export function parseRenameCommand(text: string): string | null {
  const match = /^\/rename(?:\s+([\s\S]+))?$/.exec(text.trim());
  const title = match?.[1]?.trim();
  return title === undefined || title === '' ? null : capTitle(title.replace(/\s+/g, ' '));
}

export interface TitleContext {
  titleSource: TitleSource;
  pendingRename: string | null;
  /**
   * WP-65: what the echo of the pending `/rename X` becomes – `custom` (the user renamed) or `ai`
   * (Parallax sent a generated title on to the CLI and the Remote Control bridge). Default custom.
   */
  pendingRenameSource?: 'custom' | 'ai';
  /** A turn after a conversation_reset is running (the CLI echoes the old title, clear-rename#40/41). */
  resetInTurn: boolean;
  /** The session's folder: its name in front of an AI title goes (withoutFolderPrefix). */
  cwd: string;
  /** WP-143: titles of earlier tasks the CLI took over through `/clear` (carriedTitles). */
  carried?: ReadonlySet<string>;
}

export type TitleDecision =
  | { kind: 'set'; title: string; titleSource: 'custom' | 'ai'; echo: boolean }
  | { kind: 'ignore'; reason: 'custom' | 'reset' | 'empty' | 'carried' };

/** `title_changed` (R0-05e, architecture §5.2). */
export function titleChangeDecision(ctx: TitleContext, rawTitle: string): TitleDecision {
  const title = capTitle(rawTitle.trim());
  if (ctx.pendingRename !== null && ctx.pendingRename === title) {
    return { kind: 'set', title, titleSource: ctx.pendingRenameSource ?? 'custom', echo: true };
  }
  if (title === '') return { kind: 'ignore', reason: 'empty' };
  if (ctx.titleSource === 'custom') return { kind: 'ignore', reason: 'custom' };
  if (ctx.resetInTurn) return { kind: 'ignore', reason: 'reset' };
  const own = withoutFolderPrefix(title, ctx.cwd);
  if (isCarriedTitle(ctx.carried, own)) return { kind: 'ignore', reason: 'carried' };
  return { kind: 'set', title: own, titleSource: 'ai', echo: false };
}

/** Title sources the AI title query may replace (C.6). */
export function acceptsAiTitle(titleSource: TitleSource): boolean {
  return titleSource === 'none' || titleSource === 'prompt' || titleSource === 'ai';
}

const collapse = (text: string): string => text.replace(/\s+/g, ' ').trim();
const stripEllipsis = (text: string): string => text.replace(/(?:…|\.\.\.)$/, '').trimEnd();

/** True if the session info `summary` is just the first prompt (the SDK's fallback). */
export function isPromptFallback(
  summary: string,
  firstPrompt: string | null,
  promptTitle: string | null,
): boolean {
  const s = collapse(summary);
  if (firstPrompt !== null) {
    const fp = collapse(firstPrompt);
    if (s === fp) return true;
    const head = stripEllipsis(s);
    return head !== s && head !== '' && fp.startsWith(head);
  }
  // Heuristic without firstPrompt (§3.5.8): the summary starts with the prompt title.
  if (promptTitle === null) return false;
  const head = stripEllipsis(collapse(promptTitle));
  return head !== '' && s.startsWith(head);
}

/**
 * AI title from getSessionInfo, or null if it must not be taken over (§3.5.8).
 *
 * WP22-02: with SDK 0.3.296 / CLI 2.1.300 `customTitle` is NOT only a `/rename` title: the SDK
 * fills it with `custom-title` entry ‖ the CLI's `custom-title.json` sidecar ‖ `aiTitle` – a
 * session that was never renamed reports its AI title there (live: `{summary: "PowerShell
 * Set-Content b.txt", customTitle: "PowerShell Set-Content b.txt", firstPrompt: "Fuehre mit …"}`).
 * Whether a title is the user's own is known by the server alone: `titleSource 'custom'`
 * (`/rename`, `session.rename`, a title at creation) is never replaced (acceptsAiTitle). The
 * candidate is `customTitle` (custom or AI) or, from older SDKs, `summary`; a summary that is
 * only the first prompt (the SDK's fallback) is no AI title.
 */
export function aiTitleFrom(
  info: BackendSessionInfo | null,
  current: {
    title: string;
    titleSource: TitleSource;
    promptTitle: string | null;
    cwd: string;
    /** WP-143: titles of earlier tasks the CLI took over through `/clear` – never taken back. */
    carried?: ReadonlySet<string>;
  },
): string | null {
  if (info === null || !acceptsAiTitle(current.titleSource)) return null;
  const raw = info.customTitle ?? info.summary;
  const title = withoutFolderPrefix(capTitle(collapse(raw)), current.cwd);
  if (title === '' || title === current.title || isCarriedTitle(current.carried, title)) return null;
  if (isPromptFallback(raw, info.firstPrompt, current.promptTitle)) return null;
  return title;
}

/** conversation_reset trigger → endReason of the ended conversation. */
export function endReasonFor(trigger: string | null): ConversationEndReason {
  return trigger === 'clear' || trigger === 'plan_mode_exit' || trigger === 'fresh_session'
    ? trigger
    : 'unknown';
}

/** WP-64: `bridge` = the Remote Control session it continues (/clear, fresh context), else none. */
export function newConversation(
  id: ConversationId,
  startedAt: string,
  resetCorrelationId: string | null = null,
  bridge: Pick<Conversation, 'bridgeSessionId' | 'sessionUrl'> = { bridgeSessionId: null, sessionUrl: null },
): Conversation {
  return {
    id,
    sessionId: null,
    startedAt,
    endedAt: null,
    endReason: null,
    title: null,
    resetCorrelationId,
    costUsd: null,
    lastOrder: 0,
    bridgeSessionId: bridge.bridgeSessionId,
    sessionUrl: bridge.sessionUrl,
  };
}

/** The entry with the current (last) conversation replaced by `patch(current)`. */
export function withCurrentConversation(entry: Entry, patch: (c: Conversation) => Conversation): Entry {
  const current = currentConversation(entry);
  return { ...entry, conversations: [...entry.conversations.slice(0, -1), patch(current)] };
}

/** Last path segment of a cwd, for notification titles of untitled entries. */
export function cwdLabel(cwd: string): string {
  const trimmed = cwd.replace(/[\\/]+$/, '');
  return path.win32.basename(trimmed) || cwd;
}

/**
 * WP61-01: the CLI expands `@path` in every prompt (also without `client_composed`) into a file
 * attachment plus a Read – for CLI 2.1.322 at the start of a whitespace-separated token or right
 * after 。、？！ (`@"…"` likewise). In front of exactly those `@` goes U+200B (the slash guard of
 * R5W-03): no whitespace for `\s`/`trim()`, invisible in the transcript, the path stays readable for
 * Claude. Every other `@` (mail addresses, `'@scope/pkg'`) keeps its text; idempotent.
 */
const CLI_MENTION_AT = /(^|[\s\u3002\u3001\uff1f\uff01])@/gu;
const MENTION_GUARD = '\u200b';

export function neutralizeAtMentions(text: string): string {
  return text.replace(CLI_MENTION_AT, `$1${MENTION_GUARD}@`);
}

/** Plan approval after a restart (A.10, diagram g): the prompt that resumes the work. */
export function implementPlanPrompt(planFilePath: string | null, plan: string): string {
  return planFilePath === null
    ? `Implement this plan:\n\n${neutralizeAtMentions(plan)}`
    : `Implement the plan in ${planFilePath}`;
}

/** First line of the fresh-context prompt (ADR-147; fixed English text, never shown as UI text). */
export const FRESH_CONTEXT_PROMPT_HEADER = 'Implement the following approved plan.';

/**
 * ADR-147: first prompt of the fresh conversation – the header, `Plan file: <path>` when known, an
 * empty line, then the approved plan text (or the edited one) with its `@` mentions neutralized
 * (WP61-01; the plan file and plans/v<N>.md keep the original text).
 */
export function freshContextPrompt(planFilePath: string | null, plan: string): string {
  const file = planFilePath === null ? '' : `\nPlan file: ${planFilePath}`;
  return `${FRESH_CONTEXT_PROMPT_HEADER}${file}\n\n${neutralizeAtMentions(plan)}`;
}
